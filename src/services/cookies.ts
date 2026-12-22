/**
 * Service de gestion des cookies de session
 * Cookie essentiel pour la persistance de connexion (HttpOnly, Secure)
 */

import type { Context } from 'hono';
import { setCookie, deleteCookie, getCookie } from 'hono/cookie';

// Durée du cookie : 7 jours (même durée que le refresh token)
const SESSION_COOKIE_MAX_AGE = 60 * 60 * 24 * 7;

/**
 * Vérifie si l'environnement est en production
 */
function isProduction(env: { ENVIRONMENT?: string }, c?: Context): boolean {
  if (c) {
    const hostname = new URL(c.req.url).hostname;
    if (hostname === 'localhost' || hostname === '127.0.0.1') return false;
  }
  return env.ENVIRONMENT === 'production';
}

/**
 * Politique SameSite selon le domaine qui sert l'API :
 * - api.race-up.net : MEME SITE que race-up.net → Lax. Le cookie est premier-partie (Safari
 *   et Firefox l'acceptent) et un site tiers ne peut pas le faire envoyer dans une requete.
 * - *.workers.dev : site DIFFERENT de race-up.net → None, seule valeur que le navigateur
 *   envoie en cross-site (cookie tiers, bloque par Safari/Firefox : repli localStorage).
 * - local (http://localhost) : Lax.
 */
function sameSitePolicy(c: Context, prod: boolean): 'Lax' | 'None' {
  if (!prod) return 'Lax';
  return new URL(c.req.url).hostname.endsWith('.workers.dev') ? 'None' : 'Lax';
}

/**
 * Configure le cookie de session contenant le refresh token
 * - HttpOnly : non accessible via JavaScript (protection XSS)
 * - Secure en production, SameSite selon le domaine (cf. sameSitePolicy)
 * - TOUJOURS host-only (aucun attribut Domain) : seule l'API lit ce cookie. Un
 *   Domain=.race-up.net l'enverrait aussi au site et a tous les sous-domaines.
 */
export function setSessionCookie(
  c: Context,
  refreshToken: string,
  env: { ENVIRONMENT?: string }
): void {
  const prod = isProduction(env, c);

  setCookie(c, 'raceup_session', refreshToken, {
    httpOnly: true,
    secure: prod,
    sameSite: sameSitePolicy(c, prod),
    maxAge: SESSION_COOKIE_MAX_AGE,
    path: '/',
  });
}

/**
 * Récupère le refresh token depuis le cookie de session
 */
export function getSessionCookie(c: Context): string | undefined {
  return getCookie(c, 'raceup_session');
}

/**
 * Supprime le cookie de session (logout)
 */
export function clearSessionCookie(c: Context, env: { ENVIRONMENT?: string }): void {
  const prod = isProduction(env, c);
  deleteCookie(c, 'raceup_session', {
    path: '/',
    secure: prod,
    sameSite: sameSitePolicy(c, prod),
  });
}
