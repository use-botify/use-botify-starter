import crypto from "node:crypto"
import fs from "node:fs"
import path from "node:path"

import { InlineKeyboard, InputFile, Keyboard } from "grammy"
import type { Message } from "grammy/types"

import { isStaleFileIdError } from "./asset-cache"
import type { CallbackCodec } from "./callback-codec"
import type {
  AssetCacheAdapter,
  AssetCacheKey,
  BotifyContext,
  BotifyInlineButton,
  BotifyManifest,
  BotifyReply,
  BotifyReplyButton,
  BotifyReplyObject,
  ManifestCommandEntry,
} from "./types"

type MediaKind = "photo" | "video" | "document" | "animation"

export interface RenderReplyOptions {
  codec: CallbackCodec
  manifest?: BotifyManifest
  assetCache?: AssetCacheAdapter
  projectRoot: string
  botId: string
  callbackAnswered?: { value: boolean }
}

function normalizeReplyList(reply: BotifyReply): BotifyReplyObject[] {
  if (reply === undefined) {
    return []
  }

  if (typeof reply === "string") {
    return [{ text: reply }]
  }

  if (Array.isArray(reply)) {
    return reply
  }

  return [reply]
}

function buildInlineKeyboard(
  rows: BotifyInlineButton[][],
  codec: CallbackCodec
): InlineKeyboard {
  const kb = new InlineKeyboard()
  for (let r = 0; r < rows.length; r++) {
    const row = rows[r]
    if (!row) {
      continue
    }

    for (const btn of row) {
      if ("url" in btn) {
        kb.url(btn.text, btn.url)
      } else if ("webApp" in btn) {
        kb.webApp(btn.text, btn.webApp)
      } else {
        kb.text(btn.text, codec.encode(btn.cbk, btn.data))
      }
    }

    if (r < rows.length - 1) {
      kb.row()
    }
  }
  return kb
}

function buildReplyKeyboard(rows: (string | BotifyReplyButton)[][]): Keyboard {
  const kb = new Keyboard()
  for (let r = 0; r < rows.length; r++) {
    const row = rows[r]
    if (!row) {
      continue
    }

    for (const btn of row) {
      if (typeof btn === "string") {
        kb.text(btn)
      } else if (btn.requestContact) {
        kb.requestContact(btn.text)
      } else if (btn.requestLocation) {
        kb.requestLocation(btn.text)
      } else {
        kb.text(btn.text)
      }
    }

    if (r < rows.length - 1) {
      kb.row()
    }
  }
  return kb.resized()
}

function resolveReplyMarkup(
  obj: BotifyReplyObject,
  codec: CallbackCodec
): InlineKeyboard | Keyboard | { remove_keyboard: true } | undefined {
  if (obj.buttons) {
    return buildInlineKeyboard(obj.buttons, codec)
  }

  if (obj.keyboard) {
    return buildReplyKeyboard(obj.keyboard)
  }

  if (obj.removeKeyboard) {
    return { remove_keyboard: true }
  }

  return undefined
}

function extractMediaField(
  obj: BotifyReplyObject
): { kind: MediaKind; value: NonNullable<BotifyReplyObject["photo"]> } | null {
  if (obj.photo !== undefined) {
    return { kind: "photo", value: obj.photo }
  }
  if (obj.video !== undefined) {
    return { kind: "video", value: obj.video }
  }
  if (obj.document !== undefined) {
    return { kind: "document", value: obj.document }
  }
  if (obj.animation !== undefined) {
    return { kind: "animation", value: obj.animation }
  }
  return null
}

function resolveLocalAsset(
  assetPath: string,
  options: RenderReplyOptions
): { absPath: string; cacheKey: AssetCacheKey } {
  const manifestAsset = options.manifest?.assets[assetPath]
  const relativeFile = assetPath.replace(/^\/+/, "")
  const absPath = manifestAsset
    ? path.resolve(options.projectRoot, manifestAsset.filePath)
    : path.resolve(options.projectRoot, "public", relativeFile)

  let sha256 = manifestAsset?.sha256
  if (!sha256 && fs.existsSync(absPath)) {
    const fileBuf = fs.readFileSync(absPath)
    sha256 = crypto.createHash("sha256").update(fileBuf).digest("hex")
  }

  return {
    absPath,
    cacheKey: {
      botId: options.botId,
      assetPath,
      sha256: sha256 ?? "missing",
    },
  }
}

function extractFileIdFromMessage(
  msg: Message,
  kind: MediaKind
): string | undefined {
  switch (kind) {
    case "photo": {
      const photos = msg.photo
      return photos && photos.length > 0
        ? photos[photos.length - 1]?.file_id
        : undefined
    }
    case "video":
      return msg.video?.file_id
    case "document":
      return msg.document?.file_id
    case "animation":
      return msg.animation?.file_id
  }
}

async function sendMediaMessage(
  ctx: BotifyContext,
  kind: MediaKind,
  media: string | InputFile,
  extra: Record<string, unknown>
): Promise<Message> {
  switch (kind) {
    case "photo":
      return ctx.replyWithPhoto(media, extra)
    case "video":
      return ctx.replyWithVideo(media, extra)
    case "document":
      return ctx.replyWithDocument(media, extra)
    case "animation":
      return ctx.replyWithAnimation(media, extra)
  }
}

function isMediaMessage(msg: Message | undefined): boolean {
  if (!msg) {
    return false
  }
  return Boolean(
    msg.caption !== undefined ||
      msg.photo ||
      msg.video ||
      msg.document ||
      msg.animation ||
      msg.audio ||
      msg.voice
  )
}

function resolveReplyToParameters(
  ctx: BotifyContext,
  replyTo?: boolean | number
): { message_id: number } | undefined {
  if (typeof replyTo === "number") {
    return { message_id: replyTo }
  }
  if (replyTo === true && ctx.msg?.message_id) {
    return { message_id: ctx.msg.message_id }
  }
  return undefined
}

async function sendSingleReply(
  ctx: BotifyContext,
  obj: BotifyReplyObject,
  options: RenderReplyOptions
): Promise<void> {
  if (obj.alert !== undefined || obj.toast !== undefined) {
    if (ctx.callbackQuery) {
      await ctx.answerCallbackQuery({
        text: obj.alert ?? obj.toast,
        show_alert: obj.alert !== undefined,
      })
      if (options.callbackAnswered) {
        options.callbackAnswered.value = true
      }
    }
  }

  if (obj.deleteTrigger && ctx.msg?.message_id) {
    await ctx.deleteMessage().catch(() => undefined)
  }

  const inlineKb = obj.buttons
    ? buildInlineKeyboard(obj.buttons, options.codec)
    : undefined
  const replyMarkup = resolveReplyMarkup(obj, options.codec)

  if (obj.edit) {
    const targetMsg = ctx.callbackQuery?.message ?? ctx.msg
    const hasCaptionOrMedia = isMediaMessage(targetMsg as Message | undefined)

    if (obj.text !== undefined) {
      if (hasCaptionOrMedia) {
        await ctx.editMessageCaption({
          caption: obj.text,
          parse_mode: obj.parseMode,
          reply_markup: inlineKb,
        })
      } else {
        await ctx.editMessageText(obj.text, {
          parse_mode: obj.parseMode,
          reply_markup: inlineKb,
        })
      }
      return
    }

    if (inlineKb) {
      await ctx.editMessageReplyMarkup({ reply_markup: inlineKb })
      return
    }
  }

  const mediaField = extractMediaField(obj)
  const commonExtra: Record<string, unknown> = {}
  if (obj.parseMode) {
    commonExtra.parse_mode = obj.parseMode
  }
  if (replyMarkup) {
    commonExtra.reply_markup = replyMarkup
  }
  if (obj.silent !== undefined) {
    commonExtra.disable_notification = obj.silent
  }
  if (obj.protect !== undefined) {
    commonExtra.protect_content = obj.protect
  }
  const replyParameters = resolveReplyToParameters(ctx, obj.replyTo)
  if (replyParameters) {
    commonExtra.reply_parameters = replyParameters
  }

  if (mediaField) {
    if (obj.text !== undefined) {
      commonExtra.caption = obj.text
    }

    const { kind, value } = mediaField
    if (typeof value === "string" && value.startsWith("/")) {
      const { absPath, cacheKey } = resolveLocalAsset(value, options)
      const cachedFileId = await options.assetCache?.get(cacheKey)

      if (cachedFileId) {
        try {
          await sendMediaMessage(ctx, kind, cachedFileId, commonExtra)
          return
        } catch (error) {
          if (!isStaleFileIdError(error)) {
            throw error
          }
          await options.assetCache?.delete(cacheKey)
        }
      }

      const sent = await sendMediaMessage(
        ctx,
        kind,
        new InputFile(absPath),
        commonExtra
      )
      const uploadedFileId = extractFileIdFromMessage(sent, kind)
      if (uploadedFileId && options.assetCache) {
        await options.assetCache.set(cacheKey, uploadedFileId)
      }
      return
    }

    await sendMediaMessage(ctx, kind, value, commonExtra)
    return
  }

  if (obj.text !== undefined) {
    await ctx.reply(obj.text, commonExtra)
  }
}

export async function renderReply(
  ctx: BotifyContext,
  reply: BotifyReply,
  options: RenderReplyOptions
): Promise<void> {
  const entries = normalizeReplyList(reply)
  for (const entry of entries) {
    await sendSingleReply(ctx, entry, options)
  }
}

export function buildSubcommandHelpReply(
  parentCommand: string,
  subcommands: ManifestCommandEntry[]
): BotifyReplyObject {
  const lines = subcommands.map((sub) => {
    const subTrigger = [parentCommand, ...sub.subcommandPath].join(" ")
    return sub.description
      ? `/${subTrigger} — ${sub.description}`
      : `/${subTrigger}`
  })

  return {
    text: `Available /${parentCommand} sub-commands:\n\n${lines.join("\n")}`,
  }
}
