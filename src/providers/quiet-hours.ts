/**
 * Plage silencieuse des notifications : de 22h à 8h02, heure de Paris.
 * Pendant cette plage on n'envoie rien à l'ingestion ; un cron à 8h02 (Paris)
 * envoie les notifications des contenus publiés pendant la nuit.
 * Calculs en Europe/Paris via Intl, donc corrects aux changements d'heure.
 *
 * Le report et la reprise utilisent le même critère, l'heure d'INGESTION
 * (`content.createdAt`) : un contenu ingéré dans la plage est reporté puis
 * repris, un contenu ingéré hors plage part tout de suite. Ni perte ni doublon,
 * y compris pour un contenu publié avant 22h mais ingéré après.
 * La plage finit à 8h02 plutôt qu'à 8h pour que les pollings de 8h00 tombent
 * franchement dedans.
 */
export const QUIET_HOURS_TIMEZONE = 'Europe/Paris';
export const QUIET_START_HOUR = 22;
export const QUIET_END_HOUR = 8;
export const QUIET_END_MINUTE = 2;
/**
 * Expression du cron de reprise : 8h02 et 30 s. Les 30 s laissent se terminer
 * les insertions commencées juste avant 8h02, dont `createdAt` (heure de début
 * de transaction) tombe encore dans la plage.
 */
export const QUIET_FLUSH_CRON = '30 2 8 * * *';

interface WallClock {
  year: number;
  month: number; // 1-12
  day: number;
  hour: number;
  minute: number;
  second: number;
}

const formatter = new Intl.DateTimeFormat('en-US', {
  timeZone: QUIET_HOURS_TIMEZONE,
  hourCycle: 'h23',
  year: 'numeric',
  month: 'numeric',
  day: 'numeric',
  hour: 'numeric',
  minute: 'numeric',
  second: 'numeric',
});

/** Date et heure "murale" à Paris pour un instant donné. */
export function parisWallClock(date: Date): WallClock {
  const parts: Record<string, number> = {};
  for (const part of formatter.formatToParts(date)) {
    if (part.type !== 'literal') {
      parts[part.type] = parseInt(part.value, 10);
    }
  }
  return {
    year: parts.year,
    month: parts.month,
    day: parts.day,
    hour: parts.hour,
    minute: parts.minute,
    second: parts.second,
  };
}

/** Décalage de Paris par rapport à UTC à cet instant, en ms (+1h l'hiver, +2h l'été). */
function parisOffsetMs(date: Date): number {
  const w = parisWallClock(date);
  const asUtc = Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute, w.second);
  return asUtc - Math.floor(date.getTime() / 1000) * 1000;
}

/**
 * Instant correspondant à une heure murale de Paris. `day` peut déborder
 * (0 = dernier jour du mois précédent), comme pour Date.UTC.
 * Utilisé seulement pour 22h et 8h, qui ne tombent jamais dans le trou du passage à l'heure d'été.
 */
export function parisTimeToDate(year: number, month: number, day: number, hour: number, minute = 0): Date {
  const guess = Date.UTC(year, month - 1, day, hour, minute);
  const first = guess - parisOffsetMs(new Date(guess));
  return new Date(guess - parisOffsetMs(new Date(first)));
}

export function isQuietHours(date: Date): boolean {
  const { hour, minute } = parisWallClock(date);
  return (
    hour >= QUIET_START_HOUR ||
    hour < QUIET_END_HOUR ||
    (hour === QUIET_END_HOUR && minute < QUIET_END_MINUTE)
  );
}

export interface QuietWindow {
  /** Instant de début (22h Paris la veille). */
  start: Date;
  /** Instant de fin (8h02 Paris), exclu. */
  end: Date;
}

/**
 * Dernière plage silencieuse terminée à `now` ou avant (celle de la nuit passée).
 * Comparée à `content.createdAt`, rempli par Postgres en UTC : le process Node
 * doit tourner en UTC (cas du conteneur de prod), car TypeORM lit et écrit les
 * `timestamp without time zone` dans le fuseau du process.
 */
export function lastQuietWindow(now: Date): QuietWindow {
  const { year, month, day } = parisWallClock(now);
  let endDay = day;
  if (parisTimeToDate(year, month, endDay, QUIET_END_HOUR, QUIET_END_MINUTE).getTime() > now.getTime()) {
    endDay -= 1;
  }
  return {
    start: parisTimeToDate(year, month, endDay - 1, QUIET_START_HOUR),
    end: parisTimeToDate(year, month, endDay, QUIET_END_HOUR, QUIET_END_MINUTE),
  };
}
