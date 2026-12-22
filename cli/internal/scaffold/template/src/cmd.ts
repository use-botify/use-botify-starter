import { defineCommand } from "botify"

export default defineCommand({
  description: "Start the bot",
  run({ ctx }) {
    const name = ctx.from?.first_name ?? "there"
    return {
      text: `Hello ${name}! Welcome to Botify.`,
      photo: "/welcome.png",
      buttons: [[{ text: "Check Status", cbk: "status:refresh" }]],
    }
  },
})
