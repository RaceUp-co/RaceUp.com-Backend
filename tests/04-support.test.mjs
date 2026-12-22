// Formulaire de support / demande de devis (public). IP : 198.51.100.40-59
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { req, supportPayload, uid } from './helpers.mjs';

const send = (ip, body) => req('POST', '/api/support', { ip, body });

describe('Support', () => {
  test('Demande valide -> 201', async () => {
    const r = await send('198.51.100.40', supportPayload(`ok${uid()}@gmail.com`));
    assert.equal(r.status, 201, r.text);
    assert.ok(r.json?.data?.ticket_id);
  });

  test('Champ piege -> faux succes (le robot ne doit rien apprendre)', async () => {
    const r = await send('198.51.100.41', supportPayload(`bot${uid()}@gmail.com`, { website: 'x' }));
    assert.equal(r.status, 201);
  });

  test('Turnstile (mode enforce) : sans jeton -> 403 BOT_CHECK_FAILED', async () => {
    const r = await send('198.51.100.42', supportPayload(`t${uid()}@gmail.com`, { turnstile_token: undefined }));
    assert.equal(r.status, 403);
    assert.equal(r.json?.error?.code, 'BOT_CHECK_FAILED');
  });

  test('Domaine reserve refuse', async () => {
    const r = await send('198.51.100.43', supportPayload('a@example.com'));
    assert.equal(r.json?.error?.code, 'EMAIL_DOMAIN_NOT_ALLOWED');
  });

  test('Quota : 3 demandes par adresse et par 24 h, la 4e -> 429', async () => {
    const email = `quota${uid()}@gmail.com`;
    for (let i = 1; i <= 3; i++) {
      const r = await send(`198.51.100.${44 + i}`, supportPayload(email, { message: `Bonjour, question numero ${i}` }));
      assert.equal(r.status, 201, `demande ${i} : ${r.text}`);
    }
    const r = await send('198.51.100.48', supportPayload(email, { message: 'Bonjour, question numero 4' }));
    assert.equal(r.status, 429);
    assert.equal(r.json?.error?.code, 'TOO_MANY_REQUESTS');
  });

  test('Categorie invalide -> message de validation en francais', async () => {
    const r = await send('198.51.100.49', supportPayload(`c${uid()}@gmail.com`, { category: 'nope' }));
    assert.equal(r.json?.error?.code, 'VALIDATION_ERROR');
    assert.match(r.json?.error?.message ?? '', /Catégorie invalide/);
  });
});
