// WHOSE A DEVICE IS — the company (mtId1) and workspace (mtId2) a device was
// switched on in, and the ones a send is made for.
//
// Both come from the work's tenant context, @xeplr/db's getMtContext(): the
// host's mtMiddleware() sets it from the request's headers (x-company-id,
// x-workspace-id), and a workflow or job runs inside it too. Never from a
// request body.
//
// '' means "no company": an app with no tenants (registerMTs() never called),
// or a request that carried none. NULL in the table means "not known" — a
// device switched on before 1.1.0 — and is never one company's (see
// migrations/0002).
//
// @xeplr/db is an optional peer: required lazily, so an app without it is an
// app without tenants. It must be the HOST's copy — its context lives in that
// module instance — which a peer dependency gives.

function clean(v) {
  return v === undefined || v === null ? '' : String(v).trim();
}

/** { mtId1, mtId2 } — '' for a level not given. */
function tenantKey(t) {
  t = t || {};
  return { mtId1: clean(t.mtId1), mtId2: clean(t.mtId2) };
}

/** The tenant the current work runs as, from @xeplr/db; none without it. */
function contextTenant() {
  var db;
  try {
    db = require('@xeplr/db');
  } catch (err) {
    if (err && err.code === 'MODULE_NOT_FOUND' && /@xeplr\/db/.test(err.message)) return tenantKey(null);
    throw err;
  }
  return tenantKey(db.getMtContext ? db.getMtContext() : null);
}

module.exports = { tenantKey: tenantKey, contextTenant: contextTenant };
