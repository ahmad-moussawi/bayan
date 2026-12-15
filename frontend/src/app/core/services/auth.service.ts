import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Injectable, computed, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { AuthResponse, LoginRequest, SessionInfo, TestConnectionResponse } from '../models/session.model';

@Injectable({ providedIn: 'root' })
export class AuthService {
  private readonly http = inject(HttpClient);
  private authSeq = 0;

  readonly session = signal<SessionInfo | null>(null);
  readonly csrfToken = signal<string | null>(null);
  readonly checking = signal<boolean>(true);
  readonly loggingIn = signal<boolean>(false);
  readonly error = signal<string | null>(null);

  readonly connected = computed(() => this.session() !== null);

  constructor() {
    void this.checkSession();
  }

  private applyAuthResponse(res: AuthResponse): void {
    if (res.connected && res.session) {
      this.session.set(res.session);
      this.csrfToken.set(res.csrfToken ?? null);
      return;
    }
    this.session.set(null);
    this.csrfToken.set(null);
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

  async testConnection(req: LoginRequest): Promise<TestConnectionResponse> {
    return firstValueFrom(
      this.http.post<TestConnectionResponse>('/api/v1/auth/test', req)
    );
  }

  async logout(): Promise<void> {
    const seq = ++this.authSeq;
    try {
      await firstValueFrom(this.http.post('/api/v1/auth/logout', {}));
    } catch {
      // Clear client state regardless of server/session expiration.
    } finally {
      if (seq === this.authSeq) {
        this.session.set(null);
        this.csrfToken.set(null);
        this.error.set(null);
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
