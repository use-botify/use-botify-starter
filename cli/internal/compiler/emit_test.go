package compiler

import (
	"os"
	"strings"
	"testing"
)

func TestCompileProject_EmitsBotifyArtifacts(t *testing.T) {
	root := t.TempDir()

	writeTestFile(t, root, "public/welcome.png", "fake-png")
	writeTestFile(t, root, "src/main.ts", `
import { defineMain } from "botify"
export default defineMain({ roles: { admin: () => true } })
`)
	writeTestFile(t, root, "src/cmd.ts", `
import { defineCommand } from "botify"
export default defineCommand({
  description: "Start bot",
  run() { return "hi" },
})
`)
	writeTestFile(t, root, "src/feature/admin/shared.ts", `
import { defineShared } from "botify"
export default defineShared({
  access: "admin",
  resolve() { return { actorId: 1 } },
})
`)
	writeTestFile(t, root, "src/feature/admin/ban/cmd.ts", `
import { defineCommand } from "botify"
export default defineCommand({
  description: "Ban a user",
  run() { return "banned" },
})
`)
	writeTestFile(t, root, "src/feature/admin/ban/cbk.ts", `
import { defineCallback } from "botify"
import { z } from "zod"
export default defineCallback({
  schema: z.object({ target: z.string() }),
  actions: { undo({ data }) { return data.target } },
})
`)

	res, err := CompileProject(root)
	if err != nil {
		t.Fatalf("CompileProject failed: %v", err)
	}

	manifestBytes, err := os.ReadFile(res.Artifacts.ManifestPath)
	if err != nil {
		t.Fatalf("read manifest.json: %v", err)
	}
	if !strings.Contains(string(manifestBytes), `"admin:ban:undo"`) {
		t.Errorf("manifest.json missing callback entry")
	}

	typesBytes, err := os.ReadFile(res.Artifacts.TypesPath)
	if err != nil {
		t.Fatalf("read types.d.ts: %v", err)
	}
	typesStr := string(typesBytes)
	for _, want := range []string{
		`assets: "/welcome.png"`,
		`roles: "admin"`,
		`"admin:ban:undo": BotifyExtractCbkData<typeof import("../src/feature/admin/ban/cbk").default>`,
		`BotifyExtractShared<typeof import("../src/feature/admin/shared").default>`,
	} {
		if !strings.Contains(typesStr, want) {
			t.Errorf("types.d.ts missing %q\ngot:\n%s", want, typesStr)
		}
	}

	routesBytes, err := os.ReadFile(res.Artifacts.RoutesPath)
	if err != nil {
		t.Fatalf("read routes.gen.ts: %v", err)
	}
	routesStr := string(routesBytes)
	for _, want := range []string{
		`import mainConfig from "../src/main"`,
		`import shared_0 from "../src/feature/admin/shared"`,
		`sharedModules: [shared_0]`,
		`export const routes: BotifyRoutesModule`,
	} {
		if !strings.Contains(routesStr, want) {
			t.Errorf("routes.gen.ts missing %q\ngot:\n%s", want, routesStr)
		}
	}
}
