import { Tab, TabList } from '@angular/aria/tabs';
import {
  CdkConnectedOverlay,
  CdkOverlayOrigin,
  ConnectedPosition,
} from '@angular/cdk/overlay';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  HostListener,
  afterNextRender,
  afterRenderEffect,
  computed,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import {
  LucideBookmarkPlus,
  LucideChevronDown,
  LucideChevronsLeft,
  LucideChevronsRight,
  LucideCircleX,
  LucideCopy,
  LucidePin,
  LucidePinOff,
  LucidePlus,
  LucideSearch,
  LucideX,
} from '@lucide/angular';
import { SavedTableFilterService } from '../core/services/saved-table-filter.service';
import { SchemaStoreService } from '../core/services/schema-store.service';
import { WorkspaceService, WorkspaceTab } from '../core/services/workspace.service';

const DEFAULT_FALLBACK_TAB_WIDTH = 120;
const TAB_GAP_PX = 4;

export interface TabContextMenuState {
  tabId: string;
  x: number;
  y: number;
}

/**
 * Determines which workspace tab IDs overflow past `availableWidth` so they can
 * be hidden from the horizontal strip and surfaced in the overflow dropdown.
 */
export function computeOverflowTabIds(
  tabs: readonly WorkspaceTab[],
  activeTabId: string | undefined,
  tabWidths: ReadonlyMap<string, number>,
  availableWidth: number,
  gapPx = TAB_GAP_PX
): Set<string> {
  if (availableWidth <= 0 || tabs.length <= 1) {
    return new Set();
  }

  const widthOf = (id: string) => tabWidths.get(id) ?? DEFAULT_FALLBACK_TAB_WIDTH;

  let totalWidth = 0;
  for (let i = 0; i < tabs.length; i++) {
    if (i > 0) {
      totalWidth += gapPx;
    }
    totalWidth += widthOf(tabs[i].id);
  }
  if (totalWidth <= availableWidth) {
    return new Set();
  }

  const included = new Set<string>();
  let usedWidth = 0;

  const activeTab = activeTabId ? tabs.find((t) => t.id === activeTabId) : undefined;
  if (activeTab) {
    included.add(activeTab.id);
    usedWidth = widthOf(activeTab.id);
  }

  for (const tab of tabs) {
    if (included.has(tab.id)) {
      continue;
    }
    const nextWidth = widthOf(tab.id) + (included.size > 0 ? gapPx : 0);
    if (usedWidth + nextWidth <= availableWidth) {
      included.add(tab.id);
      usedWidth += nextWidth;
    } else {
      break;
    }
  }

  const overflow = new Set<string>();
  for (const tab of tabs) {
    if (!included.has(tab.id)) {
      overflow.add(tab.id);
    }
  }
  return overflow;
}

@Component({
  selector: 'app-workspace-tab-bar',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block shrink-0' },
  imports: [
    TabList,
    Tab,
    CdkOverlayOrigin,
    CdkConnectedOverlay,
    FormsModule,
    LucideBookmarkPlus,
    LucidePin,
    LucidePinOff,
    LucideChevronDown,
    LucideChevronsLeft,
    LucideChevronsRight,
    LucideCircleX,
    LucideCopy,
    LucidePlus,
    LucideSearch,
    LucideX,
  ],
  template: `
    <div class="chrome-tab-strip flex h-9 shrink-0 items-end justify-between gap-2 px-2 pt-[5px]">
      <!-- Non-scrolling tab strip with off-screen measurement mirror -->
      <div #tabStrip class="relative flex min-w-0 flex-1 items-end overflow-x-clip overflow-y-visible">
        <!-- Invisible measurement mirror so hidden overflow tabs retain accurate widths -->
        <div
          #measureRow
          aria-hidden="true"
          class="pointer-events-none invisible absolute left-0 top-0 -z-10 flex items-end whitespace-nowrap"
        >
          @for (tab of workspace.tabs(); track tab.id) {
            <span
              [attr.data-measure-tab]="tab.id"
              class="chrome-tab-measure inline-flex shrink-0 items-center gap-1.5 text-xs font-medium"
            >
              @if (tabKindBadge(tab.kind); as badge) {
                <span [class]="'rounded px-1 text-[10px] font-bold ' + badge.classes">
                  {{ badge.label }}
                </span>
              }
              <span>{{ tab.title }}</span>
              @if (tab.closable) {
                <span class="inline-block h-4 w-4"></span>
              }
            </span>
          }
        </div>

        <div
          ngTabList
          [(selectedTab)]="workspace.activeTabId"
          orientation="horizontal"
          selectionMode="follow"
          class="flex min-w-0 items-end overflow-x-clip overflow-y-visible"
        >
          @for (tab of workspace.tabs(); track tab.id) {
            <div
              ngTab
              [value]="tab.id"
              [class.flex]="!overflowTabIds().has(tab.id)"
              [class.hidden]="overflowTabIds().has(tab.id)"
              (contextmenu)="openContextMenu($event, tab)"
              (auxclick)="onTabAuxClick($event, tab)"
              [title]="tabTooltip(tab)"
              class="chrome-tab group shrink-0 cursor-pointer items-center gap-1.5 text-xs font-medium select-none"
            >
              @if (tabKindBadge(tab.kind); as badge) {
                <span [class]="'rounded px-1 text-[10px] font-bold ' + badge.classes">
                  {{ badge.label }}
                </span>
              }
              <span class="max-w-44 truncate">{{ tab.title }}</span>
              @if (tab.pinned) {
                <button
                  type="button"
                  (click)="unpinTab($event, tab.id)"
                  [attr.aria-label]="'Unpin ' + tab.title"
                  title="Pinned — click to unpin"
                  class="inline-flex h-4 w-4 items-center justify-center rounded text-[var(--accent)] hover:bg-black/10 dark:hover:bg-white/10"
                >
                  <svg lucidePin [size]="11"></svg>
                </button>
              } @else if (tab.closable) {
                <button
                  type="button"
                  (click)="closeTab($event, tab.id)"
                  [attr.aria-label]="'Close ' + tab.title"
                  class="inline-flex h-4 w-4 items-center justify-center rounded text-[var(--text-muted)] hover:bg-black/10 hover:text-[var(--text-primary)] dark:hover:bg-white/10"
                >
                  <svg lucideX [size]="12"></svg>
                </button>
              }
            </div>
          }
        </div>
      </div>

      <!-- Right: All/Overflow Tabs Dropdown + New SQL -->
      <div class="mb-1 flex shrink-0 items-center gap-1.5 self-center">
        @if (workspace.tabs().length > 0) {
          <button
            type="button"
            cdkOverlayOrigin
            #overflowOrigin="cdkOverlayOrigin"
            data-testid="tab-overflow-trigger"
            (click)="toggleOverflowMenu()"
            [attr.aria-expanded]="overflowOpen()"
            [attr.aria-label]="overflowTriggerAriaLabel()"
            [title]="overflowTabs().length > 0 ? overflowTabs().length + ' hidden tab(s) — click to switch tabs' : 'All open tabs (' + workspace.tabs().length + ')'"
            [class.border-[var(--accent)]/50]="overflowTabs().length > 0"
            [class.bg-[var(--accent)]/10]="overflowTabs().length > 0"
            [class.text-[var(--accent)]]="overflowTabs().length > 0"
            [class.border-[var(--border-subtle)]]="overflowTabs().length === 0"
            [class.bg-[var(--bg-elevated)]/70]="overflowTabs().length === 0"
            [class.text-[var(--text-muted)]]="overflowTabs().length === 0"
            class="inline-flex h-7 min-w-12 items-center justify-center gap-1 rounded-md border px-2 text-xs font-medium hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)] focus-visible:outline-2 focus-visible:outline-[var(--accent)]"
          >
            <span class="font-mono text-[11px] font-semibold">
              {{ overflowTabs().length > 0 ? '+' + overflowTabs().length : workspace.tabs().length }}
            </span>
            <svg lucideChevronDown [size]="12"></svg>
          </button>

          <ng-template
            cdkConnectedOverlay
            [cdkConnectedOverlayOrigin]="overflowOrigin"
            [cdkConnectedOverlayOpen]="overflowOpen()"
            [cdkConnectedOverlayHasBackdrop]="true"
            cdkConnectedOverlayBackdropClass="cdk-overlay-transparent-backdrop"
            [cdkConnectedOverlayPositions]="overflowPositions"
            (backdropClick)="closeOverflowMenu()"
            (detach)="closeOverflowMenu()"
          >
          <div
            data-testid="tab-overflow-menu"
            class="w-72 overflow-hidden rounded-lg border border-[var(--border-strong)] bg-[var(--bg-panel)] text-xs text-[var(--text-primary)] shadow-[var(--shadow-popover)]"
          >
            @if (workspace.tabs().length >= 5) {
              <div class="border-b border-[var(--border-subtle)] p-2">
                <div class="flex items-center gap-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2 py-1 focus-within:border-[var(--accent)]">
                  <svg lucideSearch [size]="12" class="shrink-0 text-[var(--text-muted)]"></svg>
                  <input
                    #overflowSearchInput
                    [ngModel]="overflowSearch()"
                    (ngModelChange)="overflowSearch.set($event)"
                    (keydown.escape)="closeOverflowMenu()"
                    name="overflowTabFilter"
                    type="text"
                    placeholder="Filter tabs..."
                    aria-label="Filter open tabs"
                    class="w-full bg-transparent text-xs outline-none placeholder:text-[var(--text-muted)]"
                  />
                </div>
              </div>
            }

            <div class="max-h-72 overflow-y-auto p-1">
              @if (showGroupedOverflow()) {
                @if (overflowTabs().length > 0) {
                  <div class="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                    Hidden Tabs ({{ overflowTabs().length }})
                  </div>
                  @for (tab of overflowTabs(); track tab.id) {
                    <div
                      (click)="selectTabFromOverflow(tab.id)"
                      (contextmenu)="openContextMenu($event, tab)"
                      [class.bg-[var(--accent)]/10]="tab.id === workspace.activeTabId()"
                      class="flex cursor-pointer items-center justify-between gap-2 rounded-md px-2 py-1.5 hover:bg-[var(--bg-elevated)]"
                    >
                      <div class="flex min-w-0 items-center gap-2">
                        @if (tabKindBadge(tab.kind); as badge) {
                          <span [class]="'shrink-0 rounded px-1 text-[10px] font-bold ' + badge.classes">
                            {{ badge.label }}
                          </span>
                        }
                        <div class="min-w-0">
                          <div class="truncate font-medium">{{ tab.title }}</div>
                          @if (tab.database) {
                            <div class="truncate font-mono text-[10px] text-[var(--text-muted)]">
                              {{ tab.database }}
                            </div>
                          }
                        </div>
                      </div>
                      <div class="flex shrink-0 items-center gap-1">
                        @if (tab.pinned) {
                          <button
                            type="button"
                            (click)="unpinTab($event, tab.id)"
                            [attr.aria-label]="'Unpin ' + tab.title"
                            title="Pinned — click to unpin"
                            class="inline-flex h-5 w-5 items-center justify-center rounded text-[var(--accent)] hover:bg-black/10 dark:hover:bg-white/10"
                          >
                            <svg lucidePin [size]="11"></svg>
                          </button>
                        } @else if (tab.closable) {
                          <button
                            type="button"
                            (click)="closeTab($event, tab.id)"
                            [attr.aria-label]="'Close ' + tab.title"
                            class="inline-flex h-5 w-5 items-center justify-center rounded text-[var(--text-muted)] hover:bg-black/10 hover:text-[var(--text-primary)] dark:hover:bg-white/10"
                          >
                            <svg lucideX [size]="12"></svg>
                          </button>
                        }
                      </div>
                    </div>
                  }
                }

                @if (visibleTabs().length > 0) {
                  <div class="mt-1 border-t border-[var(--border-subtle)] px-2 pb-1 pt-1.5 text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                    Visible Tabs ({{ visibleTabs().length }})
                  </div>
                  @for (tab of visibleTabs(); track tab.id) {
                    <div
                      (click)="selectTabFromOverflow(tab.id)"
                      (contextmenu)="openContextMenu($event, tab)"
                      [class.bg-[var(--accent)]/10]="tab.id === workspace.activeTabId()"
                      class="flex cursor-pointer items-center justify-between gap-2 rounded-md px-2 py-1.5 hover:bg-[var(--bg-elevated)]"
                    >
                      <div class="flex min-w-0 items-center gap-2">
                        @if (tabKindBadge(tab.kind); as badge) {
                          <span [class]="'shrink-0 rounded px-1 text-[10px] font-bold ' + badge.classes">
                            {{ badge.label }}
                          </span>
                        }
                        <div class="min-w-0">
                          <div class="flex items-center gap-1.5">
                            <span class="truncate font-medium">{{ tab.title }}</span>
                            @if (tab.id === workspace.activeTabId()) {
                              <span class="h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--accent)]"></span>
                            }
                          </div>
                          @if (tab.database) {
                            <div class="truncate font-mono text-[10px] text-[var(--text-muted)]">
                              {{ tab.database }}
                            </div>
                          }
                        </div>
                      </div>
                      <div class="flex shrink-0 items-center gap-1">
                        @if (tab.pinned) {
                          <button
                            type="button"
                            (click)="unpinTab($event, tab.id)"
                            [attr.aria-label]="'Unpin ' + tab.title"
                            title="Pinned — click to unpin"
                            class="inline-flex h-5 w-5 items-center justify-center rounded text-[var(--accent)] hover:bg-black/10 dark:hover:bg-white/10"
                          >
                            <svg lucidePin [size]="11"></svg>
                          </button>
                        } @else if (tab.closable) {
                          <button
                            type="button"
                            (click)="closeTab($event, tab.id)"
                            [attr.aria-label]="'Close ' + tab.title"
                            class="inline-flex h-5 w-5 items-center justify-center rounded text-[var(--text-muted)] hover:bg-black/10 hover:text-[var(--text-primary)] dark:hover:bg-white/10"
                          >
                            <svg lucideX [size]="12"></svg>
                          </button>
                        }
                      </div>
                    </div>
                  }
                }
              } @else {
                @for (tab of filteredOverflowTabs(); track tab.id) {
                  <div
                    (click)="selectTabFromOverflow(tab.id)"
                    (contextmenu)="openContextMenu($event, tab)"
                    [class.bg-[var(--accent)]/10]="tab.id === workspace.activeTabId()"
                    class="flex cursor-pointer items-center justify-between gap-2 rounded-md px-2 py-1.5 hover:bg-[var(--bg-elevated)]"
                  >
                    <div class="flex min-w-0 items-center gap-2">
                      @if (tabKindBadge(tab.kind); as badge) {
                        <span [class]="'shrink-0 rounded px-1 text-[10px] font-bold ' + badge.classes">
                          {{ badge.label }}
                        </span>
                      }
                      <div class="min-w-0">
                        <div class="flex items-center gap-1.5">
                          <span class="truncate font-medium">{{ tab.title }}</span>
                          @if (tab.id === workspace.activeTabId()) {
                            <span class="h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--accent)]"></span>
                          }
                        </div>
                        @if (tab.database) {
                          <div class="truncate font-mono text-[10px] text-[var(--text-muted)]">
                            {{ tab.database }}
                          </div>
                        }
                      </div>
                    </div>
                    <div class="flex shrink-0 items-center gap-1">
                      @if (tab.pinned) {
                        <button
                          type="button"
                          (click)="unpinTab($event, tab.id)"
                          [attr.aria-label]="'Unpin ' + tab.title"
                          title="Pinned — click to unpin"
                          class="inline-flex h-5 w-5 items-center justify-center rounded text-[var(--accent)] hover:bg-black/10 dark:hover:bg-white/10"
                        >
                          <svg lucidePin [size]="11"></svg>
                        </button>
                      } @else if (tab.closable) {
                        <button
                          type="button"
                          (click)="closeTab($event, tab.id)"
                          [attr.aria-label]="'Close ' + tab.title"
                          class="inline-flex h-5 w-5 items-center justify-center rounded text-[var(--text-muted)] hover:bg-black/10 hover:text-[var(--text-primary)] dark:hover:bg-white/10"
                        >
                          <svg lucideX [size]="12"></svg>
                        </button>
                      }
                    </div>
                  </div>
                } @empty {
                  <div class="px-2 py-3 text-center text-[11px] text-[var(--text-muted)]">
                    No matching tabs
                  </div>
                }
              }
            </div>

            <div class="border-t border-[var(--border-subtle)] p-1">
              <button
                type="button"
                (click)="closeAllFromOverflow()"
                [disabled]="!workspace.canCloseAllTabs()"
                class="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-[11px] font-medium hover:bg-[var(--bg-elevated)] disabled:opacity-40"
              >
                <svg lucideCircleX [size]="13" class="shrink-0 text-[var(--text-muted)]"></svg>
              <span>Close All Unpinned</span>
            </button>
          </div>
        </div>
        </ng-template>
        }

        <button
          type="button"
          (click)="workspace.addSqlTab(schemaStore.activeDatabase() || undefined)"
          class="inline-flex h-7 shrink-0 items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 text-xs font-medium hover:opacity-85"
        >
          <svg lucidePlus [size]="13"></svg>
          <span>New SQL</span>
        </button>
      </div>
    </div>

    <!-- Tab Context Menu -->
    @if (contextMenuTab(); as target) {
      @if (contextMenu(); as menu) {
        <div
          role="menu"
          aria-label="Tab actions"
          data-testid="tab-context-menu"
          [style.left.px]="menu.x"
          [style.top.px]="menu.y"
          class="fixed z-50 w-52 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-panel)] py-1 text-xs text-[var(--text-primary)] shadow-[var(--shadow-popover)] select-none"
        >
          @if (target.closable) {
            <button
              type="button"
              role="menuitem"
              (click)="runContextAction('toggle-pin', target.id)"
              class="flex w-full items-center gap-2 px-3 py-1.5 text-left hover:bg-[var(--bg-elevated)]"
            >
              @if (target.pinned) {
                <svg lucidePinOff [size]="13" class="shrink-0 text-[var(--text-muted)]"></svg>
                <span>Unpin Tab</span>
              } @else {
                <svg lucidePin [size]="13" class="shrink-0 text-[var(--text-muted)]"></svg>
                <span>Pin Tab</span>
              }
            </button>
          }

          @if (target.kind === 'table') {
            <button
              type="button"
              role="menuitem"
              data-testid="tab-save-filter-btn"
              (click)="runContextAction('save-filter', target.id)"
              class="flex w-full items-center gap-2 px-3 py-1.5 text-left hover:bg-[var(--bg-elevated)]"
            >
              <svg lucideBookmarkPlus [size]="13" class="shrink-0 text-[var(--text-muted)]"></svg>
              <span>Save Current Filter...</span>
            </button>
          }

          @if (target.kind === 'sql') {
            <button
              type="button"
              role="menuitem"
              (click)="runContextAction('duplicate', target.id)"
              class="flex w-full items-center gap-2 px-3 py-1.5 text-left hover:bg-[var(--bg-elevated)]"
            >
              <svg lucideCopy [size]="13" class="shrink-0 text-[var(--text-muted)]"></svg>
              <span>Duplicate Tab</span>
            </button>
          }

          @if (target.closable || target.kind === 'sql' || target.kind === 'table') {
            <div class="my-1 border-t border-[var(--border-subtle)]"></div>
          }

          <button
            type="button"
            role="menuitem"
            [disabled]="!workspace.canCloseTab(target.id)"
            (click)="runContextAction('close', target.id)"
            class="flex w-full items-center gap-2 px-3 py-1.5 text-left hover:bg-[var(--bg-elevated)] disabled:opacity-40"
          >
            <svg lucideX [size]="13" class="shrink-0 text-[var(--text-muted)]"></svg>
            <span>Close</span>
          </button>

          <button
            type="button"
            role="menuitem"
            [disabled]="!workspace.canCloseOtherTabs(target.id)"
            (click)="runContextAction('close-others', target.id)"
            class="flex w-full items-center gap-2 px-3 py-1.5 text-left hover:bg-[var(--bg-elevated)] disabled:opacity-40"
          >
            <span class="w-[13px] shrink-0"></span>
            <span>Close Others</span>
          </button>

          <button
            type="button"
            role="menuitem"
            [disabled]="!workspace.canCloseTabsToRight(target.id)"
            (click)="runContextAction('close-right', target.id)"
            class="flex w-full items-center gap-2 px-3 py-1.5 text-left hover:bg-[var(--bg-elevated)] disabled:opacity-40"
          >
            <svg lucideChevronsRight [size]="13" class="shrink-0 text-[var(--text-muted)]"></svg>
            <span>Close to the Right</span>
          </button>

          <button
            type="button"
            role="menuitem"
            [disabled]="!workspace.canCloseTabsToLeft(target.id)"
            (click)="runContextAction('close-left', target.id)"
            class="flex w-full items-center gap-2 px-3 py-1.5 text-left hover:bg-[var(--bg-elevated)] disabled:opacity-40"
          >
            <svg lucideChevronsLeft [size]="13" class="shrink-0 text-[var(--text-muted)]"></svg>
            <span>Close to the Left</span>
          </button>

          <div class="my-1 border-t border-[var(--border-subtle)]"></div>

          <button
            type="button"
            role="menuitem"
            [disabled]="!workspace.canCloseAllTabs()"
            (click)="runContextAction('close-all', target.id)"
            class="flex w-full items-center gap-2 px-3 py-1.5 text-left text-red-600 hover:bg-red-500/10 disabled:text-[var(--text-primary)] disabled:opacity-40 disabled:hover:bg-transparent dark:text-red-400"
          >
            <svg lucideCircleX [size]="13" class="shrink-0"></svg>
            <span>Close All Unpinned</span>
          </button>
        </div>
      }
    }
  `,
})
export class WorkspaceTabBarComponent {
  readonly workspace = inject(WorkspaceService);
  private readonly savedTableFilters = inject(SavedTableFilterService);
  readonly schemaStore = inject(SchemaStoreService);
  private readonly hostEl = inject(ElementRef<HTMLElement>);
  private readonly destroyRef = inject(DestroyRef);

  private readonly tabStripRef = viewChild<ElementRef<HTMLElement>>('tabStrip');
  private readonly measureRowRef = viewChild<ElementRef<HTMLElement>>('measureRow');
  private readonly overflowSearchRef = viewChild<ElementRef<HTMLInputElement>>('overflowSearchInput');

  readonly availableWidth = signal(0);
  readonly tabWidths = signal<ReadonlyMap<string, number>>(new Map());
  readonly overflowOpen = signal(false);
  readonly overflowSearch = signal('');
  readonly contextMenu = signal<TabContextMenuState | null>(null);

  readonly overflowPositions: ConnectedPosition[] = [
    { originX: 'end', originY: 'bottom', overlayX: 'end', overlayY: 'top', offsetY: 4 },
    { originX: 'start', originY: 'bottom', overlayX: 'start', overlayY: 'top', offsetY: 4 },
  ];

  readonly overflowTabIds = computed(() =>
    computeOverflowTabIds(
      this.workspace.tabs(),
      this.workspace.activeTabId(),
      this.tabWidths(),
      this.availableWidth(),
      TAB_GAP_PX
    )
  );

  readonly overflowTabs = computed(() => {
    const hidden = this.overflowTabIds();
    return this.workspace.tabs().filter((t) => hidden.has(t.id));
  });

  readonly visibleTabs = computed(() => {
    const hidden = this.overflowTabIds();
    return this.workspace.tabs().filter((t) => !hidden.has(t.id));
  });

  readonly showGroupedOverflow = computed(
    () => this.overflowTabs().length > 0 && this.overflowSearch().trim().length === 0
  );

  readonly filteredOverflowTabs = computed(() => {
    const q = this.overflowSearch().trim().toLowerCase();
    const list = this.workspace.tabs();
    if (!q) {
      return list;
    }
    return list.filter((t) =>
      `${t.title} ${t.database ?? ''} ${t.table ?? ''} ${t.kind}`.toLowerCase().includes(q)
    );
  });

  readonly overflowTriggerAriaLabel = computed(() => {
    const hiddenCount = this.overflowTabs().length;
    if (hiddenCount > 0) {
      return `Open tab switcher (${hiddenCount} hidden tabs)`;
    }
    return `Open tab switcher (${this.workspace.tabs().length} tabs)`;
  });

  readonly contextMenuTab = computed(() => {
    const menu = this.contextMenu();
    if (!menu) {
      return null;
    }
    return this.workspace.tabs().find((t) => t.id === menu.tabId) ?? null;
  });

  constructor() {
    afterNextRender(() => {
      const stripEl = this.tabStripRef()?.nativeElement;
      if (!stripEl) {
        return;
      }

      if (typeof ResizeObserver !== 'undefined') {
        const observer = new ResizeObserver(() => {
          const nextAvailable = Math.floor(stripEl.clientWidth);
          if (this.availableWidth() !== nextAvailable) {
            this.availableWidth.set(nextAvailable);
          }
          this.measureTabWidths();
        });
        observer.observe(stripEl);
        this.destroyRef.onDestroy(() => observer.disconnect());
      }

      const initialWidth = Math.floor(stripEl.clientWidth);
      if (initialWidth > 0 && this.availableWidth() !== initialWidth) {
        this.availableWidth.set(initialWidth);
      }
      this.measureTabWidths();
    });

    afterRenderEffect({
      read: () => {
        this.workspace.tabs();
        this.measureTabWidths();
      },
    });
  }

  @HostListener('document:pointerdown', ['$event'])
  onDocumentPointerDown(event: PointerEvent): void {
    const menu = this.contextMenu();
    if (!menu) {
      return;
    }
    const target = event.target as Element | null;
    const menuEl = this.hostEl.nativeElement.querySelector('[data-testid="tab-context-menu"]');
    if (!target || !menuEl || !menuEl.contains(target)) {
      this.contextMenu.set(null);
    }
  }

  @HostListener('document:keydown.escape')
  onEscapeKeydown(): void {
    if (this.contextMenu()) {
      this.contextMenu.set(null);
    }
  }

  @HostListener('window:blur')
  onWindowBlur(): void {
    this.contextMenu.set(null);
    this.overflowOpen.set(false);
  }

  tabKindBadge(kind: WorkspaceTab['kind']): { label: string; classes: string } | null {
    switch (kind) {
      case 'overview':
        return {
          label: 'SRV',
          classes: 'bg-slate-500/15 text-slate-700 dark:text-slate-300',
        };
      case 'database':
        return {
          label: 'DB',
          classes: 'bg-cyan-500/15 text-cyan-700 dark:text-cyan-300',
        };
      case 'table':
        return {
          label: 'T',
          classes: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
        };
      case 'create-table':
        return {
          label: '+TBL',
          classes: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
        };
      case 'programmable':
        return {
          label: 'DDL',
          classes: 'bg-amber-500/15 text-amber-700 dark:text-amber-300',
        };
      case 'transfer':
        return {
          label: 'XFR',
          classes: 'bg-purple-500/15 text-purple-700 dark:text-purple-300',
        };
      case 'admin':
        return {
          label: 'ADM',
          classes: 'bg-rose-500/15 text-rose-700 dark:text-rose-300',
        };
      case 'dev-api':
        return {
          label: 'API',
          classes: 'bg-teal-500/15 text-teal-700 dark:text-teal-300',
        };
      case 'sql':
        return {
          label: 'SQL',
          classes: 'bg-blue-500/15 text-blue-700 dark:text-sky-300',
        };
      default:
        return null;
    }
  }

  tabTooltip(tab: WorkspaceTab): string {
    const parts = [tab.title];
    if (tab.database && tab.title !== tab.database) {
      parts.push(`(${tab.database})`);
    }
    if (tab.pinned) {
      parts.push('· Pinned');
    }
    return parts.join(' ');
  }

  closeTab(event: MouseEvent, id: string): void {
    event.stopPropagation();
    this.workspace.closeTab(id);
  }

  unpinTab(event: MouseEvent, id: string): void {
    event.stopPropagation();
    this.workspace.unpinTab(id);
  }

  onTabAuxClick(event: MouseEvent, tab: WorkspaceTab): void {
    if (event.button === 1) {
      event.preventDefault();
      event.stopPropagation();
      this.workspace.closeTab(tab.id);
    }
  }

  openContextMenu(event: MouseEvent, tab: WorkspaceTab): void {
    event.preventDefault();
    event.stopPropagation();
    const maxX = Math.max(8, (typeof window !== 'undefined' ? window.innerWidth : 1024) - 216);
    const maxY = Math.max(8, (typeof window !== 'undefined' ? window.innerHeight : 768) - 260);
    const x = Math.max(8, Math.min(event.clientX, maxX));
    const y = Math.max(8, Math.min(event.clientY, maxY));
    this.contextMenu.set({ tabId: tab.id, x, y });
  }

  runContextAction(
    action:
      | 'toggle-pin'
      | 'save-filter'
      | 'duplicate'
      | 'close'
      | 'close-others'
      | 'close-right'
      | 'close-left'
      | 'close-all',
    tabId: string
  ): void {
    this.contextMenu.set(null);
    switch (action) {
      case 'toggle-pin':
        this.workspace.togglePinTab(tabId);
        break;
      case 'save-filter':
        this.workspace.activeTabId.set(tabId);
        this.savedTableFilters.requestOpenSavePopover(tabId);
        break;
      case 'duplicate':
        this.workspace.duplicateTab(tabId);
        break;
      case 'close':
        this.workspace.closeTab(tabId);
        break;
      case 'close-others':
        this.workspace.closeOtherTabs(tabId);
        break;
      case 'close-right':
        this.workspace.closeTabsToRight(tabId);
        break;
      case 'close-left':
        this.workspace.closeTabsToLeft(tabId);
        break;
      case 'close-all':
        this.workspace.closeAllTabs();
        break;
    }
  }

  toggleOverflowMenu(): void {
    if (this.overflowOpen()) {
      this.closeOverflowMenu();
    } else {
      this.contextMenu.set(null);
      this.overflowSearch.set('');
      this.overflowOpen.set(true);
      setTimeout(() => this.overflowSearchRef()?.nativeElement.focus());
    }
  }

  closeOverflowMenu(): void {
    this.overflowOpen.set(false);
    this.overflowSearch.set('');
  }

  selectTabFromOverflow(id: string): void {
    this.workspace.activeTabId.set(id);
    this.closeOverflowMenu();
  }

  closeAllFromOverflow(): void {
    this.workspace.closeAllTabs();
    this.closeOverflowMenu();
  }

  private measureTabWidths(): void {
    const measureEl = this.measureRowRef()?.nativeElement;
    if (!measureEl) {
      return;
    }

    const nextWidths = new Map<string, number>();
    const children = measureEl.querySelectorAll<HTMLElement>('[data-measure-tab]');
    children.forEach((child) => {
      const id = child.getAttribute('data-measure-tab');
      if (!id) {
        return;
      }
      const w = Math.ceil(child.getBoundingClientRect().width || child.offsetWidth);
      if (w > 0) {
        nextWidths.set(id, w);
      }
    });

    if (nextWidths.size > 0 && !widthMapsEqual(this.tabWidths(), nextWidths)) {
      this.tabWidths.set(nextWidths);
    }
  }
}

function widthMapsEqual(
  a: ReadonlyMap<string, number>,
  b: ReadonlyMap<string, number>
): boolean {
  if (a.size !== b.size) {
    return false;
  }
  for (const [key, val] of a) {
    if (b.get(key) !== val) {
      return false;
    }
  }
  return true;
}
