import fs from "node:fs"
import os from "node:os"
import path from "node:path"

import { compileProject } from "@botify/compiler"
import { describe, expect, it } from "vitest"

import { scaffoldProject } from "../src/index"

describe("create-botify scaffoldProject", () => {
  it("scaffolds a valid starter project that compiles with @botify/compiler", async () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "botify-scaffold-"))
    const targetDir = path.join(tmpRoot, "my-awesome-bot")

    try {
      const result = scaffoldProject({
        targetDir,
        projectName: "my-awesome-bot",
        transport: "webhook",
      })

      expect(result.filesCreated).toContain("package.json")
      expect(result.filesCreated).toContain("biome.json")
      expect(result.filesCreated).toContain(".gitignore")
      expect(result.filesCreated).toContain(".env.example")
      expect(result.filesCreated).toContain("env.ts")
      expect(result.filesCreated).toContain("public/welcome.png")
      expect(result.filesCreated).toContain("src/main.ts")
      expect(result.filesCreated).toContain("src/cmd.ts")
      expect(result.filesCreated).toContain("src/feature/status/cmd.ts")
      expect(result.filesCreated).toContain("src/feature/admin/ban/cmd.ts")

      const pkgJson = JSON.parse(
        fs.readFileSync(path.join(targetDir, "package.json"), "utf8")
      ) as { name: string }
      expect(pkgJson.name).toBe("my-awesome-bot")

      const mainTs = fs.readFileSync(
        path.join(targetDir, "src/main.ts"),
        "utf8"
      )
      expect(mainTs).toContain('mode: "webhook"')

      // Verify the scaffolded project passes @botify/compiler 4-pass validation
      const compiled = await compileProject(targetDir)
      expect(compiled.manifest.commands.map((c) => c.id)).toEqual([
        "admin ban",
        "start",
        "status",
      ])
      expect(compiled.manifest.callbacks.map((c) => c.key)).toEqual([
        "admin:ban:undo",
        "status:refresh",
      ])
      expect(Object.keys(compiled.manifest.assets)).toEqual(["/welcome.png"])
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true })
    }
  })

  it("refuses to overwrite a non-empty directory unless overwrite is true", () => {
    const tmpRoot = fs.mkdtempSync(
      path.join(os.tmpdir(), "botify-scaffold-err-")
    )
    fs.writeFileSync(path.join(tmpRoot, "existing.txt"), "hello", "utf8")

    try {
      expect(() => scaffoldProject({ targetDir: tmpRoot })).toThrowError(
        /already exists and is not empty/
      )
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true })
    }
  })
})
