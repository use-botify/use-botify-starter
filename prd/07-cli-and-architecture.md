# 07. CLI, Scaffolder & Monorepo Stack

[← Back to PRD Index](./README.md)

---

## 1. CLI Specification (`FR-8.1`)

The `botify` CLI binary is built with `citty`:

| Command         | Description                                                                                               |
| :-------------- | :-------------------------------------------------------------------------------------------------------- |
| `botify dev`    | Starts persistent-shell dev server with `chokidar` watching and atomic handler hot-swapping               |
| `botify build`  | Runs full 4-pass validation, generates `.botify/` artifacts, and bundles production server via `rolldown` |
| `botify start`  | Runs the compiled `.botify/dist/server.mjs` production bundle                                             |
| `botify routes` | Prints a Next.js-style table of all registered commands, sub-commands, callbacks, roles, and menu flags   |
| `botify sync`   | Diffs `.botify/manifest.json` against Telegram's `setMyCommands` (`--dry-run`, `--force`, `--clear`)      |

---

## 2. Interactive Scaffolder (`FR-8.2`)

- `create-botify` provides an interactive project scaffolder powered by `@clack/prompts`.
- Generates a ready-to-run starter template containing `src/feature/`, `public/welcome.png`, `env.ts`, `src/lib/logger.ts`, and `biome.json`.

---

## 3. Monorepo Package Architecture & Tech Stack

### 3.1 Internal Packages

1. **`packages/core` (`@botify/core`):** `define*` factories, `grammY` adapter, `BotifyReply` renderer, RBAC guard runner, SQLite `file_id` cache, VPS shutdown & health server.
2. **`packages/compiler` (`@botify/compiler`):** `tinyglobby` scanner, `oxc-parser` AST extractor, route/64-byte validator, `.botify/` manifest/types/routes emitter, `rolldown` bundler.
3. **`packages/botify` (`botify`):** Main user-facing package re-exporting core APIs/types + `citty` CLI binary.
4. **`packages/create-botify` (`create-botify`):** Interactive `@clack/prompts` project scaffolder.

### 3.2 External Dependencies

- **Telegram:** `grammy`, `@grammyjs/runner`, `@grammyjs/auto-retry`, `@grammyjs/hydrate`
- **Compiler & Bundling:** `rolldown`, `oxc-parser`, `tinyglobby`, `chokidar`, `tsdown` (for publishing Botify packages)
- **CLI & Validation:** `citty`, `@clack/prompts`, `zod` (v4), `pino`
- **Tooling & QA:** `biome`, `vitest`, `publint`
