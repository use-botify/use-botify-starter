# 04. Routing, RBAC & Command Menu

[← Back to PRD Index](./README.md)

---

## 1. File-System Hybrid Routing (`FR-1`)

### 1.1 Routing Matrix

| Pattern                    | File Path                        | Telegram Trigger    | Callback Prefix                    | `shared.ts` Chain                         |
| :------------------------- | :------------------------------- | :------------------ | :--------------------------------- | :---------------------------------------- |
| **Root Command**           | `src/cmd.ts`                     | `/start`            | `start`                            | `main.ts`                                 |
| **Top-Level Feature**      | `src/feature/status/cmd.ts`      | `/status`           | `status` / `status:<action>`       | `status/shared.ts`                        |
| **Nested Sub-Command**     | `src/feature/admin/ban/cmd.ts`   | `/admin ban <args>` | `admin:ban` / `admin:ban:<action>` | `admin/shared.ts` → `admin/ban/shared.ts` |
| **Route Group `(group)`**  | `src/feature/(admin)/ban/cmd.ts` | `/ban <args>`       | `ban` / `ban:<action>`             | `(admin)/shared.ts` → `ban/shared.ts`     |
| **Private Folder `_name`** | `src/feature/admin/_utils/a.ts`  | _Ignored_           | _Ignored_                          | _Ignored_                                 |

### 1.2 Functional Requirements

- **FR-1.1 Root Command:** `src/cmd.ts` shall map to the `/start` Telegram command and `start` callback prefix, inheriting only from `src/main.ts`.
- **FR-1.2 Top-Level Feature Routes:** `src/feature/<name>/cmd.ts` shall map to `/<name>` (overridable via `name` in `defineCommand`), and `cbk.ts` shall map to `<name>` / `<name>:<action>`.
- **FR-1.3 Nested Sub-Commands:** `src/feature/<parent>/<sub>/cmd.ts` shall dispatch on `/<parent> <sub> <args>`, stripping `"<sub>"` and passing remaining tokens as `args`. Bare `/<parent>` shall execute `<parent>/cmd.ts` or an auto-generated sub-command help menu if `<parent>/cmd.ts` is omitted.
- **FR-1.4 Route Groups:** Folders wrapped in parentheses (`(group)`) shall be stripped from command names and callback prefixes while still participating in `shared.ts` inheritance.
- **FR-1.5 Private Folders:** Folders prefixed with `_` (e.g., `_utils/`) shall be completely ignored by the router and compiler discovery.
- **FR-1.6 Collision Detection:** Duplicate command triggers or callback prefixes (e.g., `(admin)/ban/cmd.ts` and `ban/cmd.ts`) shall fail the build immediately with a clear diagnostic.

---

## 2. Scoped Inheritance & RBAC (`FR-2`)

- **FR-2.1 Middleware Cascading:** `shared.ts` files (`defineShared`) shall automatically cascade top-down to all sibling and nested `cmd.ts` and `cbk.ts` handlers.
- **FR-2.2 Typed Context Injection:** Return values from `shared.ts` `resolve({ ctx })` shall merge along the ancestor chain and be statically typed onto `shared` in descendant handlers via `.botify/types.d.ts`.
- **FR-2.3 Role-Based Access Control:** `main.ts` (`defineMain`) shall declare named `roles` resolvers. Both `defineShared` and `defineCommand` may specify an `access` role key; commands without an explicit `access` inherit the nearest ancestor `shared.ts` access rule.
- **FR-2.4 Access Denial Hook:** Failed `access` checks shall short-circuit handler execution and invoke `main.onAccessDenied`.

---

## 3. Command Menu Management (`FR-3`: `setInMenu` & `botify sync`)

Menu registration is decoupled from `botify dev` via an explicit `botify sync` CLI command to prevent Telegram `setMyCommands` rate limits.

### 3.1 `setInMenu` Resolution Matrix

| Command Type             | `setInMenu` Omitted           | `setInMenu: true`                                 | `setInMenu: false`   |
| :----------------------- | :---------------------------- | :------------------------------------------------ | :------------------- |
| **Top-level public**     | `true` (if `description` set) | Included (fails if no `description`)              | Hidden from `/` menu |
| **Top-level restricted** | `false`                       | Included under scoped menu                        | Hidden from `/` menu |
| **Nested sub-command**   | `false`                       | **Build Error** (Telegram rejects spaces in menu) | Hidden from `/` menu |

### 3.2 Functional Requirements

- **FR-3.1 Decoupled Sync:** Menu registration with Telegram's `setMyCommands` API shall be explicitly triggered via `botify sync` (never automatically inside `botify dev`) to avoid Telegram rate limits.
- **FR-3.2 Smart Menu Defaults:**
  - Top-level public commands default `setInMenu` to `true` when `description` is provided.
  - Top-level restricted commands default `setInMenu` to `false` unless explicitly set to `true` (included under scoped menu).
  - Setting `setInMenu: true` without a `description` (1–256 chars) shall fail the build.
  - Setting `setInMenu: true` on a nested sub-command shall fail the build (Telegram rejects spaces in menu commands).
- **FR-3.3 Local Sync State:** `.botify/sync-state.json` shall persist a hash of the last synced command menu to support diffing, `--dry-run`, `--force`, and `--clear`.
