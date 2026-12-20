import { ResultColumn } from '../core/models/database.model';

export type JsonTokenKind = 'key' | 'string' | 'number' | 'boolean' | 'null' | 'punct' | 'ws';

export interface JsonToken {
  kind: JsonTokenKind;
  text: string;
}

export function resolveUniqueColumnKeys(columns: ResultColumn[]): string[] {
  const existingNames = new Set<string>();
  for (const col of columns) {
    existingNames.add(col.name || 'column');
  }

  const used = new Set<string>();
  return columns.map((col) => {
    const base = col.name || 'column';
    if (!used.has(base)) {
      used.add(base);
      return base;
    }
    let suffix = 2;
    let candidate = `${base}_${suffix}`;
    while (used.has(candidate) || existingNames.has(candidate)) {
      suffix++;
      candidate = `${base}_${suffix}`;
    }
    used.add(candidate);
    return candidate;
  });
}

export function normalizeJsonCellValue(
  value: unknown,
  columnType?: string,
  parseJsonStrings = true
): unknown {
  if (value === undefined || value === null) {
    return null;
  }
  if (parseJsonStrings && typeof value === 'string' && columnType && /\bjsonb?\b/i.test(columnType)) {
    const trimmed = value.trim();
    if (trimmed.length > 0) {
      try {
        return JSON.parse(trimmed);
      } catch {
        return value;
      }
    }
  }
  return value;
}

export function rowsToJsonObjects(
  columns: ResultColumn[],
  rows: unknown[][],
  parseJsonStrings = true
): Record<string, unknown>[] {
  const keys = resolveUniqueColumnKeys(columns);
  return rows.map((row) => {
    const obj: Record<string, unknown> = {};
    for (let i = 0; i < keys.length; i++) {
      obj[keys[i]] = normalizeJsonCellValue(row[i], columns[i]?.type, parseJsonStrings);
    }
    return obj;
  });
}

export function formatRowSummary(obj: Record<string, unknown>, maxChars = 96): string {
  const keys = Object.keys(obj);
  if (keys.length === 0) {
    return '{}';
  }
  const parts: string[] = [];
  let len = 4; // "{ " + " }"
  let truncated = false;

  for (let i = 0; i < keys.length; i++) {
    const k = keys[i];
    const encodedVal = JSON.stringify(obj[k]);
    const valPreview =
      encodedVal !== undefined && encodedVal.length > 36
        ? `${encodedVal.slice(0, 33)}…`
        : (encodedVal ?? 'null');
    const entry = `${JSON.stringify(k)}: ${valPreview}`;
    const sep = parts.length > 0 ? 2 : 0;
    if (parts.length > 0 && len + sep + entry.length + 3 > maxChars) {
      truncated = true;
      break;
    }
    parts.push(entry);
    len += sep + entry.length;
    if (parts.length >= 4 && i < keys.length - 1) {
      truncated = true;
      break;
    }
  }

  const body = parts.join(', ');
  return truncated ? `{ ${body}, … }` : `{ ${body} }`;
}

export function tokenizeJson(jsonText: string): JsonToken[] {
  const tokens: JsonToken[] = [];
  const len = jsonText.length;
  let i = 0;

  while (i < len) {
    const ch = jsonText.charCodeAt(i);

    // Whitespace
    if (ch === 32 || ch === 10 || ch === 13 || ch === 9) {
      const start = i;
      i++;
      while (i < len) {
        const w = jsonText.charCodeAt(i);
        if (w !== 32 && w !== 10 && w !== 13 && w !== 9) break;
        i++;
      }
      tokens.push({ kind: 'ws', text: jsonText.slice(start, i) });
      continue;
    }

    // String or object key
    if (ch === 34 /* " */) {
      const start = i;
      i++;
      while (i < len) {
        const sc = jsonText.charCodeAt(i);
        if (sc === 92 /* \ */) {
          i += 2;
          continue;
        }
        i++;
        if (sc === 34 /* " */) {
          break;
        }
      }
      const end = Math.min(i, len);
      let look = end;
      while (look < len) {
        const lw = jsonText.charCodeAt(look);
        if (lw !== 32 && lw !== 10 && lw !== 13 && lw !== 9) break;
        look++;
      }
      const isKey = look < len && jsonText.charCodeAt(look) === 58 /* : */;
      tokens.push({ kind: isKey ? 'key' : 'string', text: jsonText.slice(start, end) });
      i = end;
      continue;
    }

    // Punctuation: { } [ ] , :
    if (
      ch === 123 ||
      ch === 125 ||
      ch === 91 ||
      ch === 93 ||
      ch === 44 ||
      ch === 58
    ) {
      tokens.push({ kind: 'punct', text: jsonText[i] });
      i++;
      continue;
    }

    // Number: -?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?
    if (ch === 45 /* - */ || (ch >= 48 && ch <= 57)) {
      const rest = jsonText.slice(i);
      const match = /^-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/.exec(rest);
      if (match) {
        tokens.push({ kind: 'number', text: match[0] });
        i += match[0].length;
        continue;
      }
    }

    // Literals: true, false, null
    if (jsonText.startsWith('true', i)) {
      tokens.push({ kind: 'boolean', text: 'true' });
      i += 4;
      continue;
    }
    if (jsonText.startsWith('false', i)) {
      tokens.push({ kind: 'boolean', text: 'false' });
      i += 5;
      continue;
    }
    if (jsonText.startsWith('null', i)) {
      tokens.push({ kind: 'null', text: 'null' });
      i += 4;
      continue;
    }

    // Fallback: consume single character so concatenation always equals input
    tokens.push({ kind: 'punct', text: jsonText[i] });
    i++;
  }

  return tokens;
}
