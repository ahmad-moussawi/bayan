---
layout: home

hero:
  name: Bayan
  text: Modern SQL IDE & Database Studio
  tagline: A fast, intuitive database studio for MySQL, MariaDB, PostgreSQL, and SQLite. Use it as a native desktop app or self-host it for your team.
  image:
    src: /logo.png
    alt: Bayan
  actions:
    - theme: brand
      text: Get Started
      link: /guide/getting-started
    - theme: alt
      text: Configuration
      link: /guide/configuration
    - theme: alt
      text: Deployment
      link: /guide/deployment

features:
  - icon: 🗄️
    title: All Your SQL Databases
    details: MySQL, MariaDB, PostgreSQL (with multi-schema browsing), and local SQLite files in one unified workspace.
  - icon: ⚡
    title: Desktop App or Web Server
    details: Run natively on macOS, Windows, and Linux, or drop one lightweight file onto any server with no dependencies to install.
  - icon: 🧱
    title: Spreadsheet-Fast Data Editing
    details: Browse, sort, and filter large tables smoothly, inspect full rows side by side, edit cells inline, and design tables visually.
  - icon: 🧑‍💻
    title: Smart SQL Editor
    details: Write queries faster with live table and column autocomplete, run multiple statements, cancel runaway queries, inspect query plans, and reuse saved snippets.
  - icon: 🔁
    title: Large Imports & Exports
    details: Export tables or full databases to SQL, CSV, or JSON (with optional compression), and import large files with live progress tracking and pause/resume.
  - icon: 🔐
    title: Built for Production & Teams
    details: Connect through SSH jump hosts, lock production connections to read-only, restrict allowed database hosts, and monitor active queries and users.
---

## Quick Start

::: code-group

```bash [Command Line]
./bayan --mode=local --open
```

```bash [Docker]
docker build -t bayan:local .
docker run --rm -p 8080:8080 bayan:local
```

```bash [Build from Source]
make build
./bin/bayan --mode=local --open
```

:::

For desktop installers and step-by-step setup, see [Getting Started](/guide/getting-started).

## Supported Engines

| Engine | Organization | Highlights |
| :--- | :--- | :--- |
| **MySQL 8+** | Database → Table | Visual table editor, live active queries, user access controls, settings editor, and server health stats |
| **MariaDB 11+** | Database → Table | Full browsing and editing for tables, views, triggers, stored routines, and scheduled events |
| **PostgreSQL 17+** | Database → Schema → Table | Multi-schema browsing, query execution plans, reliable large SQL imports, and role permissions |
| **SQLite** | Database → Table | Local file picker, safe schema edits, read-only browsing, and controlled access for shared servers |
