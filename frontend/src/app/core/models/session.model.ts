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

export interface LoginRequest {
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
}

export interface AuthResponse {
  connected: boolean;
  session?: SessionInfo;
  csrfToken?: string;
}
