import { Database } from 'bun:sqlite';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { D1Database } from '@cloudflare/workers-types';

// Minimal D1 interface used by Drizzle's D1 driver. SQLite stays on the VPS.
export function openDatabase(path: string, migrationsDir = 'migrations') {
  const sqlite = new Database(path, { create: true });
  sqlite.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
  sqlite.exec('CREATE TABLE IF NOT EXISTS _vps_migrations (name TEXT PRIMARY KEY NOT NULL)');
  for (const name of readdirSync(migrationsDir).filter(n => /^\d+.*\.sql$/.test(n)).sort()) {
    if (sqlite.query('SELECT name FROM _vps_migrations WHERE name = ?').get(name)) continue;
    const sql = readFileSync(join(migrationsDir, name), 'utf8');
    sqlite.transaction(() => {
      sqlite.exec(sql);
      sqlite.query('INSERT INTO _vps_migrations (name) VALUES (?)').run(name);
    })();
  }
  const adapter = {
    prepare(sql: string) {
      const statement = sqlite.prepare(sql);
      const bound = (params: any[]) => ({
        bind: (...next: any[]) => bound(next),
        async run() { const results = statement.all(...params); return { success: true, results }; },
        async all() { return { success: true, results: statement.all(...params) }; },
        async raw() { return statement.values(...params); },
      });
      return bound([]);
    },
  };
  return { sqlite, d1: adapter as unknown as D1Database };
}
