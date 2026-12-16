import AsyncStorage from '@react-native-async-storage/async-storage';

export type AutomationSettings = {
  enabled: boolean;
  sceneId: string;
};

export const DEFAULT_AUTOMATION_SETTINGS: AutomationSettings = {
  enabled: false,
  sceneId: 'preset-lecture',
};

function storageKey(identityId: string): string {
  return `domotique-automation:v1:${identityId}`;
}

export async function loadAutomationSettings(identityId: string): Promise<AutomationSettings> {
  const raw = await AsyncStorage.getItem(storageKey(identityId));
  if (!raw) return { ...DEFAULT_AUTOMATION_SETTINGS };
  const value: unknown = JSON.parse(raw);
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('Paramètres d’automatisation invalides.');
  }
  const settings = value as Partial<AutomationSettings>;
  if (typeof settings.enabled !== 'boolean' || typeof settings.sceneId !== 'string' ||
      !/^(?:preset-[a-z]+|custom-[A-Za-z0-9-]+)$/.test(settings.sceneId)) {
    throw new Error('Paramètres d’automatisation invalides.');
  }
  return { enabled: settings.enabled, sceneId: settings.sceneId };
}

export async function saveAutomationSettings(identityId: string, value: AutomationSettings): Promise<void> {
  await AsyncStorage.setItem(storageKey(identityId), JSON.stringify(value));
}
