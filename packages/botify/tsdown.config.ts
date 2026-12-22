import { createLibraryConfig } from "@workspace/tsdown-config"

export default createLibraryConfig({
  entry: ["src/index.ts", "src/cli.ts"],
  platform: "node",
})
