# Getting Started

**Bayan** is a fast, clean database studio for **MySQL**, **MariaDB**, **PostgreSQL**, and **SQLite**. Run it as a native desktop app on your own machine, or self-host it so your whole team can manage databases right from the browser.

## Ways to Run Bayan

### 1. Desktop App

Install Bayan on **macOS**, **Windows**, or **Linux** for a native desktop experience with built-in file pickers when importing, exporting, or opening local SQLite database files.

If you want to package the desktop app yourself from source, see [Build from Source](/guide/development).

### 2. Self-Hosted Web App

Bayan runs as a single lightweight program with no extra runtime or database required — download it, start it, and open your browser:

```bash
./bayan --mode=local --open
```

In local mode, Bayan only accepts connections from your own computer (`127.0.0.1:8080`) and opens your browser automatically when `--open` is passed.

### 3. Docker

Run Bayan in a container for quick evaluation or team hosting:

```bash
docker build -t bayan:local .
docker run --rm -p 8080:8080 bayan:local
```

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
