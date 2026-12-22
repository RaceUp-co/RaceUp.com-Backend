// Origines du site officiel. Une seule liste pour le CORS et pour les URLs de retour Stripe.
// UNIQUEMENT des domaines detenus par RaceUp : le CORS est configure avec `credentials: true`,
// une origine tierce listee ici pourrait appeler l'API au nom d'un utilisateur connecte.
// (raceup.com n'appartient pas a RaceUp et aucun projet Pages n'existe : retires en 2026-12.)
const SITE_ORIGINS = [
  'https://race-up.net',
  'https://www.race-up.net',
];

const LOCALHOST_ORIGIN = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;

// localhost n'est accepte que si l'API tourne elle-meme en local (wrangler dev) : en
// production, une page servie sur la machine du visiteur ne doit pas parler a l'API.
function isLocalApi(requestUrl: string): boolean {
  try {
    const { hostname } = new URL(requestUrl);
    return hostname === 'localhost' || hostname === '127.0.0.1';
  } catch {
    return false;
  }
}

// CORS : origines officielles + localhost (dev local uniquement).
export function isCorsAllowedOrigin(origin: string | undefined, requestUrl: string): boolean {
  if (!origin) return false;
  if (SITE_ORIGINS.includes(origin)) return true;
  return LOCALHOST_ORIGIN.test(origin) && isLocalApi(requestUrl);
}

// URL de retour apres Stripe Checkout : on renvoie le client sur l'origine d'ou il vient,
// uniquement si elle est officielle (ou localhost en dev local). Sinon : SITE_URL.
export function resolveSiteOrigin(
  origin: string | undefined,
  fallback: string,
  requestUrl: string
): string {
  if (origin && isCorsAllowedOrigin(origin, requestUrl)) return origin;
  return fallback.replace(/\/+$/, '');
}
