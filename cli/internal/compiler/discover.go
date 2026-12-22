package compiler

import (
	"crypto/sha256"
	"encoding/hex"
	"io/fs"
	"os"
	"path/filepath"
	"slices"
	"strings"
)

func ToPosixPath(filePath string) string {
	return filepath.ToSlash(filePath)
}

func HasPrivateSegment(relPath string) bool {
	for _, seg := range strings.Split(ToPosixPath(relPath), "/") {
		if strings.HasPrefix(seg, "_") {
			return true
		}
	}
	return false
}

func fileExists(target string) bool {
	info, err := os.Stat(target)
	return err == nil && !info.IsDir()
}

func dirExists(target string) bool {
	info, err := os.Stat(target)
	return err == nil && info.IsDir()
}

func DiscoverAssets(projectRoot string) (map[string]ManifestAssetEntry, error) {
	publicDir := filepath.Join(projectRoot, "public")
	assets := make(map[string]ManifestAssetEntry)

	if !dirExists(publicDir) {
		return assets, nil
	}

	err := filepath.WalkDir(publicDir, func(absPath string, d fs.DirEntry, walkErr error) error {
		if walkErr != nil {
			return walkErr
		}
		if absPath == publicDir {
			return nil
		}

		name := d.Name()
		if strings.HasPrefix(name, ".") || strings.HasPrefix(name, "_") {
			if d.IsDir() {
				return filepath.SkipDir
			}
			return nil
		}

		if d.IsDir() {
			return nil
		}

		rel, err := filepath.Rel(publicDir, absPath)
		if err != nil {
			return err
		}
		posixRel := ToPosixPath(rel)

		buf, err := os.ReadFile(absPath)
		if err != nil {
			return err
		}

		sum := sha256.Sum256(buf)
		assetPath := "/" + posixRel
		assets[assetPath] = ManifestAssetEntry{
			AssetPath: assetPath,
			FilePath:  "public/" + posixRel,
			SHA256:    hex.EncodeToString(sum[:]),
			Size:      int64(len(buf)),
		}
		return nil
	})
	if err != nil {
		return nil, err
	}

	return assets, nil
}

func DiscoverProject(projectRoot string) (*DiscoveredFiles, error) {
	assets, err := DiscoverAssets(projectRoot)
	if err != nil {
		return nil, err
	}

	result := &DiscoveredFiles{
		FeatureCommandFiles:  []string{},
		FeatureCallbackFiles: []string{},
		FeatureSharedFiles:   []string{},
		Assets:               assets,
	}

	srcDir := filepath.Join(projectRoot, "src")
	if !dirExists(srcDir) {
		return result, nil
	}

	if fileExists(filepath.Join(srcDir, "main.ts")) {
		result.MainFile = "src/main.ts"
	}
	if fileExists(filepath.Join(srcDir, "cmd.ts")) {
		result.RootCommandFile = "src/cmd.ts"
	}
	if fileExists(filepath.Join(srcDir, "cbk.ts")) {
		result.RootCallbackFile = "src/cbk.ts"
	}

	featureDir := filepath.Join(srcDir, "feature")
	if !dirExists(featureDir) {
		return result, nil
	}

	err = filepath.WalkDir(featureDir, func(absPath string, d fs.DirEntry, walkErr error) error {
		if walkErr != nil {
			return walkErr
		}
		if absPath == featureDir {
			return nil
		}

		name := d.Name()
		if strings.HasPrefix(name, "_") || strings.HasPrefix(name, ".") {
			if d.IsDir() {
				return filepath.SkipDir
			}
			return nil
		}

		if d.IsDir() {
			return nil
		}

		rel, err := filepath.Rel(featureDir, absPath)
		if err != nil {
			return err
		}
		posixRel := ToPosixPath(rel)
		fullRel := "src/feature/" + posixRel

		switch name {
		case "cmd.ts":
			result.FeatureCommandFiles = append(result.FeatureCommandFiles, fullRel)
		case "cbk.ts":
			result.FeatureCallbackFiles = append(result.FeatureCallbackFiles, fullRel)
		case "shared.ts":
			result.FeatureSharedFiles = append(result.FeatureSharedFiles, fullRel)
		}
		return nil
	})
	if err != nil {
		return nil, err
	}

	slices.Sort(result.FeatureCommandFiles)
	slices.Sort(result.FeatureCallbackFiles)
	slices.Sort(result.FeatureSharedFiles)

	return result, nil
}
