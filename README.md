# WooDB

A modern, cross-platform **phpMyAdmin** alternative built with an **Angular** frontend and a single-binary **Go** backend (`CGO_ENABLED=0`).

- **Engines**: MySQL & MariaDB (v1), designed behind a `db.Driver` interface for PostgreSQL and SQLite later.
- **Platforms**: Linux (primary server target), Windows, and macOS via zero-CGO static binaries with the Angular SPA embedded via `go:embed`.
- **Frontend**: Angular (Signals, `OnPush`), Tailwind CSS v4, `@angular/aria`, `@angular/cdk`, and CodeMirror 6 (`@codemirror/lang-sql`).

---

## Hosting Modes

WooDB supports both **local** and **server** modes from the same binary:

| Flag / Env | Local Mode (`--mode=local`) | Server Mode (`--mode=server`) |
| :--- | :--- | :--- |
| Default bind address | `127.0.0.1:8080` | `0.0.0.0:8080` |
| DNS rebinding protection | Rejects non-loopback `Host` headers (`403`) | Allows configured/proxy hostnames |
| Browser auto-open (`--open`) | Supported (`open` / `xdg-open` / `rundll32`) | Ignored |
| Config env overrides | `WOODB_MODE`, `WOODB_ADDR`, `WOODB_READ_ONLY`, `WOODB_OPEN_BROWSER`, `WOODB_ALLOWED_HOSTS`, `WOODB_CONFIG` | Same |

Copy `woodb.example.yaml` to `woodb.yaml` (or `~/.config/woodb/woodb.yaml` on Linux, `%APPDATA%\woodb\woodb.yaml` on Windows, `~/Library/Application Support/woodb/woodb.yaml` on macOS) to define server presets.

---

## Development

Run the Go backend and Angular dev server in two terminals (`frontend/proxy.conf.json` forwards `/api/*` to `http://127.0.0.1:8080`):

```bash
# Terminal 1: Go API server
make dev-backend

# Terminal 2: Angular dev server
make dev-frontend
```

Optional test databases (MySQL 8.4 on `127.0.0.1:3306`, MariaDB 11.4 on `127.0.0.1:3307`):

```bash
docker compose up -d
```

---

## Building & Cross-Compilation

Build the embedded single binary for the current OS (`bin/woodb`):

```bash
make build
./bin/woodb --mode=local --addr=127.0.0.1:8080
```

Cross-compile static `CGO_ENABLED=0` binaries for Linux (`amd64`, `arm64`), Windows (`amd64`), and macOS (`arm64`, `amd64`):

```bash
make build-all
```

Run tests and frontend build check:

```bash
make test
```

### Docker

```bash
docker build -t woodb:local .
docker run --rm -p 8080:8080 woodb:local
```
