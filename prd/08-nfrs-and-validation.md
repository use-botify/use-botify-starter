# 08. Non-Functional Requirements & Validation Matrix

[← Back to PRD Index](./README.md)

---

## 1. Non-Functional Requirements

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

## 2. Edge Cases & Validation Matrix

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
