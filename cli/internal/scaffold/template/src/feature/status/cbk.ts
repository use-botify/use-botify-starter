import { defineCallback } from "botify"

export default defineCallback({
  actions: {
    refresh() {
      return {
        text: `Status refreshed at ${new Date().toISOString()}`,
        edit: true,
        toast: "Updated!",
      }
    },
  },
})
