# Features & Shortcuts

Everything you need to browse, edit, query, and maintain your databases without juggling multiple tools.

## Database Explorer & Quick Search

- Browse databases, schemas, tables, and objects in a collapsible sidebar (with multi-schema navigation for PostgreSQL)
- See all tables and sizes at a glance with sorting, filtering, and bulk actions
- Jump straight to any database, table, or object with Quick Search (`Cmd/Ctrl + K`)
- Use breadcrumb filters and right-click menus to move around quickly

## Data Grid & Inline Editing

- Scroll smoothly through large, paginated, sorted, and filtered result sets
- Click any row to inspect all of its columns cleanly side by side
- Edit cells inline like a spreadsheet (`Enter` to save, `Tab` to move to the next cell, `Esc` to cancel)
- Insert or delete rows, and set any cell explicitly to `NULL` (`Alt + 0` or `Cmd + Shift + Del`)
- Clear read-only indicators and protections to prevent accidental edits on production data

## Visual Table Designer

- Create and update tables visually with a live SQL preview before applying changes
- Configure column types, default values, indexes, and foreign keys without memorizing syntax
- View definitions for views, triggers, stored routines, and scheduled events

## Smart SQL Editor

- Write queries faster with live autocomplete for your tables and columns
- Run multiple statements at once and scroll effortlessly through large result sets
- Cancel long-running or runaway queries anytime
- Inspect query execution plans (including formatted JSON views)
- Keep your recent query history and save reusable snippets
- Switch between light and dark themes

## Fast Import & Export

- **Exports**: Export rows or entire databases to **SQL**, **CSV**, or **JSON** with optional `.gz` compression, plus flexible SQL options (drop/create table, include database creation, foreign key checks, table locking, insert style, single transaction, auto-increment values)
- **Imports**: Upload `.sql`, `.sql.gz`, or `.csv` files with live progress tracking
- Pause, resume, or cancel large imports and exports without starting over

## Built-In SSH Tunneling

- Reach private databases through an SSH jump host with nothing extra to install
- Connect using a password, private key file, or your existing SSH agent
- Verify server identity with optional SHA256 host key fingerprint pinning

## Server Administration

- Manage database users and permissions (`GRANT` / `REVOKE`)
- Watch active queries in real time
- Browse and adjust server settings
- Check live server health, status, and query activity

## Keyboard Shortcuts

| Action | Shortcut |
| :--- | :--- |
| Switch Connection | `Cmd / Ctrl + Shift + K` |
| Quick Search | `Cmd / Ctrl + K` |
| Run SQL Query | `Cmd / Ctrl + Enter` |
| Inspect Row (Vertical) | `Click Row` |
| Inline Edit Cell | `Double-click / F2 / Enter` |
| Save / Next / Cancel Inline Edit | `Enter / Tab / Esc` |
| Set Cell to `NULL` | `Alt + 0` / `Cmd + Shift + Del` |
