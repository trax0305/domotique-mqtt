import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AppState } from 'react-native';
import { connectAsync, type MqttClient } from 'mqtt';

import { useAuth } from '@/auth/auth-context';
import { cognitoConfig, getTemporaryAwsCredentials } from '@/services/cognito-auth';
import { createSignedIotUrl } from '@/services/aws-iot-signing';
import type { LedId, LedState } from '@/types/lighting';
import type { SceneLights } from '@/scenes/scenes';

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
export type LightAlert = { active: boolean; lux: number; thresholdLux: number; receivedAt: number };

type LedPayload = { requestId?: string; on: boolean; color: string; brightness: number };
type CommandOrigin = 'manual' | 'automation';
type PendingById = Partial<Record<LedId, string>>;
type SceneWaiter = { requestId: string; resolve: () => void; reject: (error: Error) => void };
type PendingThreshold = { value: number; timer: ReturnType<typeof setTimeout> | null };

type MqttContextValue = {
  connection: Connection;
  connectionError: string | null;
  commandError: string | null;
  deviceOnline: boolean | null;
  leds: LedState[];
  knownLedIds: Partial<Record<LedId, boolean>>;
  pending: PendingById;
  manualCommandVersion: number;
  canControl: boolean;
  measurement: LightMeasurement | null;
  lastAlert: LightAlert | null;
  thresholdLux: number | null;
  thresholdPending: number | null;
  thresholdError: string | null;
  canConfigureThreshold: boolean;
  setAlertThreshold: (lux: number) => void;
  setPower: (id: LedId, on: boolean) => void;
  setColor: (id: LedId, color: string) => void;
  adjustBrightness: (id: LedId, delta: number) => void;
  setAllPower: (on: boolean) => void;
  applyScene: (lights: SceneLights, origin?: CommandOrigin) => Promise<void>;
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
  const [manualCommandVersion, setManualCommandVersion] = useState(0);
  const pendingRef = useRef<PendingById>({});
  const timeoutsRef = useRef<Partial<Record<LedId, ReturnType<typeof setTimeout>>>>({});
  const sceneWaitersRef = useRef<Partial<Record<LedId, SceneWaiter>>>({});
  const [measurement, setMeasurement] = useState<LightMeasurement | null>(null);
  const [lastAlert, setLastAlert] = useState<LightAlert | null>(null);
  const [thresholdLux, setThresholdLux] = useState<number | null>(null);
  const [thresholdPending, setThresholdPending] = useState<number | null>(null);
  const [thresholdError, setThresholdError] = useState<string | null>(null);
  const thresholdPendingRef = useRef<PendingThreshold | null>(null);

  const clearThresholdPending = useCallback((error?: string) => {
    const pendingConfig = thresholdPendingRef.current;
    if (pendingConfig?.timer) clearTimeout(pendingConfig.timer);
    thresholdPendingRef.current = null;
    setThresholdPending(null);
    if (error) setThresholdError(error);
  }, []);

  useEffect(() => {
    confirmedRef.current = {};
    setConfirmed({});
    setMeasurement(null);
    setLastAlert(null);
    clearThresholdPending();
    setThresholdError(null);
    setThresholdLux(null);
    deviceOnlineRef.current = null;
    setDeviceOnline(null);
  }, [session?.identityId, clearThresholdPending]);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => setAppActive(state === 'active'));
    return () => subscription.remove();
  }, []);

  const settleSceneWaiter = useCallback((id: LedId, requestId: string, error?: Error) => {
    const waiter = sceneWaitersRef.current[id];
    if (!waiter || waiter.requestId !== requestId) return;
    delete sceneWaitersRef.current[id];
    if (error) waiter.reject(error);
    else waiter.resolve();
  }, []);

  const clearPending = useCallback(() => {
    ([1, 2] as LedId[]).forEach((id) => {
      if (timeoutsRef.current[id]) clearTimeout(timeoutsRef.current[id]);
    });
    timeoutsRef.current = {};
    for (const id of [1, 2] as LedId[]) {
      const waiter = sceneWaitersRef.current[id];
      if (waiter) settleSceneWaiter(id, waiter.requestId, new Error('Connexion MQTT interrompue.'));
    }
    pendingRef.current = {};
    setPending({});
  }, [settleSceneWaiter]);

  const processMessage = useCallback((topic: string, value: string) => {
    const data = asObject(value);
    if (!data) return;
    if (topic === `${ROOT}/status` && typeof data.online === 'boolean') {
      deviceOnlineRef.current = data.online;
      setDeviceOnline(data.online);
      if (!data.online && thresholdPendingRef.current) {
        clearThresholdPending('ESP32 hors ligne : seuil non confirmé. La commande a peut-être été appliquée.');
      }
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
        settleSceneWaiter(id, state.requestId);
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
      if (!Number.isFinite(data.lux) || data.lux < 0 || !Number.isFinite(data.thresholdLux) || data.thresholdLux < 0) return;
      setLastAlert({ active: data.active, lux: data.lux, thresholdLux: data.thresholdLux, receivedAt: Date.now() });
      return;
    }
    if (topic === `${ROOT}/config/state` && typeof data.alertThresholdLux === 'number' &&
        Number.isFinite(data.alertThresholdLux) && data.alertThresholdLux >= 0) {
      setThresholdLux(data.alertThresholdLux);
      // /config/state est la confirmation applicative, pas le PUBACK du broker.
      if (thresholdPendingRef.current?.value === data.alertThresholdLux) {
        clearThresholdPending();
        setThresholdError(null);
      }
    }
  }, [settleSceneWaiter, clearThresholdPending]);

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
          if (thresholdPendingRef.current) {
            clearThresholdPending('MQTT déconnecté : seuil non confirmé par Wokwi.');
          }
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
      clearPending();
      clearThresholdPending();
      setDeviceOnline(null);
    };
  }, [session?.identityId, appActive, retryCount, getIdToken, processMessage, clearPending, clearThresholdPending]);

  const setAlertThreshold = useCallback((lux: number) => {
    if (!Number.isFinite(lux) || lux < 0) {
      setThresholdError('Saisir un seuil numérique supérieur ou égal à 0 lux.');
      return;
    }
    const client = clientRef.current;
    if (!client?.connected || deviceOnlineRef.current !== true || thresholdLux === null) {
      setThresholdError('Seuil indisponible : attendre MQTT, Wokwi et le seuil confirmé /config/state.');
      return;
    }
    if (thresholdPendingRef.current) {
      setThresholdError('Attendre la confirmation du changement de seuil précédent.');
      return;
    }
    if (lux === thresholdLux) {
      setThresholdError(null);
      return;
    }
    const pendingConfig: PendingThreshold = { value: lux, timer: null };
    thresholdPendingRef.current = pendingConfig;
    setThresholdPending(lux);
    setThresholdError(null);
    pendingConfig.timer = setTimeout(() => {
      if (thresholdPendingRef.current !== pendingConfig) return;
      clearThresholdPending('Seuil non confirmé par /config/state sous 10 secondes. Vérifier la valeur affichée sur Wokwi avant de réessayer.');
    }, 10000);
    try {
      client.publish(`${ROOT}/config/set`, JSON.stringify({ alertThresholdLux: lux }),
        { qos: 1, retain: false }, (error) => {
          if (error && thresholdPendingRef.current === pendingConfig) {
            clearThresholdPending('Échec de publication MQTT du seuil.');
          }
        });
    } catch {
      if (thresholdPendingRef.current === pendingConfig) {
        clearThresholdPending('Impossible de publier le nouveau seuil.');
      }
    }
  }, [thresholdLux, clearThresholdPending]);

  const send = useCallback((id: LedId, changes: Partial<LedPayload>, origin: CommandOrigin = 'manual'): string | null => {
    const client = clientRef.current;
    const previous = confirmedRef.current[id];
    if (!client?.connected || deviceOnlineRef.current !== true || !previous) {
      setCommandError(`LED ${id} indisponible : attendre MQTT, Wokwi et un état /state confirmé.`);
      return null;
    }
    if (pendingRef.current[id]) {
      setCommandError(`LED ${id} : attendre la confirmation de la commande précédente.`);
      return null;
    }
    const requestId = `cmd-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 9)}`;
    const payload: LedPayload = {
      requestId,
      on: changes.on ?? previous.on,
      color: changes.color ?? previous.color,
      brightness: changes.brightness ?? previous.brightness,
    };
    if (origin === 'manual') setManualCommandVersion((version) => version + 1);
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
      settleSceneWaiter(id, requestId, new Error(`LED ${id} : confirmation /state non reçue sous 10 secondes.`));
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
          settleSceneWaiter(id, requestId, new Error(`LED ${id} : publication MQTT refusée.`));
        }
      });
    } catch {
      if (timeoutsRef.current[id]) clearTimeout(timeoutsRef.current[id]);
      const next = { ...pendingRef.current };
      delete next[id];
      pendingRef.current = next;
      setPending(next);
      setCommandError(`LED ${id} : impossible de publier la commande.`);
      return null;
    }
    return requestId;
  }, [settleSceneWaiter]);

  const setPower = useCallback((id: LedId, on: boolean) => { send(id, { on }); }, [send]);
  const setColor = useCallback((id: LedId, color: string) => { send(id, { color, on: true }); }, [send]);
  const adjustBrightness = useCallback((id: LedId, delta: number) => {
    const current = confirmedRef.current[id];
    if (current) send(id, { brightness: Math.min(100, Math.max(0, current.brightness + delta)) });
  }, [send]);
  const setAllPower = useCallback((on: boolean) => {
    send(1, { on });
    send(2, { on });
  }, [send]);

  // Un scénario envoie une commande par LED et attend les DEUX confirmations /state.
  // En cas d'échec partiel, on ne prétend pas avoir appliqué le scénario et on ne fait
  // pas de rollback automatique (l'autre LED a pu être réellement modifiée).
  const applyScene = useCallback(async (lights: SceneLights, origin: CommandOrigin = 'manual'): Promise<void> => {
    if (!clientRef.current?.connected || deviceOnlineRef.current !== true ||
        !confirmedRef.current[1] || !confirmedRef.current[2]) {
      throw new Error('MQTT ou Wokwi indisponible, ou états des LED inconnus.');
    }
    if (pendingRef.current[1] || pendingRef.current[2]) {
      throw new Error('Une commande LED est déjà en attente de confirmation.');
    }
    for (const id of [1, 2] as LedId[]) {
      const light = lights[id];
      if (!light || typeof light.on !== 'boolean' || !/^#[0-9A-Fa-f]{6}$/.test(light.color) ||
          !Number.isInteger(light.brightness) || light.brightness < 0 || light.brightness > 100) {
        throw new Error(`Configuration invalide pour LED ${id}.`);
      }
    }
    const waitForConfirmation = (id: LedId) => new Promise<void>((resolve, reject) => {
      const requestId = send(id, lights[id], origin);
      if (!requestId) {
        reject(new Error(`Impossible d'envoyer la commande LED ${id}.`));
        return;
      }
      sceneWaitersRef.current[id] = { requestId, resolve, reject };
    });
    const outcomes = await Promise.allSettled([waitForConfirmation(1), waitForConfirmation(2)]);
    const failed = outcomes.flatMap((outcome, index) =>
      outcome.status === 'rejected' ? [`LED ${index + 1}`] : []);
    if (failed.length > 0) {
      throw new Error(`Confirmation manquante pour ${failed.join(' et ')}. Certaines LED ont pu changer : vérifier leur état réel.`);
    }
  }, [send]);
  const retry = useCallback(() => setRetryCount((count) => count + 1), []);

  const knownLedIds = useMemo(() => ({ 1: !!confirmed[1], 2: !!confirmed[2] }), [confirmed]);
  const leds = useMemo(() => ([confirmed[1] ?? DEFAULTS[1], confirmed[2] ?? DEFAULTS[2]]), [confirmed]);
  const canControl = connection === 'connected' && deviceOnline === true;
  const canConfigureThreshold = canControl && thresholdLux !== null;
  const value = useMemo<MqttContextValue>(() => ({
    connection, connectionError, commandError, deviceOnline, leds, knownLedIds, pending, manualCommandVersion,
    canControl, measurement, lastAlert, thresholdLux, thresholdPending,
    thresholdError, canConfigureThreshold, setAlertThreshold,
    setPower, setColor, adjustBrightness, setAllPower, applyScene, retry,
  }), [connection, connectionError, commandError, deviceOnline, leds, knownLedIds, pending, canControl,
    measurement, lastAlert, thresholdLux, thresholdPending, thresholdError, canConfigureThreshold,
    setAlertThreshold, setPower, setColor, adjustBrightness, setAllPower, applyScene, retry]);
  return <MqttContext.Provider value={value}>{children}</MqttContext.Provider>;
}

export function useMqtt() {
  const context = useContext(MqttContext);
  if (!context) throw new Error('useMqtt doit être utilisé sous MqttProvider.');
  return context;
}
