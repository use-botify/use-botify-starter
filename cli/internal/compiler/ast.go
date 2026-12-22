package compiler

import (
	"fmt"
	"strconv"
	"strings"
)

type tokenKind int

const (
	tokIdent tokenKind = iota
	tokString
	tokTemplate // template literal containing ${...} (non-static)
	tokNumber
	tokPunct
	tokSpread
	tokOther
)

type token struct {
	kind tokenKind
	text string
}

type objectProp struct {
	key   string
	value []token
}

func isIdentStart(b byte) bool {
	return (b >= 'a' && b <= 'z') || (b >= 'A' && b <= 'Z') || b == '_' || b == '$'
}

func isIdentPart(b byte) bool {
	return isIdentStart(b) || (b >= '0' && b <= '9')
}

func decodeEscape(b byte) byte {
	switch b {
	case 'n':
		return '\n'
	case 'r':
		return '\r'
	case 't':
		return '\t'
	default:
		return b
	}
}

func tokenize(filePath, src string) ([]token, error) {
	var tokens []token
	var brackets []byte

	n := len(src)
	for i := 0; i < n; {
		c := src[i]

		// Whitespace
		if c == ' ' || c == '\t' || c == '\r' || c == '\n' {
			i++
			continue
		}

		// Line comment
		if c == '/' && i+1 < n && src[i+1] == '/' {
			i += 2
			for i < n && src[i] != '\n' {
				i++
			}
			continue
		}

		// Block comment
		if c == '/' && i+1 < n && src[i+1] == '*' {
			i += 2
			closed := false
			for i+1 < n {
				if src[i] == '*' && src[i+1] == '/' {
					i += 2
					closed = true
					break
				}
				i++
			}
			if !closed {
				return nil, fmt.Errorf("Syntax error in %s: unterminated block comment", filePath)
			}
			continue
		}

		// Single or double quoted string
		if c == '"' || c == '\'' {
			quote := c
			i++
			var sb strings.Builder
			closed := false
			for i < n {
				ch := src[i]
				if ch == '\\' && i+1 < n {
					sb.WriteByte(decodeEscape(src[i+1]))
					i += 2
					continue
				}
				if ch == quote {
					i++
					closed = true
					break
				}
				if ch == '\n' {
					break
				}
				sb.WriteByte(ch)
				i++
			}
			if !closed {
				return nil, fmt.Errorf("Syntax error in %s: unterminated string literal", filePath)
			}
			tokens = append(tokens, token{kind: tokString, text: sb.String()})
			continue
		}

		// Template literal (`...`)
		if c == '`' {
			i++
			var sb strings.Builder
			hasExpr := false
			closed := false
			for i < n {
				ch := src[i]
				if ch == '\\' && i+1 < n {
					sb.WriteByte(decodeEscape(src[i+1]))
					i += 2
					continue
				}
				if ch == '$' && i+1 < n && src[i+1] == '{' {
					hasExpr = true
					i += 2
					depth := 1
					for i < n && depth > 0 {
						switch src[i] {
						case '{':
							depth++
						case '}':
							depth--
						case '"', '\'':
							q := src[i]
							i++
							for i < n && src[i] != q {
								if src[i] == '\\' && i+1 < n {
									i++
								}
								i++
							}
						}
						i++
					}
					continue
				}
				if ch == '`' {
					i++
					closed = true
					break
				}
				sb.WriteByte(ch)
				i++
			}
			if !closed {
				return nil, fmt.Errorf("Syntax error in %s: unterminated template literal", filePath)
			}
			if hasExpr {
				tokens = append(tokens, token{kind: tokTemplate})
			} else {
				tokens = append(tokens, token{kind: tokString, text: sb.String()})
			}
			continue
		}

		// Number
		if c >= '0' && c <= '9' {
			start := i
			for i < n && ((src[i] >= '0' && src[i] <= '9') || src[i] == '.') {
				i++
			}
			tokens = append(tokens, token{kind: tokNumber, text: src[start:i]})
			continue
		}

		// Identifier
		if isIdentStart(c) {
			start := i
			for i < n && isIdentPart(src[i]) {
				i++
			}
			tokens = append(tokens, token{kind: tokIdent, text: src[start:i]})
			continue
		}

		// Spread (...)
		if c == '.' && i+2 < n && src[i+1] == '.' && src[i+2] == '.' {
			tokens = append(tokens, token{kind: tokSpread, text: "..."})
			i += 3
			continue
		}

		// Track balanced brackets for fast syntax error detection
		switch c {
		case '(':
			brackets = append(brackets, ')')
			tokens = append(tokens, token{kind: tokPunct, text: "("})
		case '{':
			brackets = append(brackets, '}')
			tokens = append(tokens, token{kind: tokPunct, text: "{"})
		case '[':
			brackets = append(brackets, ']')
			tokens = append(tokens, token{kind: tokPunct, text: "["})
		case ')', '}', ']':
			if len(brackets) == 0 || brackets[len(brackets)-1] != c {
				return nil, fmt.Errorf("Syntax error in %s: unexpected %q", filePath, c)
			}
			brackets = brackets[:len(brackets)-1]
			tokens = append(tokens, token{kind: tokPunct, text: string(c)})
		case ':', ',', ';', '=', '-':
			tokens = append(tokens, token{kind: tokPunct, text: string(c)})
		default:
			tokens = append(tokens, token{kind: tokOther, text: string(c)})
		}
		i++
	}

	if len(brackets) > 0 {
		return nil, fmt.Errorf("Syntax error in %s: unclosed %q", filePath, brackets[len(brackets)-1])
	}

	return tokens, nil
}

func findMatching(tokens []token, openIdx int) int {
	if openIdx < 0 || openIdx >= len(tokens) {
		return -1
	}
	open := tokens[openIdx].text
	var closeStr string
	switch open {
	case "{":
		closeStr = "}"
	case "(":
		closeStr = ")"
	case "[":
		closeStr = "]"
	default:
		return -1
	}

	depth := 0
	for i := openIdx; i < len(tokens); i++ {
		if tokens[i].kind != tokPunct {
			continue
		}
		if tokens[i].text == open {
			depth++
		} else if tokens[i].text == closeStr {
			depth--
			if depth == 0 {
				return i
			}
		}
	}
	return -1
}

func isStmtBoundaryKeyword(word string) bool {
	switch word {
	case "export", "import", "const", "let", "var", "function", "class", "type", "interface":
		return true
	default:
		return false
	}
}

func sliceExpression(tokens []token, start int) []token {
	depth := 0
	for i := start; i < len(tokens); i++ {
		tok := tokens[i]
		if tok.kind == tokPunct {
			switch tok.text {
			case "(", "{", "[":
				depth++
			case ")", "}", "]":
				if depth == 0 {
					return tokens[start:i]
				}
				depth--
			case ";":
				if depth == 0 {
					return tokens[start:i]
				}
			}
		}
		if depth == 0 && i > start && tok.kind == tokIdent && isStmtBoundaryKeyword(tok.text) {
			return tokens[start:i]
		}
	}
	return tokens[start:]
}

func unwrapExpression(expr []token) []token {
	for {
		// Trim trailing `as ...` or `satisfies ...` at depth 0
		depth := 0
		cut := len(expr)
		for i, tok := range expr {
			if tok.kind == tokPunct {
				switch tok.text {
				case "(", "{", "[":
					depth++
				case ")", "}", "]":
					depth--
				}
			}
			if depth == 0 && tok.kind == tokIdent && (tok.text == "as" || tok.text == "satisfies") {
				cut = i
				break
			}
		}
		expr = expr[:cut]

		// Unwrap outer parentheses `(expr)`
		if len(expr) >= 2 && expr[0].kind == tokPunct && expr[0].text == "(" && findMatching(expr, 0) == len(expr)-1 {
			expr = expr[1 : len(expr)-1]
			continue
		}
		return expr
	}
}

func findVariableInit(tokens []token, name string) []token {
	depth := 0
	for i := 0; i < len(tokens); i++ {
		tok := tokens[i]
		if tok.kind == tokPunct {
			switch tok.text {
			case "(", "{", "[":
				depth++
			case ")", "}", "]":
				depth--
			}
			continue
		}
		if depth != 0 || tok.kind != tokIdent {
			continue
		}
		if tok.text != "const" && tok.text != "let" && tok.text != "var" {
			continue
		}
		if i+1 < len(tokens) && tokens[i+1].kind == tokIdent && tokens[i+1].text == name {
			// Advance to `=` (skipping optional `: TypeAnnotation`)
			j := i + 2
			annDepth := 0
			for j < len(tokens) {
				if tokens[j].kind == tokPunct {
					switch tokens[j].text {
					case "(", "{", "[":
						annDepth++
					case ")", "}", "]":
						annDepth--
					case "=":
						if annDepth == 0 {
							return sliceExpression(tokens, j+1)
						}
					case ";":
						if annDepth == 0 {
							j = len(tokens)
						}
					}
				}
				j++
			}
		}
	}
	return nil
}

func resolveDefaultExportObject(tokens []token) []token {
	depth := 0
	for i := 0; i < len(tokens)-1; i++ {
		tok := tokens[i]
		if tok.kind == tokPunct {
			switch tok.text {
			case "(", "{", "[":
				depth++
			case ")", "}", "]":
				depth--
			}
			continue
		}
		if depth != 0 || tok.kind != tokIdent || tok.text != "export" {
			continue
		}
		if tokens[i+1].kind != tokIdent || tokens[i+1].text != "default" {
			continue
		}

		expr := unwrapExpression(sliceExpression(tokens, i+2))
		if len(expr) == 0 {
			return nil
		}

		// Ignore `export default function / class / interface`
		if expr[0].kind == tokIdent && (expr[0].text == "function" || expr[0].text == "class" || expr[0].text == "interface") {
			return nil
		}

		// Follow `export default myVar`
		if len(expr) == 1 && expr[0].kind == tokIdent {
			init := findVariableInit(tokens, expr[0].text)
			if len(init) == 0 {
				return nil
			}
			expr = unwrapExpression(init)
		}

		// Unwrap factory call `defineCommand({ ... })` or `defineCommand(cfg)`
		if len(expr) >= 3 && expr[0].kind == tokIdent && expr[1].kind == tokPunct && expr[1].text == "(" {
			closeIdx := findMatching(expr, 1)
			if closeIdx > 2 {
				arg := unwrapExpression(expr[2:closeIdx])
				if len(arg) == 1 && arg[0].kind == tokIdent {
					if init := findVariableInit(tokens, arg[0].text); len(init) > 0 {
						arg = unwrapExpression(init)
					}
				}
				if len(arg) >= 2 && arg[0].kind == tokPunct && arg[0].text == "{" && findMatching(arg, 0) == len(arg)-1 {
					return arg
				}
			}
		}

		// Direct object literal `export default { ... }`
		if len(expr) >= 2 && expr[0].kind == tokPunct && expr[0].text == "{" && findMatching(expr, 0) == len(expr)-1 {
			return expr
		}
	}
	return nil
}

func parseObjectProps(obj []token) []objectProp {
	if len(obj) < 2 || obj[0].kind != tokPunct || obj[0].text != "{" {
		return nil
	}
	inner := obj[1 : len(obj)-1]
	var props []objectProp

	for i := 0; i < len(inner); {
		if inner[i].kind == tokPunct && inner[i].text == "," {
			i++
			continue
		}

		// Find end of this property entry at depth 0
		end := i
		depth := 0
		for end < len(inner) {
			if inner[end].kind == tokPunct {
				switch inner[end].text {
				case "(", "{", "[":
					depth++
				case ")", "}", "]":
					depth--
				case ",":
					if depth == 0 {
						goto foundEnd
					}
				}
			}
			end++
		}
	foundEnd:
		entry := inner[i:end]
		i = end + 1

		if len(entry) == 0 || entry[0].kind == tokSpread {
			continue
		}

		// `async methodName(...) { ... }`
		if len(entry) >= 3 && entry[0].kind == tokIdent && entry[0].text == "async" &&
			(entry[1].kind == tokIdent || entry[1].kind == tokString) &&
			entry[2].kind == tokPunct && entry[2].text == "(" {
			props = append(props, objectProp{key: entry[1].text, value: entry})
			continue
		}

		if entry[0].kind != tokIdent && entry[0].kind != tokString {
			continue
		}
		key := entry[0].text

		// `key: value`
		if len(entry) >= 2 && entry[1].kind == tokPunct && entry[1].text == ":" {
			props = append(props, objectProp{key: key, value: entry[2:]})
			continue
		}

		// `methodName(...) { ... }` or shorthand `{ target }`
		props = append(props, objectProp{key: key, value: entry})
	}

	return props
}

func findProp(props []objectProp, key string) ([]token, bool) {
	for _, p := range props {
		if p.key == key {
			return p.value, true
		}
	}
	return nil, false
}

func extractStringLiteral(expr []token) (string, bool) {
	u := unwrapExpression(expr)
	if len(u) == 1 && u[0].kind == tokString {
		return u[0].text, true
	}
	return "", false
}

func extractBoolLiteral(expr []token) (bool, bool) {
	u := unwrapExpression(expr)
	if len(u) == 1 && u[0].kind == tokIdent {
		if u[0].text == "true" {
			return true, true
		}
		if u[0].text == "false" {
			return false, true
		}
	}
	return false, false
}

func extractObjectKeys(expr []token) []string {
	u := unwrapExpression(expr)
	if len(u) < 2 || u[0].kind != tokPunct || u[0].text != "{" || findMatching(u, 0) != len(u)-1 {
		return nil
	}
	props := parseObjectProps(u)
	keys := make([]string, 0, len(props))
	for _, p := range props {
		keys = append(keys, p.key)
	}
	return keys
}

func extractStaticPrimitive(expr []token) (any, bool) {
	u := unwrapExpression(expr)
	if len(u) == 1 {
		switch u[0].kind {
		case tokString:
			return u[0].text, true
		case tokNumber:
			if v, err := strconv.ParseFloat(u[0].text, 64); err == nil {
				return v, true
			}
		case tokIdent:
			switch u[0].text {
			case "true":
				return true, true
			case "false":
				return false, true
			case "null":
				return nil, true
			}
		}
	}
	if len(u) == 2 && u[0].kind == tokPunct && u[0].text == "-" && u[1].kind == tokNumber {
		if v, err := strconv.ParseFloat("-"+u[1].text, 64); err == nil {
			return v, true
		}
	}
	return nil, false
}

func extractStaticDataObject(expr []token) (map[string]any, bool) {
	u := unwrapExpression(expr)
	if len(u) < 2 || u[0].kind != tokPunct || u[0].text != "{" || findMatching(u, 0) != len(u)-1 {
		return nil, false
	}

	props := parseObjectProps(u)
	result := make(map[string]any, len(props))
	for _, p := range props {
		if val, ok := extractStaticPrimitive(p.value); ok {
			result[p.key] = val
			continue
		}
		if nested, ok := extractStaticDataObject(p.value); ok {
			result[p.key] = nested
			continue
		}
		return nil, false
	}
	return result, true
}

func extractStaticButtons(tokens []token) []StaticCallbackButtonRef {
	var refs []StaticCallbackButtonRef
	for i := 0; i < len(tokens); i++ {
		if tokens[i].kind != tokPunct || tokens[i].text != "{" {
			continue
		}
		closeIdx := findMatching(tokens, i)
		if closeIdx <= i {
			continue
		}
		props := parseObjectProps(tokens[i : closeIdx+1])
		cbkVal, hasCbk := findProp(props, "cbk")
		if !hasCbk {
			continue
		}
		cbkName, ok := extractStringLiteral(cbkVal)
		if !ok {
			continue
		}

		ref := StaticCallbackButtonRef{Cbk: cbkName}
		if dataVal, hasData := findProp(props, "data"); hasData {
			if staticData, ok := extractStaticDataObject(dataVal); ok {
				ref.HasStaticData = true
				ref.StaticData = staticData
			}
		}
		refs = append(refs, ref)
	}
	return refs
}

func ExtractCommandAST(filePath, source string) (CommandASTMetadata, error) {
	tokens, err := tokenize(filePath, source)
	if err != nil {
		return CommandASTMetadata{}, err
	}

	meta := CommandASTMetadata{
		StaticButtons: extractStaticButtons(tokens),
	}

	obj := resolveDefaultExportObject(tokens)
	if obj == nil {
		return meta, nil
	}

	props := parseObjectProps(obj)
	if v, ok := findProp(props, "name"); ok {
		if s, ok := extractStringLiteral(v); ok {
			meta.Name = s
		}
	}
	if v, ok := findProp(props, "description"); ok {
		if s, ok := extractStringLiteral(v); ok {
			meta.Description = s
			meta.HasDesc = true
		}
	}
	if v, ok := findProp(props, "access"); ok {
		if s, ok := extractStringLiteral(v); ok {
			meta.Access = s
			meta.HasAccess = true
		}
	}
	if v, ok := findProp(props, "setInMenu"); ok {
		if b, ok := extractBoolLiteral(v); ok {
			meta.SetInMenu = &b
		}
	}
	_, meta.HasRun = findProp(props, "run")

	return meta, nil
}

func ExtractCallbackAST(filePath, source string) (CallbackASTMetadata, error) {
	tokens, err := tokenize(filePath, source)
	if err != nil {
		return CallbackASTMetadata{}, err
	}

	meta := CallbackASTMetadata{
		StaticButtons: extractStaticButtons(tokens),
	}

	obj := resolveDefaultExportObject(tokens)
	if obj == nil {
		return meta, nil
	}

	props := parseObjectProps(obj)
	if v, ok := findProp(props, "access"); ok {
		if s, ok := extractStringLiteral(v); ok {
			meta.Access = s
			meta.HasAccess = true
		}
	}
	_, meta.HasSchema = findProp(props, "schema")
	_, meta.HasRun = findProp(props, "run")
	if v, ok := findProp(props, "actions"); ok {
		meta.Actions = extractObjectKeys(v)
	}

	return meta, nil
}

func ExtractSharedAST(filePath, source string) (SharedASTMetadata, error) {
	tokens, err := tokenize(filePath, source)
	if err != nil {
		return SharedASTMetadata{}, err
	}

	var meta SharedASTMetadata
	obj := resolveDefaultExportObject(tokens)
	if obj == nil {
		return meta, nil
	}

	props := parseObjectProps(obj)
	if v, ok := findProp(props, "access"); ok {
		if s, ok := extractStringLiteral(v); ok {
			meta.Access = s
			meta.HasAccess = true
		}
	}
	_, meta.HasResolve = findProp(props, "resolve")

	return meta, nil
}

func ExtractMainAST(filePath, source string) (MainASTMetadata, error) {
	tokens, err := tokenize(filePath, source)
	if err != nil {
		return MainASTMetadata{}, err
	}

	var meta MainASTMetadata
	obj := resolveDefaultExportObject(tokens)
	if obj == nil {
		return meta, nil
	}

	props := parseObjectProps(obj)
	if v, ok := findProp(props, "roles"); ok {
		meta.Roles = extractObjectKeys(v)
	}
	_, meta.HasOnAccessDenied = findProp(props, "onAccessDenied")
	_, meta.HasOnError = findProp(props, "onError")
	_, meta.HasOnShutdown = findProp(props, "onShutdown")

	return meta, nil
}
