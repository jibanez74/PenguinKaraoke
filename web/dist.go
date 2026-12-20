package web

import (
	"embed"
	"io/fs"
)

// dist/.keep is committed so a fresh clone compiles before the front end is built.
//
//go:embed all:dist
var dist embed.FS

// Dist returns the built front end, rooted at dist/.
func Dist() fs.FS {
	sub, err := fs.Sub(dist, "dist")
	if err != nil {
		panic(err) // can't happen: the directory is embedded above
	}
	return sub
}
