export interface CompileDiagnostic {
  code: string
  message: string
  filePath?: string
}

export class BotifyCompileError extends Error {
  readonly diagnostics: CompileDiagnostic[]

  constructor(diagnostics: CompileDiagnostic[]) {
    const summary = diagnostics
      .map((d) =>
        d.filePath
          ? `[${d.code}] ${d.filePath}: ${d.message}`
          : `[${d.code}] ${d.message}`
      )
      .join("\n")
    super(`Botify compilation failed:\n${summary}`)
    this.name = "BotifyCompileError"
    this.diagnostics = diagnostics
  }
}
