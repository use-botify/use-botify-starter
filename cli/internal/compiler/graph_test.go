package compiler

import (
	"errors"
	"slices"
	"strings"
	"testing"
)

func TestBuildAndValidateGraph_HybridRouting(t *testing.T) {
	root := t.TempDir()

	writeTestFile(t, root, "public/welcome.png", "fake-png-bytes")
	writeTestFile(t, root, "src/main.ts", `
import { defineMain } from "botify"
export default defineMain({
  roles: { admin: () => true, mod: () => true },
})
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
  resolve() { return { isAdmin: true } },
})
`)
	writeTestFile(t, root, "src/feature/admin/_ignored/cmd.ts", `
import { defineCommand } from "botify"
export default defineCommand({ run() { return "never" } })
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
	writeTestFile(t, root, "src/feature/(moderation)/shared.ts", `
import { defineShared } from "botify"
export default defineShared({ access: "mod" })
`)
	writeTestFile(t, root, "src/feature/(moderation)/warn/cmd.ts", `
import { defineCommand } from "botify"
export default defineCommand({
  description: "Warn a user",
  setInMenu: true,
  run() { return "warned" },
})
`)

	discovered, err := DiscoverProject(root)
	if err != nil {
		t.Fatalf("DiscoverProject: %v", err)
	}
	graph, err := BuildAndValidateGraph(root, discovered)
	if err != nil {
		t.Fatalf("BuildAndValidateGraph: %v", err)
	}

	m := graph.Manifest
	if !slices.Equal(m.Roles, []string{"admin", "mod"}) {
		t.Errorf("Roles = %v, want [admin mod]", m.Roles)
	}

	gotIDs := make([]string, len(m.Commands))
	for i, c := range m.Commands {
		gotIDs[i] = c.ID
	}
	if !slices.Equal(gotIDs, []string{"admin ban", "start", "warn"}) {
		t.Errorf("Command IDs = %v, want [admin ban start warn]", gotIDs)
	}

	ban := m.Commands[0]
	if !ban.IsSubcommand || ban.Access != "admin" || ban.SetInMenu {
		t.Errorf("unexpected ban entry: %+v", ban)
	}

	warn := m.Commands[2]
	if warn.Command != "warn" || warn.Access != "mod" || !warn.SetInMenu {
		t.Errorf("unexpected warn entry: %+v", warn)
	}

	if len(m.Callbacks) != 1 || m.Callbacks[0].Key != "admin:ban:undo" || m.Callbacks[0].ShortID != "c0" {
		t.Errorf("unexpected callbacks: %+v", m.Callbacks)
	}
}

func TestBuildAndValidateGraph_ValidationErrors(t *testing.T) {
	root := t.TempDir()

	writeTestFile(t, root, "src/main.ts", `export default defineMain({ roles: { admin: () => true } })`)
	writeTestFile(t, root, "src/feature/(admin)/ban/cmd.ts", `export default defineCommand({ run() { return "a" } })`)
	writeTestFile(t, root, "src/feature/ban/cmd.ts", `export default defineCommand({ run() { return "b" } })`)
	writeTestFile(t, root, "src/feature/Invalid-Name/cmd.ts", `export default defineCommand({ setInMenu: true, run() { return "x" } })`)
	writeTestFile(t, root, "src/feature/admin/kick/cmd.ts", `
export default defineCommand({
  access: "ghost",
  setInMenu: true,
  description: "Kick",
  run() {
    return {
      text: "hi",
      buttons: [[{ text: "Big", cbk: "status:refresh", data: { payload: "`+strings.Repeat("x", 65)+`" } }]],
    }
  },
})
`)

	discovered, err := DiscoverProject(root)
	if err != nil {
		t.Fatalf("DiscoverProject: %v", err)
	}

	_, err = BuildAndValidateGraph(root, discovered)
	var compileErr *BotifyCompileError
	if !errors.As(err, &compileErr) {
		t.Fatalf("expected *BotifyCompileError, got %v", err)
	}

	codes := make([]string, len(compileErr.Diagnostics))
	for i, d := range compileErr.Diagnostics {
		codes[i] = d.Code
	}
	for _, want := range []string{
		"DUPLICATE_COMMAND",
		"INVALID_COMMAND_NAME",
		"MISSING_MENU_DESCRIPTION",
		"SUBCOMMAND_IN_MENU",
		"UNDEFINED_ROLE",
		"CALLBACK_BUDGET_EXCEEDED",
	} {
		if !slices.Contains(codes, want) {
			t.Errorf("missing expected diagnostic code %q in %v", want, codes)
		}
	}
}
