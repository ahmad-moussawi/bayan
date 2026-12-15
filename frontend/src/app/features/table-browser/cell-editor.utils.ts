import { ColumnInfo, ResultColumn } from '../../core/models/database.model';

export type CellEditorKind =
  | 'text'
  | 'enum'
  | 'boolean'
  | 'date'
  | 'datetime'
  | 'time'
  | 'multiline';

export function parseEnumValues(colType: string): string[] {
  const match = /^enum\s*\(([\s\S]*)\)$/i.exec(colType.trim());
  if (!match) {
    return [];
  }
  const inner = match[1];
  const values: string[] = [];
  let i = 0;

  while (i < inner.length) {
    while (i < inner.length && (inner[i] === ' ' || inner[i] === ',' || inner[i] === '\t')) {
      i++;
    }
    if (i >= inner.length) {
      break;
    }
    const quote = inner[i];
    if (quote !== "'" && quote !== '"') {
      while (i < inner.length && inner[i] !== ',') {
        i++;
      }
      continue;
    }
    i++; // consume opening quote
    let val = '';
    while (i < inner.length) {
      const ch = inner[i];
      if (ch === '\\' && i + 1 < inner.length) {
        val += inner[i + 1];
        i += 2;
        continue;
      }
      if (ch === quote) {
        if (i + 1 < inner.length && inner[i + 1] === quote) {
          val += quote;
          i += 2;
          continue;
        }
        i++; // consume closing quote
        break;
      }
      val += ch;
      i++;
    }
    values.push(val);
  }

  return values;
}

export function resolveCellEditorKind(
  col: ResultColumn,
  colInfo: ColumnInfo | undefined,
  rawValue: unknown
): CellEditorKind {
  const typeStr = (colInfo?.type || col.type || '').trim().toLowerCase();

  if (typeStr.startsWith('enum(') && parseEnumValues(colInfo?.type || col.type || '').length > 0) {
    return 'enum';
  }
  if (typeStr.startsWith('tinyint(1)') || typeStr === 'bool' || typeStr === 'boolean') {
    return 'boolean';
  }
  if (typeStr === 'date') {
    return 'date';
  }
  if (/^(datetime|timestamp)\b/.test(typeStr)) {
    return 'datetime';
  }
  if (/^time\b/.test(typeStr)) {
    return 'time';
  }
  if (/\b(tinytext|mediumtext|longtext|text|json)\b/i.test(typeStr)) {
    return 'multiline';
  }
  if (typeof rawValue === 'string' && (rawValue.includes('\n') || rawValue.length > 100)) {
    return 'multiline';
  }
  return 'text';
}

export function toHtmlDateValue(raw: string): string {
  const m = /^(\d{4}-\d{2}-\d{2})/.exec(raw.trim());
  return m ? m[1] : '';
}

export function toHtmlTimeValue(raw: string): string {
  const m = /(\d{2}:\d{2}(?::\d{2})?)/.exec(raw.trim());
  return m ? m[1] : '';
}

export function toHtmlDateTimeValue(raw: string): string {
  const m = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}(?::\d{2})?)/.exec(raw.trim());
  if (!m) {
    return '';
  }
  const timePart = m[2].length === 5 ? `${m[2]}:00` : m[2];
  return `${m[1]}T${timePart}`;
}

export function fromHtmlDateTimeValue(val: string): string {
  const trimmed = val.trim();
  if (!trimmed) {
    return '';
  }
  const normalized = trimmed.replace('T', ' ');
  return /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(normalized)
    ? `${normalized}:00`
    : normalized;
}

export function toBooleanSelection(raw: unknown): '1' | '0' | '' {
  if (raw === null || raw === undefined) {
    return '';
  }
  if (typeof raw === 'boolean') {
    return raw ? '1' : '0';
  }
  const s = String(raw).trim().toLowerCase();
  if (s === '1' || s === 'true') {
    return '1';
  }
  if (s === '0' || s === 'false') {
    return '0';
  }
  return '';
}

export function fromBooleanSelection(sel: string, origRaw: unknown): string {
  const useBoolWord =
    typeof origRaw === 'boolean' ||
    (typeof origRaw === 'string' && /^(true|false)$/i.test(origRaw.trim()));
  if (sel === '1') {
    return useBoolWord ? 'true' : '1';
  }
  return useBoolWord ? 'false' : '0';
}

export function parseTsvMatrix(text: string): string[][] {
  if (!text) {
    return [];
  }
  const normalized = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const trimmed = normalized.endsWith('\n') ? normalized.slice(0, -1) : normalized;
  if (trimmed === '') {
    return [];
  }
  return trimmed.split('\n').map((line) => line.split('\t'));
}
