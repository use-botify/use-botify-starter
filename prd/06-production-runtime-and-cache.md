# 06. VPS Production Runtime & Asset Cache

[← Back to PRD Index](./README.md)

---

## 1. Production Execution (`FR-7`: `botify build` & `botify start`)

- **FR-7.1 Production Bundle:** `botify build` shall produce a self-contained `.botify/dist/server.mjs` and `.botify/manifest.json` via `rolldown`.
- **FR-7.2 Transport Modes:**
  - _Concurrent Long Polling (Default):_ `@grammyjs/runner` with per-chat sequentialization (`chat.id`).
  - _Native Webhook Server (Optional):_ `grammY`'s `webhookCallback` over Node's `node:http` with `secretToken` verification (reverse-proxy ready for Nginx/Caddy/Traefik).
- **FR-7.3 Rate-Limit Resilience:** Pre-wired `@grammyjs/auto-retry` for transparent `429` flood-wait recovery.
- **FR-7.4 Graceful Shutdown:** Trap `SIGINT` and `SIGTERM`, stop the runner/HTTP server, await in-flight handlers, invoke `main.onShutdown()`, flush `pino` logs, and exit cleanly.
- **FR-7.5 Health Probe:** Optional loopback `127.0.0.1:PORT/health` HTTP endpoint for Docker `HEALTHCHECK`, systemd, or Uptime Kuma.

---

## 2. Persistent `public/` `file_id` Cache (`FR-7.6`)

- **Storage:** Node built-in `node:sqlite` at `.botify/cache/assets.db` (zero native build dependencies, pluggable custom cache adapter supported).
- **Composite Key:** `botId : assetPath : sha256`
  - `sha256` invalidates automatically when an asset in `public/` is replaced.
  - `botId` prevents cross-bot `file_id` collisions between staging and production tokens.
- **Self-Healing:** On cache miss or stale `file_id` rejection from Telegram, Botify transparently uploads from `public/`, stores the new `file_id`, and completes the reply.
