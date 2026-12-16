/** Règles pures de déclenchement, testables sans React, MQTT ni AWS. */
export const AUTOMATION_COOLDOWN_MS = 30_000;

export type TriggerGate = {
  isNewAlert: boolean;
  alertActive: boolean;
  enabled: boolean;
  foreground: boolean;
  running: boolean;
  mqttReady: boolean;
  ledsKnown: boolean;
  now: number;
  lastAttemptAt: number;
};

export type TriggerDecision = 'start' | 'ignored' | 'offline' | 'cooldown';

export function decideTrigger(gate: TriggerGate): TriggerDecision {
  if (!gate.isNewAlert || !gate.alertActive || !gate.enabled || !gate.foreground || gate.running) return 'ignored';
  if (!gate.mqttReady || !gate.ledsKnown) return 'offline';
  if (gate.now - gate.lastAttemptAt < AUTOMATION_COOLDOWN_MS) return 'cooldown';
  return 'start';
}
