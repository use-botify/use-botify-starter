import { defineCommand } from "botify"

export default defineCommand({
  description: "Show bot status",
  run() {
    return {
      text: "Bot is online and running smoothly.",
      buttons: [[{ text: "Refresh", cbk: "status:refresh" }]],
    }
  },
})
