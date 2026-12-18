package web

import (
	"embed"
	"errors"
	"io/fs"
	"net/http"
	"path"
	"strings"
)

const placeholderHTML = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Bayan</title></head><body><p>Bayan frontend not built. Run <code>make build-frontend</code>.</p></body></html>`

//go:embed all:dist
var embeddedFS embed.FS

// DistFS returns the embedded frontend build filesystem rooted at dist.
func DistFS() fs.FS {
	sub, err := fs.Sub(embeddedFS, "dist")
	if err != nil {
		panic("web: missing embedded dist directory: " + err.Error())
	}
	return sub
}

// SPAHandler serves the embedded Angular single-page application, falling back
// to index.html for client-side routes.
func SPAHandler() http.Handler {
	sub := DistFS()

	fileServer := http.FileServer(http.FS(sub))

	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet && r.Method != http.MethodHead {
			http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
			return
		}

		cleanPath := path.Clean("/" + r.URL.Path)
		relPath := strings.TrimPrefix(cleanPath, "/")
		if relPath == "" {
			serveIndex(w, sub)
			return
		}

		if info, statErr := fs.Stat(sub, relPath); statErr == nil && !info.IsDir() {
			if isImmutableAsset(relPath) {
				w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
			} else if relPath == "index.html" {
				w.Header().Set("Cache-Control", "no-cache")
			}
			fileServer.ServeHTTP(w, r)
			return
		}

		// SPA fallback for client-side routes (e.g. /tables/users).
		serveIndex(w, sub)
	})
}

func serveIndex(w http.ResponseWriter, fsys fs.FS) {
	data, err := fs.ReadFile(fsys, "index.html")
	if err != nil {
		if errors.Is(err, fs.ErrNotExist) {
			data = []byte(placeholderHTML)
		} else {
			http.Error(w, "frontend assets unavailable", http.StatusInternalServerError)
			return
		}
	}
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.Header().Set("Cache-Control", "no-cache")
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(data)
}

func isImmutableAsset(relPath string) bool {
	ext := path.Ext(relPath)
	switch ext {
	case ".js", ".css", ".woff2", ".woff", ".ttf", ".svg", ".png":
		// Angular hashes filenames with -[A-Z0-9]{8} or .[a-f0-9]
		return strings.Contains(path.Base(relPath), "-")
	default:
		return false
	}
}
