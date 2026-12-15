import AsyncStorage from '@react-native-async-storage/async-storage';

import { isCustomScene, MAX_CUSTOM_SCENES, type LightingScene } from '@/scenes/scenes';

// Stockage LOCAL, non chiffré, de réglages lumineux uniquement ; jamais d'identifiants AWS.
// La clé est séparée par identité Cognito pour éviter de mélanger les scénarios
// lorsque deux comptes utilisent le même téléphone.
function storageKey(identityId: string): string {
  return `domotique-scenes:v1:${identityId}`;
}

export async function loadCustomScenes(identityId: string): Promise<LightingScene[]> {
  const raw = await AsyncStorage.getItem(storageKey(identityId));
  if (!raw) return [];
  const parsed: unknown = JSON.parse(raw);
  if (!Array.isArray(parsed)) throw new Error('Données de scénarios locaux invalides.');
  return parsed.filter(isCustomScene).slice(0, MAX_CUSTOM_SCENES);
}

export async function saveCustomScenes(identityId: string, scenes: LightingScene[]): Promise<void> {
  if (scenes.length > MAX_CUSTOM_SCENES || !scenes.every(isCustomScene)) {
    throw new Error('Les scénarios à sauvegarder ne sont pas valides.');
  }
  await AsyncStorage.setItem(storageKey(identityId), JSON.stringify(scenes));
}
