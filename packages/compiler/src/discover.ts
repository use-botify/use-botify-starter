import crypto from "node:crypto"
import fs from "node:fs"
import path from "node:path"

import type { ManifestAssetEntry } from "@botify/core"
import { glob } from "tinyglobby"

export interface DiscoveredFiles {
  mainFile?: string
  rootCommandFile?: string
  rootCallbackFile?: string
  featureCommandFiles: string[]
  featureCallbackFiles: string[]
  featureSharedFiles: string[]
  assets: Record<string, ManifestAssetEntry>
}

export function toPosixPath(filePath: string): string {
  return filePath.replaceAll("\\", "/")
}

export function hasPrivateSegment(relPath: string): boolean {
  const segments = toPosixPath(relPath).split("/")
  return segments.some((seg) => seg.startsWith("_"))
}

export async function discoverAssets(
  projectRoot: string
): Promise<Record<string, ManifestAssetEntry>> {
  const publicDir = path.join(projectRoot, "public")
  const assets: Record<string, ManifestAssetEntry> = {}

  if (!fs.existsSync(publicDir)) {
    return assets
  }

  const matched = await glob(["**/*"], {
    cwd: publicDir,
    onlyFiles: true,
    dot: false,
  })

  for (const rel of matched.sort()) {
    const posixRel = toPosixPath(rel)
    if (hasPrivateSegment(posixRel)) {
      continue
    }

    const absPath = path.join(publicDir, rel)
    const buf = fs.readFileSync(absPath)
    const sha256 = crypto.createHash("sha256").update(buf).digest("hex")
    const assetPath = `/${posixRel}`

    assets[assetPath] = {
      assetPath,
      filePath: `public/${posixRel}`,
      sha256,
      size: buf.byteLength,
    }
  }

  return assets
}

export async function discoverProject(
  projectRoot: string
): Promise<DiscoveredFiles> {
  const srcDir = path.join(projectRoot, "src")
  const result: DiscoveredFiles = {
    featureCommandFiles: [],
    featureCallbackFiles: [],
    featureSharedFiles: [],
    assets: await discoverAssets(projectRoot),
  }

  if (!fs.existsSync(srcDir)) {
    return result
  }

  const mainPath = path.join(srcDir, "main.ts")
  if (fs.existsSync(mainPath)) {
    result.mainFile = "src/main.ts"
  }

  const rootCmdPath = path.join(srcDir, "cmd.ts")
  if (fs.existsSync(rootCmdPath)) {
    result.rootCommandFile = "src/cmd.ts"
  }

  const rootCbkPath = path.join(srcDir, "cbk.ts")
  if (fs.existsSync(rootCbkPath)) {
    result.rootCallbackFile = "src/cbk.ts"
  }

  const featureDir = path.join(srcDir, "feature")
  if (!fs.existsSync(featureDir)) {
    return result
  }

  const featureFiles = await glob(["**/cmd.ts", "**/cbk.ts", "**/shared.ts"], {
    cwd: featureDir,
    onlyFiles: true,
    ignore: ["**/_*/**", "_*/**"],
  })

  for (const rel of featureFiles.sort()) {
    const posixRel = toPosixPath(rel)
    if (hasPrivateSegment(posixRel)) {
      continue
    }

    const fullRel = `src/feature/${posixRel}`
    if (posixRel === "cmd.ts" || posixRel.endsWith("/cmd.ts")) {
      result.featureCommandFiles.push(fullRel)
    } else if (posixRel === "cbk.ts" || posixRel.endsWith("/cbk.ts")) {
      result.featureCallbackFiles.push(fullRel)
    } else if (posixRel === "shared.ts" || posixRel.endsWith("/shared.ts")) {
      result.featureSharedFiles.push(fullRel)
    }
  }

  return result
}
