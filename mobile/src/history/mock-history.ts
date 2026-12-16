import { HISTORY_RANGE_SECONDS, type HistoryRange, type LuminosityHistory, type LuminosityPoint } from './history-types';

/**
 * Données strictement fictives, reproductibles, pour tester l'interface et les filtres.
 * Aucun accès à AWS, InfluxDB ou au capteur réel n'a lieu dans cette fonction.
 * La forme de réponse suit le contrat de l'API défini avec le binôme.
 */
export function createDemoHistory(range: HistoryRange, toMs: number = Date.now()): LuminosityHistory {
  const seconds = HISTORY_RANGE_SECONDS[range];
  const fromMs = toMs - seconds * 1000;
  const countTarget = 60;
  const stepSeconds = Math.max(10, Math.round(seconds / countTarget));
  const points: LuminosityPoint[] = [];
  const threshold = 100;
  const count = Math.floor(seconds / stepSeconds);

  for (let i = 0; i < count; i += 1) {
    // Quelques plages sans mesure pour valider l'affichage des interruptions de collecte.
    if ((i >= 16 && i <= 19) || (i >= 43 && i <= 45)) continue;
    const wave = 225 + 175 * Math.sin(i * 0.19) + 52 * Math.cos(i * 0.52);
    const lux = Math.max(5, Math.round(wave * 10) / 10);
    const spread = 6 + (i % 7);
    const min = Math.max(0, Math.round((lux - spread) * 10) / 10);
    const max = Math.round((lux + spread) * 10) / 10;
    points.push({
      t: fromMs + i * stepSeconds * 1000,
      lux,
      min,
      max,
      alert: min < threshold,
    });
  }

  const last = points.at(-1);
  return {
    deviceId: 'esp32-01',
    range,
    from: new Date(fromMs).toISOString(),
    to: new Date(toMs).toISOString(),
    stepSeconds,
    unit: 'lux',
    count: points.length,
    last: last ? { t: last.t, lux: last.lux, alertActive: last.alert } : null,
    points,
  };
}

/**
 * La future API HTTP renverra le même type LuminosityHistory.
 * Remplacer cet adaptateur seulement quand la Function URL et ses droits IAM seront validés.
 */
export async function loadDemoHistory(range: HistoryRange): Promise<LuminosityHistory> {
  return createDemoHistory(range);
}
