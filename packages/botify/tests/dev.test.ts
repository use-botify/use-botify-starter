import fs from "node:fs"
import path from "node:path"

import {
  type BotifyContext,
  type BotifyRoutesModule,
  createBotifyRouter,
  createSwappableMiddleware,
  type DevShellController,
  MemoryAssetCache,
} from "@botify/core"
import { Bot } from "grammy"
import type { Update } from "grammy/types"
import pino from "pino"
import { describe, expect, it } from "vitest"

import { type DevReloadEvent, runDevServer } from "../src/dev"

function makeStartUpdate(): Update {
  return {
    update_id: 1,
    message: {
      message_id: 10,
      date: 1700000000,
      chat: { id: 42, type: "private", first_name: "Tester" },
      from: { id: 1, is_bot: false, first_name: "Tester" },
      text: "/start",
      entities: [{ offset: 0, length: 6, type: "bot_command" }],
    },
  }
}

describe("runDevServer hot-swap & error isolation", () => {
  it("hot-swaps routes on src/ edits, updates types on public/ edits, and keeps activeHandler alive on compile errors", async () => {
    const root = fs.mkdtempSync(path.join(import.meta.dirname, ".tmp-dev-"))
    fs.mkdirSync(path.join(root, "src"), { recursive: true })
    fs.mkdirSync(path.join(root, "public"), { recursive: true })
    fs.writeFileSync(path.join(root, "public", "a.txt"), "v1", "utf8")
    fs.writeFileSync(
      path.join(root, "src", "main.ts"),
      `export default { roles: {} }\n`,
      "utf8"
    )
    fs.writeFileSync(
      path.join(root, "src", "cmd.ts"),
      `export default { description: "Start", run() { return "reply-v1" } }\n`,
      "utf8"
    )

    const sentTexts: string[] = []
    const bot = new Bot<BotifyContext>("123456:DEV_TEST", {
      botInfo: {
        id: 123456,
        is_bot: true,
        first_name: "DevBot",
        username: "dev_bot",
        can_join_groups: true,
        can_read_all_group_messages: false,
        supports_inline_queries: false,
        can_connect_to_business: false,
        has_main_web_app: false,
        has_topics_enabled: false,
        allows_users_to_create_topics: false,
        can_manage_bots: false,
        supports_join_request_queries: false,
      },
    })
    bot.api.config.use(async (_prev, method, payload) => {
      if (method === "sendMessage") {
        sentTexts.push(String((payload as { text?: string }).text))
      }
      return {
        ok: true,
        result: {
          message_id: 1,
          date: 1700000000,
          chat: { id: 42, type: "private" },
          text: "ok",
        },
      } as never
    })

    const swappable = createSwappableMiddleware()
    bot.use(swappable.middleware)

    const assetCache = new MemoryAssetCache()
    let startedCount = 0
    let stoppedCount = 0

    const mockShellFactory = (): DevShellController => ({
      bot,
      swapRoutes(routes: BotifyRoutesModule) {
        const router = createBotifyRouter({
          routes,
          projectRoot: root,
          botId: "123456",
          logger: pino({ level: "silent" }),
          assetCache,
        })
        swappable.swap(router.middleware())
      },
      swapHandler(handler) {
        swappable.swap(handler)
      },
      async start() {
        startedCount++
      },
      async stop() {
        stoppedCount++
      },
    })

    const ac = new AbortController()
    let readyResolve: (() => void) | undefined
    const readyPromise = new Promise<void>((r) => {
      readyResolve = r
    })

    let nextReloadResolve: ((ev: DevReloadEvent) => void) | undefined
    const waitForReload = (): Promise<DevReloadEvent> =>
      new Promise((resolve) => {
        nextReloadResolve = resolve
      })

    const serverPromise = runDevServer({
      projectRoot: root,
      token: "123456:DEV_TEST",
      logger: pino({ level: "silent" }),
      signal: ac.signal,
      createShell: mockShellFactory,
      onReady: () => readyResolve?.(),
      onReload: (ev) => {
        nextReloadResolve?.(ev)
        nextReloadResolve = undefined
      },
    })

    try {
      await readyPromise
      expect(startedCount).toBe(1)

      // 1. Initial route works
      await bot.handleUpdate(makeStartUpdate())
      expect(sentTexts).toEqual(["reply-v1"])

      // Give chokidar a moment to finish ready wiring on Windows
      await new Promise((r) => setTimeout(r, 150))

      // 2. Edit src/cmd.ts -> hot-swaps without restarting shell
      const reload1 = waitForReload()
      fs.writeFileSync(
        path.join(root, "src", "cmd.ts"),
        `export default { description: "Start", run() { return "reply-v2" } }\n`,
        "utf8"
      )
      const ev1 = await reload1
      expect(ev1.kind).toBe("route")
      expect(ev1.error).toBeUndefined()
      expect(startedCount).toBe(1)

      await bot.handleUpdate(makeStartUpdate())
      expect(sentTexts).toEqual(["reply-v1", "reply-v2"])

      // 3. Introduce invalid syntax in src/cmd.ts -> error isolated, reply-v2 stays alive
      const reload2 = waitForReload()
      fs.writeFileSync(
        path.join(root, "src", "cmd.ts"),
        `export default { description: "Start", run() { return ((( `,
        "utf8"
      )
      const ev2 = await reload2
      expect(ev2.kind).toBe("route")
      expect(ev2.error).toBeDefined()

      await bot.handleUpdate(makeStartUpdate())
      expect(sentTexts).toEqual(["reply-v1", "reply-v2", "reply-v2"])

      // Restore valid src/cmd.ts before testing asset-only refresh
      const reloadFix = waitForReload()
      fs.writeFileSync(
        path.join(root, "src", "cmd.ts"),
        `export default { description: "Start", run() { return "reply-v3" } }\n`,
        "utf8"
      )
      const evFix = await reloadFix
      expect(evFix.kind).toBe("route")
      expect(evFix.error).toBeUndefined()

      // 4. Add public/b.txt -> updates .botify/types.d.ts without reloading shell
      const reload3 = waitForReload()
      fs.writeFileSync(path.join(root, "public", "b.txt"), "v2", "utf8")
      const ev3 = await reload3
      expect(ev3.kind).toBe("asset")
      expect(ev3.error).toBeUndefined()
      const typesDts = fs.readFileSync(
        path.join(root, ".botify", "types.d.ts"),
        "utf8"
      )
      expect(typesDts).toContain('"/b.txt"')
    } finally {
      ac.abort()
      await serverPromise
      expect(stoppedCount).toBe(1)
      fs.rmSync(root, { recursive: true, force: true })
    }
  })
})
