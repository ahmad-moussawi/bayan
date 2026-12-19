# Build from Source

Use this guide if you want to build Bayan yourself, run it in development, or contribute changes.

## Repository Layout

```text
.
├── backend/    # Server, database connectors, and embedded web app
├── frontend/   # Web interface and SQL editor
├── desktop/    # Native desktop app wrapper
├── docs/       # This documentation website
├── deploy/     # Example service and reverse-proxy templates
└── .github/    # Automated checks, releases, and docs publishing
```

## Local Development

Start optional local test databases (MySQL 8.4 on `127.0.0.1:3306`, MariaDB 11.4 on `127.0.0.1:3307`, PostgreSQL 17 on `127.0.0.1:5432`):

```bash
docker compose up -d
```

Run the parts you need:

```bash
# API server (127.0.0.1:8080)
make dev-backend

# Web interface (proxies /api -> 127.0.0.1:8080)
make dev-frontend

# Desktop app (live reload)
make dev-desktop

# Documentation site
make dev-docs
```

## Running Tests

### Backend Unit Tests

```bash
cd backend
go vet ./...
go test -race -count=1 ./...
```

### Frontend Unit Tests

```bash
cd frontend
npm test -- --watch=false
```

### Integration Tests

MySQL / MariaDB (requires a running database instance):

```bash
cd backend
BAYAN_INTEGRATION_ENGINE=mysql \
BAYAN_INTEGRATION_HOST=127.0.0.1 \
BAYAN_INTEGRATION_PORT=3306 \
BAYAN_INTEGRATION_USER=root \
BAYAN_INTEGRATION_PASS=bayan \
go test -tags=integration -race -count=1 -v ./internal/db/mysql/...
```

PostgreSQL:

```bash
cd backend
BAYAN_INTEGRATION_PG_HOST=127.0.0.1 \
BAYAN_INTEGRATION_PG_PORT=5432 \
BAYAN_INTEGRATION_PG_USER=postgres \
BAYAN_INTEGRATION_PG_PASS=bayan \
BAYAN_INTEGRATION_PG_DB=bayan_dev \
go test -tags=integration -race -count=1 -v ./internal/db/postgres/...
```

## Building & Releasing

```bash
# Current OS executable -> ./bin/bayan
make build

# Build for Linux, Windows, and macOS -> ./bin/bayan-*
make build-all

# Desktop app
make build-desktop

# Documentation site -> ./docs/.vitepress/dist
make build-docs
```

Tagged pushes (`v*`) build releases, container images, and desktop installers for Linux, Windows, and macOS automatically. Pushes to `main` publish this documentation site to GitHub Pages.
