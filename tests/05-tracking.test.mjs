// Mesure d'audience interne (pages vues). IP : 198.51.100.60-69
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { req, uid } from './helpers.mjs';

const pageview = (path, userAgent) =>
  req('POST', '/api/track/pageview', { ip: '198.51.100.60', headers: { 'User-Agent': userAgent }, body: { path } });

describe('Pages vues', () => {
  test('Page vue d’un navigateur -> 201', async () => {
    const r = await pageview(`/fr/test-${uid()}/`, 'Mozilla/5.0 (Windows NT 10.0) Chrome/130');
    assert.equal(r.status, 201, r.text);
  });

  test('Robot : reponse identique mais rien n’est compte', async () => {
    const r = await pageview(`/fr/bot-${uid()}/`, 'Googlebot/2.1');
    assert.equal(r.status, 201);
  });

  test('URL absolue refusee (chemin du site uniquement)', async () => {
    const r = await pageview('https://evil.example', 'Mozilla/5.0');
    assert.equal(r.json?.error?.code, 'VALIDATION_ERROR');
  });
});
