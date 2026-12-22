-- 012 : index des protections anti-abus et de la purge planifiee (audit securite 2026-12)
-- Idempotent (IF NOT EXISTS) : rejouable sans risque en local comme en production.

-- Plafond d'inscriptions par IP (event_type = 'register') : services/abuse.ts
CREATE INDEX IF NOT EXISTS idx_security_events_type_ip ON security_events(event_type, ip, created_at);

-- Quota de demandes par adresse sur le formulaire public : services/support.ts
CREATE INDEX IF NOT EXISTS idx_support_tickets_email ON support_tickets(email, created_at);

-- Coupe-circuits des emails declenches par des formulaires publics : services/notify.ts
CREATE INDEX IF NOT EXISTS idx_email_deliveries_template ON email_deliveries(template, created_at);

-- Purge quotidienne des refresh tokens expires : services/retention.ts
CREATE INDEX IF NOT EXISTS idx_refresh_tokens_expires ON refresh_tokens(expires_at);
