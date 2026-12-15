import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ConfigService } from './config.service';
import {
  buildLoginRequest,
  ConnectionStoreService,
} from './connection-store.service';

describe('ConnectionStoreService', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    localStorage.clear();
  });

  it('persists saved connections in browser storage, strips secrets, supports SSH key_file/agent, and CRUD', async () => {
    TestBed.configureTestingModule({});
    const store = TestBed.inject(ConnectionStoreService);
    expect(store.storageMode()).toBe('browser');
    expect(store.connections()).toEqual([]);

    const unremembered = await store.save({
      name: 'Prod Replica',
      color: 'rose',
      engine: 'mysql',
      transport: 'tcp',
      host: 'db.internal',
      port: 3307,
      username: 'reader',
      password: 'secret-should-not-persist',
      rememberPassword: false,
      database: 'orders',
      tls: 'true',
      readOnly: true,
      ssh: {
        enabled: true,
        host: 'bastion.internal',
        port: 2222,
        user: 'ops',
        authMethod: 'key_file',
        privateKeyPath: '~/.ssh/id_ed25519',
        hostKeyFingerprint: 'SHA256:abc',
      },
    });

    expect(unremembered.password).toBeUndefined();

    const persistedRaw = localStorage.getItem('woodb:connections:v1') ?? '';
    expect(persistedRaw).not.toContain('secret-should-not-persist');
    expect(persistedRaw).toContain('Prod Replica');
    expect(persistedRaw).toContain('~/.ssh/id_ed25519');

    const remembered = await store.save({
      name: 'Local Dev',
      color: 'emerald',
      engine: 'mariadb',
      transport: 'tcp',
      host: '127.0.0.1',
      port: 3306,
      username: 'root',
      password: 'local-pw',
      rememberPassword: true,
      ssh: {
        enabled: true,
        host: 'jump.internal',
        port: 22,
        user: 'ops',
        authMethod: 'agent',
      },
    });

    expect(remembered.password).toBe('local-pw');
    expect(store.connections().length).toBe(2);

    const dup = await store.duplicate(remembered.id);
    expect(dup).toBeTruthy();
    expect(dup?.name).toBe('Local Dev (Copy)');
    expect(dup?.id).not.toBe(remembered.id);

    const keyFileReq = buildLoginRequest(unremembered, {
      password: 'runtime-db-password',
      sshPassphrase: 'pass',
    });
    expect(keyFileReq).toEqual(
      expect.objectContaining({
        connectionId: unremembered.id,
        label: 'Prod Replica',
        engine: 'mysql',
        host: 'db.internal',
        port: 3307,
        username: 'reader',
        password: 'runtime-db-password',
        database: 'orders',
        tls: 'true',
        readOnly: true,
        ssh: expect.objectContaining({
          enabled: true,
          host: 'bastion.internal',
          port: 2222,
          user: 'ops',
          privateKeyPath: '~/.ssh/id_ed25519',
          passphrase: 'pass',
        }),
      })
    );

    const agentReq = buildLoginRequest(remembered);
    expect(agentReq.ssh).toEqual(
      expect.objectContaining({
        enabled: true,
        host: 'jump.internal',
        useAgent: true,
      })
    );

    await store.markUsed(remembered.id);
    expect(store.activeConnectionId()).toBe(remembered.id);

    await store.remove(remembered.id);
    expect(store.activeConnectionId()).toBeNull();
    expect(store.getById(remembered.id)).toBeUndefined();
  });

  it('syncs connections and local SSH discovery via HTTP when storageMode is file', async () => {
    const configSig = signal({
      mode: 'local' as const,
      readOnly: false,
      version: '0.1.0-dev',
      connectionsStorage: 'file' as const,
      keychainAvailable: true,
      supportedEngines: ['mysql', 'mariadb'],
      servers: [],
    });

    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        {
          provide: ConfigService,
          useValue: { config: configSig },
        },
      ],
    });

    const httpMock = TestBed.inject(HttpTestingController);
    const store = TestBed.inject(ConnectionStoreService);
    TestBed.flushEffects();

    const listReq = httpMock.expectOne('/api/v1/connections');
    expect(listReq.request.method).toBe('GET');
    listReq.flush({
      storage: 'file',
      path: '/Users/dev/.config/woodb/connections.yaml',
      connections: [
        {
          id: 'c1',
          name: 'Bastion DB',
          color: 'blue',
          engine: 'mysql',
          transport: 'tcp',
          host: '10.0.0.5',
          port: 3306,
          username: 'app',
          rememberPassword: true,
          hasSavedPassword: true,
          ssh: {
            enabled: true,
            host: 'bastion.example.com',
            port: 22,
            user: 'deploy',
            authMethod: 'key_file',
            privateKeyPath: '~/.ssh/id_ed25519',
            rememberSecret: true,
            hasSavedSecret: true,
          },
          createdAt: '2026-12-14T10:00:00Z',
          updatedAt: '2026-12-14T10:00:00Z',
        },
      ],
    });

    const sshReq = httpMock.expectOne('/api/v1/local/ssh');
    expect(sshReq.request.method).toBe('GET');
    sshReq.flush({
      sshDir: '/Users/dev/.ssh',
      agentAvailable: true,
      keys: [{ name: 'id_ed25519', path: '/Users/dev/.ssh/id_ed25519', displayPath: '~/.ssh/id_ed25519' }],
      hosts: [{ alias: 'bastion', hostName: 'bastion.example.com', port: 22, user: 'deploy', identityFile: '~/.ssh/id_ed25519' }],
    });

    await Promise.resolve();
    expect(store.storageMode()).toBe('file');
    expect(store.keychainAvailable()).toBe(true);
    expect(store.connectionsFilePath()).toBe('/Users/dev/.config/woodb/connections.yaml');
    expect(store.connections().length).toBe(1);
    expect(store.connections()[0].hasSavedPassword).toBe(true);
    expect(store.connections()[0].ssh?.hasSavedSecret).toBe(true);
    expect(store.localSSH()?.keys.length).toBe(1);

    const savePromise = store.save({
      name: 'New Local',
      color: 'emerald',
      engine: 'mysql',
      transport: 'tcp',
      host: '127.0.0.1',
      port: 3306,
      username: 'root',
      password: 'my-secret-password',
      rememberPassword: true,
      ssh: {
        enabled: true,
        host: 'bastion.example.com',
        port: 22,
        user: 'deploy',
        authMethod: 'key_file',
        privateKeyPath: '~/.ssh/id_ed25519',
        rememberSecret: true,
        secret: 'my-passphrase',
      },
    });

    const postReq = httpMock.expectOne('/api/v1/connections');
    expect(postReq.request.method).toBe('POST');
    expect(postReq.request.body.password).toBe('my-secret-password');
    expect(postReq.request.body.ssh.secret).toBe('my-passphrase');
    postReq.flush({
      id: 'c2',
      name: 'New Local',
      color: 'emerald',
      engine: 'mysql',
      transport: 'tcp',
      host: '127.0.0.1',
      port: 3306,
      username: 'root',
      rememberPassword: true,
      hasSavedPassword: true,
      createdAt: '2026-12-14T10:05:00Z',
      updatedAt: '2026-12-14T10:05:00Z',
    });

    const saved = await savePromise;
    expect(saved.id).toBe('c2');
    expect(saved.hasSavedPassword).toBe(true);
    expect(store.connections().length).toBe(2);

    httpMock.verify();
  });
});
