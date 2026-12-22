import fs from "node:fs"
import path from "node:path"
import { DatabaseSync } from "node:sqlite"

import type { AssetCacheAdapter, AssetCacheKey } from "./types"

function toCompositeKey(key: AssetCacheKey): string {
  return `${key.botId}:${key.assetPath}:${key.sha256}`
}

export class SqliteAssetCache implements AssetCacheAdapter {
  private readonly db: DatabaseSync
  private closed = false

  constructor(dbPath: string) {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true })
    this.db = new DatabaseSync(dbPath)
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS asset_cache (
        cache_key TEXT PRIMARY KEY,
        bot_id TEXT NOT NULL,
        asset_path TEXT NOT NULL,
        sha256 TEXT NOT NULL,
        file_id TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_asset_cache_lookup
        ON asset_cache (bot_id, asset_path, sha256);
    `)
  }

  get(key: AssetCacheKey): string | undefined {
    if (this.closed) {
      return undefined
    }

    const stmt = this.db.prepare(
      "SELECT file_id FROM asset_cache WHERE cache_key = ?"
    )
    const row = stmt.get(toCompositeKey(key)) as
      | { file_id?: string }
      | undefined
    return row?.file_id
  }

  set(key: AssetCacheKey, fileId: string): void {
    if (this.closed) {
      return
    }

    const stmt = this.db.prepare(`
      INSERT INTO asset_cache (cache_key, bot_id, asset_path, sha256, file_id, updated_at)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(cache_key) DO UPDATE SET
        file_id = excluded.file_id,
        updated_at = excluded.updated_at
    `)
    stmt.run(
      toCompositeKey(key),
      key.botId,
      key.assetPath,
      key.sha256,
      fileId,
      Date.now()
    )
  }

  delete(key: AssetCacheKey): void {
    if (this.closed) {
      return
    }

    const stmt = this.db.prepare("DELETE FROM asset_cache WHERE cache_key = ?")
    stmt.run(toCompositeKey(key))
  }

  close(): void {
    if (!this.closed) {
      this.closed = true
      this.db.close()
    }
  }
}

export class MemoryAssetCache implements AssetCacheAdapter {
  private readonly store = new Map<string, string>()

  get(key: AssetCacheKey): string | undefined {
    return this.store.get(toCompositeKey(key))
  }

  set(key: AssetCacheKey, fileId: string): void {
    this.store.set(toCompositeKey(key), fileId)
  }

  delete(key: AssetCacheKey): void {
    this.store.delete(toCompositeKey(key))
  }

  clear(): void {
    this.store.clear()
  }
}

export function isStaleFileIdError(error: unknown): boolean {
  if (!(error instanceof Error)) {
    return false
  }

  const msg = error.message.toLowerCase()
  return (
    msg.includes("wrong file identifier") ||
    msg.includes("wrong remote file identifier") ||
    msg.includes("file reference expired") ||
    msg.includes("file_id")
  )
}
