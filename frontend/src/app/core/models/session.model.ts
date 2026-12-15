export interface Capabilities {
  engine: string;
  hierarchy: string;
  supportsUsers: boolean;
  supportsProcessList: boolean;
  supportsRoutines: boolean;
  supportsExplain: boolean;
}

export interface SessionInfo {
  label: string;
  engine: string;
  host?: string;
  port?: number;
  socket?: string;
  username: string;
  database?: string;
  readOnly: boolean;
  capabilities: Capabilities;
  serverVersion: string;
}

export interface SSHLoginConfig {
  enabled: boolean;
  host?: string;
  port?: number;
  user?: string;
  password?: string;
  privateKey?: string;
  privateKeyPath?: string;
  passphrase?: string;
  useAgent?: boolean;
  hostKeyFingerprint?: string;
}

export interface LoginRequest {
  connectionId?: string;
  label?: string;
  serverId?: string;
  engine?: string;
  host?: string;
  port?: number;
  socket?: string;
  username: string;
  password: string;
  database?: string;
  tls?: string;
  readOnly?: boolean;
  ssh?: SSHLoginConfig;
}

export interface TestConnectionResponse {
  ok: boolean;
  engine: string;
  serverVersion: string;
  latencyMs: number;
}

export interface AuthResponse {
  connected: boolean;
  session?: SessionInfo;
  csrfToken?: string;
}
