// Utilitaires partages des tests d'API (lances par `npm test`, cf. scripts/test-api.mjs).
// Chaque fichier de test utilise SA plage d'adresses IP (en-tete CF-Connecting-IP) : les
// fichiers tournent en parallele et les limiteurs/quota sont comptes par IP.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { randomUUID } from 'node:crypto';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

export const API = process.env.API_URL || 'http://127.0.0.1:8799';
const WRANGLER = process.env.TEST_WRANGLER || join(ROOT, 'node_modules', 'wrangler', 'bin', 'wrangler.js');
const PERSIST = process.env.TEST_PERSIST_DIR || join(ROOT, '.wrangler', 'test-state');
const DB_NAME = process.env.TEST_DB_NAME || 'RaceUp-User-Data';

// Jeton factice de Cloudflare : accepte par la cle secrete de test 1x...AA du serveur de test
export const TURNSTILE_TOKEN = 'XXXX.DUMMY.TOKEN.XXXX';
export const PASSWORD = 'Azerty123';
export const DAY_MS = 24 * 60 * 60 * 1000;

export const uid = () => randomUUID().replace(/-/g, '').slice(0, 10);
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Requete HTTP vers l'API locale. `body` = objet JSON, `raw` = corps brut. */
export async function req(method, path, { ip, body, raw, headers = {} } = {}) {
  const init = { method, headers: { ...headers }, redirect: 'manual' };
  if (ip) init.headers['CF-Connecting-IP'] = ip;
  if (raw !== undefined) {
    init.body = raw;
    init.headers['Content-Type'] = init.headers['Content-Type'] || 'application/json';
  } else if (body !== undefined) {
    init.body = JSON.stringify(body);
    init.headers['Content-Type'] = 'application/json';
  }
  const res = await fetch(API + path, init);
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    // reponse non JSON (robots.txt, 413 brut...)
  }
  return { status: res.status, headers: res.headers, text, json };
}

/** Donnees d'inscription uniques (adresse gmail.com : domaine accepte). */
export function newUser(tag = 'u') {
  const id = uid();
  return { email: `${tag}${id}@gmail.com`, password: PASSWORD, username: `${tag}${id}`, first_name: 'Test', last_name: 'Auto' };
}

export function register(user, ip, extra = {}) {
  return req('POST', '/api/auth/register', { ip, body: { ...user, turnstile_token: TURNSTILE_TOKEN, ...extra } });
}

export function login(email, ip, password = PASSWORD) {
  return req('POST', '/api/auth/login', { ip, body: { email, password } });
}

export function supportPayload(email, extra = {}) {
  return {
    email,
    name: 'Client Test',
    category: 'question',
    message: 'Bonjour, ceci est une question de test automatise.',
    turnstile_token: TURNSTILE_TOKEN,
    ...extra,
  };
}

/** Echappe une valeur pour une requete SQL de test (les valeurs viennent des tests eux-memes). */
export const sql = (value) => `'${String(value).replace(/'/g, "''")}'`;

const run = promisify(execFile);

/**
 * Execute du SQL sur la base D1 LOCALE de test (jamais la production : --local + --persist-to).
 * Asynchrone expres : un appel bloquant (spawnSync, ~4 s) figerait la boucle d'evenements et
 * le prochain fetch reutiliserait une connexion keep-alive deja fermee par le serveur (ECONNRESET).
 * Plusieurs instructions separees par ";" passent en un seul appel.
 */
export async function d1(statement) {
  let stdout;
  try {
    ({ stdout } = await run(
      process.execPath,
      [WRANGLER, 'd1', 'execute', DB_NAME, '--local', '--persist-to', PERSIST, '--json', '--command', statement],
      { cwd: ROOT, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024, env: { ...process.env, WRANGLER_SEND_METRICS: 'false' } }
    ));
  } catch (err) {
    throw new Error(`d1 execute a echoue (${statement.slice(0, 80)}) :\n${err.stdout ?? ''}\n${err.stderr ?? ''}`);
  }
  const parsed = JSON.parse(stdout.slice(stdout.indexOf('[')));
  return parsed.flatMap((block) => block.results ?? []);
}

/** Declenche le handler scheduled() du Worker local, comme le ferait le cron horaire. */
export async function triggerCron(timeMs) {
  const res = await fetch(`${API}/cdn-cgi/local/scheduled?cron=${encodeURIComponent('17 * * * *')}&time=${timeMs}`);
  return { status: res.status, text: await res.text() };
}

/** Repete `check` jusqu'a ce qu'il renvoie une valeur vraie (taches en arriere-plan). */
export async function waitFor(check, { timeout = 15_000, interval = 500 } = {}) {
  const deadline = Date.now() + timeout;
  let last;
  while (Date.now() < deadline) {
    last = await check();
    if (last) return last;
    await sleep(interval);
  }
  return last;
}
