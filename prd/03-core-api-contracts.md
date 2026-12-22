# 03. Core API Contracts & Reply Schema

[← Back to PRD Index](./README.md)

---

Botify exposes four strictly typed factory helpers imported from `"botify"`, alongside a declarative reply object schema (`BotifyReplyObject`).

## 1. Core Framework API (`"botify"`)

### 1.1 `defineCommand` (`cmd.ts`)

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

### 1.2 `defineCallback` (`cbk.ts`)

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

### 1.3 `defineShared` (`shared.ts`)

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

### 1.4 `defineMain` (`src/main.ts`)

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

---

## 2. Declarative Reply Schema (`BotifyReply`)

Handlers can return a `string`, a `BotifyReplyObject`, `BotifyReplyObject[]`, or `void` (imperative `ctx` escape hatch).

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

---

## 3. Functional Requirements (`FR-4`: Declarative Reply Rendering & Callback Serialization)

- **FR-4.1 Unified Return Types:** Command and callback handlers may return a `string`, a `BotifyReplyObject`, `BotifyReplyObject[]`, or `void` (for imperative `ctx` usage).
- **FR-4.2 Smart Editing (`edit: true`):** The runtime renderer shall automatically choose between `editMessageText` and `editMessageCaption` based on the target message type.
- **FR-4.3 Auto-Answer Callbacks:** After every `cbk.ts` execution, if `answerCallbackQuery()` has not already been called via `toast`, `alert`, or imperative `ctx`, the renderer shall call `answerCallbackQuery()` automatically.
- **FR-4.4 64-Byte Callback Codec:** Inline button `{ cbk, data }` payloads shall be serialized using compact deterministic short IDs (e.g., `"admin:ban:undo"` → `"c1"`) stored in `.botify/manifest.json` so serialized `callback_data` stays within Telegram's 64-byte limit.
- **FR-4.5 Callback Schema Validation:** When `schema` (Zod) is provided in `defineCallback`, incoming callback `data` shall be parsed and validated before invoking `actions[action]` or `run()`.
