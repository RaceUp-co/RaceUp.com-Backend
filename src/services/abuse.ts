import type { Context } from 'hono';
import type { AppType, Bindings } from '../types';
import { logSecurityEvent } from './security';

// Protections anti-abus des endpoints publics (inscription, support, devis) : ces
// formulaires ne coutent rien a l'attaquant mais declenchent des ecritures D1 et des
// emails envoyes depuis race-up.net (reputation du domaine, quota Resend).

// ---------- Adresses jetables / reservees ----------

// Domaines reserves (RFC 2606) et messageries jetables les plus courantes. Une adresse
// jetable ne permet ni facturation, ni suivi de projet : aucun client reel n'en a besoin.
const BLOCKED_EMAIL_DOMAINS = new Set([
  'example.com', 'example.net', 'example.org',
  'mailinator.com', 'yopmail.com', 'yopmail.fr', 'yopmail.net', 'guerrillamail.com',
  'guerrillamail.net', 'guerrillamail.org', 'guerrillamail.info', 'sharklasers.com', 'grr.la',
  '10minutemail.com', '10minutemail.net', 'temp-mail.org', 'tempmail.com', 'tempmailo.com',
  'tempail.com', 'tempr.email', 'trashmail.com', 'trashmail.de', 'getnada.com', 'nada.email',
  'dispostable.com', 'maildrop.cc', 'mintemail.com', 'throwawaymail.com', 'fakeinbox.com',
  'mailnesia.com', 'mohmal.com', 'emailondeck.com', 'jetable.org', 'mail-temporaire.fr',
  'moakt.com', 'discard.email', 'mailcatch.com', 'inboxkitten.com', 'harakirimail.com',
  'mytemp.email', 'emailfake.com', 'tmpmail.org', 'tmpmail.net', '1secmail.com',
  '1secmail.org', '1secmail.net', 'spambox.us', 'mailpoof.com', 'byom.de',
]);

// TLD reserves (RFC 2606 / 6761) : jamais une vraie boite mail
const BLOCKED_TLDS = ['.test', '.example', '.invalid', '.localhost', '.local'];

export function isBlockedEmailDomain(email: string): boolean {
  const domain = email.split('@')[1]?.toLowerCase() ?? '';
  if (!domain) return true;
  if (BLOCKED_EMAIL_DOMAINS.has(domain)) return true;
  if (/(^|\.)example\.(com|net|org)$/.test(domain)) return true;
  return BLOCKED_TLDS.some((tld) => domain.endsWith(tld));
}

export function blockedEmailResponse(c: Context<AppType>) {
  return c.json(
    {
      success: false,
      error: {
        code: 'EMAIL_DOMAIN_NOT_ALLOWED',
        message: 'Utilisez une adresse email permanente (les adresses jetables ne sont pas acceptées).',
      },
    },
    400
  );
}

// ---------- Champ piege (honeypot) ----------

// Champ invisible pour un humain : rempli = robot qui complete tout le formulaire.
export function isHoneypotFilled(value: string | undefined): boolean {
  return typeof value === 'string' && value.trim().length > 0;
}

// ---------- Quotas en base ----------

// Evenements de securite d'un type donne depuis une IP sur une fenetre glissante.
export async function countSecurityEventsByIp(
  db: D1Database,
  eventType: string,
  ip: string,
  windowMs: number
): Promise<number> {
  if (!ip || ip === 'unknown') return 0;
  const row = await db
    .prepare('SELECT COUNT(*) AS n FROM security_events WHERE event_type = ? AND ip = ? AND created_at >= ?')
    .bind(eventType, ip, new Date(Date.now() - windowMs).toISOString())
    .first<{ n: number }>();
  return row?.n ?? 0;
}

// ---------- Cloudflare Turnstile ----------

type TurnstileMode = 'off' | 'monitor' | 'enforce';

function turnstileMode(env: Bindings): TurnstileMode {
  const mode = (env.TURNSTILE_MODE ?? 'off').toLowerCase();
  if (!env.TURNSTILE_SECRET_KEY) return 'off';
  return mode === 'enforce' || mode === 'monitor' ? mode : 'off';
}

interface SiteverifyResponse {
  success: boolean;
  'error-codes'?: string[];
  hostname?: string;
}

async function verifyTurnstileToken(env: Bindings, token: string, ip: string): Promise<SiteverifyResponse> {
  const form = new FormData();
  form.append('secret', env.TURNSTILE_SECRET_KEY ?? '');
  form.append('response', token);
  if (ip && ip !== 'unknown') form.append('remoteip', ip);
  try {
    const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      body: form,
    });
    if (!res.ok) return { success: false, 'error-codes': [`http-${res.status}`] };
    return (await res.json()) as SiteverifyResponse;
  } catch {
    return { success: false, 'error-codes': ['network-error'] };
  }
}

// Pannes cote Cloudflare ou configuration (secret) : ce n'est pas le visiteur qui echoue.
// On laisse passer plutot que de bloquer TOUTES les inscriptions (les autres protections
// restent actives : champ piege, quotas, domaines jetables) et on le signale dans les logs.
const TURNSTILE_INFRA_ERRORS = /^(network-error|http-5\d\d|internal-error|invalid-input-secret|missing-input-secret)$/;

/**
 * Verification anti-robot selon TURNSTILE_MODE :
 *  - off     : rien (pas de secret, ou widget absent cote front)
 *  - monitor : verifie le jeton s'il est fourni, journalise les echecs, ne bloque jamais
 *  - enforce : jeton obligatoire et valide, sinon 403 BOT_CHECK_FAILED
 * Chaque echec est journalise (security_events.bot_blocked, details "turnstile:<codes>") :
 * alimente la veille de securite et permet de juger le mode monitor avant enforce.
 * Retourne une Response a renvoyer telle quelle si la requete doit etre refusee.
 */
export async function checkHuman(
  c: Context<AppType>,
  token: string | undefined,
  ip: string,
  scope: string
): Promise<Response | null> {
  const mode = turnstileMode(c.env);
  if (mode === 'off') return null;

  if (!token) {
    await logSecurityEvent(c.env.DB, { event_type: 'bot_blocked', ip, details: `${scope} turnstile:missing-token (${mode})` });
    return mode === 'enforce' ? botCheckFailed(c) : null;
  }

  const result = await verifyTurnstileToken(c.env, token, ip);
  if (result.success) return null;

  const codes = result['error-codes'] ?? [];
  if (codes.some((code) => TURNSTILE_INFRA_ERRORS.test(code))) {
    console.error('Turnstile indisponible ou mal configure : requete acceptee', JSON.stringify(codes));
    return null;
  }

  await logSecurityEvent(c.env.DB, {
    event_type: 'bot_blocked',
    ip,
    details: `${scope} turnstile:${codes.join(',').slice(0, 120) || 'invalid'} (${mode})`,
  });
  return mode === 'enforce' ? botCheckFailed(c) : null;
}

function botCheckFailed(c: Context<AppType>) {
  return c.json(
    {
      success: false,
      error: {
        code: 'BOT_CHECK_FAILED',
        message: 'La vérification anti-robot a échoué. Rechargez la page et réessayez.',
      },
    },
    403
  );
}
