package compiler

import (
	"os"
	"path/filepath"
	"slices"
	"testing"
)

func writeTestFile(t *testing.T, root, rel, content string) {
	t.Helper()
	abs := filepath.Join(root, rel)
	if err := os.MkdirAll(filepath.Dir(abs), 0o755); err != nil {
		t.Fatalf("mkdir %s: %v", abs, err)
	}
	if err := os.WriteFile(abs, []byte(content), 0o644); err != nil {
		t.Fatalf("write %s: %v", abs, err)
	}
}

func TestDiscoverProject(t *testing.T) {
	root := t.TempDir()

	writeTestFile(t, root, "public/welcome.png", "fake-png")
	writeTestFile(t, root, "public/_draft/hidden.png", "ignore-me")
	writeTestFile(t, root, "src/main.ts", "export default {}")
	writeTestFile(t, root, "src/cmd.ts", "export default {}")
	writeTestFile(t, root, "src/feature/status/cmd.ts", "export default {}")
	writeTestFile(t, root, "src/feature/status/cbk.ts", "export default {}")
	writeTestFile(t, root, "src/feature/admin/shared.ts", "export default {}")
	writeTestFile(t, root, "src/feature/admin/ban/cmd.ts", "export default {}")
	writeTestFile(t, root, "src/feature/admin/_ignored/cmd.ts", "export default {}")

	got, err := DiscoverProject(root)
	if err != nil {
		t.Fatalf("DiscoverProject failed: %v", err)
	}

	if got.MainFile != "src/main.ts" {
		t.Errorf("MainFile = %q, want %q", got.MainFile, "src/main.ts")
	}
	if got.RootCommandFile != "src/cmd.ts" {
		t.Errorf("RootCommandFile = %q, want %q", got.RootCommandFile, "src/cmd.ts")
	}

	wantCmds := []string{
		"src/feature/admin/ban/cmd.ts",
		"src/feature/status/cmd.ts",
	}
	if !slices.Equal(got.FeatureCommandFiles, wantCmds) {
		t.Errorf("FeatureCommandFiles = %v, want %v", got.FeatureCommandFiles, wantCmds)
	}

	wantCbks := []string{"src/feature/status/cbk.ts"}
	if !slices.Equal(got.FeatureCallbackFiles, wantCbks) {
		t.Errorf("FeatureCallbackFiles = %v, want %v", got.FeatureCallbackFiles, wantCbks)
	}

	wantShared := []string{"src/feature/admin/shared.ts"}
	if !slices.Equal(got.FeatureSharedFiles, wantShared) {
		t.Errorf("FeatureSharedFiles = %v, want %v", got.FeatureSharedFiles, wantShared)
	}

	if len(got.Assets) != 1 {
		t.Fatalf("len(Assets) = %d, want 1", len(got.Assets))
	}
	asset, ok := got.Assets["/welcome.png"]
	if !ok {
		t.Fatalf("missing /welcome.png asset")
	}
	if asset.Size != int64(len("fake-png")) {
		t.Errorf("asset.Size = %d, want %d", asset.Size, len("fake-png"))
	}
}
