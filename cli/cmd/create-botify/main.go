package main

import (
	"bufio"
	"fmt"
	"os"
	"path/filepath"
	"strings"

	"github.com/spf13/cobra"
	"github.com/use-botify/use-botify-starter/cli/internal/scaffold"
)

const version = "0.1.0"

func promptLine(reader *bufio.Reader, label, defaultVal string) (string, error) {
	fmt.Printf("%s [%s]: ", label, defaultVal)
	line, err := reader.ReadString('\n')
	if err != nil && len(line) == 0 {
		return defaultVal, nil
	}
	trimmed := strings.TrimSpace(line)
	if trimmed == "" {
		return defaultVal, nil
	}
	return trimmed, nil
}

func main() {
	var yes bool
	var useWebhook bool
	var usePolling bool
	var overwrite bool

	rootCmd := &cobra.Command{
		Use:           "create-botify [dir]",
		Version:       version,
		Short:         "Scaffold a new Botify Telegram bot project",
		Args:          cobra.MaximumNArgs(1),
		SilenceUsage:  true,
		SilenceErrors: true,
		RunE: func(cmd *cobra.Command, args []string) error {
			var targetDir string
			if len(args) > 0 {
				targetDir = args[0]
			}

			transport := ""
			if useWebhook {
				transport = "webhook"
			} else if usePolling {
				transport = "polling"
			}

			if !yes {
				fmt.Println("create-botify — Scaffold a Botify Telegram bot")
				reader := bufio.NewReader(os.Stdin)

				if targetDir == "" {
					val, err := promptLine(reader, "Where should we create your Botify project?", "my-bot")
					if err != nil {
						return err
					}
					targetDir = val
				}

				if transport == "" {
					val, err := promptLine(reader, "Default production transport (polling / webhook)", "polling")
					if err != nil {
						return err
					}
					transport = strings.ToLower(val)
				}
			}

			if targetDir == "" {
				targetDir = "my-bot"
			}
			if transport == "" {
				transport = "polling"
			}

			resolvedDir, err := filepath.Abs(targetDir)
			if err != nil {
				return err
			}

			res, err := scaffold.ScaffoldProject(scaffold.Options{
				TargetDir:   resolvedDir,
				ProjectName: filepath.Base(resolvedDir),
				Transport:   transport,
				Overwrite:   overwrite,
			})
			if err != nil {
				return err
			}

			fmt.Printf("Created %d files in %s\n\n", len(res.FilesCreated), targetDir)
			fmt.Println("Next steps:")
			fmt.Printf("  cd %s\n", targetDir)
			fmt.Println("  pnpm install")
			fmt.Println("  cp .env.example .env")
			fmt.Println("  pnpm dev")
			return nil
		},
	}

	rootCmd.Flags().BoolVarP(&yes, "yes", "y", false, "Skip interactive prompts and use defaults")
	rootCmd.Flags().BoolVar(&useWebhook, "webhook", false, "Configure native HTTP webhook transport")
	rootCmd.Flags().BoolVar(&usePolling, "polling", false, "Configure concurrent long-polling transport")
	rootCmd.Flags().BoolVar(&overwrite, "overwrite", false, "Overwrite existing files in non-empty directory")

	if err := rootCmd.Execute(); err != nil {
		fmt.Fprintf(os.Stderr, "Error: %v\n", err)
		os.Exit(1)
	}
}
