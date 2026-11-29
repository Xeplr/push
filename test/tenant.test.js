// Devices by company, on a real Postgres: the table and both migrations, the
// router behind @xeplr/db's mtMiddleware() on a real Express app, and
// push.send inside the tenant context — only the push service itself (the
// network call to Google/Mozilla/Apple) is a recorder.
//
// Skipped without a Postgres; a scratch database is created and dropped:
//   PUSH_TEST_PG='{"host":"localhost","port":5432,"user":"me","password":""}' npm test
var test = require('node:test');
var assert = require('node:assert/strict');
var path = require('node:path');
var express = require('express');
var Knex = require('knex');
var db = require('@xeplr/db');
var push = require('..');
var { tenantKey, contextTenant } = require('../lib/tenant');

var PG = process.env.PUSH_TEST_PG ? JSON.parse(process.env.PUSH_TEST_PG) : null;
var MIGRATIONS = { directory: path.join(__dirname, '..', 'migrations'), tableName: 'xeplr_push_migrations', loadExtensions: ['.js'] };
var VAPID = { publicKey: 'BPub', privateKey: 'priv', subject: 'mailto:ops@x.com' };

test('tenantKey / contextTenant: "" for a level not given; the context when there is one', function() {
  assert.deepEqual(tenantKey(null), { mtId1: '', mtId2: '' });
  assert.deepEqual(tenantKey({ mtId1: ' c1 ', mtId2: 7 }), { mtId1: 'c1', mtId2: '7' });
  assert.deepEqual(contextTenant(), { mtId1: '', mtId2: '' });
  db.runWithMt({ mtId1: 'c9', mtId2: 'w9' }, function() {
    assert.deepEqual(contextTenant(), { mtId1: 'c9', mtId2: 'w9' });
  });
});

test('devices by company: everyone and a person stay inside the caller\'s', { skip: !PG && 'PUSH_TEST_PG not set' }, async function(t) {
  var { Client } = require('pg');
  var name = 'xeplr_push_tenant_test_' + process.pid;
  var admin = new Client(Object.assign({}, PG, { database: 'postgres' }));
  await admin.connect();
  await admin.query('create database ' + name);
  var knex = Knex({ client: 'pg', connection: Object.assign({}, PG, { database: name }), pool: { min: 0, max: 2 } });
  var server;
  t.after(async function() {
    if (server) await new Promise(function(r) { server.close(r); });
    await knex.destroy();
    await admin.query('drop database if exists ' + name + ' with (force)');
    await admin.end();
  });

  // A device switched on before 1.1.0: no company recorded.
  await knex.migrate.up(Object.assign({ name: '0001_push_subscriptions.js' }, MIGRATIONS));
  await knex('push_subscriptions').insert({ id: 'old1', userId: 'u-neha', email: 'neha@x.com', endpoint: 'https://push.example/old', p256dh: 'k', auth: 'a' });

  var delivered = [];
  var webPush = { sendNotification: async function(sub) { delivered.push(sub.endpoint); } };
  var ran = await push.init({ knex: knex, vapid: VAPID, webPush: webPush, log: { warn: function() {} } });
  assert.deepEqual(ran.migrations, ['0002_push_subscriptions_tenant.js']);
  var old = await knex('push_subscriptions').where({ id: 'old1' }).first();
  assert.equal(old.mtId1, null, 'an existing row keeps "company unknown"');

  // The app: tenant headers → context, then the push routes behind sign-in.
  db.registerMTs({ l1: { name: 'companyId', header: 'x-company-id' }, l2: { name: 'workspaceId', header: 'x-workspace-id' } });
  t.after(function() { db.registerMTs({}); });
  var app = express();
  app.use(function(req, res, next) { req.user = { id: req.get('x-user'), email: req.get('x-email') }; next(); });
  app.use(db.mtMiddleware());
  app.use('/api/push', push.router({ userOf: function(req) { return req.user; } }));
  server = app.listen(0);
  var base = 'http://127.0.0.1:' + server.address().port + '/api/push';

  async function call(method, route, who, company, workspace, body) {
    var headers = { 'content-type': 'application/json', 'x-user': who.id, 'x-email': who.email };
    if (company) headers['x-company-id'] = company;
    if (workspace) headers['x-workspace-id'] = workspace;
    var res = await fetch(base + route, { method: method, headers: headers, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, data: (await res.json()).dataArray[0] };
  }
  function on(who, n, company, workspace) {
    return call('POST', '/subscribe', who, company, workspace, { subscription: { endpoint: 'https://push.example/' + n, keys: { p256dh: 'k' + n, auth: 'a' + n } } });
  }
  async function send(target, tenant) {
    delivered.length = 0;
    var out = await db.runWithMt(tenant, function() { return push.send(target, { title: 'News' }); });
    return { out: out, to: delivered.slice().sort() };
  }

  var neha = { id: 'u-neha', email: 'neha@x.com' };
  var riya = { id: 'u-riya', email: 'riya@x.com' };
  var amit = { id: 'u-amit', email: 'amit@x.com' };

  // The old device shows OFF in a company, so one tap records its company.
  assert.equal((await call('GET', '/device?endpoint=' + encodeURIComponent('https://push.example/old'), neha, 'A')).data.on, false);

  // Company A: Neha (two workspaces) and Riya. Company B: Amit, and Neha's
  // phone switched on there too.
  assert.equal((await on(neha, 1, 'A', 'w1')).status, 200);
  assert.equal((await on(neha, 2, 'A', 'w2')).status, 200);
  assert.equal((await on(riya, 3, 'A', 'w1')).status, 200);
  assert.equal((await on(amit, 4, 'B', 'w1')).status, 200);
  assert.equal((await on(neha, 1, 'B', 'w1')).status, 200);
  assert.equal((await on(neha, 1, 'B', 'w1')).status, 200, 'again: still one row');
  var rows = await knex('push_subscriptions').where({ endpoint: 'https://push.example/1' }).orderBy('mtId1').select('mtId1', 'mtId2', 'userId');
  assert.deepEqual(rows.map(function(r) { return r.mtId1 + '/' + r.mtId2; }), ['A/w1', 'B/w1'], 'one phone in two companies is two rows');

  assert.equal((await call('GET', '/device?endpoint=' + encodeURIComponent('https://push.example/4'), amit, 'B', 'w1')).data.on, true);
  assert.equal((await call('GET', '/device?endpoint=' + encodeURIComponent('https://push.example/4'), amit, 'A', 'w1')).data.on, false, 'on in B is not on in A');

  // everyone from A: A's devices only — never B's, never the unknown one.
  var a = await send({ everyone: true }, { mtId1: 'A' });
  assert.deepEqual(a.to, ['https://push.example/1', 'https://push.example/2', 'https://push.example/3']);
  assert.deepEqual(a.out, { devices: 3, sent: 3, removed: 0, failed: 0 });
  assert.deepEqual((await send({ everyone: true }, { mtId1: 'A', mtId2: 'w2' })).to, ['https://push.example/2'], 'and only the workspace, when given');
  assert.deepEqual((await send({ everyone: true }, { mtId1: 'B' })).to, ['https://push.example/1', 'https://push.example/4']);
  assert.deepEqual((await send({ everyone: true }, { mtId1: 'C' })).to, [], 'a company with no devices: nothing, not everything');
  assert.deepEqual((await send({ everyone: true }, {})).to, [], 'no company: none of the companies\' devices, nor the unknown one');

  // A person: their devices in the caller's company, any workspace.
  assert.deepEqual((await send({ emails: ['neha@x.com'] }, { mtId1: 'A' })).to, ['https://push.example/1', 'https://push.example/2']);
  assert.deepEqual((await send({ userIds: ['u-neha'] }, { mtId1: 'B', mtId2: 'w9' })).to, ['https://push.example/1']);
  assert.deepEqual((await send({ userIds: ['u-amit'] }, { mtId1: 'A' })).to, [], 'Amit is in B: a send from A never reaches him');
  // With no company at all (an app without tenants), a person's old device still gets theirs.
  assert.deepEqual((await send({ userIds: ['u-neha'] }, {})).to, ['https://push.example/old']);
  // Named outright, for work with no context.
  delivered.length = 0;
  await push.send({ everyone: true }, { title: 'News' }, { tenant: { mtId1: 'B' } });
  assert.deepEqual(delivered.sort(), ['https://push.example/1', 'https://push.example/4']);

  // The old device switched on again in A: its company recorded, the unknown row gone.
  assert.equal((await call('POST', '/subscribe', neha, 'A', 'w1', { subscription: { endpoint: 'https://push.example/old', keys: { p256dh: 'k', auth: 'a' } } })).status, 200);
  assert.deepEqual(await knex('push_subscriptions').where({ endpoint: 'https://push.example/old' }).select('mtId1', 'mtId2'), [{ mtId1: 'A', mtId2: 'w1' }]);

  // The phone signed in as somebody else leaves Neha in every company.
  assert.equal((await on(riya, 1, 'A', 'w1')).status, 200);
  assert.deepEqual(await knex('push_subscriptions').where({ endpoint: 'https://push.example/1' }).select('userId', 'mtId1'), [{ userId: 'u-riya', mtId1: 'A' }]);

  // Switched off: that person's rows of the endpoint, everywhere.
  await on(amit, 5, 'A', 'w1');
  await on(amit, 5, 'B', 'w1');
  assert.equal((await call('POST', '/unsubscribe', amit, 'A', 'w1', { endpoint: 'https://push.example/5' })).status, 200);
  assert.equal((await knex('push_subscriptions').where({ endpoint: 'https://push.example/5' })).length, 0);

  // Down and up again: back to one row per endpoint, then by company.
  await on(amit, 6, 'A', 'w1');
  await on(amit, 6, 'B', 'w1');
  await knex.migrate.down(MIGRATIONS);
  var cols = await knex('push_subscriptions').columnInfo();
  assert.equal(cols.mtId1, undefined);
  var endpoints = (await knex('push_subscriptions').select('endpoint')).map(function(r) { return r.endpoint; });
  assert.equal(new Set(endpoints).size, endpoints.length, 'one row per endpoint after down');
  await knex.migrate.latest(MIGRATIONS);
  assert.ok((await knex('push_subscriptions').columnInfo()).mtId1);
});
