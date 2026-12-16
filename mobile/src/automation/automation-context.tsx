import {
  createContext, useCallback, useContext, useEffect, useMemo, useRef, useState,
  type ReactNode,
} from 'react';
import { AppState } from 'react-native';

import { useAuth } from '@/auth/auth-context';
import { decideTrigger } from '@/automation/trigger';
import { useMqtt, type LightAlert } from '@/mqtt/mqtt-context';
import { PRESET_SCENES, type LightingScene } from '@/scenes/scenes';
import { loadCustomScenes } from '@/scenes/storage';
import {
  DEFAULT_AUTOMATION_SETTINGS, loadAutomationSettings, saveAutomationSettings,
  type AutomationSettings,
} from '@/automation/storage';

type Notice = { kind: 'success' | 'info' | 'error'; text: string };
type TriggerRecord = { at: number; sceneName: string };

type AutomationContextValue = {
  ready: boolean;
  enabled: boolean;
  sceneId: string;
  running: boolean;
  foreground: boolean;
  notice: Notice | null;
  lastTriggered: TriggerRecord | null;
  setEnabled: (enabled: boolean) => Promise<void>;
  selectScene: (sceneId: string) => Promise<void>;
  onSceneDeleted: (sceneId: string) => Promise<void>;
};

const AutomationContext = createContext<AutomationContextValue | null>(null);

export function AutomationProvider({ children }: { children: ReactNode }) {
  const { session } = useAuth();
  const mqtt = useMqtt();
  const identityId = session?.identityId;
  const [settings, setSettings] = useState<AutomationSettings>(DEFAULT_AUTOMATION_SETTINGS);
  const settingsRef = useRef<AutomationSettings>(DEFAULT_AUTOMATION_SETTINGS);
  const identityRef = useRef(identityId);
  identityRef.current = identityId;
  const [ready, setReady] = useState(false);
  const [running, setRunning] = useState(false);
  const runningRef = useRef(false);
  const operationGenerationRef = useRef(0);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [lastTriggered, setLastTriggered] = useState<TriggerRecord | null>(null);
  const [foreground, setForeground] = useState(AppState.currentState === 'active');
  const foregroundRef = useRef(AppState.currentState === 'active');
  const lastAlertRef = useRef<LightAlert | null>(mqtt.lastAlert);
  lastAlertRef.current = mqtt.lastAlert;
  const lastSeenAlertRef = useRef<LightAlert | null>(mqtt.lastAlert);
  const lastManualVersionRef = useRef(mqtt.manualCommandVersion);
  const lastAttemptAtRef = useRef(0);
  const writeQueueRef = useRef<Promise<void>>(Promise.resolve());

  // Sérialiser les écritures empêche deux changements rapides de se sauvegarder à l'envers.
  const persist = useCallback((forIdentity: string, next: AutomationSettings) => {
    const task = writeQueueRef.current.catch(() => undefined)
      .then(() => saveAutomationSettings(forIdentity, next));
    writeQueueRef.current = task;
    return task;
  }, []);

  const commitSettings = useCallback(async (next: AutomationSettings) => {
    const forIdentity = identityRef.current;
    settingsRef.current = next;
    setSettings(next);
    if (!forIdentity) return false;
    try {
      await persist(forIdentity, next);
      return true;
    } catch {
      if (identityRef.current === forIdentity) {
        setNotice({ kind: 'error', text: 'Paramètres non sauvegardés sur le téléphone. Vérifie le stockage local avant de redémarrer.' });
      }
      return false;
    }
  }, [persist]);

  useEffect(() => {
    const listener = AppState.addEventListener('change', (state) => {
      foregroundRef.current = state === 'active';
      setForeground(state === 'active');
      if (state !== 'active') lastSeenAlertRef.current = lastAlertRef.current;
    });
    return () => listener.remove();
  }, []);

  useEffect(() => {
    let cancelled = false;
    setReady(false);
    operationGenerationRef.current += 1;
    runningRef.current = false;
    setRunning(false);
    settingsRef.current = { ...DEFAULT_AUTOMATION_SETTINGS };
    setSettings({ ...DEFAULT_AUTOMATION_SETTINGS });
    setNotice(null);
    setLastTriggered(null);
    lastAttemptAtRef.current = 0;
    lastSeenAlertRef.current = lastAlertRef.current;
    lastManualVersionRef.current = mqtt.manualCommandVersion;
    if (!identityId) return;
    void loadAutomationSettings(identityId)
      .then((loaded) => {
        if (cancelled) return;
        settingsRef.current = loaded;
        setSettings(loaded);
        // Un état d'alerte antérieur à la connexion n'est jamais rejoué automatiquement.
        lastSeenAlertRef.current = lastAlertRef.current;
        lastManualVersionRef.current = mqtt.manualCommandVersion;
      })
      .catch(() => {
        if (cancelled) return;
        setNotice({ kind: 'error', text: 'Lecture des réglages impossible : automatisation désactivée par sécurité.' });
      })
      .finally(() => { if (!cancelled) setReady(true); });
    return () => { cancelled = true; };
    // Les versions de commande ne doivent pas provoquer une nouvelle lecture du stockage.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [identityId]);

  const setEnabled = useCallback(async (enabled: boolean) => {
    if (!ready || !identityRef.current || runningRef.current) return;
    lastSeenAlertRef.current = lastAlertRef.current;
    const saved = await commitSettings({ ...settingsRef.current, enabled });
    if (!saved) return;
    setNotice({
      kind: 'info',
      text: enabled
        ? 'Automatisation activée : attente de la PROCHAINE entrée en alerte. Elle fonctionne seulement quand Expo Go est au premier plan.'
        : 'Automatisation désactivée. Les LED restent dans leur dernier état.',
    });
  }, [commitSettings, ready]);

  const selectScene = useCallback(async (sceneId: string) => {
    if (!ready || !identityRef.current || runningRef.current) return;
    const chosenIdentity = identityRef.current;
    try {
      const available = PRESET_SCENES.some((scene) => scene.id === sceneId) ||
        (await loadCustomScenes(chosenIdentity)).some((scene) => scene.id === sceneId);
      if (!available || chosenIdentity !== identityRef.current) {
        setNotice({ kind: 'error', text: 'Scénario indisponible : vérifie les scénarios enregistrés.' });
        return;
      }
      lastSeenAlertRef.current = lastAlertRef.current;
      const saved = await commitSettings({ ...settingsRef.current, sceneId });
      if (saved) setNotice({ kind: 'info', text: 'Scénario automatique sélectionné. Attente du prochain franchissement du seuil.' });
    } catch {
      setNotice({ kind: 'error', text: 'Impossible de vérifier le scénario dans le stockage local.' });
    }
  }, [ready, commitSettings]);

  const onSceneDeleted = useCallback(async (deletedId: string) => {
    if (settingsRef.current.sceneId !== deletedId) return;
    lastSeenAlertRef.current = lastAlertRef.current;
    const saved = await commitSettings({ enabled: false, sceneId: DEFAULT_AUTOMATION_SETTINGS.sceneId });
    if (saved) setNotice({ kind: 'info', text: 'Le scénario automatique sélectionné a été supprimé : automatisation désactivée.' });
  }, [commitSettings]);

  // Toute commande manuelle valide suspend l'automatisation : contrôle prioritaire à l'utilisateur.
  useEffect(() => {
    const version = mqtt.manualCommandVersion;
    if (!ready) {
      lastManualVersionRef.current = version;
      return;
    }
    if (version === lastManualVersionRef.current) return;
    lastManualVersionRef.current = version;
    if (!settingsRef.current.enabled) return;
    void commitSettings({ ...settingsRef.current, enabled: false });
    setNotice({ kind: 'info', text: 'Commande manuelle détectée : automatisation désactivée. Réactive-la pour reprendre.' });
  }, [mqtt.manualCommandVersion, ready, commitSettings]);

  // Les messages /alertes sont des transitions non retenues : une entrée active:true = un déclenchement.
  // Pas d'action sur les mesures périodiques, sur un alertActive déjà actif ni au retour à la normale.
  useEffect(() => {
    const event = mqtt.lastAlert;
    if (!ready || !identityId) {
      lastSeenAlertRef.current = event;
      return;
    }
    const decision = decideTrigger({
      isNewAlert: event !== lastSeenAlertRef.current,
      alertActive: event?.active === true,
      enabled: settingsRef.current.enabled,
      foreground: foregroundRef.current,
      running: runningRef.current,
      mqttReady: mqtt.canControl,
      ledsKnown: !!mqtt.knownLedIds[1] && !!mqtt.knownLedIds[2],
      now: Date.now(),
      lastAttemptAt: lastAttemptAtRef.current,
    });
    lastSeenAlertRef.current = event;
    if (decision === 'ignored') return;
    if (decision === 'offline') {
      setNotice({ kind: 'error', text: 'Alerte détectée, mais Wokwi ou les états LED sont indisponibles : aucun scénario envoyé.' });
      return;
    }
    if (decision === 'cooldown') {
      setNotice({ kind: 'info', text: 'Nouvelle alerte ignorée : protection anti-déclenchements rapprochés (30 s).' });
      return;
    }
    const requestedIdentity = identityId;
    const sceneId = settingsRef.current.sceneId;
    const generation = ++operationGenerationRef.current;
    runningRef.current = true;
    setRunning(true);
    lastAttemptAtRef.current = Date.now();
    setNotice({ kind: 'info', text: 'Luminosité faible : application automatique du scénario en cours…' });
    void (async () => {
      try {
        let scene: LightingScene | undefined = PRESET_SCENES.find((entry) => entry.id === sceneId);
        if (!scene) scene = (await loadCustomScenes(requestedIdentity)).find((entry) => entry.id === sceneId);
        if (!scene) {
          if (identityRef.current === requestedIdentity) {
            await commitSettings({ enabled: false, sceneId: DEFAULT_AUTOMATION_SETTINGS.sceneId });
            setNotice({ kind: 'error', text: 'Scénario supprimé ou introuvable : automatisation désactivée.' });
          }
          return;
        }
        if (identityRef.current !== requestedIdentity || !settingsRef.current.enabled || !foregroundRef.current) return;
        await mqtt.applyScene(scene.lights, 'automation');
        if (identityRef.current === requestedIdentity) {
          setLastTriggered({ at: Date.now(), sceneName: scene.name });
          setNotice({ kind: 'success', text: `Scénario « ${scene.name} » automatiquement appliqué et confirmé par les deux LED.` });
        }
      } catch (error) {
        if (identityRef.current === requestedIdentity) {
          setNotice({ kind: 'error', text: `Automatisation non confirmée : ${error instanceof Error ? error.message : 'erreur inconnue'}. Vérifie les états LED avant de réessayer.` });
        }
      } finally {
        if (operationGenerationRef.current === generation) {
          runningRef.current = false;
          setRunning(false);
        }
      }
    })();
  }, [mqtt.lastAlert, mqtt.applyScene, mqtt.canControl, mqtt.knownLedIds, ready, identityId, commitSettings]);

  const value = useMemo<AutomationContextValue>(() => ({
    ready, enabled: settings.enabled, sceneId: settings.sceneId, running, foreground,
    notice, lastTriggered, setEnabled, selectScene, onSceneDeleted,
  }), [ready, settings, running, foreground, notice, lastTriggered, setEnabled, selectScene, onSceneDeleted]);
  return <AutomationContext.Provider value={value}>{children}</AutomationContext.Provider>;
}

export function useAutomation(): AutomationContextValue {
  const context = useContext(AutomationContext);
  if (!context) throw new Error('useAutomation doit être utilisé sous AutomationProvider.');
  return context;
}
