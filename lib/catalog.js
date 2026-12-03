// What the push router serves, by group — for the app that mounts it.
//
// The app mounts `router()` and this list together (@xeplr/base-apis 3.3:
// `routes: { '/api/push': { router: push.router({ userOf }), catalog: push.catalog } }`),
// and base-apis registers each route with the app's auth, with the app's
// prefix in front. Auth adds the rows it lacks, mapped to Super Admin only;
// the app grants these groups to its roles. migrations-auth/0001 already
// grants both to Super Admin, CompanyAdmin, Creator and Viewer for an app
// that mounts at /api/push: there the names below come out identical to its
// rows ('GET /api/push/key', …), so nothing is added twice.
//
// Every route lib/router.js serves is here, and nothing else:
// test/catalog.test.js lists the real router and fails when they differ.
//
//   push:view    is push on here (the public key), is this device switched on
//   push:device  switch THIS device on or off, for the signed-in person
//
// Every route acts only on the caller's own device, so every signed-in role
// should hold both groups.
module.exports = {
  source: '@xeplr/push',
  groups: ['push:view', 'push:device'],
  routes: [
    { method: 'GET',  path: '/key',         group: 'push:view' },
    { method: 'GET',  path: '/device',      group: 'push:view' },
    { method: 'POST', path: '/subscribe',   group: 'push:device' },
    { method: 'POST', path: '/unsubscribe', group: 'push:device' }
  ],
  menus: []
};
