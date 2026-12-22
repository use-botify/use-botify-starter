import type { MiddlewareFn } from "grammy"
import { Composer } from "grammy"
import type { Logger } from "pino"
import type { z } from "zod"

import { CallbackCodec } from "./callback-codec"
import { buildSubcommandHelpReply, renderReply } from "./reply-renderer"
import type {
  AssetCacheAdapter,
  BotifyContext,
  BotifyManifest,
  BotifyReply,
  CallbackDefinition,
  CommandDefinition,
  MainConfig,
  ManifestCommandEntry,
  SharedDefinition,
} from "./types"

export interface CompiledCommandRegistration {
  entry: ManifestCommandEntry
  definition: CommandDefinition<Record<string, unknown>>
  sharedModules: SharedDefinition<Record<string, unknown>>[]
}

export type RuntimeCallbackDefinition = CallbackDefinition<
  z.ZodType | undefined,
  Record<string, unknown>
>

export interface CompiledCallbackRegistration {
  keyPrefix: string
  filePath: string
  access?: string
  definition: RuntimeCallbackDefinition
  sharedModules: SharedDefinition<Record<string, unknown>>[]
}

export interface BotifyRoutesModule {
  main: MainConfig
  manifest: BotifyManifest
  commands: CompiledCommandRegistration[]
  callbacks: CompiledCallbackRegistration[]
}

export interface BotifyRouterOptions {
  routes: BotifyRoutesModule
  projectRoot: string
  botId: string
  logger: Logger
  assetCache?: AssetCacheAdapter
}

interface SharedExecutionResult {
  allowed: boolean
  shared: Record<string, unknown>
}

export async function executeSharedChain(
  ctx: BotifyContext,
  sharedModules: SharedDefinition[],
  explicitAccess: string | undefined,
  main: MainConfig,
  codec: CallbackCodec,
  projectRoot: string,
  botId: string,
  manifest: BotifyManifest,
  assetCache?: AssetCacheAdapter
): Promise<SharedExecutionResult> {
  let effectiveAccess = explicitAccess
  const mergedShared: Record<string, unknown> = {}

  if (effectiveAccess === undefined) {
    for (let i = sharedModules.length - 1; i >= 0; i--) {
      const mod = sharedModules[i]
      if (mod?.access !== undefined) {
        effectiveAccess = mod.access
        break
      }
    }
  }

  if (effectiveAccess !== undefined) {
    const resolver = main.roles?.[effectiveAccess]
    const granted = resolver ? await resolver({ ctx }) : false
    if (!granted) {
      if (main.onAccessDenied) {
        const deniedReply = (await main.onAccessDenied({
          ctx,
          role: effectiveAccess,
        })) as BotifyReply
        await renderReply(ctx, deniedReply, {
          codec,
          manifest,
          assetCache,
          projectRoot,
          botId,
        })
      }
      return { allowed: false, shared: mergedShared }
    }
  }

  for (const mod of sharedModules) {
    if (mod.resolve) {
      const resolved = await mod.resolve({ ctx })
      Object.assign(mergedShared, resolved)
    }
  }

  return { allowed: true, shared: mergedShared }
}

function tokenizeArgs(raw: string): string[] {
  const trimmed = raw.trim()
  if (!trimmed) {
    return []
  }
  return trimmed.split(/\s+/)
}

function matchSubcommand(
  tokens: string[],
  subcommands: CompiledCommandRegistration[]
): { match: CompiledCommandRegistration; args: string[] } | null {
  // Match longest subcommandPath first so nested sub-commands win over shorter prefixes
  const sorted = [...subcommands].sort(
    (a, b) => b.entry.subcommandPath.length - a.entry.subcommandPath.length
  )

  for (const candidate of sorted) {
    const subPath = candidate.entry.subcommandPath
    if (tokens.length < subPath.length) {
      continue
    }

    let matched = true
    for (let i = 0; i < subPath.length; i++) {
      if (tokens[i] !== subPath[i]) {
        matched = false
        break
      }
    }

    if (matched) {
      return {
        match: candidate,
        args: tokens.slice(subPath.length),
      }
    }
  }

  return null
}

export function createBotifyRouter(
  options: BotifyRouterOptions
): Composer<BotifyContext> {
  const { routes, projectRoot, botId, logger, assetCache } = options
  const { main, manifest, commands, callbacks } = routes
  const codec = new CallbackCodec(manifest.callbackShortIds)
  const composer = new Composer<BotifyContext>()

  const renderOptionsBase = {
    codec,
    manifest,
    assetCache,
    projectRoot,
    botId,
  }

  const runWithErrorBoundary = async (
    ctx: BotifyContext,
    fn: () => Promise<void>
  ): Promise<void> => {
    try {
      await fn()
    } catch (error) {
      if (main.onError) {
        const errReply = (await main.onError({
          error,
          ctx,
          logger,
        })) as BotifyReply
        await renderReply(ctx, errReply, renderOptionsBase)
        return
      }
      throw error
    }
  }

  // Group commands by their top-level Telegram command trigger
  const commandsByTopLevel = new Map<
    string,
    {
      root?: CompiledCommandRegistration
      subcommands: CompiledCommandRegistration[]
    }
  >()

  for (const reg of commands) {
    const topCommand = reg.entry.command
    let group = commandsByTopLevel.get(topCommand)
    if (!group) {
      group = { subcommands: [] }
      commandsByTopLevel.set(topCommand, group)
    }

    if (reg.entry.isSubcommand) {
      group.subcommands.push(reg)
    } else {
      group.root = reg
    }
  }

  for (const [topCommand, group] of commandsByTopLevel.entries()) {
    composer.command(topCommand, async (ctx) => {
      await runWithErrorBoundary(ctx, async () => {
        const rawMatch = typeof ctx.match === "string" ? ctx.match : ""
        const tokens = tokenizeArgs(rawMatch)

        if (tokens.length > 0 && group.subcommands.length > 0) {
          const matchedSub = matchSubcommand(tokens, group.subcommands)
          if (matchedSub) {
            const { match, args } = matchedSub
            const chainResult = await executeSharedChain(
              ctx,
              match.sharedModules,
              match.definition.access ?? match.entry.access,
              main,
              codec,
              projectRoot,
              botId,
              manifest,
              assetCache
            )
            if (!chainResult.allowed) {
              return
            }

            const reply = (await match.definition.run({
              ctx,
              args,
              shared: chainResult.shared,
            })) as BotifyReply
            await renderReply(ctx, reply, renderOptionsBase)
            return
          }
        }

        if (group.root) {
          const chainResult = await executeSharedChain(
            ctx,
            group.root.sharedModules,
            group.root.definition.access ?? group.root.entry.access,
            main,
            codec,
            projectRoot,
            botId,
            manifest,
            assetCache
          )
          if (!chainResult.allowed) {
            return
          }

          const reply = (await group.root.definition.run({
            ctx,
            args: tokens,
            shared: chainResult.shared,
          })) as BotifyReply
          await renderReply(ctx, reply, renderOptionsBase)
          return
        }

        if (group.subcommands.length > 0) {
          const helpReply = buildSubcommandHelpReply(
            topCommand,
            group.subcommands.map((sub) => sub.entry)
          )
          await renderReply(ctx, helpReply, renderOptionsBase)
        }
      })
    })
  }

  const callbackByPrefix = new Map<string, CompiledCallbackRegistration>()
  for (const cbk of callbacks) {
    callbackByPrefix.set(cbk.keyPrefix, cbk)
  }

  composer.on("callback_query:data", async (ctx, next) => {
    const rawData = ctx.callbackQuery.data
    const decoded = codec.decode(rawData)
    const fullKey = decoded.key

    // Check exact prefix (single `run()`) or `<prefix>:<action>`
    let matchedCbk = callbackByPrefix.get(fullKey)
    let actionName: string | undefined

    if (!matchedCbk) {
      const lastColon = fullKey.lastIndexOf(":")
      if (lastColon !== -1) {
        const prefix = fullKey.slice(0, lastColon)
        const action = fullKey.slice(lastColon + 1)
        const candidate = callbackByPrefix.get(prefix)
        if (candidate) {
          matchedCbk = candidate
          actionName = action
        }
      }
    }

    if (!matchedCbk) {
      await next()
      return
    }

    await runWithErrorBoundary(ctx, async () => {
      const callbackAnswered = { value: false }
      const origAnswer = ctx.answerCallbackQuery.bind(ctx)
      ctx.answerCallbackQuery = (async (
        ...args: Parameters<typeof origAnswer>
      ) => {
        callbackAnswered.value = true
        return origAnswer(...args)
      }) as typeof ctx.answerCallbackQuery

      const chainResult = await executeSharedChain(
        ctx,
        matchedCbk.sharedModules,
        matchedCbk.definition.access ?? matchedCbk.access,
        main,
        codec,
        projectRoot,
        botId,
        manifest,
        assetCache
      )
      if (!chainResult.allowed) {
        if (!callbackAnswered.value) {
          await ctx.answerCallbackQuery().catch(() => undefined)
        }
        return
      }

      const def = matchedCbk.definition
      let parsedData = decoded.data
      if (def.schema) {
        parsedData = def.schema.parse(decoded.data)
      }

      let reply: BotifyReply
      if (actionName !== undefined && def.actions) {
        const actionFn = def.actions[actionName]
        if (!actionFn) {
          logger.warn(
            { key: fullKey, actionName },
            "Unknown callback action invoked"
          )
          if (!callbackAnswered.value) {
            await ctx.answerCallbackQuery().catch(() => undefined)
          }
          return
        }
        reply = (await actionFn({
          ctx,
          data: parsedData as Record<string, unknown>,
          shared: chainResult.shared,
        })) as BotifyReply
      } else if (def.run) {
        reply = (await def.run({
          ctx,
          data: parsedData as Record<string, unknown>,
          shared: chainResult.shared,
        })) as BotifyReply
      } else if (actionName === undefined && def.actions) {
        // Ignore if actions map exists without matching action
        if (!callbackAnswered.value) {
          await ctx.answerCallbackQuery().catch(() => undefined)
        }
        return
      }

      await renderReply(ctx, reply, {
        ...renderOptionsBase,
        callbackAnswered,
      })

      if (!callbackAnswered.value) {
        await ctx.answerCallbackQuery().catch(() => undefined)
      }
    })
  })

  return composer
}

export type SwappableHandler = MiddlewareFn<BotifyContext>

export function createSwappableMiddleware(initialHandler?: SwappableHandler): {
  middleware: MiddlewareFn<BotifyContext>
  swap: (nextHandler: SwappableHandler) => void
  getCurrent: () => SwappableHandler | undefined
} {
  let activeHandler = initialHandler

  const middleware: MiddlewareFn<BotifyContext> = async (ctx, next) => {
    if (!activeHandler) {
      await next()
      return
    }
    await activeHandler(ctx, next)
  }

  return {
    middleware,
    swap(nextHandler) {
      activeHandler = nextHandler
    },
    getCurrent() {
      return activeHandler
    },
  }
}
