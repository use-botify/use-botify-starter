import fs from "node:fs"
import os from "node:os"
import path from "node:path"

import { Bot } from "grammy"
import type { Update } from "grammy/types"
import pino from "pino"
import { describe, expect, it } from "vitest"
import { z } from "zod"

import {
  BotifyCallbackBudgetError,
  type BotifyContext,
  type BotifyManifest,
  type BotifyRoutesModule,
  CallbackCodec,
  createBotifyRouter,
  createSwappableMiddleware,
  defineCallback,
  defineCommand,
  defineMain,
  defineShared,
  MemoryAssetCache,
  SqliteAssetCache,
} from "../src/index"

interface RecordedApiCall {
  method: string
  payload: Record<string, unknown>
}

function createMockBot(
  routes: BotifyRoutesModule,
  options: {
    projectRoot?: string
    assetCache?: MemoryAssetCache
    onApiCall?: (method: string, payload: Record<string, unknown>) => unknown
  } = {}
): { bot: Bot<BotifyContext>; calls: RecordedApiCall[] } {
  const calls: RecordedApiCall[] = []
  const bot = new Bot<BotifyContext>("123456:TEST_TOKEN", {
    botInfo: {
      id: 123456,
      is_bot: true,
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
    },
  })

  bot.api.config.use(async (_prev, method, payload) => {
    const rec = payload as Record<string, unknown>
    calls.push({ method, payload: rec })

    const custom = options.onApiCall?.(method, rec)
    if (custom !== undefined) {
      return { ok: true, result: custom } as never
    }

    if (method === "sendPhoto") {
      return {
        ok: true,
        result: {
          message_id: 100,
          date: 1700000000,
          chat: { id: 42, type: "private" },
          photo: [
            {
              file_id: "cached_photo_id_1",
              file_unique_id: "u1",
              width: 1,
              height: 1,
            },
          ],
        },
      } as never
    }

    if (method === "answerCallbackQuery" || method === "deleteMessage") {
      return { ok: true, result: true } as never
    }

    return {
      ok: true,
      result: {
        message_id: 101,
        date: 1700000000,
        chat: { id: 42, type: "private" },
        text: "ok",
      },
    } as never
  })

  const router = createBotifyRouter({
    routes,
    projectRoot: options.projectRoot ?? process.cwd(),
    botId: "123456",
    logger: pino({ level: "silent" }),
    assetCache: options.assetCache,
  })
  bot.use(router.middleware())

  return { bot, calls }
}

function makeMessageUpdate(text: string, userId = 1): Update {
  return {
    update_id: 1,
    message: {
      message_id: 10,
      date: 1700000000,
      chat: { id: 42, type: "private", first_name: "Tester" },
      from: { id: userId, is_bot: false, first_name: "Tester" },
      text,
      entities: text.startsWith("/")
        ? [
            {
              offset: 0,
              length: text.split(" ")[0]?.length ?? 1,
              type: "bot_command",
            },
          ]
        : undefined,
    },
  }
}

function makeCallbackUpdate(
  data: string,
  options: { userId?: number; hasCaption?: boolean } = {}
): Update {
  const userId = options.userId ?? 1
  return {
    update_id: 2,
    callback_query: {
      id: "cbq_1",
      from: { id: userId, is_bot: false, first_name: "Tester" },
      chat_instance: "ci_1",
      data,
      message: options.hasCaption
        ? {
            message_id: 20,
            date: 1700000000,
            chat: { id: 42, type: "private", first_name: "Tester" },
            caption: "Old caption",
            photo: [
              { file_id: "p1", file_unique_id: "pu1", width: 1, height: 1 },
            ],
          }
        : {
            message_id: 20,
            date: 1700000000,
            chat: { id: 42, type: "private", first_name: "Tester" },
            text: "Old text",
          },
    },
  }
}

describe("CallbackCodec", () => {
  it("encodes and decodes compact short IDs within 64 bytes", () => {
    const codec = new CallbackCodec({
      "admin:ban:undo": "c0",
      "status:refresh": "c1",
    })
    const encoded = codec.encode("admin:ban:undo", { target: "alice" })
    expect(encoded).toBe('c0:{"target":"alice"}')

    const decoded = codec.decode(encoded)
    expect(decoded.key).toBe("admin:ban:undo")
    expect(decoded.data).toEqual({ target: "alice" })
  })

  it("throws BotifyCallbackBudgetError when payload exceeds 64 bytes", () => {
    const codec = new CallbackCodec({ "admin:ban:undo": "c0" })
    expect(() =>
      codec.encode("admin:ban:undo", { target: "a".repeat(70) })
    ).toThrowError(BotifyCallbackBudgetError)
  })
})

describe("SqliteAssetCache", () => {
  it("isolates entries by botId, assetPath, and sha256", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "botify-sqlite-"))
    const dbPath = path.join(tmpDir, "assets.db")
    const cache = new SqliteAssetCache(dbPath)

    try {
      const key1 = { botId: "111", assetPath: "/welcome.png", sha256: "abc" }
      const key2 = { botId: "222", assetPath: "/welcome.png", sha256: "abc" }
      const key3 = { botId: "111", assetPath: "/welcome.png", sha256: "def" }

      cache.set(key1, "file_111")
      expect(cache.get(key1)).toBe("file_111")
      expect(cache.get(key2)).toBeUndefined()
      expect(cache.get(key3)).toBeUndefined()

      cache.delete(key1)
      expect(cache.get(key1)).toBeUndefined()
    } finally {
      cache.close()
      fs.rmSync(tmpDir, { recursive: true, force: true })
    }
  })
})

describe("createBotifyRouter", () => {
  it("handles commands, shared inheritance, RBAC denial, sub-commands, help fallback, and callbacks", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "botify-router-"))
    const publicDir = path.join(tmpDir, "public")
    fs.mkdirSync(publicDir, { recursive: true })
    const pngPath = path.join(publicDir, "welcome.png")
    fs.writeFileSync(
      pngPath,
      Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
        "base64"
      )
    )

    try {
      const main = defineMain({
        roles: {
          admin: ({ ctx }) => ctx.from?.id === 999,
        },
        onAccessDenied: ({ role }) => ({ text: `Denied: ${role} only` }),
      })

      const adminShared = defineShared({
        access: "admin",
        resolve: ({ ctx }) => ({ actorId: ctx.from?.id ?? 0 }),
      })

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
      const banEntry = {
        id: "admin ban",
        filePath: "src/feature/admin/ban/cmd.ts",
        command: "admin",
        subcommandPath: ["ban"],
        isRoot: false,
        isSubcommand: true,
        description: "Ban user",
        access: "admin",
        setInMenu: false,
        sharedChain: ["src/feature/admin/shared.ts"],
      }

      const manifest: BotifyManifest = {
        version: 1,
        generatedAt: new Date().toISOString(),
        roles: ["admin"],
        commands: [startEntry, banEntry],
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
          {
            id: "voidcbk",
            shortId: "c1",
            key: "voidcbk",
            filePath: "src/feature/voidcbk/cbk.ts",
            hasSchema: false,
            sharedChain: [],
          },
        ],
        callbackShortIds: {
          "admin:ban:undo": "c0",
          voidcbk: "c1",
        },
        assets: {
          "/welcome.png": {
            assetPath: "/welcome.png",
            filePath: "public/welcome.png",
            sha256: "testsha",
            size: 68,
          },
        },
      }

      const routes: BotifyRoutesModule = {
        main,
        manifest,
        commands: [
          {
            entry: startEntry,
            sharedModules: [],
            definition: defineCommand({
              run() {
                return {
                  text: "Welcome!",
                  photo: "/welcome.png",
                  buttons: [
                    [
                      {
                        text: "Undo",
                        cbk: "admin:ban:undo",
                        data: { target: "@bob" },
                      },
                    ],
                  ],
                }
              },
            }) as never,
          },
          {
            entry: banEntry,
            sharedModules: [adminShared as never],
            definition: defineCommand({
              run({ args, shared }) {
                return `Banned ${args[0]} by ${String((shared as { actorId: number }).actorId)}`
              },
            }) as never,
          },
        ],
        callbacks: [
          {
            keyPrefix: "admin:ban",
            filePath: "src/feature/admin/ban/cbk.ts",
            access: "admin",
            sharedModules: [adminShared as never],
            definition: defineCallback({
              schema: z.object({ target: z.string() }),
              actions: {
                undo({ data }) {
                  return {
                    text: `Unbanned ${data.target}`,
                    edit: true,
                    toast: "Reverted!",
                  }
                },
              },
            }) as never,
          },
          {
            keyPrefix: "voidcbk",
            filePath: "src/feature/voidcbk/cbk.ts",
            sharedModules: [],
            definition: defineCallback({
              run() {
                // imperative/void return should still auto-answer callback query
              },
            }) as never,
          },
        ],
      }

      const assetCache = new MemoryAssetCache()
      let rejectCachedOnce = true

      const { bot, calls } = createMockBot(routes, {
        projectRoot: tmpDir,
        assetCache,
        onApiCall(method, payload) {
          if (
            method === "sendPhoto" &&
            typeof payload.photo === "string" &&
            rejectCachedOnce
          ) {
            rejectCachedOnce = false
            throw new Error("Bad Request: wrong file identifier")
          }
          return undefined
        },
      })

      // 1. /start uploads photo and caches file_id
      await bot.handleUpdate(makeMessageUpdate("/start", 1))
      const firstSendPhoto = calls.find((c) => c.method === "sendPhoto")
      expect(firstSendPhoto).toBeDefined()
      expect(
        assetCache.get({
          botId: "123456",
          assetPath: "/welcome.png",
          sha256: "testsha",
        })
      ).toBe("cached_photo_id_1")

      // 2. Second /start hits stale cached file_id once, self-heals via InputFile re-upload
      calls.length = 0
      await bot.handleUpdate(makeMessageUpdate("/start", 1))
      const sendPhotoCalls = calls.filter((c) => c.method === "sendPhoto")
      expect(sendPhotoCalls).toHaveLength(2)
      expect(typeof sendPhotoCalls[0]?.payload.photo).toBe("string")
      expect(typeof sendPhotoCalls[1]?.payload.photo).toBe("object")

      // 3. Non-admin invokes /admin ban @bob -> denied via onAccessDenied
      calls.length = 0
      await bot.handleUpdate(makeMessageUpdate("/admin ban @bob", 1))
      expect(calls[0]?.method).toBe("sendMessage")
      expect(calls[0]?.payload.text).toBe("Denied: admin only")

      // 4. Admin invokes /admin ban @bob -> allowed with injected shared context
      calls.length = 0
      await bot.handleUpdate(makeMessageUpdate("/admin ban @bob", 999))
      expect(calls[0]?.method).toBe("sendMessage")
      expect(calls[0]?.payload.text).toBe("Banned @bob by 999")

      // 5. Bare /admin without admin/cmd.ts -> auto-generated sub-command help menu
      calls.length = 0
      await bot.handleUpdate(makeMessageUpdate("/admin", 1))
      expect(calls[0]?.method).toBe("sendMessage")
      expect(String(calls[0]?.payload.text)).toContain("/admin ban")

      // 6. Callback edit: true on text message -> editMessageText + toast
      calls.length = 0
      await bot.handleUpdate(
        makeCallbackUpdate('c0:{"target":"@bob"}', { userId: 999 })
      )
      expect(calls.some((c) => c.method === "answerCallbackQuery")).toBe(true)
      expect(calls.some((c) => c.method === "editMessageText")).toBe(true)

      // 7. Callback edit: true on media/caption message -> editMessageCaption
      calls.length = 0
      await bot.handleUpdate(
        makeCallbackUpdate('c0:{"target":"@bob"}', {
          userId: 999,
          hasCaption: true,
        })
      )
      expect(calls.some((c) => c.method === "editMessageCaption")).toBe(true)

      // 8. Void callback auto-answers callback query
      calls.length = 0
      await bot.handleUpdate(makeCallbackUpdate("c1", { userId: 1 }))
      expect(calls.some((c) => c.method === "answerCallbackQuery")).toBe(true)
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true })
    }
  })
})

describe("createSwappableMiddleware", () => {
  it("atomically swaps the active middleware handler", async () => {
    const log: string[] = []
    const swappable = createSwappableMiddleware(async (_ctx) => {
      log.push("v1")
    })

    const fakeCtx = {} as BotifyContext
    await swappable.middleware(fakeCtx, async () => undefined)
    swappable.swap(async (_ctx) => {
      log.push("v2")
    })
    await swappable.middleware(fakeCtx, async () => undefined)

    expect(log).toEqual(["v1", "v2"])
  })
})
