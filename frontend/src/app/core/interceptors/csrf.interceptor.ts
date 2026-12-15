import { HttpInterceptorFn } from '@angular/common/http';
import { inject } from '@angular/core';
import { AuthService } from '../services/auth.service';

const MUTATING_METHODS = new Set(['POST', 'PATCH', 'PUT', 'DELETE']);
const PUBLIC_API_PREFIXES = [
  '/api/v1/health',
  '/api/v1/config',
  '/api/v1/auth/login',
  '/api/v1/auth/test',
  '/api/v1/auth/me',
  '/api/v1/connections',
  '/api/v1/local/',
];

export const csrfInterceptor: HttpInterceptorFn = (req, next) => {
  if (!req.url.startsWith('/api/')) {
    return next(req);
  }

  const auth = inject(AuthService);
  const headers: Record<string, string> = {};

  const sessionId = auth.session()?.id;
  if (sessionId && !PUBLIC_API_PREFIXES.some((prefix) => req.url.startsWith(prefix))) {
    headers['X-WooDB-Session-ID'] = sessionId;
  }

  if (MUTATING_METHODS.has(req.method.toUpperCase())) {
    const csrf = auth.csrfToken();
    if (csrf) {
      headers['X-WooDB-CSRF'] = csrf;
    }
  }

  if (Object.keys(headers).length === 0) {
    return next(req);
  }

  return next(req.clone({ setHeaders: headers }));
};
