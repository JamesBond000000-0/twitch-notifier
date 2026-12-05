import { test, expect } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { drizzle } from 'drizzle-orm/d1';
import { openDatabase } from '../src/vps/database';
import { ChatDrizzleRepository } from '../src/db/repositories/drizzle/chat.drizzle.repository';
import { D1SessionRepository } from '../src/db/repositories/drizzle/session.d1.repository';
import app from '../src/index';
import { createHmac } from 'node:crypto';

test('migrations, repositories and sessions persist across restarts', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'notifier-'));
  const path = join(dir, 'db.sqlite');
  try {
    let { sqlite, d1 } = openDatabase(path);
    const db = drizzle(d1);
    const chats = new ChatDrizzleRepository(db);
    await chats.create('123');
    expect((await chats.findByChatId(123))?.settings?.language).toBe('en');
    const sessions = new D1SessionRepository(db);
    await sessions.set('test', 'value', Date.now() + 10000);
    expect(await sessions.get('test')).toBe('value');
    sqlite.close();
    ({ sqlite, d1 } = openDatabase(path));
    expect((await new ChatDrizzleRepository(drizzle(d1)).findByChatId(123))?.settings?.language).toBe('en');
    expect(await new D1SessionRepository(drizzle(d1)).get('test')).toBe('value');
    sqlite.close();
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('health and webhook authentication', async () => {
  const { sqlite, d1 } = openDatabase(':memory:');
  const env = { twitch_notifier_db: d1, TELEGRAM_WEBHOOK_SECRET: 'secret', TWITCH_EVENTSUB_SECRET: '0123456789' } as any;
  const ctx = { waitUntil() {}, passThroughOnException() {} } as any;
  expect((await app.fetch(new Request('http://localhost/'), env, ctx)).status).toBe(200);
  expect((await app.fetch(new Request('http://localhost/telegram-webhook', { method: 'POST' }), env, ctx)).status).toBe(401);
  const body = JSON.stringify({ challenge: 'hello', subscription: { id: '1' } });
  const timestamp = new Date().toISOString(), id = 'message';
  const signature = 'sha256=' + createHmac('sha256', env.TWITCH_EVENTSUB_SECRET).update(id + timestamp + body).digest('hex');
  const response = await app.fetch(new Request('http://localhost/twitch-webhook', { method: 'POST', body, headers: {
    'Twitch-Eventsub-Message-Id': id, 'Twitch-Eventsub-Message-Timestamp': timestamp,
    'Twitch-Eventsub-Message-Signature': signature, 'Twitch-Eventsub-Message-Type': 'webhook_callback_verification',
  } }), env, ctx);
  expect(response.status).toBe(200);
  expect(await response.text()).toBe('hello');
  sqlite.close();
});
