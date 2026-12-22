import { z } from "zod"

const envSchema = z.object({
  BOT_TOKEN: z.string().min(1, "BOT_TOKEN is required"),
  ADMIN_IDS: z
    .string()
    .default("")
    .transform((val) =>
      val
        .split(",")
        .map((part) => part.trim())
        .filter(Boolean)
        .map(Number)
        .filter((num) => Number.isInteger(num) && num > 0)
    ),
  LOG_LEVEL: z
    .enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"])
    .default("info"),
})

export const env = envSchema.parse(process.env)
