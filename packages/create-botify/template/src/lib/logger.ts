import pino from "pino"

import { env } from "../../env"

export const logger = pino({
  name: "bot",
  level: env.LOG_LEVEL,
})
