import type { BotifyManifest } from "@botify/core"

function padCell(text: string, width: number): string {
  return text.padEnd(width, " ")
}

function renderTable(headers: string[], rows: string[][]): string {
  if (rows.length === 0) {
    return "  (none)\n"
  }

  const widths = headers.map((header, idx) => {
    let max = header.length
    for (const row of rows) {
      const cell = row[idx] ?? ""
      if (cell.length > max) {
        max = cell.length
      }
    }
    return max
  })

  const formatRow = (cells: string[]): string =>
    `  ${cells.map((c, idx) => padCell(c, widths[idx] ?? 0)).join("  ")}`

  const sep = `  ${widths.map((w) => "-".repeat(w)).join("  ")}`
  return [formatRow(headers), sep, ...rows.map(formatRow), ""].join("\n")
}

export function formatRoutesTable(manifest: BotifyManifest): string {
  const sections: string[] = []

  const cmdRows = manifest.commands.map((cmd) => {
    const trigger = cmd.isSubcommand
      ? `/${cmd.command} ${cmd.subcommandPath.join(" ")} <args>`
      : `/${cmd.command}`
    return [
      trigger,
      cmd.access ?? "public",
      cmd.setInMenu ? "yes" : "no",
      cmd.filePath,
    ]
  })

  sections.push("Commands:")
  sections.push(renderTable(["Trigger", "Access", "Menu", "Source"], cmdRows))

  const cbkRows = manifest.callbacks.map((cbk) => [
    cbk.key,
    cbk.shortId,
    cbk.access ?? "public",
    cbk.hasSchema ? "zod" : "-",
    cbk.filePath,
  ])

  sections.push("Callbacks:")
  sections.push(
    renderTable(["Key", "Short ID", "Access", "Schema", "Source"], cbkRows)
  )

  const assetEntries = Object.values(manifest.assets).sort((a, b) =>
    a.assetPath.localeCompare(b.assetPath)
  )
  const assetRows = assetEntries.map((asset) => [
    asset.assetPath,
    `${asset.size} B`,
    asset.sha256.slice(0, 12),
    asset.filePath,
  ])

  sections.push("Assets:")
  sections.push(renderTable(["Path", "Size", "SHA-256", "Source"], assetRows))

  return sections.join("\n")
}
