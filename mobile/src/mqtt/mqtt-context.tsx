import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AppState } from 'react-native';
import { connectAsync, type MqttClient } from 'mqtt';

import { useAuth } from '@/auth/auth-context';
import { cognitoConfig, getTemporaryAwsCredentials } from '@/services/cognito-auth';
import { createSignedIotUrl } from '@/services/aws-iot-signing';
import type { LedId, LedState } from '@/types/lighting';

const ROOT = 'domotique/v1/esp32-01';
const TOPICS = [
  `${ROOT}/status`,
  `${ROOT}/led/1/state`,
  `${ROOT}/led/2/state`,
  `${ROOT}/capteur/luminosite`,
  `${ROOT}/alertes`,
  `${ROOT}/config/state`,
] as const;

const DEFAULTS: Record<LedId, LedState> = {
  1: { id: 1, name: 'LED 1', room: 'Éclairage principal', on: false, color: '#8267FF', brightness: 70 },
  2: { id: 2, name: 'LED 2', room: 'Éclairage secondaire', on: false, color: '#FFB44D', brightness: 50 },
};

type Connection = 'inactive' | 'credentials' | 'connecting' | 'subscribing' | 'connected' | 'retrying';
export type LightMeasurement = { lux: number; alertActive: boolean; receivedAt: number };
export type LightAlert = { active: boolean; lux: number; thresholdLux: number };

type LedPayload = { requestId?: string; on: boolean; color: string; brightness: number };
type PendingById = Partial<Record<LedId, string>>;

type MqttContextValue = {
  connection: Connection;
  connectionError: string | null;
  commandError: string | null;
  deviceOnline: boolean | null;
  leds: LedState[];
  knownLedIds: Partial<Record<LedId, boolean>>;
  pending: PendingById;
  canControl: boolean;
  measurement: LightMeasurement | null;
  lastAlert: LightAlert | null;
  thresholdLux: number | null;
  setPower: (id: LedId, on: boolean) => void;
  setColor: (id: LedId, color: string) => void;
  adjustBrightness: (id: LedId, delta: number) => void;
  setAllPower: (on: boolean) => void;
  retry: () => void;
};

const MqttContext = createContext<MqttContextValue | null>(null);

function asObject(value: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(value);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as Record<string, unknown>;
  } catch { /* Ignorer les messages MQTT malformés sans interrompre la connexion. */ }
  return null;
}

function ledPayload(obj: Record<string, unknown>): LedPayload | null {
  if (typeof obj.on !== 'boolean' || typeof obj.color !== 'string' ||
      !/^#[0-9A-Fa-f]{6}$/.test(obj.color) || typeof obj.brightness !== 'number' ||
      !Number.isInteger(obj.brightness) || obj.brightness < 0 || obj.brightness > 100) return null;
  return {
    on: obj.on, color: obj.color.toUpperCase(), brightness: obj.brightness,
    requestId: typeof obj.requestId === 'string' ? obj.requestId : undefined,
  };
}

export function MqttProvider({ children }: { children: ReactNode }) {
  const { session, getIdToken } = useAuth();
  const [appActive, setAppActive] = useState(AppState.currentState !== 'background');
  const [retryCount, setRetryCount] = useState(0);
  const [connection, setConnection] = useState<Connection>('inactive');
  const [connectionError, setConnectionError] = useState<string | null>(null);
  const [commandError, setCommandError] = useState<string | null>(null);
  const [deviceOnline, setDeviceOnline] = useState<boolean | null>(null);
  const deviceOnlineRef = useRef<boolean | null>(null);
  const clientRef = useRef<MqttClient | null>(null);
  const [confirmed, setConfirmed] = useState<Partial<Record<LedId, LedState>>>({});
  const confirmedRef = useRef<Partial<Record<LedId, LedState>>>({});
  const [pending, setPending] = useState<PendingById>({});
  const pendingRef = useRef<PendingById>({});
  const timeoutsRef = useRef<Partial<Record<LedId, ReturnType<typeof setTimeout>>>>({});
  const [measurement, setMeasurement] = useState<LightMeasurement | null>(null);
  const [lastAlert, setLastAlert] = useState<LightAlert | null>(null);
  const [thresholdLux, setThresholdLux] = useState<number | null>(null);

  useEffect(() => {
    confirmedRef.current = {};
    setConfirmed({});
    setMeasurement(null);
    setLastAlert(null);
    setThresholdLux(null);
    deviceOnlineRef.current = null;
    setDeviceOnline(null);
  }, [session?.identityId]);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => setAppActive(state === 'active'));
    return () => subscription.remove();
  }, []);

  const clearPending = useCallback(() => {
    ([1, 2] as LedId[]).forEach((id) => {
      if (timeoutsRef.current[id]) clearTimeout(timeoutsRef.current[id]);
    });
    timeoutsRef.current = {};
    pendingRef.current = {};
    setPending({});
  }, []);

  const processMessage = useCallback((topic: string, value: string) => {
    const data = asObject(value);
    if (!data) return;
    if (topic === `${ROOT}/status` && typeof data.online === 'boolean') {
      deviceOnlineRef.current = data.online;
      setDeviceOnline(data.online);
      return;
    }
    if (topic === `${ROOT}/led/1/state` || topic === `${ROOT}/led/2/state`) {
      const id: LedId = topic.includes('/led/1/') ? 1 : 2;
      const state = ledPayload(data);
      if (!state) return;
      const next = { ...DEFAULTS[id], ...state };
      confirmedRef.current = { ...confirmedRef.current, [id]: next };
      setConfirmed(confirmedRef.current);
      if (state.requestId && state.requestId === pendingRef.current[id]) {
        if (timeoutsRef.current[id]) clearTimeout(timeoutsRef.current[id]);
        delete timeoutsRef.current[id];
        const changed = { ...pendingRef.current };
        delete changed[id];
        pendingRef.current = changed;
        setPending(changed);
        setCommandError(null);
      }
      return;
    }
    if (topic === `${ROOT}/capteur/luminosite` && typeof data.lux === 'number' &&
        Number.isFinite(data.lux) && data.lux >= 0 && typeof data.alertActive === 'boolean') {
      setMeasurement({ lux: data.lux, alertActive: data.alertActive, receivedAt: Date.now() });
      return;
    }
    if (topic === `${ROOT}/alertes` && typeof data.active === 'boolean' &&
        typeof data.lux === 'number' && typeof data.thresholdLux === 'number') {
      setLastAlert({ active: data.active, lux: data.lux, thresholdLux: data.thresholdLux });
      return;
    }
    if (topic === `${ROOT}/config/state` && typeof data.alertThresholdLux === 'number') {
      setThresholdLux(data.alertThresholdLux);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let opening = false;
    let currentClient: MqttClient | null = null;

    const retryLater = () => {
      if (cancelled || timer || !appActive) return;
      setConnection('retrying');
      timer = setTimeout(() => { timer = null; void connect(); }, 6000);
    };

    const connect = async () => {
      if (cancelled || opening || !session || !appActive) return;
      opening = true;
      setConnectionError(null);
      try {
        const idToken = getIdToken();
        if (!idToken) throw new Error('Session Cognito absente. Déconnecte-toi puis reconnecte-toi.');
        setConnection('credentials');
        const credentials = await getTemporaryAwsCredentials(session.identityId, idToken);
        if (cancelled) return;
        const endpoint = process.env.EXPO_PUBLIC_IOT_ENDPOINT ?? '';
        const url = createSignedIotUrl(endpoint, cognitoConfig.region, credentials);
        const clientId = `domotique-mobile-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 9)}`;
        setConnection('connecting');
        // Des reconnexions manuelles régénèrent une URL signée (durée limitée) et des credentials.
        const client = await connectAsync(url, {
          protocol: 'wss',
          clientId,
          protocolVersion: 4, // MQTT 3.1.1
          clean: true,
          keepalive: 30,
          reconnectPeriod: 0,
          connectTimeout: 15000,
          forceNativeWebSocket: true,
          resubscribe: false,
        });
        if (cancelled) { client.end(true); return; }
        currentClient = client;
        clientRef.current = client;
        client.on('message', (topic, body) => processMessage(topic, body.toString()));
        client.on('error', () => {
          if (!cancelled) setConnectionError('Erreur du client MQTT. Contrôler WSS, les politiques et le réseau.');
        });
        client.on('close', () => {
          if (cancelled || clientRef.current !== client) return;
          clientRef.current = null;
          deviceOnlineRef.current = null;
          setDeviceOnline(null);
          clearPending();
          setConnectionError('Connexion MQTT interrompue ; nouvelle tentative automatique.');
          retryLater();
        });
        setConnection('subscribing');
        // Souscriptions EXACTES : AWS ne renvoie pas les retained sur un filtre générique #.
        for (const topic of TOPICS) {
          const grants = await client.subscribeAsync(topic, { qos: topic.endsWith('/capteur/luminosite') ? 0 : 1 });
          if (grants.some((grant) => grant.qos === 128)) {
            throw new Error(`Abonnement MQTT refusé sur ${topic}. Faire vérifier la policy IoT.`);
          }
        }
        if (cancelled) return;
        setConnection('connected');
        setConnectionError(null);
      } catch (error) {
        if (cancelled) return;
        // Ne pas afficher d'URL WSS signée, de jeton ou de clé dans un message d'erreur.
        const message = error instanceof Error ? error.message : '';
        const safeMessage = /^(AWS|Session|Identity|Configuration|Identifiants|Région|Endpoint|Date|Connexion|Abonnement|Impossible|Votre)/.test(message)
          ? message.replace(/wss:\/\/[^\s]+/g, '[URL WSS masquée]')
          : 'Connexion WSS/MQTT refusée ou inaccessible. Vérifier la policy IoT, le rôle IAM, le réseau et l’heure du téléphone.';
        setConnectionError(safeMessage);
        if (currentClient) {
          clientRef.current = null;
          currentClient.end(true);
        }
        retryLater();
      } finally {
        opening = false;
      }
    };

    if (!session || !appActive) {
      setConnection('inactive');
    } else {
      void connect();
    }

    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
      if (currentClient) currentClient.end(true);
      clientRef.current = null;
      deviceOnlineRef.current = null;
      ([1, 2] as LedId[]).forEach((id) => {
        if (timeoutsRef.current[id]) clearTimeout(timeoutsRef.current[id]);
      });
      timeoutsRef.current = {};
      pendingRef.current = {};
      setDeviceOnline(null);
    };
  }, [session?.identityId, appActive, retryCount, getIdToken, processMessage, clearPending]);

  const send = useCallback((id: LedId, changes: Partial<LedPayload>) => {
    const client = clientRef.current;
    const previous = confirmedRef.current[id];
    if (!client?.connected || deviceOnlineRef.current !== true || !previous) {
      setCommandError(`LED ${id} indisponible : attendre MQTT, Wokwi et un état /state confirmé.`);
      return;
    }
    if (pendingRef.current[id]) {
      setCommandError(`LED ${id} : attendre la confirmation de la commande précédente.`);
      return;
    }
    const requestId = `cmd-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 9)}`;
    const payload: LedPayload = {
      requestId,
      on: changes.on ?? previous.on,
      color: changes.color ?? previous.color,
      brightness: changes.brightness ?? previous.brightness,
    };
    const changed = { ...pendingRef.current, [id]: requestId };
    pendingRef.current = changed;
    setPending(changed);
    setCommandError(null);
    timeoutsRef.current[id] = setTimeout(() => {
      if (pendingRef.current[id] !== requestId) return;
      const next = { ...pendingRef.current };
      delete next[id];
      pendingRef.current = next;
      setPending(next);
      setCommandError(`LED ${id} : aucune confirmation /state reçue sous 10 secondes.`);
    }, 10000);
    try {
      client.publish(`${ROOT}/led/${id}/set`, JSON.stringify(payload), { qos: 1, retain: false }, (error) => {
        if (error && pendingRef.current[id] === requestId) {
          if (timeoutsRef.current[id]) clearTimeout(timeoutsRef.current[id]);
          const next = { ...pendingRef.current };
          delete next[id];
          pendingRef.current = next;
          setPending(next);
          setCommandError(`LED ${id} : publication MQTT non confirmée par le broker.`);
        }
      });
    } catch {
      if (timeoutsRef.current[id]) clearTimeout(timeoutsRef.current[id]);
      const next = { ...pendingRef.current };
      delete next[id];
      pendingRef.current = next;
      setPending(next);
      setCommandError(`LED ${id} : impossible de publier la commande.`);
    }
  }, []);

  const setPower = useCallback((id: LedId, on: boolean) => send(id, { on }), [send]);
  const setColor = useCallback((id: LedId, color: string) => send(id, { color, on: true }), [send]);
  const adjustBrightness = useCallback((id: LedId, delta: number) => {
    const current = confirmedRef.current[id];
    if (current) send(id, { brightness: Math.min(100, Math.max(0, current.brightness + delta)) });
  }, [send]);
  const setAllPower = useCallback((on: boolean) => {
    send(1, { on });
    send(2, { on });
  }, [send]);
  const retry = useCallback(() => setRetryCount((count) => count + 1), []);

  const knownLedIds = useMemo(() => ({ 1: !!confirmed[1], 2: !!confirmed[2] }), [confirmed]);
  const leds = useMemo(() => ([confirmed[1] ?? DEFAULTS[1], confirmed[2] ?? DEFAULTS[2]]), [confirmed]);
  const canControl = connection === 'connected' && deviceOnline === true;
  const value = useMemo<MqttContextValue>(() => ({
    connection, connectionError, commandError, deviceOnline, leds, knownLedIds, pending,
    canControl, measurement, lastAlert, thresholdLux,
    setPower, setColor, adjustBrightness, setAllPower, retry,
  }), [connection, connectionError, commandError, deviceOnline, leds, knownLedIds, pending, canControl,
    measurement, lastAlert, thresholdLux, setPower, setColor, adjustBrightness, setAllPower, retry]);
  return <MqttContext.Provider value={value}>{children}</MqttContext.Provider>;
}

export function useMqtt() {
  const context = useContext(MqttContext);
  if (!context) throw new Error('useMqtt doit être utilisé sous MqttProvider.');
  return context;
}
