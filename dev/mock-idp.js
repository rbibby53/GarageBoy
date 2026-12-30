'use strict';
// A stand-in OpenID Connect provider for tests and local development.
// It signs in whoever `idp.person` says, with no login page.
const http = require('node:http');
const crypto = require('node:crypto');

function mockIdp() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'k1', use: 'sig', alg: 'RS256' };
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const idp = { person: null, tamper: false, codes: new Map(), base: '', people: [], apiToken: 'dir-token', apiCalls: 0 };
  idp.server = http.createServer((req, res) => {
    const url = new URL(req.url, idp.base);
    const json = (o) => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
    if (url.pathname === '/application/o/garageboy/.well-known/openid-configuration') {
      return json({
        issuer: idp.base + '/application/o/garageboy/', authorization_endpoint: idp.base + '/authorize',
        token_endpoint: idp.base + '/token', jwks_uri: idp.base + '/jwks',
      });
    }
    if (url.pathname === '/jwks') return json({ keys: [jwk] });
    // The directory API, three people to a page. `idp.people` is the list; `idp.apiToken` the key it wants.
    if (url.pathname === '/api/v3/core/users/') {
      if (req.headers.authorization !== 'Bearer ' + idp.apiToken) { res.writeHead(403, { 'Content-Type': 'application/json' }); return res.end('{"detail":"no"}'); }
      const page = Number(url.searchParams.get('page')) || 1, size = 3, all = idp.people;
      if (page > 1 && (page - 1) * size >= all.length) { res.writeHead(404, { 'Content-Type': 'application/json' }); return res.end('{"detail":"Invalid page."}'); }
      idp.apiCalls++;
      return json({
        pagination: { next: page * size < all.length ? page + 1 : 0, previous: page - 1, count: all.length, current: page, total_pages: Math.ceil(all.length / size) },
        results: all.slice((page - 1) * size, page * size).map((p, i) => ({
          pk: (page - 1) * size + i + 1, type: 'internal', is_active: true, ...p,
          groups_obj: (p.groups || []).map((name) => ({ name })),
        })),
      });
    }
    if (url.pathname === '/authorize') {
      const code = crypto.randomBytes(8).toString('hex');
      idp.codes.set(code, { person: idp.person, nonce: url.searchParams.get('nonce'), challenge: url.searchParams.get('code_challenge'), client: url.searchParams.get('client_id') });
      const back = new URL(url.searchParams.get('redirect_uri'));
      back.searchParams.set('code', code);
      back.searchParams.set('state', url.searchParams.get('state'));
      res.writeHead(302, { Location: back.toString() });
      return res.end();
    }
    if (url.pathname === '/token') {
      let raw = '';
      req.on('data', (c) => { raw += c; });
      req.on('end', () => {
        const p = new URLSearchParams(raw);
        const grant = idp.codes.get(p.get('code'));
        idp.codes.delete(p.get('code'));
        const pkce = grant && crypto.createHash('sha256').update(p.get('code_verifier') || '').digest('base64url') === grant.challenge;
        if (!grant || !pkce || p.get('client_secret') !== 'shh') { res.writeHead(400, { 'Content-Type': 'application/json' }); return res.end('{"error":"invalid_grant"}'); }
        const head = b64({ alg: 'RS256', kid: 'k1', typ: 'JWT' });
        const body = b64({ iss: idp.base + '/application/o/garageboy/', aud: grant.client, exp: Math.floor(Date.now() / 1000) + 300, nonce: grant.nonce, ...grant.person });
        let sig = crypto.sign('sha256', Buffer.from(head + '.' + body), privateKey).toString('base64url');
        if (idp.tamper) sig = sig.slice(0, -4) + (sig.endsWith('AAAA') ? 'BBBB' : 'AAAA');
        json({ access_token: 'x', token_type: 'Bearer', id_token: `${head}.${body}.${sig}` });
      });
      return;
    }
    res.writeHead(404);
    res.end();
  });
  return idp;
}

module.exports = { mockIdp };
