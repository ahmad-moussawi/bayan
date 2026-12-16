import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';
import { AuthService } from '../../core/services/auth.service';
import { ConfigService } from '../../core/services/config.service';
import { ConnectionStoreService } from '../../core/services/connection-store.service';
import { ConnectionManagerDialogComponent } from './connection-manager-dialog.component';

describe('ConnectionManagerDialogComponent', () => {
  const managerOpenSeqSig = signal(0);
  const managerTargetIdSig = signal<string | null>(null);
  const connectionsSig = signal([]);
  const activeConnectionIdSig = signal<string | null>(null);
  const configSig = signal({
    mode: 'local' as const,
    readOnly: false,
    version: '0.1.0-dev',
    connectionsStorage: 'file' as const,
    keychainAvailable: true,
    supportedEngines: ['mysql', 'mariadb'],
    servers: [],
  });

  beforeEach(async () => {
    managerOpenSeqSig.set(0);
    managerTargetIdSig.set(null);

    if (!HTMLDialogElement.prototype.showModal) {
      HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
        this.open = true;
      };
    }
    if (!HTMLDialogElement.prototype.close) {
      HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
        this.open = false;
        this.dispatchEvent(new Event('close'));
      };
    }

    await TestBed.configureTestingModule({
      imports: [ConnectionManagerDialogComponent],
      providers: [
        {
          provide: AuthService,
          useValue: {
            connected: signal(false),
            session: signal(null),
            error: signal<string | null>(null),
            login: vi.fn().mockResolvedValue(true),
            testConnection: vi.fn().mockResolvedValue({
              ok: true,
              engine: 'mysql',
              serverVersion: '8.4.3',
              latencyMs: 3,
            }),
          },
        },
        {
          provide: ConfigService,
          useValue: {
            config: configSig,
            loading: signal(false),
            error: signal(null),
          },
        },
        {
          provide: ConnectionStoreService,
          useValue: {
            connections: connectionsSig,
            activeConnectionId: activeConnectionIdSig,
            managerOpenSeq: managerOpenSeqSig,
            managerTargetId: managerTargetIdSig,
            storageMode: signal<'file' | 'browser'>('file'),
            connectionsFilePath: signal('/tmp/connections.yaml'),
            keychainAvailable: signal(true),
            localSSH: signal(null),
            getById: () => undefined,
            requestOpenManager: (target?: string) => {
              managerTargetIdSig.set(target ?? null);
              managerOpenSeqSig.update((n) => n + 1);
            },
            save: vi.fn(),
            duplicate: vi.fn(),
            remove: vi.fn(),
            markUsed: vi.fn(),
            setActiveConnectionId: vi.fn(),
          },
        },
      ],
    }).compileComponents();
  });

  it('uses viewport-safe dialog sizing, supports General/SSH tabs, inline transport toggle, and validation fallback', async () => {
    const fixture = TestBed.createComponent(ConnectionManagerDialogComponent);
    const comp = fixture.componentInstance;
    fixture.detectChanges();

    const dialogEl = fixture.nativeElement.querySelector('dialog') as HTMLDialogElement;
    expect(dialogEl.getAttribute('closedby')).toBe('any');
    expect(dialogEl.className).toContain('max-h-[calc(100dvh-1.5rem)]');
    expect(dialogEl.getAttribute('role')).toBeNull();
    expect(dialogEl.getAttribute('aria-modal')).toBeNull();

    managerOpenSeqSig.set(1);
    fixture.detectChanges();
    await fixture.whenStable();

    expect(comp.dialogOpen()).toBe(true);
    expect(comp.activeFormTab()).toBe('general');

    // Inline TCP <-> Unix socket toggle replaces separate Transport dropdown.
    expect(fixture.nativeElement.querySelector('#conn-host')).toBeTruthy();
    expect(fixture.nativeElement.querySelector('#conn-socket')).toBeNull();
    comp.toggleTransport();
    fixture.detectChanges();
    expect(comp.form.transport).toBe('socket');
    expect(fixture.nativeElement.querySelector('#conn-socket')).toBeTruthy();
    expect(fixture.nativeElement.querySelector('#conn-host')).toBeNull();
    comp.toggleTransport();
    fixture.detectChanges();

    // Switch to SSH tab and enable SSH tunnel -> ON badge renders.
    const tabs = Array.from(
      fixture.nativeElement.querySelectorAll('[role="tab"]')
    ) as HTMLButtonElement[];
    expect(tabs.map((t) => t.textContent?.trim())).toEqual(['General', 'SSH Tunnel']);
    tabs[1].click();
    comp.form.sshEnabled = true;
    fixture.detectChanges();
    expect(comp.activeFormTab()).toBe('ssh');
    expect(tabs[1].textContent).toContain('ON');
    expect(fixture.nativeElement.textContent).toContain('SSH Host');

    // Submitting with blank username from SSH tab switches back to General and shows error.
    comp.form.username = '   ';
    await comp.saveAndConnect();
    fixture.detectChanges();
    expect(comp.activeFormTab()).toBe('general');
    expect(comp.statusNotice()).toEqual({ ok: false, message: 'Username is required.' });
    expect(fixture.nativeElement.querySelector('[role="alert"]')?.textContent).toContain(
      'Username is required.'
    );
  });
});
