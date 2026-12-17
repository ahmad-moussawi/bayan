import { TableSchema } from '../../core/models/database.model';
import {
  buildCountSnippet,
  buildDeleteSnippet,
  buildInsertSnippet,
  buildSelectSnippet,
  buildUpdateSnippet,
  qualifyTableName,
  quoteIdent,
} from './sql-snippet.utils';

describe('sql-snippet.utils', () => {
  const schema: TableSchema = {
    database: 'app',
    name: 'orders',
    columns: [
      { name: 'id', type: 'bigint', nullable: false, autoIncrement: true, key: 'PRI' },
      { name: 'customer_email', type: 'varchar(255)', nullable: false },
      { name: 'total', type: 'decimal(10,2)', nullable: false },
      { name: 'notes', type: 'text', nullable: true },
    ],
    indexes: [{ name: 'PRIMARY', columns: ['id'], unique: true, primary: true }],
    foreignKeys: [],
  };

  it('generates MySQL backtick-quoted SELECT, INSERT, UPDATE, DELETE, and COUNT snippets', () => {
    const caps = { engine: 'mysql', hierarchy: 'db-table', identifierQuote: '`' };

    expect(buildSelectSnippet('app', 'orders', schema, caps)).toBe(
      'SELECT `id`, `customer_email`, `total`, `notes`\nFROM `app`.`orders`\nLIMIT 100;\n'
    );
    expect(buildInsertSnippet('app', 'orders', schema, caps)).toBe(
      "INSERT INTO `app`.`orders` (`customer_email`, `total`, `notes`)\nVALUES ('', 0, NULL);\n"
    );
    expect(buildUpdateSnippet('app', 'orders', schema, caps)).toBe(
      "UPDATE `app`.`orders`\nSET\n  `customer_email` = '',\n  `total` = 0,\n  `notes` = NULL\nWHERE `id` = ?;\n"
    );
    expect(buildDeleteSnippet('app', 'orders', schema, caps)).toBe(
      'DELETE FROM `app`.`orders`\nWHERE `id` = ?;\n'
    );
    expect(buildCountSnippet('app', 'orders', caps)).toBe(
      'SELECT COUNT(*) AS row_count\nFROM `app`.`orders`;\n'
    );
  });

  it('adapts identifier quotes and single-level hierarchy for PostgreSQL and SQLite capabilities', () => {
    const pgCaps = { engine: 'postgres', hierarchy: 'db-table', identifierQuote: '"' };
    expect(quoteIdent('bad"col', '"')).toBe('"bad""col"');
    expect(qualifyTableName('public', 'orders', pgCaps)).toBe('"public"."orders"');
    expect(buildSelectSnippet('public', 'orders', ['id', 'status'], pgCaps)).toBe(
      'SELECT "id", "status"\nFROM "public"."orders"\nLIMIT 100;\n'
    );

    const sqliteCaps = { engine: 'sqlite', hierarchy: 'table', identifierQuote: '"' };
    expect(qualifyTableName('main', 'orders', sqliteCaps)).toBe('"orders"');
    expect(buildDeleteSnippet('main', 'orders', ['id'], sqliteCaps)).toBe(
      'DELETE FROM "orders"\nWHERE "id" = ?;\n'
    );
  });
});
