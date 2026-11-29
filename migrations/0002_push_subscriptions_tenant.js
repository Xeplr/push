// PUSH SUBSCRIPTIONS BY COMPANY — whose company (mtId1) and workspace (mtId2)
// a device was switched on in, so `everyone` means everyone in the caller's
// company and never every device in the database.
//
//   mtId1, mtId2   from the request's tenant context at /subscribe; '' when it
//                  carries none (an app without tenants)
//   unique         (endpoint, mtId1, mtId2) instead of endpoint alone: one
//                  phone switched on in two companies is two rows
//
// EXISTING ROWS keep NULL in both: their company was never recorded and cannot
// be worked out — the same person may belong to several. NULL is nobody's
// company, so:
//   - `everyone` never reaches them, in any app;
//   - a person's send made inside a company never reaches them;
//   - a person's send made with no company (an app without tenants) still does.
// The switch in @xeplr/ui-account shows such a device OFF (/device answers
// no), and one tap switches it on again with its company recorded — the old
// row is replaced then. Nothing is deleted here.
exports.up = async function(knex) {
  await knex.schema.alterTable('push_subscriptions', function(table) {
    table.string('mtId1', 100);
    table.string('mtId2', 100);
  });
  await knex.schema.alterTable('push_subscriptions', function(table) {
    table.dropUnique(['endpoint']);
    table.unique(['endpoint', 'mtId1', 'mtId2']);
    table.index(['mtId1', 'mtId2']);
  });
};

// Back to one row per endpoint: the newest row of each is kept.
exports.down = async function(knex) {
  await knex.schema.alterTable('push_subscriptions', function(table) {
    table.dropIndex(['mtId1', 'mtId2']);
    table.dropUnique(['endpoint', 'mtId1', 'mtId2']);
  });
  var rows = await knex('push_subscriptions').select('id', 'endpoint').orderBy('createdAt', 'desc').orderBy('id', 'desc');
  var seen = {};
  var extra = rows.filter(function(r) {
    if (seen[r.endpoint]) return true;
    seen[r.endpoint] = true;
    return false;
  }).map(function(r) { return r.id; });
  if (extra.length) await knex('push_subscriptions').whereIn('id', extra).delete();
  await knex.schema.alterTable('push_subscriptions', function(table) {
    table.dropColumn('mtId1');
    table.dropColumn('mtId2');
    table.unique(['endpoint']);
  });
};
