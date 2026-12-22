import fs from "node:fs"
import type { AddressInfo } from "node:net"
import os from "node:os"
import path from "node:path"

import pino from "pino"
import { describe, expect, it, vi } from "vitest"

import {
  type BotifyManifest,
  type BotifyRoutesModule,
  defineCommand,
  defineMain,
  MemoryAssetCache,
  startBotifyServer,
} from "../src/index"

const TEST_BOT_INFO = {
  id: 123456,
  is_bot: true as const,
  first_name: "TestBot",
  username: "test_bot",
  can_join_groups: true,
  can_read_all_group_messages: false,
  supports_inline_queries: false,
  can_connect_to_business: false,
  has_main_web_app: false,
  has_topics_enabled: false,
  allows_users_to_create_topics: false,
  can_manage_bots: false,
  supports_join_request_queries: false,
}

describe("startBotifyServer webhook and health probe", () => {
  it("serves webhook with secretToken check, /health probe, and runs onShutdown on stop()", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "botify-server-"))
    const onShutdown = vi.fn()
    const sentMessages: string[] = []

    const startEntry = {
      id: "start",
      filePath: "src/cmd.ts",
      command: "start",
      subcommandPath: [],
      isRoot: true,
      isSubcommand: false,
      setInMenu: true,
      sharedChain: [],
    }

    const manifest: BotifyManifest = {
      version: 1,
      generatedAt: new Date().toISOString(),
      roles: [],
      commands: [startEntry],
      callbacks: [],
      callbackShortIds: {},
      assets: {},
    }

    const routes: BotifyRoutesModule = {
      main: defineMain({
        transport: {
          mode: "webhook",
          host: "127.0.0.1",
          port: 0,
          path: "/tg-hook",
          secretToken: "super-secret-token",
        },
        health: {
          enabled: true,
          port: 0,
          path: "/healthz",
        },
        assetCache: new MemoryAssetCache(),
        onShutdown,
      }),
      manifest,
      commands: [
        {
          entry: startEntry,
          sharedModules: [],
          definition: defineCommand({
            run() {
              return "Webhook works!"
            },
          }) as never,
        },
      ],
      callbacks: [],
    }

    const handle = await startBotifyServer({
      token: "123456:TEST_TOKEN",
      routes,
      projectRoot: tmpDir,
      logger: pino({ level: "silent" }),
      registerSignals: false,
      botInfo: TEST_BOT_INFO,
      onSetupBot(bot) {
        bot.api.config.use(async (_prev, method, payload) => {
          if (method === "sendMessage") {
            sentMessages.push(String((payload as { text?: string }).text))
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
      },
    })

    try {
      const webhookAddr = handle.webhookServer?.address() as AddressInfo
      const healthAddr = handle.healthServer?.address() as AddressInfo
      expect(webhookAddr?.port).toBeGreaterThan(0)
      expect(healthAddr?.port).toBeGreaterThan(0)

      // 1. Check /healthz probe
      const healthRes = await fetch(
        `http://127.0.0.1:${healthAddr.port}/healthz`
      )
      expect(healthRes.status).toBe(200)
      const healthJson = (await healthRes.json()) as { ok: boolean }
      expect(healthJson.ok).toBe(true)

      // 2. Reject invalid secretToken
      const badHookRes = await fetch(
        `http://127.0.0.1:${webhookAddr.port}/tg-hook`,
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-telegram-bot-api-secret-token": "wrong-token",
          },
          body: JSON.stringify({ update_id: 1 }),
        }
      )
      expect(badHookRes.status).toBe(401)

      // 3. Accept valid secretToken and dispatch /start command
      const goodHookRes = await fetch(
        `http://127.0.0.1:${webhookAddr.port}/tg-hook`,
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-telegram-bot-api-secret-token": "super-secret-token",
          },
          body: JSON.stringify({
            update_id: 2,
            message: {
              message_id: 10,
              date: 1700000000,
              chat: { id: 42, type: "private", first_name: "Tester" },
              from: { id: 1, is_bot: false, first_name: "Tester" },
              text: "/start",
              entities: [{ offset: 0, length: 6, type: "bot_command" }],
            },
          }),
        }
      )
      expect(goodHookRes.status).toBe(200)
      expect(sentMessages).toEqual(["Webhook works!"])
    } finally {
      await handle.stop()
      expect(onShutdown).toHaveBeenCalledTimes(1)
      fs.rmSync(tmpDir, { recursive: true, force: true })
    }
  })
})
