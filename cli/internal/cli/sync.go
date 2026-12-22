package cli

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"time"

	"github.com/use-botify/use-botify-starter/cli/internal/compiler"
)

type BotCommand struct {
	Command     string `json:"command"`
	Description string `json:"description"`
}

type BotCommandScope map[string]any

type ScopedCommandGroup struct {
	Scope    BotCommandScope `json:"scope"`
	Commands []BotCommand    `json:"commands"`
}

type SyncState struct {
	Hash     string               `json:"hash"`
	Commands []BotCommand         `json:"commands"`
	Scopes   []ScopedCommandGroup `json:"scopes,omitempty"`
	SyncedAt string               `json:"syncedAt"`
}

// TelegramMenuAPI abstracts Telegram's menu endpoints so tests can swap in a mock.
type TelegramMenuAPI interface {
	SetMyCommands(ctx context.Context, commands []BotCommand, scope BotCommandScope) error
	DeleteMyCommands(ctx context.Context, scope BotCommandScope) error
}

type TelegramHTTPClient struct {
	Token      string
	BaseURL    string
	HTTPClient *http.Client
}

func NewTelegramHTTPClient(token string) *TelegramHTTPClient {
	return &TelegramHTTPClient{
		Token:      token,
		BaseURL:    "https://api.telegram.org",
		HTTPClient: &http.Client{Timeout: 15 * time.Second},
	}
}

func (c *TelegramHTTPClient) call(ctx context.Context, method string, payload any) error {
	baseURL := strings.TrimRight(c.BaseURL, "/")
	if baseURL == "" {
		baseURL = "https://api.telegram.org"
	}
	client := c.HTTPClient
	if client == nil {
		client = &http.Client{Timeout: 15 * time.Second}
	}

	bodyBytes, err := json.Marshal(payload)
	if err != nil {
		return err
	}

	url := fmt.Sprintf("%s/bot%s/%s", baseURL, c.Token, method)
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, url, bytes.NewReader(bodyBytes))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/json")

	resp, err := client.Do(req)
	if err != nil {
		return fmt.Errorf("telegram %s request failed: %w", method, err)
	}
	defer resp.Body.Close()

	rawResp, err := io.ReadAll(resp.Body)
	if err != nil {
		return err
	}

	var parsed struct {
		OK          bool   `json:"ok"`
		Description string `json:"description"`
	}
	if err := json.Unmarshal(rawResp, &parsed); err != nil {
		return fmt.Errorf("telegram %s returned HTTP %d: %s", method, resp.StatusCode, string(rawResp))
	}
	if !parsed.OK {
		return fmt.Errorf("telegram %s failed (HTTP %d): %s", method, resp.StatusCode, parsed.Description)
	}
	return nil
}

func (c *TelegramHTTPClient) SetMyCommands(ctx context.Context, commands []BotCommand, scope BotCommandScope) error {
	payload := map[string]any{
		"commands": commands,
	}
	if len(scope) > 0 && scope["type"] != "default" {
		payload["scope"] = scope
	}
	return c.call(ctx, "setMyCommands", payload)
}

func (c *TelegramHTTPClient) DeleteMyCommands(ctx context.Context, scope BotCommandScope) error {
	payload := map[string]any{}
	if len(scope) > 0 {
		payload["scope"] = scope
	}
	return c.call(ctx, "deleteMyCommands", payload)
}

type SyncMenuOptions struct {
	ProjectRoot string
	Token       string
	DryRun      bool
	Force       bool
	Clear       bool
	Scopes      map[string]BotCommandScope
	API         TelegramMenuAPI
}

type SyncMenuResult struct {
	Action       string // "cleared" | "dry-run" | "skipped" | "synced"
	Commands     []BotCommand
	Scopes       []ScopedCommandGroup
	Hash         string
	PreviousHash string
}

func scopeJSONKey(scope BotCommandScope) string {
	raw, _ := json.Marshal(scope)
	return string(raw)
}

func ExtractScopedMenuCommands(manifest compiler.BotifyManifest, roleScopes map[string]BotCommandScope) []ScopedCommandGroup {
	byScopeKey := make(map[string]*ScopedCommandGroup)

	for _, cmd := range manifest.Commands {
		if !cmd.SetInMenu || cmd.IsSubcommand || cmd.Description == "" {
			continue
		}

		var scope BotCommandScope
		if cmd.Access != "" {
			if custom, ok := roleScopes[cmd.Access]; ok {
				scope = custom
			} else {
				scope = BotCommandScope{"type": "all_chat_administrators"}
			}
		} else {
			scope = BotCommandScope{"type": "default"}
		}

		key := scopeJSONKey(scope)
		group, exists := byScopeKey[key]
		if !exists {
			group = &ScopedCommandGroup{
				Scope:    scope,
				Commands: []BotCommand{},
			}
			byScopeKey[key] = group
		}

		group.Commands = append(group.Commands, BotCommand{
			Command:     cmd.Command,
			Description: cmd.Description,
		})
	}

	groups := make([]ScopedCommandGroup, 0, len(byScopeKey))
	for _, g := range byScopeKey {
		slices.SortFunc(g.Commands, func(a, b BotCommand) int {
			return strings.Compare(a.Command, b.Command)
		})
		groups = append(groups, *g)
	}

	slices.SortFunc(groups, func(a, b ScopedCommandGroup) int {
		return strings.Compare(scopeJSONKey(a.Scope), scopeJSONKey(b.Scope))
	})

	return groups
}

func ExtractMenuCommands(manifest compiler.BotifyManifest) []BotCommand {
	commands := []BotCommand{}
	for _, cmd := range manifest.Commands {
		if !cmd.SetInMenu || cmd.IsSubcommand || cmd.Description == "" {
			continue
		}
		commands = append(commands, BotCommand{
			Command:     cmd.Command,
			Description: cmd.Description,
		})
	}
	slices.SortFunc(commands, func(a, b BotCommand) int {
		return strings.Compare(a.Command, b.Command)
	})
	return commands
}

func ComputeMenuHash(payload any) string {
	raw, _ := json.Marshal(payload)
	sum := sha256.Sum256(raw)
	return hex.EncodeToString(sum[:])
}

func syncStatePath(projectRoot string) string {
	return filepath.Join(projectRoot, ".botify", "sync-state.json")
}

func ReadSyncState(projectRoot string) *SyncState {
	raw, err := os.ReadFile(syncStatePath(projectRoot))
	if err != nil {
		return nil
	}
	var state SyncState
	if err := json.Unmarshal(raw, &state); err != nil {
		return nil
	}
	return &state
}

func WriteSyncState(projectRoot string, state SyncState) error {
	target := syncStatePath(projectRoot)
	if err := os.MkdirAll(filepath.Dir(target), 0o755); err != nil {
		return err
	}
	raw, err := json.MarshalIndent(state, "", "  ")
	if err != nil {
		return err
	}
	return os.WriteFile(target, append(raw, '\n'), 0o644)
}

func SyncCommandMenu(ctx context.Context, opts SyncMenuOptions) (*SyncMenuResult, error) {
	compiled, err := compiler.CompileProject(opts.ProjectRoot)
	if err != nil {
		return nil, err
	}

	scopes := ExtractScopedMenuCommands(compiled.Manifest, opts.Scopes)
	commands := ExtractMenuCommands(compiled.Manifest)
	hash := ComputeMenuHash(scopes)
	previous := ReadSyncState(opts.ProjectRoot)

	prevHash := ""
	if previous != nil {
		prevHash = previous.Hash
	}

	resolveAPI := func() (TelegramMenuAPI, error) {
		if opts.API != nil {
			return opts.API, nil
		}
		token := opts.Token
		if token == "" {
			token = os.Getenv("BOT_TOKEN")
		}
		if token == "" {
			return nil, errors.New("BOT_TOKEN is required to sync commands with Telegram (use --dry-run to preview without a token)")
		}
		return NewTelegramHTTPClient(token), nil
	}

	if opts.Clear {
		emptyHash := ComputeMenuHash([]ScopedCommandGroup{})
		if opts.DryRun {
			return &SyncMenuResult{
				Action:       "dry-run",
				Commands:     []BotCommand{},
				Scopes:       []ScopedCommandGroup{},
				Hash:         emptyHash,
				PreviousHash: prevHash,
			}, nil
		}

		api, err := resolveAPI()
		if err != nil {
			return nil, err
		}

		scopesToClear := []ScopedCommandGroup{{Scope: BotCommandScope{"type": "default"}}}
		if previous != nil && len(previous.Scopes) > 0 {
			scopesToClear = previous.Scopes
		}
		for _, g := range scopesToClear {
			if err := api.DeleteMyCommands(ctx, g.Scope); err != nil {
				return nil, err
			}
		}
		_ = os.Remove(syncStatePath(opts.ProjectRoot))

		return &SyncMenuResult{
			Action:       "cleared",
			Commands:     []BotCommand{},
			Scopes:       []ScopedCommandGroup{},
			Hash:         emptyHash,
			PreviousHash: prevHash,
		}, nil
	}

	if !opts.Force && previous != nil && previous.Hash == hash {
		return &SyncMenuResult{
			Action:       "skipped",
			Commands:     commands,
			Scopes:       scopes,
			Hash:         hash,
			PreviousHash: prevHash,
		}, nil
	}

	if opts.DryRun {
		return &SyncMenuResult{
			Action:       "dry-run",
			Commands:     commands,
			Scopes:       scopes,
			Hash:         hash,
			PreviousHash: prevHash,
		}, nil
	}

	api, err := resolveAPI()
	if err != nil {
		return nil, err
	}

	for _, g := range scopes {
		if err := api.SetMyCommands(ctx, g.Commands, g.Scope); err != nil {
			return nil, err
		}
	}

	if err := WriteSyncState(opts.ProjectRoot, SyncState{
		Hash:     hash,
		Commands: commands,
		Scopes:   scopes,
		SyncedAt: time.Now().UTC().Format(time.RFC3339),
	}); err != nil {
		return nil, err
	}

	return &SyncMenuResult{
		Action:       "synced",
		Commands:     commands,
		Scopes:       scopes,
		Hash:         hash,
		PreviousHash: prevHash,
	}, nil
}
