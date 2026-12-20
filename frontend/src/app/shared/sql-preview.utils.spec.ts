import { formatDDLPreview, tokenizeSql } from './sql-preview.utils';

describe('sql-preview.utils', () => {
  it('formats single-line ALTER TABLE ADD CONSTRAINT FOREIGN KEY into readable multiline SQL', () => {
    const input =
      'ALTER TABLE `app`.`orders` ADD CONSTRAINT `fk_orders_user` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE ON UPDATE NO ACTION';
    const formatted = formatDDLPreview(input);

    expect(formatted).toBe(
      [
        'ALTER TABLE `app`.`orders`',
        '  ADD CONSTRAINT `fk_orders_user`',
        '    FOREIGN KEY (`user_id`)',
        '    REFERENCES `users` (`id`)',
        '    ON DELETE CASCADE',
        '    ON UPDATE NO ACTION',
      ].join('\n')
    );
  });

  it('formats ADD INDEX and CREATE UNIQUE INDEX cleanly without breaking inside quotes', () => {
    expect(
      formatDDLPreview("ALTER TABLE `orders` ADD INDEX `idx_note` (`note`)")
    ).toBe('ALTER TABLE `orders`\n  ADD INDEX `idx_note` (`note`)');

    expect(
      formatDDLPreview('CREATE UNIQUE INDEX "idx_email" ON "public"."users" USING BTREE ("email")')
    ).toBe(
      'CREATE UNIQUE INDEX "idx_email"\n  ON "public"."users"\n  USING BTREE ("email")'
    );

    const withString = "ALTER TABLE `t` ADD COLUMN `x` VARCHAR(32) DEFAULT 'REFERENCES foo'";
    expect(formatDDLPreview(withString)).toBe(
      "ALTER TABLE `t`\n  ADD COLUMN `x` VARCHAR(32) DEFAULT 'REFERENCES foo'"
    );
  });

  it('tokenizes keywords, types, identifiers, strings, numbers, and comments', () => {
    const tokens = tokenizeSql("ALTER TABLE `orders` ADD `n` INT DEFAULT 'ok' -- note\nLIMIT 10");
    expect(tokens.some((t) => t.kind === 'keyword' && t.text === 'ALTER')).toBe(true);
    expect(tokens.some((t) => t.kind === 'keyword' && t.text === 'TABLE')).toBe(true);
    expect(tokens.some((t) => t.kind === 'identifier' && t.text === '`orders`')).toBe(true);
    expect(tokens.some((t) => t.kind === 'type' && t.text === 'INT')).toBe(true);
    expect(tokens.some((t) => t.kind === 'string' && t.text === "'ok'")).toBe(true);
    expect(tokens.some((t) => t.kind === 'comment' && t.text === '-- note')).toBe(true);
    expect(tokens.some((t) => t.kind === 'number' && t.text === '10')).toBe(true);
  });
});
