# Product Requirements Document (PRD): Botify

**Document Type:** Product Requirements Document (Modular Index)  
**Version:** 1.0  
**Status:** Architecture Locked  
**Target Runtime:** Node.js (VPS / Long-Running Server)  
**Core Engine:** `grammY`

> **Core Analogy:** Botify is to `grammY` what Next.js is to React.

This folder breaks the [Botify PRD](../PRD.md) into focused, modular specification files for easier reading, review, and implementation planning.

## Contents

|  #  | Document                                                                 | Scope                                                                                                          |
| :-: | :----------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------- |
| 01  | [Overview, Personas & Goals](./01-overview-and-goals.md)                 | Executive summary, problem statement, personas, goals, non-goals, and success criteria                         |
| 02  | [Project Folder Structure](./02-project-structure.md)                    | Standardized Next.js-inspired project layout and `.botify/` artifact directory                                 |
| 03  | [Core API Contracts & Reply Schema](./03-core-api-contracts.md)          | `defineCommand`, `defineCallback`, `defineShared`, `defineMain`, `BotifyReplyObject`, and FR-4                 |
| 04  | [Routing, RBAC & Command Menu](./04-routing-and-menu.md)                 | Hybrid file-system routing (FR-1), `shared.ts` RBAC inheritance (FR-2), and `setInMenu` / `botify sync` (FR-3) |
| 05  | [Compiler Pipeline & Dev Server](./05-compiler-and-dev-server.md)        | Four-pass `@botify/compiler` (FR-5) and zero-downtime `botify dev` hot-reloading (FR-6)                        |
| 06  | [Production Runtime & Asset Cache](./06-production-runtime-and-cache.md) | VPS runtime, transports, graceful shutdown, `/health` probe, and SQLite `file_id` cache (FR-7)                 |
| 07  | [CLI, Scaffolder & Monorepo Stack](./07-cli-and-architecture.md)         | `botify` CLI, `create-botify` scaffolder (FR-8), internal packages, and dependencies                           |
| 08  | [NFRs & Validation Matrix](./08-nfrs-and-validation.md)                  | Non-functional requirements, edge cases, and build-time validation rules                                       |
| 09  | [Implementation Roadmap](./09-roadmap.md)                                | Phased delivery plan (Phases 1–5)                                                                              |
