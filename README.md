# Botify

**Botify** is a TypeScript-first, convention-over-configuration meta-framework for building Telegram bots on top of [`grammY`](https://grammy.dev).

> **Core Analogy:** Botify is to `grammY` what Next.js is to React.

## Quick Start

Scaffold a new bot project:

```bash
pnpm create botify
```

Or run non-interactively:

```bash
pnpm create botify my-bot --yes
```

> **Prerequisite:** Node.js `>=24.0.0` (uses native ESM, `node:sqlite`, and `process.loadEnvFile()`).

## Highlights

- **Hybrid File-System Routing (`src/feature/`)**: Drop `cmd.ts`, `cbk.ts`, and `shared.ts` inside `src/feature/` with support for nested `/parent sub <args>` sub-commands, `(group)` route groups, and `_private` ignored folders.
- **Scoped Inheritance & RBAC (`shared.ts` + `main.ts`)**: `shared.ts` files cascade `access` rules and typed `resolve({ ctx })` context down to descendant commands and callbacks.
- **Four-Pass Static Compiler (`@botify/compiler`)**: Uses `tinyglobby`, `oxc-parser` (zero-execution AST analysis), graph/budget validators, and `rolldown` to emit `.botify/manifest.json`, `.botify/types.d.ts`, `.botify/routes.gen.ts`, and `.botify/dist/server.mjs`.
- **Zero-Downtime Dev Server (`botify dev`)**: Keeps a single outer `grammY` polling shell connected while atomically hot-swapping compiled route chunks to eliminate `409 Conflict` polling errors.
- **VPS-First Production Runtime (`botify start`)**: Concurrent `@grammyjs/runner` polling (or `node:http` webhook server with `secretToken`), `@grammyjs/auto-retry`, graceful `SIGINT`/`SIGTERM` shutdown, `/health` probe, and `node:sqlite` `public/` `file_id` caching.
- **Explicit Menu Sync (`botify sync`)**: Diffs `.botify/manifest.json` against `.botify/sync-state.json` and pushes `setMyCommands` (including `--dry-run`, `--force`, `--clear`, and scoped menus).

## Monorepo Packages

| Package            | Role                                                                                                             | Source                                               |
| :----------------- | :--------------------------------------------------------------------------------------------------------------- | :--------------------------------------------------- |
| `botify`           | User-facing API re-exports and `citty` CLI (`dev`, `build`, `start`, `routes`, `sync`)                           | [`packages/botify`](./packages/botify)               |
| `@botify/core`     | `define*` factories, `grammY` router runtime, reply renderer, callback codec, SQLite `file_id` cache, VPS server | [`packages/core`](./packages/core)                   |
| `@botify/compiler` | `tinyglobby` discovery, `oxc-parser` AST extraction, validation, `.botify/` codegen, `rolldown` bundler          | [`packages/compiler`](./packages/compiler)           |
| `create-botify`    | Interactive `@clack/prompts` project scaffolder and starter template                                             | [`packages/create-botify`](./packages/create-botify) |

## Monorepo Development

```bash
pnpm install
pnpm check       # Biome lint & formatting check
pnpm typecheck   # TypeScript typecheck across all packages
pnpm build       # Build all packages with tsdown
pnpm test        # Run Vitest suites across all packages
```

## License

[MIT](./LICENSE) © 2026 Sahil Kumar
