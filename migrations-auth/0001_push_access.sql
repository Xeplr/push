-- 0001_push_access.sql
-- @xeplr/push's own access catalog: the four routes lib/router.js serves, by
-- group, and the roles that reach them. The package never runs this itself —
-- a consuming app lists this directory in XEPLR_AUTH_MIGRATIONS
-- (push.authMigrationsDir), so its auth database knows these routes exist.
--
-- The names assume the app mounts the router at /api/push, as the README
-- says. An app mounting it elsewhere writes its own copy with its own paths.
--
-- Groups:
--   push:view    is push on here (the public key), is this device switched on
--   push:device  switch THIS device on or off, for the signed-in person
--
-- Every route acts only on the caller's own device (userOf(req)), so every
-- signed-in role gets both groups: Super Admin, CompanyAdmin (its rows stay
-- within its own company through mtId1), Creator and Viewer — the shared
-- role vocabulary, mapped where the app has the role. Super Admin and
-- CompanyAdmin are made if missing (as in @xeplr/imports' 0001); Creator and
-- Viewer are not — an app without them is not given them. An app with roles
-- of its own maps them in its own migration.
--
-- Sending has no route here: push.send() is called by the app's code (or
-- @xeplr/actions). An app that exposes sending as a route registers it in its
-- own migration under 'push:send', mapped to Super Admin and CompanyAdmin.
--
-- Idempotent: insert-if-absent on name + group, and on each mapping.

INSERT INTO "roles" (id, name, "isActive", "mtId1", "recordCreatedDate", "recordModifiedDate")
SELECT encode(gen_random_bytes(12), 'hex'), name, true, '*', now(), now()
FROM (VALUES ('Super Admin'), ('CompanyAdmin')) AS v(name)
WHERE NOT EXISTS (SELECT 1 FROM "roles" r WHERE r.name = v.name);

INSERT INTO "apis" (id, name, "apiGroup", "isPublic", "isActive", "mtId1", "recordCreatedDate", "recordModifiedDate")
SELECT encode(gen_random_bytes(12), 'hex'), v.name, v.grp, false, true, '*', now(), now()
FROM (VALUES
  ('GET /api/push/key', 'push:view'),
  ('GET /api/push/device', 'push:view'),
  ('POST /api/push/subscribe', 'push:device'),
  ('POST /api/push/unsubscribe', 'push:device')
) AS v(name, grp)
WHERE NOT EXISTS (SELECT 1 FROM "apis" a WHERE a.name = v.name AND a."apiGroup" = v.grp);

INSERT INTO "apisRolesMapping" (id, "roleId", "apiId", "isActive", "mtId1", "recordCreatedDate", "recordModifiedDate")
SELECT encode(gen_random_bytes(12), 'hex'), r.id, a.id, true, '*', now(), now()
FROM "roles" r CROSS JOIN "apis" a
WHERE r.name IN ('Super Admin', 'CompanyAdmin', 'Creator', 'Viewer')
  AND a."apiGroup" IN ('push:view', 'push:device')
  AND NOT EXISTS (SELECT 1 FROM "apisRolesMapping" m WHERE m."roleId" = r.id AND m."apiId" = a.id);
