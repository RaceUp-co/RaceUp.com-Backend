import type { Context, Next } from 'hono';
import type { AppType } from '../types';
import { getClientIP } from '../utils/hash';

// Chaque ligne journalisee = une ecriture D1. Pour tenir la charge (robots, scanners,
// pics de trafic), on ne garde que ce qui a une valeur d'analyse ou de securite.

// Lectures publiques tres frequentes et sans interet une fois reussies
const QUIET_GET_PATHS = new Set([
  '/api/health',
  '/api/maintenance',
  '/api/reviews/public',
  '/api/payments/config',
  '/robots.txt',
  '/favicon.ico',
]);

// Scanners automatiques (wp-login.php, .env, phpmyadmin...) : leurs 404 hors API et hors
// dashboard sont echantillonnes (10 %) — on garde la tendance sans saturer la table.
const SCANNER_404_SAMPLE_RATE = 0.1;

export async function loggerMiddleware(
  c: Context<AppType>,
  next: Next
): Promise<void> {
  const start = Date.now();

  await next();

  const method = c.req.method;
  // Pre-vols CORS et HEAD : aucune information utile
  if (method === 'OPTIONS' || method === 'HEAD') return;

  const duration = Date.now() - start;
  const path = new URL(c.req.url).pathname;
  const status = c.res.status;

  // Page de connexion du dashboard (affichage) : bruit
  if (path === '/dashboard/login' && method === 'GET') return;
  if (method === 'GET' && status < 400 && QUIET_GET_PATHS.has(path)) return;
  if (
    status === 404 &&
    !path.startsWith('/api/') &&
    !path.startsWith('/dashboard') &&
    Math.random() >= SCANNER_404_SAMPLE_RATE
  ) {
    return;
  }

  // Extract user_id from JWT payload if available
  let userId: string | null = null;
  try {
    const payload = c.get('jwtPayload');
    if (payload?.sub) userId = payload.sub;
  } catch {
    // No JWT payload available
  }

  // Extract error message for failed requests
  let error: string | null = null;
  if (status >= 400) {
    try {
      const cloned = c.res.clone();
      const body = await cloned.text();
      error = body.substring(0, 500);
    } catch {
      error = null;
    }
  }

  const ip = getClientIP(c.req.raw.headers);
  const country = c.req.header('cf-ipcountry') ?? null;
  // Bornes de taille : un user-agent ou un chemin geant ne doit pas gonfler la table
  const userAgent = c.req.header('user-agent')?.substring(0, 300) ?? null;

  // Fire-and-forget: don't block the response
  const logPromise = c.env.DB.prepare(
    'INSERT INTO request_logs (method, path, status_code, duration_ms, user_id, ip, country, user_agent, error, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
  )
    .bind(
      method,
      path.substring(0, 500),
      status,
      duration,
      userId,
      ip === 'unknown' ? null : ip,
      country,
      userAgent,
      error,
      new Date().toISOString()
    )
    .run()
    .catch((err) => console.error('Logger error:', err));

  if (c.executionCtx?.waitUntil) {
    c.executionCtx.waitUntil(logPromise);
  }
}
