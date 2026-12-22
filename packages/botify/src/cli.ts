#!/usr/bin/env node
import { spawnSync } from "node:child_process"
import fs from "node:fs"
import path from "node:path"
import process from "node:process"
import { fileURLToPath } from "node:url"

const binName = process.platform === "win32" ? "botify.exe" : "botify"
const currentDir = path.dirname(fileURLToPath(import.meta.url))

function resolveGoBinary(): string {
  const fromEnv = process.env.BOTIFY_BIN?.trim()
  if (fromEnv) {
    return fromEnv
  }

  const candidates = [
    path.resolve(currentDir, "..", "bin", binName),
    path.resolve(currentDir, "..", "..", "..", "cli", "bin", binName),
  ]

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate
    }
  }

  return binName
}

const binary = resolveGoBinary()
const result = spawnSync(binary, process.argv.slice(2), {
  stdio: "inherit",
  env: process.env,
})

if (result.error) {
  console.error(
    `Failed to launch Botify Go CLI (${binary}): ${result.error.message}\n` +
      `Build it locally with: (cd cli && go build -o bin/${binName} ./cmd/botify)`
  )
  process.exit(1)
}

if (result.signal) {
  process.kill(process.pid, result.signal)
}

process.exit(result.status ?? 0)
