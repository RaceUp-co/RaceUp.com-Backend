// Format des erreurs, limites de taille, en-tetes et CORS. IP : 198.51.100.1-9
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { API, req } from './helpers.mjs';

describe('Erreurs et format', () => {
  test('JSON malforme -> 400 BAD_REQUEST (jamais 500)', async () => {
    const r = await req('POST', '/api/auth/login', { ip: '198.51.100.1', raw: '{bad json' });
    assert.equal(r.status, 400);
    assert.equal(r.json?.success, false);
    assert.equal(r.json?.error?.code, 'BAD_REQUEST');
  });

  test("Validation -> format d'erreur standard", async () => {
    const r = await req('POST', '/api/auth/login', { ip: '198.51.100.1', body: { email: 'pas-un-email', password: 'x' } });
    assert.equal(r.status, 400);
    assert.equal(r.json?.success, false);
    assert.equal(r.json?.error?.code, 'VALIDATION_ERROR');
    assert.equal(typeof r.json?.error?.message, 'string');
  });

  test('Mot de passe geant refuse avant tout calcul de hachage', async () => {
    const r = await req('POST', '/api/auth/login', { ip: '198.51.100.2', body: { email: 'a@gmail.com', password: 'a'.repeat(300) } });
    assert.equal(r.status, 400);
    assert.equal(r.json?.error?.code, 'VALIDATION_ERROR');
  });

  test('Corps de plus de 100 Ko -> 413', async () => {
    const r = await req('POST', '/api/support', { ip: '198.51.100.3', body: { message: 'a'.repeat(200_000) } });
    assert.equal(r.status, 413);
  });

  test('Route inconnue -> 404 au format standard', async () => {
    const r = await req('GET', '/api/nexiste-pas', { ip: '198.51.100.4' });
    assert.equal(r.status, 404);
    assert.equal(r.json?.success, false);
  });

  test('Sante + en-tetes de securite + X-Robots-Tag', async () => {
    const r = await req('GET', '/api/health');
    assert.equal(r.status, 200);
    assert.equal(r.json?.status, 'ok');
    assert.match(r.headers.get('x-robots-tag') ?? '', /noindex/);
    assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
  });

  test("robots.txt de l'API interdit l'indexation", async () => {
    const r = await req('GET', '/robots.txt');
    assert.equal(r.status, 200);
    assert.match(r.text, /Disallow: \//);
  });
});

describe('CORS (credentials) : seulement les domaines de RaceUp', () => {
  const preflight = (origin) =>
    fetch(`${API}/api/auth/login`, {
      method: 'OPTIONS',
      headers: { Origin: origin, 'Access-Control-Request-Method': 'POST' },
    });

  for (const origin of ['https://race-up.net', 'https://www.race-up.net']) {
    test(`${origin} autorise`, async () => {
      const r = await preflight(origin);
      assert.equal(r.headers.get('access-control-allow-origin'), origin);
      assert.equal(r.headers.get('access-control-allow-credentials'), 'true');
    });
  }

  for (const origin of ['https://raceup.com', 'https://raceup-com.pages.dev', 'https://evil.example', 'null']) {
    test(`${origin} refuse`, async () => {
      const r = await preflight(origin);
      assert.equal(r.headers.get('access-control-allow-origin'), null);
    });
  }

  test("localhost autorise quand l'API tourne en local (dev du front)", async () => {
    const r = await preflight('http://localhost:3000');
    assert.equal(r.headers.get('access-control-allow-origin'), 'http://localhost:3000');
  });
});
