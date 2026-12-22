package cli

import (
	"bufio"
	"os"
	"path/filepath"
	"strings"
)

func loadEnvFile(projectRoot string, overwrite bool) {
	f, err := os.Open(filepath.Join(projectRoot, ".env"))
	if err != nil {
		return
	}
	defer f.Close()

	scanner := bufio.NewScanner(f)
	for scanner.Scan() {
		line := strings.TrimSpace(scanner.Text())
		if line == "" || strings.HasPrefix(line, "#") {
			continue
		}
		line = strings.TrimPrefix(line, "export ")

		key, val, ok := strings.Cut(line, "=")
		if !ok {
			continue
		}
		key = strings.TrimSpace(key)
		val = strings.TrimSpace(val)
		if key == "" {
			continue
		}

		if len(val) >= 2 {
			if (val[0] == '"' && val[len(val)-1] == '"') ||
				(val[0] == '\'' && val[len(val)-1] == '\'') {
				val = val[1 : len(val)-1]
			}
		}

		if overwrite {
			_ = os.Setenv(key, val)
		} else if _, exists := os.LookupEnv(key); !exists {
			_ = os.Setenv(key, val)
		}
	}
	_ = scanner.Err()
}

// LoadDotEnv loads KEY=VALUE pairs from <projectRoot>/.env without
// overwriting environment variables that are already set.
func LoadDotEnv(projectRoot string) {
	loadEnvFile(projectRoot, false)
}

// ReloadDotEnv reloads <projectRoot>/.env, overwriting keys defined in the file.
func ReloadDotEnv(projectRoot string) {
	loadEnvFile(projectRoot, true)
}
