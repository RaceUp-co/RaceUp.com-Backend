# Architecture - RaceUp Backend API

## Vue d'ensemble

API REST pour le site race-up.net, deployee sur Cloudflare Workers avec Cloudflare D1 (base de donnees) et R2 (stockage fichiers).
URL de production : **https://api.race-up.net** (domaine personnalise du Worker, meme site que race-up.net ; l'ancienne URL `raceup-backend-api.jacqueslucas-m2101.workers.dev` reste active pendant la transition).

```
Client (race-up.net)
       |
       | HTTPS
       v
┌──────────────────────────┐
│   Cloudflare Workers     │
│                          │
│  ┌────────────────────┐  │
│  │   Hono Framework   │  │
│  │                    │  │
│  │  Security Headers  │  │
│  │  CORS ─► Routes    │  │
│  │          │         │  │
│  │     Middleware JWT  │  │
│  │          │         │  │
│  │     Services       │  │
│  │   (password,token, │  │
│  │    project,ticket, │  │
│  │    file,analytics, │  │
│  │    security)       │  │
│  └─────────┬──────────┘  │
│            │              │
│  ┌─────────▼──────────┐  │
│  │   Cloudflare D1    │  │
│  │   (SQLite)         │  │
│  └────────────────────┘  │
│            │              │
│  ┌─────────▼──────────┐  │
│  │   Cloudflare R2    │  │
│  │   (Object Storage) │  │
│  └────────────────────┘  │
└──────────────────────────┘
```

## Stack technique

| Composant | Technologie | Justification |
|-----------|-------------|---------------|
| Runtime | Cloudflare Workers (free tier) | Edge computing, 0ms cold start |
| Framework | Hono v4 | Ultra-leger (~14kB), natif Workers |
| BDD | Cloudflare D1 | SQLite manage, gratuit, co-localise |
| Stockage | Cloudflare R2 | S3-compatible, 0 frais d'egress |
| Hachage MDP | PBKDF2-SHA-256 (Web Crypto) | Natif, zero dependance externe |
| JWT | hono/jwt (HS256) | Inclus dans Hono |
| Validation | Zod + @hono/zod-validator | Typage automatique, messages clairs |
| Paiements | Stripe Checkout (SDK `stripe`, client fetch + SubtleCrypto) | Page de paiement hebergee (PCI), CB / Apple Pay / Google Pay, factures |

**Dependances runtime : 4** — `hono`, `zod`, `@hono/zod-validator`, `stripe`

## Structure des fichiers

```
src/
├── index.ts                 Point d'entree, security headers, CORS, limites de taille des corps, error handlers (HTTPException -> 4xx), montage routes, export { fetch, scheduled } (cron horaire : veille de securite + purge a 03 h UTC)
├── types.ts                 Types TS : Bindings, Variables, AppType, User, Project, Ticket, etc.
├── routes/
│   ├── auth.ts              Endpoints auth : register, login, refresh, logout, delete, me + security logging
│   ├── admin.ts             Endpoints admin : dashboard, users (CRUD+delete), projects (CRUD+patch) + support tickets + consents
│   ├── projects.ts          Endpoints projets : CRUD projets, tickets, fichiers (user auth)
│   ├── support.ts           Endpoints support tickets : creation publique
│   ├── consent.ts           Endpoints consent cookies (public) : POST /api/consent, status, policy, withdraw, my-consents
│   ├── payments.ts          Paiements Stripe : config, checkout (acompte), statut, commandes, echeances, webhook
│   ├── emails.ts            Webhook Resend : statuts de livraison (signature Svix verifiee en WebCrypto)
│   ├── reviews.ts           Avis clients : carrousel public, depot/edition/suppression par le client
│   └── tracking.ts          Endpoints tracking : page views (public)
├── emails/
│   ├── layout.ts            Gabarit HTML des emails (tableaux + styles inline) + helpers version texte
│   ├── auth.ts              Bienvenue, verification, mot de passe, alertes securite, inscription (interne)
│   ├── orders.ts            Recus, paiement en traitement, echec, remboursement, echeance (+ internes)
│   ├── support.ts           Accuse de reception, alerte interne (reply-to demandeur), cloture
│   └── projects.ts          Projet ouvert, livrable depose, reponse ticket, projet termine
├── data/
│   └── catalog.ts           Catalogue tarifaire du configurateur (SOURCE DE VERITE des prix) + priceConfiguration()
├── dashboard/
│   ├── styles.ts            CSS template string (dark theme monospace)
│   ├── session.ts           HMAC cookie sign/verify + auth middleware
│   ├── layout.tsx           Layout HTML (sidebar + main) + LoginLayout
│   ├── components/
│   │   ├── nav.tsx          Sidebar navigation (liens conditionnels par role)
│   │   ├── stat-card.tsx    Carte statistique (label, value, delta)
│   │   ├── table.tsx        DataTable generique + Pagination
│   │   ├── payments.tsx     OrdersTable, OrderStatusBadge, suggestNextMilestone (echeancier 40/40/20)
│   │   └── chart.tsx        BarChart SVG inline
│   └── routes/
│       ├── auth.tsx         Login/logout (GET/POST)
│       ├── overview.tsx     Overview: stats, charts, tables
│       ├── logs.tsx         Request logs: filtres, pagination
│       ├── errors.tsx       Erreurs: vue liste + groupee
│       ├── users.tsx        Users: list, detail, edit profil, role change, delete with confirmation
│       ├── projects.tsx     Projects: list (actifs+archives), detail (+ paiements + demande d'echeance), edit all fields, archive/restore
│       ├── payments.tsx     Paiements: stats d'encaissement, liste filtrable, demande/annulation d'echeance
│       ├── consent.tsx      Consentement: liste filtrable + KPIs, detail + historique, recherche, export CSV, withdraw admin
│       ├── emails.tsx       Emails: journal d'envoi + taux de livraison, filtres (statut, gabarit, destinataire)
│       ├── database.tsx     Schema MPD (SVG), tables explorer, SQL query (super_admin)
│       ├── docs.tsx         API docs + testeur fetch()
│       └── config.tsx       Placeholder
├── utils/
│   ├── hash.ts              hashIP (SHA-256 + CONSENT_SALT) pour pseudonymiser les IPs dans cookie_consents
│   ├── origins.ts           Origines du site : CORS + URL de retour Stripe (liste unique)
│   ├── money.ts             formatEuros / formatFileSize (partage paiements + emails, evite un import circulaire)
│   └── background.ts        background(c, task) : envoi apres la reponse HTTP (executionCtx.waitUntil)
├── middleware/
│   ├── auth.ts              Verification Bearer JWT, injection du payload dans le contexte
│   ├── admin.ts             Verification role admin/super_admin
│   ├── logger.ts            Request logging → D1 request_logs (fire-and-forget) — ignore OPTIONS/HEAD, GET publics frequents reussis, 404 de scanners echantillonnes a 10 %
│   └── rate-limit.ts        Limitation de debit par IP (bindings Workers Rate Limiting : AUTH, FORMS, API)
├── services/
│   ├── password.ts          hashPassword / verifyPassword (PBKDF2, comparaison timing-safe)
│   ├── token.ts             Generation JWT access + refresh token opaque + hash SHA-256
│   ├── user.ts              CRUD D1 : users + refresh_tokens
│   ├── project.ts           CRUD D1 : projects (create, get, rename, archive)
│   ├── ticket.ts            CRUD D1 : tickets + ticket_messages
│   ├── file.ts              CRUD D1 : project_files (metadata) + R2 storage helpers
│   ├── analytics.ts         Stats admin : inscriptions, pages vues, CA encaisse (orders)
│   ├── order.ts             CRUD D1 : orders (transitions de statut idempotentes, stats, vue publique)
│   ├── payment.ts           Orchestration Stripe Checkout : acompte, echeance, synchronisation, remboursement
│   ├── stripe.ts            Client Stripe Workers, verification webhook, client Stripe par user (stripe_customers)
│   ├── support.ts           CRUD D1 : support_tickets (public, sans FK users)
│   ├── security.ts          Security event logging → D1 security_events (fire-and-forget)
│   ├── abuse.ts             Anti-abus formulaires publics : domaines jetables, champ piege, quotas par IP, Cloudflare Turnstile (off/monitor/enforce, echecs journalises)
│   ├── retention.ts         Purge quotidienne (03 h UTC) des journaux, jetons expires et comptes vides jamais confirmes (30 j)
│   ├── security-watch.ts    Veille de securite horaire : seuils par heure → email d'alerte a RaceUp (1 toutes les 6 h max)
│   ├── oauth.ts             OAuth Google (tokeninfo : audience + email_verified) / Apple (JWKS RS256)
│   ├── cookies.ts           Gestion cookies refresh token
│   ├── consent.ts           Logique metier consent : create, get, history, withdraw, list, stats, exportCsv (async gen)
│   ├── email.ts             Envoi Resend (fetch, sans SDK) + journal email_deliveries + stats
│   ├── email-token.ts       Jetons email a usage unique (verification, reset, changement d'adresse)
│   ├── notify.ts            Orchestration des notifications : destinataire, langue, cle d'idempotence
│   └── review.ts            CRUD avis + moderation (visibilite) + vue publique
└── validators/
    ├── hook.ts              validationHook : format d'erreur standard pour TOUS les zValidator
    ├── auth.ts              Schemas Zod pour auth (champs bornes, email normalise, honeypot + jeton Turnstile)
    ├── admin.ts             Schemas Zod pour admin
    ├── support.ts           Schemas Zod pour support tickets
    ├── consent.ts           Schemas Zod pour consent (create, withdraw, list filters)
    └── payments.ts          Schemas Zod paiements (checkout, filtres)

scripts/
└── stripe-setup.mjs         Active Stripe en une commande : webhook + secrets wrangler (npm run stripe:setup)

db/
├── schema.sql               Tables: users, refresh_tokens, projects, page_views
└── migrations/
    ├── 002_tickets_files.sql    Tables: tickets, ticket_messages, project_files + colonnes projects
    ├── 002_request_logs.sql     Table: request_logs + index (dashboard monitoring)
    ├── 005-support-tickets.sql  Table: support_tickets + index (system ticketing public)
    ├── 006-security-events.sql  Table: security_events + index (audit logging)
    ├── 010-emails.sql           users.email_verified_at + tables email_tokens, email_deliveries
    ├── 011-reviews.sql          Table reviews (avis clients moderes)
    ├── 012-abuse-indexes.sql    Index anti-abus + purge (security_events type/ip, support email, email_deliveries template, refresh_tokens expiry)
    ├── 007-cookie-consents.sql  Table: cookie_consents + index (registre RGPD des consentements)
    ├── 008-maintenance.sql      Table: maintenance_state (mono-ligne)
    └── 009-orders.sql           Tables: orders (paiements Stripe) + stripe_customers
```

## Schema de base de donnees

```
┌─────────────────────────┐       ┌──────────────────────────────┐
│         users            │       │       refresh_tokens          │
├─────────────────────────┤       ├──────────────────────────────┤
│ id TEXT PK (UUID v4)     │◄──┐  │ id TEXT PK (UUID v4)          │
│ email TEXT UNIQUE         │   │  │ user_id TEXT FK ──────────────┘
│ password_hash TEXT        │   │  │ token_hash TEXT (SHA-256)     │
│ username TEXT UNIQUE      │   │  │ expires_at TEXT               │
│ first_name TEXT           │   │  │ created_at TEXT               │
│ last_name TEXT            │   │  └──────────────────────────────┘
│ birth_date TEXT           │   │
│ auth_provider TEXT        │   │
│ role TEXT                 │   │
│ email_verified_at TEXT    │   │   NULL = adresse non confirmee
│ created_at TEXT           │   │
│ updated_at TEXT           │   │
└─────────────────────────┘   │
          │                    │
          │                    │
┌─────────▼───────────────┐   │
│       projects           │   │
├─────────────────────────┤   │
│ id TEXT PK               │   │
│ user_id TEXT FK ─────────┘   │
│ name TEXT                 │      ┌──────────────────────────────┐
│ description TEXT          │      │       tickets                 │
│ status TEXT               │      ├──────────────────────────────┤
│ service_type TEXT         │◄──┐  │ id TEXT PK                    │
│ tier TEXT                 │   │  │ project_id TEXT FK ───────────┘
│ start_date TEXT           │   │  │ subject TEXT                  │
│ end_date TEXT             │   │  │ status TEXT (open/resolved)   │
│ progress INTEGER          │   │  │ created_by TEXT FK → users    │
│ last_update TEXT          │   │  │ created_at TEXT               │
│ deliverables_url TEXT     │   │  │ updated_at TEXT               │
│ is_archived INTEGER       │   │  └──────────┬───────────────────┘
│ created_by TEXT           │   │             │
│ created_at TEXT           │   │  ┌──────────▼───────────────────┐
│ updated_at TEXT           │   │  │    ticket_messages            │
└─────────────────────────┘   │  ├──────────────────────────────┤
                               │  │ id TEXT PK                    │
                               │  │ ticket_id TEXT FK → tickets   │
┌─────────────────────────┐   │  │ author_id TEXT FK → users     │
│     project_files        │   │  │ content TEXT                  │
├─────────────────────────┤   │  │ created_at TEXT               │
│ id TEXT PK               │   │  └──────────────────────────────┘
│ project_id TEXT FK ──────┘   │
│ uploaded_by TEXT FK → users  │
│ filename TEXT             │
│ original_filename TEXT    │
│ file_size INTEGER         │
│ mime_type TEXT             │
│ r2_key TEXT               │
│ created_at TEXT           │
└─────────────────────────┘

┌──────────────────────────────┐
│      security_events          │
├──────────────────────────────┤
│ id INTEGER PK AUTOINCREMENT   │
│ event_type TEXT                │
│ user_id TEXT                   │
│ target_user_id TEXT            │
│ ip TEXT                        │
│ details TEXT                   │
│ created_at TEXT                │
└──────────────────────────────┘
  IDX: created_at, event_type, user_id

┌──────────────────────────────┐
│      cookie_consents          │   Registre RGPD immuable
├──────────────────────────────┤
│ id TEXT PK (UUID v4)           │
│ consent_id TEXT                │   UUID stable stocke dans cookie raceup_consent
│ user_id TEXT FK→users NULL     │   null si anonyme
│ ip_hash TEXT                   │   SHA-256(ip + CONSENT_SALT)
│ user_agent TEXT                │
│ country TEXT                   │   CF-IPCountry
│ necessary INTEGER              │   toujours 1
│ functional INTEGER             │   0|1
│ analytics INTEGER              │   0|1
│ marketing INTEGER              │   0|1
│ policy_version TEXT            │   vX.Y.Z
│ consent_method TEXT            │   accept_all|reject_all|custom|banner_dismiss
│ source_url TEXT                │
│ created_at TEXT                │
│ expires_at TEXT                │   created_at + 13 mois
│ withdrawn_at TEXT              │   null tant que valide
│ withdrawn_reason TEXT          │   user_request|policy_change|expired
└──────────────────────────────┘
  IDX: consent_id, user_id, created_at, policy_version

Immutabilite : un changement = nouvelle ligne (meme consent_id). Retrait = UPDATE withdrawn_at, pas DELETE (preuve CNIL).

┌──────────────────────────────────┐
│            orders                 │   Un paiement Stripe (registre comptable)
├──────────────────────────────────┤
│ id TEXT PK (UUID v4)              │
│ user_id TEXT FK → users SET NULL  │   conserve si le compte est supprime
│ customer_email / customer_name    │   snapshot du client
│ project_id TEXT                   │   acompte : id RESERVE (projet cree au paiement)
│ kind TEXT                         │   deposit | milestone
│ service_type / config (JSON)      │   config = {"base","options"[]} (acompte)
│ description TEXT                  │   libelle (Stripe, facture, espace client)
│ amount_cents INTEGER              │   montant de CE paiement
│ project_total_cents INTEGER       │   prix total du projet
│ status TEXT                       │   awaiting_payment|pending|processing|paid|
│                                   │   failed|expired|refunded|canceled
│ stripe_session_id UNIQUE          │
│ stripe_payment_intent_id          │
│ receipt_url                       │   facture Stripe (hosted) ou recu
│ lang, terms_accepted_at           │   preuve d'acceptation des CGV
│ created_by (user|admin)           │
│ created_at, updated_at, paid_at,  │
│ refunded_at                       │
└──────────────────────────────────┘
  IDX: stripe_session_id (unique), (user_id, created_at), (status, created_at), project_id, payment_intent

stripe_customers (user_id FK → users CASCADE, livemode, customer_id UNIQUE, created_at)
  PK (user_id, livemode) — un client Stripe par utilisateur et par mode (test/live)

reviews (id PK, project_id FK → projects CASCADE, user_id FK → users CASCADE,
         author_company, author_role, rating (1-5), comment_fr, comment_en, link,
         is_visible, created_at, updated_at)
  UNIQUE (project_id, user_id) — un seul avis par client et par projet.
  is_visible = 0 par defaut : modere avant publication sur le site.
  IDX: (is_visible, created_at), user_id, project_id

email_tokens (id PK, user_id FK → users CASCADE, purpose, token_hash UNIQUE (SHA-256),
              new_email, expires_at, used_at, created_at)
  purpose : email_verification | password_reset | email_change
  Jeton a usage unique, jamais stocke en clair. `used_at` sert de verrou (double clic).
  IDX: (user_id, purpose, created_at), expires_at

email_deliveries (id PK, resend_id UNIQUE, template, recipient, user_id, subject,
                  status, error, created_at, updated_at)
  status : sent | delivered | delivery_delayed | bounced | complained | failed | skipped
  Journal d'envoi. PAS de FK sur user_id : le journal survit a la suppression du compte.
  Alimente par le webhook Resend. IDX: created_at, (recipient, created_at), (status, created_at)
```

## Endpoints API

### Auth (`/api/auth`)

| Methode | Route | Description | Auth |
|---------|-------|-------------|------|
| POST | /register | Inscription — anti-abus : champ piege `website`, Turnstile obligatoire en mode enforce (`turnstile_token`, sinon `403 BOT_CHECK_FAILED`), domaines jetables refuses (`400 EMAIL_DOMAIN_NOT_ALLOWED`), max 5 inscriptions / 24 h / IP (`429`) | Non |
| POST | /login | Connexion (+ security log) | Non |
| POST | /google | OAuth Google — jeton verifie via tokeninfo (audience = `GOOGLE_CLIENT_ID`, non expire, `email_verified`), refuse si `GOOGLE_CLIENT_ID` vide ; comptes staff refuses (`403 PASSWORD_LOGIN_REQUIRED`) | Non |
| POST | /apple | OAuth Apple (audience = `APPLE_CLIENT_ID`, refuse si vide ; email verifie ; staff refuse) | Non |
| POST | /refresh | Rafraichir tokens — rotation ATOMIQUE (`UPDATE ... RETURNING`, jeton consomme tolere 30 s pour les onglets simultanes), 120/min/IP | Non |
| POST | /refresh-session | Refresh via cookie HttpOnly (meme rotation atomique, format du jeton verifie) | Non |
| GET | /me | Profil utilisateur | Oui |
| PATCH | /me | Update profil | Oui |
| POST | /change-password | Changer mot de passe | Oui |
| POST | /change-email | Demande de changement d'email (mot de passe requis, lien de confirmation vers la nouvelle adresse) | Oui |
| POST | /change-email/confirm | Applique le changement via le jeton recu par email | Non |
| POST | /verify-email | Confirme l'adresse via le jeton recu par email | Non |
| POST | /verify-email/resend | Renvoie un lien de confirmation (max 3 / heure) | Oui |
| POST | /forgot-password | Demande un lien de reinitialisation (reponse toujours identique) | Non |
| POST | /reset-password | Applique le nouveau mot de passe via le jeton | Non |
| POST | /logout | Deconnexion | Oui |
| DELETE | /account | Supprimer compte (+ security log + email de confirmation) | Oui |

### Projets (`/api/projects`) — Auth requise

| Methode | Route | Description | Acces |
|---------|-------|-------------|-------|
| GET | / | Liste projets du user | Owner |
| POST | / | Creer un projet — **staff uniquement** (`403 PROJECT_CREATION_RESTRICTED` pour un client : un projet nait du paiement de l'acompte ou d'un devis) | Admin |
| GET | /:id | Detail projet | Owner ou Admin |
| PATCH | /:id | Renommer | Owner ou Admin |
| DELETE | /:id | Archiver (soft delete) | Owner ou Admin |

### Tickets (`/api/projects/:id/tickets`) — Auth requise

| Methode | Route | Description | Acces |
|---------|-------|-------------|-------|
| GET | / | Liste tickets du projet | Owner ou Admin |
| POST | / | Creer un ticket | Owner ou Admin |
| GET | /:ticketId | Detail + messages | Owner ou Admin |
| PATCH | /:ticketId | Changer statut | Owner ou Admin |
| POST | /:ticketId/messages | Ajouter un message | Owner ou Admin |

### Fichiers (`/api/projects/:id/files`) — Auth requise

| Methode | Route | Description | Acces |
|---------|-------|-------------|-------|
| GET | / | Liste fichiers du projet | Owner ou Admin |
| POST | / | Upload fichier (multipart) | Owner ou Admin |
| GET | /:fileId/download | Telecharger fichier (stream) | Owner ou Admin |
| DELETE | /:fileId | Supprimer fichier | Owner ou Admin |

**Limites upload (non-admin uniquement) :**
- Taille max par fichier : 25 Mo
- Espace projet total : 100 Mo
- Types autorises : PDF, PNG, JPG, WEBP, GIF, ZIP, RAR, 7Z, DOC(X), XLS(X), TXT, CSV

### Admin (`/api/admin`) — Auth + Admin requise

| Methode | Route | Description |
|---------|-------|-------------|
| GET | /dashboard/overview | Stats globales |
| GET | /dashboard/signups | Inscriptions par jour |
| GET | /dashboard/visits | Pages vues par jour |
| GET | /users?q=&page=1&limit=50 | Liste utilisateurs (pagination) |
| GET | /users/:id | Detail utilisateur + projets |
| PATCH | /users/:id/role | Changer role (super_admin only, + security log) |
| DELETE | /users/:id | Supprimer utilisateur (super_admin only, + security log) |
| GET | /projects?status=&page=1&limit=50&archived=0|1 | Tous les projets (pagination, filtres) |
| POST | /projects | Creer projet pour un user |
| PATCH | /projects/:id | Modifier un projet (tous les attributs) |
| GET | /purchases?status=&page=1&limit=50 | Paiements clients (acomptes + echeances), pagines ; sans filtre, masque les paniers abandonnes |

`/dashboard/overview` : `totalRevenue` = somme des paiements `paid` (euros), `pendingPurchases` = echeances a regler + paiements en traitement.

### Paiements (`/api/payments`)

| Methode | Route | Description | Auth |
|---------|-------|-------------|------|
| GET | /config | `{enabled, deposit_rate}` — le front adapte le configurateur (paiement ou devis) | Non |
| POST | /checkout | Acompte 40 % depuis le configurateur → `{url, order_id}` (Stripe Checkout) | JWT |
| GET | /checkout/:sessionId | Etat du paiement (page de confirmation), synchronise avec Stripe | JWT (proprietaire ou admin) |
| GET | /orders?project_id= | Paiements visibles de l'utilisateur courant | JWT |
| POST | /orders/:id/checkout | Regler une echeance → `{url}` | JWT (proprietaire) |
| POST | /webhook | Evenements Stripe (signature `stripe-signature` verifiee sur le corps brut) | Signature |

Voir la section **Paiements Stripe** ci-dessous (flux, statuts, securite).

### Support Tickets (`/api/support`) — Public

| Methode | Route | Description | Auth |
|---------|-------|-------------|------|
| POST | / | Creer un ticket support | Non |

**Anti-abus :** `FORMS_RATE_LIMITER` (5/min/IP) + champ piege `website` (faux succes, rien n'est stocke) + Turnstile (`turnstile_token`, `403 BOT_CHECK_FAILED` en mode enforce) + domaines jetables refuses + **3 demandes max / 24 h par adresse** (`429 TOO_MANY_REQUESTS`). L'accuse de reception ne reprend PLUS le message (sinon : relais de spam signe race-up.net) et il est plafonne (3 / 24 h par destinataire, 30 / h au total).

**Categories :** `account_issue`, `account_hacked`, `project_inaccessible`, `bug`, `billing`, `gdpr`, `question`, `other`, `quote_request` (demande de devis : page contact / configurateur)

**Priorite automatique :** `urgent` (account_hacked, gdpr, quote_request) | `normal` (account_issue, project_inaccessible, bug, billing) | `low` (question, other)

**Metadata `quote_request` :** `company`, `service`, `budget`, `configuration` (resume du configurateur)

### Admin support (`/api/admin/support-tickets`) — Auth + Admin requise

| Methode | Route | Description |
|---------|-------|-------------|
| GET | /support-tickets | Liste tickets avec filtres (status, category, priority, page, limit) |
| GET | /support-tickets/:id | Detail d'un ticket |
| PATCH | /support-tickets/:id | Fermer un ticket (`{ status: "closed" }`) |

### Consent (`/api/consent`) — Public

| Methode | Route | Description | Auth |
|---------|-------|-------------|------|
| POST | / | Enregistre un consentement (cree ligne dans `cookie_consents`, pose cookie) | Non |
| GET | /status?consent_id=xxx | Verifie validite d'un `consent_id` (expire ? retire ? obsolete ?) | Non |
| GET | /policy | Renvoie `POLICY_VERSION` courante et libelles des categories | Non |
| POST | /withdraw | Retire un consentement (UPDATE `withdrawn_at`) | Non |
| GET | /my-consents | Historique des consentements de l'utilisateur connecte | JWT |

### Admin Consent (`/api/admin/consents`) — Auth + Admin requise

| Methode | Route | Description |
|---------|-------|-------------|
| GET | / | Liste paginee avec filtres (status, category, date_from, date_to, q) |
| GET | /stats?days=30 | Stats agregees (opt-in rate, par categorie, par methode) |
| GET | /export?... | Export CSV streaming (ReadableStream, async generator) |
| GET | /:id | Detail d'un consentement + historique des versions (meme consent_id) |
| POST | /:id/withdraw | Retrait admin force (preuve CNIL) |

### Avis clients (`/api/reviews`)

| Methode | Route | Description | Auth |
|---------|-------|-------------|------|
| GET | /public | Avis moderes (carrousel du site, cache 5 min) | Non |
| GET | /my | Avis du client, y compris en attente de moderation | Oui |
| POST | / | Deposer un avis sur un projet termine dont on est proprietaire | Oui |
| PUT | /:id | Modifier son avis (repasse en moderation) | Oui |
| DELETE | /:id | Supprimer son avis | Oui |

### Admin avis (`/api/admin/reviews`)

| Methode | Route | Description |
|---------|-------|-------------|
| GET | / | Tous les avis, non moderes en premier |
| PATCH | /:id/visibility | Publier ou retirer un avis |
| DELETE | /:id | Supprimer un avis |

**Moderation** : `is_visible = 0` a la creation. Un avis finit sur la page d'accueil : personne
ne doit pouvoir y publier du texte sans relecture. Toute modification par le client remet
`is_visible = 0`, sinon il suffirait de faire approuver un texte anodin puis de le remplacer.
Un email de moderation part vers RaceUp a chaque nouvel avis.

**Garde-fous** : projet `completed` et appartenant au client (revalide serveur, le front ne
listant que les projets termines), un seul avis par couple (projet, client) via la contrainte
`UNIQUE`, lien externe restreint a `http(s)://` (pas de `javascript:`), commentaire borne a
1500 caracteres pour ne pas casser le carrousel.

### Emails (`/api/emails`)

| Methode | Route | Description | Auth |
|---------|-------|-------------|------|
| POST | /webhook | Statuts de livraison Resend (delivered, bounced, complained, delayed, failed) | Signature Svix |

### Tracking (`/api/track`) — Public

| Methode | Route | Description |
|---------|-------|-------------|
| POST | /pageview | Enregistrer page vue |

### Dashboard (`/dashboard`) — Cookie session HMAC, admin/super_admin

Interface d'administration server-rendered avec Hono JSX SSR, dans le meme Worker.

| Methode | Route | Description | Acces |
|---------|-------|-------------|-------|
| GET | /login | Page de connexion | Public |
| POST | /login | Authentification → cookie HMAC | Public |
| GET | /logout | Deconnexion | Public |
| GET | / | Overview: stats, graphiques, top endpoints | Admin |
| GET | /logs | Request logs avec filtres et pagination | Admin |
| GET | /errors | Erreurs: vue liste et groupee | Admin |
| GET | /users | Liste utilisateurs, recherche, filtre role | Admin |
| GET | /users/:id | Detail utilisateur + edition profil + projets + logs | Admin |
| POST | /users/:id/edit | Modifier profil utilisateur | Admin (super_admin pour admins) |
| POST | /users/:id/role | Changer role | Super Admin |
| GET | /users/:id/delete | Page de confirmation suppression | Super Admin |
| POST | /users/:id/delete | Supprimer utilisateur (hard delete + R2 cleanup) | Super Admin |
| GET | /projects | Liste projets actifs/archives, filtre status | Admin |
| GET | /projects/:id | Detail projet + edition tous attributs + tickets + fichiers | Admin |
| POST | /projects/:id/edit | Modifier projet (tous les champs) | Admin |
| POST | /projects/:id/archive | Archiver projet | Admin |
| POST | /projects/:id/restore | Restaurer projet archive | Admin |
| POST | /projects/:id/payments | Demander un paiement (echeance) au client | Admin |
| GET | /payments?status=&page= | Paiements : stats (CA, CA 30 j, a encaisser, rembourse) + liste filtrable | Admin |
| POST | /payments/:id/cancel | Annuler une echeance encore payable | Admin |
| GET | /consent | Liste paginee + KPIs + graphiques (serie temporelle, top pays, categories %) + repartitions (actifs/retires/expires) + filtres (status, method, policy, country, dates) | Admin |
| GET | /consent/search?consent_id=... | Recherche par consent_id (historique des versions) | Admin |
| GET | /consent/export?... | Export CSV streaming des consentements filtres | Admin |
| GET | /consent/export-json?... | Export JSON streaming (usage interne / audit RGPD) | Admin |
| GET | /consent/register | Registre RGPD presentable (synthese de conformite, prete pour controle CNIL) | Admin |
| GET | /consent/:id | Detail consentement + historique des versions | Admin |
| POST | /consent/:id/withdraw | Retrait admin force (preuve CNIL) | Admin |
| GET | /database?tab=schema | Schema MPD visuel (SVG interactif) | Super Admin |
| GET | /database?tab=tables | Tables explorer: structure, FK, index | Super Admin |
| GET | /database?tab=query | Interface requete SQL | Super Admin |
| POST | /database/query | Executer requete SQL | Super Admin |
| GET | /docs | Documentation API + testeur integre | Admin |
| GET | /config | Mode maintenance (formulaire) | Admin |

> `superAdminDashboardMiddleware` est monte explicitement sur `/database` et `/database/*` (et non `*`, qui
> s'appliquait a toutes les routes `/dashboard/*` enregistrees apres lui).

**Securite des tableaux** : `DataTable` echappe toute chaine (texte). Pour produire du HTML dans une cellule,
utiliser le gabarit `html` de `hono/html`, qui echappe chaque valeur interpolee
(ex. `html\`<a href="/dashboard/projects/${id}">${nom}</a>\``). Ne jamais construire du HTML par concatenation :
noms de projets, messages d'erreur journalises (`request_logs.error` contient les reponses d'erreur, donc
des donnees envoyees par n'importe quel visiteur) et `consent_id` sont controles par des tiers.
La page de login n'affiche que des messages issus de codes connus (`?error=invalid|missing|oauth|forbidden|rate_limited`).

**Authentification dashboard:**
- Cookie `dashboard_session` signe HMAC-SHA256 avec `JWT_SECRET`
- Payload: `{ userId, email, role, exp }` (base64url + signature)
- HttpOnly, Secure (production), SameSite=Strict, Path=/dashboard, 2h expiry
- Independant du systeme JWT de l'API

**Middleware chain:**
1. Security headers middleware (X-Content-Type-Options, X-Frame-Options, X-XSS-Protection, Referrer-Policy, Permissions-Policy)
2. `loggerMiddleware` (toutes les requetes → D1 `request_logs`, fire-and-forget)
3. `dashboardAuthMiddleware` (verifie le cookie, redirige vers /login si absent)
4. `superAdminDashboardMiddleware` (uniquement pour /database, bloque si non super_admin)

**Composants:**
- `Layout` / `LoginLayout` — HTML shell avec sidebar
- `Nav` — Navigation laterale, liens conditionnels par role
- `StatCard` — Carte statistique avec valeur + delta
- `DataTable` / `Pagination` — Tableau generique avec rendu custom
- `BarChart` — Graphique SVG inline responsive

**Table `request_logs`:**
```sql
request_logs (id AUTOINCREMENT, method, path, status_code, duration_ms,
              user_id?, ip?, country?, user_agent?, error?, created_at)
  IDX: created_at, path, status_code
```
Purge automatique des logs > 30 jours a chaque visite de l'overview.

**Table `security_events`:**
```sql
security_events (id AUTOINCREMENT, event_type, user_id?, target_user_id?,
                 ip?, details?, created_at)
  IDX: created_at, event_type, user_id
```
Event types: `login_failed`, `login_success`, `account_deleted`, `role_changed`, `password_changed`, `email_changed`, `admin_user_deleted`

## Mode maintenance

Permet de basculer le site public (`raceup.com`) en page d'indisponibilite depuis le dashboard,
tout en gardant l'acces aux comptes `admin` / `super_admin`.

**Table `maintenance_state`** (mono-ligne, `id = 1`) :
```sql
maintenance_state (id PK CHECK(id=1), is_enabled[0|1], starts_at?, ends_at?,
                   message?, updated_at?, updated_by?)
```
- `is_enabled` : interrupteur maitre.
- `starts_at` / `ends_at` : fenetre optionnelle (format `datetime-local`/ISO). Permet la
  programmation (debut futur) et l'auto-extinction (fin passee).
- **Etat effectif** (`isMaintenanceActive`) = `is_enabled=1` ET (pas de debut OU debut passe)
  ET (pas de fin OU fin pas encore atteinte).
- Service : `src/services/maintenance.ts` (`getMaintenanceState`, `isMaintenanceActive`,
  `buildMaintenanceStatus`, `setMaintenanceState`).

**Endpoint public** `GET /api/maintenance` → `{ success, data: { active, is_enabled, starts_at, ends_at, message } }`.
Toujours 200 ; le front fail-open (statut inactif) sur erreur reseau.

**Dashboard** `GET /dashboard/config` (formulaire) + `POST /dashboard/config/maintenance`
(interrupteur, dates debut/fin, message, validation `fin > debut`). Protege par
`dashboardAuthMiddleware` (admin/super_admin).

**Cote front** : `MaintenanceGate` (client) monte dans `[lang]/layout.tsx` interroge l'endpoint,
laisse passer les admins (via `refreshTokens()`) et les routes `login`/`register`, sinon affiche
l'ecran d'indisponibilite. Si `ends_at` est defini, l'ecran indique la date de retour ; sinon
« duree indeterminee ».

## Paiements Stripe

Le site vend ses prestations via un **configurateur** (page de chaque service) : un type de projet
(`base`) + des modules (`options`) donnent un **prix ferme** ; le client reserve en payant un
**acompte de 40 %** (CGV art. 4). Le solde (40 % beta, 20 % mise en ligne) est demande par un admin
sous forme d'**echeances** que le client regle depuis son espace projet.

**Catalogue** : `src/data/catalog.ts` est la SOURCE DE VERITE des prix. Le serveur recalcule toujours le
total ; le `expected_total` envoye par le front sert uniquement a refuser un ecart d'affichage
(`409 PRICE_MISMATCH`) plutot que de facturer un autre montant. Le front a un miroir d'affichage
(`RaceUp.com/src/data/pricing-catalog.ts`) : memes ids, memes prix — toute modification se fait des deux cotes.

**Flux acompte** (`POST /api/payments/checkout`) :
1. Validation Zod (`accept_terms: true` obligatoire → `terms_accepted_at`), calcul du prix, controle d'ecart.
2. Reutilisation d'une session encore ouverte (meme user, meme config, < 30 min) : double clic / second onglet.
3. Client Stripe unique par user et par mode (`stripe_customers`), commande `pending` avec `project_id` **reserve**.
4. Session Checkout : adresse de facturation + n° TVA (B2B), facture Stripe (`STRIPE_INVOICE_CREATION`,
   pied « TVA non applicable, art. 293 B du CGI » + SIRET), retour `/{lang}/paiement/confirmation/?session_id=`,
   annulation → retour au configurateur avec la meme configuration (`?base=&options=&canceled=1`).
5. Echec Stripe → la commande orpheline est supprimee (`502 PAYMENT_PROVIDER_ERROR`).

**Confirmation (idempotente)** : `syncCheckoutSession()` est appelee par le webhook ET par
`GET /checkout/:sessionId`. `fulfillOrder()` execute un **batch D1** : `UPDATE orders → paid` conditionnel +
`INSERT OR IGNORE INTO projects` avec l'id reserve → le projet n'est jamais cree deux fois, quel que soit
l'ordre d'arrivee (webhook / page de confirmation / rejeu Stripe).

**Statuts** :

| Statut | Signification |
|--------|---------------|
| `awaiting_payment` | Echeance demandee par un admin (payable) |
| `pending` | Session Checkout ouverte (echeance : reste payable, une nouvelle session expire l'ancienne) |
| `processing` | Paiement differe (SEPA...) en cours de confirmation |
| `paid` | Paye (acompte : projet cree) |
| `failed` | Paiement differe refuse (une echeance redevient `awaiting_payment`) |
| `expired` | Session d'acompte expiree (une echeance redevient `awaiting_payment`) |
| `refunded` | Remboursement integral constate (`charge.refunded`) |
| `canceled` | Echeance annulee par un admin |

**Webhook** (`POST /api/payments/webhook`) : `checkout.session.completed`, `checkout.session.async_payment_succeeded`,
`checkout.session.async_payment_failed`, `checkout.session.expired`, `charge.refunded`. Signature verifiee via
`constructEventAsync` + SubtleCrypto (corps brut). Une exception renvoie 500 → Stripe re-tente.
L'expiration n'est appliquee que si la session expiree est la session COURANTE de la commande.

**Securite** : prix recalcule serveur, controle de propriete sur chaque commande, webhook signe, URL de retour
limitee aux origines officielles (`utils/origins.ts`, pas de `*.pages.dev`), aucun secret journalise.
Les paiements survivent a la suppression d'un compte (`user_id → NULL`, email/nom conserves) : piece comptable.

**Activation** : sans `STRIPE_SECRET_KEY` + `STRIPE_WEBHOOK_SECRET`, `GET /config` renvoie `enabled: false`,
les routes de paiement repondent `503 PAYMENTS_UNAVAILABLE` et le configurateur bascule sur la demande de devis.
`npm run stripe:setup` cree le webhook Stripe et pose les deux secrets (saisie masquee, rien sur disque).

## Emails transactionnels (Resend)

Tous les emails du site partent de **Resend**, via son API REST appelee en `fetch` natif
(`services/email.ts`) : pas de SDK, donc aucun poids supplementaire dans le bundle Worker.

### Deux regles structurantes

1. **Un email ne fait jamais echouer une action metier.** Un paiement encaisse reste encaisse
   meme si Resend est en panne. Toutes les erreurs sont capturees et journalisees, jamais
   propagees. Les envois partent apres la reponse HTTP (`utils/background.ts` →
   `executionCtx.waitUntil`) : le client n'attend pas Resend.
2. **Sans `RESEND_API_KEY`, tout est desactive proprement.** Les envois sont consignes au statut
   `skipped` dans `email_deliveries` : l'API fonctionne en local et en test sans secret, et le
   journal montre quels emails auraient du partir.

### Domaine d'envoi

L'expedition exige un domaine **verifie** dans Resend. Il est impossible d'envoyer depuis une
adresse `@gmail.com` : Google n'autorise pas la publication d'enregistrements DKIM/SPF sur son
domaine. Le domaine utilise est donc `race-up.net` (DNS gere sur Cloudflare) :

| Type | Nom | Valeur | Role |
|------|-----|--------|------|
| TXT | `resend._domainkey` | `p=MIGfMA0GCS…` | DKIM (signature) |
| MX | `send` | `feedback-smtp.eu-west-1.amazonses.com` (prio 10) | retours / bounces |
| TXT | `send` | `v=spf1 include:amazonses.com ~all` | SPF |
| CNAME | `rsend` | `send.forge.rmta.net` | Return-Path |
| MX | `@` | `receive-euw1.forge.rmta.net` (prio 10) | reception (inbox `support@race-up.net`) |
| TXT | `_dmarc` | `v=DMARC1; p=none;` | DMARC (surveillance) |

Region Resend : `eu-west-1`. Adresses : expedition `no-reply@race-up.net`, reponses
`support@race-up.net` (inbox Resend), notifications internes vers `raceup.co@gmail.com`.

### Architecture

```
routes/*            declenchent les notifications (jamais sendEmail directement)
  └── services/notify.ts     orchestration : destinataire, langue, idempotence
        ├── emails/auth.ts       bienvenue, verification, mot de passe, securite
        ├── emails/orders.ts     recus, echecs, remboursements, echeances (+ interne)
        ├── emails/support.ts    accuse de reception, alerte interne, cloture
        ├── emails/projects.ts   projet ouvert, livrable, tickets, projet termine
        ├── emails/layout.ts     gabarit HTML (tableaux + styles inline) + version texte
        └── services/email.ts    appel Resend + journal email_deliveries
```

Chaque email a une **version texte** en plus du HTML : un email sans partie texte est penalise
par les filtres anti-spam et illisible sur certains clients. Toutes les donnees tierces (nom du
client, libelle de projet, message de ticket) passent par `esc()` : pas d'injection HTML.

### Catalogue des emails

| Gabarit | Destinataire | Declencheur |
|---------|--------------|-------------|
| `welcome_verify` | client | `POST /api/auth/register` |
| `email_verification` | client | `POST /api/auth/verify-email/resend` |
| `password_reset` | client | `POST /api/auth/forgot-password` |
| `password_changed` | client | reset ou changement depuis l'espace client |
| `email_change_confirm` | nouvelle adresse | `POST /api/auth/change-email` |
| `email_changed` | **ancienne** adresse | changement confirme (alerte securite) |
| `account_deleted` | client | `DELETE /api/auth/account` |
| `login_locked` | client | verrou anti brute-force (10 echecs / 15 min) |
| `order_paid` | client | paiement confirme (acompte ou echeance) |
| `order_processing` | client | paiement differe en attente (SEPA) |
| `order_failed` | client | paiement refuse |
| `order_refunded` | client | remboursement integral |
| `milestone_requested` | client | echeance demandee depuis le dashboard |
| `support_received` | demandeur | `POST /api/support` |
| `support_closed` | demandeur | cloture d'un ticket support |
| `project_created` | client | projet cree par un admin |
| `project_file_added` | client | fichier deposé par RaceUp (livrable) |
| `project_completed` | client | projet passe a « termine » |
| `project_ticket_reply` | client | reponse de RaceUp sur un ticket projet |
| `admin_new_user` | RaceUp | nouvelle inscription |
| `admin_order_paid` | RaceUp | **commande encaissee** (toutes les infos + liens Stripe) |
| `admin_order_failed` | RaceUp | paiement refuse |
| `admin_order_refunded` | RaceUp | remboursement |
| `admin_support_received` | RaceUp | nouvelle demande (reply-to = demandeur) |
| `admin_project_ticket` | RaceUp | ticket ou message d'un client |

Les notifications internes portent un **`reply_to` sur l'adresse du client** : repondre a
l'alerte ecrit directement au client, sans copier-coller.

### Idempotence

Les emails lies a un paiement sont conditionnes a la **reussite de la transition en base**
(`changes > 0`), et portent une cle d'idempotence Resend (`order_paid:<id>`…). C'est
indispensable : le webhook Stripe et la page de confirmation synchronisent la meme commande en
parallele, et Stripe rejoue ses evenements jusqu'a 3 jours. Sans ces deux garde-fous, le client
recevrait plusieurs fois le meme recu.

### Verification d'adresse

Non bloquante par choix : le compte fonctionne sans confirmation, un bandeau invite a la faire.
Elle est **exigee uniquement pour payer** (`403 EMAIL_NOT_VERIFIED` sur les deux routes de
checkout) — on ne facture jamais une adresse injoignable, puisque la facture y est envoyee.

Les comptes crees avant la migration 010 ont ete consideres verifies : ils existaient deja,
certains avaient deja paye, et leur bloquer le paiement du jour au lendemain aurait ete absurde.
Les comptes OAuth (Google, Apple) sont verifies a la creation : le fournisseur a deja valide
l'adresse.

### Jetons email (`email_tokens`)

Memes garanties que les refresh tokens : valeur opaque de 32 octets, seul le **hache SHA-256**
est stocke, usage unique, duree de vie courte. Creer un jeton invalide les precedents du meme
usage. L'`UPDATE` conditionnel sur `used_at` sert de verrou : deux clics simultanes sur le meme
lien ne peuvent pas reussir tous les deux.

| Usage | Duree | Remarque |
|-------|-------|----------|
| `email_verification` | 48 h | large : le client peut confirmer le lendemain |
| `password_reset` | 1 h | court : c'est une prise de controle de compte |
| `email_change` | 24 h | `new_email` appliquee seulement a la confirmation |

Garde-fou par compte en plus du rate limit par IP : 3 jetons par heure et par usage.

### Anti-enumeration

`POST /forgot-password` renvoie **toujours** la meme reponse 200, que le compte existe ou non.
Sinon l'endpoint devient un oracle permettant de savoir qui est client. Le renvoi de lien de
verification est protege par JWT pour la meme raison.

### Journal de livraison (`email_deliveries`)

Chaque envoi est consigne (gabarit, destinataire, objet, statut). Le webhook Resend
`POST /api/emails/webhook` met ensuite a jour le statut reel : `delivered`, `bounced`,
`complained`, `delivery_delayed`, `failed`. Un rebond signifie que l'adresse du client est
injoignable — donc que sa facture n'est jamais arrivee. Visible dans `/dashboard/emails`.

Le webhook est signe au format **Svix** (HMAC-SHA256 de `<id>.<timestamp>.<corps brut>`),
verifie a la main en WebCrypto (le SDK Svix n'est pas compatible Workers), avec tolerance de
5 minutes contre les rejeux et comparaison a temps constant.

### Relecture visuelle des gabarits

`npm run emails:preview -- adresse@exemple.fr` envoie un apercu de CHAQUE gabarit a l'adresse
donnee. Le script (`scripts/preview-emails.ts`) importe les gabarits reels depuis `src/emails/` :
ce sont exactement ceux que recoivent les clients, pas des copies — si un gabarit change, l'apercu
change avec lui. Donnees fictives, objets prefixes `[APERCU nn]` pour qu'aucun apercu ne puisse
etre pris pour un vrai email transactionnel. Un exemplaire est envoye en anglais pour verifier la
version bilingue.

### Inbox Resend

`support@race-up.net` est une **inbox Resend** : les reponses des clients y arrivent en fils de
discussion, consultables via l'API Resend. Le MX racine de `race-up.net` pointe vers Resend.

## Flux d'authentification

### Tokens

| Token | Type | Duree | Stockage client | Contenu |
|-------|------|-------|-----------------|---------|
| Access | JWT HS256 | 15 min | Memoire JS | `{ sub, email, username, iat, exp }` |
| Refresh | Opaque (64 bytes hex) | 7 jours | localStorage | Aucun (chaine aleatoire) |

Le refresh token est stocke **hashe en SHA-256** dans D1 — jamais en clair.

Il est aussi pose dans le cookie `raceup_session` (HttpOnly, **host-only** : jamais d'attribut `Domain`, donc jamais envoye aux autres sous-domaines de race-up.net). En production il est `Secure` et :
- `SameSite=Lax` sur `api.race-up.net` : meme site que `race-up.net`, le cookie est premier-partie, accepte par Safari et Firefox (restauration de session via `/api/auth/refresh-session`) ;
- `SameSite=None` sur l'ancienne URL `workers.dev` : cookie tiers, souvent bloque, le front se rabat alors sur le refresh token du localStorage.

### Controle d'acces projets

Les endpoints `/api/projects` utilisent un helper `assertProjectAccess` qui verifie :
1. Le projet existe et n'est pas archive
2. L'utilisateur est soit le proprietaire (`user_id`), soit admin/super_admin

Cela permet aux admins de consulter et gerer tous les projets depuis le dashboard.

## Mesures de securite

| Mesure | Implementation |
|--------|---------------|
| Security Headers | X-Content-Type-Options: nosniff, X-Frame-Options: DENY, X-XSS-Protection: 0 (filtre obsolete), Referrer-Policy, Permissions-Policy, X-Robots-Tag: noindex (+ `/robots.txt` Disallow) |
| Hachage MDP | PBKDF2-SHA-256, 50K iterations, salt 16 bytes |
| Timing-safe | Comparaison XOR bit-a-bit (anti timing attack) |
| Anti-enumeration | Message identique pour email/MDP incorrect |
| Refresh rotation | Chaque usage invalide l'ancien token — **atomique** (`UPDATE ... RETURNING user_id`) avec une tolerance de 30 s (`REFRESH_REUSE_GRACE_MS`, pratique Okta/Auth0) : deux onglets qui restaurent la session au meme instant ne se deconnectent pas l'un l'autre ; passe ce delai, tout rejeu est refuse |
| Tokens hashes | Refresh tokens stockes en SHA-256, pas en clair |
| SQL injection | Requetes parametrees exclusivement (`prepare().bind()`) |
| Validation | Toutes les entrees validees par Zod 4 avant traitement, tous les champs texte bornes ; erreurs au format standard via `validators/hook.ts` (jamais l'objet ZodError brut) |
| Taille des corps | `hono/body-limit` (index.ts) : 100 Ko JSON/formulaires, 1 Mo webhooks, 100 Mo uploads (25 Mo pour un client, refuse sur Content-Length AVANT lecture) → `413 PAYLOAD_TOO_LARGE` |
| Erreurs HTTP | `onError` renvoie le statut des `HTTPException` (JSON malforme → `400 BAD_REQUEST`, et non 500) |
| OAuth Google | Audience verifiee (tokeninfo `aud`/`azp` = `GOOGLE_CLIENT_ID`) + `email_verified` + expiration : empeche la connexion avec un jeton emis pour une AUTRE application (prise de controle de compte) |
| Rattachement OAuth | Compte email/mot de passe jamais confirme + connexion Google/Apple de la meme adresse → mot de passe invalide et sessions revoquees avant rattachement (anti pre-detournement). Comptes staff : OAuth refuse |
| Inscription | Domaines jetables/reserves refuses, champ piege, 5 inscriptions / 24 h / IP (`security_events.register`), Turnstile en mode enforce |
| Projets | Creation reservee au staff ; un client obtient un projet en payant l'acompte (fulfillOrder) ou via devis |
| Paiements | Max 5 acomptes en attente / 24 h / client (`429 TOO_MANY_PENDING_ORDERS`), sessions Checkout expirees apres 1 h, statut de session limite a 120/min/IP |
| Emails | Prenoms filtres dans les formules d'appel (`safeGreetingName`), coupe-circuits horaires sur les notifications internes et accuses de reception (`countRecentDeliveries`) |
| Dashboard | Cookie signe avec une cle DERIVEE de JWT_SECRET (separation des usages), role relu en base a chaque requete (un admin retrograde perd l'acces immediatement) |
| Retention | Purge quotidienne a 03 h UTC (`services/retention.ts`) : request_logs 90 j, security_events 1 an, page_views 13 mois, email_deliveries 1 an, refresh/email tokens expires, comptes vides non confirmes 30 j. Jamais purges : orders, cookie_consents, projets, comptes actifs |
| Turnstile | Mode `enforce` : jeton obligatoire sur l'inscription, le support et la demande de devis (widget « managed » race-up.net, invisible pour la plupart des visiteurs). Chaque echec est journalise (`security_events.bot_blocked`, details `<scope> turnstile:<codes> (<mode>)`). Panne de Cloudflare (`network-error`, `http-5xx`, `internal-error`) ou secret absent/invalide : requete ACCEPTEE et `console.error` (les autres protections restent actives) plutot que de bloquer tous les visiteurs |
| Comptes non confirmes | Compte email jamais confirme en 30 j ET vide (aucun projet, paiement, avis, ticket, message, fichier, ni session encore valide) : supprime par la purge quotidienne (RGPD : minimisation). Jamais concernes : le staff, les comptes Google/Apple |
| Veille de securite | Cron horaire (`services/security-watch.ts`) : email d'alerte si un seuil est atteint sur l'heure ecoulee (voir ci-dessous) |
| CORS | Origines detenues par RaceUp uniquement : `https://race-up.net`, `https://www.race-up.net` ; `http://localhost[:port]` accepte SEULEMENT si l'API tourne elle-meme en local. (`raceup.com` — domaine tiers — et `*.raceup-com.pages.dev` — projet inexistant, donc reservable par n'importe qui — retires en 2026-12 : le CORS est en `credentials: true`) — `utils/origins.ts` |
| Rate limiting | Workers Rate Limiting par IP (`middleware/rate-limit.ts`) : `AUTH_RATE_LIMITER` 10/min (register, login, OAuth, suppression de compte, login dashboard, paiements), `FORMS_RATE_LIMITER` 5/min (support / devis, tickets et messages de projet), `API_RATE_LIMITER` 120/min (refresh, pages vues, consentement, statut de paiement, uploads) → `429 RATE_LIMITED` |
| XSS dashboard | Cellules echappees par defaut, HTML uniquement via `html\`\`` (auto-echappement) |
| Verrou de connexion | 10 echecs par EMAIL sur 15 min → `429` (API + dashboard, compteur partage via `security_events`, quelle que soit l'IP ; emails inexistants comptes de la meme facon = pas d'enumeration). Le limiteur par IP de Cloudflare est approximatif sur les rafales courtes, ce verrou est deterministe |
| Upload validation | MIME type + taille verifie cote serveur (non-admin) ; extension de la cle R2 assainie (`[a-z0-9]{1,10}`), nom d'origine borne (200) ; fichiers R2 supprimes a la suppression du compte (y compris par l'utilisateur lui-meme) |
| IDs | UUID v4 non predictibles (`crypto.randomUUID()`) |
| Security audit | Logging des login, suppressions, changements de role dans `security_events` |

### Veille de securite (alertes)

Chaque heure (cron `17 * * * *`), `services/security-watch.ts` compte l'heure ecoulee et envoie un email a `EMAIL_ADMIN` si un indicateur atteint son seuil. Les protections restent automatiques : l'alerte sert a reagir vite (bloquer une IP dans le WAF Cloudflare, verifier une panne).

| Indicateur | Source | Seuil / heure |
|---|---|---|
| Echecs de connexion | `security_events.login_failed` | 30 |
| Robots bloques (champ piege, Turnstile) | `security_events.bot_blocked` | 20 |
| Inscriptions | `security_events.register` | 15 |
| Erreurs serveur | `request_logs` 5xx | 10 |
| Requetes limitees | `request_logs` 429 | 100 |
| Acces refuses | `request_logs` 401/403 | 300 |

Seuils tres au-dessus du trafic mesure en production (dec. 2026, 60 jours : 3 echecs de connexion/h au pire, 2 erreurs 5xx/h, 44 refus 401/403/h ; les 404 des scanners, jusqu'a 760/h, ne declenchent rien). L'email (gabarit `admin_security_alert`, FR) liste tous les indicateurs et les 5 IP les plus actives parmi les refus. **Une alerte toutes les 6 h au plus** (comptee dans `email_deliveries`) : une attaque qui dure n'inonde pas la boite. Une veille en echec ne fait jamais echouer la purge.

## Format de reponse standardise

**Succes :**
```json
{
  "success": true,
  "data": { ... }
}
```

**Erreur :**
```json
{
  "success": false,
  "error": {
    "code": "ERROR_CODE",
    "message": "Description lisible."
  }
}
```

## Bindings Cloudflare

| Binding | Type | Usage |
|---------|------|-------|
| DB | D1 Database | Base de donnees principale |
| R2 | R2 Bucket | Stockage fichiers projets |
| JWT_SECRET | Secret | Cle de signature JWT |
| CONSENT_SALT | Secret | Sel pour hash SHA-256 des IPs dans `cookie_consents` (min 32 chars aleatoires) |
| POLICY_VERSION | Env var | Version courante de la politique cookies (ex: `v1.0.0`). Synchronisee avec `NEXT_PUBLIC_POLICY_VERSION` cote frontend |
| STRIPE_SECRET_KEY | Secret (optionnel) | Cle Stripe (sk_/rk_, live ou test). Absente → paiement en ligne desactive |
| STRIPE_WEBHOOK_SECRET | Secret (optionnel) | Secret de signature du webhook (whsec_...) |
| SITE_URL | Env var | URL publique du site (`https://race-up.net`), retour Stripe par defaut |
| STRIPE_INVOICE_CREATION | Env var | `"true"` : facture Stripe generee pour chaque paiement |
| RESEND_API_KEY | Secret (optionnel) | Cle Resend (`re_...`), portee a l'envoi sur race-up.net. Absente → emails desactives proprement |
| RESEND_WEBHOOK_SECRET | Secret (optionnel) | Secret de signature Svix du webhook Resend (`whsec_...`) |
| EMAIL_FROM | Env var | Adresse d'expedition (`no-reply@race-up.net`) |
| EMAIL_FROM_NAME | Env var | Nom affiche (`RaceUp`) |
| EMAIL_REPLY_TO | Env var | Adresse de reponse proposee au client (`support@race-up.net`) |
| EMAIL_ADMIN | Env var | Destinataire des notifications internes (`raceup.co@gmail.com`) |
| DASHBOARD_URL | Env var | Base des liens vers le dashboard dans les emails internes |
| AUTH_RATE_LIMITER | Rate limit | 10 requetes / 60 s par IP et par endpoint sensible |
| FORMS_RATE_LIMITER | Rate limit | 5 requetes / 60 s par IP (formulaires publics, tickets de projet) |
| API_RATE_LIMITER | Rate limit | 120 requetes / 60 s par IP (endpoints publics a fort volume) |
| GOOGLE_CLIENT_ID | Env var | Client OAuth Google (public, = `NEXT_PUBLIC_GOOGLE_CLIENT_ID` du front). Vide → connexion Google refusee |
| APPLE_CLIENT_ID | Env var | Service ID Apple. Vide → connexion Apple refusee |
| TURNSTILE_SECRET_KEY | Secret (optionnel) | Secret du widget Cloudflare Turnstile « race-up.net » (absent → verification desactivee) |
| TURNSTILE_MODE | Env var | `enforce` / `monitor` / `off` — verification anti-robot de l'inscription, du support et de la demande de devis |
| Cron `17 * * * *` | Trigger | Handler `scheduled` de `index.ts` : veille de securite chaque heure, purge (`services/retention.ts`) a 03 h UTC. ⚠️ `index.ts` n'exporte QUE le handler par defaut (workerd refuse tout autre export nomme) |
| routes | Domaine | `api.race-up.net` en custom domain (DNS + certificat crees par `wrangler deploy`) |
| workers_dev | URL | `true` : l'ancienne URL workers.dev reste active (anciens onglets, webhooks Stripe test / Resend). A passer a `false` apres bascule des webhooks |
| [dev] | Local | `host = "localhost:8787"`, `upstream_protocol = "http"` : sans cela `wrangler dev` reecrit l'URL des requetes vers api.race-up.net (CORS localhost refuse, testeur de la doc vers la prod) |

## Tests et integration continue

`npm test` (`scripts/test-api.mjs`) lance une suite de bout en bout, sans compte Cloudflare :

1. base D1 locale **vierge et isolee** dans `.wrangler/test-state` (schema + toutes les migrations ; jamais la base de dev ni la production) ;
2. `wrangler dev` sur `127.0.0.1:8799` avec des reglages de test : secrets factices, Turnstile en `enforce` avec la cle secrete de TEST de Cloudflare (`1x0000…AA` : le jeton factice `XXXX.DUMMY.TOKEN.XXXX` passe), emails desactives (`RESEND_API_KEY` vide : journalises en `skipped`). Refus de demarrer si `.dev.vars` contient une cle Resend ou Stripe ;
3. `node --test tests/*.test.mjs` (fichiers en parallele, une plage d'IP par fichier), puis arret du serveur. En cas d'echec : fin du journal wrangler affichee (complet dans `.wrangler/test-state/wrangler-dev.log`).

| Fichier | Couvre |
|---|---|
| `01-http` | JSON malforme → 400, format d'erreur, corps > 100 Ko → 413, en-tetes, robots.txt, CORS (race-up.net/www oui ; raceup.com, pages.dev, `null` non ; localhost en local) |
| `02-register` | Domaines refuses, champ piege, Turnstile absent → 403, email normalise, cookie host-only `SameSite=Lax`, doublon, quota 5/IP/24 h |
| `03-session` | Connexion, `/me`, creation de projet refusee au client, refresh concurrents (tolerance 30 s) puis rejeu refuse, logout, jeton Google invalide |
| `04-support` | Demande valide, champ piege (faux succes), Turnstile, quota 3/adresse/24 h, message de validation |
| `05-tracking` | Pages vues (navigateur, robot, URL absolue refusee) |
| `06-scheduled` | Cron : alerte de securite puis silence 6 h ; purge des comptes vides non confirmes, et seulement a 03 h UTC |

Le cron est declenche par `GET /cdn-cgi/local/scheduled?cron=…&time=<ms>` (heure simulee) ; le passe est simule en ecrivant dans la base locale (`wrangler d1 execute --local --persist-to`, appel **asynchrone** : un appel bloquant fige la boucle d'evenements et le fetch suivant reutilise une connexion keep-alive deja fermee → ECONNRESET).

**CI** (`.github/workflows/ci.yml`, a chaque push sur `main` et chaque pull request) : `npm ci`, `tsc --noEmit`, `npm audit --omit=dev --audit-level=high`, `npm test`.
