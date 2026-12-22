#!/usr/bin/env node
/**
 * npm test : tests d'API de bout en bout sur une base locale ISOLEE.
 *
 *   1. recree une base D1 locale vierge dans .wrangler/test-state (jamais la base de dev) ;
 *   2. y applique schema + migrations (meme liste que db:init:local + db:migrate:local) ;
 *   3. demarre `wrangler dev` sur 127.0.0.1:8799 avec des reglages de TEST :
 *        - Turnstile en mode enforce avec la cle de test officielle (jeton factice accepte) ;
 *        - emails desactives (RESEND_API_KEY vide : rien ne part, journalise en 'skipped') ;
 *        - secrets JWT/CONSENT factices (aucun secret reel necessaire, CI comprise) ;
 *   4. lance `node --test tests/` puis arrete le serveur.
 *
 * Aucun compte Cloudflare n'est necessaire : tout tourne en local (miniflare).
 */
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const WRANGLER = join(ROOT, 'node_modules', 'wrangler', 'bin', 'wrangler.js');
const PERSIST = join(ROOT, '.wrangler', 'test-state');
const PORT = Number(process.env.TEST_API_PORT || 8799);
const API_URL = `http://127.0.0.1:${PORT}`;
const DB_NAME = 'RaceUp-User-Data';

// Cles de test publiques de Cloudflare Turnstile : le secret "1x...AA" valide tout jeton.
const TEST_VARS = {
  JWT_SECRET: 'test-only-jwt-secret-0123456789abcdef0123456789',
  CONSENT_SALT: 'test-only-consent-salt',
  TURNSTILE_SECRET_KEY: '1x0000000000000000000000000000000AA',
  TURNSTILE_MODE: 'enforce',
  RESEND_API_KEY: '',
};

const WRANGLER_ENV = { ...process.env, WRANGLER_SEND_METRICS: 'false' };

// .dev.vars est lu par wrangler dev : une vraie cle Resend ou Stripe y ferait partir de
// vrais emails (adresses de test aleatoires) ou appeler Stripe pendant les tests.
function assertNoLiveKeys() {
  const file = join(ROOT, '.dev.vars');
  if (!existsSync(file)) return;
  const names = readFileSync(file, 'utf8')
    .split(/\r?\n/)
    .map((line) => line.split('=')[0].trim())
    .filter((name) => name === 'RESEND_API_KEY' || name.startsWith('STRIPE_'));
  if (names.length) {
    throw new Error(`.dev.vars definit ${names.join(', ')} : retirez-les (ou renommez le fichier) avant npm test.`);
  }
}

function wranglerSync(args) {
  const r = spawnSync(process.execPath, [WRANGLER, ...args], { cwd: ROOT, encoding: 'utf8', env: WRANGLER_ENV });
  if (r.status !== 0) {
    throw new Error(`wrangler ${args.slice(0, 3).join(' ')} a echoue :\n${r.stdout}\n${r.stderr}`);
  }
  return r.stdout;
}

// Liste des fichiers SQL : source unique = scripts db:init:local + db:migrate:local
function sqlFiles() {
  const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
  const chain = `${pkg.scripts['db:init:local']} && ${pkg.scripts['db:migrate:local']}`;
  return [...chain.matchAll(/--file=\.?\/?(db\/[^\s&]+\.sql)/g)].map((m) => join(ROOT, m[1]));
}

function prepareDatabase() {
  rmSync(PERSIST, { recursive: true, force: true });
  mkdirSync(PERSIST, { recursive: true });
  const all = sqlFiles().map((f) => readFileSync(f, 'utf8')).join('\n;\n');
  const bundle = join(PERSIST, 'all-migrations.sql');
  writeFileSync(bundle, all);
  wranglerSync(['d1', 'execute', DB_NAME, '--local', '--persist-to', PERSIST, `--file=${bundle}`]);
}

function startServer() {
  const vars = Object.entries(TEST_VARS).flatMap(([k, v]) => ['--var', `${k}:${v}`]);
  const child = spawn(
    process.execPath,
    [WRANGLER, 'dev', '--ip', '127.0.0.1', '--port', String(PORT), '--persist-to', PERSIST, '--test-scheduled', ...vars],
    { cwd: ROOT, env: WRANGLER_ENV, stdio: ['ignore', 'pipe', 'pipe'], detached: process.platform !== 'win32' }
  );
  let log = '';
  child.stdout.on('data', (d) => (log += d));
  child.stderr.on('data', (d) => (log += d));
  // Journal complet conserve pour le diagnostic (.wrangler/ est ignore par git)
  child.on('exit', (code) => (log += `\n[wrangler dev termine, code ${code}]\n`));
  return { child, getLog: () => log };
}

function stopServer(child) {
  if (!child || child.exitCode !== null) return;
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
  } else {
    try {
      process.kill(-child.pid, 'SIGTERM');
    } catch {
      child.kill('SIGTERM');
    }
  }
}

async function waitForHealth(timeoutMs = 90_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${API_URL}/api/health`);
      if (res.ok) return;
    } catch {
      // serveur pas encore pret
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`API locale injoignable sur ${API_URL} apres ${timeoutMs / 1000} s`);
}

let server;
let exitCode = 1;
// Ctrl+C : ne pas laisser un wrangler dev orphelin sur le port de test
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    stopServer(server?.child);
    process.exit(130);
  });
}
try {
  assertNoLiveKeys();
  console.log('→ Base de test vierge (schema + migrations)…');
  prepareDatabase();
  console.log(`→ Demarrage de l'API sur ${API_URL}…`);
  server = startServer();
  await waitForHealth();
  console.log('→ Tests\n');
  const extra = process.argv.slice(2);
  const run = spawnSync(process.execPath, ['--test', '--test-reporter=spec', ...(extra.length ? extra : ['tests/*.test.mjs'])], {
    cwd: ROOT,
    stdio: 'inherit',
    env: { ...WRANGLER_ENV, API_URL, TEST_PERSIST_DIR: PERSIST, TEST_WRANGLER: WRANGLER, TEST_DB_NAME: DB_NAME },
  });
  exitCode = run.status ?? 1;
  if (exitCode !== 0) {
    writeFileSync(join(PERSIST, 'wrangler-dev.log'), server.getLog());
    console.error(`\n--- fin du journal wrangler dev (complet : .wrangler/test-state/wrangler-dev.log) ---\n${server.getLog().slice(-3000)}`);
  }
} catch (err) {
  console.error(String(err?.message || err));
  if (server) console.error('\n--- journal wrangler dev ---\n' + server.getLog().slice(-4000));
} finally {
  stopServer(server?.child);
}
process.exit(exitCode);
