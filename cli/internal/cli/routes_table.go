package cli

import (
	"fmt"
	"slices"
	"strings"

	"github.com/use-botify/use-botify-starter/cli/internal/compiler"
)

func renderTable(headers []string, rows [][]string) string {
	if len(rows) == 0 {
		return "  (none)\n"
	}

	widths := make([]int, len(headers))
	for i, h := range headers {
		widths[i] = len(h)
	}
	for _, row := range rows {
		for i, cell := range row {
			if len(cell) > widths[i] {
				widths[i] = len(cell)
			}
		}
	}

	formatRow := func(cells []string) string {
		padded := make([]string, len(cells))
		for i, c := range cells {
			padded[i] = c + strings.Repeat(" ", widths[i]-len(c))
		}
		return "  " + strings.Join(padded, "  ")
	}

	seps := make([]string, len(widths))
	for i, w := range widths {
		seps[i] = strings.Repeat("-", w)
	}

	lines := make([]string, 0, len(rows)+3)
	lines = append(lines, formatRow(headers), "  "+strings.Join(seps, "  "))
	for _, row := range rows {
		lines = append(lines, formatRow(row))
	}
	lines = append(lines, "")
	return strings.Join(lines, "\n")
}

func FormatRoutesTable(manifest compiler.BotifyManifest) string {
	var sections []string

	cmdRows := make([][]string, 0, len(manifest.Commands))
	for _, cmd := range manifest.Commands {
		trigger := "/" + cmd.Command
		if cmd.IsSubcommand {
			trigger = fmt.Sprintf("/%s %s <args>", cmd.Command, strings.Join(cmd.SubcommandPath, " "))
		}
		access := cmd.Access
		if access == "" {
			access = "public"
		}
		menu := "no"
		if cmd.SetInMenu {
			menu = "yes"
		}
		cmdRows = append(cmdRows, []string{trigger, access, menu, cmd.FilePath})
	}
	sections = append(sections, "Commands:", renderTable([]string{"Trigger", "Access", "Menu", "Source"}, cmdRows))

	cbkRows := make([][]string, 0, len(manifest.Callbacks))
	for _, cbk := range manifest.Callbacks {
		access := cbk.Access
		if access == "" {
			access = "public"
		}
		schema := "-"
		if cbk.HasSchema {
			schema = "zod"
		}
		cbkRows = append(cbkRows, []string{cbk.Key, cbk.ShortID, access, schema, cbk.FilePath})
	}
	sections = append(sections, "Callbacks:", renderTable([]string{"Key", "Short ID", "Access", "Schema", "Source"}, cbkRows))

	assetKeys := make([]string, 0, len(manifest.Assets))
	for k := range manifest.Assets {
		assetKeys = append(assetKeys, k)
	}
	slices.Sort(assetKeys)

	assetRows := make([][]string, 0, len(assetKeys))
	for _, k := range assetKeys {
		a := manifest.Assets[k]
		hashPreview := a.SHA256
		if len(hashPreview) > 12 {
			hashPreview = hashPreview[:12]
		}
		assetRows = append(assetRows, []string{
			a.AssetPath,
			fmt.Sprintf("%d B", a.Size),
			hashPreview,
			a.FilePath,
		})
	}
	sections = append(sections, "Assets:", renderTable([]string{"Path", "Size", "SHA-256", "Source"}, assetRows))

	return strings.Join(sections, "\n")
}
