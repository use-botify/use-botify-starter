package scaffold

import (
	"encoding/json"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"github.com/use-botify/use-botify-starter/cli/internal/compiler"
)

func TestScaffoldProject_CompilesWithGoCompiler(t *testing.T) {
	tmpRoot := t.TempDir()
	targetDir := filepath.Join(tmpRoot, "my-awesome-bot")

	res, err := ScaffoldProject(Options{
		TargetDir:   targetDir,
		ProjectName: "my-awesome-bot",
		Transport:   "webhook",
	})
	if err != nil {
		t.Fatalf("ScaffoldProject failed: %v", err)
	}

	for _, wantFile := range []string{
		"package.json",
		"biome.json",
		".gitignore",
		".env.example",
		"env.ts",
		"public/welcome.png",
		"src/main.ts",
		"src/cmd.ts",
		"src/feature/status/cmd.ts",
		"src/feature/admin/ban/cmd.ts",
	} {
		if !slices.Contains(res.FilesCreated, wantFile) {
			t.Errorf("missing created file %q in %v", wantFile, res.FilesCreated)
		}
	}

	pkgRaw, err := os.ReadFile(filepath.Join(targetDir, "package.json"))
	if err != nil {
		t.Fatalf("read package.json: %v", err)
	}
	var pkg struct {
		Name string `json:"name"`
	}
	if err := json.Unmarshal(pkgRaw, &pkg); err != nil {
		t.Fatalf("parse package.json: %v", err)
	}
	if pkg.Name != "my-awesome-bot" {
		t.Errorf("package.json name = %q, want %q", pkg.Name, "my-awesome-bot")
	}

	mainRaw, err := os.ReadFile(filepath.Join(targetDir, "src", "main.ts"))
	if err != nil {
		t.Fatalf("read src/main.ts: %v", err)
	}
	if !strings.Contains(string(mainRaw), `mode: "webhook"`) {
		t.Errorf("src/main.ts did not switch to webhook mode")
	}

	// End-to-end check: run the Go compiler on the scaffolded project
	compiled, err := compiler.CompileProject(targetDir)
	if err != nil {
		t.Fatalf("CompileProject on scaffolded project failed: %v", err)
	}

	cmdIDs := make([]string, len(compiled.Manifest.Commands))
	for i, c := range compiled.Manifest.Commands {
		cmdIDs[i] = c.ID
	}
	if !slices.Equal(cmdIDs, []string{"admin ban", "start", "status"}) {
		t.Errorf("commands = %v, want [admin ban start status]", cmdIDs)
	}

	cbkKeys := make([]string, len(compiled.Manifest.Callbacks))
	for i, c := range compiled.Manifest.Callbacks {
		cbkKeys[i] = c.Key
	}
	if !slices.Equal(cbkKeys, []string{"admin:ban:undo", "status:refresh"}) {
		t.Errorf("callbacks = %v, want [admin:ban:undo status:refresh]", cbkKeys)
	}

	if _, ok := compiled.Manifest.Assets["/welcome.png"]; !ok {
		t.Errorf("missing /welcome.png in compiled manifest assets")
	}
}

func TestScaffoldProject_RefusesNonEmptyDirectory(t *testing.T) {
	tmpRoot := t.TempDir()
	if err := os.WriteFile(filepath.Join(tmpRoot, "existing.txt"), []byte("hi"), 0o644); err != nil {
		t.Fatal(err)
	}

	_, err := ScaffoldProject(Options{TargetDir: tmpRoot})
	if err == nil || !strings.Contains(err.Error(), "already exists and is not empty") {
		t.Fatalf("expected non-empty directory error, got %v", err)
	}
}
