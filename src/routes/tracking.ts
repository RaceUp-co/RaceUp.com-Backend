import { Hono } from 'hono';
import { zValidator } from '@hono/zod-validator';
import { validationHook } from '../validators/hook';
import type { AppType } from '../types';
import { pageViewSchema } from '../validators/admin';
import { recordPageView } from '../services/analytics';
import { rateLimit } from '../middleware/rate-limit';
import { background } from '../utils/background';

const tracking = new Hono<AppType>();

// Robots, scripts et navigateurs sans tete : leurs "visites" faussent l'audience et
// coutent une ecriture D1 chacune.
const BOT_USER_AGENT = /bot|crawl|spider|slurp|preview|headless|lighthouse|curl|wget|python|okhttp|go-http|java\/|axios|node-fetch|scrapy|httpclient/i;

// POST /pageview — Endpoint public (pas d'auth), limite par IP
tracking.post(
  '/pageview',
  rateLimit('API_RATE_LIMITER', 'pageview'),
  zValidator('json', pageViewSchema, validationHook),
  async (c) => {
    const { path, referrer } = c.req.valid('json');
    const userAgent = c.req.header('User-Agent')?.substring(0, 300) ?? null;
    const country = c.req.header('CF-IPCountry') ?? null;

    if (userAgent && !BOT_USER_AGENT.test(userAgent)) {
      // Ecriture apres la reponse : le suivi d'audience ne ralentit jamais la navigation
      background(
        c,
        recordPageView(c.env.DB, { path, referrer, user_agent: userAgent, country }).catch((err) =>
          console.error('pageview failed', err)
        )
      );
    }

    return c.json({ success: true }, 201);
  }
);

export default tracking;
