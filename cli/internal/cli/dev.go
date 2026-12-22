package cli

import (
	"context"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"math"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/fsnotify/fsnotify"
	"github.com/use-botify/use-botify-starter/cli/internal/compiler"
)

type DevReloadEvent struct {
	Kind string // "asset" | "main" | "route"
	Err  error
}

type DevServerOptions struct {
	ProjectRoot   string
	Token         string
	DebounceDelay time.Duration
	Stdout        io.Writer
	Stderr        io.Writer
	CreateShell   DevShellFactory
	OnReady       func()
	OnReload      func(DevReloadEvent)
}

func classifyDevChange(projectRoot, changedPath string) string {
	rel, err := filepath.Rel(projectRoot, changedPath)
	if err != nil {
		return "ignore"
	}
	posix := filepath.ToSlash(rel)

	if strings.HasPrefix(posix, "..") ||
		posix == ".botify" || strings.HasPrefix(posix, ".botify/") ||
		posix == "node_modules" || strings.HasPrefix(posix, "node_modules/") ||
		posix == ".git" || strings.HasPrefix(posix, ".git/") {
		return "ignore"
	}
	if posix == "public" || strings.HasPrefix(posix, "public/") {
		return "asset"
	}
	if posix == "src/main.ts" || posix == "env.ts" || posix == ".env" {
		return "main"
	}
	if posix == "src/cmd.ts" ||
		posix == "src/cbk.ts" ||
		strings.HasPrefix(posix, "src/feature/") ||
		(strings.HasPrefix(posix, "src/") &&
			(strings.HasSuffix(posix, ".ts") ||
				strings.HasSuffix(posix, ".mts") ||
				strings.HasSuffix(posix, ".js") ||
				strings.HasSuffix(posix, ".mjs"))) {
		return "route"
	}
	return "ignore"
}

func shouldWatchDir(projectRoot, absDir string) bool {
	rel, err := filepath.Rel(projectRoot, absDir)
	if err != nil {
		return false
	}
	posix := filepath.ToSlash(rel)
	if posix == "." {
		return true
	}
	for _, skip := range []string{".botify", "node_modules", ".git"} {
		if posix == skip || strings.HasPrefix(posix, skip+"/") {
			return false
		}
	}
	return posix == "src" || strings.HasPrefix(posix, "src/") ||
		posix == "public" || strings.HasPrefix(posix, "public/")
}

func addWatchRecursive(watcher *fsnotify.Watcher, projectRoot, dir string) error {
	return filepath.WalkDir(dir, func(p string, d fs.DirEntry, err error) error {
		if err != nil || !d.IsDir() {
			return nil
		}
		if !shouldWatchDir(projectRoot, p) {
			return filepath.SkipDir
		}
		return watcher.Add(p)
	})
}

func RunDevServer(ctx context.Context, opts DevServerOptions) error {
	out := opts.Stdout
	if out == nil {
		out = os.Stdout
	}
	errOut := opts.Stderr
	if errOut == nil {
		errOut = os.Stderr
	}
	debounce := opts.DebounceDelay
	if debounce <= 0 {
		debounce = 50 * time.Millisecond
	}
	shellFactory := opts.CreateShell
	if shellFactory == nil {
		shellFactory = NewNodeDevShell
	}

	LoadDotEnv(opts.ProjectRoot)
	token := opts.Token
	if token == "" {
		token = os.Getenv("BOT_TOKEN")
	}
	if token == "" {
		return errors.New("BOT_TOKEN environment variable is required to start `botify dev`")
	}

	// 1. Initial compile before booting the worker
	initial, err := compiler.CompileForDev(opts.ProjectRoot)
	if err != nil {
		return err
	}
	lastMenuHash := ComputeMenuHash(ExtractScopedMenuCommands(initial.Compiled.Manifest, nil))

	shell := shellFactory(DevShellOptions{
		Token:       token,
		ProjectRoot: opts.ProjectRoot,
		Stdout:      out,
		Stderr:      errOut,
	})
	if err := shell.Start(ctx); err != nil {
		return err
	}
	if err := shell.SwapRoutes(ctx, initial.DevBundle.OutFile); err != nil {
		_ = shell.Stop()
		return err
	}
	fmt.Fprintf(out, "[dev] Ready — loaded routes in %dms\n", int(math.Round(initial.DevBundle.DurationMs)))

	// 2. Start recursive file watcher
	watcher, err := fsnotify.NewWatcher()
	if err != nil {
		_ = shell.Stop()
		return err
	}

	// Watch projectRoot (non-recursively) so atomic edits to .env / env.ts are caught.
	_ = watcher.Add(opts.ProjectRoot)
	for _, sub := range []string{"src", "public"} {
		target := filepath.Join(opts.ProjectRoot, sub)
		if info, statErr := os.Stat(target); statErr == nil && info.IsDir() {
			_ = addWatchRecursive(watcher, opts.ProjectRoot, target)
		}
	}

	defer func() {
		_ = watcher.Close()
		_ = shell.Stop()
	}()

	if opts.OnReady != nil {
		opts.OnReady()
	}

	checkMenuDrift := func(manifest compiler.BotifyManifest) {
		nextHash := ComputeMenuHash(ExtractScopedMenuCommands(manifest, nil))
		if nextHash != lastMenuHash {
			lastMenuHash = nextHash
			fmt.Fprintln(out, `[dev] Command menu changed — run "botify sync" when ready.`)
		}
	}

	flushChanges := func(pending map[string]struct{}) {
		if len(pending) == 0 {
			return
		}

		_, hasMain := pending["main"]
		_, hasRoute := pending["route"]
		_, hasAsset := pending["asset"]

		primaryKind := "asset"
		if hasMain {
			primaryKind = "main"
		} else if hasRoute {
			primaryKind = "route"
		}

		var reloadErr error
		switch {
		case hasMain:
			// Compile BEFORE stopping so syntax errors never kill the running bot.
			res, err := compiler.CompileForDev(opts.ProjectRoot)
			if err != nil {
				reloadErr = err
				break
			}
			ReloadDotEnv(opts.ProjectRoot)
			nextToken := opts.Token
			if nextToken == "" {
				nextToken = os.Getenv("BOT_TOKEN")
			}
			if nextToken == "" {
				reloadErr = errors.New("BOT_TOKEN missing after env reload")
				break
			}

			fmt.Fprintln(out, "[dev] Core configuration changed — gracefully restarting bot shell...")
			_ = shell.Stop()
			nextShell := shellFactory(DevShellOptions{
				Token:       nextToken,
				ProjectRoot: opts.ProjectRoot,
				Stdout:      out,
				Stderr:      errOut,
			})
			if err := nextShell.Start(ctx); err != nil {
				reloadErr = err
				break
			}
			if err := nextShell.SwapRoutes(ctx, res.DevBundle.OutFile); err != nil {
				_ = nextShell.Stop()
				reloadErr = err
				break
			}
			shell = nextShell
			fmt.Fprintf(out, "[dev] Restarted bot shell (%dms)\n", int(math.Round(res.DevBundle.DurationMs)))
			checkMenuDrift(res.Compiled.Manifest)

		case hasRoute:
			res, err := compiler.CompileForDev(opts.ProjectRoot)
			if err != nil {
				reloadErr = err
				break
			}
			if err := shell.SwapRoutes(ctx, res.DevBundle.OutFile); err != nil {
				reloadErr = err
				break
			}
			fmt.Fprintf(out, "[dev] Hot-swapped routes (%dms)\n", int(math.Round(res.DevBundle.DurationMs)))
			checkMenuDrift(res.Compiled.Manifest)

		case hasAsset:
			if _, err := compiler.RefreshAssetArtifacts(opts.ProjectRoot); err != nil {
				reloadErr = err
				break
			}
			fmt.Fprintln(out, "[dev] Updated public/ asset types and manifest")
		}

		if reloadErr != nil {
			var compileErr *compiler.BotifyCompileError
			if errors.As(reloadErr, &compileErr) {
				fmt.Fprintln(errOut, compileErr.Error())
			} else {
				fmt.Fprintf(errOut, "[dev] Reload failed; keeping previous active handler: %v\n", reloadErr)
			}
		}

		if opts.OnReload != nil {
			opts.OnReload(DevReloadEvent{Kind: primaryKind, Err: reloadErr})
		}
	}

	pending := make(map[string]struct{})
	var debounceTimer *time.Timer
	var debounceCh <-chan time.Time

	for {
		select {
		case <-ctx.Done():
			if debounceTimer != nil {
				debounceTimer.Stop()
			}
			return nil

		case ev, ok := <-watcher.Events:
			if !ok {
				return nil
			}
			if ev.Has(fsnotify.Create) {
				if info, err := os.Stat(ev.Name); err == nil && info.IsDir() && shouldWatchDir(opts.ProjectRoot, ev.Name) {
					_ = addWatchRecursive(watcher, opts.ProjectRoot, ev.Name)
				}
			}
			kind := classifyDevChange(opts.ProjectRoot, ev.Name)
			if kind == "ignore" {
				continue
			}
			pending[kind] = struct{}{}
			if debounceTimer == nil {
				debounceTimer = time.NewTimer(debounce)
			} else {
				if !debounceTimer.Stop() {
					select {
					case <-debounceTimer.C:
					default:
					}
				}
				debounceTimer.Reset(debounce)
			}
			debounceCh = debounceTimer.C

		case watchErr, ok := <-watcher.Errors:
			if !ok {
				return nil
			}
			fmt.Fprintf(errOut, "[dev] watcher error: %v\n", watchErr)

		case <-debounceCh:
			debounceCh = nil
			flushChanges(pending)
			clear(pending)
		}
	}
}
