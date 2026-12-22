# 09. Phased Implementation Roadmap

[← Back to PRD Index](./README.md)

---

## Phase 1: Monorepo & Core Contracts

- Initialize pnpm workspace (`packages/core`, `packages/compiler`, `packages/botify`, `packages/create-botify`) with `biome`, `tsconfig`, and `tsdown`.
- Implement `defineCommand`, `defineCallback`, `defineShared`, `defineMain`, and `BotifyReply` TypeScript types in `@botify/core`.

## Phase 2: Compiler & Codegen (`.botify/`)

- Build `tinyglobby` discovery and `oxc-parser` static metadata extractor.
- Implement hybrid routing resolution (sub-commands, `(group)` stripping, `_private` ignoring) and build-time validators.
- Emit `.botify/manifest.json`, `.botify/types.d.ts`, and `.botify/routes.gen.ts`.

## Phase 3: Runtime Engine & Asset Cache

- Build `grammY` adapter, `shared.ts` inheritance chain executor, RBAC `access` guards, and `BotifyReply` renderer (smart `edit`, auto-answer callbacks, compact callback codec).
- Implement `node:sqlite` `public/` `file_id` caching with `botId:path:sha256` keying and self-healing fallback.

## Phase 4: CLI, Hot-Reload & VPS Production

- Implement `citty` CLI (`dev`, `build`, `start`, `routes`, `sync`).
- Build persistent-shell `botify dev` hot-swapper and `rolldown` production bundler.
- Add `@grammyjs/runner`, optional `node:http` webhook server, `SIGINT`/`SIGTERM` graceful shutdown, and `/health` probe.

## Phase 5: Scaffolder & Release

- Build `create-botify` starter template with `src/feature`, `public/welcome.png`, `env.ts`, `src/lib/logger.ts`, and `biome.json`.
- Write end-to-end `vitest` suites, validate package exports with `publint`, and publish `v0.1.0`.
