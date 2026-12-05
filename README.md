# Twitch Notifier Bot

Telegram бот для уведомлений о стримах Twitch с использованием Cloudflare Workers, D1 и KV.

## VPSへのデプロイ（Dockerなし）

Bun、SQLite、systemdを使ってVPSで直接動かせます。以下はsystemdを使うLinux向けです。公開HTTPSエンドポイントが必要なため、例ではホストにインストールしたCaddyをリバースプロキシとして使います。Dockerは不要です。

### 1. 前提

- Git、Bun（1.3.10以降）、systemd、Caddy、curl、OpenSSLをインストールします。
- VPSのグローバルIPを指すDNS名を用意し、TCP 80/443を外部に開放します。Caddyの証明書取得にも必要です。
- Telegram BotFatherのトークンと、Twitch Developer ConsoleのClient ID/Secretを用意します。

### 2. アプリと設定の配置

以下は管理者権限のあるユーザーで実行します。`/opt/twitch-notifier` が既にある場合はcloneを省略してそのディレクトリを使ってください。

```bash
sudo mkdir -p /opt/twitch-notifier
sudo chown "$(id -u):$(id -g)" /opt/twitch-notifier
git clone https://github.com/JamesBond000000-0/twitch-notifier.git /opt/twitch-notifier
cd /opt/twitch-notifier
bun install --frozen-lockfile --production
# サービスから参照できるようBunの実行ファイルを共通パスに配置
sudo install -m 755 "$(command -v bun)" /usr/local/bin/bun
sudo useradd --system --user-group --no-create-home --shell /usr/sbin/nologin twitch-notifier
sudo install -m 600 .env.example /etc/twitch-notifier.env
sudo nano /etc/twitch-notifier.env
```

`/etc/twitch-notifier.env` の `BASE_URL` を公開URL（例: `https://bot.example.com`）にし、`TELEGRAM_TOKEN`、`TWITCH_CLIENT_ID`、`TWITCH_CLIENT_SECRET` を設定します。`TELEGRAM_WEBHOOK_SECRET` は英数字・`_`・`-`のみの1〜256文字、`TWITCH_EVENTSUB_SECRET` は10〜100文字です。2つはそれぞれ独立したランダム値にしてください（`openssl rand -hex 32` を2回実行）。`TELEGRAM_BOT_ADMINS` は必要に応じTelegramユーザーIDをカンマ区切りで指定します。`DOMAIN` はDocker Compose用のため、この方法では使いません。アプリのファイルと依存パッケージはサービスユーザーから読み取れる必要があります。設定ファイルはrootのみが読める状態を維持してください。

### 3. systemdとHTTPSの設定

```bash
sudo install -m 644 deploy/twitch-notifier.service /etc/systemd/system/twitch-notifier.service
sudo systemctl daemon-reload
sudo systemctl enable --now twitch-notifier
sudo systemctl status twitch-notifier
sudo journalctl -u twitch-notifier -f
```

サービスは `127.0.0.1:3000` で待ち受け、`/var/lib/twitch-notifier/notifier.sqlite` にデータを保存します。起動時に未適用のマイグレーションを実行し、失敗すれば起動しません。設定を変更したら `sudo systemctl restart twitch-notifier` を実行してください。

`deploy/Caddyfile.native.example` を参考に、インストール済みCaddyの設定（通常 `/etc/caddy/Caddyfile`）に自分のドメインと `reverse_proxy 127.0.0.1:3000` を設定し、Caddyを再読み込みします。既存設定があれば上書きしないでください。

```bash
sudo caddy validate --config /etc/caddy/Caddyfile
sudo systemctl reload caddy
curl https://bot.example.com/
```

### 4. Telegram Webhookの登録

HTTPSが使えるようになったら、rootのみが読める設定ファイルを使って登録します。設定ファイルは信頼できる内容のみ使用してください。応答の `ok` が `true` であることを確認します。トークンやシークレットを第三者に公開しないでください。

```bash
sudo sh -c 'set -a; . /etc/twitch-notifier.env; set +a; curl -sS -X POST "https://api.telegram.org/bot${TELEGRAM_TOKEN}/setWebhook" --data-urlencode "url=${BASE_URL}/telegram-webhook" --data-urlencode "secret_token=${TELEGRAM_WEBHOOK_SECRET}"'
```

Telegramで `/start` を送信し、`/follow <username>` でチャンネルを追加するとTwitch EventSubが登録されます。Webhookはボットごとに1つのため、既存環境から切り替わります。トークン、公開URLまたはTelegramシークレットを変更した場合はサービスを再起動し、Webhookも再登録してください。Twitchの公開URLやEventSubシークレットの変更には既存購読の再作成が必要です。

### 運用

- 更新は `/opt/twitch-notifier` で `git pull`、`bun install --frozen-lockfile --production` を実行し、`sudo systemctl restart twitch-notifier`。ログで起動とマイグレーションを確認してください。
- バックアップは `sudo systemctl stop twitch-notifier` で停止し、`/var/lib/twitch-notifier/` 全体を安全な場所にコピーしてから `sudo systemctl start twitch-notifier` で再開してください。復元時も停止し、所有者を `twitch-notifier:twitch-notifier` に戻してください。WALファイルを含めて保存します。
- 単一インスタンス用です。停止中のWebhook処理は保証されません。Cloudflare D1からのデータ移行は自動では行われません。

## VPSへのデプロイ（Docker Compose）

Cloudflareを使わず、Bun + SQLiteで単一VPS上に常駐できます。CaddyがHTTPS証明書を自動取得し、TelegramとTwitchのWebhookを受け付けます。既存のCloudflare Workers向け構成も利用できます。

### 準備

- Docker EngineとComposeプラグインをインストールしたVPS
- VPSのグローバルIPに向けたドメインのDNSレコード。外部からTCP 80/443を開放（証明書取得に必要）
- Telegram BotFatherのトークン、Twitch Developer ConsoleのClient ID/Secret

```bash
cp .env.example .env
chmod 600 .env
# .env を編集。DOMAIN はホスト名のみ、BASE_URL は同じホスト名の https:// URL
# 2つのWebhook用シークレットはそれぞれ別のランダムな値にする
openssl rand -hex 32
openssl rand -hex 32
```

`TELEGRAM_WEBHOOK_SECRET` は英数字・`_`・`-`のみ（1〜256文字）、`TWITCH_EVENTSUB_SECRET` は10〜100文字です。`TELEGRAM_BOT_ADMINS` は必要ならTelegramユーザーIDをカンマ区切りで指定します。

```bash
docker compose up -d --build
docker compose ps
docker compose logs -f
```

初回起動時に `migrations/` のSQLを順番に適用し、以降も未適用のマイグレーションを起動時に適用します。失敗時は起動しません。ヘルスチェックは `https://<DOMAIN>/` で確認できます。

### Telegram webhookの登録

HTTPSが利用可能になったら、VPS上で以下を実行してください（`.env` は信頼できる内容のみ使用）。応答の `ok` が `true` であることを確認します。トークンやシークレットをログや第三者に公開しないでください。

```bash
set -a; . ./.env; set +a
curl -sS -X POST "https://api.telegram.org/bot${TELEGRAM_TOKEN}/setWebhook" \
  --data-urlencode "url=${BASE_URL}/telegram-webhook" \
  --data-urlencode "secret_token=${TELEGRAM_WEBHOOK_SECRET}"
```

ボットに `/start` を送信し、`/follow <username>` で追加するとTwitch EventSubが登録されます。TelegramのトークンまたはWebhookシークレットを変更した場合は、コンテナを再作成し、Webhookを再登録してください。Webhookはボットごとに1つなので、登録すると他の稼働環境から切り替わります。

### 運用とバックアップ

- 更新: `git pull` 後、`docker compose up -d --build`。起動ログを確認してください。
- データはDocker volume `notifier-data` に保存されます。`docker compose down -v` はデータと証明書を削除するので使わないでください。
- バックアップは `docker compose stop twitch-notifier` で停止してから、volume内の `/data` ディレクトリ全体を別の場所へコピーし、`docker compose start twitch-notifier` で再開してください。SQLiteのWALファイルも含めてください。復元時も停止してから同じvolumeに戻します。
- この構成は単一インスタンス用です。停止中のWebhook処理は保証されません。VPS版へのCloudflare D1の既存データ移行は自動では行いません。
- アプリの3000番ポートは外部公開せず、Caddy経由でアクセスします。コンテナのログには運用情報が含まれます。

開発時の確認: `bun install --frozen-lockfile && bun test && bun run typecheck`。

## Архитектура

### Serverless-Agnostic Design
Проект построен с учетом возможности запуска в разных окружениях:
- **Cloudflare Workers** (основная платформа)
- **Docker** (для локальной разработки)
- Другие serverless платформы (AWS Lambda, Vercel, etc.)

### Repository Pattern
```
src/db/
├── connection.ts                    # IDatabaseConnection интерфейс
├── repository.factory.ts            # Factory для создания репозиториев
├── repositories/
│   ├── interfaces/                  # Интерфейсы репозиториев
│   ├── drizzle/                     # Реализации для Drizzle ORM (D1, PostgreSQL)
│   └── cloudflare-kv/              # Реализации для Cloudflare KV
```

### Технологический стек
- **Runtime**: Cloudflare Workers (Node.js compatible)
- **Database**: Cloudflare D1 (SQLite)
- **Cache/Sessions**: Cloudflare KV
- **ORM**: Drizzle ORM
- **Bot Framework**: Grammy
- **HTTP Framework**: Hono
- **Twitch API**: Twurple

## Команды бота

### Пользовательские команды:
- `/start`, `/help`, `/info`, `/settings` - Меню настроек
- `/follow <username>` - Подписаться на канал Twitch
- `/follows`, `/unfollow` - Управление подписками
- `/live` - Показать онлайн стримы

### Админские команды:
- `/broadcast <message>` - Рассылка всем пользователям
- `/change_channel_id <old> <new>` - Обновить Twitch ID канала

## Установка и деплой

### 1. Установка зависимостей
```bash
bun install
```

### 2. Создание Cloudflare D1 базы данных
```bash
wrangler d1 create twitch-notifier-db
```

Скопируйте `database_id` из вывода команды и вставьте в `wrangler.toml`:
```toml
[[d1_databases]]
binding = "DB"
database_name = "twitch-notifier-db"
database_id = "YOUR_DATABASE_ID_HERE"
```

### 3. Создание Cloudflare KV namespace для сессий
```bash
wrangler kv:namespace create SESSIONS_KV
```

Скопируйте `id` из вывода команды и вставьте в `wrangler.toml`:
```toml
[[kv_namespaces]]
binding = "SESSIONS_KV"
id = "YOUR_KV_ID_HERE"
```

### 4. Применение миграций
```bash
wrangler d1 execute twitch-notifier-db --file=./drizzle/0000_init.sql
```

### 5. Настройка переменных окружения

**Через Cloudflare Dashboard** или с помощью `wrangler secret put`:

```bash
wrangler secret put TELEGRAM_TOKEN
wrangler secret put BASE_URL  # URL вашего воркера, например: https://twitch-notifier.yourname.workers.dev
```

Остальные переменные можно задать в `wrangler.toml`:
```toml
[vars]
TWITCH_CLIENT_ID = "your_client_id"
TWITCH_CLIENT_SECRET = "your_client_secret"
TELEGRAM_BOT_ADMINS = "123456789,987654321"  # Telegram user IDs через запятую
TWITCH_EVENTSUB_SECRET = "your_eventsub_secret"
```

### 6. Деплой
```bash
bun run deploy
```

### 7. Настройка Telegram webhook
После деплоя настройте webhook для бота:
```bash
curl -X POST "https://api.telegram.org/bot<YOUR_BOT_TOKEN>/setWebhook" \
  -H "Content-Type: application/json" \
  -d '{"url":"https://your-worker.workers.dev/telegram-webhook"}'
```

### 8. Настройка Twitch EventSub
Webhook для Twitch EventSub настроится автоматически при подписке на каналы через команду `/follow`.

URL для EventSub: `https://your-worker.workers.dev/twitch-webhook`

## Разработка

### Локальный запуск
```bash
bun run dev
```

### Генерация миграций
```bash
bun drizzle-kit generate
```

### Применение миграций локально
```bash
bun drizzle-kit migrate
```

### Проверка типов
```bash
bun run typecheck
```

## Структура проекта

```
src/
├── bot/
│   ├── commands/           # Команды через Composer
│   ├── helpers.ts          # Вспомогательные функции
│   ├── storage.ts          # Storage adapter для Grammy
│   └── types.ts            # Типы контекста
├── db/
│   ├── connection.ts       # Абстракция подключения к БД
│   ├── schema.ts           # Drizzle схема
│   ├── repository.factory.ts
│   └── repositories/
│       ├── interfaces/     # Интерфейсы репозиториев
│       ├── drizzle/        # Реализации для D1
│       └── cloudflare-kv/  # Реализации для KV
├── domain/
│   ├── models.ts           # Доменные модели
│   └── mapper.ts           # Маппер DB → Domain
├── services/               # Сервисы (Twitch, Telegram, etc.)
├── webhooks/              # Обработчики webhook'ов
└── index.ts               # Hono приложение
```

## Особенности реализации

### Персистентные сессии через Cloudflare KV
Сессии Grammy хранятся в Cloudflare KV с автоматическим TTL. Это решает проблему сброса сессий в serverless окружении. KV обеспечивает:
- Низкую латентность (читается с ближайшего edge)
- Автоматическое истечение ключей
- Глобальное распределение

### EventSub вместо polling
Используются Twitch EventSub webhooks для получения событий в реальном времени:
- `stream.online` - стример начал трансляцию
- `stream.offline` - стример закончил трансляцию
- `channel.update` - изменились название или категория

### Domain-Driven Design
Разделение между DB schema и domain models для чистой архитектуры.

### Factory Pattern
Единая точка создания репозиториев для простой замены реализаций.

## Лицензия

MIT
