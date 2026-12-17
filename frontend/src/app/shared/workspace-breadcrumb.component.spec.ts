import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';
import { AuthService } from '../core/services/auth.service';
import { ConnectionStoreService } from '../core/services/connection-store.service';
import { SchemaStoreService } from '../core/services/schema-store.service';
import { WorkspaceService } from '../core/services/workspace.service';
import { WorkspaceBreadcrumbComponent } from './workspace-breadcrumb.component';

describe('WorkspaceBreadcrumbComponent', () => {
  it('renders <Connection>/<db>/<table> and navigates the current tab in-place', () => {
    const loadObjectsSpy = vi.fn().mockResolvedValue(null);
    const setActiveDbSpy = vi.fn();

    TestBed.configureTestingModule({
      imports: [WorkspaceBreadcrumbComponent],
      providers: [
        {
          provide: AuthService,
          useValue: {
            session: signal({
              id: 's1',
              connectionId: 'conn-1',
              label: '127.0.0.1:3306',
              engine: 'mysql',
              username: 'root',
              readOnly: false,
              serverVersion: '8.4.3',
            }),
          },
        },
        {
          provide: ConnectionStoreService,
          useValue: {
            getById: (id: string) =>
              id === 'conn-1' ? { id: 'conn-1', name: 'Prod Replica' } : undefined,
          },
        },
        {
          provide: SchemaStoreService,
          useValue: {
            setActiveDatabase: setActiveDbSpy,
            loadObjects: loadObjectsSpy,
          },
        },
      ],
    });

    const workspace = TestBed.inject(WorkspaceService);
    workspace.openTableTab('app_db', 'orders');
    const tabId = workspace.activeTabId()!;

    const fixture = TestBed.createComponent(WorkspaceBreadcrumbComponent);
    fixture.componentRef.setInput('tabId', tabId);
    fixture.componentRef.setInput('database', 'app_db');
    fixture.componentRef.setInput('table', 'orders');
    fixture.detectChanges();

    const host = fixture.nativeElement as HTMLElement;
    expect(host.querySelector('[data-testid="breadcrumb-server"]')?.textContent).toContain(
      'Prod Replica'
    );
    expect(host.querySelector('[data-testid="breadcrumb-database"]')?.textContent).toContain(
      'app_db'
    );
    expect(host.querySelector('[data-testid="breadcrumb-table"]')?.textContent).toContain(
      'orders'
    );

    // Click <db> -> navigates the same tabId in-place to 'database'
    (host.querySelector('[data-testid="breadcrumb-database"]') as HTMLButtonElement).click();
    fixture.detectChanges();

    expect(setActiveDbSpy).toHaveBeenCalledWith('app_db');
    expect(loadObjectsSpy).toHaveBeenCalledWith('app_db');
    let tab = workspace.tabs().find((t) => t.id === tabId)!;
    expect(tab.kind).toBe('database');
    expect(tab.database).toBe('app_db');
    expect(tab.table).toBeUndefined();

    // Update component inputs for database view (no table segment) and click <Connection>
    fixture.componentRef.setInput('table', undefined);
    fixture.detectChanges();
    expect(host.querySelector('[data-testid="breadcrumb-table"]')).toBeNull();

    (host.querySelector('[data-testid="breadcrumb-server"]') as HTMLButtonElement).click();
    tab = workspace.tabs().find((t) => t.id === tabId)!;
    expect(tab.kind).toBe('overview');
    expect(tab.title).toBe('Prod Replica');
    expect(tab.database).toBeUndefined();
  });
});
