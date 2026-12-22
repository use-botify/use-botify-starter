import fs from "node:fs"
import path from "node:path"
import process from "node:process"
import { pathToFileURL } from "node:url"

import {
  BotifyCompileError,
  compileForDev,
  refreshAssetArtifacts,
} from "@botify/compiler"
import {
  type BotifyRoutesModule,
  type CreateDevShellOptions,
  createDevShell,
  type DevShellController,
} from "@botify/core"
import chokidar from "chokidar"
import pino, { type Logger } from "pino"

export interface DevReloadEvent {
  kind: "asset" | "main" | "route"
  error?: unknown
}

export interface DevServerOptions {
  projectRoot: string
  token?: string
  logger?: Logger
  signal?: AbortSignal
  createShell?: (options: CreateDevShellOptions) => DevShellController
  onReady?: () => void
  onReload?: (event: DevReloadEvent) => void
}

function loadEnvIfPresent(projectRoot: string): void {
  const envPath = path.join(projectRoot, ".env")
  if (fs.existsSync(envPath) && typeof process.loadEnvFile === "function") {
    process.loadEnvFile(envPath)
  }
}

async function importDevRoutes(outFile: string): Promise<BotifyRoutesModule> {
  const url = `${pathToFileURL(outFile).href}?t=${Date.now()}`
  const mod = (await import(url)) as {
    default?: BotifyRoutesModule
    routes?: BotifyRoutesModule
  }
  const routes = mod.default ?? mod.routes
  if (!routes) {
    throw new Error(`Compiled dev chunk ${outFile} did not export routes.`)
  }
  return routes
}

function classifyChange(
  projectRoot: string,
  changedPath: string
): "asset" | "main" | "route" | "ignore" {
  const rel = path.relative(projectRoot, changedPath).replaceAll("\\", "/")

  if (rel.startsWith(".botify/") || rel.startsWith("node_modules/")) {
    return "ignore"
  }
  if (rel.startsWith("public/")) {
    return "asset"
  }
  if (rel === "src/main.ts" || rel === "env.ts" || rel === ".env") {
    return "main"
  }
  if (
    rel === "src/cmd.ts" ||
    rel === "src/cbk.ts" ||
    rel.startsWith("src/feature/")
  ) {
    return "route"
  }
  return "ignore"
}

export async function runDevServer(options: DevServerOptions): Promise<void> {
  const { projectRoot } = options
  const logger =
    options.logger ??
    pino({
      name: "botify-dev",
      level: process.env.LOG_LEVEL ?? "info",
    })

  loadEnvIfPresent(projectRoot)
  const initialToken = options.token ?? process.env.BOT_TOKEN
  if (!initialToken) {
    throw new Error(
      "BOT_TOKEN environment variable is required to start `botify dev`."
    )
  }

  const shellFactory = options.createShell ?? createDevShell
  let shell: DevShellController = shellFactory({
    token: initialToken,
    projectRoot,
    logger,
  })

  const loadAndSwap = async (): Promise<void> => {
    const { devBundle } = await compileForDev(projectRoot)
    const routes = await importDevRoutes(devBundle.outFile)
    shell.swapRoutes(routes)
    logger.info(
      { durationMs: Math.round(devBundle.durationMs) },
      "Hot-swapped routes"
    )
  }

  await loadAndSwap()
  await shell.start()
  options.onReady?.()

  const watchTargets = [
    path.join(projectRoot, "src"),
    path.join(projectRoot, "public"),
    path.join(projectRoot, "env.ts"),
    path.join(projectRoot, ".env"),
  ]

  const watcher = chokidar.watch(watchTargets, {
    ignoreInitial: true,
    ignored: ["**/.botify/**", "**/node_modules/**"],
  })

  let debounceTimer: NodeJS.Timeout | undefined
  const pendingKinds = new Set<"asset" | "main" | "route">()
  let processing = false

  const flushChanges = async (): Promise<void> => {
    if (processing || pendingKinds.size === 0) {
      return
    }
    processing = true
    const kinds = new Set(pendingKinds)
    pendingKinds.clear()

    const primaryKind: "asset" | "main" | "route" = kinds.has("main")
      ? "main"
      : kinds.has("route")
        ? "route"
        : "asset"

    try {
      if (kinds.has("main")) {
        logger.info("Core configuration changed, restarting bot shell...")
        await shell.stop()
        loadEnvIfPresent(projectRoot)
        const nextToken = options.token ?? process.env.BOT_TOKEN
        if (!nextToken) {
          throw new Error("BOT_TOKEN missing after env reload.")
        }
        shell = shellFactory({
          token: nextToken,
          projectRoot,
          logger,
        })
        await loadAndSwap()
        await shell.start()
      } else if (kinds.has("route")) {
        await loadAndSwap()
      } else if (kinds.has("asset")) {
        await refreshAssetArtifacts(projectRoot)
        logger.info("Updated public/ asset types and manifest")
      }
      options.onReload?.({ kind: primaryKind })
    } catch (error) {
      if (error instanceof BotifyCompileError) {
        logger.error(error.message)
      } else {
        logger.error(
          { err: error },
          "Dev reload failed; keeping previous activeHandler"
        )
      }
      options.onReload?.({ kind: primaryKind, error })
    } finally {
      processing = false
      if (pendingKinds.size > 0) {
        void flushChanges()
      }
    }
  }

  const scheduleChange = (filePath: string): void => {
    const kind = classifyChange(projectRoot, filePath)
    if (kind === "ignore") {
      return
    }
    pendingKinds.add(kind)
    if (debounceTimer) {
      clearTimeout(debounceTimer)
    }
    debounceTimer = setTimeout(() => {
      void flushChanges()
    }, 50)
  }

  watcher.on("add", scheduleChange)
  watcher.on("change", scheduleChange)
  watcher.on("unlink", scheduleChange)

  const shutdown = async (): Promise<void> => {
    if (debounceTimer) {
      clearTimeout(debounceTimer)
    }
    await watcher.close()
    await shell.stop()
  }

  await new Promise<void>((resolve) => {
    if (options.signal?.aborted) {
      void shutdown().finally(resolve)
      return
    }
    const onSignal = (): void => {
      options.signal?.removeEventListener("abort", onSignal)
      process.removeListener("SIGINT", onSignal)
      process.removeListener("SIGTERM", onSignal)
      void shutdown().finally(resolve)
    }
    options.signal?.addEventListener("abort", onSignal, { once: true })
    process.once("SIGINT", onSignal)
    process.once("SIGTERM", onSignal)
  })
}
