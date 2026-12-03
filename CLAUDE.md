# @xeplr/push — map

Web Push for xeplr apps: stores each person's devices in the app's own DB (`push_subscriptions`),
sends with VAPID keys via `web-push`, and gives the app a small router to switch a device on/off.
Used by `@xeplr/actions`. The browser switch + service worker live in `@xeplr/ui-account`, not here.

## Where things are
- `index.js` — module state (`state.knex`, `state.vapid`, `state.webPush`), `init()` (keys + migrations), `enabled()`, `publicKey()`, `router()`, `send` (from the sender), `requiredEnv`, `authMigrationsDir`; private `knexOf()`, `vapidFrom()`
- `lib/payload.js` — pure: `payloadOf()` (clips title/body/url/tag, throws without a title), `safePath()` (in-app paths only), `subscriptionOf()` (validates a `PushSubscription.toJSON()`)
- `lib/tenant.js` — `tenantKey()` (`{ mtId1, mtId2 }`, '' for none), `contextTenant()` (lazy `@xeplr/db` `getMtContext()`; none without the package)
- `lib/store.js` → `createStore(knexOf)` — `save(user, sub, ua, tenant)`, `remove` (all tenants), `removeEndpoint`, `sent`, `has(user, endpoint, tenant)`, `devicesOf({ userIds, emails, everyone }, tenant)`
- `lib/sender.js` → `createSender(deps).send(target, message, { except, ttl, tenant })`, `TTL_SECONDS` (1 day); `deps.tenantOf` defaults to `contextTenant`
- `lib/router.js` → `createRouter()` — `GET /key`, `GET /device`, `POST /subscribe`, `POST /unsubscribe`; `answer()` builds `{ code, message, dataArray }`
- `lib/catalog.js` — every route `createRouter` serves, relative to the mount, with its group (`push:view`, `push:device`); exported as `catalog`; the host mounts `{ router, catalog }` on base-apis 3.3 `createApp` and each route is registered with its auth under the host's prefix. Under `/api/push` the names equal the `migrations-auth/` rows
- `migrations/0001_push_subscriptions.js` — knex JS migration (ledger table `xeplr_push_migrations`)
- `migrations/0002_push_subscriptions_tenant.js` — `mtId1`, `mtId2`; unique `(endpoint, mtId1, mtId2)`; old rows stay NULL ("company unknown")
- `migrations-auth/0001_push_access.sql` — the four routes' `apis` rows (`push:view`, `push:device`, names under `/api/push`) mapped to Super Admin, CompanyAdmin, Creator, Viewer; exported as `authMigrationsDir`; the app lists it in `XEPLR_AUTH_MIGRATIONS`
- `bin/xeplr-push.js` — `npx xeplr-push keys` prints a VAPID pair for `.env`

## Flow
- Boot: `init({ knex, vapid?, webPush?, log?, migrate? })` → `vapidFrom()` (env `PUSH_VAPID_*` unless passed) → `knex.migrate.latest()` over `migrations/` + `XEPLR_PUSH_MIGRATIONS` dirs.
- Send: `push.send(target, msg)` → `payloadOf()` → tenant (`opts.tenant` or `contextTenant()`) → `store.devicesOf(target, tenant)` → de-dupe + `except` filter → `webPush.sendNotification()` per device → `store.sent()` | 404/410 → `store.removeEndpoint()`.
- Device switch: app mounts `mtMiddleware()` then `push.router({ userOf, tenantOf? })` behind its own sign-in → `subscriptionOf()` → `store.save(…, tenant)` (one row per endpoint + company/workspace; the endpoint leaves every other user, its NULL-company row is replaced).

## To change X, edit Y
- Notification fields / limits → `lib/payload.js → payloadOf()` (and the SW in `@xeplr/ui-account` that reads it)
- Who a send reaches → `lib/store.js → devicesOf()` (tenant filter) and the filter in `lib/sender.js → send()`
- Where the company comes from → `lib/tenant.js → contextTenant()`, `router({ tenantOf })`, `send(…, { tenant })`
- Retry / removal policy → `lib/sender.js → send()` catch block
- New route → `lib/router.js → createRouter()` + its line in `lib/catalog.js` + a `migrations-auth/` row (and README → Routes); `test/catalog.test.js` and `test/authMigrations.test.js` fail when either differs from the router
- Table columns → a NEW file in `migrations/` (never edit `0001`)
- Key handling / subject rule → `index.js → vapidFrom()`, `init()`

## Rules and traps
- No keys = push OFF, not an error: `send()` returns `{ skipped }`, `/key` says `enabled: false`, `/subscribe` answers 409. `PUSH_VAPID_SUBJECT` must be `mailto:` or `https://` or `init()` throws.
- `send()` never throws for a device, only for a message without a title.
- The router does no auth itself beyond `userOf(req)`; the HOST must mount it behind sign-in and include `authMigrationsDir` in `XEPLR_AUTH_MIGRATIONS`. A new route → its row in a NEW `migrations-auth/000N_*.sql` in the same change (workspace rule). Names assume `/api/push`; sending has no route (`push:send` is for an app's own).
- Every send is inside ONE company: `everyone` = `mtId1` = caller's (and `mtId2` when the context has one); people = their rows with the caller's `mtId1`. `''` = no company; `NULL` = pre-1.1.0, matched only by a person's send with no company. Never let `everyone` run without the tenant filter.
- `@xeplr/db` is an optional PEER: its AsyncLocalStorage context is per module instance, so a second copy under push would see no tenant (→ only `''` rows). Tenant never from a request body.
- No `applicationId`: the table is in the app's own DB (workspace rule).
- `init()` reads `XEPLR_PUSH_MIGRATIONS` from `process.env` itself, not via `@xeplr/db`'s `migrationsFor()` as the workspace rule asks.
- `url` in a payload is always an in-app path; anything else becomes `/`.

## Test
- `npm test` (`node --test test/*.test.js`) — `tenant.test.js` needs `PUSH_TEST_PG` (real Postgres: both migrations, a legacy row, routes behind `mtMiddleware()`, sends across two companies, down/up); the rest need no env or DB: `payload.test.js` (pure), `router.test.js` (real Express, in-memory store), `sender.test.js` (stubbed `webPush` and store), `catalog.test.js` (`lib/catalog.js` = the real router via devDep `@xeplr/auth` `catalogCheck` — given an `express.Router()`, since it reads `app.router`, which Express 4 throws on; names under `/api/push` = the SQL rows), `authMigrations.test.js` (catalog = router's routes; with `PUSH_TEST_PG` runs the SQL twice on a scratch Postgres). The knex store and migrations are covered only by `tenant.test.js` (skipped without `PUSH_TEST_PG`).
