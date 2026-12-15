import {
  fromBooleanSelection,
  fromHtmlDateTimeValue,
  parseEnumValues,
  parseTsvMatrix,
  resolveCellEditorKind,
  toBooleanSelection,
  toHtmlDateTimeValue,
  toHtmlDateValue,
  toHtmlTimeValue,
} from './cell-editor.utils';

describe('cell-editor.utils', () => {
  it('parses MySQL/MariaDB enum values including escaped quotes', () => {
    expect(parseEnumValues("enum('draft','active','archived')")).toEqual([
      'draft',
      'active',
      'archived',
    ]);
    expect(parseEnumValues("ENUM('it''s', 'a\\'b', 'plain')")).toEqual([
      "it's",
      "a'b",
      'plain',
    ]);
    expect(parseEnumValues('varchar(255)')).toEqual([]);
  });

  it('resolves appropriate lightweight editor kind by column type and value', () => {
    expect(
      resolveCellEditorKind(
        { name: 'state', type: "enum('open','closed')" },
        undefined,
        'open'
      )
    ).toBe('enum');

    expect(
      resolveCellEditorKind(
        { name: 'enabled', type: 'tinyint(1)' },
        { name: 'enabled', type: 'tinyint(1)', nullable: false },
        1
      )
    ).toBe('boolean');

    expect(resolveCellEditorKind({ name: 'born', type: 'date' }, undefined, '2026-01-01')).toBe('date');
    expect(
      resolveCellEditorKind({ name: 'created_at', type: 'datetime' }, undefined, '2026-01-01 12:30:00')
    ).toBe('datetime');
    expect(
      resolveCellEditorKind({ name: 'updated_at', type: 'timestamp' }, undefined, '2026-01-01 12:30:00')
    ).toBe('datetime');
    expect(resolveCellEditorKind({ name: 'alarm', type: 'time' }, undefined, '08:15:00')).toBe('time');
    expect(resolveCellEditorKind({ name: 'bio', type: 'text' }, undefined, 'hello')).toBe('multiline');
    expect(resolveCellEditorKind({ name: 'payload', type: 'json' }, undefined, '{}')).toBe('multiline');
    expect(
      resolveCellEditorKind({ name: 'note', type: 'varchar(255)' }, undefined, 'line1\nline2')
    ).toBe('multiline');
    expect(
      resolveCellEditorKind({ name: 'note', type: 'varchar(255)' }, undefined, 'short')
    ).toBe('text');
  });

  it('converts date, time, datetime, and boolean representations accurately', () => {
    expect(toHtmlDateValue('2026-12-14 01:02:03')).toBe('2026-12-14');
    expect(toHtmlTimeValue('09:30:15')).toBe('09:30:15');
    expect(toHtmlDateTimeValue('2026-12-14 09:30')).toBe('2026-12-14T09:30:00');
    expect(fromHtmlDateTimeValue('2026-12-14T09:30')).toBe('2026-12-14 09:30:00');
    expect(fromHtmlDateTimeValue('2026-12-14T09:30:45')).toBe('2026-12-14 09:30:45');

    expect(toBooleanSelection(true)).toBe('1');
    expect(toBooleanSelection('0')).toBe('0');
    expect(fromBooleanSelection('1', false)).toBe('true');
    expect(fromBooleanSelection('0', 1)).toBe('0');
  });

  it('parses multi-cell TSV clipboard blocks with CRLF and trailing newline', () => {
    expect(parseTsvMatrix('')).toEqual([]);
    expect(parseTsvMatrix('foo\tbar\r\nbaz\tqux\r\n')).toEqual([
      ['foo', 'bar'],
      ['baz', 'qux'],
    ]);
  });
});
