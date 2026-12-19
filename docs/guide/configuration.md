# Configuration

You can configure Bayan using a YAML file, environment variables, or command-line flags.

## Config File Location

Bayan looks for your configuration file in this order:

1. `--config` command-line flag
2. `BAYAN_CONFIG` environment variable
3. `./bayan.yaml`
4. `./bayan.yml`
5. Your user config folder:
   - **Linux**: `~/.config/bayan/bayan.yaml`
   - **macOS**: `~/Library/Application Support/bayan/bayan.yaml`
   - **Windows**: `%APPDATA%\bayan\bayan.yaml`

Environment variables override values in the YAML file, and command-line flags override both.

## Command-Line Flags

| Flag | Description |
| :--- | :--- |
| `--mode` | Run mode: `local` (default, your computer only at `127.0.0.1:8080`) or `server` (shared access at `0.0.0.0:8080`) |
| `--addr` | Address and port to listen on (e.g. `127.0.0.1:8080`) |
| `--config` | Path to your YAML config file |
| `--connections-file` | Path to the file where saved connections are stored |
| `--tls-cert` | Path to your HTTPS certificate file |
| `--tls-key` | Path to your HTTPS private key file |
| `--read-only` | Prevent edits across all connections |
| `--open` | Open your browser automatically on startup (local mode only) |
| `--version` | Show the Bayan version and exit |

## Environment Variables

| Variable | Description |
| :--- | :--- |
| `BAYAN_CONFIG` | Path to your YAML config file |
| `BAYAN_MODE` | `local` or `server` |
| `BAYAN_ADDR` | Address and port to listen on (e.g. `0.0.0.0:8080`) |
| `BAYAN_READ_ONLY` | `true` or `false` to prevent edits across all connections |
| `BAYAN_OPEN_BROWSER` | `true` or `false` to open your browser automatically in local mode |
| `BAYAN_CONNECTIONS_FILE` | Path to the file where saved connections are stored |
| `BAYAN_TLS_CERT` | Path to your HTTPS certificate file |
| `BAYAN_TLS_KEY` | Path to your HTTPS private key file |
| `BAYAN_ALLOWED_HOSTS` | Comma-separated list of database hosts users are allowed to connect to |
| `BAYAN_ALLOWED_SQLITE_DIRS` | Comma-separated folders allowed for SQLite presets |
| `BAYAN_ALLOWED_SQLITE_PATTERNS` | Comma-separated filename patterns allowed for SQLite presets |

## Example `bayan.yaml`

Copy `bayan.example.yaml` from the repository root as a starting point. Passwords are **never** stored in server presets — users enter them when signing in.

```yaml
# Mode: "local" (your computer only) or "server" (shared access)
mode: local
addr: 127.0.0.1:8080

# Restrict all connections to read-only access
read_only: false

# Open your browser automatically on startup (local mode only)
open_browser: false

# Optional direct HTTPS certificate and private key files
# tls_cert: /etc/bayan/server.crt
# tls_key: /etc/bayan/server.key

# Optional file path for saved connections (defaults to your user config folder in local mode)
# connections_file: ~/.config/bayan/connections.yaml

# Optional allowlist of database hosts users may connect to in server mode.
# Leave empty to allow any reachable host.
allowed_hosts: []
  # - 127.0.0.1
  # - db.internal.example

# SQLite restrictions for server mode (only pre-configured SQLite presets are allowed):
allowed_sqlite_dirs: []
  # - /var/lib/bayan/sqlite
allowed_sqlite_patterns:
  - "*.sqlite"
  - "*.sqlite3"
  - "*.db"

# Session & connection limits
session_ttl: 30m
max_open_conns: 10
max_idle_conns: 2

# Pre-configured server presets (passwords are entered at login, never stored here)
servers:
  - id: local-mysql
    name: Local MySQL 8
    engine: mysql
    host: 127.0.0.1
    port: 3306
    database: bayan_dev
    tls: preferred
    read_only: false

  - id: local-mariadb
    name: Local MariaDB 11
    engine: mariadb
    host: 127.0.0.1
    port: 3307
    database: bayan_dev
    tls: preferred
    read_only: false

  - id: local-postgres
    name: Local PostgreSQL 17
    engine: postgres
    host: 127.0.0.1
    port: 5432
    database: bayan_dev
    tls: preferred
    read_only: false

  # - id: prod-bastion
  #   name: Private Production Replica (via SSH)
  #   engine: mysql
  #   host: 10.0.1.25
  #   port: 3306
  #   tls: preferred
  #   read_only: true
  #   ssh:
  #     host: bastion.example.com
  #     port: 22
  #     user: deploy
  #     private_key_path: ~/.ssh/id_ed25519
  #     use_agent: false
  #     host_key_fingerprint: SHA256:xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
```

## Saved Connections & Passwords

- In **local mode**, your saved connections are kept in `connections.yaml` inside your user config folder (or wherever `connections_file` / `--connections-file` points).
- Passwords can be saved in your system password manager (under `bayan`) whenever one is available.
- In **server mode**, saved connection entries stay in each user's browser unless you explicitly set a `connections_file`.
