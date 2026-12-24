# PostgreSQL Schema Migrations

Schema migrations are forward-only and are applied by:

```bash
npm run postgres:migrate
npm run postgres:migrate:apply
npm run postgres:migrate:verify
```

The first command only prints the plan. The second command acquires the migration advisory lock and
applies pending migrations transactionally. The third command is read-only and fails when the
database has not reached the current registry head.

Rules:

- Never edit a migration that has been applied. Add a new ordered migration.
- Keep data backfills in `scripts/migrations/`; this directory governs database structure.
- Prefer expand → data migration → contract for destructive changes.
- Do not add automatic down migrations. Production rollback uses compatible application code,
  forward fixes, or a verified database backup.
- A migration that cannot run in a transaction must be isolated and explicitly reviewed before it
  is added to the registry.
