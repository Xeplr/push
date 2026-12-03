# @xeplr/push

**Web Push for xeplr apps: a notification on a person's phone or computer, even when the app is closed.** It keeps each person's devices, sends to them, and gives the routes a device is switched on and off with. The browser side, the **"Notifications on this device"** switch and the service worker that shows them, is in [`@xeplr/ui-account`](https://www.npmjs.com/package/@xeplr/ui-account).

```js
var push = require('@xeplr/push')

await push.init({ knex })                                              // its table, in the app's own database
app.use(mtMiddleware())                                                // @xeplr/db: the request's company/workspace
app.use('/api/push', gate, push.router({ userOf: (req) => req.user })) // behind the app's sign-in
await push.send({ emails: ['neha@example.com'] }, { title: 'Overdue: Pack the frame', body: '#GA1023', url: '/orders/abc' })
```

## How it works

```
browser (ui-account)                     the app's API (@xeplr/push)              push service (Google, Apple, Mozilla)
 "Notifications on this device" ─ subscribe ─▶ push_subscriptions
                                                  send(people, message) ── Web Push, signed with the app's keys ──▶ the phone, app open or not
 service worker shows it ◀────────────────────────────────────────────────────────────────────────────────────────────
 a tap opens message.url in the app
```

- **Every send stays inside one company.** A device belongs to the company (and workspace) it was switched on in; `everyone` is everyone in the **caller's** company, and a person is their devices **in that company**. See [Companies](#companies--a-device-belongs-to-the-company-it-was-switched-on-in).
- **Who gets what is the app's choice.** This package only delivers. It never decides that an event is worth a buzz.
- A device the push service reports gone (404 or 410: switched off in the phone's settings, the app removed, the subscription expired) is **removed** and never tried again.
- A message waits **a day** for a phone that is off (`TTL_SECONDS`), then is dropped.
- **iPhone:** iOS 16.4 or later, and only from the app added to the Home Screen, never a Safari tab. **Android:** Chrome, installed or not. HTTPS is required everywhere (localhost is allowed).

## Settings

| variable | |
|---|---|
| `PUSH_VAPID_PUBLIC_KEY`, `PUSH_VAPID_PRIVATE_KEY` | The app's identity to the push services. Make them **once** with `npx xeplr-push keys`. The private key is a secret, like a database password. Changing the keys later switches every device off, and each must be switched on again. |
| `PUSH_VAPID_SUBJECT` | `mailto:you@domain` or `https://domain`. The push services contact it about problems. Anything else is refused at `init`. |
| `XEPLR_PUSH_MIGRATIONS` | Optional: the app's own migration directories for the push table, comma separated. They run after the package's own. |

Nothing to set for companies: they come from the work's tenant context (`@xeplr/db`, below).

**Without the keys, push is off, not broken.** `send()` sends nothing and says why (`skipped`), `/key` answers `enabled: false`, and ui-account's switch does not offer itself. `requiredEnv` lists the three, for an app that wants a missing one to fail at start.

## API

| export | |
|---|---|
| `init({ knex, vapid?, webPush?, log?, migrate? })` | The keys (from `vapid` or the env), and the `push_subscriptions` table in the app's database: migrations ledger `xeplr_push_migrations`. Safe at every start. `knex` may be the instance or a function returning it. Resolves `{ enabled, migrations }`. |
| `enabled()`, `publicKey()` | Whether keys are set; the public key the browser subscribes with. |
| `router({ userOf, tenantOf?, express? })` | The routes below. `userOf(req)` returns the signed-in person, `{ id, email? }`, or null. Mount it behind the app's sign-in **and after `mtMiddleware()`**. `tenantOf(req)` → `{ mtId1?, mtId2? }` replaces `@xeplr/db`'s context, for an app that keeps its tenant elsewhere — never from the request body. |
| `catalog` | What `router()` serves, by group — mount the two together (see [Every route is registered](#every-route-is-registered)). |
| `send(target, message, opts?)` | Inside the caller's company: to every device of `target`, `{ userIds?, emails? }` (their devices in this company, any workspace), or `{ everyone: true }` for every device switched on in this company — and in this workspace when the context has one (news everyone there follows, such as a new order), each device once. `opts.tenant: { mtId1, mtId2? }` names the company for work with no context (server code only). `message`: `{ title, body?, url?, tag? }`. `opts.except: { userIds?, emails? }` never sends to these (whoever did it). `opts.ttl` in seconds. Resolves `{ devices, sent, removed, failed, skipped? }`. It never throws for a device; one bad device never stops the others. It throws only for a message without a title. |
| `payloadOf`, `subscriptionOf` | Pure: what a message becomes (trimmed, kept short); a browser's `PushSubscription.toJSON()` checked, or null. |
| `createStore`, `createSender`, `createRouter` | The pieces, to wire by hand or test with fakes. |
| `authMigrationsDir` | Absolute path of `migrations-auth/` — the routes' `apis` rows and role mappings, for the app's `XEPLR_AUTH_MIGRATIONS`. See [Who may call them](#who-may-call-them--migrations-auth). |

**A message** is at most 120 characters of title and 300 of body. `url` is a path **inside the app** (`/orders/abc`): a full URL to another site is replaced by `/`, so a tap can never open somewhere else. `tag` makes a new notification replace the last one with the same tag (one task's alerts stack as one).

## Routes

Relative to where `router()` is mounted. Answers use xeplr's `{ code, message, dataArray }`. Every route needs a signed-in person (401 otherwise).

| route | does |
|---|---|
| `GET /key` | `{ enabled, publicKey }` |
| `GET /device?endpoint=` | `{ on }`: whether this device is switched on, for this person, **in this company and workspace** |
| `POST /subscribe` `{ subscription }` | Switch this device on **in the request's company and workspace**. One row per device and company: the same phone on in two companies is two rows. Switched on by someone else, the device becomes theirs and leaves the last person in every company. 400 for something that is not a subscription; 409 when the server has no keys. |
| `POST /unsubscribe` `{ endpoint }` | Switch it off, in every company (the browser drops the endpoint itself). ui-account calls it on sign-out too, so a shared phone stops getting the last person's notifications. |

### Every route is registered

`push.catalog` lists every route `router()` serves, with its group, relative to the mount. Mount the two together with `@xeplr/base-apis` 3.3 and each route is registered with **your** auth at startup, with your prefix in front, mapped to Super Admin only:

```js
createApp(port, 'my-app', { routes: { '/api/push': { router: push.router({ userOf: (req) => req.user }), catalog: push.catalog } } })
```

| group | routes |
|---|---|
| `push:view` | `GET /key`, `GET /device` |
| `push:device` | `POST /subscribe`, `POST /unsubscribe` |

Under `/api/push` the names come out identical to the rows `migrations-auth/` ships (`GET /api/push/key`, …), so nothing is added twice and those rows' grants to every signed-in role stand. Mounted anywhere else, the rows are registered under that prefix; **grant both groups to every signed-in role** in your own `migrations-auth/` (by group name) or on the Access Matrix — until then only Super Admin may switch a device on. `test/catalog.test.js` lists the real router and fails when a route is missing from the catalog, the catalog names one that does not exist, or the names under `/api/push` differ from the shipped rows.

### Who may call them — `migrations-auth/`

The package ships the four routes' `apis` rows and role mappings in `migrations-auth/0001_push_access.sql`. It never runs them itself: the app lists the directory in **`XEPLR_AUTH_MIGRATIONS`**, so its auth database knows the routes exist (workspace rule: every route gets a migration entry).

```js
// the app's auth start-up, beside its own migrations-auth directory
process.env.XEPLR_AUTH_MIGRATIONS = [path.join(__dirname, 'migrations-auth'), require('@xeplr/push').authMigrationsDir].join(',')
```

or, in `.env`, the absolute path of `node_modules/@xeplr/push/migrations-auth` after the app's own directory.

| route | group | roles |
|---|---|---|
| `GET /api/push/key`, `GET /api/push/device` | `push:view` | Super Admin, CompanyAdmin, Creator, Viewer |
| `POST /api/push/subscribe`, `POST /api/push/unsubscribe` | `push:device` | Super Admin, CompanyAdmin, Creator, Viewer |

**Everyone signed in**, because every route acts only on the caller's own device (`userOf(req)`). Super Admin and CompanyAdmin are created if missing; Creator and Viewer are mapped only where the app has them. An app with roles of its own maps them in its own migration. The names assume the router is mounted at **`/api/push`**; an app mounting it elsewhere writes its own copy with its own paths. Inserts are idempotent (`WHERE NOT EXISTS` on name + group, and on each mapping).

**Sending has no route** — `push.send()` is called from the app's code or `@xeplr/actions`. An app that exposes sending as a route registers it in its own `migrations-auth/` under `push:send`, mapped to Super Admin and CompanyAdmin only.

## Companies — a device belongs to the company it was switched on in

A multi-company app keeps every company's people in one database, so a device list without companies made `send({ everyone: true })` reach **every device of every company**. Since 1.1.0 each row carries the company (`mtId1`) and workspace (`mtId2`) it was switched on in, and every send is made inside one:

| send | reaches |
|---|---|
| `{ everyone: true }` from company A | every device switched on in A — and only workspace W's when the context has W. **Never another company's**, never one whose company is unknown. |
| `{ userIds / emails }` from company A | those people's devices switched on in A, any workspace. Their devices in B are not touched. |
| anything with no company (an app with no tenants) | devices switched on with no company — and, for a person, their devices from before 1.1.0 |

**Where the company comes from:** `@xeplr/db`'s `getMtContext()` — `mtMiddleware()` sets it from the request's `x-company-id` / `x-workspace-id` headers (whatever `registerMTs()` named), and workflows and jobs run inside it. It is never read from a request body. `@xeplr/db` is an **optional peer dependency**: it must be the host's own copy, because the context lives in that module instance; an app without it is an app without tenants. `router({ tenantOf })` and `send(..., { tenant })` name it by hand.

**Devices switched on before 1.1.0** keep `mtId1 = NULL`, "company unknown" — it cannot be worked out, since one person may be in several companies. They get no `everyone` news and no send made inside a company; the switch shows them **off**, and one tap switches them on again with the company recorded (the unknown row is replaced). Nothing is deleted by the migration (`migrations/0002_push_subscriptions_tenant.js`).

The table carries no `applicationId`: it lives in the app's own database, which is already the boundary.

## The table

`push_subscriptions`, in the app's database: `id`, `userId`, `email` (lowercased; an app may know a person by email rather than account id), `endpoint`, `mtId1`, `mtId2` (`''` = no company, `NULL` = from before 1.1.0; unique with `endpoint`), `p256dh`, `auth`, `userAgent`, `createdAt`, `lastSentAt`.

## Commands

```sh
npx xeplr-push keys     # prints the three lines for the .env
```

## Tests

`npm test`: the route catalog (`lib/catalog.js` equals what the real router serves, listed with `@xeplr/auth`'s `catalogCheck`; under `/api/push` its names and groups equal the shipped rows), the access catalog (every route the router serves is listed — with `PUSH_TEST_PG='{"host":…,"user":…,"password":…}'` it also runs on a scratch Postgres: one row per route, every signed-in role mapped once, re-running changes nothing), payloads and subscriptions, sending (each device once, the person who did it left out, a gone device removed, a failure logged while the rest still go, no keys means nothing sent), and the routes against a real Express app. `test/tenant.test.js` (with `PUSH_TEST_PG`): both migrations on a scratch Postgres, a pre-1.1.0 row, the routes behind `@xeplr/db`'s `mtMiddleware()`, and `push.send` inside the tenant context — `everyone` from company A never reaches B's devices nor the unknown one, a person's send stays inside the company, a phone in two companies is two rows, and the migration goes down and up again.
