import { provideHttpClient } from '@angular/common/http';
import { Component, viewChild } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { TabContent, TabPanel, Tabs } from '@angular/aria/tabs';
import { WorkspaceService, WorkspaceTab } from '../core/services/workspace.service';
import {
  WorkspaceTabBarComponent,
  computeOverflowTabIds,
} from './workspace-tab-bar.component';

@Component({
  imports: [Tabs, TabPanel, TabContent, WorkspaceTabBarComponent],
  template: `
    <div ngTabs class="flex flex-col">
      <app-workspace-tab-bar #tabBar />
      @for (tab of workspace.tabs(); track tab.id) {
        <div ngTabPanel [value]="tab.id" [preserveContent]="true">
          <ng-template ngTabContent>
            <span>{{ tab.title }}</span>
          </ng-template>
        </div>
      }
    </div>
  `,
})
class TabBarHostComponent {
  readonly tabBar = viewChild.required<WorkspaceTabBarComponent>('tabBar');
  constructor(readonly workspace: WorkspaceService) {}
}

describe('computeOverflowTabIds', () => {
  const sampleTabs: WorkspaceTab[] = [
    { id: 'overview', title: 'Overview', kind: 'overview', closable: false },
    { id: 'sql-1', title: 'SQL Query 1', kind: 'sql', closable: true },
    { id: 'table:app.users', title: 'users', kind: 'table', closable: true },
    { id: 'table:app.orders', title: 'orders', kind: 'table', closable: true },
  ];

  const widths = new Map<string, number>([
    ['overview', 90],
    ['sql-1', 120],
    ['table:app.users', 110],
    ['table:app.orders', 110],
  ]);

  it('returns empty set when all tabs fit within available width', () => {
    const overflow = computeOverflowTabIds(sampleTabs, 'overview', widths, 500, 4);
    expect(overflow.size).toBe(0);
  });

  it('hides overflowing tabs while always keeping the active tab visible', () => {
    // Enough room for orders (110) + overview (90) + gap (4) = 204, not + sql-1 (+124 = 328).
    const overflow = computeOverflowTabIds(sampleTabs, 'table:app.orders', widths, 250, 4);
    expect(overflow.has('table:app.orders')).toBe(false);
    expect(overflow.has('overview')).toBe(false);
    expect(overflow.has('sql-1')).toBe(true);
    expect(overflow.has('table:app.users')).toBe(true);
  });
});

describe('WorkspaceTabBarComponent', () => {
  beforeEach(async () => {
    localStorage.clear();
    await TestBed.configureTestingModule({
      imports: [TabBarHostComponent],
      providers: [provideHttpClient()],
    }).compileComponents();
  });

  afterEach(() => {
    localStorage.clear();
  });

  it('opens a context menu on right-click for pin, duplicate, and close-right actions', async () => {
    const fixture = TestBed.createComponent(TabBarHostComponent);
    const workspace = TestBed.inject(WorkspaceService);
    workspace.openOverviewTab('Server');
    workspace.addSqlTab('app', 'SELECT 1;');
    workspace.openTableTab('app', 'users');
    workspace.openTableTab('app', 'orders');
    fixture.detectChanges();
    await fixture.whenStable();

    const hostEl: HTMLElement = fixture.nativeElement;
    const sqlTabEl = Array.from(hostEl.querySelectorAll('[role="tab"]')).find((el) =>
      el.textContent?.includes('SQL Query 1')
    ) as HTMLElement;
    expect(sqlTabEl).toBeTruthy();

    sqlTabEl.dispatchEvent(
      new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 100, clientY: 50 })
    );
    fixture.detectChanges();

    const menuEl = hostEl.querySelector('[data-testid="tab-context-menu"]') as HTMLElement;
    expect(menuEl).toBeTruthy();
    expect(menuEl.textContent).toContain('Pin Tab');
    expect(menuEl.textContent).toContain('Duplicate Tab');
    expect(menuEl.textContent).toContain('Close Others');
    expect(menuEl.textContent).toContain('Close to the Right');

    const pinBtn = Array.from(menuEl.querySelectorAll('[role="menuitem"]')).find((b) =>
      b.textContent?.includes('Pin Tab')
    ) as HTMLButtonElement;
    pinBtn.click();
    fixture.detectChanges();

    expect(workspace.tabs().find((t) => t.id === 'sql-1')?.pinned).toBe(true);
    expect(hostEl.querySelector('[data-testid="tab-context-menu"]')).toBeNull();
    expect(hostEl.querySelector('[aria-label="Unpin SQL Query 1"]')).toBeTruthy();

    const usersTabEl = Array.from(hostEl.querySelectorAll('[role="tab"]')).find((el) =>
      el.textContent?.includes('users')
    ) as HTMLElement;
    usersTabEl.dispatchEvent(
      new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 120, clientY: 50 })
    );
    fixture.detectChanges();

    const menuEl2 = hostEl.querySelector('[data-testid="tab-context-menu"]') as HTMLElement;
    const closeRightBtn = Array.from(menuEl2.querySelectorAll('[role="menuitem"]')).find((b) =>
      b.textContent?.includes('Close to the Right')
    ) as HTMLButtonElement;
    closeRightBtn.click();
    fixture.detectChanges();

    expect(workspace.tabs().some((t) => t.id === 'table:app.orders')).toBe(false);
    expect(workspace.tabs().some((t) => t.id === 'sql-1')).toBe(true);
  });

  it('lists overflow tabs in the dropdown and activates selected hidden tab', async () => {
    const fixture = TestBed.createComponent(TabBarHostComponent);
    const workspace = TestBed.inject(WorkspaceService);
    workspace.openOverviewTab('Server');
    workspace.addSqlTab('app', 'SELECT 1;');
    workspace.openTableTab('app', 'users');
    workspace.openTableTab('app', 'orders');
    workspace.activeTabId.set('overview');
    fixture.detectChanges();
    await fixture.whenStable();

    const tabBar = fixture.componentInstance.tabBar();
    tabBar.tabWidths.set(
      new Map([
        ['overview', 90],
        ['sql-1', 120],
        ['table:app.users', 110],
        ['table:app.orders', 110],
      ])
    );
    tabBar.availableWidth.set(220);
    fixture.detectChanges();

    const hostEl: HTMLElement = fixture.nativeElement;
    const trigger = hostEl.querySelector('[data-testid="tab-overflow-trigger"]') as HTMLButtonElement;
    expect(trigger.textContent).toContain('+2');

    trigger.click();
    fixture.detectChanges();

    const dropdown = document.body.querySelector('[data-testid="tab-overflow-menu"]') as HTMLElement;
    expect(dropdown).toBeTruthy();
    expect(dropdown.textContent).toContain('Hidden Tabs (2)');
    expect(dropdown.textContent).toContain('orders');

    const ordersRow = Array.from(dropdown.querySelectorAll('div')).find(
      (el) => el.textContent?.trim().startsWith('Torders') || el.textContent?.includes('orders')
    );
    expect(ordersRow).toBeTruthy();

    tabBar.selectTabFromOverflow('table:app.orders');
    fixture.detectChanges();

    expect(workspace.activeTabId()).toBe('table:app.orders');
    expect(document.body.querySelector('[data-testid="tab-overflow-menu"]')).toBeNull();
  });
});
