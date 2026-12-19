# Database Engines

Bayan gives you one familiar workspace for **MySQL**, **MariaDB**, **PostgreSQL**, and **SQLite**, while adapting cleanly to each database's structure and tools.

## MySQL & MariaDB

- **Typical ports**: `3306` (MySQL), `3307` (MariaDB example preset)
- **Organization**: Database → Table / View / Routine / Trigger / Event
- **What you can do**:
  - Create and modify tables visually with a live SQL preview before saving
  - Browse views, triggers, stored routines, and scheduled events
  - Manage users and permissions (`GRANT` / `REVOKE`)
  - Monitor currently running queries, adjust server settings, and track server health and activity
  - Export tables or full databases to SQL, CSV, or JSON with optional `.gz` compression

## PostgreSQL

- **Typical port**: `5432`
- **Organization**: Database → Schema → Table / View / Function / Trigger
- **What you can do**:
  - Navigate multiple schemas effortlessly inside each database
  - Get schema-aware autocomplete in the SQL editor and inspect query execution plans
  - Import large SQL files reliably with built-in rollback protection for failed statements
  - View roles, permissions, and server status
  - Export and import data in SQL, CSV, and JSON formats

## SQLite

- **Location**: Local database file (no server or port needed)
- **Organization**: Database → Table / View / Trigger
- **What you can do**:
  - Pick local `.sqlite`, `.sqlite3`, or `.db` files directly from your computer in the desktop app
  - Modify table columns safely without losing existing data
  - Empty tables safely (since SQLite does not include a built-in truncate command, Bayan clears rows with `DELETE FROM` and optionally resets auto-increment counters)
  - Open files in read-only mode to inspect data without making accidental changes

### Keeping SQLite Safe on Shared Servers

When Bayan runs in server mode (`--mode=server`), users cannot browse arbitrary files on the server. Instead, you decide exactly which SQLite files are available:

1. List each approved SQLite database as a preset in `bayan.yaml`.
2. Limit allowed folders with `allowed_sqlite_dirs`.
3. Limit allowed filename patterns with `allowed_sqlite_patterns` (defaults to `*.sqlite`, `*.sqlite3`, and `*.db`).

```yaml
allowed_sqlite_dirs:
  - /var/lib/bayan/sqlite
allowed_sqlite_patterns:
  - "*.sqlite"
  - "*.sqlite3"
  - "*.db"

servers:
  - id: app-sqlite
    name: Sample SQLite DB
    engine: sqlite
    database: /var/lib/bayan/sqlite/sample.sqlite
    create_if_missing: false
    read_only: true
```

See [Configuration](/guide/configuration) and [Deployment & Security](/guide/deployment) for more options.
