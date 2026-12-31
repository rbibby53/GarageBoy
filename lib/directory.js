'use strict';
// People from the authentik directory (GET /api/v3/core/users/), kept in a local
// table so vehicles can be shared with someone before they have ever signed in,
// and so access ends when an account is deactivated or leaves the allowed group.
// Membership counts through nested groups when the token may view groups (GET /api/v3/core/groups/).

const { HttpError, bad, str } = require('./validate');

const MIGRATE_V5 = `
ALTER TABLE users ADD COLUMN avatar TEXT NOT NULL DEFAULT '';
ALTER TABLE users ADD COLUMN dir_uid TEXT NOT NULL DEFAULT '';
CREATE TABLE directory_users (
  uid TEXT PRIMARY KEY,
  username TEXT NOT NULL DEFAULT '',
  name TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL DEFAULT '',
  active INTEGER NOT NULL DEFAULT 1,
  in_group INTEGER NOT NULL DEFAULT 1
);
PRAGMA user_version = 5;
`;

const SERVICE_TYPES = ['service_account', 'internal_service_account'];
const MAX_PAGES = 50; // 5,000 people or groups

/** Every entry of an authentik list. `what` names it in error messages. */
async function fetchAll({ url, token }, list, what, query = '') {
  const base = String(url).replace(/\/+$/, '');
  const out = [];
  let firstPk = null;
  for (let page = 1; page <= MAX_PAGES; page++) {
    let res;
    try {
      res = await fetch(`${base}/api/v3/core/${list}/?page=${page}&page_size=100${query}`, {
        headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' }, signal: AbortSignal.timeout(15000),
      });
    } catch (e) {
      throw new Error(`could not reach the directory at ${base} (${e.cause?.code || e.name})`);
    }
    if (res.status === 404 && page > 1) break; // past the last page
    if (res.status === 401 || res.status === 403) {
      throw Object.assign(new Error(`the directory refused AUTHENTIK_TOKEN (${res.status}). It needs permission to view ${what}`), { refused: true });
    }
    if (!res.ok) throw new Error(`directory request failed (${res.status})`);
    const body = await res.json().catch(() => null);
    if (!body || !Array.isArray(body.results)) throw new Error('the directory did not answer with a list of ' + what);
    if (!body.results.length) break;
    if (page > 1 && body.results[0].pk === firstPk) break; // the same page again: paging is not supported
    if (page === 1) firstPk = body.results[0].pk;
    out.push(...body.results.filter(Boolean));
    if (body.pagination && !body.pagination.next) break;
  }
  return out;
}

/** The ids of the group with this name and of every group nested inside it, at any depth. */
function withNested(groups, name) {
  const inside = new Set(groups.filter((g) => g.name === name).map((g) => g.pk));
  // Newer authentik lists several parents per group, older versions have a single one.
  const parentsOf = (g) => (Array.isArray(g.parents) ? g.parents : g.parent ? [g.parent] : []);
  for (let size = -1; size !== inside.size;) {
    size = inside.size;
    for (const g of groups) if (parentsOf(g).some((pk) => inside.has(pk))) inside.add(g.pk);
  }
  return inside;
}

/** Reads every person from authentik. Filtering is done here, so only paging depends on query parameters. */
async function fetchPeople(conf) {
  const { group, adminGroup } = conf;
  let inside = new Set(), insideAdmin = new Set(), groupsSeen = false;
  if (group || adminGroup) {
    try {
      const all = await fetchAll(conf, 'groups', 'groups', '&include_users=false');
      groupsSeen = true;
      if (group) inside = withNested(all, group);
      if (adminGroup) insideAdmin = withNested(all, adminGroup);
    } catch (e) {
      if (!e.refused) throw e;
      // The token may only view users: direct members are all we can see.
    }
  }
  const people = [];
  for (const u of await fetchAll(conf, 'users', 'users')) {
    if (typeof u.uid !== 'string' || !u.uid) continue;
    if (SERVICE_TYPES.includes(u.type) || u.username === 'AnonymousUser') continue;
    const text = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
    const mine = Array.isArray(u.groups_obj) ? u.groups_obj.filter(Boolean) : [];
    const direct = (name) => !!name && mine.some((g) => g.name === name);
    people.push({
      // Through a nested group only: the sign-in token's default groups claim cannot show these.
      nestedIn: !!group && !direct(group) && mine.some((g) => inside.has(g.pk)),
      admin: direct(adminGroup) || mine.some((g) => insideAdmin.has(g.pk)),
      nestedAdmin: !!adminGroup && !direct(adminGroup) && mine.some((g) => insideAdmin.has(g.pk)),
      uid: u.uid.slice(0, 200), username: text(u.username, 150), name: text(u.name, 40) || text(u.username, 40),
      email: text(u.email, 200).toLowerCase(), active: u.is_active !== false,
      inGroup: !group || (Array.isArray(u.groups_obj) && u.groups_obj.some((g) => g && (g.name === group || inside.has(g.pk)))),
    });
  }
  return { people, nested: !group || inside.size > 0, groupsSeen };
}

/** ctx: { q, tx, config, avatarOf, dropCalendar }. config.directory = { url, token }; the group comes from config.oidc.allowedGroup. */
function createDirectory(ctx) {
  const { q, tx, config, avatarOf, dropCalendar } = ctx;
  const conf = config.oidc && config.directory ? { ...config.directory, group: config.oidc.allowedGroup, adminGroup: config.oidc.adminGroup } : null;
  const enabled = !!conf;
  const meta = (key) => q('SELECT value FROM meta WHERE key = ?').get(key)?.value || '';
  const setMeta = (key, value) => q('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)').run(key, value);

  // Which directory entry is this local account? The token subject first, then a link made earlier, then an email only one entry has.
  function entryFor(u) {
    const bySub = q('SELECT * FROM directory_users WHERE uid = ?').get(u.sub.slice(5));
    if (bySub) return bySub;
    if (u.dir_uid) return q('SELECT * FROM directory_users WHERE uid = ?').get(u.dir_uid) || null;
    if (!u.email) return null;
    const same = q('SELECT * FROM directory_users WHERE email = ?').all(u.email);
    return same.length === 1 ? same[0] : null;
  }

  /** Called at sign-in, so the person shows as "joined" in the share list right away. */
  function link(user) {
    if (!enabled) return;
    const e = entryFor(user);
    if (e && e.uid !== user.dir_uid) q('UPDATE users SET dir_uid = ? WHERE id = ?').run(e.uid, user.id);
  }

  /**
   * What the last read of the directory says about someone signing in, by their token subject: whether they are in the
   * allowed group, or the admin group, through a nested group. Direct membership is left to the token, which is fresher.
   */
  function nested(sub) {
    if (!enabled) return { allowed: false, admin: false };
    let lists = {};
    try { lists = JSON.parse(meta('directory_nested') || '{}'); } catch { /* treat as none */ }
    const has = (list) => Array.isArray(list) && list.includes(sub);
    return { allowed: has(lists.allowed), admin: has(lists.admins) };
  }

  let running = null;
  /** Pulls the directory. Returns { people, revoked, nested }; nested is false when only direct members could be seen. Nothing changes unless the whole list was read. */
  function sync() {
    if (!enabled) return Promise.resolve(null);
    running = running || (async () => {
      try {
        const { people, nested, groupsSeen } = await fetchPeople(conf);
        if (!people.length) throw new Error('the directory returned no people, so nothing was changed');
        // Nobody at all in the allowed group means the answer is not to be believed (a renamed group, or a list
        // that no longer says who is in which group). Acting on it would sign everyone out and delete their keys.
        if (conf.group && !people.some((p) => p.active && p.inGroup)) throw new Error(`the directory lists nobody in "${conf.group}", so nothing was changed`);
        const revoked = tx(() => {
          q('DELETE FROM directory_users').run();
          const add = q('INSERT OR REPLACE INTO directory_users (uid, username, name, email, active, in_group) VALUES (?,?,?,?,?,?)');
          for (const p of people) add.run(p.uid, p.username, p.name, p.email, p.active ? 1 : 0, p.inGroup ? 1 : 0);
          // Invites made earlier by typing an address now belong to the one person in the directory who has it.
          q(`UPDATE vehicle_invites SET dir_uid = (SELECT d.uid FROM directory_users d WHERE d.email = vehicle_invites.email AND d.active = 1 AND d.in_group = 1)
             WHERE dir_uid = '' AND email != '' AND (SELECT COUNT(*) FROM directory_users d WHERE d.email = vehicle_invites.email AND d.active = 1 AND d.in_group = 1) = 1`).run();
          // People who are in a group only through one nested inside it. Sign-in asks about these (see `nested` below).
          setMeta('directory_nested', JSON.stringify({
            allowed: people.filter((p) => p.active && p.nestedIn).map((p) => p.uid),
            admins: people.filter((p) => p.active && p.nestedAdmin).map((p) => p.uid),
          }));
          const admins = new Set(people.filter((p) => p.active && p.admin).map((p) => p.uid));
          const out = [];
          for (const u of q("SELECT id, sub, email, name, dir_uid, admin FROM users WHERE sub LIKE 'oidc:%'").all()) {
            const e = entryFor(u);
            if (e && e.uid !== u.dir_uid) q('UPDATE users SET dir_uid = ? WHERE id = ?').run(e.uid, u.id);
            // With groups in view the directory knows who the admins are, so a change does not wait for the next sign-in.
            if (conf.adminGroup && groupsSeen && e && Number(admins.has(e.uid)) !== u.admin) q('UPDATE users SET admin = ? WHERE id = ?').run(Number(admins.has(e.uid)), u.id);
            // Access ends for an account that is deactivated, out of the group, or deleted after we had linked it.
            const allowed = e ? e.active && e.in_group : !u.dir_uid;
            if (allowed) continue;
            const n = q('DELETE FROM sessions WHERE user_id = ?').run(u.id).changes + q('DELETE FROM api_tokens WHERE user_id = ?').run(u.id).changes
              + q('DELETE FROM obd_devices WHERE user_id = ?').run(u.id).changes
              + dropCalendar(u.id).changes; // a calendar address works without signing in, so it has to go too
            if (n) out.push(u.email || u.name);
          }
          setMeta('directory_synced', new Date().toISOString());
          setMeta('directory_error', '');
          return out;
        });
        return { people: people.length, revoked, nested };
      } catch (e) {
        setMeta('directory_error', e.message);
        throw e;
      } finally {
        running = null;
      }
    })();
    return running;
  }

  /** Hourly, from the server's timer. */
  async function tick(now = Date.now()) {
    if (!enabled) return null;
    const last = Date.parse(meta('directory_tried')) || 0;
    if (now - last < 60 * 60 * 1000) return null;
    setMeta('directory_tried', new Date(now).toISOString());
    return sync();
  }

  // Everyone who may sign in, apart from the person asking.
  function people(user) {
    return q(`SELECT d.uid, d.name, d.email, u.id AS user_id, u.avatar FROM directory_users d LEFT JOIN users u ON u.dir_uid = d.uid
              WHERE d.active = 1 AND d.in_group = 1 ORDER BY d.name COLLATE NOCASE, d.uid`).all()
      .filter((p) => p.user_id !== user.id && !(p.email && p.email === user.email && !p.user_id))
      .map((p) => ({ uid: p.uid, id: p.user_id, name: p.name, email: p.email, joined: !!p.user_id, avatar: p.user_id ? avatarOf(p) : null }));
  }

  /** For the share route: the directory person behind a uid, as { userId } or { email }. */
  function resolve(uid) {
    if (!enabled) throw bad('the directory is not connected');
    const p = q('SELECT * FROM directory_users WHERE uid = ? AND active = 1 AND in_group = 1').get(str(uid, 'person', { max: 200, required: true }));
    if (!p) throw new HttpError(404, 'that person is not in the directory');
    const u = q('SELECT id FROM users WHERE dir_uid = ?').get(p.uid);
    if (u) return { userId: u.id };
    if (!p.email) throw bad(`${p.name} has no email address in the directory. They can be added after they sign in once`);
    return { email: p.email, uid: p.uid };
  }

  const routes = [
    ['GET', /^\/api\/directory$/, (m, b, user) => ({
      enabled, synced_at: meta('directory_synced') || null, error: enabled ? meta('directory_error') || null : null,
      people: enabled ? people(user) : [],
    })],
    // Anyone signed in may ask for a refresh, at most once a minute.
    ['POST', /^\/api\/directory\/sync$/, async (m, b, user) => {
      if (!enabled) throw bad('the directory is not connected');
      if (Date.now() - (Date.parse(meta('directory_tried')) || 0) > 60 * 1000) {
        setMeta('directory_tried', new Date().toISOString());
        try { await sync(); } catch (e) { throw new HttpError(502, e.message); }
      }
      return { synced_at: meta('directory_synced') || null, people: people(user) };
    }],
  ];

  return { enabled, routes, sync, tick, link, resolve, nested };
}

module.exports = { createDirectory, MIGRATE_V5 };
