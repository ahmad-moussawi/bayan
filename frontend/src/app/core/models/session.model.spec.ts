import { defaultPortForEngine } from './session.model';

describe('defaultPortForEngine', () => {
  it('returns 5432 for postgres and 3306 for mysql/mariadb/default', () => {
    expect(defaultPortForEngine('postgres')).toBe(5432);
    expect(defaultPortForEngine(' POSTGRES ')).toBe(5432);
    expect(defaultPortForEngine('mysql')).toBe(3306);
    expect(defaultPortForEngine('mariadb')).toBe(3306);
    expect(defaultPortForEngine(undefined)).toBe(3306);
  });
});
