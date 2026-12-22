import { defineCommand } from "botify"

export default defineCommand({
  name: "ban",
  description: "Ban a user",
  setInMenu: false,
  run({ args }) {
    const target = args[0] ?? "unknown"
    return {
      text: `Banned ${target}`,
      buttons: [[{ text: "Undo", cbk: "admin:ban:undo", data: { target } }]],
    }
  },
})
