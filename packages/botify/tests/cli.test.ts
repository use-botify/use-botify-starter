import fs from "node:fs"
import os from "node:os"
import path from "node:path"

import type { BotifyManifest } from "@botify/core"
import { describe, expect, it, vi } from "vitest"

import { formatRoutesTable } from "../src/routes-table"
import { syncCommandMenu } from "../src/sync"

describe("formatRoutesTable", () => {
  it("renders commands, callbacks, and assets tables", () => {
    const manifest: BotifyManifest = {
      version: 1,
      generatedAt: "2026-12-22T00:00:00.000Z",
      roles: ["admin"],
      commands: [
        {
          id: "start",
          filePath: "src/cmd.ts",
          command: "start",
          subcommandPath: [],
          isRoot: true,
          isSubcommand: false,
          description: "Start",
          setInMenu: true,
          sharedChain: [],
        },
        {
          id: "admin ban",
          filePath: "src/feature/admin/ban/cmd.ts",
          command: "admin",
          subcommandPath: ["ban"],
          isRoot: false,
          isSubcommand: true,
          access: "admin",
          setInMenu: false,
          sharedChain: ["src/feature/admin/shared.ts"],
        },
      ],
      callbacks: [
        {
          id: "admin:ban:undo",
          shortId: "c0",
          key: "admin:ban:undo",
          filePath: "src/feature/admin/ban/cbk.ts",
          action: "undo",
          access: "admin",
          hasSchema: true,
          sharedChain: ["src/feature/admin/shared.ts"],
        },
      ],
      callbackShortIds: { "admin:ban:undo": "c0" },
      assets: {
        "/welcome.png": {
          assetPath: "/welcome.png",
          filePath: "public/welcome.png",
          sha256: "abcdef1234567890",
          size: 128,
        },
      },
    }

    const output = formatRoutesTable(manifest)
    expect(output).toContain("/start")
    expect(output).toContain("/admin ban <args>")
    expect(output).toContain("admin:ban:undo")
    expect(output).toContain("c0")
    expect(output).toContain("/welcome.png")
  })
})

describe("syncCommandMenu", () => {
  it("supports dry-run, hash caching, --force, and --clear", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "botify-sync-"))
    fs.mkdirSync(path.join(root, "src"), { recursive: true })
    fs.writeFileSync(
      path.join(root, "src", "cmd.ts"),
      `export default { description: "Start the bot", run() { return "hi" } }\n`,
      "utf8"
    )

    const setMyCommands = vi.fn(async (): Promise<true> => true)
    const deleteMyCommands = vi.fn(async (): Promise<true> => true)
    const api = { setMyCommands, deleteMyCommands }

    try {
      const dry = await syncCommandMenu({
        projectRoot: root,
        dryRun: true,
        api,
      })
      expect(dry.action).toBe("dry-run")
      expect(dry.commands).toEqual([
        { command: "start", description: "Start the bot" },
      ])
      expect(setMyCommands).not.toHaveBeenCalled()

      const synced = await syncCommandMenu({ projectRoot: root, api })
      expect(synced.action).toBe("synced")
      expect(setMyCommands).toHaveBeenCalledTimes(1)

      const skipped = await syncCommandMenu({ projectRoot: root, api })
      expect(skipped.action).toBe("skipped")
      expect(setMyCommands).toHaveBeenCalledTimes(1)

      const forced = await syncCommandMenu({
        projectRoot: root,
        force: true,
        api,
      })
      expect(forced.action).toBe("synced")
      expect(setMyCommands).toHaveBeenCalledTimes(2)

      const cleared = await syncCommandMenu({
        projectRoot: root,
        clear: true,
        api,
      })
      expect(cleared.action).toBe("cleared")
      expect(deleteMyCommands).toHaveBeenCalledTimes(1)
      expect(fs.existsSync(path.join(root, ".botify", "sync-state.json"))).toBe(
        false
      )
    } finally {
      fs.rmSync(root, { recursive: true, force: true })
    }
  })

  it("syncs restricted commands under scoped menus separately from public commands", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "botify-scoped-sync-"))
    fs.mkdirSync(path.join(root, "src", "feature", "admin"), {
      recursive: true,
    })
    fs.writeFileSync(
      path.join(root, "src", "main.ts"),
      `export default { roles: { admin: () => true } }\n`,
      "utf8"
    )
    fs.writeFileSync(
      path.join(root, "src", "cmd.ts"),
      `export default { description: "Start", run() { return "hi" } }\n`,
      "utf8"
    )
    fs.writeFileSync(
      path.join(root, "src", "feature", "admin", "cmd.ts"),
      `export default { description: "Admin tools", access: "admin", setInMenu: true, run() { return "adm" } }\n`,
      "utf8"
    )

    const setMyCommands = vi.fn(async (): Promise<true> => true)
    const deleteMyCommands = vi.fn(async (): Promise<true> => true)
    const api = { setMyCommands, deleteMyCommands }

    try {
      const res = await syncCommandMenu({
        projectRoot: root,
        api,
        scopes: {
          admin: { type: "all_chat_administrators" },
        },
      })
      expect(res.action).toBe("synced")
      expect(res.scopes).toHaveLength(2)
      expect(setMyCommands).toHaveBeenCalledTimes(2)
      expect(setMyCommands).toHaveBeenCalledWith([
        { command: "start", description: "Start" },
      ])
      expect(setMyCommands).toHaveBeenCalledWith(
        [{ command: "admin", description: "Admin tools" }],
        { scope: { type: "all_chat_administrators" } }
      )
    } finally {
      fs.rmSync(root, { recursive: true, force: true })
    }
  })
})
