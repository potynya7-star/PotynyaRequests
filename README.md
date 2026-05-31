# Twitch Music Requests for OBS (без бота)

Проект принимает редемпшены награды за баллы канала Twitch (через EventSub webhook), извлекает ссылку на трек/видео из `user_input`, ставит в очередь и показывает в OBS:
- видео/встроенный плеер
- название
- ник заказавшего
- тайминг воспроизведения + прогресс

Также поддерживается чат-режим без Twitch App: реквесты через команду в чате (по умолчанию `!заказать <ссылка>`).

Поддержка ссылок:
- YouTube
- Spotify (embed)
- SoundCloud (embed)

## 1. Установка

```bash
npm install
```

## 2. Настройка .env

Скопируй `.env.example` в `.env` и заполни:

```env
PORT=8787
TWITCH_EVENTSUB_SECRET=long_random_secret
EVENTSUB_ENABLED=true
CHAT_ENABLED=false
TWITCH_CHAT_CHANNEL=
CHAT_COMMAND=!заказать
REWARD_ID_FILTER=
REWARD_TITLE_FILTER=music
ADMIN_SKIP_TOKEN=some_strong_token
DEFAULT_TRACK_DURATION_SEC=180
MAX_QUEUE_SIZE=20
REQUEST_COOLDOWN_SEC=45
```

- `EVENTSUB_ENABLED` - включить/выключить EventSub webhook обработку.
- `CHAT_ENABLED` - включить/выключить прием реквестов из Twitch чата.
- `TWITCH_CHAT_CHANNEL` - логин канала (без `#`) для подключения к чату.
- `CHAT_COMMAND` - команда для реквеста из чата. Пример: `!заказать https://youtu.be/...`.
- `REWARD_ID_FILTER` - список `reward_id` через запятую. Если заполнен, фильтрация идет строго по id и `REWARD_TITLE_FILTER` игнорируется.
- `REWARD_TITLE_FILTER` - часть названия награды (регистр не важен). Например, если награда называется `Music Request`, фильтр `music` подойдет.
- `DEFAULT_TRACK_DURATION_SEC` - длительность по умолчанию для провайдеров, где длина трека не получена.
- `MAX_QUEUE_SIZE` - максимальная длина очереди (без учета текущего трека).
- `REQUEST_COOLDOWN_SEC` - кулдаун между принятыми реквестами одного пользователя.

## 2.1 Режим без Twitch App (через чат)

Если не хочешь создавать Twitch App и EventSub:

```env
EVENTSUB_ENABLED=false
CHAT_ENABLED=true
TWITCH_CHAT_CHANNEL=your_channel_login
CHAT_COMMAND=!заказать
```

После запуска зрители могут писать в чат:

```text
!заказать https://www.youtube.com/watch?v=...
!заказать nirvana smells like teen spirit
```

Сервер подключается к IRC чату анонимно в read-only режиме и подхватывает команду.
Если в сообщении есть ссылка, используется она. Если ссылки нет, сервер делает поиск по названию и ставит первый релевантный результат (YouTube).

## 3. Запуск

Dev:

```bash
npm run dev
```

Build + start:

```bash
npm run build
npm run start
```

Проверка:
- `GET http://localhost:8787/health`
- `GET http://localhost:8787/api/state`

## 4. Настройка Twitch (без бота, через твой аккаунт)

Этот раздел нужен только если используешь EventSub режим (`EVENTSUB_ENABLED=true`).

### 4.1 Создай Twitch App

1. Twitch Developer Console -> Register Your Application.
2. Укажи Redirect URL (например `http://localhost`).
3. Category: Application Integration.
4. Сохрани `Client ID` и `Client Secret`.

### 4.2 Узнай broadcaster_user_id

Через Twitch API endpoint `Get Users` по твоему логину.

### 4.3 Получи App Access Token

```bash
curl -X POST "https://id.twitch.tv/oauth2/token" \
  -d "client_id=YOUR_CLIENT_ID" \
  -d "client_secret=YOUR_CLIENT_SECRET" \
  -d "grant_type=client_credentials"
```

### 4.4 Подпишись на EventSub

Требуется публичный HTTPS endpoint. Для локалки используй туннель (`ngrok`, `cloudflared`, `localhost.run`) и получи URL вида:

`https://your-tunnel.example.com/webhook/twitch/eventsub`

Создай подписку:

```bash
curl -X POST "https://api.twitch.tv/helix/eventsub/subscriptions" \
  -H "Client-Id: YOUR_CLIENT_ID" \
  -H "Authorization: Bearer YOUR_APP_ACCESS_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "type": "channel.channel_points_custom_reward_redemption.add",
    "version": "1",
    "condition": {
      "broadcaster_user_id": "YOUR_BROADCASTER_USER_ID"
    },
    "transport": {
      "method": "webhook",
      "callback": "https://YOUR-TUNNEL/webhook/twitch/eventsub",
      "secret": "TWITCH_EVENTSUB_SECRET_FROM_ENV"
    }
  }'
```

## 5. Награда за баллы

Создай награду в Twitch (например `Music Request`) и включи ввод текста от пользователя.

Зритель отправляет в поле награды ссылку:
- YouTube
- Spotify
- SoundCloud

Сервер берет первую URL из текста, резолвит метаданные, добавляет в очередь.

## 6. OBS настройка

1. В OBS -> Sources -> Browser Source.
2. URL: `http://localhost:8787/overlay.html`
3. Width/Height под сцену (например 1280x720).
4. Включи `Refresh browser when scene becomes active` (по желанию).

## 7. Управление

### Пропуск текущего трека

```bash
curl -X POST "http://localhost:8787/api/skip" \
  -H "x-admin-token: YOUR_ADMIN_SKIP_TOKEN"
```

### Веб-панель модерации

- Открой `http://localhost:8787/admin.html`
- Вставь `ADMIN_SKIP_TOKEN`
- Доступно:
  - skip текущего трека
  - удаление отдельных треков из очереди
  - очистка очереди

Дополнительные admin API:

```bash
curl -H "x-admin-token: YOUR_ADMIN_SKIP_TOKEN" "http://localhost:8787/api/admin/state"

curl -X POST -H "x-admin-token: YOUR_ADMIN_SKIP_TOKEN" "http://localhost:8787/api/admin/skip"

curl -X POST -H "x-admin-token: YOUR_ADMIN_SKIP_TOKEN" "http://localhost:8787/api/admin/pause"

curl -X POST -H "x-admin-token: YOUR_ADMIN_SKIP_TOKEN" "http://localhost:8787/api/admin/resume"

curl -X POST "http://localhost:8787/api/admin/remove" \
  -H "x-admin-token: YOUR_ADMIN_SKIP_TOKEN" \
  -H "content-type: application/json" \
  -d '{"trackId":"TRACK_ID"}'

curl -X POST -H "x-admin-token: YOUR_ADMIN_SKIP_TOKEN" "http://localhost:8787/api/admin/clear"

curl -X POST "http://localhost:8787/api/admin/volume" \
  -H "x-admin-token: YOUR_ADMIN_SKIP_TOKEN" \
  -H "content-type: application/json" \
  -d '{"volume":60}'
```

### Команды модераторов в чате

Работают только для модераторов канала и стримера:

- `!пауза` или `!pause`
- `!продолжить` или `!resume`
- `!скип` или `!skip`
- `!громкость 0-100` или `!volume 0-100`

## 8. Важные ограничения

- Для Spotify и SoundCloud используется embed, поведение autoplay зависит от браузерных ограничений OBS Browser Source.
- Не весь контент может разрешать встраивание.
- Таймер основан на серверной длительности (для части ссылок это значение по умолчанию).

## 9. Файлы проекта

- `src/server.ts` - HTTP API, EventSub webhook, WebSocket
- `src/twitch.ts` - проверка подписи EventSub
- `src/providers.ts` - определение провайдера и метаданные
- `src/queue.ts` - очередь и автоматическое переключение
- `public/overlay.html` / `overlay.css` / `overlay.js` - интерфейс для OBS
- `public/admin.html` / `admin.css` / `admin.js` - модераторская панель очереди
