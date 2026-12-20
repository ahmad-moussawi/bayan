import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Injectable, computed, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { AuthResponse, LoginRequest, SessionInfo, TestConnectionResponse } from '../models/session.model';

const CONNECTION_DROP_MESSAGE_RE =
  /active database session required|broken pipe|connection reset|connection refused|server has gone away|lost connection|invalid connection|bad connection|unexpected eof|\beof\b|conn closed|connection closed|closed pool|closed network connection|terminating connection|database system is shutting down|ssh:.*(disconnect|eof|closed|reset|channel open)|dial tcp.*refused|i\/o timeout|failed to fetch|unknown error/i;

export function isConnectionDroppedMessage(message: string): boolean {
  if (!message) {
    return false;
  }
  return CONNECTION_DROP_MESSAGE_RE.test(message);
}

export function isConnectionDroppedError(err: unknown): boolean {
  if (err instanceof HttpErrorResponse) {
    if (err.status === 0 || err.status === 401 || err.status === 502 || err.status === 503 || err.status === 504) {
      return true;
    }
    const body = err.error as { error?: string; message?: string } | null;
    if (body?.error === 'unauthorized') {
      return true;
    }
    if (body?.message && isConnectionDroppedMessage(body.message)) {
      return true;
    }
    if (err.message && isConnectionDroppedMessage(err.message)) {
      return true;
    }
    return false;
  }
  if (err instanceof Error && err.message) {
    return isConnectionDroppedMessage(err.message);
  }
  if (typeof err === 'string') {
    return isConnectionDroppedMessage(err);
  }
  return false;
}

@Injectable({ providedIn: 'root' })
export class AuthService {
  private readonly http = inject(HttpClient);
  private authSeq = 0;
  private lastLoginReq: LoginRequest | null = null;

  readonly session = signal<SessionInfo | null>(null);
  readonly csrfToken = signal<string | null>(null);
  readonly checking = signal<boolean>(true);
  readonly loggingIn = signal<boolean>(false);
  readonly reconnecting = signal<boolean>(false);
  readonly error = signal<string | null>(null);
  readonly connectionLost = signal<string | null>(null);
  readonly reconnectSeq = signal<number>(0);

  readonly connected = computed(() => this.session() !== null);

  constructor() {
    void this.checkSession();
  }

  markConnectionLost(reason: string): void {
    if (!this.connected()) {
      return;
    }
    this.connectionLost.set(reason || 'Connection to the database was lost.');
  }

  clearConnectionLost(): void {
    if (this.connectionLost() !== null) {
      this.connectionLost.set(null);
    }
  }

  hasStoredReconnectCredentials(): boolean {
    return this.lastLoginReq !== null;
  }

  private applyAuthResponse(res: AuthResponse): void {
    if (res.connected && res.session) {
      this.session.set(res.session);
      this.csrfToken.set(res.csrfToken ?? null);
      this.connectionLost.set(null);
      return;
    }
    this.session.set(null);
    this.csrfToken.set(null);
    this.connectionLost.set(null);
  }

  async checkSession(): Promise<void> {
    const seq = ++this.authSeq;
    this.checking.set(true);
    try {
      const res = await firstValueFrom(this.http.get<AuthResponse>('/api/v1/auth/me'));
      if (seq !== this.authSeq) {
        return;
      }
      this.applyAuthResponse(res);
    } catch {
      if (seq !== this.authSeq) {
        return;
      }
      this.session.set(null);
      this.csrfToken.set(null);
      this.connectionLost.set(null);
    } finally {
      if (seq === this.authSeq) {
        this.checking.set(false);
      }
    }
  }

  async login(req: LoginRequest): Promise<boolean> {
    const seq = ++this.authSeq;
    this.loggingIn.set(true);
    this.error.set(null);
    try {
      const res = await firstValueFrom(this.http.post<AuthResponse>('/api/v1/auth/login', req));
      if (seq !== this.authSeq) {
        return false;
      }
      if (res.connected && res.session) {
        this.lastLoginReq = { ...req };
        this.applyAuthResponse(res);
        return true;
      }
      this.error.set('Login failed');
      return false;
    } catch (err: unknown) {
      if (seq === this.authSeq) {
        this.error.set(extractApiError(err, 'Unable to connect to database server'));
      }
      return false;
    } finally {
      if (seq === this.authSeq) {
        this.loggingIn.set(false);
      }
    }
  }

  async reconnect(fallbackReq?: LoginRequest): Promise<'reconnected' | 'needs_credentials' | 'failed'> {
    const req = this.lastLoginReq ?? fallbackReq ?? null;
    if (!req) {
      return 'needs_credentials';
    }
    this.reconnecting.set(true);
    try {
      const ok = await this.login(req);
      if (ok) {
        this.clearConnectionLost();
        this.reconnectSeq.update((n) => n + 1);
        return 'reconnected';
      }
      this.connectionLost.set(this.error() || 'Unable to reconnect to database server');
      return 'failed';
    } finally {
      this.reconnecting.set(false);
    }
  }

  async testConnection(req: LoginRequest): Promise<TestConnectionResponse> {
    return firstValueFrom(
      this.http.post<TestConnectionResponse>('/api/v1/auth/test', req)
    );
  }

  async logout(): Promise<void> {
    const seq = ++this.authSeq;
    this.lastLoginReq = null;
    try {
      await firstValueFrom(this.http.post('/api/v1/auth/logout', {}));
    } catch {
      // Clear client state regardless of server/session expiration.
    } finally {
      if (seq === this.authSeq) {
        this.session.set(null);
        this.csrfToken.set(null);
        this.error.set(null);
        this.connectionLost.set(null);
      }
    }
  }
}

export function extractApiError(err: unknown, fallback: string): string {
  if (err instanceof HttpErrorResponse) {
    const body = err.error as { message?: string } | null;
    if (body && typeof body.message === 'string' && body.message.trim() !== '') {
      return body.message;
    }
    if (err.message) {
      return err.message;
    }
  }
  if (err instanceof Error && err.message) {
    return err.message;
  }
  return fallback;
}
