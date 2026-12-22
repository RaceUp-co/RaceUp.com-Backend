// Taches planifiees (cron horaire) : veille de securite et purge des comptes vides jamais
// confirmes. Ecrit directement dans la base LOCALE de test pour simuler le passe.
// IP : 203.0.113.0/24 et 198.51.100.70-89
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { DAY_MS, d1, login, newUser, register, sql, triggerCron, waitFor } from './helpers.mjs';

const iso = (ms) => new Date(ms).toISOString();

describe('Veille de securite', () => {
  test('Pic d’echecs de connexion -> une alerte, puis silence pendant 6 h', { timeout: 90_000 }, async () => {
    const now = Date.now();
    // 35 echecs de connexion dans l'heure (seuil : 30), depuis deux IP
    const rows = Array.from({ length: 35 }, (_, i) =>
      `('login_failed', ${sql(i < 30 ? '203.0.113.50' : '203.0.113.51')}, 'test veille', ${sql(iso(now - 5 * 60_000 - i * 1000))})`
    ).join(', ');
    await d1(`INSERT INTO security_events (event_type, ip, details, created_at) VALUES ${rows}`);

    const countAlerts = async () =>
      (await d1("SELECT COUNT(*) AS n, MAX(subject) AS subject FROM email_deliveries WHERE template = 'admin_security_alert'"))[0];

    assert.equal((await triggerCron(now)).status, 200);
    // Sans RESEND_API_KEY (tests) l'email est journalise en "skipped" au lieu de partir
    const first = await waitFor(async () => {
      const r = await countAlerts();
      return r.n >= 1 ? r : null;
    });
    assert.equal(first?.n, 1, 'une alerte attendue');
    assert.match(first.subject, /Échecs de connexion/);

    // Heure suivante : toujours au-dessus du seuil, mais delai de 6 h entre deux alertes
    assert.equal((await triggerCron(now + 60_000)).status, 200);
    await new Promise((r) => setTimeout(r, 2000));
    assert.equal((await countAlerts()).n, 1, 'pas de deuxieme alerte avant 6 h');
  });
});

describe('Purge des comptes jamais confirmes (30 jours)', () => {
  test('Seuls les comptes vides non confirmes sont supprimes, et seulement a 03 h UTC', { timeout: 120_000 }, async () => {
    const users = {
      purge: newUser('pa'), // non confirme, vieux, sans session : SUPPRIME
      session: newUser('pb'), // non confirme, vieux, mais session encore valide : garde
      verified: newUser('pc'), // vieux mais adresse confirmee : garde
      staff: newUser('pd'), // vieux, non confirme, mais admin : garde
      recent: newUser('pe'), // non confirme mais recent : garde
    };
    let n = 70;
    for (const u of Object.values(users)) {
      const r = await register(u, `198.51.100.${n++}`);
      assert.equal(r.status, 201, r.text);
    }

    const old = iso(Date.now() - 60 * DAY_MS);
    const emails = (...keys) => keys.map((k) => sql(users[k].email)).join(', ');
    await d1(
      [
        `UPDATE users SET created_at = ${sql(old)} WHERE email IN (${emails('purge', 'session', 'verified', 'staff')})`,
        `UPDATE users SET email_verified_at = ${sql(old)} WHERE email = ${sql(users.verified.email)}`,
        `UPDATE users SET role = 'admin' WHERE email = ${sql(users.staff.email)}`,
        // Sessions expirees pour tous sauf "session" et "recent"
        `UPDATE refresh_tokens SET expires_at = ${sql(old)} WHERE user_id IN (SELECT id FROM users WHERE email IN (${emails('purge', 'verified', 'staff')}))`,
      ].join('; ')
    );

    const present = async () =>
      (await d1(`SELECT email FROM users WHERE email IN (${emails(...Object.keys(users))})`)).map((r) => r.email);

    // Demain 04:17 UTC : la purge ne tourne pas (veille de securite seulement)
    const tomorrow = new Date(Date.now() + DAY_MS);
    const at = (hour) => Date.UTC(tomorrow.getUTCFullYear(), tomorrow.getUTCMonth(), tomorrow.getUTCDate(), hour, 17);
    assert.equal((await triggerCron(at(4))).status, 200);
    await new Promise((r) => setTimeout(r, 2000));
    assert.ok((await present()).includes(users.purge.email), 'aucune purge hors de 03 h UTC');

    // Demain 03:17 UTC : purge quotidienne
    assert.equal((await triggerCron(at(3))).status, 200);
    const after = await waitFor(async () => {
      const list = await present();
      return list.includes(users.purge.email) ? null : list;
    });
    assert.ok(after, 'le compte vide non confirme doit etre supprime');
    for (const key of ['session', 'verified', 'staff', 'recent']) {
      assert.ok(after.includes(users[key].email), `compte "${key}" conserve`);
    }

    // Le compte supprime ne peut plus se connecter ; un compte conserve, si
    assert.equal((await login(users.purge.email, '198.51.100.80')).status, 401);
    assert.equal((await login(users.session.email, '198.51.100.81')).status, 200);
  });
});
