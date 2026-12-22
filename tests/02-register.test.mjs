// Inscription : anti-robots (champ piege, Turnstile), domaines refuses, quota par IP,
// cookie de session. IP : 198.51.100.10-29
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { newUser, register, req, uid } from './helpers.mjs';

describe('Inscription', () => {
  test('Domaines reserves ou jetables refuses (example.com, yopmail)', async () => {
    for (const domain of ['example.com', 'yopmail.com']) {
      const u = newUser('d');
      const r = await register({ ...u, email: `x${uid()}@${domain}` }, '198.51.100.10');
      assert.equal(r.json?.error?.code, 'EMAIL_DOMAIN_NOT_ALLOWED', domain);
    }
  });

  test('Champ piege rempli -> refus generique 400', async () => {
    const r = await register(newUser('h'), '198.51.100.11', { website: 'http://spam.example' });
    assert.equal(r.status, 400);
    assert.equal(r.json?.error?.code, 'VALIDATION_ERROR');
  });

  test('Turnstile (mode enforce) : sans jeton -> 403 BOT_CHECK_FAILED', async () => {
    const r = await register(newUser('t'), '198.51.100.12', { turnstile_token: undefined });
    assert.equal(r.status, 403);
    assert.equal(r.json?.error?.code, 'BOT_CHECK_FAILED');
  });

  test('Inscription valide : adresse normalisee, jetons et cookie de session host-only', async () => {
    const u = newUser('ok');
    const r = await register({ ...u, email: `  ${u.email.replace('@gmail.com', '@Gmail.com')} `, first_name: 'Jean-Pierre', birth_date: '1990-05-04' }, '198.51.100.13');
    assert.equal(r.status, 201, r.text);
    assert.equal(r.json?.data?.user?.email, u.email);
    assert.ok(r.json?.data?.access_token, 'access_token attendu');
    assert.ok(r.json?.data?.refresh_token, 'refresh_token attendu');

    const cookie = r.headers.getSetCookie().find((c) => c.startsWith('raceup_session='));
    assert.ok(cookie, 'cookie raceup_session attendu');
    assert.match(cookie, /HttpOnly/i);
    assert.match(cookie, /SameSite=Lax/i);
    // Cookie host-only : jamais partage avec les autres sous-domaines de race-up.net
    assert.doesNotMatch(cookie, /Domain=/i);
  });

  test('Doublon email -> 409 EMAIL_ALREADY_EXISTS', async () => {
    const u = newUser('dup');
    assert.equal((await register(u, '198.51.100.14')).status, 201);
    const r = await register({ ...u, username: `dup${uid()}` }, '198.51.100.14');
    assert.equal(r.status, 409);
    assert.equal(r.json?.error?.code, 'EMAIL_ALREADY_EXISTS');
  });

  test('Date de naissance invalide refusee', async () => {
    const r = await register(newUser('b'), '198.51.100.15', { birth_date: 'pas une date' });
    assert.equal(r.json?.error?.code, 'VALIDATION_ERROR');
  });

  test('Quota : 5 inscriptions par IP et par 24 h, la 6e -> 429', async () => {
    const ip = '198.51.100.20';
    for (let i = 1; i <= 5; i++) {
      const r = await register(newUser(`q${i}`), ip);
      assert.equal(r.status, 201, `inscription ${i} : ${r.text}`);
    }
    const r = await register(newUser('q6'), ip);
    assert.equal(r.status, 429);
    assert.equal(r.json?.error?.code, 'RATE_LIMITED');
  });

  test('Mot de passe faible refuse', async () => {
    const r = await req('POST', '/api/auth/register', { ip: '198.51.100.16', body: { ...newUser('w'), password: 'faible' } });
    assert.equal(r.json?.error?.code, 'VALIDATION_ERROR');
  });
});
