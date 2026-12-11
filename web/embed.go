// Package web embeds the built browser app (web/dist, made by `make web`).
package web

import (
	"embed"
	"io/fs"
)

//go:embed all:dist
var files embed.FS

// FS returns the app files rooted at the folder that holds index.html. It always works: before the first build the
// folder holds only a placeholder and the server shows a "not built yet" page.
func FS() (fs.FS, error) { return fs.Sub(files, "dist") }
