import { Hono } from 'hono';
import type { Context } from 'hono';
import { cors } from 'hono/cors';
import { bodyLimit } from 'hono/body-limit';
import { HTTPException } from 'hono/http-exception';
import type { AppType, Bindings } from './types';
import { runRetention } from './services/retention';
import { runSecurityWatch } from './services/security-watch';
import authRoutes from './routes/auth';
import adminRoutes from './routes/admin';
import projectRoutes from './routes/projects';
import trackingRoutes from './routes/tracking';
import consentRoutes from './routes/consent';
import supportRoutes from './routes/support';
import emailRoutes from './routes/emails';
import reviewRoutes from './routes/reviews';
import maintenanceRoutes from './routes/maintenance';
import paymentRoutes from './routes/payments';
import { loggerMiddleware } from './middleware/logger';
import { isCorsAllowedOrigin } from './utils/origins';
import { dashboardAuthMiddleware } from './dashboard/session';
import dashboardAuthRoutes from './dashboard/routes/auth';
import overviewRoutes from './dashboard/routes/overview';
import logsRoutes from './dashboard/routes/logs';
import errorsRoutes from './dashboard/routes/errors';
import usersRoutes from './dashboard/routes/users';
import projectsDashRoutes from './dashboard/routes/projects';
import databaseRoutes from './dashboard/routes/database';
import docsRoutes from './dashboard/routes/docs';
import configRoutes from './dashboard/routes/config';
import emailsDashRoutes from './dashboard/routes/emails';
import consentDashRoutes from './dashboard/routes/consent';
import paymentsDashRoutes from './dashboard/routes/payments';

const app = new Hono<AppType>();

// Security headers
app.use('*', async (c, next) => {
  await next();
  c.header('X-Content-Type-Options', 'nosniff');
  c.header('X-Frame-Options', 'DENY');
  // '0' : le filtre XSS des anciens navigateurs est obsolete et exploitable (recommandation OWASP)
  c.header('X-XSS-Protection', '0');
  // API + dashboard : rien a indexer (pages de connexion, documentation interne)
  c.header('X-Robots-Tag', 'noindex, nofollow');
  c.header('Referrer-Policy', 'strict-origin-when-cross-origin');
  c.header('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
});

// Logger — intercepts all requests for dashboard metrics
app.use('*', loggerMiddleware);

// Taille maximale des corps de requete. Sans limite, un client peut envoyer des centaines
// de Mo qu'un parseur (JSON, multipart, Zod) chargera en memoire (128 Mo par isolate).
const tooLarge = (c: Context<AppType>) =>
  c.json({ success: false, error: { code: 'PAYLOAD_TOO_LARGE', message: 'Requête trop volumineuse.' } }, 413);
const bodyLimits = {
  json: bodyLimit({ maxSize: 100 * 1024, onError: tooLarge }), // JSON et formulaires
  webhook: bodyLimit({ maxSize: 1024 * 1024, onError: tooLarge }), // evenements Stripe / Resend
  // Fichiers : 100 Mo = plafond de la plateforme (livrables du staff). Les clients sont
  // limites a 25 Mo par la route elle-meme, avant lecture du corps (Content-Length).
  upload: bodyLimit({ maxSize: 100 * 1024 * 1024, onError: tooLarge }),
};
app.use('*', async (c, next) => {
  const method = c.req.method;
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return next();
  const path = c.req.path;
  if (/^\/api\/projects\/[^/]+\/files\/?$/.test(path)) return bodyLimits.upload(c, next);
  if (path === '/api/payments/webhook' || path === '/api/emails/webhook') return bodyLimits.webhook(c, next);
  return bodyLimits.json(c, next);
});

// CORS (API only)
app.use(
  '/api/*',
  cors({
    origin: (origin, c) => (isCorsAllowedOrigin(origin, c.req.url) ? origin : null),
    allowMethods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowHeaders: ['Content-Type', 'Authorization'],
    credentials: true,
    maxAge: 86400,
  })
);

// Health check
app.get('/api/health', (c) =>
  c.json({ status: 'ok', timestamp: new Date().toISOString() })
);

// L'API n'a rien a faire dans un moteur de recherche
app.get('/robots.txt', (c) => c.text('User-agent: *\nDisallow: /\n'));

// API routes
app.route('/api/auth', authRoutes);
app.route('/api/admin', adminRoutes);
app.route('/api/projects', projectRoutes);
app.route('/api/track', trackingRoutes);
app.route('/api/consent', consentRoutes);
app.route('/api/support', supportRoutes);
app.route('/api/emails', emailRoutes);
app.route('/api/reviews', reviewRoutes);
app.route('/api/maintenance', maintenanceRoutes);
app.route('/api/payments', paymentRoutes);

// Dashboard — public routes (login/logout)
app.route('/dashboard', dashboardAuthRoutes);

// Dashboard — protected routes (session cookie required)
app.use('/dashboard', dashboardAuthMiddleware);
app.use('/dashboard/*', dashboardAuthMiddleware);
app.get('/dashboard/', (c) => c.redirect('/dashboard'));
app.route('/dashboard', overviewRoutes);
app.route('/dashboard', logsRoutes);
app.route('/dashboard', errorsRoutes);
app.route('/dashboard', usersRoutes);
app.route('/dashboard', projectsDashRoutes);
app.route('/dashboard', paymentsDashRoutes);
app.route('/dashboard', databaseRoutes);
app.route('/dashboard', docsRoutes);
app.route('/dashboard', configRoutes);
app.route('/dashboard', emailsDashRoutes);
app.route('/', consentDashRoutes);

// Codes d'erreur standard des HTTPException levees par Hono et ses middlewares
// (JSON malforme -> 400, corps trop gros -> 413...). Avant 2026-12, elles etaient
// toutes converties en 500 : un JSON invalide envoye a /login faisait une "erreur serveur".
const HTTP_ERROR_CODES: Record<number, string> = {
  400: 'BAD_REQUEST',
  401: 'UNAUTHORIZED',
  403: 'FORBIDDEN',
  404: 'NOT_FOUND',
  405: 'METHOD_NOT_ALLOWED',
  413: 'PAYLOAD_TOO_LARGE',
  415: 'UNSUPPORTED_MEDIA_TYPE',
  429: 'RATE_LIMITED',
};

// Global error handler
app.onError((err, c) => {
  if (err instanceof HTTPException && err.status < 500) {
    return c.json(
      {
        success: false,
        error: {
          code: HTTP_ERROR_CODES[err.status] ?? 'BAD_REQUEST',
          message: err.status === 400 ? 'Requête invalide (corps JSON malformé ?).' : err.message || 'Requête refusée.',
        },
      },
      err.status
    );
  }
  console.error(err);
  const isDev = new URL(c.req.url).hostname === 'localhost' || new URL(c.req.url).hostname === '127.0.0.1';
  return c.json(
    {
      success: false,
      error: {
        code: 'INTERNAL_ERROR',
        message: isDev ? String(err?.message ?? err) : 'Erreur interne du serveur.',
        ...(isDev && { stack: String(err?.stack ?? '') }),
      },
    },
    500
  );
});

// 404
app.notFound((c) =>
  c.json(
    {
      success: false,
      error: {
        code: 'NOT_FOUND',
        message: 'Route non trouvée.',
      },
    },
    404
  )
);

// Un SEUL cron horaire (wrangler.toml [triggers]) porte les deux taches planifiees :
// - chaque heure : veille de securite (alerte email si un seuil est depasse) ;
// - une fois par jour, a 03 h UTC : purge des journaux, jetons et comptes vides non confirmes.
// (Pas d'export : workerd traite chaque export nomme du module d'entree comme un handler.)
const RETENTION_HOUR_UTC = 3;

export default {
  fetch: app.fetch,
  async scheduled(controller: ScheduledController, env: Bindings, ctx: ExecutionContext) {
    const at = controller.scheduledTime || Date.now();
    ctx.waitUntil(runSecurityWatch(env, at));
    if (new Date(at).getUTCHours() === RETENTION_HOUR_UTC) {
      ctx.waitUntil(runRetention(env, at));
    }
  },
};
