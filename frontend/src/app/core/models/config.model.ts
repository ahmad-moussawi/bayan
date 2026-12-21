export interface SSHPreset {
  host: string;
  port?: number;
  user?: string;
  privateKeyPath?: string;
  useAgent?: boolean;
  hostKeyFingerprint?: string;
}

export interface LocalSSHKey {
  name: string;
  path: string;
  displayPath: string;
}

export interface LocalSSHConfigHost {
  alias: string;
  hostName?: string;
  port?: number;
  user?: string;
  identityFile?: string;
}

export interface LocalSSHInfo {
  sshDir: string;
  agentAvailable: boolean;
  keys: LocalSSHKey[];
  hosts: LocalSSHConfigHost[];
}

export interface ServerPreset {
  id: string;
  name: string;
  engine: 'mysql' | 'mariadb' | 'postgres' | 'sqlite' | string;
  host?: string;
  port?: number;
  socket?: string;
  database?: string;
  createIfMissing?: boolean;
  tls?: string;
  readOnly?: boolean;
  ssh?: SSHPreset;
}

export interface AppConfig {
  mode: 'local' | 'server';
  readOnly: boolean;
  version: string;
  commit?: string;
  buildDate?: string;
  desktop?: boolean;
  devApiEnabled?: boolean;
  connectionsStorage?: 'file' | 'browser';
  keychainAvailable?: boolean;
  supportedEngines: string[];
  servers: ServerPreset[];
}

export interface HealthResponse {
  status: string;
  version: string;
  commit?: string;
}
