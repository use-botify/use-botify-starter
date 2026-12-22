package compiler

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestBundleDevAndProduction(t *testing.T) {
	root := t.TempDir()

	writeTestFile(t, root, "package.json", `{"name":"fixture-bot","type":"module"}`)
	// Minimal local stub so esbuild resolves @botify/core inside t.TempDir()
	writeTestFile(t, root, "node_modules/@botify/core/package.json", `{"name":"@botify/core","type":"module","exports":"./index.js"}`)
	writeTestFile(t, root, "node_modules/@botify/core/index.js", `export async function startBotifyServer() {}`)

	writeTestFile(t, root, "src/main.ts", `export default { roles: { admin: () => true } }`)
	writeTestFile(t, root, "src/cmd.ts", `export default { description: "Start", run() { return "hello" } }`)

	devRes, err := CompileForDev(root)
	if err != nil {
		t.Fatalf("CompileForDev failed: %v", err)
	}
	if !fileExists(devRes.DevBundle.OutFile) {
		t.Fatalf("dev bundle missing at %s", devRes.DevBundle.OutFile)
	}

	prodRes, err := BuildProject(root)
	if err != nil {
		t.Fatalf("BuildProject failed: %v", err)
	}
	if !fileExists(prodRes.Bundle.OutFile) {
		t.Fatalf("prod bundle missing at %s", prodRes.Bundle.OutFile)
	}
	if !fileExists(prodRes.Bundle.OutFile + ".map") {
		t.Fatalf("prod sourcemap missing at %s.map", prodRes.Bundle.OutFile)
	}

	outBytes, err := os.ReadFile(prodRes.Bundle.OutFile)
	if err != nil {
		t.Fatalf("read server.mjs: %v", err)
	}
	if !strings.Contains(string(outBytes), "startBotifyServer") {
		t.Errorf("server.mjs does not contain bundled startBotifyServer")
	}

	relOut, err := filepath.Rel(root, prodRes.Bundle.OutFile)
	if err != nil || filepath.ToSlash(relOut) != ".botify/dist/server.mjs" {
		t.Errorf("unexpected prod output path: %s", relOut)
	}
}
