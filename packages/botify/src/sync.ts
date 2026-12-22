import crypto from "node:crypto"
import fs from "node:fs"
import path from "node:path"

import { compileProject } from "@botify/compiler"
import type { BotifyManifest } from "@botify/core"
import { Api } from "grammy"
import type { BotCommand, BotCommandScope } from "grammy/types"

export interface ScopedCommandGroup {
  scope: BotCommandScope
  commands: BotCommand[]
}

export interface SyncState {
  hash: string
  commands: BotCommand[]
  scopes?: ScopedCommandGroup[]
  syncedAt: string
}

export interface SyncMenuOptions {
  projectRoot: string
  token?: string
  dryRun?: boolean
  force?: boolean
  clear?: boolean
  scopes?: Record<string, BotCommandScope>
  api?: Pick<Api, "setMyCommands" | "deleteMyCommands">
}

export interface SyncMenuResult {
  action: "cleared" | "dry-run" | "skipped" | "synced"
  commands: BotCommand[]
  scopes: ScopedCommandGroup[]
  hash: string
  previousHash?: string
}

export function extractScopedMenuCommands(
  manifest: BotifyManifest,
  roleScopes: Record<string, BotCommandScope> = {}
): ScopedCommandGroup[] {
  const byScopeKey = new Map<string, ScopedCommandGroup>()

  const menuEntries = manifest.commands.filter(
    (cmd) =>
      cmd.setInMenu &&
      !cmd.isSubcommand &&
      typeof cmd.description === "string" &&
      cmd.description.length > 0
  )

  for (const cmd of menuEntries) {
    const scope: BotCommandScope = cmd.access
      ? (roleScopes[cmd.access] ?? { type: "all_chat_administrators" })
      : { type: "default" }
    const scopeKey = JSON.stringify(scope)

    let group = byScopeKey.get(scopeKey)
    if (!group) {
      group = { scope, commands: [] }
      byScopeKey.set(scopeKey, group)
    }

    group.commands.push({
      command: cmd.command,
      description: cmd.description ?? "",
    })
  }

  const groups = [...byScopeKey.values()]
  for (const group of groups) {
    group.commands.sort((a, b) => a.command.localeCompare(b.command))
  }

  return groups.sort((a, b) =>
    JSON.stringify(a.scope).localeCompare(JSON.stringify(b.scope))
  )
}

export function extractMenuCommands(manifest: BotifyManifest): BotCommand[] {
  return manifest.commands
    .filter(
      (cmd) =>
        cmd.setInMenu &&
        !cmd.isSubcommand &&
        typeof cmd.description === "string" &&
        cmd.description.length > 0
    )
    .map((cmd) => ({
      command: cmd.command,
      description: cmd.description ?? "",
    }))
    .sort((a, b) => a.command.localeCompare(b.command))
}

export function computeMenuHash(payload: unknown): string {
  return crypto
    .createHash("sha256")
    .update(JSON.stringify(payload))
    .digest("hex")
}

export function readSyncState(projectRoot: string): SyncState | undefined {
  const statePath = path.join(projectRoot, ".botify", "sync-state.json")
  if (!fs.existsSync(statePath)) {
    return undefined
  }
  try {
    return JSON.parse(fs.readFileSync(statePath, "utf8")) as SyncState
  } catch {
    return undefined
  }
}

export function writeSyncState(projectRoot: string, state: SyncState): void {
  const statePath = path.join(projectRoot, ".botify", "sync-state.json")
  fs.mkdirSync(path.dirname(statePath), { recursive: true })
  fs.writeFileSync(statePath, `${JSON.stringify(state, null, 2)}\n`, "utf8")
}

export async function syncCommandMenu(
  options: SyncMenuOptions
): Promise<SyncMenuResult> {
  const { projectRoot, dryRun = false, force = false, clear = false } = options
  const compiled = await compileProject(projectRoot)
  const scopes = extractScopedMenuCommands(compiled.manifest, options.scopes)
  const commands = extractMenuCommands(compiled.manifest)
  const hash = computeMenuHash(scopes)
  const previous = readSyncState(projectRoot)

  const resolveApi = (): Pick<Api, "setMyCommands" | "deleteMyCommands"> => {
    if (options.api) {
      return options.api
    }
    const token = options.token ?? process.env.BOT_TOKEN
    if (!token) {
      throw new Error(
        "BOT_TOKEN is required to sync commands with Telegram (use --dry-run to preview without a token)."
      )
    }
    return new Api(token)
  }

  if (clear) {
    if (dryRun) {
      return {
        action: "dry-run",
        commands: [],
        scopes: [],
        hash: computeMenuHash([]),
        previousHash: previous?.hash,
      }
    }

    const api = resolveApi()
    const scopesToClear = previous?.scopes ?? [{ scope: { type: "default" } }]
    for (const group of scopesToClear) {
      await api.deleteMyCommands({ scope: group.scope })
    }
    const statePath = path.join(projectRoot, ".botify", "sync-state.json")
    fs.rmSync(statePath, { force: true })
    return {
      action: "cleared",
      commands: [],
      scopes: [],
      hash: computeMenuHash([]),
      previousHash: previous?.hash,
    }
  }

  if (!force && previous?.hash === hash) {
    return {
      action: "skipped",
      commands,
      scopes,
      hash,
      previousHash: previous.hash,
    }
  }

  if (dryRun) {
    return {
      action: "dry-run",
      commands,
      scopes,
      hash,
      previousHash: previous?.hash,
    }
  }

  const api = resolveApi()
  for (const group of scopes) {
    if (group.scope.type === "default") {
      await api.setMyCommands(group.commands)
    } else {
      await api.setMyCommands(group.commands, { scope: group.scope })
    }
  }
  writeSyncState(projectRoot, {
    hash,
    commands,
    scopes,
    syncedAt: new Date().toISOString(),
  })

  return {
    action: "synced",
    commands,
    scopes,
    hash,
    previousHash: previous?.hash,
  }
}
