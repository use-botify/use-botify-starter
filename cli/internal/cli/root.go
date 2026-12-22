package cli

import (
	"fmt"
	"math"
	"os"
	"os/exec"
	"os/signal"
	"path/filepath"
	"syscall"

	"github.com/spf13/cobra"
	"github.com/use-botify/use-botify-starter/cli/internal/compiler"
)

const Version = "0.1.0"

func Execute() error {
	return NewRootCmd().Execute()
}

func resolveProjectRoot(cwd string) (string, error) {
	var root string
	var err error
	if cwd == "" {
		root, err = os.Getwd()
	} else {
		root, err = filepath.Abs(cwd)
	}
	if err != nil {
		return "", err
	}
	info, err := os.Stat(root)
	if err != nil || !info.IsDir() {
		return "", fmt.Errorf("project directory does not exist: %s", root)
	}
	return root, nil
}

func NewRootCmd() *cobra.Command {
	var cwd string

	rootCmd := &cobra.Command{
		Use:           "botify",
		Version:       Version,
		Short:         "Botify CLI — Next.js-inspired framework for grammY Telegram bots",
		SilenceUsage:  true,
		SilenceErrors: true,
	}

	// PersistentFlags are inherited automatically by every subcommand.
	rootCmd.PersistentFlags().StringVar(&cwd, "cwd", "", "Project root directory")

	rootCmd.AddCommand(
		newDevCmd(&cwd),
		newBuildCmd(&cwd),
		newStartCmd(&cwd),
		newRoutesCmd(&cwd),
		newSyncCmd(&cwd),
	)

	return rootCmd
}

func newDevCmd(cwd *string) *cobra.Command {
	return &cobra.Command{
		Use:   "dev",
		Short: "Start persistent-shell dev server with atomic handler hot-swapping",
		RunE: func(cmd *cobra.Command, args []string) error {
			root, err := resolveProjectRoot(*cwd)
			if err != nil {
				return err
			}

			ctx, stop := signal.NotifyContext(cmd.Context(), syscall.SIGINT, syscall.SIGTERM)
			defer stop()

			return RunDevServer(ctx, DevServerOptions{
				ProjectRoot: root,
			})
		},
	}
}

func newBuildCmd(cwd *string) *cobra.Command {
	return &cobra.Command{
		Use:   "build",
		Short: "Run 4-pass validation, generate .botify/ artifacts, and bundle production server",
		RunE: func(cmd *cobra.Command, args []string) error {
			root, err := resolveProjectRoot(*cwd)
			if err != nil {
				return err
			}

			result, err := compiler.BuildProject(root)
			if err != nil {
				return err
			}

			relOut, err := filepath.Rel(root, result.Bundle.OutFile)
			if err != nil {
				relOut = result.Bundle.OutFile
			}

			fmt.Printf(
				"Built %d command(s), %d callback(s), %d asset(s) -> %s (%dms)\n",
				len(result.Manifest.Commands),
				len(result.Manifest.Callbacks),
				len(result.Manifest.Assets),
				filepath.ToSlash(relOut),
				int(math.Round(result.Bundle.DurationMs)),
			)
			return nil
		},
	}
}

func newStartCmd(cwd *string) *cobra.Command {
	return &cobra.Command{
		Use:   "start",
		Short: "Run the compiled .botify/dist/server.mjs production bundle",
		RunE: func(cmd *cobra.Command, args []string) error {
			root, err := resolveProjectRoot(*cwd)
			if err != nil {
				return err
			}

			serverEntry := filepath.Join(root, ".botify", "dist", "server.mjs")
			if _, err := os.Stat(serverEntry); err != nil {
				return fmt.Errorf("production bundle not found at %s. Run \"botify build\" first", serverEntry)
			}

			proc := exec.Command("node", serverEntry)
			proc.Dir = root
			proc.Stdin = os.Stdin
			proc.Stdout = os.Stdout
			proc.Stderr = os.Stderr

			if err := proc.Start(); err != nil {
				return fmt.Errorf("failed to start node runtime: %w", err)
			}

			sigCh := make(chan os.Signal, 1)
			signal.Notify(sigCh, syscall.SIGINT, syscall.SIGTERM)
			defer signal.Stop(sigCh)

			done := make(chan struct{})
			defer close(done)

			go func() {
				for {
					select {
					case sig := <-sigCh:
						if proc.Process != nil {
							_ = proc.Process.Signal(sig)
						}
					case <-done:
						return
					}
				}
			}()

			return proc.Wait()
		},
	}
}
func newRoutesCmd(cwd *string) *cobra.Command {
	return &cobra.Command{
		Use:   "routes",
		Short: "Print registered commands, sub-commands, callbacks, roles, and menu flags",
		RunE: func(cmd *cobra.Command, args []string) error {
			root, err := resolveProjectRoot(*cwd)
			if err != nil {
				return err
			}
			discovered, err := compiler.DiscoverProject(root)
			if err != nil {
				return err
			}
			graph, err := compiler.BuildAndValidateGraph(root, discovered)
			if err != nil {
				return err
			}
			fmt.Print(FormatRoutesTable(graph.Manifest))
			return nil
		},
	}
}
func newSyncCmd(cwd *string) *cobra.Command {
	var dryRun bool
	var force bool
	var clear bool

	cmd := &cobra.Command{
		Use:   "sync",
		Short: "Diff .botify/manifest.json against Telegram setMyCommands and sync",
		RunE: func(cmd *cobra.Command, args []string) error {
			root, err := resolveProjectRoot(*cwd)
			if err != nil {
				return err
			}
			LoadDotEnv(root)

			res, err := SyncCommandMenu(cmd.Context(), SyncMenuOptions{
				ProjectRoot: root,
				DryRun:      dryRun,
				Force:       force,
				Clear:       clear,
			})
			if err != nil {
				return err
			}

			shortHash := res.Hash
			if len(shortHash) > 12 {
				shortHash = shortHash[:12]
			}

			switch res.Action {
			case "skipped":
				fmt.Printf("Menu already up to date (hash %s). Use --force to push anyway.\n", shortHash)
			case "dry-run":
				fmt.Printf("[dry-run] Would sync %d command(s) (hash %s):\n", len(res.Commands), shortHash)
				for _, c := range res.Commands {
					fmt.Printf("  /%s - %s\n", c.Command, c.Description)
				}
			case "cleared":
				fmt.Println("Cleared Telegram command menu.")
			default:
				fmt.Printf("Synced %d command(s) to Telegram (hash %s).\n", len(res.Commands), shortHash)
			}
			return nil
		},
	}

	cmd.Flags().BoolVar(&dryRun, "dry-run", false, "Preview menu changes without calling Telegram API")
	cmd.Flags().BoolVar(&force, "force", false, "Force setMyCommands even when local hash matches")
	cmd.Flags().BoolVar(&clear, "clear", false, "Clear Telegram bot command menu")

	return cmd
}
