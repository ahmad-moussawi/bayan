import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Injectable, computed, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { AuthResponse, LoginRequest, SessionInfo, TestConnectionResponse } from '../models/session.model';

@Injectable({ providedIn: 'root' })
export class AuthService {
  private readonly http = inject(HttpClient);

  readonly session = signal<SessionInfo | null>(null);
  readonly csrfToken = signal<string | null>(null);
  readonly checking = signal<boolean>(true);
  readonly loggingIn = signal<boolean>(false);
  readonly error = signal<string | null>(null);

  readonly connected = computed(() => this.session() !== null);

  constructor() {
    void this.checkSession();
  }

  async checkSession(): Promise<void> {
    this.checking.set(true);
    try {
      const res = await firstValueFrom(this.http.get<AuthResponse>('/api/v1/auth/me'));
      if (res.connected && res.session) {
        this.session.set(res.session);
        this.csrfToken.set(res.csrfToken ?? null);
      } else {
        this.session.set(null);
        this.csrfToken.set(null);
      }
    } catch {
      this.session.set(null);
      this.csrfToken.set(null);
    } finally {
      this.checking.set(false);
    }
  }

  async login(req: LoginRequest): Promise<boolean> {
    this.loggingIn.set(true);
    this.error.set(null);
    try {
      const res = await firstValueFrom(this.http.post<AuthResponse>('/api/v1/auth/login', req));
      if (res.connected && res.session) {
        this.session.set(res.session);
        this.csrfToken.set(res.csrfToken ?? null);
        return true;
      }
      this.error.set('Login failed');
      return false;
    } catch (err: unknown) {
      this.error.set(extractApiError(err, 'Unable to connect to database server'));
      return false;
    } finally {
      this.loggingIn.set(false);
    }
  }

  async testConnection(req: LoginRequest): Promise<TestConnectionResponse> {
    return firstValueFrom(
      this.http.post<TestConnectionResponse>('/api/v1/auth/test', req)
    );
  }

  async logout(): Promise<void> {
    try {
      await firstValueFrom(this.http.post('/api/v1/auth/logout', {}));
    } catch {
      // Clear client state regardless of server/session expiration.
    } finally {
      this.session.set(null);
      this.csrfToken.set(null);
      this.error.set(null);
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
