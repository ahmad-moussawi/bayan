import {
  formatRowSummary,
  normalizeJsonCellValue,
  resolveUniqueColumnKeys,
  rowsToJsonObjects,
  tokenizeJson,
} from './json-result.utils';

describe('json-result.utils', () => {
  it('resolves duplicate column names without colliding with existing columns', () => {
    const cols = [
      { name: 'id', type: 'int' },
      { name: 'id', type: 'int' },
      { name: 'id_2', type: 'varchar' },
      { name: '', type: 'text' },
      { name: 'id', type: 'int' },
    ];
    expect(resolveUniqueColumnKeys(cols)).toEqual(['id', 'id_3', 'id_2', 'column', 'id_4']);
  });

  it('parses JSON/JSONB column strings while leaving plain strings and invalid JSON intact', () => {
    expect(normalizeJsonCellValue('{"a":1}', 'json')).toEqual({ a: 1 });
    expect(normalizeJsonCellValue('[1,2,3]', 'JSONB')).toEqual([1, 2, 3]);
    expect(normalizeJsonCellValue('{bad json', 'json')).toBe('{bad json');
    expect(normalizeJsonCellValue('{"a":1}', 'varchar(255)')).toBe('{"a":1}');
    expect(normalizeJsonCellValue(undefined, 'int')).toBeNull();
    expect(normalizeJsonCellValue(null, 'text')).toBeNull();
  });

  it('converts rows to objects using unique keys and normalized values', () => {
    const cols = [
      { name: 'id', type: 'bigint' },
      { name: 'id', type: 'bigint' },
      { name: 'meta', type: 'jsonb' },
      { name: 'note', type: 'varchar(50)' },
    ];
    const rows = [
      [1, 10, '{"ok":true}', null],
      [2, 20, undefined, 'hello'],
    ];
    expect(rowsToJsonObjects(cols, rows)).toEqual([
      { id: 1, id_2: 10, meta: { ok: true }, note: null },
      { id: 2, id_2: 20, meta: null, note: 'hello' },
    ]);
  });

  it('formats concise single-line row summaries', () => {
    expect(formatRowSummary({})).toBe('{}');
    expect(formatRowSummary({ id: 1, status: 'active' })).toBe('{ "id": 1, "status": "active" }');

    const many = formatRowSummary({
      id: 1,
      a: 'alpha',
      b: 'beta',
      c: 'gamma',
      d: 'delta',
      e: 'epsilon',
    });
    expect(many.endsWith(', … }')).toBe(true);
  });

  it('tokenizes JSON with accurate kinds and lossless round-trip concatenation', () => {
    const sample =
      '{\n  "name": "say \\"hi\\" \\\\ bye",\n  "count": -42.5e3,\n  "active": true,\n  "deleted": false,\n  "empty": null,\n  "nested": {\n    "k": "v"\n  }\n}';

    const tokens = tokenizeJson(sample);
    expect(tokens.map((t) => t.text).join('')).toBe(sample);
    expect(tokens.some((t) => t.kind === 'key' && t.text === '"name"')).toBe(true);
    expect(tokens.some((t) => t.kind === 'string' && t.text === '"say \\"hi\\" \\\\ bye"')).toBe(
      true
    );
    expect(tokens.some((t) => t.kind === 'number' && t.text === '-42.5e3')).toBe(true);
    expect(tokens.some((t) => t.kind === 'boolean' && t.text === 'true')).toBe(true);
    expect(tokens.some((t) => t.kind === 'boolean' && t.text === 'false')).toBe(true);
    expect(tokens.some((t) => t.kind === 'null' && t.text === 'null')).toBe(true);
  });
});
