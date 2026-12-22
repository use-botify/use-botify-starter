package compiler

import (
	"slices"
	"testing"
)

func TestExtractCommandAST(t *testing.T) {
	src := `
import { defineCommand } from "botify"

export default defineCommand({
  name: "ban",
  description: "Ban a user",
  access: "admin",
  setInMenu: false,
  run({ args }) {
    return {
      text: "ok",
      buttons: [[
        { text: "Undo", cbk: "admin:ban:undo", data: { target: "alice" } },
        { text: "Dyn", cbk: "status:refresh", data: { target: args[0] } },
      ]],
    }
  },
})
`
	meta, err := ExtractCommandAST("src/feature/admin/ban/cmd.ts", src)
	if err != nil {
		t.Fatalf("ExtractCommandAST failed: %v", err)
	}

	if meta.Name != "ban" || meta.Description != "Ban a user" || meta.Access != "admin" {
		t.Errorf("unexpected metadata: %+v", meta)
	}
	if meta.SetInMenu == nil || *meta.SetInMenu != false {
		t.Errorf("SetInMenu = %v, want false", meta.SetInMenu)
	}
	if !meta.HasRun {
		t.Errorf("HasRun = false, want true")
	}
	if len(meta.StaticButtons) != 2 {
		t.Fatalf("len(StaticButtons) = %d, want 2", len(meta.StaticButtons))
	}
	if !meta.StaticButtons[0].HasStaticData || meta.StaticButtons[0].StaticData["target"] != "alice" {
		t.Errorf("button[0] = %+v, want static target=alice", meta.StaticButtons[0])
	}
	if meta.StaticButtons[1].HasStaticData {
		t.Errorf("button[1] should have HasStaticData=false for dynamic args[0]")
	}
}

func TestExtractCallbackSharedMainAST(t *testing.T) {
	cbkSrc := `
import { defineCallback } from "botify"
import { z } from "zod"
export default defineCallback({
  schema: z.object({ target: z.string() }),
  actions: {
    undo({ data }) { return data.target },
    async confirm({ data }) { return "ok" },
  },
})
`
	cbk, err := ExtractCallbackAST("cbk.ts", cbkSrc)
	if err != nil {
		t.Fatalf("ExtractCallbackAST failed: %v", err)
	}
	if !cbk.HasSchema || cbk.HasRun {
		t.Errorf("unexpected cbk flags: %+v", cbk)
	}
	if !slices.Equal(cbk.Actions, []string{"undo", "confirm"}) {
		t.Errorf("Actions = %v, want [undo confirm]", cbk.Actions)
	}

	sharedSrc := `
export default defineShared({
  access: "admin",
  async resolve({ ctx }) { return { actorId: 1 } },
})
`
	shared, err := ExtractSharedAST("shared.ts", sharedSrc)
	if err != nil {
		t.Fatalf("ExtractSharedAST failed: %v", err)
	}
	if shared.Access != "admin" || !shared.HasResolve {
		t.Errorf("unexpected shared metadata: %+v", shared)
	}

	mainSrc := `
export default defineMain({
  roles: {
    admin: async ({ ctx }) => true,
    mod: () => false,
  },
  onAccessDenied: () => ({ text: "no" }),
  onShutdown: async () => {},
})
`
	mainMeta, err := ExtractMainAST("main.ts", mainSrc)
	if err != nil {
		t.Fatalf("ExtractMainAST failed: %v", err)
	}
	if !slices.Equal(mainMeta.Roles, []string{"admin", "mod"}) {
		t.Errorf("Roles = %v, want [admin mod]", mainMeta.Roles)
	}
	if !mainMeta.HasOnAccessDenied || mainMeta.HasOnError || !mainMeta.HasOnShutdown {
		t.Errorf("unexpected main hooks: %+v", mainMeta)
	}
}

func TestSyntaxErrorDetection(t *testing.T) {
	_, err := ExtractCommandAST("src/cmd.ts", `export default { run() { return ((( `)
	if err == nil {
		t.Fatal("expected syntax error for unclosed parens, got nil")
	}
}
