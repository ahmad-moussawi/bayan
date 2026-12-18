# Bayan

A modern, cross-platform **phpMyAdmin** alternative built with an **Angular** frontend and a single-binary **Go** backend (`CGO_ENABLED=0`).

## Features

- **Dual Hosting Modes**: `--mode=local` (loopback `127.0.0.1` with DNS rebinding guard and optional `--open`) and `--mode=server` (multi-user Linux hosting with `allowed_hosts` SSRF allowlist, login rate limiting, `HttpOnly; SameSite=Strict` cookies, and CSRF tokens).
- **Schema & Data Browser**: Collapsible `@angular/aria/tree` explorer, paginated/sorted/filtered table grid, inline cell inspector/editor, row insert/delete, visual `CREATE TABLE` / `ALTER TABLE` designer with live SQL preview, and views/triggers/routines/events viewer.
- **SQL IDE**: CodeMirror 6 (`@codemirror/lang-sql`) with MySQL/MariaDB syntax highlighting and live schema autocomplete, multi-statement runner, `KILL QUERY` cancellation, `EXPLAIN` plan + JSON viewer, query history, saved snippets, and `Cmd/Ctrl+K` quick search.
- **Streaming Import & Export**: Row-by-row streamed SQL dumps, CSV, and JSON (optional `.gz`), plus multipart SSE-progress `.sql` / `.sql.gz` / `.csv` import.
- **Administration & SSH Tunneling**: Pure-Go SSH bastion tunneling (password or PEM private key + optional SHA256 host key fingerprint pinning), user/privilege manager (`GRANT`/`REVOKE`), live `SHOW FULL PROCESSLIST`, server variables editor, and real-time status/QPS metrics.

---

## Hosting Modes

| Flag / Env | Local Mode (`--mode=local`) | Server Mode (`--mode=server`) |
| :--- | :--- | :--- |
| Default bind address | `127.0.0.1:8080` | `0.0.0.0:8080` |
| DNS rebinding protection | Rejects non-loopback `Host` headers (`403`) | Allows configured/proxy hostnames |
| Browser auto-open (`--open`) | Supported (`open` / `xdg-open` / `rundll32`) | Ignored |
| Config env overrides | `BAYAN_MODE`, `BAYAN_ADDR`, `BAYAN_READ_ONLY`, `BAYAN_OPEN_BROWSER`, `BAYAN_ALLOWED_HOSTS`, `BAYAN_CONFIG` | Same |

Copy [bayan.example.yaml](bayan.example.yaml) to `bayan.yaml` (or `~/.config/bayan/bayan.yaml` on Linux, `%APPDATA%\bayan\bayan.yaml` on Windows, `~/Library/Application Support/bayan/bayan.yaml` on macOS) to define server presets.

---

## Development

```bash
# Terminal 1: Go API server
make dev-backend

# Terminal 2: Angular dev server (proxies /api -> 127.0.0.1:8080)
make dev-frontend
```

Optional test databases (MySQL 8.4 on `127.0.0.1:3306`, MariaDB 11.4 on `127.0.0.1:3307`):

```bash
docker compose up -d
```

---

## Building, Releases, & Deployment

- **Single binary (current OS)**: `make build` → `./bin/bayan --mode=local`
- **Cross-compile (`CGO_ENABLED=0`)**: `make build-all` → builds `linux/amd64`, `linux/arm64`, `windows/amd64`, `darwin/arm64`, and `darwin/amd64` into `bin/`.
- **GoReleaser**: [.goreleaser.yaml](.goreleaser.yaml) produces archives, checksums, `.deb`, and `.rpm` packages.
- **Linux systemd + Reverse Proxy**: See [deploy/systemd/bayan.service](deploy/systemd/bayan.service), [deploy/nginx/bayan.conf.example](deploy/nginx/bayan.conf.example), and [deploy/caddy/Caddyfile.example](deploy/caddy/Caddyfile.example).
- **Windows Service**: See [deploy/windows/install-service.ps1](deploy/windows/install-service.ps1).
- **Docker**:
  ```bash
  docker build -t bayan:local .
  docker run --rm -p 8080:8080 bayan:local
  ```
