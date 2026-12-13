import { HttpInterceptorFn } from '@angular/common/http';
import { inject } from '@angular/core';
import { AuthService } from '../services/auth.service';

const MUTATING_METHODS = new Set(['POST', 'PATCH', 'PUT', 'DELETE']);

export const csrfInterceptor: HttpInterceptorFn = (req, next) => {
  if (!req.url.startsWith('/api/') || !MUTATING_METHODS.has(req.method.toUpperCase())) {
    return next(req);
  }

  const csrf = inject(AuthService).csrfToken();
  if (!csrf) {
    return next(req);
  }

  return next(
    req.clone({
      setHeaders: { 'X-WooDB-CSRF': csrf },
    })
  );
};
