package compiler

import (
	"encoding/json"
	"fmt"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"time"
	"unicode/utf8"
)

var (
	telegramCommandRegex   = regexp.MustCompile(`^[a-z0-9_]{1,32}$`)
	subcommandSegmentRegex = regexp.MustCompile(`^[a-z0-9_-]{1,32}$`)
)

type staticButtonCheck struct {
	filePath string
	button   StaticCallbackButtonRef
}

func isRouteGroup(seg string) bool {
	return len(seg) > 2 && strings.HasPrefix(seg, "(") && strings.HasSuffix(seg, ")")
}

func getFeatureDirSegments(filePath string) []string {
	rel := strings.TrimPrefix(filePath, "src/feature/")
	rel = strings.TrimPrefix(rel, "src/feature")
	dirPart := path.Dir(rel)
	if dirPart == "." || dirPart == "" || dirPart == "/" {
		return nil
	}
	return strings.Split(dirPart, "/")
}

func resolveSharedChain(rawSegments []string, sharedByDir map[string]SharedNode) []string {
	chain := []string{}
	if rootShared, ok := sharedByDir[""]; ok {
		chain = append(chain, rootShared.FilePath)
	}

	acc := ""
	for _, seg := range rawSegments {
		if acc == "" {
			acc = seg
		} else {
			acc += "/" + seg
		}
		if node, ok := sharedByDir[acc]; ok {
			chain = append(chain, node.FilePath)
		}
	}
	return chain
}

func resolveEffectiveAccess(
	explicitAccess string,
	hasExplicit bool,
	sharedChain []string,
	sharedNodes map[string]SharedNode,
) (string, bool) {
	if hasExplicit {
		return explicitAccess, true
	}

	// Nearest/deepest ancestor shared.ts wins
	for i := len(sharedChain) - 1; i >= 0; i-- {
		node, ok := sharedNodes[sharedChain[i]]
		if ok && node.AST.HasAccess {
			return node.AST.Access, true
		}
	}
	return "", false
}

func readSourceFile(projectRoot, relPath string) (string, error) {
	data, err := os.ReadFile(filepath.Join(projectRoot, filepath.FromSlash(relPath)))
	if err != nil {
		return "", err
	}
	return string(data), nil
}

func BuildAndValidateGraph(projectRoot string, discovered *DiscoveredFiles) (*CompiledRouteGraph, error) {
	var diagnostics []CompileDiagnostic
	var mainAST MainASTMetadata

	if discovered.MainFile != "" {
		src, err := readSourceFile(projectRoot, discovered.MainFile)
		if err != nil {
			diagnostics = append(diagnostics, CompileDiagnostic{
				Code:     "PARSE_ERROR",
				FilePath: discovered.MainFile,
				Message:  err.Error(),
			})
		} else if parsed, err := ExtractMainAST(discovered.MainFile, src); err != nil {
			diagnostics = append(diagnostics, CompileDiagnostic{
				Code:     "PARSE_ERROR",
				FilePath: discovered.MainFile,
				Message:  err.Error(),
			})
		} else {
			mainAST = parsed
		}
	}

	definedRoles := make(map[string]struct{}, len(mainAST.Roles))
	for _, r := range mainAST.Roles {
		definedRoles[r] = struct{}{}
	}

	sharedNodes := make(map[string]SharedNode)
	sharedByDir := make(map[string]SharedNode)
	var sharedOrder []string

	for _, sharedPath := range discovered.FeatureSharedFiles {
		src, err := readSourceFile(projectRoot, sharedPath)
		if err != nil {
			diagnostics = append(diagnostics, CompileDiagnostic{
				Code:     "PARSE_ERROR",
				FilePath: sharedPath,
				Message:  err.Error(),
			})
			continue
		}
		ast, err := ExtractSharedAST(sharedPath, src)
		if err != nil {
			diagnostics = append(diagnostics, CompileDiagnostic{
				Code:     "PARSE_ERROR",
				FilePath: sharedPath,
				Message:  err.Error(),
			})
			continue
		}
		if ast.HasAccess {
			if _, ok := definedRoles[ast.Access]; !ok {
				diagnostics = append(diagnostics, CompileDiagnostic{
					Code:     "UNDEFINED_ROLE",
					FilePath: sharedPath,
					Message:  fmt.Sprintf("Role %q is not declared in src/main.ts roles.", ast.Access),
				})
			}
		}

		node := SharedNode{FilePath: sharedPath, AST: ast}
		sharedNodes[sharedPath] = node
		sharedOrder = append(sharedOrder, sharedPath)
		dirKey := strings.Join(getFeatureDirSegments(sharedPath), "/")
		sharedByDir[dirKey] = node
	}
	slices.Sort(sharedOrder)

	commands := []ManifestCommandEntry{}
	commandTriggerMap := make(map[string]string)
	var staticButtonChecks []staticButtonCheck

	processCommand := func(filePath string, isRoot bool, ast CommandASTMetadata, rawSegments []string) {
		if !ast.HasRun {
			diagnostics = append(diagnostics, CompileDiagnostic{
				Code:     "MISSING_RUN",
				FilePath: filePath,
				Message:  "defineCommand() must specify a run() handler.",
			})
		}

		routeSegments := make([]string, 0, len(rawSegments))
		for _, seg := range rawSegments {
			if !isRouteGroup(seg) {
				routeSegments = append(routeSegments, seg)
			}
		}

		if !isRoot && len(routeSegments) == 0 {
			diagnostics = append(diagnostics, CompileDiagnostic{
				Code:     "INVALID_COMMAND_PATH",
				FilePath: filePath,
				Message:  "Feature command cannot sit directly in src/feature/ or only inside route groups; place root /start in src/cmd.ts.",
			})
			return
		}

		sharedChain := []string{}
		if !isRoot {
			sharedChain = resolveSharedChain(rawSegments, sharedByDir)
		}

		effectiveAccess, hasEffectiveAccess := resolveEffectiveAccess(
			ast.Access, ast.HasAccess, sharedChain, sharedNodes,
		)
		if hasEffectiveAccess {
			if _, ok := definedRoles[effectiveAccess]; !ok {
				diagnostics = append(diagnostics, CompileDiagnostic{
					Code:     "UNDEFINED_ROLE",
					FilePath: filePath,
					Message:  fmt.Sprintf("Access role %q is not declared in src/main.ts roles.", effectiveAccess),
				})
			}
		}

		var command string
		subcommandPath := []string{}
		isSubcommand := false

		switch {
		case isRoot:
			if ast.Name != "" {
				command = ast.Name
			} else {
				command = "start"
			}
		case len(routeSegments) == 1:
			if ast.Name != "" {
				command = ast.Name
			} else {
				command = routeSegments[0]
			}
		default:
			isSubcommand = true
			command = routeSegments[0]
			middle := routeSegments[1 : len(routeSegments)-1]
			leaf := routeSegments[len(routeSegments)-1]
			if ast.Name != "" {
				leaf = ast.Name
			}
			subcommandPath = append(subcommandPath, middle...)
			subcommandPath = append(subcommandPath, leaf)
		}

		if !telegramCommandRegex.MatchString(command) {
			diagnostics = append(diagnostics, CompileDiagnostic{
				Code:     "INVALID_COMMAND_NAME",
				FilePath: filePath,
				Message:  fmt.Sprintf("Telegram command %q must match %s.", command, telegramCommandRegex.String()),
			})
		}

		for _, seg := range subcommandPath {
			if !subcommandSegmentRegex.MatchString(seg) {
				diagnostics = append(diagnostics, CompileDiagnostic{
					Code:     "INVALID_SUBCOMMAND_NAME",
					FilePath: filePath,
					Message:  fmt.Sprintf("Sub-command segment %q must match %s.", seg, subcommandSegmentRegex.String()),
				})
			}
		}

		descLen := utf8.RuneCountInString(ast.Description)
		if ast.HasDesc && (descLen < 1 || descLen > 256) {
			diagnostics = append(diagnostics, CompileDiagnostic{
				Code:     "INVALID_MENU_DESCRIPTION",
				FilePath: filePath,
				Message:  "Command description must be between 1 and 256 characters.",
			})
		}

		setInMenu := false
		if isSubcommand {
			if ast.SetInMenu != nil && *ast.SetInMenu {
				diagnostics = append(diagnostics, CompileDiagnostic{
					Code:     "SUBCOMMAND_IN_MENU",
					FilePath: filePath,
					Message:  "setInMenu: true is not allowed on nested sub-commands (Telegram rejects spaces in menu commands).",
				})
			}
		} else if ast.SetInMenu != nil && *ast.SetInMenu {
			if descLen == 0 {
				diagnostics = append(diagnostics, CompileDiagnostic{
					Code:     "MISSING_MENU_DESCRIPTION",
					FilePath: filePath,
					Message:  "setInMenu: true requires a non-empty description (1–256 chars).",
				})
			}
			setInMenu = true
		} else if ast.SetInMenu != nil && !*ast.SetInMenu {
			setInMenu = false
		} else {
			setInMenu = !hasEffectiveAccess && descLen > 0
		}

		triggerKey := command
		if isSubcommand {
			triggerKey = command + " " + strings.Join(subcommandPath, " ")
		}

		if existing, exists := commandTriggerMap[triggerKey]; exists {
			diagnostics = append(diagnostics, CompileDiagnostic{
				Code:     "DUPLICATE_COMMAND",
				FilePath: filePath,
				Message:  fmt.Sprintf("Duplicate command trigger \"/%s\" already registered by %s.", triggerKey, existing),
			})
		} else {
			commandTriggerMap[triggerKey] = filePath
		}

		commands = append(commands, ManifestCommandEntry{
			ID:             triggerKey,
			FilePath:       filePath,
			Command:        command,
			SubcommandPath: subcommandPath,
			IsRoot:         isRoot,
			IsSubcommand:   isSubcommand,
			Description:    ast.Description,
			Access:         effectiveAccess,
			SetInMenu:      setInMenu,
			SharedChain:    sharedChain,
		})
	}

	if discovered.RootCommandFile != "" {
		src, err := readSourceFile(projectRoot, discovered.RootCommandFile)
		if err != nil {
			diagnostics = append(diagnostics, CompileDiagnostic{
				Code: "PARSE_ERROR", FilePath: discovered.RootCommandFile, Message: err.Error(),
			})
		} else if ast, err := ExtractCommandAST(discovered.RootCommandFile, src); err != nil {
			diagnostics = append(diagnostics, CompileDiagnostic{
				Code: "PARSE_ERROR", FilePath: discovered.RootCommandFile, Message: err.Error(),
			})
		} else {
			for _, btn := range ast.StaticButtons {
				staticButtonChecks = append(staticButtonChecks, staticButtonCheck{filePath: discovered.RootCommandFile, button: btn})
			}
			processCommand(discovered.RootCommandFile, true, ast, nil)
		}
	}

	for _, cmdFile := range discovered.FeatureCommandFiles {
		src, err := readSourceFile(projectRoot, cmdFile)
		if err != nil {
			diagnostics = append(diagnostics, CompileDiagnostic{
				Code: "PARSE_ERROR", FilePath: cmdFile, Message: err.Error(),
			})
			continue
		}
		ast, err := ExtractCommandAST(cmdFile, src)
		if err != nil {
			diagnostics = append(diagnostics, CompileDiagnostic{
				Code: "PARSE_ERROR", FilePath: cmdFile, Message: err.Error(),
			})
			continue
		}
		for _, btn := range ast.StaticButtons {
			staticButtonChecks = append(staticButtonChecks, staticButtonCheck{filePath: cmdFile, button: btn})
		}
		processCommand(cmdFile, false, ast, getFeatureDirSegments(cmdFile))
	}

	callbacks := []ManifestCallbackEntry{}
	callbackKeyMap := make(map[string]string)

	processCallback := func(filePath string, isRoot bool, ast CallbackASTMetadata, rawSegments []string) {
		if !ast.HasRun && len(ast.Actions) == 0 {
			diagnostics = append(diagnostics, CompileDiagnostic{
				Code:     "EMPTY_CALLBACK",
				FilePath: filePath,
				Message:  "defineCallback() must provide either an actions map or a run() handler.",
			})
		}

		routeSegments := make([]string, 0, len(rawSegments))
		for _, seg := range rawSegments {
			if !isRouteGroup(seg) {
				routeSegments = append(routeSegments, seg)
			}
		}

		if !isRoot && len(routeSegments) == 0 {
			diagnostics = append(diagnostics, CompileDiagnostic{
				Code:     "INVALID_CALLBACK_PATH",
				FilePath: filePath,
				Message:  "Feature callback cannot sit directly in src/feature/ or only inside route groups.",
			})
			return
		}

		sharedChain := []string{}
		if !isRoot {
			sharedChain = resolveSharedChain(rawSegments, sharedByDir)
		}

		effectiveAccess, hasEffectiveAccess := resolveEffectiveAccess(
			ast.Access, ast.HasAccess, sharedChain, sharedNodes,
		)
		if hasEffectiveAccess {
			if _, ok := definedRoles[effectiveAccess]; !ok {
				diagnostics = append(diagnostics, CompileDiagnostic{
					Code:     "UNDEFINED_ROLE",
					FilePath: filePath,
					Message:  fmt.Sprintf("Access role %q is not declared in src/main.ts roles.", effectiveAccess),
				})
			}
		}

		keyPrefix := "start"
		if !isRoot {
			keyPrefix = strings.Join(routeSegments, ":")
		}

		registerKey := func(key, action string) {
			if existing, exists := callbackKeyMap[key]; exists {
				diagnostics = append(diagnostics, CompileDiagnostic{
					Code:     "DUPLICATE_CALLBACK",
					FilePath: filePath,
					Message:  fmt.Sprintf("Duplicate callback key %q already registered by %s.", key, existing),
				})
				return
			}
			callbackKeyMap[key] = filePath
			callbacks = append(callbacks, ManifestCallbackEntry{
				ID:          key,
				Key:         key,
				FilePath:    filePath,
				Action:      action,
				Access:      effectiveAccess,
				HasSchema:   ast.HasSchema,
				SharedChain: sharedChain,
			})
		}

		if ast.HasRun {
			registerKey(keyPrefix, "")
		}
		for _, action := range ast.Actions {
			registerKey(keyPrefix+":"+action, action)
		}
	}

	if discovered.RootCallbackFile != "" {
		src, err := readSourceFile(projectRoot, discovered.RootCallbackFile)
		if err != nil {
			diagnostics = append(diagnostics, CompileDiagnostic{
				Code: "PARSE_ERROR", FilePath: discovered.RootCallbackFile, Message: err.Error(),
			})
		} else if ast, err := ExtractCallbackAST(discovered.RootCallbackFile, src); err != nil {
			diagnostics = append(diagnostics, CompileDiagnostic{
				Code: "PARSE_ERROR", FilePath: discovered.RootCallbackFile, Message: err.Error(),
			})
		} else {
			for _, btn := range ast.StaticButtons {
				staticButtonChecks = append(staticButtonChecks, staticButtonCheck{filePath: discovered.RootCallbackFile, button: btn})
			}
			processCallback(discovered.RootCallbackFile, true, ast, nil)
		}
	}

	for _, cbkFile := range discovered.FeatureCallbackFiles {
		src, err := readSourceFile(projectRoot, cbkFile)
		if err != nil {
			diagnostics = append(diagnostics, CompileDiagnostic{
				Code: "PARSE_ERROR", FilePath: cbkFile, Message: err.Error(),
			})
			continue
		}
		ast, err := ExtractCallbackAST(cbkFile, src)
		if err != nil {
			diagnostics = append(diagnostics, CompileDiagnostic{
				Code: "PARSE_ERROR", FilePath: cbkFile, Message: err.Error(),
			})
			continue
		}
		for _, btn := range ast.StaticButtons {
			staticButtonChecks = append(staticButtonChecks, staticButtonCheck{filePath: cbkFile, button: btn})
		}
		processCallback(cbkFile, false, ast, getFeatureDirSegments(cbkFile))
	}

	slices.SortFunc(commands, func(a, b ManifestCommandEntry) int {
		return strings.Compare(a.ID, b.ID)
	})
	slices.SortFunc(callbacks, func(a, b ManifestCallbackEntry) int {
		return strings.Compare(a.Key, b.Key)
	})

	callbackShortIDs := make(map[string]string, len(callbacks))
	for i := range callbacks {
		shortID := fmt.Sprintf("c%d", i)
		if len(shortID) > TelegramCallbackDataMaxBytes {
			diagnostics = append(diagnostics, CompileDiagnostic{
				Code:     "CALLBACK_BUDGET_EXCEEDED",
				FilePath: callbacks[i].FilePath,
				Message:  fmt.Sprintf("Generated shortId %q exceeds 64-byte Telegram callback_data limit.", shortID),
			})
		}
		callbacks[i].ShortID = shortID
		callbackShortIDs[callbacks[i].Key] = shortID
	}

	for _, check := range staticButtonChecks {
		prefix, ok := callbackShortIDs[check.button.Cbk]
		if !ok {
			prefix = check.button.Cbk
		}

		encoded := prefix
		if check.button.HasStaticData && len(check.button.StaticData) > 0 {
			rawJSON, err := json.Marshal(check.button.StaticData)
			if err == nil {
				encoded = prefix + ":" + string(rawJSON)
			}
		}

		if len(encoded) > TelegramCallbackDataMaxBytes {
			diagnostics = append(diagnostics, CompileDiagnostic{
				Code:     "CALLBACK_BUDGET_EXCEEDED",
				FilePath: check.filePath,
				Message: fmt.Sprintf(
					"Static callback payload for %q is %d bytes, exceeding Telegram's %d-byte limit.",
					check.button.Cbk, len(encoded), TelegramCallbackDataMaxBytes,
				),
			})
		}
	}

	if len(diagnostics) > 0 {
		return nil, &BotifyCompileError{Diagnostics: diagnostics}
	}

	roles := make([]string, 0, len(definedRoles))
	for r := range definedRoles {
		roles = append(roles, r)
	}
	slices.Sort(roles)

	manifest := BotifyManifest{
		Version:          1,
		GeneratedAt:      time.Now().UTC().Format(time.RFC3339),
		Roles:            roles,
		Commands:         commands,
		Callbacks:        callbacks,
		CallbackShortIDs: callbackShortIDs,
		Assets:           discovered.Assets,
	}

	return &CompiledRouteGraph{
		MainFile:    discovered.MainFile,
		MainAST:     mainAST,
		SharedNodes: sharedNodes,
		SharedOrder: sharedOrder,
		Commands:    commands,
		Callbacks:   callbacks,
		Manifest:    manifest,
	}, nil
}
