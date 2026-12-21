import { provideHttpClient } from '@angular/common/http';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';
import { AppConfig } from '../core/models/config.model';
import { AuthService } from '../core/services/auth.service';
import { ConfigService } from '../core/services/config.service';
import { ConnectionStoreService } from '../core/services/connection-store.service';
import { SchemaStoreService } from '../core/services/schema-store.service';
import { WorkspaceService } from '../core/services/workspace.service';
import { MenuBarComponent } from './menu-bar.component';

describe('MenuBarComponent (About dialog)', () => {
  function setup(config: AppConfig) {
    const configSig = signal<AppConfig | null>(config);

    TestBed.configureTestingModule({
      imports: [MenuBarComponent],
      providers: [
        provideHttpClient(),
        {
          provide: ConfigService,
          useValue: { config: configSig },
        },
        {
          provide: AuthService,
          useValue: { session: signal(null) },
        },
        {
          provide: ConnectionStoreService,
          useValue: { requestOpenManager: vi.fn() },
        },
        {
          provide: SchemaStoreService,
          useValue: { requestOpenDbDialog: vi.fn() },
        },
        {
          provide: WorkspaceService,
          useValue: {
            activeTabId: signal<string | null>(null),
            canCloseTab: vi.fn(() => false),
          },
        },
      ],
    });

    const fixture = TestBed.createComponent(MenuBarComponent);
    fixture.detectChanges();
    return { fixture, configSig };
  }

  it('renders both Version and Commit rows when commit is provided', () => {
    const { fixture } = setup({
      mode: 'local',
      readOnly: false,
      version: 'v0.1.4',
      commit: '6878604',
      supportedEngines: ['mysql', 'sqlite'],
      servers: [],
    });

    fixture.componentInstance.aboutMode.set('about');
    fixture.detectChanges();

    const text = (fixture.nativeElement.querySelector('dialog') as HTMLElement).textContent ?? '';
    expect(text).toContain('Version');
    expect(text).toContain('v0.1.4');
    expect(text).toContain('Commit');
    expect(text).toContain('6878604');
  });

  it('hides the Commit row when commit is "none" or omitted', () => {
    const { fixture, configSig } = setup({
      mode: 'local',
      readOnly: false,
      version: 'v0.1.4',
      commit: 'none',
      supportedEngines: ['mysql'],
      servers: [],
    });

    fixture.componentInstance.aboutMode.set('about');
    fixture.detectChanges();

    const dialog = fixture.nativeElement.querySelector('dialog') as HTMLElement;
    expect(dialog.textContent ?? '').not.toContain('Commit');

    configSig.set({
      mode: 'local',
      readOnly: false,
      version: 'v0.1.4',
      supportedEngines: ['mysql'],
      servers: [],
    });
    fixture.detectChanges();

    expect(dialog.textContent ?? '').not.toContain('Commit');
  });
});
