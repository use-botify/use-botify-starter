export const TELEGRAM_CALLBACK_DATA_MAX_BYTES = 64

export class BotifyCallbackBudgetError extends Error {
  readonly byteLength: number
  readonly key: string

  constructor(key: string, byteLength: number) {
    super(
      `Callback payload for "${key}" is ${byteLength} bytes, exceeding Telegram's ${TELEGRAM_CALLBACK_DATA_MAX_BYTES}-byte limit.`
    )
    this.name = "BotifyCallbackBudgetError"
    this.key = key
    this.byteLength = byteLength
  }
}

export interface DecodedCallbackPayload {
  key: string
  shortId: string
  rawPayload?: string
  data: unknown
}

export class CallbackCodec {
  private readonly keyToShortId: Map<string, string>
  private readonly shortIdToKey: Map<string, string>

  constructor(callbackShortIds: Record<string, string> = {}) {
    this.keyToShortId = new Map(Object.entries(callbackShortIds))
    this.shortIdToKey = new Map()
    for (const [key, shortId] of this.keyToShortId.entries()) {
      this.shortIdToKey.set(shortId, key)
    }
  }

  encode(key: string, data?: unknown): string {
    const prefix = this.keyToShortId.get(key) ?? key
    const hasData =
      data !== undefined &&
      !(
        typeof data === "object" &&
        data !== null &&
        !Array.isArray(data) &&
        Object.keys(data).length === 0
      )

    const encoded = hasData ? `${prefix}:${JSON.stringify(data)}` : prefix
    const byteLength = Buffer.byteLength(encoded, "utf8")
    if (byteLength > TELEGRAM_CALLBACK_DATA_MAX_BYTES) {
      throw new BotifyCallbackBudgetError(key, byteLength)
    }

    return encoded
  }

  decode(raw: string): DecodedCallbackPayload {
    const separatorIndex = raw.indexOf(":")
    if (separatorIndex === -1) {
      const resolvedKey = this.shortIdToKey.get(raw) ?? raw
      return {
        key: resolvedKey,
        shortId: raw,
        data: {},
      }
    }

    const head = raw.slice(0, separatorIndex)
    const rest = raw.slice(separatorIndex + 1)

    // If the head is a known short ID (e.g. "c1"), the remainder is JSON data.
    const mappedKey = this.shortIdToKey.get(head)
    if (mappedKey) {
      return {
        key: mappedKey,
        shortId: head,
        rawPayload: rest,
        data: parseJsonPayload(rest),
      }
    }

    // Fallback when unmapped raw key is received directly (e.g. in tests).
    if (this.keyToShortId.has(raw)) {
      return {
        key: raw,
        shortId: this.keyToShortId.get(raw) ?? raw,
        data: {},
      }
    }

    // Support unmapped "<key>:<action>:<json>" or "<key>:<json>"
    const jsonStart = raw.indexOf(":{")
    if (jsonStart !== -1) {
      const candidateKey = raw.slice(0, jsonStart)
      const payloadStr = raw.slice(jsonStart + 1)
      return {
        key: candidateKey,
        shortId: candidateKey,
        rawPayload: payloadStr,
        data: parseJsonPayload(payloadStr),
      }
    }

    return {
      key: raw,
      shortId: raw,
      data: {},
    }
  }
}

function parseJsonPayload(raw: string): unknown {
  if (!raw) {
    return {}
  }

  try {
    return JSON.parse(raw) as unknown
  } catch {
    return raw
  }
}
