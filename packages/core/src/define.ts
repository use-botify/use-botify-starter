import type { z } from "zod"

import type {
  BotifySharedContext,
  CallbackActionHandler,
  CallbackDefinition,
  CallbackWithActionsDefinition,
  CallbackWithRunDefinition,
  CommandDefinition,
  InferSchemaOutput,
  MainConfig,
  RoleResolver,
  SharedDefinition,
} from "./types"

export function defineCommand<TShared = BotifySharedContext>(
  definition: CommandDefinition<TShared>
): CommandDefinition<TShared> {
  return definition
}

export function defineCallback<
  TSchema extends z.ZodType | undefined = undefined,
  TShared = BotifySharedContext,
  TActions extends Record<
    string,
    CallbackActionHandler<InferSchemaOutput<TSchema>, TShared>
  > = Record<
    string,
    CallbackActionHandler<InferSchemaOutput<TSchema>, TShared>
  >,
>(
  definition: CallbackWithActionsDefinition<TSchema, TShared, TActions>
): CallbackWithActionsDefinition<TSchema, TShared, TActions>
export function defineCallback<
  TSchema extends z.ZodType | undefined = undefined,
  TShared = BotifySharedContext,
>(
  definition: CallbackWithRunDefinition<TSchema, TShared>
): CallbackWithRunDefinition<TSchema, TShared>
export function defineCallback<
  TSchema extends z.ZodType | undefined = undefined,
  TShared = BotifySharedContext,
  TActions extends Record<
    string,
    CallbackActionHandler<InferSchemaOutput<TSchema>, TShared>
  > = Record<
    string,
    CallbackActionHandler<InferSchemaOutput<TSchema>, TShared>
  >,
>(
  definition: CallbackDefinition<TSchema, TShared, TActions>
): CallbackDefinition<TSchema, TShared, TActions> {
  return definition
}

export function defineShared<
  TResolved extends Record<string, unknown> = Record<string, unknown>,
>(definition: SharedDefinition<TResolved>): SharedDefinition<TResolved> {
  return definition
}

export function defineMain<
  TRoles extends Record<string, RoleResolver> = Record<string, RoleResolver>,
>(config: MainConfig<TRoles>): MainConfig<TRoles> {
  return config
}
