# Product Requirements Document (PRD): Botify

**Document Type:** Product Requirements Document
**Version:** 1.0
**Status:** Architecture Locked
**Target Runtime:** Node.js (VPS / Long-Running Server)
**Core Engine:** `grammY`

---

## 1. Executive Summary & Problem Statement

### 1.1 Overview

**Botify** is a TypeScript-first, convention-over-configuration meta-framework for building Telegram bots. It brings the developer experience, file-system routing, scoped inheritance, and build-time code generation of **Next.js App Router** to the Telegram ecosystem.

> **Core Analogy:** Botify is to `grammY` what Next.js is to React.

### 1.2 Problem Statement

While existing Telegram libraries (`grammY`, `Telegraf`) provide strong low-level API wrappers, developers building non-trivial bots are repeatedly forced to reinvent foundational infrastructure:

- Ad-hoc folder organization and manual handler wiring
- Boilerplate role-based access control (RBAC) and middleware scoping
- Fragile callback payload serialization under Telegram's 64-byte `callback_data` limit
- Manual Telegram `file_id` caching for static media assets
- Slow or error-prone development restarts that trigger Telegram `409 Conflict` polling errors
- Production deployment boilerplate (graceful shutdown, rate-limit retries, health probes)

Botify standardizes all of these concerns with strict end-to-end TypeScript safety, zero runtime filesystem scanning, and a VPS-optimized production runtime.

---

## 2. Target Users & Personas

| Persona                        | Description                                                                                 | Primary Needs                                                                                                                                                          |
| :----------------------------- | :------------------------------------------------------------------------------------------ | :--------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Bot Application Developer**  | TypeScript developer building production Telegram bots with `grammY`.                       | Zero-boilerplate file-system routing, full autocomplete/type safety for assets and callbacks, instant feedback during local development without `409 Conflict` errors. |
| **Team / Maintainer**          | Engineering team scaling a multi-feature bot with admin/moderator tiers.                    | Clear feature isolation, inherited guards/context (`shared.ts`), strict schema validation, and collision-safe command/callback structure.                              |
| **Self-Hosted / VPS Operator** | Developer or DevOps engineer deploying bots on a VPS, Docker container, or systemd service. | Fast cold starts, concurrent update processing, `429` auto-retry, graceful `SIGINT`/`SIGTERM` shutdown, and a `/health` probe.                                         |

---

## 3. Goals, Non-Goals & Success Criteria

### 3.1 Goals

- **Convention-Driven Architecture:** Zero boilerplate handler wiring via `src/feature/` file-system routing.
- **Strict End-to-End Type Safety:** Auto-generated ambient types (`.botify/types.d.ts`) for `public/` assets, callback keys/payloads, access roles, and inherited `shared.ts` context.
- **Static Build & Fast Startup:** Compile-time AST analysis and bundling into `.botify/` so production boots instantly with no runtime directory scanning.
- **Zero-Downtime Dev Experience:** Persistent-shell hot-swapping in `botify dev` that eliminates Telegram `409 Conflict` polling errors.
- **VPS-First Production Resilience:** Concurrent update processing, graceful `SIGINT`/`SIGTERM` shutdown, health probes, and local disk `file_id` caching.

### 3.2 Non-Goals (v1)

- Serverless/Edge runtime adapters (Vercel, Cloudflare Workers) — deferred to post-v1.
- Replacing `grammY`'s Telegram Bot API client — Botify wraps and extends `grammY`.
- Visual/no-code bot builders.

### 3.3 Success Criteria

- **Zero `409 Conflict` Errors in Dev:** Editing features (`src/feature/**`, `src/cmd.ts`) swaps handlers atomically in ~20–60ms without restarting the polling connection.
- **Zero Runtime Route Scanning:** Production boots exclusively from pre-compiled `.botify/dist/server.mjs` and `.botify/manifest.json`.
- **100% Compile-Time Route & Budget Validation:** Duplicate commands, invalid Telegram command names, missing menu descriptions, undefined roles, and oversized callback IDs are caught at build time before deployment.
- **Self-Healing Asset Delivery:** Static files in `public/` reuse cached Telegram `file_id` values across replies and automatically refresh when invalidated or replaced.

---

## 4. Project Folder Structure

Every Botify application follows a standardized Next.js-inspired layout:

```text
my-bot/
├── .botify/                    # Auto-generated build & type artifacts (gitignored)
│   ├── manifest.json           # Static route tree, callback short IDs, asset hashes
│   ├── types.d.ts              # Generated ambient TS types (assets, roles, callbacks, shared)
│   ├── routes.gen.ts           # Static grammY Composer wiring
│   ├── sync-state.json         # Local hash of last synced Telegram command menu
│   ├── cache/assets.db         # Local SQLite store for Telegram file_id caching
│   ├── dev/                    # Ephemeral hot-swap ESM chunks during `botify dev`
│   └── dist/                   # Production Rolldown bundle (`botify build`)
├── public/                     # Static media assets (auto-typed & file_id cached)
│   └── welcome.png
├── src/
│   ├── feature/                # File-system routed features (analogous to Next.js `app/`)
│   │   ├── admin/
│   │   │   ├── shared.ts       # Scoped guard & context injector (analogous to `layout.tsx`)
│   │   │   ├── cmd.ts          # `/admin` command
│   │   │   ├── cbk.ts          # `admin` callback handlers
│   │   │   ├── _utils/         # Private folder (ignored by router)
│   │   │   └── ban/
│   │   │       ├── cmd.ts      # `/admin ban <args>` sub-command
│   │   │       └── cbk.ts      # `admin:ban` / `admin:ban:<action>` callbacks
│   │   ├── (moderation)/       # Route group (stripped from command/callback names)
│   │   │   ├── shared.ts       # Shared access/context for grouped commands
│   │   │   └── warn/
│   │   │       └── cmd.ts      # `/warn` top-level command inheriting `(moderation)/shared.ts`
│   │   └── status/
│   │       ├── cmd.ts          # `/status` command
│   │       └── cbk.ts          # `status` callback handlers
│   ├── lib/
│   │   └── logger.ts           # Structured Pino logger
│   ├── cmd.ts                  # Root `/start` command (analogous to `app/page.tsx`)
│   └── main.ts                 # App entry point, roles, global hooks, transport config
├── .env.example
├── .gitignore
├── biome.json                  # Unified linting & formatting
├── env.ts                      # Strict Zod environment validation
├── package.json
└── tsconfig.json
```

---

## 5. Functional Requirements

### FR-1: File-System Hybrid Routing

- **FR-1.1 Root Command:** `src/cmd.ts` shall map to the `/start` Telegram command and `start` callback prefix, inheriting only from `src/main.ts`.
- **FR-1.2 Top-Level Feature Routes:** `src/feature/<name>/cmd.ts` shall map to `/<name>` (overridable via `name` in `defineCommand`), and `cbk.ts` shall map to `<name>` / `<name>:<action>`.
- **FR-1.3 Nested Sub-Commands:** `src/feature/<parent>/<sub>/cmd.ts` shall dispatch on `/<parent> <sub> <args>`, stripping `"<sub>"` and passing remaining tokens as `args`. Bare `/<parent>` shall execute `<parent>/cmd.ts` or an auto-generated sub-command help menu if `<parent>/cmd.ts` is omitted.
- **FR-1.4 Route Groups:** Folders wrapped in parentheses (`(group)`) shall be stripped from command names and callback prefixes while still participating in `shared.ts` inheritance.
- **FR-1.5 Private Folders:** Folders prefixed with `_` (e.g., `_utils/`) shall be completely ignored by the router and compiler discovery.
- **FR-1.6 Collision Detection:** Duplicate command triggers or callback prefixes (e.g., `(admin)/ban/cmd.ts` and `ban/cmd.ts`) shall fail the build immediately with a clear diagnostic.

### FR-2: Scoped Inheritance & RBAC (`shared.ts` & `main.ts`)

- **FR-2.1 Middleware Cascading:** `shared.ts` files (`defineShared`) shall automatically cascade top-down to all sibling and nested `cmd.ts` and `cbk.ts` handlers.
- **FR-2.2 Typed Context Injection:** Return values from `shared.ts` `resolve({ ctx })` shall merge along the ancestor chain and be statically typed onto `shared` in descendant handlers via `.botify/types.d.ts`.
- **FR-2.3 Role-Based Access Control:** `main.ts` (`defineMain`) shall declare named `roles` resolvers. Both `defineShared` and `defineCommand` may specify an `access` role key; commands without an explicit `access` inherit the nearest ancestor `shared.ts` access rule.
- **FR-2.4 Access Denial Hook:** Failed `access` checks shall short-circuit handler execution and invoke `main.onAccessDenied`.

### FR-3: Command Menu Management (`setInMenu` & `botify sync`)

- **FR-3.1 Decoupled Sync:** Menu registration with Telegram's `setMyCommands` API shall be explicitly triggered via `botify sync` (never automatically inside `botify dev`) to avoid Telegram rate limits.
- **FR-3.2 Smart Menu Defaults:**
  - Top-level public commands default `setInMenu` to `true` when `description` is provided.
  - Top-level restricted commands default `setInMenu` to `false` unless explicitly set to `true` (included under scoped menu).
  - Setting `setInMenu: true` without a `description` (1–256 chars) shall fail the build.
  - Setting `setInMenu: true` on a nested sub-command shall fail the build (Telegram rejects spaces in menu commands).
- **FR-3.3 Local Sync State:** `.botify/sync-state.json` shall persist a hash of the last synced command menu to support diffing, `--dry-run`, `--force`, and `--clear`.

### FR-4: Declarative Reply Rendering & Callback Serialization

- **FR-4.1 Unified Return Types:** Command and callback handlers may return a `string`, a `BotifyReplyObject`, `BotifyReplyObject[]`, or `void` (for imperative `ctx` usage).
- **FR-4.2 Smart Editing (`edit: true`):** The runtime renderer shall automatically choose between `editMessageText` and `editMessageCaption` based on the target message type.
- **FR-4.3 Auto-Answer Callbacks:** After every `cbk.ts` execution, if `answerCallbackQuery()` has not already been called via `toast`, `alert`, or imperative `ctx`, the renderer shall call `answerCallbackQuery()` automatically.
- **FR-4.4 64-Byte Callback Codec:** Inline button `{ cbk, data }` payloads shall be serialized using compact deterministic short IDs (e.g., `"admin:ban:undo"` → `"c1"`) stored in `.botify/manifest.json` so serialized `callback_data` stays within Telegram's 64-byte limit.
- **FR-4.5 Callback Schema Validation:** When `schema` (Zod) is provided in `defineCallback`, incoming callback `data` shall be parsed and validated before invoking `actions[action]` or `run()`.

### FR-5: Static Compiler & Ambient Typegen (`.botify/`)

- **FR-5.1 Zero-Execution AST Analysis:** `@botify/compiler` shall extract route metadata (`name`, `description`, `access`, `setInMenu`, role keys, action keys) using `oxc-parser` without executing user code.
- **FR-5.2 Artifact Emission:** Compilation shall output `.botify/manifest.json`, `.botify/types.d.ts`, and `.botify/routes.gen.ts`.
- **FR-5.3 Build-Time Validators:** The compiler shall enforce Telegram command naming (`[a-z0-9_]{1,32}`), route uniqueness, menu description rules, defined role references, and callback byte budgets.

### FR-6: Zero-Downtime Development Server (`botify dev`)

- **FR-6.1 Persistent Outer Shell:** `botify dev` shall instantiate a single `grammY` `Bot` once and route updates through a swappable `activeHandler` proxy (`(ctx, next) => activeHandler(ctx, next)`).
- **FR-6.2 Granular File Watching:** Using `chokidar` (~50ms debounce):
  - `public/**` changes re-hash assets and regenerate `.botify/types.d.ts` without reloading handlers.
  - `src/feature/**` or `src/cmd.ts` changes re-compile `.botify/routes.gen.ts` via `rolldown` into `.botify/dev/routes.<ts>.mjs` (~20–60ms), dynamically `import()` the chunk, and atomically swap `activeHandler`.
  - `src/main.ts`, `env.ts`, or `.env` changes perform a graceful `bot.stop()` → reload → `bot.start()`.
- **FR-6.3 Error Isolation:** Syntax or validation errors during dev shall print a diagnostic and keep the last known-good `activeHandler` running.

### FR-7: VPS Production Runtime & Asset `file_id` Caching

- **FR-7.1 Production Bundle:** `botify build` shall produce a self-contained `.botify/dist/server.mjs` and `.botify/manifest.json` via `rolldown`.
- **FR-7.2 Transport Modes:**
  - _Concurrent Long Polling (Default):_ `@grammyjs/runner` with per-chat sequentialization (`chat.id`).
  - _Native Webhook Server (Optional):_ `grammY`'s `webhookCallback` over Node's `node:http` with `secretToken` verification (reverse-proxy ready for Nginx/Caddy/Traefik).
- **FR-7.3 Rate-Limit Resilience:** Pre-wired `@grammyjs/auto-retry` for transparent `429` flood-wait recovery.
- **FR-7.4 Graceful Shutdown:** Trap `SIGINT` and `SIGTERM`, stop the runner/HTTP server, await in-flight handlers, invoke `main.onShutdown()`, flush `pino` logs, and exit cleanly.
- **FR-7.5 Health Probe:** Optional loopback `127.0.0.1:PORT/health` HTTP endpoint for Docker `HEALTHCHECK`, systemd, or Uptime Kuma.
- **FR-7.6 SQLite `file_id` Cache:** Store Telegram `file_id` values in `.botify/cache/assets.db` via Node's built-in `node:sqlite` (with support for a pluggable custom cache adapter) keyed by `botId : assetPath : sha256`. On cache miss or stale `file_id` rejection from Telegram, transparently upload from `public/`, persist the new `file_id`, and complete the reply.

### FR-8: CLI & Project Scaffolder

- **FR-8.1 CLI Binary:** Provide `botify` commands (`dev`, `build`, `start`, `routes`, `sync`) built with `citty`.
- **FR-8.2 Interactive Scaffolder:** Provide `create-botify` powered by `@clack/prompts` generating a ready-to-run template with `src/feature/`, `public/welcome.png`, `env.ts`, `src/lib/logger.ts`, and `biome.json`.

---

## 6. Technical Architecture & API Contracts

### 6.1 Core Framework API (`"botify"`)

#### `defineCommand` (`cmd.ts`)

Defines a slash command handler, optional menu metadata, and access rules.

```ts
import { defineCommand } from "botify";

export default defineCommand({
  name: "ban", // Optional: defaults to folder name
  description: "Ban a user", // Required if setInMenu is true (1–256 chars)
  access: "admin", // Optional: inherited from ancestor shared.ts
  setInMenu: false, // Optional: true | false (smart default if omitted)
  run({ ctx, args, shared }) {
    return {
      text: `Banned ${args[0]}`,
      photo: "/welcome.png", // Type-checked against public/
      buttons: [
        [{ text: "Undo", cbk: "admin:ban:undo", data: { target: args[0] } }],
      ],
    };
  },
});
```

#### `defineCallback` (`cbk.ts`)

Defines inline keyboard callback handlers with optional Zod payload validation and either an `actions` map (for multi-button features like `admin:ban:undo`) or a single `run()` handler.

```ts
import { defineCallback } from "botify";
import { z } from "zod";

export default defineCallback({
  schema: z.object({ target: z.string() }),
  actions: {
    undo({ data, shared }) {
      return {
        text: `Unbanned ${data.target}`,
        edit: true,
        toast: "Reverted!",
      };
    },
  },
});
```

#### `defineShared` (`shared.ts`)

Folder-scoped middleware and context injector. Cascades automatically to all sibling and nested `cmd.ts` and `cbk.ts` files.

```ts
import { defineShared } from "botify";

export default defineShared({
  access: "admin",
  async resolve({ ctx }) {
    return {
      isSuperAdmin: ctx.from?.id === 123456,
    };
  },
});
```

#### `defineMain` (`src/main.ts`)

Application lifecycle entry point for role resolvers, global hooks, error handling, and VPS transport configuration.

```ts
import { defineMain } from "botify";
import { env } from "../env";

export default defineMain({
  roles: {
    admin: async ({ ctx }) => env.ADMIN_IDS.includes(ctx.from?.id ?? 0),
  },
  onAccessDenied: () => ({ text: "Admins only." }),
  onError: ({ error, logger }) => {
    logger.error(error);
    return { text: "Something went wrong." };
  },
  onShutdown: async () => {
    // Close DB pools, flush queues
  },
});
```

### 6.2 Routing, Inheritance & Menu Matrices

#### Hybrid Routing Table

| Pattern                    | File Path                        | Telegram Trigger    | Callback Prefix                    | `shared.ts` Chain                         |
| :------------------------- | :------------------------------- | :------------------ | :--------------------------------- | :---------------------------------------- |
| **Root Command**           | `src/cmd.ts`                     | `/start`            | `start`                            | `main.ts`                                 |
| **Top-Level Feature**      | `src/feature/status/cmd.ts`      | `/status`           | `status` / `status:<action>`       | `status/shared.ts`                        |
| **Nested Sub-Command**     | `src/feature/admin/ban/cmd.ts`   | `/admin ban <args>` | `admin:ban` / `admin:ban:<action>` | `admin/shared.ts` → `admin/ban/shared.ts` |
| **Route Group `(group)`**  | `src/feature/(admin)/ban/cmd.ts` | `/ban <args>`       | `ban` / `ban:<action>`             | `(admin)/shared.ts` → `ban/shared.ts`     |
| **Private Folder `_name`** | `src/feature/admin/_utils/a.ts`  | _Ignored_           | _Ignored_                          | _Ignored_                                 |

#### Command Menu (`setInMenu`) Resolution Matrix

| Command Type             | `setInMenu` Omitted           | `setInMenu: true`                                 | `setInMenu: false`   |
| :----------------------- | :---------------------------- | :------------------------------------------------ | :------------------- |
| **Top-level public**     | `true` (if `description` set) | Included (fails if no `description`)              | Hidden from `/` menu |
| **Top-level restricted** | `false`                       | Included under scoped menu                        | Hidden from `/` menu |
| **Nested sub-command**   | `false`                       | **Build Error** (Telegram rejects spaces in menu) | Hidden from `/` menu |

### 6.3 Declarative Reply Schema (`BotifyReply`)

Handlers can return a `string`, a `BotifyReplyObject`, `BotifyReplyObject[]`, or `void`.

```ts
export interface BotifyReplyObject {
  text?: string;
  parseMode?: "HTML" | "MarkdownV2";
  photo?: BotifyAssetPath | `https://${string}` | InputFile;
  video?: BotifyAssetPath | `https://${string}` | InputFile;
  document?: BotifyAssetPath | `https://${string}` | InputFile;
  animation?: BotifyAssetPath | `https://${string}` | InputFile;
  buttons?: BotifyInlineButton[][];
  keyboard?: BotifyReplyButton[][];
  removeKeyboard?: boolean;
  edit?: boolean; // Smart edit: auto-selects editMessageText vs editMessageCaption
  toast?: string; // answerCallbackQuery notification
  alert?: string; // answerCallbackQuery modal popup
  replyTo?: boolean | number;
  silent?: boolean;
  protect?: boolean;
  deleteTrigger?: boolean; // Deletes user's triggering command message
}
```

### 6.4 Four-Pass Compiler Pipeline (`@botify/compiler`)

1. **Discovery (`tinyglobby`):** Scans `src/` and `public/`, ignoring `_private/` folders.
2. **AST Extraction (`oxc-parser`):** Statically extracts literal metadata (`name`, `description`, `access`, `setInMenu`, role keys, action keys) without executing user code.
3. **Graph & Validation:** Resolves `(group)` stripping, `shared.ts` inheritance chains, duplicate routes, Telegram command regex (`[a-z0-9_]{1,32}`), `setInMenu` descriptions, undefined roles, and callback byte budgets.
4. **Artifact Emission:** Writes `.botify/manifest.json`, `.botify/types.d.ts`, and `.botify/routes.gen.ts`, then bundles via `rolldown`.

### 6.5 CLI Specification

| Command         | Description                                                                                               |
| :-------------- | :-------------------------------------------------------------------------------------------------------- |
| `botify dev`    | Starts persistent-shell dev server with `chokidar` watching and atomic handler hot-swapping               |
| `botify build`  | Runs full 4-pass validation, generates `.botify/` artifacts, and bundles production server via `rolldown` |
| `botify start`  | Runs the compiled `.botify/dist/server.mjs` production bundle                                             |
| `botify routes` | Prints a Next.js-style table of all registered commands, sub-commands, callbacks, roles, and menu flags   |
| `botify sync`   | Diffs `.botify/manifest.json` against Telegram's `setMyCommands` (`--dry-run`, `--force`, `--clear`)      |

### 6.6 Monorepo Package Architecture & Tech Stack

#### Internal Packages

1. **`packages/core` (`@botify/core`):** `define*` factories, `grammY` adapter, `BotifyReply` renderer, RBAC guard runner, SQLite `file_id` cache, VPS shutdown & health server.
2. **`packages/compiler` (`@botify/compiler`):** `tinyglobby` scanner, `oxc-parser` AST extractor, route/64-byte validator, `.botify/` manifest/types/routes emitter, `rolldown` bundler.
3. **`packages/botify` (`botify`):** Main user-facing package re-exporting core APIs/types + `citty` CLI binary.
4. **`packages/create-botify` (`create-botify`):** Interactive `@clack/prompts` project scaffolder.

#### External Dependencies

- **Telegram:** `grammy`, `@grammyjs/runner`, `@grammyjs/auto-retry`, `@grammyjs/hydrate`
- **Compiler & Bundling:** `rolldown`, `oxc-parser`, `tinyglobby`, `chokidar`, `tsdown` (for publishing Botify packages)
- **CLI & Validation:** `citty`, `@clack/prompts`, `zod` (v4), `pino`
- **Tooling & QA:** `biome`, `vitest`, `publint`

---

## 7. Non-Functional Requirements

| Category                | Requirement                                                                                                                                                                             |
| :---------------------- | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Dev Performance**     | Incremental route rebuild and atomic handler hot-swap in ~20–60ms (`chokidar` ~50ms debounce + `rolldown`).                                                                             |
| **Startup Performance** | Zero runtime filesystem scanning in production; boots directly from pre-compiled `.botify/dist/server.mjs`.                                                                             |
| **Type Safety**         | End-to-end static typing across `public/` asset paths, `cbk` keys/payloads, `access` roles, and inherited `shared` context via `.botify/types.d.ts`.                                    |
| **Reliability**         | Eliminates `409 Conflict` polling overlaps in dev; automatic `429` flood-wait recovery via `@grammyjs/auto-retry`; graceful `SIGINT`/`SIGTERM` drain; self-healing `file_id` cache.     |
| **Concurrency**         | Long polling powered by `@grammyjs/runner` with per-chat sequentialization (`chat.id`).                                                                                                 |
| **Security**            | Strict Zod environment validation (`env.ts`), RBAC role enforcement (`access` + `onAccessDenied`), webhook `secretToken` verification, and loopback-only (`127.0.0.1`) `/health` probe. |
| **Portability (Cache)** | Uses Node built-in `node:sqlite` for `.botify/cache/assets.db` with zero native C++ build dependencies (plus pluggable custom cache adapter).                                           |

---

## 8. Edge Cases & Validation Matrix

| Scenario                                                                           | Expected Behavior                                                                                                                                            |
| :--------------------------------------------------------------------------------- | :----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Duplicate command or callback trigger (e.g., `(admin)/ban/cmd.ts` vs `ban/cmd.ts`) | Fail build immediately during Pass 3 validation.                                                                                                             |
| Command name violates Telegram rules (`[a-z0-9_]{1,32}`)                           | Fail build with offending file path and rule violation.                                                                                                      |
| `setInMenu: true` on a nested sub-command                                          | Fail build (Telegram rejects spaces in menu commands).                                                                                                       |
| `setInMenu: true` without `description` (1–256 chars)                              | Fail build with diagnostic pointing to the `cmd.ts` file.                                                                                                    |
| `access` references an undeclared role not in `main.ts` `roles`                    | Fail build during Pass 3 validation.                                                                                                                         |
| Callback payload or route key exceeds 64-byte `callback_data` budget               | Fail validation or flag oversized static payload; encode route key with compact short ID from `manifest.json`.                                               |
| Bare parent command invoked (e.g., `/admin`) without `admin/cmd.ts`                | Fall back to auto-generated sub-command help menu.                                                                                                           |
| Syntax/type/validation error while `botify dev` is running                         | Print diagnostic to terminal and keep the previous working `activeHandler` alive.                                                                            |
| Stale or cross-bot `file_id` in cache                                              | Composite key `botId:assetPath:sha256` isolates bots and asset edits; if Telegram still rejects `file_id`, re-upload from `public/` and update SQLite cache. |
| Handler returns `void` and uses `ctx` directly                                     | Skip declarative reply rendering; still auto-answer `cbk.ts` callback queries if unanswered.                                                                 |

---

## 9. Phased Implementation Roadmap

### Phase 1: Monorepo & Core Contracts

- Initialize pnpm workspace (`packages/core`, `packages/compiler`, `packages/botify`, `packages/create-botify`) with `biome`, `tsconfig`, and `tsdown`.
- Implement `defineCommand`, `defineCallback`, `defineShared`, `defineMain`, and `BotifyReply` TypeScript types in `@botify/core`.

### Phase 2: Compiler & Codegen (`.botify/`)

- Build `tinyglobby` discovery and `oxc-parser` static metadata extractor.
- Implement hybrid routing resolution (sub-commands, `(group)` stripping, `_private` ignoring) and build-time validators.
- Emit `.botify/manifest.json`, `.botify/types.d.ts`, and `.botify/routes.gen.ts`.

### Phase 3: Runtime Engine & Asset Cache

- Build `grammY` adapter, `shared.ts` inheritance chain executor, RBAC `access` guards, and `BotifyReply` renderer (smart `edit`, auto-answer callbacks, compact callback codec).
- Implement `node:sqlite` `public/` `file_id` caching with `botId:path:sha256` keying and self-healing fallback.

### Phase 4: CLI, Hot-Reload & VPS Production

- Implement `citty` CLI (`dev`, `build`, `start`, `routes`, `sync`).
- Build persistent-shell `botify dev` hot-swapper and `rolldown` production bundler.
- Add `@grammyjs/runner`, optional `node:http` webhook server, `SIGINT`/`SIGTERM` graceful shutdown, and `/health` probe.

### Phase 5: Scaffolder & Release

- Build `create-botify` starter template with `src/feature`, `public/welcome.png`, `env.ts`, `src/lib/logger.ts`, and `biome.json`.
- Write end-to-end `vitest` suites, validate package exports with `publint`, and publish `v0.1.0`.
