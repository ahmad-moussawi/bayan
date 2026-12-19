# Getting Started

**Bayan** is a fast, clean database studio for **MySQL**, **MariaDB**, **PostgreSQL**, and **SQLite**. Run it as a native desktop app on your own machine, or self-host it so your whole team can manage databases right from the browser.

## Ways to Run Bayan

### 1. Desktop App

Download the latest native desktop app for **macOS**, **Windows**, or **Linux** directly from GitHub Releases:

<DownloadButtons />

Desktop builds include built-in file pickers when importing, exporting, or opening local SQLite database files. If you want to build the desktop app yourself, see [Build from Source](/guide/development).

### 2. Self-Hosted Web App

Prefer running Bayan in a browser or on a shared server? Download the standalone executable for **macOS**, **Linux**, or **Windows** — or `.deb` and `.rpm` packages for Linux servers — from [GitHub Releases](https://github.com/ahmad-moussawi/bayan/releases/latest).

No extra runtime or database is required. By default, local mode listens only on your own computer (`127.0.0.1:8080`), and server mode lets your team connect over the network.

### 3. Docker

For containerized hosting, use the published image `ghcr.io/ahmad-moussawi/bayan:latest` and see [Deployment & Security](/guide/deployment#docker) for setup details.

## Connecting to Your First Database

1. Open Bayan (either the desktop app or `http://127.0.0.1:8080` in your browser).
2. Open the **Connections** modal (`Cmd/Ctrl + Shift + K` or **File → Connections**).
3. Pick your database engine:
   - **MySQL, MariaDB, or PostgreSQL**: enter the host, port, username, password, optional default database, encryption setting, and SSH jump host if needed.
   - **SQLite**: choose or enter the path to your `.sqlite`, `.sqlite3`, or `.db` file.
4. Click **Connect** to explore your tables and start querying.

> [!TIP]
> In local mode, your saved connections are kept in a `connections.yaml` file in your user config folder without plaintext passwords. When your system password manager is available, Bayan can store your database passwords there securely.

## Next Steps

- See what each database supports in [Database Engines](/guide/engines).
- Explore editing, importing, and shortcuts in [Features & Shortcuts](/guide/features).
- Set up presets and defaults in [Configuration](/guide/configuration).
- Share Bayan safely with your team in [Deployment & Security](/guide/deployment).
