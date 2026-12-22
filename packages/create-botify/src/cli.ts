#!/usr/bin/env node
import path from "node:path"
import process from "node:process"

import * as p from "@clack/prompts"

import { scaffoldProject } from "./scaffold"

function parseArgs(argv: string[]): {
  targetDir?: string
  yes: boolean
  transport?: "polling" | "webhook"
} {
  let targetDir: string | undefined
  let yes = false
  let transport: "polling" | "webhook" | undefined

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (!arg) {
      continue
    }
    if (arg === "--yes" || arg === "-y") {
      yes = true
    } else if (arg === "--webhook") {
      transport = "webhook"
    } else if (arg === "--polling") {
      transport = "polling"
    } else if (!arg.startsWith("-") && !targetDir) {
      targetDir = arg
    }
  }

  return { targetDir, yes, transport }
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2))

  p.intro("create-botify — Scaffold a Botify Telegram bot")

  let targetDir = args.targetDir
  let transport: "polling" | "webhook" = args.transport ?? "polling"

  if (!args.yes) {
    if (!targetDir) {
      const nameInput = await p.text({
        message: "Where should we create your Botify project?",
        placeholder: "my-bot",
        defaultValue: "my-bot",
        validate(value) {
          if (!value || value.trim().length === 0) {
            return "Please enter a directory name."
          }
          return undefined
        },
      })

      if (p.isCancel(nameInput)) {
        p.cancel("Operation cancelled.")
        process.exit(0)
      }
      targetDir = nameInput
    }

    if (!args.transport) {
      const transportChoice = await p.select({
        message: "Choose your default production transport:",
        options: [
          {
            value: "polling",
            label: "Concurrent Long Polling (@grammyjs/runner)",
            hint: "recommended for most VPS deployments",
          },
          {
            value: "webhook",
            label: "Native Webhook Server (node:http)",
            hint: "behind Nginx / Caddy / Traefik",
          },
        ],
      })

      if (p.isCancel(transportChoice)) {
        p.cancel("Operation cancelled.")
        process.exit(0)
      }
      transport = transportChoice
    }
  }

  const finalDir = targetDir ?? "my-bot"
  const resolvedDir = path.resolve(process.cwd(), finalDir)
  const projectName = path.basename(resolvedDir)

  const spinner = p.spinner()
  spinner.start(`Scaffolding ${projectName}...`)

  try {
    const result = scaffoldProject({
      targetDir: resolvedDir,
      projectName,
      transport,
    })
    spinner.stop(`Created ${result.filesCreated.length} files in ${finalDir}`)

    p.note(
      [
        `cd ${finalDir}`,
        "pnpm install",
        "cp .env.example .env",
        "pnpm dev",
      ].join("\n"),
      "Next steps"
    )
    p.outro("Happy building with Botify!")
  } catch (error) {
    spinner.stop("Failed to scaffold project")
    p.log.error(error instanceof Error ? error.message : String(error))
    process.exitCode = 1
  }
}

void main()
