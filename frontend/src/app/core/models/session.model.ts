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
  truncateNote?: string;
}

export interface ExportOptionCapabilities {
  dropTable?: boolean;
  dropCascade?: boolean;
  createIfNotExists?: boolean;
  createSchema?: boolean;
  createDatabase?: boolean;
  disableForeignKeys?: boolean;
  lockTables?: boolean;
  insertIgnore?: boolean;
  replaceInto?: boolean;
  onConflictDoNothing?: boolean;
  copyData?: boolean;
  completeInserts?: boolean;
  singleTransaction?: boolean;
  includeAutoInc?: boolean;
  resetSequences?: boolean;
}

export interface Capabilities {
  engine: string;
  hierarchy: string;
  identifierQuote?: string;
  defaultPort?: number;
  supportsUsers: boolean;
  supportsProcessList: boolean;
  supportsRoutines: boolean;
  supportsExplain: boolean;
  supportsShowDDL?: boolean;
  supportsSchemas?: boolean;
  supportsMaterializedViews?: boolean;
  supportsUserHost?: boolean;
  ddlViewLabel?: string;
  systemDatabases?: string[];
  availablePrivileges?: string[];
  maintenanceActions?: MaintenanceAction[];
  databaseMaintenanceActions?: MaintenanceAction[];
  tableOps?: TableOpCapabilities;
  exportOptions?: ExportOptionCapabilities;
}

export function defaultPortForEngine(engine?: string): number {
  const norm = engine?.trim().toLowerCase();
  if (norm === 'postgres') return 5432;
  if (norm === 'sqlite') return 0;
  return 3306;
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
  if ((sess.engine || '').toLowerCase() === 'sqlite') {
    return `adhoc:sqlite:${(sess.database ?? ':memory:').trim()}`;
  }
  const target = sess.socket?.trim()
    ? `socket:${sess.socket.trim()}`
    : `${(sess.host ?? 'localhost').trim()}:${sess.port ?? defaultPortForEngine(sess.engine)}`;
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
  createIfMissing?: boolean;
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
