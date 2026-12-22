import type { Context } from 'hono';
import type { AppType, Bindings } from '../types';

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

/**
 * Verification anti-robot selon TURNSTILE_MODE :
 *  - off     : rien (widget pas encore deploye cote front)
 *  - monitor : verifie le jeton s'il est fourni, journalise un echec, ne bloque jamais
 *  - enforce : jeton obligatoire et valide, sinon 403 BOT_CHECK_FAILED
 * Retourne une Response a renvoyer telle quelle si la requete doit etre refusee.
 */
export async function checkHuman(
  c: Context<AppType>,
  token: string | undefined,
  ip: string
): Promise<Response | null> {
  const mode = turnstileMode(c.env);
  if (mode === 'off') return null;

  if (!token) {
    if (mode === 'monitor') return null;
    return botCheckFailed(c);
  }

  const result = await verifyTurnstileToken(c.env, token, ip);
  if (result.success) return null;

  console.warn('Turnstile failed', JSON.stringify(result['error-codes'] ?? []));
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
