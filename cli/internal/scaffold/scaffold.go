package scaffold

import (
	"embed"
	"fmt"
	"io/fs"
	"os"
	"path"
	"path/filepath"
	"slices"
	"strings"
)

//go:embed all:template
var templateFS embed.FS

var renameMap = map[string]string{
	"_gitignore":   ".gitignore",
	"_env.example": ".env.example",
	"_biome.json":  "biome.json",
}

type Options struct {
	TargetDir   string
	ProjectName string
	Transport   string // "polling" | "webhook"
	Overwrite   bool
}

type Result struct {
	TargetDir    string
	ProjectName  string
	FilesCreated []string
}

func ScaffoldProject(opts Options) (*Result, error) {
	targetDir, err := filepath.Abs(opts.TargetDir)
	if err != nil {
		return nil, err
	}

	projectName := strings.TrimSpace(opts.ProjectName)
	if projectName == "" {
		projectName = filepath.Base(targetDir)
		if projectName == "" || projectName == "." || projectName == string(filepath.Separator) {
			projectName = "my-bot"
		}
	}

	transport := opts.Transport
	if transport == "" {
		transport = "polling"
	}
	if transport != "polling" && transport != "webhook" {
		return nil, fmt.Errorf("invalid transport %q (must be \"polling\" or \"webhook\")", transport)
	}

	if entries, err := os.ReadDir(targetDir); err == nil && len(entries) > 0 && !opts.Overwrite {
		return nil, fmt.Errorf("target directory %q already exists and is not empty", targetDir)
	}

	if err := os.MkdirAll(targetDir, 0o755); err != nil {
		return nil, err
	}

	var filesCreated []string

	err = fs.WalkDir(templateFS, "template", func(embedPath string, d fs.DirEntry, walkErr error) error {
		if walkErr != nil {
			return walkErr
		}
		if embedPath == "template" {
			return nil
		}

		relPosix := strings.TrimPrefix(embedPath, "template/")
		segments := strings.Split(relPosix, "/")
		base := segments[len(segments)-1]
		if renamed, ok := renameMap[base]; ok {
			segments[len(segments)-1] = renamed
		}
		outRelPosix := path.Join(segments...)
		destPath := filepath.Join(targetDir, filepath.FromSlash(outRelPosix))

		if d.IsDir() {
			return os.MkdirAll(destPath, 0o755)
		}

		if err := os.MkdirAll(filepath.Dir(destPath), 0o755); err != nil {
			return err
		}

		raw, err := templateFS.ReadFile(embedPath)
		if err != nil {
			return err
		}

		switch outRelPosix {
		case "package.json":
			raw = []byte(strings.ReplaceAll(string(raw), "__PROJECT_NAME__", projectName))
		case "src/main.ts":
			if transport == "webhook" {
				raw = []byte(strings.Replace(
					string(raw),
					`mode: "polling",`,
					"mode: \"webhook\",\n    port: 3000,\n    path: \"/webhook\",",
					1,
				))
			}
		}

		if err := os.WriteFile(destPath, raw, 0o644); err != nil {
			return err
		}
		filesCreated = append(filesCreated, outRelPosix)
		return nil
	})
	if err != nil {
		return nil, err
	}

	slices.Sort(filesCreated)
	return &Result{
		TargetDir:    targetDir,
		ProjectName:  projectName,
		FilesCreated: filesCreated,
	}, nil
}
