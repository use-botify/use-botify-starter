import path from "node:path"

import type { BotifyManifest } from "@botify/core"

import {
  bundleDevRoutes,
  bundleProduction,
  type DevBundleResult,
  type ProductionBundleResult,
} from "./bundle"
import {
  type DiscoveredFiles,
  discoverAssets,
  discoverProject,
} from "./discover"
import {
  emitArtifacts,
  emitManifest,
  renderTypesDeclaration,
  writeArtifactIfChanged,
} from "./emit"
import { buildAndValidateGraph, type CompiledRouteGraph } from "./graph"

export interface CompileResult {
  discovered: DiscoveredFiles
  graph: CompiledRouteGraph
  manifest: BotifyManifest
  artifacts: {
    manifestPath: string
    typesPath: string
    routesPath: string
  }
}

export interface BuildProjectResult extends CompileResult {
  bundle: ProductionBundleResult
}

export async function compileProject(
  projectRoot: string
): Promise<CompileResult> {
  const discovered = await discoverProject(projectRoot)
  const graph = buildAndValidateGraph(projectRoot, discovered)
  const artifacts = emitArtifacts(projectRoot, graph)

  return {
    discovered,
    graph,
    manifest: graph.manifest,
    artifacts,
  }
}

export async function compileForDev(projectRoot: string): Promise<{
  compiled: CompileResult
  devBundle: DevBundleResult
}> {
  const compiled = await compileProject(projectRoot)
  const devBundle = await bundleDevRoutes(projectRoot)
  return { compiled, devBundle }
}

export async function buildProject(
  projectRoot: string
): Promise<BuildProjectResult> {
  const compiled = await compileProject(projectRoot)
  const bundle = await bundleProduction(projectRoot)
  return {
    ...compiled,
    bundle,
  }
}

export async function refreshAssetArtifacts(
  projectRoot: string
): Promise<CompileResult> {
  const discovered = await discoverProject(projectRoot)
  discovered.assets = await discoverAssets(projectRoot)
  const graph = buildAndValidateGraph(projectRoot, discovered)

  const manifestPath = emitManifest(projectRoot, graph.manifest)
  const typesPath = path.join(projectRoot, ".botify", "types.d.ts")
  writeArtifactIfChanged(typesPath, renderTypesDeclaration(projectRoot, graph))

  return {
    discovered,
    graph,
    manifest: graph.manifest,
    artifacts: {
      manifestPath,
      typesPath,
      routesPath: path.join(projectRoot, ".botify", "routes.gen.ts"),
    },
  }
}
