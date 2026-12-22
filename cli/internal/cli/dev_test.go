package cli

import (
	"context"
	"io"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"
)

type mockDevShell struct {
	mu      sync.Mutex
	starts  *int
	stops   *int
	swapped *[]string
}

func (m *mockDevShell) Start(_ context.Context) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	*m.starts++
	return nil
}

func (m *mockDevShell) SwapRoutes(_ context.Context, chunkFile string) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	*m.swapped = append(*m.swapped, chunkFile)
	return nil
}

func (m *mockDevShell) Stop() error {
	m.mu.Lock()
	defer m.mu.Unlock()
	*m.stops++
	return nil
}

func TestRunDevServer_HotSwapErrorIsolationAndAssets(t *testing.T) {
	root := t.TempDir()
	writeFixture(t, root, "public/a.txt", "v1")
	writeFixture(t, root, "src/main.ts", `export default { roles: {} }`)
	writeFixture(t, root, "src/cmd.ts", `export default { description: "Start", run() { return "reply-v1" } }`)

	var mu sync.Mutex
	starts := 0
	stops := 0
	var swapped []string

	factory := func(_ DevShellOptions) DevShell {
		return &mockDevShell{starts: &starts, stops: &stops, swapped: &swapped}
	}

	ctx, cancel := context.WithCancel(context.Background())
	readyCh := make(chan struct{})
	reloadCh := make(chan DevReloadEvent, 8)
	doneCh := make(chan error, 1)

	go func() {
		doneCh <- RunDevServer(ctx, DevServerOptions{
			ProjectRoot:   root,
			Token:         "123456:DEV_TEST",
			DebounceDelay: 30 * time.Millisecond,
			Stdout:        io.Discard,
			Stderr:        io.Discard,
			CreateShell:   factory,
			OnReady:       func() { close(readyCh) },
			OnReload:      func(ev DevReloadEvent) { reloadCh <- ev },
		})
	}()

	waitReload := func(t *testing.T) DevReloadEvent {
		t.Helper()
		select {
		case ev := <-reloadCh:
			return ev
		case <-time.After(3 * time.Second):
			t.Fatal("timed out waiting for dev reload event")
			return DevReloadEvent{}
		}
	}

	<-readyCh

	mu.Lock()
	if starts != 1 || len(swapped) != 1 {
		t.Fatalf("initial state: starts=%d swapped=%d, want 1/1", starts, len(swapped))
	}
	mu.Unlock()

	// 1. Edit src/cmd.ts -> hot-swaps without restarting shell
	writeFixture(t, root, "src/cmd.ts", `export default { description: "Start", run() { return "reply-v2" } }`)
	ev1 := waitReload(t)
	if ev1.Kind != "route" || ev1.Err != nil {
		t.Fatalf("ev1 = %+v, want route/nil", ev1)
	}
	if starts != 1 || len(swapped) != 2 {
		t.Fatalf("after route edit: starts=%d swapped=%d, want 1/2", starts, len(swapped))
	}

	// 2. Introduce syntax error -> isolated, previous handler stays active
	writeFixture(t, root, "src/cmd.ts", `export default { description: "Start", run() { return ((( `)
	ev2 := waitReload(t)
	if ev2.Kind != "route" || ev2.Err == nil {
		t.Fatalf("ev2 = %+v, want route with error", ev2)
	}
	if len(swapped) != 2 {
		t.Fatalf("swapped count changed on broken compile: %d", len(swapped))
	}

	// 3. Fix src/cmd.ts -> hot-swaps cleanly
	writeFixture(t, root, "src/cmd.ts", `export default { description: "Start", run() { return "reply-v3" } }`)
	evFix := waitReload(t)
	if evFix.Kind != "route" || evFix.Err != nil {
		t.Fatalf("evFix = %+v, want route/nil", evFix)
	}
	if len(swapped) != 3 {
		t.Fatalf("after fix: swapped=%d, want 3", len(swapped))
	}

	// 4. Add public/b.txt -> refreshes types.d.ts without swapping routes
	writeFixture(t, root, "public/b.txt", "v2")
	ev3 := waitReload(t)
	if ev3.Kind != "asset" || ev3.Err != nil {
		t.Fatalf("ev3 = %+v, want asset/nil", ev3)
	}
	typesRaw, err := os.ReadFile(filepath.Join(root, ".botify", "types.d.ts"))
	if err != nil {
		t.Fatalf("read types.d.ts: %v", err)
	}
	if !strings.Contains(string(typesRaw), `"/b.txt"`) {
		t.Errorf("types.d.ts missing /b.txt")
	}
	if len(swapped) != 3 {
		t.Fatalf("asset change should not swap routes; swapped=%d", len(swapped))
	}

	// 5. Edit src/main.ts -> gracefully stops old shell and boots a fresh one
	writeFixture(t, root, "src/main.ts", `export default { roles: { admin: () => true } }`)
	ev4 := waitReload(t)
	if ev4.Kind != "main" || ev4.Err != nil {
		t.Fatalf("ev4 = %+v, want main/nil", ev4)
	}
	if starts != 2 || stops != 1 || len(swapped) != 4 {
		t.Fatalf("after main edit: starts=%d stops=%d swapped=%d, want 2/1/4", starts, stops, len(swapped))
	}

	cancel()
	if err := <-doneCh; err != nil {
		t.Fatalf("RunDevServer exited with error: %v", err)
	}
	if stops != 2 {
		t.Fatalf("final stops = %d, want 2", stops)
	}
}
