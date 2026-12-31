'use strict';
// Minimal OpenID Connect client (authorization code flow + PKCE) for Authentik
// or any other standards-following provider. No dependencies.

const crypto = require('node:crypto');

const b64u = (buf) => Buffer.from(buf).toString('base64url');
const norm = (u) => String(u).replace(/\/+$/, '');
const FLOW_TTL_MS = 10 * 60 * 1000;
const JWKS_RETRY_MS = 10 * 1000;
const LOGOUT_MAX_AGE_S = 5 * 60;
const LOGOUT_EVENT = 'http://schemas.openid.net/event/backchannel-logout';

function createOidc({ issuer, clientId, clientSecret, baseUrl, scopes = 'openid profile email' }) {
  const redirectUri = norm(baseUrl) + '/auth/callback';
  // A login in progress lives in the browser's own cookie, signed with a key made at start-up, so
  // nothing is kept here for someone who has not signed in yet and /auth/login cannot be used to fill a table.
  const flowKey = crypto.randomBytes(32);
  const flowMac = (text) => b64u(crypto.createHmac('sha256', flowKey).update(text).digest());
  const seenLogouts = new Map(); // jti -> when it may be forgotten
  let meta = null, metaAt = 0, jwks = null, jwksAt = 0;

  async function getJson(url, init) {
    const res = await fetch(url, { ...init, signal: AbortSignal.timeout(10000) });
    const body = await res.json().catch(() => null);
    if (!res.ok || !body) throw new Error(`identity provider request failed (${res.status}) for ${url}`);
    return body;
  }

  async function discover() {
    if (meta && Date.now() - metaAt < 3600e3) return meta;
    const m = await getJson(norm(issuer) + '/.well-known/openid-configuration');
    if (norm(m.issuer) !== norm(issuer)) throw new Error(`issuer mismatch: provider says ${m.issuer}, OIDC_ISSUER is ${issuer}`);
    for (const k of ['authorization_endpoint', 'token_endpoint', 'jwks_uri']) if (!m[k]) throw new Error(`provider metadata is missing ${k}`);
    meta = m;
    metaAt = Date.now();
    return m;
  }

  async function findKey(kid, kty) {
    const pick = () => (jwks || []).find((k) => k.kty === kty && (kid ? k.kid === kid : true));
    let key = pick();
    // An unknown key may be a new one, so look again, but not for every request: the logout endpoint is open to anyone.
    if (!key && Date.now() - jwksAt > JWKS_RETRY_MS) {
      jwks = (await getJson((await discover()).jwks_uri)).keys || [];
      jwksAt = Date.now();
      key = pick();
    }
    if (!key) throw new Error('no matching signing key at the identity provider');
    return crypto.createPublicKey({ key, format: 'jwk' });
  }

  // Checks shared by ID tokens and logout tokens: signature, issuer, audience and expiry.
  async function verifyJwt(jwt, what, { expOptional = false } = {}) {
    const parts = String(jwt || '').split('.');
    if (parts.length !== 3) throw new Error(`malformed ${what}`);
    const header = JSON.parse(Buffer.from(parts[0], 'base64url'));
    const claims = JSON.parse(Buffer.from(parts[1], 'base64url'));
    const data = Buffer.from(parts[0] + '.' + parts[1]);
    const sig = Buffer.from(parts[2], 'base64url');
    let ok = false;
    if (header.alg === 'RS256') {
      ok = crypto.verify('sha256', data, await findKey(header.kid, 'RSA'), sig);
    } else if (header.alg === 'ES256') {
      ok = crypto.verify('sha256', data, { key: await findKey(header.kid, 'EC'), dsaEncoding: 'ieee-p1363' }, sig);
    } else if (header.alg === 'HS256') {
      const want = crypto.createHmac('sha256', clientSecret).update(data).digest();
      ok = sig.length === want.length && crypto.timingSafeEqual(sig, want);
    } else {
      throw new Error(`unsupported ${what} algorithm ${header.alg}`);
    }
    if (!ok) throw new Error(`${what} signature is not valid`);
    const aud = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
    const now = Date.now() / 1000;
    if (norm(claims.iss) !== norm(issuer)) throw new Error(`${what} issuer mismatch`);
    if (!aud.includes(clientId)) throw new Error(`${what} audience mismatch`);
    // A logout token need not carry `exp` (authentik's does not): then it has to be freshly issued.
    if (claims.exp == null && expOptional) {
      if (typeof claims.iat !== 'number' || Math.abs(now - claims.iat) > LOGOUT_MAX_AGE_S) throw new Error(`${what} is not recent`);
    } else if (typeof claims.exp !== 'number' || claims.exp < now - 60) throw new Error(`${what} has expired`);
    return { header, claims };
  }

  async function verifyIdToken(jwt, nonce) {
    const { claims } = await verifyJwt(jwt, 'id_token');
    if (claims.nonce !== nonce) throw new Error('id_token nonce mismatch');
    if (!claims.sub) throw new Error('id_token has no subject');
    return claims;
  }

  /**
   * Verifies a back-channel logout token (OpenID Connect Back-Channel Logout 1.0, section 2.6).
   * Returns { sub, sid }; at least one of them is set.
   */
  async function verifyLogoutToken(jwt) {
    const { header, claims } = await verifyJwt(jwt, 'logout_token', { expOptional: true });
    if (header.typ && !['logout+jwt', 'jwt'].includes(String(header.typ).toLowerCase())) throw new Error('that is not a logout_token');
    const event = claims.events && typeof claims.events === 'object' ? claims.events[LOGOUT_EVENT] : null;
    if (!event || typeof event !== 'object') throw new Error('logout_token has no logout event');
    if (claims.nonce !== undefined) throw new Error('logout_token must not have a nonce');
    const text = (v) => (typeof v === 'string' ? v : '');
    const out = { sub: text(claims.sub), sid: text(claims.sid) };
    if (!out.sub && !out.sid) throw new Error('logout_token names no person or session');
    // Each token is good once, so a copy of one cannot sign the person out again later.
    const nowMs = Date.now();
    for (const [k, until] of seenLogouts) if (until < nowMs) seenLogouts.delete(k);
    if (typeof claims.jti === 'string' && claims.jti) {
      if (seenLogouts.has(claims.jti)) throw new Error('logout_token was already used');
      if (seenLogouts.size < 5000) seenLogouts.set(claims.jti, Math.max(nowMs, (typeof claims.exp === 'number' ? claims.exp : 0) * 1000) + (LOGOUT_MAX_AGE_S + 60) * 1000);
    }
    return out;
  }

  /** Starts a login. Returns the provider URL to send the browser to, plus the value for its flow cookie. */
  async function begin() {
    const m = await discover();
    const state = b64u(crypto.randomBytes(24));
    const nonce = b64u(crypto.randomBytes(24));
    const verifier = b64u(crypto.randomBytes(32));
    const body = [state, nonce, verifier, Date.now() + FLOW_TTL_MS].join('.');
    const u = new URL(m.authorization_endpoint);
    u.search = new URLSearchParams({
      response_type: 'code', client_id: clientId, redirect_uri: redirectUri, scope: scopes, state, nonce,
      code_challenge: b64u(crypto.createHash('sha256').update(verifier).digest()), code_challenge_method: 'S256',
    }).toString();
    return { url: u.toString(), state, flow: `${body}.${flowMac(body)}` };
  }

  /** The login a flow cookie stands for, if it is ours, unexpired and for this `state`. */
  function readFlow(flow, state) {
    const parts = String(flow || '').split('.');
    if (parts.length !== 5) return null;
    const mac = Buffer.from(parts[4]), want = Buffer.from(flowMac(parts.slice(0, 4).join('.')));
    if (mac.length !== want.length || !crypto.timingSafeEqual(mac, want)) return null;
    if (!state || parts[0] !== state || !(Number(parts[3]) > Date.now())) return null;
    return { nonce: parts[1], verifier: parts[2] };
  }

  /** Finishes a login. `flow` is the cookie from begin(). Returns the verified id_token claims. */
  async function finish({ code, state, flow: cookie }) {
    const flow = readFlow(cookie, state);
    if (!flow) throw new Error('login attempt expired, try again');
    const m = await discover();
    const tokens = await getJson(m.token_endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      body: new URLSearchParams({
        grant_type: 'authorization_code', code, redirect_uri: redirectUri, client_id: clientId,
        client_secret: clientSecret, code_verifier: flow.verifier,
      }),
    });
    return verifyIdToken(tokens.id_token, flow.nonce);
  }

  return { begin, finish, readFlow, verifyLogoutToken, redirectUri };
}

module.exports = { createOidc };
