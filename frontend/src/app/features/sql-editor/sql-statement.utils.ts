export type SqlDialect = 'mysql' | 'mariadb' | 'postgres' | 'sqlite';

export interface SqlStatementSpan {
  text: string;
  textStart: number;
  textEnd: number;
  rangeStart: number;
  rangeEnd: number;
}

function isIdentChar(ch: string): boolean {
  const code = ch.charCodeAt(0);
  return (
    (code >= 48 && code <= 57) ||
    (code >= 65 && code <= 90) ||
    (code >= 97 && code <= 122) ||
    ch === '_'
  );
}

function matchDollarTag(sql: string, pos: number): string | null {
  if (sql[pos] !== '$') {
    return null;
  }
  const n = sql.length;
  let i = pos + 1;
  if (i < n && sql[i] === '$') {
    return '$$';
  }
  if (i >= n) {
    return null;
  }
  const first = sql[i];
  const isFirstValid =
    (first >= 'a' && first <= 'z') || (first >= 'A' && first <= 'Z') || first === '_';
  if (!isFirstValid) {
    return null;
  }
  i++;
  while (i < n && isIdentChar(sql[i])) {
    i++;
  }
  if (i < n && sql[i] === '$') {
    return sql.slice(pos, i + 1);
  }
  return null;
}

function hasExecutableToken(fragment: string, dialect: SqlDialect): boolean {
  const isPG = dialect === 'postgres';
  const isMySQL = dialect === 'mysql' || dialect === 'mariadb';
  const n = fragment.length;
  let i = 0;

  while (i < n) {
    const ch = fragment[i];
    if (ch <= ' ') {
      i++;
      continue;
    }
    if (ch === ';') {
      i++;
      continue;
    }
    if (ch === '-' && i + 1 < n && fragment[i + 1] === '-') {
      i += 2;
      while (i < n && fragment[i] !== '\n') {
        i++;
      }
      continue;
    }
    if (isMySQL && ch === '#') {
      i++;
      while (i < n && fragment[i] !== '\n') {
        i++;
      }
      continue;
    }
    if (ch === '/' && i + 1 < n && fragment[i + 1] === '*') {
      i += 2;
      let depth = 1;
      while (i < n && depth > 0) {
        if (isPG && fragment[i] === '/' && i + 1 < n && fragment[i + 1] === '*') {
          depth++;
          i += 2;
          continue;
        }
        if (fragment[i] === '*' && i + 1 < n && fragment[i + 1] === '/') {
          depth--;
          i += 2;
          continue;
        }
        i++;
      }
      continue;
    }
    return true;
  }
  return false;
}

/**
 * Splits a SQL script into top-level statement spans, respecting string literals,
 * quoted identifiers, Postgres dollar-quoted strings, and SQL comments.
 */
export function splitSqlStatements(
  sql: string,
  dialect: SqlDialect = 'mysql'
): SqlStatementSpan[] {
  const isPG = dialect === 'postgres';
  const isMySQL = dialect === 'mysql' || dialect === 'mariadb';
  const isSQLite = dialect === 'sqlite';
  const n = sql.length;

  const spans: SqlStatementSpan[] = [];
  let rangeStart = 0;
  let i = 0;

  const emitSpan = (rangeEnd: number) => {
    const raw = sql.slice(rangeStart, rangeEnd);
    if (!hasExecutableToken(raw, dialect)) {
      return;
    }
    let lead = 0;
    while (lead < raw.length && raw[lead] <= ' ') {
      lead++;
    }
    let trail = raw.length;
    while (trail > lead && raw[trail - 1] <= ' ') {
      trail--;
    }
    if (trail <= lead) {
      return;
    }
    spans.push({
      text: raw.slice(lead, trail),
      textStart: rangeStart + lead,
      textEnd: rangeStart + trail,
      rangeStart,
      rangeEnd,
    });
  };

  while (i < n) {
    const ch = sql[i];

    // Line comment --
    if (ch === '-' && i + 1 < n && sql[i + 1] === '-') {
      i += 2;
      while (i < n && sql[i] !== '\n') {
        i++;
      }
      continue;
    }

    // MySQL # line comment
    if (isMySQL && ch === '#') {
      i++;
      while (i < n && sql[i] !== '\n') {
        i++;
      }
      continue;
    }

    // Block comment /* ... */ (nested in Postgres)
    if (ch === '/' && i + 1 < n && sql[i + 1] === '*') {
      i += 2;
      let depth = 1;
      while (i < n && depth > 0) {
        if (isPG && sql[i] === '/' && i + 1 < n && sql[i + 1] === '*') {
          depth++;
          i += 2;
          continue;
        }
        if (sql[i] === '*' && i + 1 < n && sql[i + 1] === '/') {
          depth--;
          i += 2;
          continue;
        }
        i++;
      }
      continue;
    }

    // Postgres E'...' escaped string literal
    if (
      isPG &&
      (ch === 'E' || ch === 'e') &&
      i + 1 < n &&
      sql[i + 1] === "'" &&
      (i === 0 || !isIdentChar(sql[i - 1]))
    ) {
      i += 2;
      while (i < n) {
        if (sql[i] === '\\' && i + 1 < n) {
          i += 2;
          continue;
        }
        if (sql[i] === "'") {
          if (i + 1 < n && sql[i + 1] === "'") {
            i += 2;
            continue;
          }
          i++;
          break;
        }
        i++;
      }
      continue;
    }

    // Single-quoted string literal
    if (ch === "'") {
      i++;
      while (i < n) {
        if (isMySQL && sql[i] === '\\' && i + 1 < n) {
          i += 2;
          continue;
        }
        if (sql[i] === "'") {
          if (i + 1 < n && sql[i + 1] === "'") {
            i += 2;
            continue;
          }
          i++;
          break;
        }
        i++;
      }
      continue;
    }

    // Double-quoted identifier / string
    if (ch === '"') {
      i++;
      while (i < n) {
        if (isMySQL && sql[i] === '\\' && i + 1 < n) {
          i += 2;
          continue;
        }
        if (sql[i] === '"') {
          if (i + 1 < n && sql[i + 1] === '"') {
            i += 2;
            continue;
          }
          i++;
          break;
        }
        i++;
      }
      continue;
    }

    // Backtick identifier (MySQL / MariaDB / SQLite)
    if ((isMySQL || isSQLite) && ch === '`') {
      i++;
      while (i < n) {
        if (sql[i] === '`') {
          if (i + 1 < n && sql[i + 1] === '`') {
            i += 2;
            continue;
          }
          i++;
          break;
        }
        i++;
      }
      continue;
    }

    // Bracket identifier (SQLite)
    if (isSQLite && ch === '[') {
      i++;
      while (i < n && sql[i] !== ']') {
        i++;
      }
      if (i < n) {
        i++;
      }
      continue;
    }

    // Postgres dollar-quoted string $tag$...$tag$
    if (isPG && ch === '$') {
      const tag = matchDollarTag(sql, i);
      if (tag) {
        const closeIdx = sql.indexOf(tag, i + tag.length);
        if (closeIdx === -1) {
          i = n;
        } else {
          i = closeIdx + tag.length;
        }
        continue;
      }
    }

    // Statement terminator
    if (ch === ';') {
      emitSpan(i + 1);
      rangeStart = i + 1;
      i++;
      continue;
    }

    i++;
  }

  if (rangeStart < n) {
    emitSpan(n);
  }

  return spans;
}

/**
 * Returns the number of executable top-level SQL statements in `doc`.
 */
export function countSqlStatements(doc: string, dialect: SqlDialect = 'mysql'): number {
  return splitSqlStatements(doc, dialect).length;
}

/**
 * Extracts the SQL text to execute:
 * - If text is selected (non-empty after trim), returns the selected text.
 * - Otherwise, returns the single statement at (or immediately before) the cursor.
 */
export function extractRunnableSql(
  doc: string,
  selectionFrom: number,
  selectionTo: number,
  dialect: SqlDialect = 'mysql'
): string {
  const from = Math.max(0, Math.min(selectionFrom, selectionTo, doc.length));
  const to = Math.max(0, Math.min(Math.max(selectionFrom, selectionTo), doc.length));

  if (from !== to) {
    const selected = doc.slice(from, to).trim();
    if (selected.length > 0) {
      return selected;
    }
  }

  const stmts = splitSqlStatements(doc, dialect);
  if (stmts.length === 0) {
    return doc.trim();
  }
  if (stmts.length === 1) {
    return stmts[0].text;
  }

  const cursor = from;

  // 1. Cursor is inside a statement's trimmed text (inclusive of trailing ';').
  for (const stmt of stmts) {
    if (stmt.textStart <= cursor && cursor <= stmt.textEnd) {
      return stmt.text;
    }
  }

  // 2. Cursor is on the same line right after a statement's semicolon.
  for (const stmt of stmts) {
    if (cursor > stmt.textEnd) {
      const gap = doc.slice(stmt.textEnd, cursor);
      if (/^[ \t]*$/.test(gap)) {
        return stmt.text;
      }
    }
  }

  // 3. Cursor is indented on the same line before a statement starts.
  for (const stmt of stmts) {
    if (cursor >= stmt.rangeStart && cursor < stmt.textStart) {
      const gap = doc.slice(cursor, stmt.textStart);
      if (/^[^\r\n]*$/.test(gap)) {
        return stmt.text;
      }
    }
  }

  // 4. Nearest preceding statement; otherwise first statement after cursor.
  let prev: SqlStatementSpan | null = null;
  for (const stmt of stmts) {
    if (stmt.textEnd < cursor) {
      prev = stmt;
    } else if (!prev) {
      return stmt.text;
    }
  }
  return prev ? prev.text : stmts[0].text;
}
