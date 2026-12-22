import type { Bindings } from '../types';
import { notifySecurityAlert } from './notify';

// Veille de securite (cron horaire, cf. index.ts scheduled) : compte ce qui s'est passe
// pendant l'heure ecoulee et previent RaceUp par email si un indicateur depasse son seuil
// (force brute, vague de robots, rafale d'inscriptions, panne). Les protections restent
// automatiques (limitation de debit, verrou par email, Turnstile...) : l'alerte sert a
// reagir vite (bloquer une IP dans le WAF, verifier une panne), pas a bloquer elle-meme.
//
// Seuils tres au-dessus du trafic normal mesure en production (dec. 2026, sur 60 jours) :
// 3 echecs de connexion / h au pire, 2 erreurs 5xx / h, 44 reponses 401/403 / h, et
// jusqu'a 761 reponses 4xx / h pendant le passage d'un scanner (404 : pas d'alerte).

const HOUR_MS = 60 * 60 * 1000;

export type WatchSignal = { key: string; label: string; count: number; threshold: number };

export type WatchReport = {
  windowStart: string;
  windowEnd: string;
  signals: WatchSignal[]; // tous les indicateurs mesures
  triggered: WatchSignal[]; // ceux qui atteignent leur seuil
  topIps: { ip: string; count: number }[]; // IP les plus actives parmi les refus
};

// Evenements de security_events (type -> seuil par heure)
const EVENT_SIGNALS = [
  { key: 'login_failed', label: 'Échecs de connexion', threshold: 30 },
  { key: 'bot_blocked', label: 'Robots bloqués (champ piège, Turnstile)', threshold: 20 },
  { key: 'register', label: 'Inscriptions', threshold: 15 },
] as const;

// Reponses HTTP journalisees dans request_logs (classe -> seuil par heure)
const STATUS_SIGNALS = [
  { key: 'http_5xx', label: 'Erreurs serveur (5xx)', threshold: 10 },
  { key: 'http_429', label: 'Requêtes limitées (429)', threshold: 100 },
  { key: 'http_401_403', label: 'Accès refusés (401/403)', threshold: 300 },
] as const;

export async function measureSecurityWindow(db: D1Database, end: number): Promise<WatchReport> {
  const windowStart = new Date(end - HOUR_MS).toISOString();
  const windowEnd = new Date(end).toISOString();

  const events = await db
    .prepare(
      `SELECT event_type, COUNT(*) AS n FROM security_events
        WHERE created_at >= ? AND created_at < ? AND event_type IN ('login_failed', 'bot_blocked', 'register')
        GROUP BY event_type`
    )
    .bind(windowStart, windowEnd)
    .all<{ event_type: string; n: number }>();
  const eventCounts = new Map((events.results ?? []).map((r) => [r.event_type, r.n]));

  const statuses = await db
    .prepare(
      `SELECT
          COALESCE(SUM(CASE WHEN status_code >= 500 THEN 1 ELSE 0 END), 0) AS http_5xx,
          COALESCE(SUM(CASE WHEN status_code = 429 THEN 1 ELSE 0 END), 0) AS http_429,
          COALESCE(SUM(CASE WHEN status_code IN (401, 403) THEN 1 ELSE 0 END), 0) AS http_401_403
        FROM request_logs WHERE created_at >= ? AND created_at < ?`
    )
    .bind(windowStart, windowEnd)
    .first<Record<string, number>>();

  const signals: WatchSignal[] = [
    ...EVENT_SIGNALS.map((s) => ({ key: s.key, label: s.label, threshold: s.threshold, count: eventCounts.get(s.key) ?? 0 })),
    ...STATUS_SIGNALS.map((s) => ({ key: s.key, label: s.label, threshold: s.threshold, count: statuses?.[s.key] ?? 0 })),
  ];
  const triggered = signals.filter((s) => s.count >= s.threshold);

  // IP les plus actives parmi les refus : calculees seulement en cas d'alerte
  let topIps: WatchReport['topIps'] = [];
  if (triggered.length) {
    const rows = await db
      .prepare(
        `SELECT ip, COUNT(*) AS n FROM (
            SELECT ip FROM security_events
             WHERE created_at >= ? AND created_at < ? AND event_type IN ('login_failed', 'bot_blocked')
            UNION ALL
            SELECT ip FROM request_logs WHERE created_at >= ? AND created_at < ? AND status_code >= 400
          ) WHERE ip IS NOT NULL AND ip <> '' AND ip <> 'unknown'
          GROUP BY ip ORDER BY n DESC LIMIT 5`
      )
      .bind(windowStart, windowEnd, windowStart, windowEnd)
      .all<{ ip: string; n: number }>();
    topIps = (rows.results ?? []).map((r) => ({ ip: r.ip, count: r.n }));
  }

  return { windowStart, windowEnd, signals, triggered, topIps };
}

export async function runSecurityWatch(env: Bindings, end = Date.now()): Promise<WatchReport | null> {
  try {
    const report = await measureSecurityWindow(env.DB, end);
    if (report.triggered.length) {
      console.warn('Security watch: seuils depasses', JSON.stringify(report.triggered));
      await notifySecurityAlert(env, report);
    }
    return report;
  } catch (err) {
    // Une veille en echec ne doit jamais faire echouer le cron (la purge tourne a cote)
    console.error('Security watch failed', err);
    return null;
  }
}
