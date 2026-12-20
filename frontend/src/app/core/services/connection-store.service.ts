import { HttpClient } from '@angular/common/http';
import { Injectable, computed, effect, inject, signal, untracked } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { LocalSSHInfo } from '../models/config.model';
import {
  LoginRequest,
  defaultPortForEngine,
  savedConnectionPersistenceKey,
} from '../models/session.model';
import { ConfigService } from './config.service';
import { removePersistedConnectionDatabases } from './schema-store.service';
import { removePersistedWorkspace } from './workspace.service';

export type ConnectionColor = 'slate' | 'emerald' | 'blue' | 'amber' | 'rose' | 'purple';
export type SSHAuthMethod = 'key_file' | 'agent' | 'key' | 'password';

export const CONNECTION_COLORS: readonly ConnectionColor[] = [
  'blue',
  'emerald',
  'amber',
  'rose',
  'purple',
  'slate',
];

export const CONNECTION_COLOR_CLASSES: Record<ConnectionColor, string> = {
  slate: 'bg-slate-400',
  emerald: 'bg-emerald-500',
  blue: 'bg-blue-500',
  amber: 'bg-amber-500',
  rose: 'bg-rose-500',
  purple: 'bg-purple-500',
};

export interface SavedSSHConfig {
  enabled: boolean;
  host?: string;
  port?: number;
  user?: string;
  authMethod?: SSHAuthMethod;
  privateKeyPath?: string;
  rememberSecret?: boolean;
  hasSavedSecret?: boolean;
  secret?: string;
  hostKeyFingerprint?: string;
}

export interface SavedConnection {
  id: string;
  name: string;
  color: ConnectionColor;
  engine: 'mysql' | 'mariadb' | 'postgres' | 'sqlite' | string;
  transport: 'tcp' | 'socket' | 'file';
  host?: string;
  port?: number;
  socket?: string;
  username: string;
  password?: string;
  rememberPassword?: boolean;
  hasSavedPassword?: boolean;
  database?: string;
  createIfMissing?: boolean;
  tls?: string;
  readOnly?: boolean;
  ssh?: SavedSSHConfig;
  createdAt: string;
  updatedAt: string;
  lastUsedAt?: string;
}

export type SaveConnectionInput = Omit<SavedConnection, 'id' | 'createdAt' | 'updatedAt'> & {
  id?: string;
};

export interface RuntimeConnectionSecrets {
  password?: string;
  sshPassword?: string;
  sshPrivateKey?: string;
  sshPassphrase?: string;
}

interface ConnectionsListResponse {
  storage: 'file' | 'browser';
  path?: string;
  connections: SavedConnection[];
}

const STORAGE_KEY = 'bayan:connections:v1';
const ACTIVE_CONNECTION_KEY = 'bayan:active-connection-id';
const MIGRATED_KEY = 'bayan:connections-migrated-v1';

function createConnectionId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `conn-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function normalizeSSHAuthMethod(method: unknown, privateKeyPath?: string): SSHAuthMethod {
  if (method === 'key_file' || method === 'agent' || method === 'key' || method === 'password') {
    return method;
  }
  if (privateKeyPath?.trim()) {
    return 'key_file';
  }
  return 'key';
}

function sanitizeSSH(
  ssh: SavedSSHConfig | undefined,
  keepTransientSecret = false
): SavedSSHConfig | undefined {
  if (!ssh?.enabled) {
    return undefined;
  }
  const privateKeyPath = ssh.privateKeyPath?.trim() || undefined;
  const rememberSecret = ssh.rememberSecret === true;
  return {
    enabled: true,
    host: ssh.host?.trim() || undefined,
    port: ssh.port && Number(ssh.port) > 0 ? Number(ssh.port) : 22,
    user: ssh.user?.trim() || undefined,
    authMethod: normalizeSSHAuthMethod(ssh.authMethod, privateKeyPath),
    privateKeyPath,
    rememberSecret,
    hasSavedSecret: ssh.hasSavedSecret === true,
    secret: keepTransientSecret && rememberSecret && ssh.secret ? ssh.secret : undefined,
    hostKeyFingerprint: ssh.hostKeyFingerprint?.trim() || undefined,
  };
}

function sanitizeConnection(raw: SavedConnection, keepTransientSecrets = false): SavedConnection {
  const remember = raw.rememberPassword === true;
  const color: ConnectionColor = CONNECTION_COLORS.includes(raw.color) ? raw.color : 'blue';
  const engine = (raw.engine || 'mysql').toLowerCase();
  if (engine === 'sqlite') {
    const dbPath = raw.database?.trim() || '';
    const defaultName = dbPath ? dbPath.split(/[\\/]/).pop() || dbPath : 'SQLite Database';
    return {
      id: raw.id || createConnectionId(),
      name: raw.name?.trim() || defaultName,
      color,
      engine: 'sqlite',
      transport: 'file',
      username: '',
      database: dbPath || undefined,
      createIfMissing: raw.createIfMissing === true && raw.readOnly !== true,
      readOnly: raw.readOnly === true,
      createdAt: raw.createdAt || new Date().toISOString(),
      updatedAt: raw.updatedAt || new Date().toISOString(),
      lastUsedAt: raw.lastUsedAt,
    };
  }
  const transport = raw.transport === 'socket' ? 'socket' : 'tcp';
  return {
    id: raw.id || createConnectionId(),
    name: raw.name.trim() || 'Untitled Connection',
    color,
    engine,
    transport,
    host: transport === 'tcp' ? (raw.host?.trim() || '127.0.0.1') : undefined,
    port: transport === 'tcp' ? Number(raw.port) || defaultPortForEngine(raw.engine) : undefined,
    socket: transport === 'socket' ? raw.socket?.trim() || '' : undefined,
    username: raw.username.trim(),
    password: remember ? (raw.password ?? '') : undefined,
    rememberPassword: remember,
    hasSavedPassword: raw.hasSavedPassword === true,
    database: raw.database?.trim() || undefined,
    tls: raw.tls || 'preferred',
    readOnly: raw.readOnly === true,
    ssh: sanitizeSSH(raw.ssh, keepTransientSecrets),
    createdAt: raw.createdAt || new Date().toISOString(),
    updatedAt: raw.updatedAt || new Date().toISOString(),
    lastUsedAt: raw.lastUsedAt,
  };
}

export function buildLoginRequest(
  conn: SavedConnection,
  runtimeSecrets: RuntimeConnectionSecrets = {}
): LoginRequest {
  const method = conn.ssh?.enabled
    ? normalizeSSHAuthMethod(conn.ssh.authMethod, conn.ssh.privateKeyPath)
    : undefined;

  const ssh = conn.ssh?.enabled
    ? {
        enabled: true,
        host: conn.ssh.host,
        port: Number(conn.ssh.port) || 22,
        user: conn.ssh.user,
        password: method === 'password' ? runtimeSecrets.sshPassword : undefined,
        privateKey: method === 'key' ? runtimeSecrets.sshPrivateKey : undefined,
        privateKeyPath:
          method === 'key_file' ? conn.ssh.privateKeyPath?.trim() || undefined : undefined,
        passphrase:
          (method === 'key' || method === 'key_file') && runtimeSecrets.sshPassphrase
            ? runtimeSecrets.sshPassphrase
            : undefined,
        useAgent: method === 'agent' ? true : undefined,
        hostKeyFingerprint: conn.ssh.hostKeyFingerprint || undefined,
      }
    : undefined;

  if ((conn.engine || '').toLowerCase() === 'sqlite') {
    return {
      connectionId: conn.id && conn.id !== 'draft' ? conn.id : undefined,
      label: conn.name,
      engine: 'sqlite',
      username: '',
      password: '',
      database: conn.database?.trim() || undefined,
      createIfMissing: conn.createIfMissing === true && conn.readOnly !== true,
      readOnly: conn.readOnly === true,
    };
  }

  return {
    connectionId: conn.id && conn.id !== 'draft' ? conn.id : undefined,
    label: conn.name,
    engine: conn.engine || 'mysql',
    host: conn.transport === 'tcp' ? conn.host || '127.0.0.1' : undefined,
    port: conn.transport === 'tcp' ? Number(conn.port) || defaultPortForEngine(conn.engine) : undefined,
    socket: conn.transport === 'socket' ? conn.socket : undefined,
    username: conn.username,
    password: runtimeSecrets.password ?? (conn.rememberPassword ? (conn.password ?? '') : ''),
    database: conn.database || undefined,
    tls: conn.tls || 'preferred',
    readOnly: conn.readOnly === true,
    ssh,
  };
}

function readStoredConnections(): SavedConnection[] {
  try {
    const raw = globalThis.localStorage?.getItem(STORAGE_KEY);
    if (!raw) {
      return [];
    }
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      return [];
    }
    return parsed
      .filter((item): item is SavedConnection => typeof item === 'object' && item !== null)
      .map((item) => sanitizeConnection(item));
  } catch {
    return [];
  }
}

function writeStoredConnections(list: SavedConnection[]): void {
  try {
    globalThis.localStorage?.setItem(STORAGE_KEY, JSON.stringify(list));
  } catch {
    // Ignore storage quota or private browsing errors.
  }
}

function readStoredActiveId(): string | null {
  try {
    return globalThis.localStorage?.getItem(ACTIVE_CONNECTION_KEY) || null;
  } catch {
    return null;
  }
}

function writeStoredActiveId(id: string | null): void {
  try {
    if (id) {
      globalThis.localStorage?.setItem(ACTIVE_CONNECTION_KEY, id);
    } else {
      globalThis.localStorage?.removeItem(ACTIVE_CONNECTION_KEY);
    }
  } catch {
    // Ignore storage errors.
  }
}

function hasMigratedToFile(): boolean {
  try {
    return globalThis.localStorage?.getItem(MIGRATED_KEY) === '1';
  } catch {
    return true;
  }
}

function markMigratedToFile(): void {
  try {
    globalThis.localStorage?.setItem(MIGRATED_KEY, '1');
  } catch {
    // Ignore storage errors.
  }
}

@Injectable({ providedIn: 'root' })
export class ConnectionStoreService {
  private readonly http = inject(HttpClient, { optional: true });
  private readonly configService = inject(ConfigService, { optional: true });

  readonly connections = signal<SavedConnection[]>(readStoredConnections());
  readonly activeConnectionId = signal<string | null>(readStoredActiveId());
  readonly managerOpenSeq = signal(0);
  readonly managerTargetId = signal<string | null>(null);
  readonly connectionsFilePath = signal<string | null>(null);
  readonly localSSH = signal<LocalSSHInfo | null>(null);

  readonly storageMode = computed<'file' | 'browser'>(() => {
    const cfg = this.configService?.config();
    if (cfg?.connectionsStorage) {
      return cfg.connectionsStorage;
    }
    return cfg?.mode === 'local' ? 'file' : 'browser';
  });

  readonly keychainAvailable = computed<boolean>(
    () =>
      this.configService?.config()?.mode === 'local' &&
      this.configService?.config()?.keychainAvailable === true
  );

  private initializedForConfig = false;

  constructor() {
    effect(() => {
      const cfg = this.configService?.config();
      if (!cfg || !this.http || this.initializedForConfig) {
        return;
      }
      this.initializedForConfig = true;
      untracked(() => {
        if (this.storageMode() === 'file') {
          void this.loadFromServer();
        }
        if (cfg.mode === 'local') {
          void this.loadLocalSSH();
        }
      });
    });
  }

  requestOpenManager(targetId?: string): void {
    this.managerTargetId.set(targetId ?? null);
    this.managerOpenSeq.update((n) => n + 1);
  }

  getById(id: string): SavedConnection | undefined {
    return this.connections().find((c) => c.id === id);
  }

  setActiveConnectionId(id: string | null): void {
    this.activeConnectionId.set(id);
    writeStoredActiveId(id);
  }

  async loadLocalSSH(): Promise<LocalSSHInfo | null> {
    if (!this.http || this.configService?.config()?.mode !== 'local') {
      return null;
    }
    try {
      const info = await firstValueFrom(this.http.get<LocalSSHInfo>('/api/v1/local/ssh'));
      this.localSSH.set(info);
      return info;
    } catch {
      return null;
    }
  }

  async loadFromServer(): Promise<void> {
    if (!this.http || this.storageMode() !== 'file') {
      return;
    }
    try {
      const res = await firstValueFrom(
        this.http.get<ConnectionsListResponse>('/api/v1/connections')
      );
      if (res.storage !== 'file') {
        return;
      }
      this.connectionsFilePath.set(res.path ?? null);
      const serverList = (res.connections ?? []).map((item) => sanitizeConnection(item));
      if (serverList.length === 0 && !hasMigratedToFile()) {
        const browserList = readStoredConnections();
        if (browserList.length > 0) {
          const migrated: SavedConnection[] = [];
          for (const item of [...browserList].reverse()) {
            const saved = await firstValueFrom(
              this.http.post<SavedConnection>('/api/v1/connections', item)
            );
            migrated.unshift(sanitizeConnection(saved));
          }
          markMigratedToFile();
          this.connections.set(migrated);
          return;
        }
        markMigratedToFile();
      }
      this.connections.set(serverList);
    } catch {
      // Keep cached list if endpoint is temporarily unreachable.
    }
  }

  async save(input: SaveConnectionInput): Promise<SavedConnection> {
    const existing = input.id ? this.getById(input.id) : undefined;
    if (this.storageMode() === 'file' && this.http) {
      const payload = sanitizeConnection(
        {
          ...input,
          id: existing?.id ?? input.id ?? '',
          createdAt: existing?.createdAt ?? '',
          updatedAt: '',
          lastUsedAt: existing?.lastUsedAt ?? input.lastUsedAt,
        },
        true
      );
      const res = existing
        ? await firstValueFrom(
            this.http.put<SavedConnection>(`/api/v1/connections/${encodeURIComponent(existing.id)}`, payload)
          )
        : await firstValueFrom(
            this.http.post<SavedConnection>('/api/v1/connections', payload)
          );
      const saved = sanitizeConnection(res);
      const next = existing
        ? this.connections().map((c) => (c.id === saved.id ? saved : c))
        : [saved, ...this.connections()];
      this.connections.set(next);
      return saved;
    }

    const now = new Date().toISOString();
    const saved = sanitizeConnection({
      ...input,
      id: existing?.id ?? input.id ?? createConnectionId(),
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
      lastUsedAt: existing?.lastUsedAt ?? input.lastUsedAt,
    });

    const next = existing
      ? this.connections().map((c) => (c.id === saved.id ? saved : c))
      : [saved, ...this.connections()];

    this.connections.set(next);
    writeStoredConnections(next);
    return saved;
  }

  async duplicate(id: string): Promise<SavedConnection | null> {
    const src = this.getById(id);
    if (!src) {
      return null;
    }
    if (this.storageMode() === 'file' && this.http) {
      const res = await firstValueFrom(
        this.http.post<SavedConnection>(`/api/v1/connections/${encodeURIComponent(id)}/duplicate`, {})
      );
      const copy = sanitizeConnection(res);
      this.connections.set([copy, ...this.connections()]);
      return copy;
    }

    const now = new Date().toISOString();
    const copy = sanitizeConnection({
      ...src,
      id: createConnectionId(),
      name: `${src.name} (Copy)`,
      createdAt: now,
      updatedAt: now,
      lastUsedAt: undefined,
    });
    const next = [copy, ...this.connections()];
    this.connections.set(next);
    writeStoredConnections(next);
    return copy;
  }

  async remove(id: string): Promise<void> {
    if (this.storageMode() === 'file' && this.http) {
      await firstValueFrom(
        this.http.delete(`/api/v1/connections/${encodeURIComponent(id)}`)
      );
      this.connections.set(this.connections().filter((c) => c.id !== id));
      if (this.activeConnectionId() === id) {
        this.setActiveConnectionId(null);
      }
      removePersistedConnectionDatabases(savedConnectionPersistenceKey(id));
      removePersistedWorkspace(savedConnectionPersistenceKey(id));
      return;
    }

    const next = this.connections().filter((c) => c.id !== id);
    this.connections.set(next);
    writeStoredConnections(next);
    if (this.activeConnectionId() === id) {
      this.setActiveConnectionId(null);
    }
    removePersistedConnectionDatabases(savedConnectionPersistenceKey(id));
    removePersistedWorkspace(savedConnectionPersistenceKey(id));
  }

  async markUsed(id: string): Promise<void> {
    if (this.storageMode() === 'file' && this.http) {
      try {
        const updated = sanitizeConnection(
          await firstValueFrom(
            this.http.post<SavedConnection>(`/api/v1/connections/${encodeURIComponent(id)}/used`, {})
          )
        );
        this.connections.set(
          this.connections().map((c) => (c.id === id ? updated : c))
        );
      } catch {
        // Non-fatal if connection was removed.
      }
      this.setActiveConnectionId(id);
      return;
    }

    const now = new Date().toISOString();
    const next = this.connections().map((c) =>
      c.id === id ? { ...c, lastUsedAt: now } : c
    );
    this.connections.set(next);
    writeStoredConnections(next);
    this.setActiveConnectionId(id);
  }
}
