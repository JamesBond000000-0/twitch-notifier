import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import app from '../index';
import type { Env } from '../types/env';
import { openDatabase } from './database';

const required = ['BASE_URL', 'TELEGRAM_TOKEN', 'TELEGRAM_WEBHOOK_SECRET', 'TWITCH_CLIENT_ID', 'TWITCH_CLIENT_SECRET', 'TWITCH_EVENTSUB_SECRET'] as const;
for (const name of required) {
  if (!process.env[name]) throw new Error(`Missing required environment variable: ${name}`);
}
const base = new URL(process.env.BASE_URL!);
if (base.protocol !== 'https:' || base.pathname !== '/' || base.search || base.hash || base.username || base.password) {
  throw new Error('BASE_URL must be an HTTPS origin without a path, query, or credentials');
}
if (!/^[A-Za-z0-9_-]{1,256}$/.test(process.env.TELEGRAM_WEBHOOK_SECRET!)) throw new Error('Invalid TELEGRAM_WEBHOOK_SECRET');
if (process.env.TWITCH_EVENTSUB_SECRET!.length < 10 || process.env.TWITCH_EVENTSUB_SECRET!.length > 100) throw new Error('TWITCH_EVENTSUB_SECRET must be 10–100 characters');
const port = Number(process.env.PORT || 3000);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid PORT');
const host = process.env.HOST || '127.0.0.1';
const path = process.env.DATABASE_PATH || './data/notifier.sqlite';
mkdirSync(dirname(path), { recursive: true });
const { d1 } = openDatabase(path);
const env = { ...process.env, BASE_URL: base.origin, APP_ENV: 'production', TELEGRAM_BOT_ADMINS: process.env.TELEGRAM_BOT_ADMINS || '', twitch_notifier_db: d1 } as unknown as Env;

Bun.serve({
  hostname: host, port,
  fetch(request) {
    // Bun keeps running after the response; log background failures instead of dropping them.
    const ctx = { waitUntil(promise: Promise<unknown>) { promise.catch(error => console.error('Background task failed:', error)); }, passThroughOnException() {} };
    return app.fetch(request, env, ctx as ExecutionContext);
  },
});
console.log(`VPS server listening on ${host}:${port}`);
