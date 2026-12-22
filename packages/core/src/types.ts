import type { HydrateFlavor } from "@grammyjs/hydrate"
import type { Context, InputFile } from "grammy"
import type { BotCommandScope } from "grammy/types"
import type { Logger } from "pino"
import type { z } from "zod"

/**
 * Ambient registry augmented by `.botify/types.d.ts` at compile time.
 */
// biome-ignore lint/suspicious/noEmptyInterface: Intentionally empty for module augmentation
export interface BotifyRegistry {}

export type BotifyAssetPath = BotifyRegistry extends {
  assets: infer TAssets extends string
}
  ? TAssets
  : `/${string}`

export type BotifyRole = BotifyRegistry extends {
  roles: infer TRoles extends string
}
  ? TRoles
  : string

export type BotifyCallbackMap = BotifyRegistry extends {
  callbacks: infer TCallbacks extends Record<string, unknown>
}
  ? TCallbacks
  : Record<string, unknown>

export type BotifySharedContext = BotifyRegistry extends {
  shared: infer TShared extends Record<string, unknown>
}
  ? TShared
  : Record<string, unknown>

export type BotifyContext = HydrateFlavor<Context>

export type BotifyCallbackButton = BotifyRegistry extends {
  callbacks: infer TCallbacks extends Record<string, unknown>
}
  ? {
      [TKey in keyof TCallbacks & string]: undefined extends TCallbacks[TKey]
        ? {
            text: string
            cbk: TKey
            data?: TCallbacks[TKey]
          }
        : Record<string, never> extends TCallbacks[TKey]
          ? {
              text: string
              cbk: TKey
              data?: TCallbacks[TKey]
            }
          : {
              text: string
              cbk: TKey
              data: TCallbacks[TKey]
            }
    }[keyof TCallbacks & string]
  : {
      text: string
      cbk: string
      data?: Record<string, unknown>
    }

export type BotifyInlineButton =
  | BotifyCallbackButton
  | { text: string; url: string }
  | { text: string; webApp: string }

export interface BotifyReplyButton {
  text: string
  requestContact?: boolean
  requestLocation?: boolean
}

export interface BotifyReplyObject {
  text?: string
  parseMode?: "HTML" | "MarkdownV2"
  photo?: BotifyAssetPath | `https://${string}` | `http://${string}` | InputFile
  video?: BotifyAssetPath | `https://${string}` | `http://${string}` | InputFile
  document?:
    | BotifyAssetPath
    | `https://${string}`
    | `http://${string}`
    | InputFile
  animation?:
    | BotifyAssetPath
    | `https://${string}`
    | `http://${string}`
    | InputFile
  buttons?: BotifyInlineButton[][]
  keyboard?: (string | BotifyReplyButton)[][]
  removeKeyboard?: boolean
  edit?: boolean
  toast?: string
  alert?: string
  replyTo?: boolean | number
  silent?: boolean
  protect?: boolean
  deleteTrigger?: boolean
}

export type BotifyReply =
  | string
  | BotifyReplyObject
  | BotifyReplyObject[]
  | undefined

export type BotifyHandlerReturn =
  | BotifyReply
  | Promise<BotifyReply>
  | void
  | Promise<void>

export interface CommandRunContext<TShared = BotifySharedContext> {
  ctx: BotifyContext
  args: string[]
  shared: TShared
}

export interface CommandDefinition<TShared = BotifySharedContext> {
  name?: string
  description?: string
  access?: BotifyRole
  setInMenu?: boolean
  run: (context: CommandRunContext<TShared>) => BotifyHandlerReturn
}

export interface CallbackRunContext<
  TData = Record<string, unknown>,
  TShared = BotifySharedContext,
> {
  ctx: BotifyContext
  data: TData
  shared: TShared
}

export type CallbackActionHandler<
  TData = Record<string, unknown>,
  TShared = BotifySharedContext,
> = (context: CallbackRunContext<TData, TShared>) => BotifyHandlerReturn

export type InferSchemaOutput<TSchema> = TSchema extends z.ZodType
  ? z.output<TSchema>
  : Record<string, unknown>

export interface CallbackWithActionsDefinition<
  TSchema extends z.ZodType | undefined = undefined,
  TShared = BotifySharedContext,
  TActions extends Record<
    string,
    CallbackActionHandler<InferSchemaOutput<TSchema>, TShared>
  > = Record<
    string,
    CallbackActionHandler<InferSchemaOutput<TSchema>, TShared>
  >,
> {
  access?: BotifyRole
  schema?: TSchema
  actions: TActions
  run?: never
}

export interface CallbackWithRunDefinition<
  TSchema extends z.ZodType | undefined = undefined,
  TShared = BotifySharedContext,
> {
  access?: BotifyRole
  schema?: TSchema
  run: CallbackActionHandler<InferSchemaOutput<TSchema>, TShared>
  actions?: never
}

export type CallbackDefinition<
  TSchema extends z.ZodType | undefined = undefined,
  TShared = BotifySharedContext,
  TActions extends Record<
    string,
    CallbackActionHandler<InferSchemaOutput<TSchema>, TShared>
  > = Record<
    string,
    CallbackActionHandler<InferSchemaOutput<TSchema>, TShared>
  >,
> =
  | CallbackWithActionsDefinition<TSchema, TShared, TActions>
  | CallbackWithRunDefinition<TSchema, TShared>

export interface SharedResolveContext {
  ctx: BotifyContext
}

export interface SharedDefinition<
  TResolved extends Record<string, unknown> = Record<string, unknown>,
> {
  access?: BotifyRole
  resolve?: (context: SharedResolveContext) => TResolved | Promise<TResolved>
}

export interface RoleResolverContext {
  ctx: BotifyContext
}

export type RoleResolver = (
  context: RoleResolverContext
) => boolean | Promise<boolean>

export interface MainAccessDeniedContext {
  ctx: BotifyContext
  role: string
}

export interface MainErrorContext {
  error: unknown
  ctx?: BotifyContext
  logger: Logger
}

export interface MainPollingTransportConfig {
  mode: "polling"
}

export interface MainWebhookTransportConfig {
  mode: "webhook"
  port?: number
  host?: string
  path?: string
  secretToken?: string
}

export type MainTransportConfig =
  | MainPollingTransportConfig
  | MainWebhookTransportConfig

export interface MainHealthConfig {
  enabled?: boolean
  port?: number
  path?: string
}

export interface MainConfig<
  TRoles extends Record<string, RoleResolver> = Record<string, RoleResolver>,
> {
  roles?: TRoles
  menuScopes?: Partial<Record<Extract<keyof TRoles, string>, BotCommandScope>>
  transport?: MainTransportConfig
  health?: MainHealthConfig
  assetCache?: AssetCacheAdapter
  onAccessDenied?: (context: MainAccessDeniedContext) => BotifyHandlerReturn
  onError?: (context: MainErrorContext) => BotifyHandlerReturn
  onShutdown?: () => void | Promise<void>
}

export interface AssetCacheKey {
  botId: string
  assetPath: string
  sha256: string
}

export interface AssetCacheAdapter {
  get(key: AssetCacheKey): string | undefined | Promise<string | undefined>
  set(key: AssetCacheKey, fileId: string): void | Promise<void>
  delete(key: AssetCacheKey): void | Promise<void>
  close?(): void | Promise<void>
}

export interface ManifestCommandEntry {
  id: string
  filePath: string
  command: string
  subcommandPath: string[]
  isRoot: boolean
  isSubcommand: boolean
  description?: string
  access?: string
  setInMenu: boolean
  sharedChain: string[]
}

export interface ManifestCallbackEntry {
  id: string
  shortId: string
  key: string
  filePath: string
  action?: string
  access?: string
  hasSchema: boolean
  sharedChain: string[]
}

export interface ManifestAssetEntry {
  assetPath: string
  filePath: string
  sha256: string
  size: number
}

export interface BotifyManifest {
  version: 1
  generatedAt: string
  roles: string[]
  commands: ManifestCommandEntry[]
  callbacks: ManifestCallbackEntry[]
  callbackShortIds: Record<string, string>
  assets: Record<string, ManifestAssetEntry>
}
