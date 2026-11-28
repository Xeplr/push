# @xeplr/push — map

Web Push for xeplr apps: stores each person's devices in the app's own DB (`push_subscriptions`),
sends with VAPID keys via `web-push`, and gives the app a small router to switch a device on/off.
Used by `@xeplr/actions`. The browser switch + service worker live in `@xeplr/ui-account`, not here.

## Where things are
- `index.js` — module state (`state.knex`, `state.vapid`, `state.webPush`), `init()` (keys + migrations), `enabled()`, `publicKey()`, `router()`, `send` (from the sender), `requiredEnv`, `authMigrationsDir`; private `knexOf()`, `vapidFrom()`
- `lib/payload.js` — pure: `payloadOf()` (clips title/body/url/tag, throws without a title), `safePath()` (in-app paths only), `subscriptionOf()` (validates a `PushSubscription.toJSON()`)
- `lib/store.js` → `createStore(knexOf)` — `save`, `remove`, `removeEndpoint`, `sent`, `has`, `devicesOf({ userIds, emails, everyone })`
- `lib/sender.js` → `createSender(deps).send(target, message, { except, ttl })`, `TTL_SECONDS` (1 day)
- `lib/router.js` → `createRouter()` — `GET /key`, `GET /device`, `POST /subscribe`, `POST /unsubscribe`; `answer()` builds `{ code, message, dataArray }`
- `migrations/0001_push_subscriptions.js` — knex JS migration (ledger table `xeplr_push_migrations`)
- `migrations-auth/0001_push_access.sql` — the four routes' `apis` rows (`push:view`, `push:device`, names under `/api/push`) mapped to Super Admin, CompanyAdmin, Creator, Viewer; exported as `authMigrationsDir`; the app lists it in `XEPLR_AUTH_MIGRATIONS`
- `bin/xeplr-push.js` — `npx xeplr-push keys` prints a VAPID pair for `.env`

## Flow
- Boot: `init({ knex, vapid?, webPush?, log?, migrate? })` → `vapidFrom()` (env `PUSH_VAPID_*` unless passed) → `knex.migrate.latest()` over `migrations/` + `XEPLR_PUSH_MIGRATIONS` dirs.
- Send: `push.send(target, msg)` → `payloadOf()` → `store.devicesOf()` → de-dupe + `except` filter → `webPush.sendNotification()` per device → `store.sent()` | 404/410 → `store.removeEndpoint()`.
- Device switch: app mounts `push.router({ userOf })` behind its own sign-in → `subscriptionOf()` → `store.save()` (one row per endpoint; moves to the current user).

## To change X, edit Y
- Notification fields / limits → `lib/payload.js → payloadOf()` (and the SW in `@xeplr/ui-account` that reads it)
- Who a send reaches → `lib/store.js → devicesOf()` and the filter in `lib/sender.js → send()`
- Retry / removal policy → `lib/sender.js → send()` catch block
- New route → `lib/router.js → createRouter()` + a `migrations-auth/` row (and README → Routes); `test/authMigrations.test.js` fails when the catalog and the router differ
- Table columns → a NEW file in `migrations/` (never edit `0001`)
- Key handling / subject rule → `index.js → vapidFrom()`, `init()`

## Rules and traps
- No keys = push OFF, not an error: `send()` returns `{ skipped }`, `/key` says `enabled: false`, `/subscribe` answers 409. `PUSH_VAPID_SUBJECT` must be `mailto:` or `https://` or `init()` throws.
- `send()` never throws for a device, only for a message without a title.
- The router does no auth itself beyond `userOf(req)`; the HOST must mount it behind sign-in and include `authMigrationsDir` in `XEPLR_AUTH_MIGRATIONS`. A new route → its row in a NEW `migrations-auth/000N_*.sql` in the same change (workspace rule). Names assume `/api/push`; sending has no route (`push:send` is for an app's own).
- The table has no `mtId*`; `devicesOf({ everyone: true })` returns every device in that DB.
- `init()` reads `XEPLR_PUSH_MIGRATIONS` from `process.env` itself, not via `@xeplr/db`'s `migrationsFor()` as the workspace rule asks.
- `url` in a payload is always an in-app path; anything else becomes `/`.

## Test
- `npm test` (`node --test test/*.test.js`) — no env or DB: `payload.test.js` (pure), `router.test.js` (real Express, in-memory store), `sender.test.js` (stubbed `webPush` and store), `authMigrations.test.js` (catalog = router's routes; with `PUSH_TEST_PG` runs the SQL twice on a scratch Postgres). The knex store and migration are not covered.
