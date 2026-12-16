/** Contrat de lecture prévu par la Lambda domotique-history-reader.
 * Tant que la Function URL n'est pas déployée, l'écran utilise exclusivement des données démo.
 */
export const HISTORY_RANGES = ['1h', '6h', '24h', '7d'] as const;
export type HistoryRange = (typeof HISTORY_RANGES)[number];

export const HISTORY_RANGE_SECONDS: Record<HistoryRange, number> = {
  '1h': 3600,
  '6h': 6 * 3600,
  '24h': 24 * 3600,
  '7d': 7 * 86400,
};

export type LuminosityPoint = {
  /** Début de l'intervalle, millisecondes epoch UTC. */
  t: number;
  lux: number;
  min: number;
  max: number;
  /** Une ou plusieurs mesures ont dépassé le seuil d'alerte sur cet intervalle. */
  alert: boolean;
};

export type LuminosityHistory = {
  deviceId: string;
  range: HistoryRange;
  from: string;
  to: string;
  stepSeconds: number;
  unit: 'lux';
  count: number;
  last: { t: number; lux: number; alertActive: boolean } | null;
  points: LuminosityPoint[];
};

export type HistorySource = 'demo' | 'api';

export function isHistoryRange(value: string): value is HistoryRange {
  return HISTORY_RANGES.some((range) => range === value);
}
