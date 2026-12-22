package compiler

import "path/filepath"

type CompileResult struct {
	Discovered *DiscoveredFiles
	Graph      *CompiledRouteGraph
	Manifest   BotifyManifest
	Artifacts  CompiledArtifacts
}

func CompileProject(projectRoot string) (*CompileResult, error) {
	discovered, err := DiscoverProject(projectRoot)
	if err != nil {
		return nil, err
	}
	graph, err := BuildAndValidateGraph(projectRoot, discovered)
	if err != nil {
		return nil, err
	}
	artifacts, err := EmitArtifacts(projectRoot, graph)
	if err != nil {
		return nil, err
	}

	return &CompileResult{
		Discovered: discovered,
		Graph:      graph,
		Manifest:   graph.Manifest,
		Artifacts:  artifacts,
	}, nil
}

func RefreshAssetArtifacts(projectRoot string) (*CompileResult, error) {
	discovered, err := DiscoverProject(projectRoot)
	if err != nil {
		return nil, err
	}
	graph, err := BuildAndValidateGraph(projectRoot, discovered)
	if err != nil {
		return nil, err
	}

	manifestPath, err := EmitManifest(projectRoot, graph.Manifest)
	if err != nil {
		return nil, err
	}
	typesPath := filepath.Join(projectRoot, ".botify", "types.d.ts")
	typesContent, err := RenderTypesDeclaration(projectRoot, graph)
	if err != nil {
		return nil, err
	}
	if err := WriteArtifactIfChanged(typesPath, typesContent); err != nil {
		return nil, err
	}

	return &CompileResult{
		Discovered: discovered,
		Graph:      graph,
		Manifest:   graph.Manifest,
		Artifacts: CompiledArtifacts{
			ManifestPath: manifestPath,
			TypesPath:    typesPath,
			RoutesPath:   filepath.Join(projectRoot, ".botify", "routes.gen.ts"),
		},
	}, nil
}

type DevCompileResult struct {
	Compiled  *CompileResult
	DevBundle DevBundleResult
}

type BuildProjectResult struct {
	*CompileResult
	Bundle ProductionBundleResult
}

func CompileForDev(projectRoot string) (*DevCompileResult, error) {
	compiled, err := CompileProject(projectRoot)
	if err != nil {
		return nil, err
	}
	devBundle, err := BundleDevRoutes(projectRoot)
	if err != nil {
		return nil, err
	}
	return &DevCompileResult{
		Compiled:  compiled,
		DevBundle: devBundle,
	}, nil
}

func BuildProject(projectRoot string) (*BuildProjectResult, error) {
	compiled, err := CompileProject(projectRoot)
	if err != nil {
		return nil, err
	}
	bundle, err := BundleProduction(projectRoot)
	if err != nil {
		return nil, err
	}
	return &BuildProjectResult{
		CompileResult: compiled,
		Bundle:        bundle,
	}, nil
}
