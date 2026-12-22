import { Hono } from 'hono';
import { zValidator } from '@hono/zod-validator';
import { validationHook } from '../validators/hook';
import type { AppType } from '../types';
import { createSupportTicketSchema } from '../validators/support';
import { createSupportTicket } from '../services/support';
import { rateLimit } from '../middleware/rate-limit';
import { notifySupportTicket } from '../services/notify';
import { background } from '../utils/background';
import { getClientIP } from '../utils/hash';
import { countRecentTicketsByEmail } from '../services/support';
import { logSecurityEvent } from '../services/security';
import { blockedEmailResponse, checkHuman, isBlockedEmailDomain, isHoneypotFilled } from '../services/abuse';

// Une meme adresse ne peut pas ouvrir plus de 3 demandes par 24 h : au-dela, c'est du
// harcelement (accuses de reception envoyes a un tiers) ou du spam commercial.
const MAX_TICKETS_PER_EMAIL_PER_DAY = 3;
const DAY_MS = 24 * 60 * 60 * 1000;
const SUCCESS_MESSAGE = 'Votre ticket a été créé avec succès. Nous reviendrons vers vous par email.';

const support = new Hono<AppType>();

// POST /api/support — Créer un ticket (public)
support.post('/', rateLimit('FORMS_RATE_LIMITER', 'support'), zValidator('json', createSupportTicketSchema, validationHook), async (c) => {
  const { email, name, category, message, metadata, website, turnstile_token } = c.req.valid('json');
  const ip = getClientIP(c.req.raw.headers);

  // Champ piege rempli = robot : faux succes (il ne doit pas apprendre a contourner),
  // rien n'est enregistre ni envoye.
  if (isHoneypotFilled(website)) {
    await logSecurityEvent(c.env.DB, { event_type: 'bot_blocked', ip, details: 'support honeypot' });
    return c.json({ success: true, data: { ticket_id: crypto.randomUUID(), message: SUCCESS_MESSAGE } }, 201);
  }

  const botCheck = await checkHuman(c, turnstile_token, ip, 'support');
  if (botCheck) return botCheck;

  if (isBlockedEmailDomain(email)) return blockedEmailResponse(c);

  if ((await countRecentTicketsByEmail(c.env.DB, email, DAY_MS)) >= MAX_TICKETS_PER_EMAIL_PER_DAY) {
    return c.json(
      {
        success: false,
        error: {
          code: 'TOO_MANY_REQUESTS',
          message:
            "Vous nous avez déjà écrit plusieurs fois aujourd'hui : nous vous répondons par email. Pour compléter votre demande, répondez à notre accusé de réception.",
        },
      },
      429
    );
  }

  const ticket = await createSupportTicket(
    c.env.DB,
    email,
    name,
    category,
    message,
    metadata
  );

  // Deux emails partent apres la reponse : l'accuse de reception au demandeur et
  // l'alerte complete vers la boite RaceUp (avec reply-to sur l'adresse du demandeur,
  // pour repondre sans copier-coller).
  background(
    c,
    notifySupportTicket(c.env, ticket).catch((err) => console.error('support emails failed', err))
  );

  return c.json(
    {
      success: true,
      data: {
        ticket_id: ticket.id,
        message: SUCCESS_MESSAGE,
      },
    },
    201
  );
});

export default support;
