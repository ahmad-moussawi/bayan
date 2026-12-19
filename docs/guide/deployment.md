# Deployment & Security

Use Bayan privately on your own computer in **local mode**, or host it for your entire team in **server mode** using the same app.

## Local Mode vs. Server Mode

| Behavior | Local Mode (`--mode=local`) | Server Mode (`--mode=server`) |
| :--- | :--- | :--- |
| Who can access it | Your own computer (`127.0.0.1:8080`) | Anyone who can reach the server (`0.0.0.0:8080`) |
| Host protection | Blocks unexpected external hostnames automatically | Allows your configured domain or reverse proxy |
| Auto-open browser (`--open`) | Supported | Ignored |
| Database host allowlist (`allowed_hosts`) | Optional | Recommended for shared servers |
| SQLite files | Open any local file or preset | Restricted to approved presets and folders |

## Built-In Safety Features

- **Protected Sessions**: Sessions are isolated and protected against forged or stale cross-site requests.
- **Direct HTTPS**: Point Bayan at your certificate and private key (`--tls-cert` and `--tls-key`, or `BAYAN_TLS_CERT` / `BAYAN_TLS_KEY`) to serve encrypted traffic directly without extra software.
- **Approved Database Hosts**: Use `allowed_hosts` in server mode to control exactly which database servers users can reach.
- **Controlled SQLite Access**: Use `allowed_sqlite_dirs` and `allowed_sqlite_patterns` to keep shared servers limited to approved database files.
- **Verified SSH Tunnels**: Pin your SSH jump host's SHA256 fingerprint in presets to verify server identity.
- **Read-Only Protection**: Lock down Bayan globally with `--read-only` or protect individual databases with `read_only: true`.

## Docker

Run Bayan in a lightweight container serving on port `8080`:

```bash
docker build -t bayan:local .
docker run --rm -p 8080:8080 bayan:local
```

To pass your own configuration file:

```bash
docker run --rm -p 8080:8080 \
  -v "$(pwd)/bayan.yaml:/etc/bayan/bayan.yaml:ro" \
  bayan:local --mode=server --config=/etc/bayan/bayan.yaml
```

## Linux Background Service

A ready-to-use service file is included at `deploy/systemd/bayan.service`:

```ini
[Unit]
Description=Bayan Web Database Administration Server
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=bayan
Group=bayan
ExecStart=/usr/local/bin/bayan --mode=server --config=/etc/bayan/bayan.yaml
Restart=on-failure
RestartSec=5s

# Hardening
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=strict
ProtectHome=true
ReadOnlyPaths=/etc/bayan
CapabilityBoundingSet=
AmbientCapabilities=
LockPersonality=true
RestrictRealtime=true

[Install]
WantedBy=multi-user.target
```

## Reverse Proxy

To keep live import progress and large streaming downloads responsive, disable buffering in your reverse proxy.

### Nginx (`deploy/nginx/bayan.conf.example`)

```nginx
server {
    listen 443 ssl http2;
    server_name dbadmin.example.com;

    # Allow large SQL / CSV imports
    client_max_body_size 512M;

    location / {
        proxy_pass http://127.0.0.1:8080;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;

        # Required for live import progress and large downloads
        proxy_buffering off;
        proxy_request_buffering off;
        proxy_read_timeout 600s;
    }
}
```

### Caddy (`deploy/caddy/Caddyfile.example`)

```txt
dbadmin.example.com {
    reverse_proxy 127.0.0.1:8080 {
        flush_interval -1
    }
}
```

## Windows Service

To run Bayan automatically in the background on Windows, run `deploy/windows/install-service.ps1` from an Administrator PowerShell prompt:

```powershell
.\deploy\windows\install-service.ps1 -Action Install `
  -BinaryPath "C:\Program Files\Bayan\bayan.exe" `
  -ConfigPath "C:\ProgramData\Bayan\bayan.yaml"
```

Pass `-Action Uninstall` to stop and remove the service.
