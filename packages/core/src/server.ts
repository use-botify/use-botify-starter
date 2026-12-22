import http from "node:http"
import path from "node:path"
import process from "node:process"

import { autoRetry } from "@grammyjs/auto-retry"
import { hydrate } from "@grammyjs/hydrate"
import { type RunnerHandle, run, sequentialize } from "@grammyjs/runner"
import { Bot, webhookCallback } from "grammy"
import type { UserFromGetMe } from "grammy/types"
import pino, { type Logger } from "pino"

import { SqliteAssetCache } from "./asset-cache"
import {
  type BotifyRoutesModule,
  createBotifyRouter,
  createSwappableMiddleware,
  type SwappableHandler,
} from "./router-runtime"
import type {
  AssetCacheAdapter,
  BotifyContext,
  MainHealthConfig,
} from "./types"

export interface CreateBotifyBotOptions {
  token: string
  logger?: Logger
  botInfo?: UserFromGetMe
}

export function extractBotIdFromToken(token: string): string {
  const colonIdx = token.indexOf(":")
  return colonIdx > 0 ? token.slice(0, colonIdx) : "default"
}

export function createBotifyBot(
  options: CreateBotifyBotOptions
): Bot<BotifyContext> {
  const bot = new Bot<BotifyContext>(
    options.token,
    options.botInfo ? { botInfo: options.botInfo } : undefined
  )
  bot.api.config.use(autoRetry())
  bot.use(hydrate())
  return bot
}

export interface DevShellController {
  bot: Bot<BotifyContext>
  swapRoutes: (routes: BotifyRoutesModule) => void
  swapHandler: (handler: SwappableHandler) => void
  start: () => Promise<void>
  stop: () => Promise<void>
}

export interface CreateDevShellOptions {
  token: string
  projectRoot: string
  logger?: Logger
  assetCache?: AssetCacheAdapter
}

export function createDevShell(
  options: CreateDevShellOptions
): DevShellController {
  const logger = options.logger ?? pino({ name: "botify-dev" })
  const bot = createBotifyBot({ token: options.token, logger })
  const botId = extractBotIdFromToken(options.token)
  const assetCache =
    options.assetCache ??
    new SqliteAssetCache(
      path.join(options.projectRoot, ".botify", "cache", "assets.db")
    )

  const swappable = createSwappableMiddleware()
  bot.use(
    sequentialize((ctx) => {
      const chatId = ctx.chat?.id
      return chatId !== undefined ? chatId.toString() : undefined
    })
  )
  bot.use(swappable.middleware)

  let runnerHandle: RunnerHandle | undefined
  let stopping = false

  return {
    bot,
    swapRoutes(routes) {
      const router = createBotifyRouter({
        routes,
        projectRoot: options.projectRoot,
        botId,
        logger,
        assetCache,
      })
      swappable.swap(router.middleware())
    },
    swapHandler(handler) {
      swappable.swap(handler)
    },
    async start() {
      if (runnerHandle) {
        return
      }
      runnerHandle = run(bot)
      logger.info({ botId }, "Botify dev polling shell started")
    },
    async stop() {
      if (stopping) {
        return
      }
      stopping = true
      try {
        if (runnerHandle) {
          await runnerHandle.stop()
          runnerHandle = undefined
        } else {
          await bot.stop()
        }
        await assetCache.close?.()
      } finally {
        stopping = false
      }
    },
  }
}

export interface StartBotifyServerOptions {
  token: string
  routes: BotifyRoutesModule
  projectRoot: string
  logger?: Logger
  registerSignals?: boolean
  botInfo?: UserFromGetMe
  onSetupBot?: (bot: Bot<BotifyContext>) => void
}

export interface BotifyServerHandle {
  bot: Bot<BotifyContext>
  healthServer?: http.Server
  webhookServer?: http.Server
  runnerHandle?: RunnerHandle
  stop: () => Promise<void>
}

function startHealthProbeServer(
  health: MainHealthConfig,
  logger: Logger
): Promise<http.Server> {
  const port = health.port ?? Number(process.env.HEALTH_PORT ?? 3001)
  const routePath = health.path ?? "/health"

  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      if (req.url === routePath && req.method === "GET") {
        res.writeHead(200, { "content-type": "application/json" })
        res.end(JSON.stringify({ ok: true, uptime: process.uptime() }))
        return
      }
      res.writeHead(404)
      res.end()
    })

    server.once("error", reject)
    server.listen(port, "127.0.0.1", () => {
      server.removeListener("error", reject)
      logger.info(
        { host: "127.0.0.1", port, path: routePath },
        "Health probe listening"
      )
      resolve(server)
    })
  })
}

export async function startBotifyServer(
  options: StartBotifyServerOptions
): Promise<BotifyServerHandle> {
  const logger = options.logger ?? pino({ name: "botify" })
  const bot = createBotifyBot({
    token: options.token,
    logger,
    botInfo: options.botInfo,
  })
  options.onSetupBot?.(bot)
  const botId = extractBotIdFromToken(options.token)
  const main = options.routes.main

  const assetCache =
    main.assetCache ??
    new SqliteAssetCache(
      path.join(options.projectRoot, ".botify", "cache", "assets.db")
    )

  const router = createBotifyRouter({
    routes: options.routes,
    projectRoot: options.projectRoot,
    botId,
    logger,
    assetCache,
  })

  bot.use(
    sequentialize((ctx) => {
      const chatId = ctx.chat?.id
      return chatId !== undefined ? chatId.toString() : undefined
    })
  )
  bot.use(router.middleware())

  const transport = main.transport ?? { mode: "polling" }
  const webhookPort =
    transport.mode === "webhook"
      ? (transport.port ?? Number(process.env.PORT ?? 3000))
      : undefined
  const healthPort =
    main.health?.port ?? Number(process.env.HEALTH_PORT ?? 3001)

  let healthServer: http.Server | undefined
  if (
    main.health?.enabled &&
    (webhookPort === undefined ||
      healthPort === 0 ||
      healthPort !== webhookPort)
  ) {
    healthServer = await startHealthProbeServer(main.health, logger)
  }

  let runnerHandle: RunnerHandle | undefined
  let webhookServer: http.Server | undefined

  if (transport.mode === "webhook") {
    const port = webhookPort ?? 3000
    const host = transport.host ?? "0.0.0.0"
    const webhookPath = transport.path ?? "/webhook"
    const handler = webhookCallback(bot, "http", {
      secretToken: transport.secretToken,
    })

    webhookServer = await new Promise<http.Server>((resolve, reject) => {
      const server = http.createServer(async (req, res) => {
        if (req.url === webhookPath && req.method === "POST") {
          await handler(req, res)
          return
        }
        if (
          main.health?.enabled &&
          req.url === (main.health.path ?? "/health") &&
          req.method === "GET"
        ) {
          res.writeHead(200, { "content-type": "application/json" })
          res.end(JSON.stringify({ ok: true, uptime: process.uptime() }))
          return
        }
        res.writeHead(404)
        res.end()
      })

      server.once("error", reject)
      server.listen(port, host, () => {
        server.removeListener("error", reject)
        logger.info(
          { host, port, path: webhookPath },
          "Webhook server listening"
        )
        resolve(server)
      })
    })
  } else {
    runnerHandle = run(bot)
    logger.info({ botId }, "Botify polling runtime started")
  }

  let shutdownPromise: Promise<void> | undefined
  const stop = async (): Promise<void> => {
    if (shutdownPromise) {
      return shutdownPromise
    }

    shutdownPromise = (async () => {
      logger.info("Shutting down Botify server...")
      if (runnerHandle) {
        await runnerHandle.stop()
      }
      if (webhookServer) {
        await new Promise<void>((resolve) => {
          webhookServer?.close(() => resolve())
        })
      }
      if (healthServer) {
        await new Promise<void>((resolve) => {
          healthServer?.close(() => resolve())
        })
      }
      await main.onShutdown?.()
      await assetCache.close?.()
      if ("flush" in logger && typeof logger.flush === "function") {
        logger.flush()
      }
    })()

    return shutdownPromise
  }

  if (options.registerSignals !== false) {
    const onSignal = (signal: NodeJS.Signals) => {
      logger.info({ signal }, "Received termination signal")
      void stop().finally(() => {
        process.exitCode = 0
      })
    }
    process.once("SIGINT", onSignal)
    process.once("SIGTERM", onSignal)
  }

  return {
    bot,
    healthServer,
    webhookServer,
    runnerHandle,
    stop,
  }
}
