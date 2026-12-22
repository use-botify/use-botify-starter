import { execFileSync } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

import { describe, expect, it } from "vitest"

import {
  BotifyCompileError,
  buildProject,
  compileForDev,
  compileProject,
} from "../src/index"

function writeFiles(root: string, files: Record<string, string>): void {
  for (const [relPath, content] of Object.entries(files)) {
    const abs = path.join(root, relPath)
    fs.mkdirSync(path.dirname(abs), { recursive: true })
    fs.writeFileSync(abs, content, "utf8")
  }
}

function createTempProject(files: Record<string, string>): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "botify-compiler-"))
  writeFiles(dir, files)
  return dir
}

describe("@botify/compiler 4-pass pipeline", () => {
  it("compiles hybrid routes, route groups, shared inheritance, private ignores, and emits .botify/ artifacts", async () => {
    const root = createTempProject({
      "public/welcome.png": "fake-png-bytes",
      "src/main.ts": `
        import { defineMain } from "botify"
        export default defineMain({
          roles: {
            admin: () => true,
            mod: () => true,
          },
        })
      `,
      "src/cmd.ts": `
        import { defineCommand } from "botify"
        export default defineCommand({
          description: "Start bot",
          run() { return "hi" },
        })
      `,
      "src/feature/admin/shared.ts": `
        import { defineShared } from "botify"
        export default defineShared({
          access: "admin",
          resolve() { return { isAdmin: true } },
        })
      `,
      "src/feature/admin/_utils/helpers.ts": `export const helper = 1`,
      "src/feature/admin/_ignored/cmd.ts": `
        import { defineCommand } from "botify"
        export default defineCommand({ run() { return "never" } })
      `,
      "src/feature/admin/ban/cmd.ts": `
        import { defineCommand } from "botify"
        export default defineCommand({
          description: "Ban a user",
          run() { return "banned" },
        })
      `,
      "src/feature/admin/ban/cbk.ts": `
        import { defineCallback } from "botify"
        import { z } from "zod"
        export default defineCallback({
          schema: z.object({ target: z.string() }),
          actions: {
            undo({ data }) { return data.target },
          },
        })
      `,
      "src/feature/(moderation)/shared.ts": `
        import { defineShared } from "botify"
        export default defineShared({
          access: "mod",
        })
      `,
      "src/feature/(moderation)/warn/cmd.ts": `
        import { defineCommand } from "botify"
        export default defineCommand({
          description: "Warn a user",
          setInMenu: true,
          run() { return "warned" },
        })
      `,
    })

    try {
      const result = await compileProject(root)
      const { manifest } = result

      expect(manifest.roles).toEqual(["admin", "mod"])
      expect(Object.keys(manifest.assets)).toEqual(["/welcome.png"])

      // _ignored must be excluded
      expect(manifest.commands.map((c) => c.id)).toEqual([
        "admin ban",
        "start",
        "warn",
      ])

      const startCmd = manifest.commands.find((c) => c.id === "start")
      expect(startCmd?.setInMenu).toBe(true)

      const banCmd = manifest.commands.find((c) => c.id === "admin ban")
      expect(banCmd?.isSubcommand).toBe(true)
      expect(banCmd?.access).toBe("admin")
      expect(banCmd?.setInMenu).toBe(false)
      expect(banCmd?.sharedChain).toEqual(["src/feature/admin/shared.ts"])

      const warnCmd = manifest.commands.find((c) => c.id === "warn")
      expect(warnCmd?.command).toBe("warn")
      expect(warnCmd?.access).toBe("mod")
      expect(warnCmd?.setInMenu).toBe(true)
      expect(warnCmd?.sharedChain).toEqual([
        "src/feature/(moderation)/shared.ts",
      ])

      expect(manifest.callbacks).toHaveLength(1)
      expect(manifest.callbacks[0]?.key).toBe("admin:ban:undo")
      expect(manifest.callbacks[0]?.shortId).toBe("c0")
      expect(manifest.callbacks[0]?.access).toBe("admin")

      const typesDts = fs.readFileSync(result.artifacts.typesPath, "utf8")
      expect(typesDts).toContain('assets: "/welcome.png"')
      expect(typesDts).toContain('roles: "admin" | "mod"')
      expect(typesDts).toContain('"admin:ban:undo": BotifyExtractCbkData<')

      const routesGen = fs.readFileSync(result.artifacts.routesPath, "utf8")
      expect(routesGen).toContain("export const routes: BotifyRoutesModule")

      expect(fs.existsSync(result.artifacts.manifestPath)).toBe(true)
    } finally {
      fs.rmSync(root, { recursive: true, force: true })
    }
  })

  it("rejects duplicate commands across route groups", async () => {
    const root = createTempProject({
      "src/feature/(admin)/ban/cmd.ts": `
        import { defineCommand } from "botify"
        export default defineCommand({ run() { return "a" } })
      `,
      "src/feature/ban/cmd.ts": `
        import { defineCommand } from "botify"
        export default defineCommand({ run() { return "b" } })
      `,
    })

    try {
      await expect(compileProject(root)).rejects.toMatchObject({
        name: "BotifyCompileError",
        diagnostics: expect.arrayContaining([
          expect.objectContaining({ code: "DUPLICATE_COMMAND" }),
        ]),
      })
    } finally {
      fs.rmSync(root, { recursive: true, force: true })
    }
  })

  it("rejects invalid Telegram command names, sub-command setInMenu, missing menu descriptions, and undefined roles", async () => {
    const root = createTempProject({
      "src/main.ts": `
        import { defineMain } from "botify"
        export default defineMain({ roles: { admin: () => true } })
      `,
      "src/feature/Invalid-Name/cmd.ts": `
        import { defineCommand } from "botify"
        export default defineCommand({
          setInMenu: true,
          run() { return "x" },
        })
      `,
      "src/feature/admin/ban/cmd.ts": `
        import { defineCommand } from "botify"
        export default defineCommand({
          access: "ghost",
          setInMenu: true,
          description: "Ban",
          run() { return "y" },
        })
      `,
    })

    try {
      let caught: unknown
      try {
        await compileProject(root)
      } catch (err) {
        caught = err
      }
      expect(caught).toBeInstanceOf(BotifyCompileError)
      const codes = (caught as BotifyCompileError).diagnostics.map(
        (d) => d.code
      )
      expect(codes).toContain("INVALID_COMMAND_NAME")
      expect(codes).toContain("MISSING_MENU_DESCRIPTION")
      expect(codes).toContain("SUBCOMMAND_IN_MENU")
      expect(codes).toContain("UNDEFINED_ROLE")
    } finally {
      fs.rmSync(root, { recursive: true, force: true })
    }
  })

  it("bundles dev chunks and production server via Rolldown", async () => {
    const root = fs.mkdtempSync(path.join(import.meta.dirname, ".tmp-bundle-"))
    writeFiles(root, {
      "package.json": JSON.stringify({ name: "fixture-bot", type: "module" }),
      "src/main.ts": `
        export default {
          roles: { admin: () => true },
        }
      `,
      "src/cmd.ts": `
        export default {
          description: "Start",
          run() { return "hello" },
        }
      `,
    })

    try {
      const devResult = await compileForDev(root)
      expect(fs.existsSync(devResult.devBundle.outFile)).toBe(true)

      const prodResult = await buildProject(root)
      expect(fs.existsSync(prodResult.bundle.outFile)).toBe(true)
    } finally {
      fs.rmSync(root, { recursive: true, force: true })
    }
  })

  it("rejects static inline callback button payloads exceeding 64 bytes at compile time", async () => {
    const root = createTempProject({
      "src/cmd.ts": `
        import { defineCommand } from "@botify/core"
        export default defineCommand({
          description: "Start",
          run() {
            return {
              text: "Pick one",
              buttons: [[
                {
                  text: "Huge",
                  cbk: "status:refresh",
                  data: { payload: "${"x".repeat(65)}" },
                },
              ]],
            }
          },
        })
      `,
      "src/feature/status/cbk.ts": `
        import { defineCallback } from "@botify/core"
        export default defineCallback({
          actions: {
            refresh() { return "ok" },
          },
        })
      `,
    })

    try {
      await expect(compileProject(root)).rejects.toMatchObject({
        name: "BotifyCompileError",
        diagnostics: expect.arrayContaining([
          expect.objectContaining({ code: "CALLBACK_BUDGET_EXCEEDED" }),
        ]),
      })
    } finally {
      fs.rmSync(root, { recursive: true, force: true })
    }
  })

  it("generated .botify/types.d.ts typechecks with tsc --noEmit and catches invalid asset paths", async () => {
    const root = fs.mkdtempSync(
      path.join(import.meta.dirname, ".tmp-typecheck-")
    )
    writeFiles(root, {
      "tsconfig.json": JSON.stringify({
        compilerOptions: {
          target: "ES2024",
          module: "ESNext",
          moduleResolution: "Bundler",
          strict: true,
          skipLibCheck: true,
          noEmit: true,
          types: ["node"],
        },
        include: ["src", ".botify/types.d.ts"],
      }),
      "public/welcome.png": "png",
      "src/main.ts": `
        import { defineMain } from "@botify/core"
        export default defineMain({
          roles: { admin: () => true },
        })
      `,
      "src/feature/admin/shared.ts": `
        import { defineShared } from "@botify/core"
        export default defineShared({
          access: "admin",
          resolve() { return { isSuperAdmin: true } },
        })
      `,
      "src/feature/admin/ban/cmd.ts": `
        import { defineCommand } from "@botify/core"
        export default defineCommand({
          description: "Ban",
          run({ shared }) {
            const check: boolean = shared.isSuperAdmin
            return {
              text: String(check),
              photo: "/welcome.png",
              buttons: [[{ text: "Undo", cbk: "admin:ban:undo", data: { target: "u1" } }]],
            }
          },
        })
      `,
      "src/feature/admin/ban/cbk.ts": `
        import { defineCallback } from "@botify/core"
        import { z } from "zod"
        export default defineCallback({
          schema: z.object({ target: z.string() }),
          actions: {
            undo({ data, shared }) {
              const check: boolean = shared.isSuperAdmin
              return \`\${data.target}:\${String(check)}\`
            },
          },
        })
      `,
    })

    const tscScript = path.resolve(
      import.meta.dirname,
      "..",
      "node_modules",
      "typescript",
      "bin",
      "tsc"
    )

    try {
      await compileProject(root)
      try {
        execFileSync(
          process.execPath,
          [tscScript, "-p", path.join(root, "tsconfig.json")],
          {
            cwd: root,
            encoding: "utf8",
          }
        )
      } catch (err) {
        const execErr = err as { stdout?: string; stderr?: string }
        throw new Error(
          `tsc failed:\n${execErr.stdout ?? ""}\n${execErr.stderr ?? ""}`
        )
      }
    } finally {
      fs.rmSync(root, { recursive: true, force: true })
    }
  })
})
