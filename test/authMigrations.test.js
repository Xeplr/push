// The access catalog push ships (migrations-auth/): every route the router
// serves has its `apis` row, with a group, mapped to roles beyond Super Admin
// — and running it twice changes nothing.
//
// The SQL part runs on a real Postgres in a scratch database (created and
// dropped) and is skipped without one:
//   PUSH_TEST_PG='{"host":"localhost","port":5432,"user":"me","password":""}' npm test
var test = require('node:test');
var assert = require('node:assert/strict');
var fs = require('node:fs');
var path = require('node:path');
var express = require('express');
var push = require('..');

var PG = process.env.PUSH_TEST_PG ? JSON.parse(process.env.PUSH_TEST_PG) : null;
var MOUNT = '/api/push';
var FILE = path.join(push.authMigrationsDir, '0001_push_access.sql');

function routesOf() {
  var r = push.createRouter({ store: {}, publicKey: function() { return null; }, userOf: function() { return null; }, express: express });
  return r.stack.filter(function(l) { return l.route; }).map(function(l) {
    return Object.keys(l.route.methods)[0].toUpperCase() + ' ' + MOUNT + l.route.path;
  }).sort();
}

test('authMigrationsDir is shipped and holds the push catalog', function() {
  assert.equal(push.authMigrationsDir, path.join(__dirname, '..', 'migrations-auth'));
  assert.ok(fs.existsSync(FILE));
  assert.ok(require('../package.json').files.includes('migrations-auth/'), 'published with the package');
});

test('every route the router serves is in the catalog, and nothing else', function() {
  var sql = fs.readFileSync(FILE, 'utf8');
  var listed = Array.from(sql.matchAll(/\('((?:GET|POST|PUT|DELETE) [^']+)', '([^']+)'\)/g)).map(function(m) { return m[1]; }).sort();
  assert.deepEqual(listed, routesOf());
});

test('the catalog runs on Postgres, maps every role, and is idempotent', { skip: !PG && 'PUSH_TEST_PG not set' }, async function() {
  var { Client } = require('pg');
  var db = 'xeplr_push_auth_test_' + process.pid;
  var admin = new Client(Object.assign({}, PG, { database: 'postgres' }));
  await admin.connect();
  await admin.query('create database ' + db);
  var c = new Client(Object.assign({}, PG, { database: db }));
  try {
    await c.connect();
    // The columns the auth catalog has that this file writes.
    await c.query('create extension if not exists pgcrypto');
    await c.query('create table "roles" (id text primary key, name text, "isActive" boolean, "mtId1" text, "recordCreatedDate" timestamptz, "recordModifiedDate" timestamptz)');
    await c.query('create table "apis" (id text primary key, name text, "apiGroup" text, "isPublic" boolean, "isActive" boolean, "mtId1" text, "recordCreatedDate" timestamptz, "recordModifiedDate" timestamptz)');
    await c.query('create table "apisRolesMapping" (id text primary key, "roleId" text, "apiId" text, "isActive" boolean, "mtId1" text, "recordCreatedDate" timestamptz, "recordModifiedDate" timestamptz)');
    // An app with the shared vocabulary's Creator and Viewer already made.
    await c.query("insert into roles values ('r-creator', 'Creator', true, '*', now(), now()), ('r-viewer', 'Viewer', true, '*', now(), now())");

    var sql = fs.readFileSync(FILE, 'utf8');
    await c.query(sql);
    await c.query(sql);

    var apis = (await c.query('select name, "apiGroup" from apis order by name')).rows;
    assert.deepEqual(apis.map(function(a) { return a.name; }).sort(), routesOf(), 'one row per route, not two');
    assert.ok(apis.every(function(a) { return /^push:/.test(a.apiGroup); }), 'every row has a group');

    var mapped = (await c.query('select a.name as api, r.name as role from "apisRolesMapping" m join apis a on a.id = m."apiId" join roles r on r.id = m."roleId"')).rows;
    var byApi = {};
    mapped.forEach(function(m) { (byApi[m.api] = byApi[m.api] || []).push(m.role); });
    routesOf().forEach(function(name) {
      assert.deepEqual((byApi[name] || []).sort(), ['CompanyAdmin', 'Creator', 'Super Admin', 'Viewer'], name + ': every signed-in role, once');
    });
    assert.equal((await c.query("select count(*)::int as n from roles where name in ('Super Admin', 'CompanyAdmin')")).rows[0].n, 2);
  } finally {
    await c.end().catch(function() {});
    await admin.query('drop database if exists ' + db + ' with (force)');
    await admin.end();
  }
});
