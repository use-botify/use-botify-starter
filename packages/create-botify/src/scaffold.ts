import fs from "node:fs"
import path from "node:path"

export interface ScaffoldOptions {
  targetDir: string
  projectName?: string
  transport?: "polling" | "webhook"
  overwrite?: boolean
}

export interface ScaffoldResult {
  targetDir: string
  projectName: string
  filesCreated: string[]
}

const TEMPLATE_DIR = path.resolve(import.meta.dirname, "..", "template")

const RENAME_MAP = new Map<string, string>([
  ["_gitignore", ".gitignore"],
  ["_env.example", ".env.example"],
  ["_biome.json", "biome.json"],
])

function copyDirRecursive(
  srcDir: string,
  destDir: string,
  projectName: string,
  transport: "polling" | "webhook",
  filesCreated: string[],
  rootDestDir: string
): void {
  fs.mkdirSync(destDir, { recursive: true })
  const entries = fs.readdirSync(srcDir, { withFileTypes: true })

  for (const entry of entries) {
    const srcPath = path.join(srcDir, entry.name)
    const outName = RENAME_MAP.get(entry.name) ?? entry.name
    const destPath = path.join(destDir, outName)

    if (entry.isDirectory()) {
      copyDirRecursive(
        srcPath,
        destPath,
        projectName,
        transport,
        filesCreated,
        rootDestDir
      )
      continue
    }

    const relOut = path.relative(rootDestDir, destPath).replaceAll("\\", "/")

    if (outName === "package.json") {
      const raw = fs.readFileSync(srcPath, "utf8")
      const content = raw.replaceAll("__PROJECT_NAME__", projectName)
      fs.writeFileSync(destPath, content, "utf8")
    } else if (relOut === "src/main.ts" && transport === "webhook") {
      const raw = fs.readFileSync(srcPath, "utf8")
      const content = raw.replace(
        'mode: "polling",',
        'mode: "webhook",\n    port: 3000,\n    path: "/webhook",'
      )
      fs.writeFileSync(destPath, content, "utf8")
    } else {
      fs.copyFileSync(srcPath, destPath)
    }

    filesCreated.push(relOut)
  }
}

export function scaffoldProject(options: ScaffoldOptions): ScaffoldResult {
  const targetDir = path.resolve(options.targetDir)
  const projectName =
    options.projectName?.trim() || path.basename(targetDir) || "my-bot"
  const transport = options.transport ?? "polling"

  if (!fs.existsSync(TEMPLATE_DIR)) {
    throw new Error(`Starter template directory not found at ${TEMPLATE_DIR}`)
  }

  if (fs.existsSync(targetDir)) {
    const existing = fs.readdirSync(targetDir)
    if (existing.length > 0 && !options.overwrite) {
      throw new Error(
        `Target directory "${targetDir}" already exists and is not empty.`
      )
    }
  }

  const filesCreated: string[] = []
  copyDirRecursive(
    TEMPLATE_DIR,
    targetDir,
    projectName,
    transport,
    filesCreated,
    targetDir
  )

  return {
    targetDir,
    projectName,
    filesCreated: filesCreated.sort(),
  }
}
