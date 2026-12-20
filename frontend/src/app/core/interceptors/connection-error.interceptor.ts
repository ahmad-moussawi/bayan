import { HttpInterceptorFn, HttpResponse } from '@angular/common/http';
import { inject } from '@angular/core';
import { catchError, tap, throwError } from 'rxjs';
import {
  AuthService,
  extractApiError,
  isConnectionDroppedError,
  isConnectionDroppedMessage,
} from '../services/auth.service';

const IGNORED_API_PREFIXES = [
  '/api/v1/auth/',
  '/api/v1/health',
  '/api/v1/config',
  '/api/v1/connections',
  '/api/v1/local/',
];

export const connectionErrorInterceptor: HttpInterceptorFn = (req, next) => {
  if (!req.url.startsWith('/api/')) {
    return next(req);
  }
  if (IGNORED_API_PREFIXES.some((prefix) => req.url.startsWith(prefix))) {
    return next(req);
  }

  const auth = inject(AuthService);

  return next(req).pipe(
    tap((event) => {
      if (!(event instanceof HttpResponse)) {
        return;
      }
      if (!auth.connected()) {
        return;
      }
      if (req.url.includes('/api/v1/query/execute')) {
        const body = event.body as { results?: Array<{ error?: string }> } | null;
        const droppedErr = body?.results?.find(
          (r) => typeof r.error === 'string' && isConnectionDroppedMessage(r.error)
        )?.error;
        if (droppedErr) {
          auth.markConnectionLost(droppedErr);
          return;
        }
      }
      auth.clearConnectionLost();
    }),
    catchError((err: unknown) => {
      if (auth.connected() && isConnectionDroppedError(err)) {
        auth.markConnectionLost(extractApiError(err, 'Database connection lost'));
      }
      return throwError(() => err);
    })
  );
};
