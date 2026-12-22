import fs from "node:fs"
import path from "node:path"

import {
  type BotifyManifest,
  type ManifestCallbackEntry,
  type ManifestCommandEntry,
  TELEGRAM_CALLBACK_DATA_MAX_BYTES,
} from "@botify/core"

import {
  type CallbackAstMetadata,
  type CommandAstMetadata,
  extractCallbackAst,
  extractCommandAst,
  extractMainAst,
  extractSharedAst,
  type MainAstMetadata,
  type SharedAstMetadata,
  type StaticCallbackButtonRef,
} from "./ast"
import type { DiscoveredFiles } from "./discover"
import { BotifyCompileError, type CompileDiagnostic } from "./errors"

const TELEGRAM_COMMAND_REGEX = /^[a-z0-9_]{1,32}$/
const SUBCOMMAND_SEGMENT_REGEX = /^[a-z0-9_-]{1,32}$/

export interface SharedNode {
  filePath: string
  ast: SharedAstMetadata
}

export interface CompiledRouteGraph {
  mainFile?: string
  mainAst: MainAstMetadata
  sharedNodes: Map<string, SharedNode>
  commands: ManifestCommandEntry[]
  callbacks: ManifestCallbackEntry[]
  manifest: BotifyManifest
}

function isRouteGroup(segment: string): boolean {
  return segment.startsWith("(") && segment.endsWith(")") && segment.length > 2
}

function getFeatureDirSegments(filePath: string): string[] {
  // filePath is like "src/feature/admin/ban/cmd.ts" or "src/feature/cmd.ts"
  const relToFeature = filePath.replace(/^src\/feature\/?/, "")
  const dirPart = path.posix.dirname(relToFeature)
  if (dirPart === "." || dirPart === "") {
    return []
  }
  return dirPart.split("/")
}

function resolveSharedChain(
  rawSegments: string[],
  sharedByDir: Map<string, SharedNode>
): string[] {
  const chain: string[] = []
  const rootShared = sharedByDir.get("")
  if (rootShared) {
    chain.push(rootShared.filePath)
  }

  let acc = ""
  for (const seg of rawSegments) {
    acc = acc ? `${acc}/${seg}` : seg
    const node = sharedByDir.get(acc)
    if (node) {
      chain.push(node.filePath)
    }
  }
  return chain
}

function resolveEffectiveAccess(
  explicitAccess: string | undefined,
  sharedChain: string[],
  sharedNodes: Map<string, SharedNode>
): string | undefined {
  if (explicitAccess !== undefined) {
    return explicitAccess
  }

  for (let i = sharedChain.length - 1; i >= 0; i--) {
    const filePath = sharedChain[i]
    if (!filePath) {
      continue
    }
    const node = sharedNodes.get(filePath)
    if (node?.ast.access !== undefined) {
      return node.ast.access
    }
  }

  return undefined
}

function readSource(projectRoot: string, relPath: string): string {
  return fs.readFileSync(path.join(projectRoot, relPath), "utf8")
}

export function buildAndValidateGraph(
  projectRoot: string,
  discovered: DiscoveredFiles
): CompiledRouteGraph {
  const diagnostics: CompileDiagnostic[] = []

  let mainAst: MainAstMetadata = {
    roles: [],
    hasOnAccessDenied: false,
    hasOnError: false,
    hasOnShutdown: false,
  }

  if (discovered.mainFile) {
    try {
      mainAst = extractMainAst(
        discovered.mainFile,
        readSource(projectRoot, discovered.mainFile)
      )
    } catch (error) {
      diagnostics.push({
        code: "PARSE_ERROR",
        filePath: discovered.mainFile,
        message: error instanceof Error ? error.message : String(error),
      })
    }
  }

  const definedRoles = new Set(mainAst.roles)
  const sharedNodes = new Map<string, SharedNode>()
  const sharedByDir = new Map<string, SharedNode>()

  for (const sharedPath of discovered.featureSharedFiles) {
    try {
      const ast = extractSharedAst(
        sharedPath,
        readSource(projectRoot, sharedPath)
      )
      if (ast.access !== undefined && !definedRoles.has(ast.access)) {
        diagnostics.push({
          code: "UNDEFINED_ROLE",
          filePath: sharedPath,
          message: `Role "${ast.access}" is not declared in src/main.ts roles.`,
        })
      }
      const node: SharedNode = { filePath: sharedPath, ast }
      sharedNodes.set(sharedPath, node)

      const dirKey = getFeatureDirSegments(sharedPath).join("/")
      sharedByDir.set(dirKey, node)
    } catch (error) {
      diagnostics.push({
        code: "PARSE_ERROR",
        filePath: sharedPath,
        message: error instanceof Error ? error.message : String(error),
      })
    }
  }

  const commands: ManifestCommandEntry[] = []
  const commandTriggerMap = new Map<string, string>()
  const staticButtonChecks: {
    filePath: string
    button: StaticCallbackButtonRef
  }[] = []

  const processCommand = (
    filePath: string,
    isRoot: boolean,
    ast: CommandAstMetadata,
    rawSegments: string[]
  ): void => {
    if (!ast.hasRun) {
      diagnostics.push({
        code: "MISSING_RUN",
        filePath,
        message: "defineCommand() must specify a run() handler.",
      })
    }

    const routeSegments = rawSegments.filter((seg) => !isRouteGroup(seg))
    if (!isRoot && routeSegments.length === 0) {
      diagnostics.push({
        code: "INVALID_COMMAND_PATH",
        filePath,
        message:
          "Feature command cannot sit directly in src/feature/ or only inside route groups; place root /start in src/cmd.ts.",
      })
      return
    }

    const sharedChain = isRoot
      ? []
      : resolveSharedChain(rawSegments, sharedByDir)
    const effectiveAccess = resolveEffectiveAccess(
      ast.access,
      sharedChain,
      sharedNodes
    )

    if (effectiveAccess !== undefined && !definedRoles.has(effectiveAccess)) {
      diagnostics.push({
        code: "UNDEFINED_ROLE",
        filePath,
        message: `Access role "${effectiveAccess}" is not declared in src/main.ts roles.`,
      })
    }

    let command: string
    let subcommandPath: string[] = []
    let isSubcommand = false

    if (isRoot) {
      command = ast.name ?? "start"
    } else if (routeSegments.length === 1) {
      command = ast.name ?? routeSegments[0] ?? ""
    } else {
      isSubcommand = true
      command = routeSegments[0] ?? ""
      const middle = routeSegments.slice(1, -1)
      const leaf = ast.name ?? routeSegments[routeSegments.length - 1] ?? ""
      subcommandPath = [...middle, leaf]
    }

    if (!TELEGRAM_COMMAND_REGEX.test(command)) {
      diagnostics.push({
        code: "INVALID_COMMAND_NAME",
        filePath,
        message: `Telegram command "${command}" must match ${TELEGRAM_COMMAND_REGEX.source}.`,
      })
    }

    for (const seg of subcommandPath) {
      if (!SUBCOMMAND_SEGMENT_REGEX.test(seg)) {
        diagnostics.push({
          code: "INVALID_SUBCOMMAND_NAME",
          filePath,
          message: `Sub-command segment "${seg}" must match ${SUBCOMMAND_SEGMENT_REGEX.source}.`,
        })
      }
    }

    if (ast.description !== undefined) {
      if (ast.description.length < 1 || ast.description.length > 256) {
        diagnostics.push({
          code: "INVALID_MENU_DESCRIPTION",
          filePath,
          message: "Command description must be between 1 and 256 characters.",
        })
      }
    }

    let setInMenu = false
    if (isSubcommand) {
      if (ast.setInMenu === true) {
        diagnostics.push({
          code: "SUBCOMMAND_IN_MENU",
          filePath,
          message:
            "setInMenu: true is not allowed on nested sub-commands (Telegram rejects spaces in menu commands).",
        })
      }
      setInMenu = false
    } else if (ast.setInMenu === true) {
      if (!ast.description || ast.description.length === 0) {
        diagnostics.push({
          code: "MISSING_MENU_DESCRIPTION",
          filePath,
          message:
            "setInMenu: true requires a non-empty description (1–256 chars).",
        })
      }
      setInMenu = true
    } else if (ast.setInMenu === false) {
      setInMenu = false
    } else {
      const isPublic = effectiveAccess === undefined
      setInMenu =
        isPublic && Boolean(ast.description && ast.description.length > 0)
    }

    const triggerKey = isSubcommand
      ? `${command} ${subcommandPath.join(" ")}`
      : command
    const existingFile = commandTriggerMap.get(triggerKey)
    if (existingFile) {
      diagnostics.push({
        code: "DUPLICATE_COMMAND",
        filePath,
        message: `Duplicate command trigger "/${triggerKey}" already registered by ${existingFile}.`,
      })
    } else {
      commandTriggerMap.set(triggerKey, filePath)
    }

    commands.push({
      id: triggerKey,
      filePath,
      command,
      subcommandPath,
      isRoot,
      isSubcommand,
      description: ast.description,
      access: effectiveAccess,
      setInMenu,
      sharedChain,
    })
  }

  if (discovered.rootCommandFile) {
    try {
      const ast = extractCommandAst(
        discovered.rootCommandFile,
        readSource(projectRoot, discovered.rootCommandFile)
      )
      for (const button of ast.staticButtons) {
        staticButtonChecks.push({
          filePath: discovered.rootCommandFile,
          button,
        })
      }
      processCommand(discovered.rootCommandFile, true, ast, [])
    } catch (error) {
      diagnostics.push({
        code: "PARSE_ERROR",
        filePath: discovered.rootCommandFile,
        message: error instanceof Error ? error.message : String(error),
      })
    }
  }

  for (const cmdFile of discovered.featureCommandFiles) {
    try {
      const ast = extractCommandAst(cmdFile, readSource(projectRoot, cmdFile))
      for (const button of ast.staticButtons) {
        staticButtonChecks.push({ filePath: cmdFile, button })
      }
      processCommand(cmdFile, false, ast, getFeatureDirSegments(cmdFile))
    } catch (error) {
      diagnostics.push({
        code: "PARSE_ERROR",
        filePath: cmdFile,
        message: error instanceof Error ? error.message : String(error),
      })
    }
  }

  const callbacks: ManifestCallbackEntry[] = []
  const callbackKeyMap = new Map<string, string>()

  const processCallback = (
    filePath: string,
    isRoot: boolean,
    ast: CallbackAstMetadata,
    rawSegments: string[]
  ): void => {
    if (!ast.hasRun && ast.actions.length === 0) {
      diagnostics.push({
        code: "EMPTY_CALLBACK",
        filePath,
        message:
          "defineCallback() must provide either an actions map or a run() handler.",
      })
    }

    const routeSegments = rawSegments.filter((seg) => !isRouteGroup(seg))
    if (!isRoot && routeSegments.length === 0) {
      diagnostics.push({
        code: "INVALID_CALLBACK_PATH",
        filePath,
        message:
          "Feature callback cannot sit directly in src/feature/ or only inside route groups.",
      })
      return
    }

    const sharedChain = isRoot
      ? []
      : resolveSharedChain(rawSegments, sharedByDir)
    const effectiveAccess = resolveEffectiveAccess(
      ast.access,
      sharedChain,
      sharedNodes
    )

    if (effectiveAccess !== undefined && !definedRoles.has(effectiveAccess)) {
      diagnostics.push({
        code: "UNDEFINED_ROLE",
        filePath,
        message: `Access role "${effectiveAccess}" is not declared in src/main.ts roles.`,
      })
    }

    const keyPrefix = isRoot ? "start" : routeSegments.join(":")

    const registerKey = (key: string, action?: string): void => {
      const existing = callbackKeyMap.get(key)
      if (existing) {
        diagnostics.push({
          code: "DUPLICATE_CALLBACK",
          filePath,
          message: `Duplicate callback key "${key}" already registered by ${existing}.`,
        })
        return
      }
      callbackKeyMap.set(key, filePath)
      callbacks.push({
        id: key,
        shortId: "",
        key,
        filePath,
        action,
        access: effectiveAccess,
        hasSchema: ast.hasSchema,
        sharedChain,
      })
    }

    if (ast.hasRun) {
      registerKey(keyPrefix)
    }

    for (const action of ast.actions) {
      registerKey(`${keyPrefix}:${action}`, action)
    }
  }

  if (discovered.rootCallbackFile) {
    try {
      const ast = extractCallbackAst(
        discovered.rootCallbackFile,
        readSource(projectRoot, discovered.rootCallbackFile)
      )
      for (const button of ast.staticButtons) {
        staticButtonChecks.push({
          filePath: discovered.rootCallbackFile,
          button,
        })
      }
      processCallback(discovered.rootCallbackFile, true, ast, [])
    } catch (error) {
      diagnostics.push({
        code: "PARSE_ERROR",
        filePath: discovered.rootCallbackFile,
        message: error instanceof Error ? error.message : String(error),
      })
    }
  }

  for (const cbkFile of discovered.featureCallbackFiles) {
    try {
      const ast = extractCallbackAst(cbkFile, readSource(projectRoot, cbkFile))
      for (const button of ast.staticButtons) {
        staticButtonChecks.push({ filePath: cbkFile, button })
      }
      processCallback(cbkFile, false, ast, getFeatureDirSegments(cbkFile))
    } catch (error) {
      diagnostics.push({
        code: "PARSE_ERROR",
        filePath: cbkFile,
        message: error instanceof Error ? error.message : String(error),
      })
    }
  }

  // Assign deterministic compact short IDs sorted by key
  commands.sort((a, b) => a.id.localeCompare(b.id))
  callbacks.sort((a, b) => a.key.localeCompare(b.key))

  const callbackShortIds: Record<string, string> = {}
  for (let i = 0; i < callbacks.length; i++) {
    const entry = callbacks[i]
    if (!entry) {
      continue
    }
    const shortId = `c${i}`
    if (Buffer.byteLength(shortId, "utf8") > TELEGRAM_CALLBACK_DATA_MAX_BYTES) {
      diagnostics.push({
        code: "CALLBACK_BUDGET_EXCEEDED",
        filePath: entry.filePath,
        message: `Generated shortId "${shortId}" exceeds 64-byte Telegram callback_data limit.`,
      })
    }
    entry.shortId = shortId
    callbackShortIds[entry.key] = shortId
  }

  // Validate compile-time static callback button payloads against 64-byte budget
  for (const { filePath, button } of staticButtonChecks) {
    const prefix = callbackShortIds[button.cbk] ?? button.cbk
    const hasNonEmptyData =
      button.hasStaticData &&
      button.staticData !== undefined &&
      Object.keys(button.staticData).length > 0
    const encoded = hasNonEmptyData
      ? `${prefix}:${JSON.stringify(button.staticData)}`
      : prefix
    const bytes = Buffer.byteLength(encoded, "utf8")
    if (bytes > TELEGRAM_CALLBACK_DATA_MAX_BYTES) {
      diagnostics.push({
        code: "CALLBACK_BUDGET_EXCEEDED",
        filePath,
        message: `Static callback payload for "${button.cbk}" is ${bytes} bytes, exceeding Telegram's ${TELEGRAM_CALLBACK_DATA_MAX_BYTES}-byte limit.`,
      })
    }
  }

  if (diagnostics.length > 0) {
    throw new BotifyCompileError(diagnostics)
  }

  const manifest: BotifyManifest = {
    version: 1,
    generatedAt: new Date().toISOString(),
    roles: [...definedRoles].sort(),
    commands,
    callbacks,
    callbackShortIds,
    assets: discovered.assets,
  }

  return {
    mainFile: discovered.mainFile,
    mainAst,
    sharedNodes,
    commands,
    callbacks,
    manifest,
  }
}
