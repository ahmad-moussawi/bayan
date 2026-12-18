import { Injectable, signal } from '@angular/core';
import { QueryHistoryEntry, SavedSnippet } from '../models/database.model';

const HISTORY_KEY = 'bayan_query_history';
const SNIPPETS_KEY = 'bayan_saved_snippets';
const MAX_HISTORY = 100;

@Injectable({ providedIn: 'root' })
export class QueryLibraryService {
  readonly history = signal<QueryHistoryEntry[]>(this.readStorage<QueryHistoryEntry[]>(HISTORY_KEY, []));
  readonly snippets = signal<SavedSnippet[]>(this.readStorage<SavedSnippet[]>(SNIPPETS_KEY, []));

  recordHistory(entry: Omit<QueryHistoryEntry, 'id' | 'executedAt'>): void {
    const item: QueryHistoryEntry = {
      ...entry,
      id: `h-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      executedAt: new Date().toISOString(),
    };
    this.history.update((list) => {
      const next = [item, ...list].slice(0, MAX_HISTORY);
      this.writeStorage(HISTORY_KEY, next);
      return next;
    });
  }

  clearHistory(): void {
    this.history.set([]);
    this.writeStorage(HISTORY_KEY, []);
  }

  saveSnippet(name: string, sql: string, database?: string): void {
    const trimmed = name.trim();
    if (!trimmed || !sql.trim()) {
      return;
    }
    const item: SavedSnippet = {
      id: `s-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      name: trimmed,
      database: database || undefined,
      sql,
      createdAt: new Date().toISOString(),
    };
    this.snippets.update((list) => {
      const next = [item, ...list];
      this.writeStorage(SNIPPETS_KEY, next);
      return next;
    });
  }

  deleteSnippet(id: string): void {
    this.snippets.update((list) => {
      const next = list.filter((s) => s.id !== id);
      this.writeStorage(SNIPPETS_KEY, next);
      return next;
    });
  }

  private readStorage<T>(key: string, fallback: T): T {
    try {
      const raw = localStorage.getItem(key);
      if (!raw) {
        return fallback;
      }
      return JSON.parse(raw) as T;
    } catch {
      return fallback;
    }
  }

  private writeStorage(key: string, value: unknown): void {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch {
      // Ignore storage quota or disabled storage errors
    }
  }
}
