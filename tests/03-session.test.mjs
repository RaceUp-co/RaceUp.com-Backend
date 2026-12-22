// Sessions : connexion, rotation des refresh tokens (tolerance 30 s), deconnexion, OAuth,
// creation de projet reservee au staff. IP : 198.51.100.30-39
import { before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { login, newUser, register, req, sleep } from './helpers.mjs';

const bearer = (token) => ({ Authorization: `Bearer ${token}` });

describe('Session', () => {
  const user = newUser('s');
  let tokens;

  before(async () => {
    assert.equal((await register(user, '198.51.100.30')).status, 201);
  });

  test('Connexion -> 200 + jetons', async () => {
    const r = await login(user.email, '198.51.100.31');
    assert.equal(r.status, 200, r.text);
    tokens = r.json.data;
    assert.ok(tokens.access_token && tokens.refresh_token);
  });

  test('Mauvais mot de passe -> 401 INVALID_CREDENTIALS', async () => {
    const r = await login(user.email, '198.51.100.31', 'Mauvais123');
    assert.equal(r.status, 401);
    assert.equal(r.json?.error?.code, 'INVALID_CREDENTIALS');
  });

  test('Profil /me avec le jeton', async () => {
    const r = await req('GET', '/api/auth/me', { headers: bearer(tokens.access_token) });
    assert.equal(r.status, 200);
    assert.equal(r.json?.data?.email ?? r.json?.data?.user?.email, user.email);
  });

  test('Creation de projet par un client -> 403 PROJECT_CREATION_RESTRICTED', async () => {
    const r = await req('POST', '/api/projects', {
      headers: bearer(tokens.access_token),
      body: { service_type: 'web', name: 'Spam' },
    });
    assert.equal(r.status, 403);
    assert.equal(r.json?.error?.code, 'PROJECT_CREATION_RESTRICTED');
  });

  test('Refresh mal forme -> 400', async () => {
    const r = await req('POST', '/api/auth/refresh', { ip: '198.51.100.32', body: { refresh_token: 'abc' } });
    assert.equal(r.json?.error?.code, 'VALIDATION_ERROR');
  });

  test('Jeton Google bidon -> 401 GOOGLE_AUTH_FAILED', async () => {
    const r = await req('POST', '/api/auth/google', { ip: '198.51.100.33', body: { access_token: 'ya29.faux-jeton' } });
    assert.equal(r.status, 401);
    assert.equal(r.json?.error?.code, 'GOOGLE_AUTH_FAILED');
  });

  // Deux onglets qui rafraichissent en meme temps : les deux reussissent (tolerance de
  // 30 s), puis l'ancien jeton est refuse. Test lent (~32 s) : il tourne en dernier.
  test('Rotation : refresh concurrents acceptes, rejeu refuse apres la tolerance', { timeout: 60_000 }, async () => {
    const old = tokens.refresh_token;
    const [a, b] = await Promise.all([
      req('POST', '/api/auth/refresh', { ip: '198.51.100.34', body: { refresh_token: old } }),
      req('POST', '/api/auth/refresh', { ip: '198.51.100.35', body: { refresh_token: old } }),
    ]);
    assert.equal(a.status, 200, a.text);
    assert.equal(b.status, 200, b.text);
    assert.notEqual(a.json.data.refresh_token, old);

    // Les nouveaux jetons fonctionnent
    const me = await req('GET', '/api/auth/me', { headers: bearer(a.json.data.access_token) });
    assert.equal(me.status, 200);
    const next = await req('POST', '/api/auth/refresh', { ip: '198.51.100.36', body: { refresh_token: b.json.data.refresh_token } });
    assert.equal(next.status, 200, next.text);

    await sleep(31_500);
    const replay = await req('POST', '/api/auth/refresh', { ip: '198.51.100.37', body: { refresh_token: old } });
    assert.equal(replay.status, 401);
    assert.equal(replay.json?.error?.code, 'INVALID_REFRESH_TOKEN');
  });
});

describe('Deconnexion', () => {
  test('logout revoque toutes les sessions du compte', async () => {
    const user = newUser('lo');
    const reg = await register(user, '198.51.100.38');
    assert.equal(reg.status, 201);
    const { access_token, refresh_token } = reg.json.data;

    const out = await req('POST', '/api/auth/logout', { headers: bearer(access_token) });
    assert.equal(out.status, 200, out.text);

    const r = await req('POST', '/api/auth/refresh', { ip: '198.51.100.39', body: { refresh_token } });
    assert.equal(r.status, 401);
  });
});
