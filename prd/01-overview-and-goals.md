# 01. Overview, Personas & Goals

[← Back to PRD Index](./README.md)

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
