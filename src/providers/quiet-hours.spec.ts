import { isQuietHours, lastQuietWindow, parisTimeToDate, QUIET_FLUSH_CRON } from './quiet-hours';

describe('quiet hours (22h-8h02 Europe/Paris)', () => {
  it.each([
    // Hiver (UTC+1)
    ['2026-11-28T20:59:59Z', false], // 21:59 Paris
    ['2026-11-28T21:00:00Z', true], // 22:00
    ['2026-11-28T03:00:00Z', true], // 04:00 (envois de nuit observés en prod)
    ['2026-11-28T06:59:59Z', true], // 07:59
    ['2026-11-28T07:00:00Z', true], // 08:00 : les pollings de 8h00 reportent encore
    ['2026-11-28T07:01:59Z', true], // 08:01:59
    ['2026-11-28T07:02:00Z', false], // 08:02 : heure de la reprise
    // Été (UTC+2)
    ['2026-07-01T19:59:59Z', false], // 21:59
    ['2026-07-01T20:00:00Z', true], // 22:00
    ['2026-07-01T05:59:59Z', true], // 07:59
    ['2026-07-01T06:02:00Z', false], // 08:02
  ])('%s -> silencieux=%s', (iso, expected) => {
    expect(isQuietHours(new Date(iso))).toBe(expected);
  });

  it('convertit une heure de Paris en instant, hiver comme été', () => {
    expect(parisTimeToDate(2026, 11, 28, 8).toISOString()).toBe('2026-11-28T07:00:00.000Z');
    expect(parisTimeToDate(2026, 7, 1, 8).toISOString()).toBe('2026-07-01T06:00:00.000Z');
    // Débordement de jour : le 0 décembre = 30 novembre.
    expect(parisTimeToDate(2026, 12, 0, 22).toISOString()).toBe('2026-11-30T21:00:00.000Z');
  });

  it('le cron de reprise tourne à 8h02, comme la fin de la plage', () => {
    expect(QUIET_FLUSH_CRON).toBe('0 2 8 * * *');
  });

  it('fenêtre de la nuit passée, appelée par le cron de 8h02', () => {
    const w = lastQuietWindow(new Date('2026-11-28T07:02:00Z'));
    expect(w.start.toISOString()).toBe('2026-11-27T21:00:00.000Z');
    expect(w.end.toISOString()).toBe('2026-11-28T07:02:00.000Z');
    expect(w.wallClockStart.toISOString()).toBe('2026-11-27T22:00:00.000Z');
    expect(w.wallClockEnd.toISOString()).toBe('2026-11-28T08:02:00.000Z');
  });

  it('avant 8h02, renvoie la plage de la nuit d\'avant (déjà terminée)', () => {
    const w = lastQuietWindow(new Date('2026-11-28T07:01:00Z')); // 08:01 Paris
    expect(w.end.toISOString()).toBe('2026-11-27T07:02:00.000Z');
  });

  it('passage à l\'heure d\'hiver (25/10/2026) : nuit de 11 h', () => {
    const w = lastQuietWindow(new Date('2026-10-25T07:02:00Z')); // 08:02 CET
    expect(w.start.toISOString()).toBe('2026-10-24T20:00:00.000Z'); // 22:00 CEST
    expect(w.end.toISOString()).toBe('2026-10-25T07:02:00.000Z');
    expect(isQuietHours(new Date('2026-10-25T06:59:00Z'))).toBe(true); // 07:59 CET
    expect(isQuietHours(new Date('2026-10-25T06:00:00Z'))).toBe(true); // 07:00 CET (08:00 la veille en CEST)
  });

  it('passage à l\'heure d\'été (29/03/2026) : nuit de 9 h', () => {
    const w = lastQuietWindow(new Date('2026-03-29T06:02:00Z')); // 08:02 CEST
    expect(w.start.toISOString()).toBe('2026-03-28T21:00:00.000Z'); // 22:00 CET
    expect(w.end.toISOString()).toBe('2026-03-29T06:02:00.000Z');
    expect(isQuietHours(new Date('2026-03-29T05:59:00Z'))).toBe(true); // 07:59 CEST
    expect(isQuietHours(new Date('2026-03-29T06:02:00Z'))).toBe(false);
  });
});
