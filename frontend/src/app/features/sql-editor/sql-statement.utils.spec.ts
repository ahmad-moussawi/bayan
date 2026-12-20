import {
  countSqlStatements,
  extractRunnableSql,
  splitSqlStatements,
} from './sql-statement.utils';

describe('sql-statement.utils', () => {
  it('runs only the statement at cursor in a multi-statement script', () => {
    const doc = [
      'SELECT * FROM users;',
      '',
      'SELECT * FROM orders WHERE id = 1;',
      '',
      'SELECT * FROM items;',
    ].join('\n');

    expect(countSqlStatements(doc)).toBe(3);

    const firstPos = doc.indexOf('users');
    expect(extractRunnableSql(doc, firstPos, firstPos)).toBe('SELECT * FROM users;');

    const secondPos = doc.indexOf('orders');
    expect(extractRunnableSql(doc, secondPos, secondPos)).toBe(
      'SELECT * FROM orders WHERE id = 1;'
    );

    const thirdPos = doc.indexOf('items');
    expect(extractRunnableSql(doc, thirdPos, thirdPos)).toBe('SELECT * FROM items;');
  });

  it('picks the statement immediately before cursor when cursor is right after semicolon', () => {
    const doc = 'SELECT 1;   \nSELECT 2;\n';
    const afterSemi = doc.indexOf(';') + 1;
    expect(extractRunnableSql(doc, afterSemi, afterSemi)).toBe('SELECT 1;');
    const afterSpaces = doc.indexOf(';') + 3;
    expect(extractRunnableSql(doc, afterSpaces, afterSpaces)).toBe('SELECT 1;');
  });

  it('runs the nearest preceding statement on blank lines after statements, and first statement before them', () => {
    const doc = '\n\nSELECT 1;\n\nSELECT 2;\n\n';
    expect(extractRunnableSql(doc, 0, 0)).toBe('SELECT 1;');
    const between = doc.indexOf(';\n\nSELECT 2') + 2;
    expect(extractRunnableSql(doc, between, between)).toBe('SELECT 1;');
    expect(extractRunnableSql(doc, doc.length, doc.length)).toBe('SELECT 2;');
  });

  it('runs selected text when there is a non-empty selection (including selecting all)', () => {
    const doc = 'SELECT 1;\nSELECT 2;\nSELECT 3;';
    expect(extractRunnableSql(doc, 0, doc.length)).toBe(doc);

    const start = doc.indexOf('SELECT 2');
    const end = doc.indexOf(';\nSELECT 3') + 1;
    expect(extractRunnableSql(doc, start, end)).toBe('SELECT 2;');
  });

  it('ignores semicolons inside quotes, comments, and Postgres dollar-quoted strings', () => {
    const mysqlDoc =
      "SELECT 'a;b' AS x; -- comment; ignored\n/* block; comment */ SELECT `t;1` FROM t;";
    const mysqlStmts = splitSqlStatements(mysqlDoc, 'mysql');
    expect(mysqlStmts).toHaveLength(2);
    expect(mysqlStmts[0].text).toBe("SELECT 'a;b' AS x;");
    expect(mysqlStmts[1].text).toContain('SELECT `t;1` FROM t;');

    const pgDoc = `CREATE FUNCTION f() RETURNS text AS $$ BEGIN RETURN 'a;b'; END; $$ LANGUAGE plpgsql;\nSELECT f();`;
    const pgStmts = splitSqlStatements(pgDoc, 'postgres');
    expect(pgStmts).toHaveLength(2);
    const insideFn = pgDoc.indexOf('RETURN');
    expect(extractRunnableSql(pgDoc, insideFn, insideFn, 'postgres')).toBe(pgStmts[0].text);
    const secondCall = pgDoc.indexOf('SELECT f()');
    expect(extractRunnableSql(pgDoc, secondCall, secondCall, 'postgres')).toBe('SELECT f();');
  });

  it('skips comment-only fragments when counting statements', () => {
    const doc = '-- header comment;\nSELECT 1;\n-- trailing comment';
    expect(countSqlStatements(doc)).toBe(1);
    const runnable = extractRunnableSql(doc, doc.length, doc.length);
    expect(runnable).toContain('SELECT 1;');
    expect(runnable).not.toContain('trailing comment');
  });
});
