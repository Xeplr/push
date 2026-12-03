// The catalog is exactly what the router serves: every route lib/router.js
// answers is in lib/catalog.js with a declared group, and nothing in the
// catalog is a route that does not exist. Listed from the REAL router with
// @xeplr/auth's catalogCheck, never a hand-kept list. Under the mount the
// shipped migrations-auth rows assume (/api/push), the names are the same
// rows, with the same groups. Needs no database.
var test = require('node:test');
var assert = require('node:assert/strict');
var fs = require('node:fs');
var path = require('node:path');
var express = require('express');
var check = require('@xeplr/auth').catalogCheck;

check.recordRoutes(express);   // before the router is built
var catalog = require('../lib/catalog');
var push = require('../index');

var MOUNT = '/api/push';

function served() {
  // A Router, not an app: catalogCheck reads `app.router`, which Express 4
  // (this package's dev copy) throws on.
  var app = express.Router();
  app.use(push.router({ userOf: function() { return null; }, express: express }));
  var listed = check.listRoutes(app);
  assert.deepEqual(listed.unknown || [], [], 'every router was built after recordRoutes');
  return listed.routes.map(function(r) { return r.method.toUpperCase() + ' ' + r.path; }).sort();
}

test('every route the router serves is in the catalog, and nothing else', function() {
  var inCatalog = catalog.routes.map(function(r) { return r.method + ' ' + r.path; }).sort();
  assert.deepEqual(inCatalog, served());
});

test('every route names a group the catalog declares', function() {
  var groups = new Set(catalog.groups);
  catalog.routes.concat(catalog.menus).forEach(function(r) {
    assert.ok(r.public || groups.has(r.group), (r.path || r.name) + ' → ' + r.group);
  });
  assert.equal(catalog.source, require('../package.json').name);
});

test('the package exports it beside router()', function() {
  assert.equal(push.catalog, catalog);
});

test('under /api/push the names and groups are the shipped migrations-auth rows', function() {
  var sql = fs.readFileSync(path.join(push.authMigrationsDir, '0001_push_access.sql'), 'utf8');
  var rows = Array.from(sql.matchAll(/\('((?:GET|POST|PUT|DELETE) [^']+)', '([^']+)'\)/g)).map(function(m) { return m[1] + ' ' + m[2]; }).sort();
  var mounted = catalog.routes.map(function(r) { return r.method + ' ' + MOUNT + r.path + ' ' + r.group; }).sort();
  assert.deepEqual(mounted, rows);
});
