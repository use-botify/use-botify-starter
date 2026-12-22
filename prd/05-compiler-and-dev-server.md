# 05. Compiler Pipeline & Dev Server

[← Back to PRD Index](./README.md)

---

## 1. Four-Pass Static Compiler (`FR-5`: `@botify/compiler`)

### 1.1 Compilation Passes

1. **Discovery (`tinyglobby`):** Scans `src/` and `public/`, ignoring `_private/` folders.
2. **AST Extraction (`oxc-parser`):** Statically extracts literal metadata (`name`, `description`, `access`, `setInMenu`, role keys, action keys) without executing user code.
3. **Graph & Validation:** Resolves `(group)` stripping, `shared.ts` inheritance chains, duplicate routes, Telegram command regex (`[a-z0-9_]{1,32}`), `setInMenu` descriptions, undefined roles, and callback byte budgets.
4. **Artifact Emission:** Writes `.botify/manifest.json`, `.botify/types.d.ts`, and `.botify/routes.gen.ts`, then bundles via `rolldown`.

### 1.2 Functional Requirements

- **FR-5.1 Zero-Execution AST Analysis:** `@botify/compiler` shall extract route metadata (`name`, `description`, `access`, `setInMenu`, role keys, action keys) using `oxc-parser` without executing user code.
- **FR-5.2 Artifact Emission:** Compilation shall output `.botify/manifest.json`, `.botify/types.d.ts`, and `.botify/routes.gen.ts`.
- **FR-5.3 Build-Time Validators:** The compiler shall enforce Telegram command naming (`[a-z0-9_]{1,32}`), route uniqueness, menu description rules, defined role references, and callback byte budgets.

---

## 2. Zero-Downtime Development Server (`FR-6`: `botify dev`)

To prevent Telegram `409 Conflict` errors caused by overlapping `getUpdates` connections, `botify dev` keeps a single bot shell connected while swapping route handlers atomically.

### 2.1 Functional Requirements

- **FR-6.1 Persistent Outer Shell:** `botify dev` shall instantiate a single `grammY` `Bot` once and route updates through a swappable `activeHandler` proxy (`(ctx, next) => activeHandler(ctx, next)`).
- **FR-6.2 Granular File Watching:** Using `chokidar` (~50ms debounce):
  - `public/**` changes re-hash assets and regenerate `.botify/types.d.ts` without reloading handlers.
  - `src/feature/**` or `src/cmd.ts` changes re-compile `.botify/routes.gen.ts` via `rolldown` into `.botify/dev/routes.<ts>.mjs` (~20–60ms), dynamically `import()` the chunk, and atomically swap `activeHandler`.
  - `src/main.ts`, `env.ts`, or `.env` changes perform a graceful `bot.stop()` → reload → `bot.start()`.
- **FR-6.3 Error Isolation:** Syntax or validation errors during dev shall print a diagnostic and keep the last known-good `activeHandler` running.
