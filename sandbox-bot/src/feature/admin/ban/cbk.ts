import { defineCallback } from "botify"
import { z } from "zod"

export default defineCallback({
  schema: z.object({ target: z.string() }),
  actions: {
    undo({ data }) {
      return {
        text: `Unbanned ${data.target}`,
        edit: true,
        toast: "Reverted!",
      }
    },
  },
})
