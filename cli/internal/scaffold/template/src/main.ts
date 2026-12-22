import { defineMain } from "botify"

import { env } from "../env"

export default defineMain({
  roles: {
    admin: async ({ ctx }) => env.ADMIN_IDS.includes(ctx.from?.id ?? 0),
  },
  transport: {
    mode: "polling",
  },
  health: {
    enabled: true,
    port: 3001,
  },
  onAccessDenied: () => ({
    text: "Admins only.",
  }),
  onError: ({ error, logger }) => {
    logger.error(error)
    return {
      text: "Something went wrong.",
    }
  },
  onShutdown: async () => {
    // Close DB pools or flush queues here
  },
})
