// THE DEVICES — push_subscriptions, through the app's knex.
//
// A row is one device switched on by one person IN ONE COMPANY (mtId1) and
// workspace (mtId2): the same phone switched on in two companies is two rows,
// and each company's news reaches it only through its own. '' is "no company"
// (an app without tenants); NULL is a device from before 1.1.0 whose company
// is not known — it never gets news meant for a company (see devicesOf).
var crypto = require('crypto');
var { tenantKey } = require('./tenant');
var TABLE = 'push_subscriptions';
var COLUMNS = ['endpoint', 'p256dh', 'auth', 'userId', 'email', 'mtId1', 'mtId2'];

function newId() {
  return crypto.randomBytes(12).toString('hex');
}

/** @param {() => import('knex').Knex} knexOf  the app's knex, resolved on use */
function createStore(knexOf) {
  var t = function() { return knexOf()(TABLE); };
  return {
    /**
     * Switched on, in this company/workspace: one row per endpoint and
     * tenant, now this person's. The device leaves anybody else who had it
     * (it is signed in as this person now), and its pre-1.1.0 row, whose
     * company was never known, is replaced by this one.
     */
    save: async function(user, sub, userAgent, tenant) {
      var tk = tenantKey(tenant);
      var userId = String(user.id);
      var row = { userId: userId, email: user.email ? String(user.email).toLowerCase() : null, p256dh: sub.p256dh, auth: sub.auth, userAgent: userAgent ? String(userAgent).slice(0, 300) : null };
      await t().where({ endpoint: sub.endpoint }).where(function() {
        this.whereNot('userId', userId).orWhereNull('mtId1');
      }).delete();
      var existing = await t().where({ endpoint: sub.endpoint, mtId1: tk.mtId1, mtId2: tk.mtId2 }).first('id');
      if (existing) {
        await t().where({ id: existing.id }).update(row);
        return existing.id;
      }
      var id = newId();
      await t().insert(Object.assign({ id: id, endpoint: sub.endpoint, mtId1: tk.mtId1, mtId2: tk.mtId2 }, row));
      return id;
    },

    /**
     * Switched off (or signed out): this person's rows for that endpoint, in
     * every company — the browser drops the endpoint itself at the same time,
     * so no company's row for it could reach the device again anyway.
     */
    remove: function(user, endpoint) {
      return t().where({ endpoint: String(endpoint || ''), userId: String(user.id) }).delete();
    },

    /** Gone for good (the push service said 404 / 410): every row of it. */
    removeEndpoint: function(endpoint) {
      return t().where({ endpoint: endpoint }).delete();
    },

    sent: function(endpoint) {
      return t().where({ endpoint: endpoint }).update({ lastSentAt: knexOf().fn.now() });
    },

    /**
     * Whether this person has this endpoint switched on HERE — in this
     * company and workspace. A pre-1.1.0 row answers no, so the switch shows
     * off and switching it on again records its company.
     */
    has: async function(user, endpoint, tenant) {
      var tk = tenantKey(tenant);
      return Boolean(await t().where({ endpoint: String(endpoint || ''), userId: String(user.id), mtId1: tk.mtId1, mtId2: tk.mtId2 }).first('id'));
    },

    /**
     * The devices a send reaches, inside the caller's tenant:
     *
     *   everyone    every device switched on in this company — and, when a
     *               workspace is given, in that workspace. Never a device of
     *               another company, never one whose company is unknown.
     *   people      their devices (by account id and/or email) in this
     *               company, any workspace. With no company (an app without
     *               tenants) their devices with none, and their pre-1.1.0 ones.
     */
    devicesOf: function(target, tenant) {
      var tk = tenantKey(tenant);
      if (target.everyone === true) {
        var all = t().where('mtId1', tk.mtId1);
        if (tk.mtId1 && tk.mtId2) all.where('mtId2', tk.mtId2);
        return all.select(COLUMNS);
      }
      var ids = (target.userIds || []).filter(Boolean).map(String);
      var emails = (target.emails || []).filter(Boolean).map(function(e) { return String(e).toLowerCase(); });
      if (!ids.length && !emails.length) return Promise.resolve([]);
      return t().where(function() {
        if (ids.length) this.whereIn('userId', ids);
        if (emails.length) this.orWhereIn('email', emails);
      }).where(function() {
        this.where('mtId1', tk.mtId1);
        if (!tk.mtId1) this.orWhereNull('mtId1');
      }).select(COLUMNS);
    }
  };
}

module.exports = { createStore: createStore, TABLE: TABLE };
