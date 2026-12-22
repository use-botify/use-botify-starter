package cli

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
)

type mockMenuAPI struct {
	setCalls    []ScopedCommandGroup
	deleteCalls []BotCommandScope
}

func (m *mockMenuAPI) SetMyCommands(_ context.Context, commands []BotCommand, scope BotCommandScope) error {
	m.setCalls = append(m.setCalls, ScopedCommandGroup{Scope: scope, Commands: commands})
	return nil
}

func (m *mockMenuAPI) DeleteMyCommands(_ context.Context, scope BotCommandScope) error {
	m.deleteCalls = append(m.deleteCalls, scope)
	return nil
}

func writeFixture(t *testing.T, root, rel, content string) {
	t.Helper()
	abs := filepath.Join(root, filepath.FromSlash(rel))
	if err := os.MkdirAll(filepath.Dir(abs), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(abs, []byte(content), 0o644); err != nil {
		t.Fatal(err)
	}
}

func TestSyncCommandMenu_Lifecycle(t *testing.T) {
	root := t.TempDir()
	writeFixture(t, root, "src/cmd.ts", `export default { description: "Start the bot", run() { return "hi" } }`)

	ctx := context.Background()
	api := &mockMenuAPI{}

	// 1. Dry-run does not call API
	dry, err := SyncCommandMenu(ctx, SyncMenuOptions{ProjectRoot: root, DryRun: true, API: api})
	if err != nil {
		t.Fatalf("dry-run failed: %v", err)
	}
	if dry.Action != "dry-run" || len(dry.Commands) != 1 || len(api.setCalls) != 0 {
		t.Fatalf("unexpected dry-run result: %+v, calls=%d", dry, len(api.setCalls))
	}

	// 2. First sync pushes to API
	synced, err := SyncCommandMenu(ctx, SyncMenuOptions{ProjectRoot: root, API: api})
	if err != nil {
		t.Fatalf("sync failed: %v", err)
	}
	if synced.Action != "synced" || len(api.setCalls) != 1 {
		t.Fatalf("unexpected sync result: %+v", synced)
	}

	// 3. Second sync skips when hash matches
	skipped, err := SyncCommandMenu(ctx, SyncMenuOptions{ProjectRoot: root, API: api})
	if err != nil {
		t.Fatalf("skip check failed: %v", err)
	}
	if skipped.Action != "skipped" || len(api.setCalls) != 1 {
		t.Fatalf("expected skipped, got %+v", skipped)
	}

	// 4. --force pushes again
	forced, err := SyncCommandMenu(ctx, SyncMenuOptions{ProjectRoot: root, Force: true, API: api})
	if err != nil {
		t.Fatalf("force sync failed: %v", err)
	}
	if forced.Action != "synced" || len(api.setCalls) != 2 {
		t.Fatalf("expected forced sync, got %+v", forced)
	}

	// 5. --clear deletes commands and removes sync-state.json
	cleared, err := SyncCommandMenu(ctx, SyncMenuOptions{ProjectRoot: root, Clear: true, API: api})
	if err != nil {
		t.Fatalf("clear failed: %v", err)
	}
	if cleared.Action != "cleared" || len(api.deleteCalls) != 1 {
		t.Fatalf("unexpected clear result: %+v", cleared)
	}
	if _, err := os.Stat(syncStatePath(root)); !os.IsNotExist(err) {
		t.Fatalf("expected sync-state.json to be removed")
	}
}

func TestSyncCommandMenu_ScopedAndHTTPClient(t *testing.T) {
	root := t.TempDir()
	writeFixture(t, root, "src/main.ts", `export default { roles: { admin: () => true } }`)
	writeFixture(t, root, "src/cmd.ts", `export default { description: "Start", run() { return "hi" } }`)
	writeFixture(t, root, "src/feature/admin/cmd.ts", `export default { description: "Admin tools", access: "admin", setInMenu: true, run() { return "adm" } }`)

	var receivedPaths []string
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		receivedPaths = append(receivedPaths, r.URL.Path)
		var body map[string]any
		_ = json.NewDecoder(r.Body).Decode(&body)
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"ok":true,"result":true}`))
	}))
	defer server.Close()

	httpAPI := NewTelegramHTTPClient("123:TEST")
	httpAPI.BaseURL = server.URL

	res, err := SyncCommandMenu(context.Background(), SyncMenuOptions{
		ProjectRoot: root,
		API:         httpAPI,
		Scopes: map[string]BotCommandScope{
			"admin": {"type": "all_chat_administrators"},
		},
	})
	if err != nil {
		t.Fatalf("scoped sync failed: %v", err)
	}
	if res.Action != "synced" || len(res.Scopes) != 2 || len(receivedPaths) != 2 {
		t.Fatalf("unexpected scoped result: scopes=%d requests=%d", len(res.Scopes), len(receivedPaths))
	}
	if receivedPaths[0] != "/bot123:TEST/setMyCommands" {
		t.Errorf("unexpected endpoint path: %s", receivedPaths[0])
	}
}
