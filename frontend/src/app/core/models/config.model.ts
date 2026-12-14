export interface SSHPreset {
  host: string;
  port?: number;
  user?: string;
  hostKeyFingerprint?: string;
}

export interface ServerPreset {
  id: string;
  name: string;
  engine: 'mysql' | 'mariadb' | string;
  host?: string;
  port?: number;
  socket?: string;
  database?: string;
  tls?: string;
  readOnly?: boolean;
  ssh?: SSHPreset;
}

export interface AppConfig {
  mode: 'local' | 'server';
  readOnly: boolean;
  version: string;
  supportedEngines: string[];
  servers: ServerPreset[];
}

export interface HealthResponse {
  status: string;
  version: string;
}
