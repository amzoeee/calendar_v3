// Runs pending Drizzle migrations against the mounted SQLite volume, then
// starts `next start` in the foreground so container signals reach it.
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const Database = require('better-sqlite3');
const { drizzle } = require('drizzle-orm/better-sqlite3');
const { migrate } = require('drizzle-orm/better-sqlite3/migrator');

const dbPath = process.env.DATABASE_PATH || 'calendar.db';
const migrationsFolder = path.join(__dirname, 'drizzle');

// A copy from just before the schema or data changes. Migrations are
// transactional, so a failed copy is logged rather than keeping the app down.
function backUpIfMigrating(sqlite) {
  const dir = process.env.BACKUP_DIR;
  if (!dir) return;
  try {
    const history = sqlite.prepare("select 1 from sqlite_master where name = '__drizzle_migrations'").get();
    if (!history) return;
    const { last } = sqlite.prepare('select max(created_at) as last from __drizzle_migrations').get();
    const { entries } = JSON.parse(fs.readFileSync(path.join(migrationsFolder, 'meta', '_journal.json'), 'utf8'));
    const next = entries.find((e) => e.when > Number(last));
    if (!next) return;
    const file = path.join(dir, `pre-${next.tag}-${Date.now()}.db`);
    sqlite.prepare('VACUUM INTO ?').run(file);
    console.log(`[backup] wrote ${file} before migrating`);
  } catch (err) {
    console.error('[backup] pre-migration copy failed:', err);
  }
}

const sqlite = new Database(dbPath);
backUpIfMigrating(sqlite);
migrate(drizzle(sqlite), { migrationsFolder });
sqlite.close();

const next = spawn(path.join(__dirname, 'node_modules', '.bin', 'next'), ['start'], {
  stdio: 'inherit',
  env: process.env,
});

next.on('exit', (code) => process.exit(code ?? 0));
process.on('SIGTERM', () => next.kill('SIGTERM'));
process.on('SIGINT', () => next.kill('SIGINT'));
