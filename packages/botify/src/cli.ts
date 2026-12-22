#!/usr/bin/env node
import fs from "node:fs"
import path from "node:path"
import process from "node:process"
import { pathToFileURL } from "node:url"

import { buildProject, compileProject } from "@botify/compiler"
import { defineCommand, runMain } from "citty"

import { runDevServer } from "./dev"
import { formatRoutesTable } from "./routes-table"
import { syncCommandMenu } from "./sync"

function loadDotEnv(projectRoot: string): void {
  const envFile = path.join(projectRoot, ".env")
  if (fs.existsSync(envFile) && typeof process.loadEnvFile === "function") {
    process.loadEnvFile(envFile)
  }
}

const devCmd = defineCommand({
  meta: {
    name: "dev",
    description:
      "Start persistent-shell dev server with atomic handler hot-swapping",
  },
  args: {
    cwd: {
      type: "string",
      description: "Project root directory",
    },
  },
  async run({ args }) {
    const projectRoot = path.resolve(args.cwd ?? process.cwd())
    await runDevServer({ projectRoot })
  },
})

const buildCmd = defineCommand({
  meta: {
    name: "build",
    description:
      "Run 4-pass validation, generate .botify/ artifacts, and bundle production server",
  },
  args: {
    cwd: {
      type: "string",
      description: "Project root directory",
    },
  },
  async run({ args }) {
    const projectRoot = path.resolve(args.cwd ?? process.cwd())
    const result = await buildProject(projectRoot)
    const relOut = path.relative(projectRoot, result.bundle.outFile)
    console.log(
      `Built ${result.manifest.commands.length} command(s), ${result.manifest.callbacks.length} callback(s), ${Object.keys(result.manifest.assets).length} asset(s) -> ${relOut} (${Math.round(result.bundle.durationMs)}ms)`
    )
  },
})

const startCmd = defineCommand({
  meta: {
    name: "start",
    description: "Run the compiled .botify/dist/server.mjs production bundle",
  },
  args: {
    cwd: {
      type: "string",
      description: "Project root directory",
    },
  },
  async run({ args }) {
    const projectRoot = path.resolve(args.cwd ?? process.cwd())
    const serverEntry = path.join(projectRoot, ".botify", "dist", "server.mjs")
    if (!fs.existsSync(serverEntry)) {
      throw new Error(
        `Production bundle not found at ${serverEntry}. Run "botify build" first.`
      )
    }
    if (projectRoot !== process.cwd()) {
      process.chdir(projectRoot)
    }
    await import(pathToFileURL(serverEntry).href)
  },
})

const routesCmd = defineCommand({
  meta: {
    name: "routes",
    description:
      "Print registered commands, sub-commands, callbacks, roles, and menu flags",
  },
  args: {
    cwd: {
      type: "string",
      description: "Project root directory",
    },
  },
  async run({ args }) {
    const projectRoot = path.resolve(args.cwd ?? process.cwd())
    const compiled = await compileProject(projectRoot)
    console.log(formatRoutesTable(compiled.manifest))
  },
})

const syncCmd = defineCommand({
  meta: {
    name: "sync",
    description:
      "Diff .botify/manifest.json against Telegram setMyCommands and sync",
  },
  args: {
    cwd: {
      type: "string",
      description: "Project root directory",
    },
    "dry-run": {
      type: "boolean",
      description: "Preview menu changes without calling Telegram API",
      default: false,
    },
    force: {
      type: "boolean",
      description: "Force setMyCommands even when local hash matches",
      default: false,
    },
    clear: {
      type: "boolean",
      description: "Clear Telegram bot command menu",
      default: false,
    },
  },
  async run({ args }) {
    const projectRoot = path.resolve(args.cwd ?? process.cwd())
    loadDotEnv(projectRoot)

    const result = await syncCommandMenu({
      projectRoot,
      dryRun: Boolean(args["dry-run"]),
      force: Boolean(args.force),
      clear: Boolean(args.clear),
    })

    if (result.action === "skipped") {
      console.log(
        `Menu already up to date (hash ${result.hash.slice(0, 12)}). Use --force to push anyway.`
      )
      return
    }

    if (result.action === "dry-run") {
      console.log(
        `[dry-run] Would sync ${result.commands.length} command(s) (hash ${result.hash.slice(0, 12)}):`
      )
      for (const cmd of result.commands) {
        console.log(`  /${cmd.command} - ${cmd.description}`)
      }
      return
    }

    if (result.action === "cleared") {
      console.log("Cleared Telegram command menu.")
      return
    }

    console.log(
      `Synced ${result.commands.length} command(s) to Telegram (hash ${result.hash.slice(0, 12)}).`
    )
  },
})

const main = defineCommand({
  meta: {
    name: "botify",
    version: "0.1.0",
    description:
      "Botify CLI — Next.js-inspired framework for grammY Telegram bots",
  },
  subCommands: {
    dev: devCmd,
    build: buildCmd,
    start: startCmd,
    routes: routesCmd,
    sync: syncCmd,
  },
})

void runMain(main)
