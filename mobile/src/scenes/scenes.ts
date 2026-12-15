import type { LedId, LedState } from '@/types/lighting';

export type SceneLight = Pick<LedState, 'on' | 'color' | 'brightness'>;
export type SceneLights = Record<LedId, SceneLight>;

export type LightingScene = {
  id: string;
  name: string;
  lights: SceneLights;
};

export const PRESET_SCENES: LightingScene[] = [
  {
    id: 'preset-lecture', name: 'Lecture',
    lights: {
      1: { on: true, color: '#FFF1CC', brightness: 80 },
      2: { on: true, color: '#FFCC88', brightness: 55 },
    },
  },
  {
    id: 'preset-cinema', name: 'Cinéma',
    lights: {
      1: { on: true, color: '#3655FF', brightness: 20 },
      2: { on: false, color: '#3655FF', brightness: 20 },
    },
  },
  {
    id: 'preset-nuit', name: 'Nuit',
    lights: {
      1: { on: true, color: '#FF9500', brightness: 10 },
      2: { on: true, color: '#FF9500', brightness: 5 },
    },
  },
];

export const SCENE_COLORS = [
  '#FFF1CC', '#FFCC88', '#FF9500', '#FF5858',
  '#36C5A3', '#3655FF', '#8267FF', '#F3F4F6',
];

export const MAX_CUSTOM_SCENES = 30;

export function isSceneLight(value: unknown): value is SceneLight {
  if (!value || typeof value !== 'object') return false;
  const light = value as Partial<SceneLight>;
  return typeof light.on === 'boolean' &&
    typeof light.color === 'string' && /^#[0-9A-Fa-f]{6}$/.test(light.color) &&
    typeof light.brightness === 'number' && Number.isInteger(light.brightness) &&
    light.brightness >= 0 && light.brightness <= 100;
}

export function isCustomScene(value: unknown): value is LightingScene {
  if (!value || typeof value !== 'object') return false;
  const scene = value as Partial<LightingScene>;
  return typeof scene.id === 'string' && scene.id.startsWith('custom-') &&
    typeof scene.name === 'string' && scene.name.trim().length > 0 &&
    scene.name.trim().length <= 36 && !!scene.lights &&
    isSceneLight(scene.lights[1]) && isSceneLight(scene.lights[2]);
}

export function copyLights(lights: SceneLights): SceneLights {
  return { 1: { ...lights[1] }, 2: { ...lights[2] } };
}

export function matchesScene(scene: LightingScene, leds: LedState[]): boolean {
  return ([1, 2] as LedId[]).every((id) => {
    const actual = leds.find((led) => led.id === id);
    const desired = scene.lights[id];
    return !!actual && actual.on === desired.on &&
      (!desired.on || (actual.color.toUpperCase() === desired.color.toUpperCase() &&
        actual.brightness === desired.brightness));
  });
}
