package cli

import (
	"fmt"
	"os"
	"path/filepath"

	"github.com/spf13/cobra"
)

const Version = "0.1.0"

func Execute() error {
	return NewRootCmd().Execute()
}

func resolveProjectRoot(cwd string) (string, error) {
	if cwd == "" {
		return os.Getwd()
	}
	return filepath.Abs(cwd)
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
			fmt.Printf("[dev] not implemented yet (root: %s)\n", root)
			return nil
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
			fmt.Printf("[build] not implemented yet (root: %s)\n", root)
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
			fmt.Printf("[start] not implemented yet (root: %s)\n", root)
			return nil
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
			fmt.Printf("[routes] not implemented yet (root: %s)\n", root)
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
			fmt.Printf("[sync] not implemented yet (root: %s, dryRun=%v, force=%v, clear=%v)\n",
				root, dryRun, force, clear)
			return nil
		},
	}

	cmd.Flags().BoolVar(&dryRun, "dry-run", false, "Preview menu changes without calling Telegram API")
	cmd.Flags().BoolVar(&force, "force", false, "Force setMyCommands even when local hash matches")
	cmd.Flags().BoolVar(&clear, "clear", false, "Clear Telegram bot command menu")

	return cmd
}
