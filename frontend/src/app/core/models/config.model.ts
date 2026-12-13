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
