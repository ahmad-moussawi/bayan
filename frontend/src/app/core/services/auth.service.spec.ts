import { HttpErrorResponse } from '@angular/common/http';
import {
  isConnectionDroppedError,
  isConnectionDroppedMessage,
} from './auth.service';

describe('connection drop detection', () => {
  it('detects HTTP statuses and dropped-connection error messages', () => {
    expect(isConnectionDroppedError(new HttpErrorResponse({ status: 0 }))).toBe(true);
    expect(isConnectionDroppedError(new HttpErrorResponse({ status: 401 }))).toBe(true);
    expect(isConnectionDroppedError(new HttpErrorResponse({ status: 502 }))).toBe(true);
    expect(isConnectionDroppedError(new HttpErrorResponse({ status: 503 }))).toBe(true);
    expect(isConnectionDroppedError(new HttpErrorResponse({ status: 504 }))).toBe(true);
    expect(
      isConnectionDroppedError(
        new HttpErrorResponse({
          status: 400,
          error: { error: 'db_error', message: 'Error 2006: MySQL server has gone away' },
        })
      )
    ).toBe(true);

    expect(isConnectionDroppedMessage('broken pipe')).toBe(true);
    expect(isConnectionDroppedMessage('write tcp: connection reset by peer')).toBe(true);
    expect(isConnectionDroppedMessage('conn closed')).toBe(true);
    expect(isConnectionDroppedMessage('active database session required')).toBe(true);
    expect(isConnectionDroppedMessage('unexpected EOF')).toBe(true);
    expect(isConnectionDroppedMessage('ssh: session closed')).toBe(true);
  });

  it('ignores normal SQL and validation errors', () => {
    expect(
      isConnectionDroppedError(
        new HttpErrorResponse({
          status: 400,
          error: { error: 'db_error', message: "You have an error in your SQL syntax near 'FROM'" },
        })
      )
    ).toBe(false);
    expect(isConnectionDroppedMessage('Table "users" does not exist')).toBe(false);
    expect(isConnectionDroppedMessage('duplicate key value violates unique constraint')).toBe(false);
    expect(isConnectionDroppedMessage('')).toBe(false);
  });
});
