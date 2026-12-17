export interface MaintenanceAction {
  id: string;
  label: string;
  description?: string;
  readOnly?: boolean;
}

export interface TableOpCapabilities {
  ignoreForeignKeys?: boolean;
  cascade?: boolean;
  restartIdentity?: boolean;
  ifExists?: boolean;
  supportsTruncate?: boolean;
}

export interface ExportOptionCapabilities {
  dropTable?: boolean;
  createIfNotExists?: boolean;
  createDatabase?: boolean;
  disableForeignKeys?: boolean;
  lockTables?: boolean;
  insertIgnore?: boolean;
  replaceInto?: boolean;
  completeInserts?: boolean;
  singleTransaction?: boolean;
  includeAutoInc?: boolean;
}

export interface Capabilities {
  engine: string;
  hierarchy: string;
  identifierQuote?: string;
  supportsUsers: boolean;
  supportsProcessList: boolean;
  supportsRoutines: boolean;
  supportsExplain: boolean;
  supportsShowDDL?: boolean;
  maintenanceActions?: MaintenanceAction[];
  tableOps?: TableOpCapabilities;
  exportOptions?: ExportOptionCapabilities;
}

export interface SessionInfo {
  id: string;
  connectionId?: string;
  serverId?: string;
  label: string;
  engine: string;
  host?: string;
  port?: number;
  socket?: string;
  username: string;
  database?: string;
  readOnly: boolean;
  sshEnabled?: boolean;
  capabilities: Capabilities;
  serverVersion: string;
}

export function savedConnectionPersistenceKey(connectionId: string): string {
  return `conn:${connectionId.trim()}`;
}

export function sessionPersistenceKey(sess: SessionInfo): string {
  if (sess.connectionId?.trim()) {
    return savedConnectionPersistenceKey(sess.connectionId);
  }
  if (sess.serverId?.trim()) {
    return `preset:${sess.serverId.trim()}:${sess.username.trim().toLowerCase()}`;
  }
  const target = sess.socket?.trim()
    ? `socket:${sess.socket.trim()}`
    : `${(sess.host ?? 'localhost').trim()}:${sess.port ?? 3306}`;
  return `adhoc:${(sess.engine || 'mysql').toLowerCase()}:${sess.username.trim().toLowerCase()}@${target.toLowerCase()}`;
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
