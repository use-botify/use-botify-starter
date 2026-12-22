import { defineShared } from "botify"

export default defineShared({
  access: "admin",
  async resolve({ ctx }) {
    return {
      actorId: ctx.from?.id ?? 0,
    }
  },
})
