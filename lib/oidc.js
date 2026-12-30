'use strict';
// Minimal OpenID Connect client (authorization code flow + PKCE) for Authentik
// or any other standards-following provider. No dependencies.

const crypto = require('node:crypto');

const b64u = (buf) => Buffer.from(buf).toString('base64url');
const norm = (u) => String(u).replace(/\/+$/, '');
const FLOW_TTL_MS = 10 * 60 * 1000;

function createOidc({ issuer, clientId, clientSecret, baseUrl, scopes = 'openid profile email' }) {
  const redirectUri = norm(baseUrl) + '/auth/callback';
  const flows = new Map(); // state -> { nonce, verifier, at }
  let meta = null, metaAt = 0, jwks = null;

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
    if (!key) {
      jwks = (await getJson((await discover()).jwks_uri)).keys || [];
      key = pick();
    }
    if (!key) throw new Error('no matching signing key at the identity provider');
    return crypto.createPublicKey({ key, format: 'jwk' });
  }

  async function verifyIdToken(jwt, nonce) {
    const parts = String(jwt || '').split('.');
    if (parts.length !== 3) throw new Error('malformed id_token');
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
      throw new Error(`unsupported id_token algorithm ${header.alg}`);
    }
    if (!ok) throw new Error('id_token signature is not valid');
    const aud = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
    const now = Date.now() / 1000;
    if (norm(claims.iss) !== norm(issuer)) throw new Error('id_token issuer mismatch');
    if (!aud.includes(clientId)) throw new Error('id_token audience mismatch');
    if (typeof claims.exp !== 'number' || claims.exp < now - 60) throw new Error('id_token has expired');
    if (claims.nonce !== nonce) throw new Error('id_token nonce mismatch');
    if (!claims.sub) throw new Error('id_token has no subject');
    return claims;
  }

  /** Starts a login. Returns the provider URL to send the browser to, plus the state value. */
  async function begin() {
    const m = await discover();
    for (const [k, f] of flows) if (Date.now() - f.at > FLOW_TTL_MS) flows.delete(k);
    if (flows.size >= 500) throw new Error('too many sign-ins in progress, try again in a few minutes'); // bound memory: /auth/login needs no session
    const state = b64u(crypto.randomBytes(24));
    const nonce = b64u(crypto.randomBytes(24));
    const verifier = b64u(crypto.randomBytes(32));
    flows.set(state, { nonce, verifier, at: Date.now() });
    const u = new URL(m.authorization_endpoint);
    u.search = new URLSearchParams({
      response_type: 'code', client_id: clientId, redirect_uri: redirectUri, scope: scopes, state, nonce,
      code_challenge: b64u(crypto.createHash('sha256').update(verifier).digest()), code_challenge_method: 'S256',
    }).toString();
    return { url: u.toString(), state };
  }

  /** Finishes a login. Returns the verified id_token claims. */
  async function finish({ code, state }) {
    const flow = flows.get(state);
    flows.delete(state);
    if (!flow || Date.now() - flow.at > FLOW_TTL_MS) throw new Error('login attempt expired, try again');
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

  return { begin, finish, redirectUri };
}

module.exports = { createOidc };
