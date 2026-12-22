import type { Bindings } from '../types';

// Purge planifiee (cron quotidien, cf. wrangler.toml [triggers]) : les tables de journaux
// grossissent a chaque requete. Sans purge, D1 ralentit (index plus gros, requetes du
// dashboard plus lentes) et on conserve des donnees personnelles (IP, user-agent) plus
// longtemps que necessaire (RGPD : minimisation / limitation de la conservation).
//
// Ne sont JAMAIS purges : orders (registre comptable), cookie_consents (preuve RGPD),
// les comptes et projets (donnees metier).

const DAY_MS = 24 * 60 * 60 * 1000;

// Suppression par lots : une requete D1 qui touche des centaines de milliers de lignes
// peut depasser les limites d'execution ; on boucle sur des lots bornes.
const BATCH_SIZE = 5000;
const MAX_BATCHES_PER_TABLE = 20;

interface RetentionRule {
  table: string;
  // Colonne de date comparee au seuil (ISO 8601)
  column: string;
  retentionMs: number;
}

const RULES: RetentionRule[] = [
  { table: 'request_logs', column: 'created_at', retentionMs: 90 * DAY_MS },
  { table: 'security_events', column: 'created_at', retentionMs: 365 * DAY_MS },
  { table: 'page_views', column: 'created_at', retentionMs: 395 * DAY_MS }, // ~13 mois (CNIL)
  { table: 'email_deliveries', column: 'created_at', retentionMs: 365 * DAY_MS },
  // Jetons : inutiles des leur expiration (marge de 7 jours pour le diagnostic)
  { table: 'refresh_tokens', column: 'expires_at', retentionMs: 0 },
  { table: 'email_tokens', column: 'expires_at', retentionMs: 7 * DAY_MS },
];

async function purgeTable(db: D1Database, rule: RetentionRule, now: number): Promise<number> {
  const cutoff = new Date(now - rule.retentionMs).toISOString();
  let deleted = 0;
  for (let i = 0; i < MAX_BATCHES_PER_TABLE; i++) {
    // rowid : present sur toutes les tables (cles TEXT comme AUTOINCREMENT)
    const result = await db
      .prepare(
        `DELETE FROM ${rule.table} WHERE rowid IN (
           SELECT rowid FROM ${rule.table} WHERE ${rule.column} < ? LIMIT ${BATCH_SIZE}
         )`
      )
      .bind(cutoff)
      .run();
    const changes = result.meta?.changes ?? 0;
    deleted += changes;
    if (changes < BATCH_SIZE) break;
  }
  return deleted;
}

export async function runRetention(env: Bindings, now = Date.now()): Promise<Record<string, number>> {
  const report: Record<string, number> = {};
  for (const rule of RULES) {
    try {
      report[rule.table] = await purgeTable(env.DB, rule, now);
    } catch (err) {
      // Une table en echec (absente en local, verrou...) ne bloque pas les autres
      console.error(`Retention ${rule.table} failed`, err);
      report[rule.table] = -1;
    }
  }
  console.log('Retention report', JSON.stringify(report));
  return report;
}
