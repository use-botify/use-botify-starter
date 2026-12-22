package compiler

import (
	"fmt"
	"strings"
)

type CompileDiagnostic struct {
	Code     string
	Message  string
	FilePath string
}

type BotifyCompileError struct {
	Diagnostics []CompileDiagnostic
}

func (e *BotifyCompileError) Error() string {
	lines := make([]string, 0, len(e.Diagnostics))
	for _, d := range e.Diagnostics {
		if d.FilePath != "" {
			lines = append(lines, fmt.Sprintf("[%s] %s: %s", d.Code, d.FilePath, d.Message))
		} else {
			lines = append(lines, fmt.Sprintf("[%s] %s", d.Code, d.Message))
		}
	}
	return "Botify compilation failed:\n" + strings.Join(lines, "\n")
}
