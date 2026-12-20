export type SqlTokenKind =
  | 'keyword'
  | 'type'
  | 'identifier'
  | 'string'
  | 'number'
  | 'comment'
  | 'plain';

export interface SqlToken {
  kind: SqlTokenKind;
  text: string;
}

const SQL_KEYWORDS = new Set<string>([
  'ALTER',
  'TABLE',
  'ADD',
  'DROP',
  'MODIFY',
  'CHANGE',
  'COLUMN',
  'CONSTRAINT',
  'PRIMARY',
  'KEY',
  'FOREIGN',
  'REFERENCES',
  'UNIQUE',
  'INDEX',
  'FULLTEXT',
  'SPATIAL',
  'CHECK',
  'ON',
  'DELETE',
  'UPDATE',
  'CASCADE',
  'RESTRICT',
  'SET',
  'NULL',
  'NO',
  'ACTION',
  'NOT',
  'DEFAULT',
  'AUTO_INCREMENT',
  'IDENTITY',
  'CREATE',
  'USING',
  'COMMENT',
  'ENGINE',
  'IF',
  'EXISTS',
  'RENAME',
  'TO',
  'AS',
  'SELECT',
  'FROM',
  'WHERE',
  'AND',
  'OR',
  'INSERT',
  'INTO',
  'VALUES',
  'BEGIN',
  'COMMIT',
  'ROLLBACK',
  'PRAGMA',
  'CONCURRENTLY',
  'DEFERRABLE',
  'INITIALLY',
  'DEFERRED',
  'IMMEDIATE',
  'VALIDATE',
]);

const SQL_TYPES = new Set<string>([
  'BTREE',
  'HASH',
  'GIN',
  'GIST',
  'BRIN',
  'INT',
  'INTEGER',
  'BIGINT',
  'SMALLINT',
  'TINYINT',
  'MEDIUMINT',
  'VARCHAR',
  'CHAR',
  'TEXT',
  'LONGTEXT',
  'MEDIUMTEXT',
  'TINYTEXT',
  'BOOLEAN',
  'BOOL',
  'DECIMAL',
  'NUMERIC',
  'FLOAT',
  'DOUBLE',
  'REAL',
  'DATE',
  'DATETIME',
  'TIMESTAMP',
  'TIMESTAMPTZ',
  'TIME',
  'JSON',
  'JSONB',
  'UUID',
  'BLOB',
  'BYTEA',
  'SERIAL',
  'BIGSERIAL',
  'SMALLSERIAL',
  'UNSIGNED',
  'INNODB',
  'MYISAM',
]);

function skipQuotedEnd(sql: string, start: number): number {
  const ch = sql[start];
  if (ch === '-' && sql[start + 1] === '-') {
    let i = start + 2;
    while (i < sql.length && sql[i] !== '\n') {
      i++;
    }
    return i;
  }
  if (ch === '/' && sql[start + 1] === '*') {
    let i = start + 2;
    while (i + 1 < sql.length && !(sql[i] === '*' && sql[i + 1] === '/')) {
      i++;
    }
    return i + 1 < sql.length ? i + 2 : sql.length;
  }
  if (ch === "'" || ch === '"' || ch === '`') {
    const q = ch;
    let i = start + 1;
    while (i < sql.length) {
      if (sql[i] === '\\' && q !== '`' && i + 1 < sql.length) {
        i += 2;
        continue;
      }
      if (sql[i] === q) {
        if (sql[i + 1] === q) {
          i += 2;
          continue;
        }
        return i + 1;
      }
      i++;
    }
    return sql.length;
  }
  return start;
}

const ALTER_BREAK_2_RE =
  /^(?:ADD\s+(?:CONSTRAINT|FOREIGN\s+KEY|COLUMN|UNIQUE|INDEX|KEY|FULLTEXT|PRIMARY\s+KEY)|MODIFY\s+COLUMN|CHANGE\s+COLUMN|ALTER\s+COLUMN|DROP\s+(?:CONSTRAINT|FOREIGN\s+KEY|INDEX|COLUMN|PRIMARY\s+KEY))\b/i;

const ALTER_BREAK_4_RE = /^(?:REFERENCES|ON\s+DELETE|ON\s+UPDATE)\b/i;

const ALTER_FK_AFTER_CONSTRAINT_RE = /^FOREIGN\s+KEY\s*\(/i;

const CREATE_INDEX_BREAK_RE = /^(?:ON|USING)\b/i;

function isWordBoundaryBefore(s: string, i: number): boolean {
  if (i === 0) {
    return true;
  }
  return !/[A-Za-z0-9_$]/.test(s[i - 1]);
}

function formatSingleLineStatement(stmt: string): string {
  const s = stmt.trim();
  const isAlter = /^ALTER\s+TABLE\b/i.test(s);
  const isCreateIndex = /^CREATE\s+(?:UNIQUE\s+)?INDEX\b/i.test(s);
  if (!isAlter && !isCreateIndex) {
    return s;
  }

  let out = '';
  let sawAddConstraint = false;

  for (let i = 0; i < s.length; ) {
    const ch = s[i];
    if (
      ch === "'" ||
      ch === '"' ||
      ch === '`' ||
      (ch === '-' && s[i + 1] === '-') ||
      (ch === '/' && s[i + 1] === '*')
    ) {
      const end = skipQuotedEnd(s, i);
      out += s.slice(i, end);
      i = end;
      continue;
    }

    if (i > 0 && isWordBoundaryBefore(s, i)) {
      const rest = s.slice(i);
      if (isAlter) {
        const m2 = ALTER_BREAK_2_RE.exec(rest);
        if (m2) {
          out = out.trimEnd() + '\n  ' + m2[0];
          if (/^ADD\s+CONSTRAINT\b/i.test(m2[0])) {
            sawAddConstraint = true;
          }
          i += m2[0].length;
          continue;
        }
        if (sawAddConstraint) {
          const mFk = ALTER_FK_AFTER_CONSTRAINT_RE.exec(rest);
          if (mFk) {
            out = out.trimEnd() + '\n    ' + mFk[0];
            sawAddConstraint = false;
            i += mFk[0].length;
            continue;
          }
        }
        const m4 = ALTER_BREAK_4_RE.exec(rest);
        if (m4) {
          out = out.trimEnd() + '\n    ' + m4[0];
          i += m4[0].length;
          continue;
        }
      } else if (isCreateIndex) {
        const mIdx = CREATE_INDEX_BREAK_RE.exec(rest);
        if (mIdx) {
          out = out.trimEnd() + '\n  ' + mIdx[0];
          i += mIdx[0].length;
          continue;
        }
      }
    }

    out += ch;
    i++;
  }

  return out;
}

export function formatDDLPreview(sql: string): string {
  const trimmed = (sql ?? '').trim();
  if (!trimmed) {
    return '';
  }
  if (trimmed.includes('\n')) {
    return trimmed
      .split('\n')
      .map((line) => {
        const lt = line.trim();
        if (/^(?:ALTER\s+TABLE|CREATE\s+(?:UNIQUE\s+)?INDEX)\b/i.test(lt)) {
          return formatSingleLineStatement(lt);
        }
        return line;
      })
      .join('\n');
  }
  return formatSingleLineStatement(trimmed);
}

export function tokenizeSql(sql: string): SqlToken[] {
  const tokens: SqlToken[] = [];
  const push = (kind: SqlTokenKind, text: string) => {
    if (!text) {
      return;
    }
    const prev = tokens[tokens.length - 1];
    if (kind === 'plain' && prev && prev.kind === 'plain') {
      prev.text += text;
      return;
    }
    tokens.push({ kind, text });
  };

  for (let i = 0; i < sql.length; ) {
    const ch = sql[i];

    if (ch === '-' && sql[i + 1] === '-') {
      const end = skipQuotedEnd(sql, i);
      push('comment', sql.slice(i, end));
      i = end;
      continue;
    }
    if (ch === '/' && sql[i + 1] === '*') {
      const end = skipQuotedEnd(sql, i);
      push('comment', sql.slice(i, end));
      i = end;
      continue;
    }
    if (ch === "'") {
      const end = skipQuotedEnd(sql, i);
      push('string', sql.slice(i, end));
      i = end;
      continue;
    }
    if (ch === '`' || ch === '"') {
      const end = skipQuotedEnd(sql, i);
      push('identifier', sql.slice(i, end));
      i = end;
      continue;
    }
    if (ch >= '0' && ch <= '9') {
      let end = i + 1;
      while (end < sql.length && /[0-9.]/.test(sql[end])) {
        end++;
      }
      push('number', sql.slice(i, end));
      i = end;
      continue;
    }
    if (/[A-Za-z_]/.test(ch)) {
      let end = i + 1;
      while (end < sql.length && /[A-Za-z0-9_$]/.test(sql[end])) {
        end++;
      }
      const word = sql.slice(i, end);
      const upper = word.toUpperCase();
      if (SQL_KEYWORDS.has(upper)) {
        push('keyword', word);
      } else if (SQL_TYPES.has(upper)) {
        push('type', word);
      } else {
        push('plain', word);
      }
      i = end;
      continue;
    }

    push('plain', ch);
    i++;
  }

  return tokens;
}
