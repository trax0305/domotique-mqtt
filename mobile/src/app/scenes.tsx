import { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator, Modal, Pressable, ScrollView, StyleSheet,
  Switch, Text, TextInput, View, useColorScheme,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { useAuth } from '@/auth/auth-context';
import { useAutomation } from '@/automation/automation-context';
import { AutomationCard } from '@/components/automation-card';
import { BottomTabInset } from '@/constants/theme';
import { useMqtt } from '@/mqtt/mqtt-context';
import {
  copyLights, matchesScene, MAX_CUSTOM_SCENES, PRESET_SCENES,
  SCENE_COLORS, type LightingScene, type SceneLights,
} from '@/scenes/scenes';
import { loadCustomScenes, saveCustomScenes } from '@/scenes/storage';
import type { LedId } from '@/types/lighting';

type Editor = { id: string | null; name: string; lights: SceneLights };
type Notice = { kind: 'success' | 'error'; text: string };

const BASE_LIGHTS: SceneLights = {
  1: { on: true, color: '#FFF1CC', brightness: 70 },
  2: { on: true, color: '#FFCC88', brightness: 50 },
};

export default function ScenariosScreen() {
  const dark = useColorScheme() === 'dark';
  const palette = {
    background: dark ? '#101521' : '#F6F8FC',
    text: dark ? '#F6F7FB' : '#182033',
    muted: dark ? '#ADB7C9' : '#68758B',
    card: dark ? '#1B2030' : '#FFFFFF',
    border: dark ? '#32384D' : '#E5E9F2',
    subtle: dark ? '#30384D' : '#EEF1F7',
  };
  const { session } = useAuth();
  const mqtt = useMqtt();
  const automation = useAutomation();
  const identityId = session?.identityId;
  const [customScenes, setCustomScenes] = useState<LightingScene[]>([]);
  const [loading, setLoading] = useState(true);
  const [storageError, setStorageError] = useState<string | null>(null);
  const [editor, setEditor] = useState<Editor | null>(null);
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [applying, setApplying] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);

  const available = mqtt.canControl && !!mqtt.knownLedIds[1] && !!mqtt.knownLedIds[2] &&
    !mqtt.pending[1] && !mqtt.pending[2] && !applying && !automation.running;
  const allScenes = useMemo(() => [...PRESET_SCENES, ...customScenes], [customScenes]);
  const activeScene = mqtt.canControl && mqtt.knownLedIds[1] && mqtt.knownLedIds[2] &&
    !mqtt.pending[1] && !mqtt.pending[2]
    ? allScenes.find((scene) => matchesScene(scene, mqtt.leds))?.id ?? null
    : null;

  useEffect(() => {
    let cancelled = false;
    setCustomScenes([]);
    setNotice(null);
    setLoading(true);
    setStorageError(null);
    if (!identityId) {
      setLoading(false);
      return;
    }
    void loadCustomScenes(identityId)
      .then((scenes) => {
        if (!cancelled) setCustomScenes(scenes);
      })
      .catch(() => {
        if (!cancelled) setStorageError('Impossible de lire les scénarios enregistrés sur ce téléphone.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => { cancelled = true; };
  }, [identityId]);

  const createScene = () => {
    const lights = mqtt.knownLedIds[1] && mqtt.knownLedIds[2]
      ? {
          1: { on: mqtt.leds[0].on, color: mqtt.leds[0].color, brightness: mqtt.leds[0].brightness },
          2: { on: mqtt.leds[1].on, color: mqtt.leds[1].color, brightness: mqtt.leds[1].brightness },
        }
      : copyLights(BASE_LIGHTS);
    setEditor({ id: null, name: '', lights });
    setNotice(null);
  };

  const editScene = (scene: LightingScene) => {
    setEditor({ id: scene.id, name: scene.name, lights: copyLights(scene.lights) });
    setNotice(null);
  };

  const changeLight = (id: LedId, patch: Partial<SceneLights[LedId]>) => {
    setEditor((old) => old ? {
      ...old, lights: { ...old.lights, [id]: { ...old.lights[id], ...patch } },
    } : old);
  };

  const saveEditor = async () => {
    if (!editor || !identityId || saving || loading || storageError) return;
    const name = editor.name.trim();
    if (!name || name.length > 36) {
      setNotice({ kind: 'error', text: 'Choisis un nom de 1 à 36 caractères.' });
      return;
    }
    if (!editor.id && customScenes.length >= MAX_CUSTOM_SCENES) {
      setNotice({ kind: 'error', text: `Maximum ${MAX_CUSTOM_SCENES} scénarios personnels.` });
      return;
    }
    const scene: LightingScene = {
      id: editor.id ?? `custom-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
      name,
      lights: copyLights(editor.lights),
    };
    const updated = editor.id
      ? customScenes.map((item) => item.id === editor.id ? scene : item)
      : [...customScenes, scene];
    setSaving(true);
    try {
      await saveCustomScenes(identityId, updated);
      setCustomScenes(updated);
      setEditor(null);
      setNotice({ kind: 'success', text: `Scénario « ${name} » enregistré sur ce téléphone.` });
    } catch {
      setNotice({ kind: 'error', text: 'Enregistrement impossible. Les modifications ne sont pas sauvegardées.' });
    } finally {
      setSaving(false);
    }
  };

  const deleteScene = async (id: string) => {
    if (!identityId || saving || storageError) return;
    setSaving(true);
    try {
      const updated = customScenes.filter((item) => item.id !== id);
      await saveCustomScenes(identityId, updated);
      setCustomScenes(updated);
      await automation.onSceneDeleted(id);
      setConfirmDelete(null);
      setNotice({ kind: 'success', text: 'Scénario personnel supprimé.' });
    } catch {
      setNotice({ kind: 'error', text: 'Suppression impossible. Réessaie plus tard.' });
    } finally {
      setSaving(false);
    }
  };

  const apply = async (scene: LightingScene) => {
    if (!available) {
      setNotice({ kind: 'error', text: 'Attends la connexion MQTT, Wokwi et les confirmations des LED.' });
      return;
    }
    setNotice(null);
    setApplying(scene.id);
    try {
      await mqtt.applyScene(scene.lights);
      setNotice({ kind: 'success', text: `Scénario « ${scene.name} » confirmé par les deux LED.` });
    } catch (error) {
      const detail = error instanceof Error ? error.message : 'Erreur MQTT.';
      setNotice({ kind: 'error', text: `Scénario non confirmé : ${detail}` });
    } finally {
      setApplying(null);
    }
  };

  const renderScene = (scene: LightingScene, editable: boolean) => {
    const isActive = activeScene === scene.id;
    return (
      <View key={scene.id} style={[styles.sceneCard, { backgroundColor: palette.card, borderColor: isActive ? '#7C6DEE' : palette.border }]}>
        <View style={styles.sceneTop}>
          <View style={{ flex: 1 }}>
            <Text style={[styles.sceneName, { color: palette.text }]}>{scene.name}</Text>
            <Text style={[styles.sceneSubtitle, { color: palette.muted }]}>
              {editable ? 'Personnalisé' : 'Prédéfini'}{isActive ? ' · État confirmé' : ''}
            </Text>
          </View>
          {isActive && <View style={styles.activePill}><Text style={styles.activePillText}>Actif</Text></View>}
        </View>
        <View style={styles.lightSummary}>
          {([1, 2] as LedId[]).map((id) => (
            <View key={id} style={[styles.lightMini, { backgroundColor: palette.subtle }]}>
              <View style={[styles.dot, { backgroundColor: scene.lights[id].on ? scene.lights[id].color : palette.muted }]} />
              <Text style={[styles.lightMiniText, { color: palette.text }]}>
                LED {id} : {scene.lights[id].on ? `${scene.lights[id].brightness} %` : 'éteinte'}
              </Text>
            </View>
          ))}
        </View>
        <Pressable accessibilityRole="button" disabled={!available}
          onPress={() => { void apply(scene); }}
          style={({ pressed }) => [styles.applyButton, (!available || pressed) && styles.faded]}>
          <Text style={styles.applyText}>{applying === scene.id ? 'Application en cours…' : 'Appliquer aux deux LED'}</Text>
        </Pressable>
        {editable && <View style={styles.editActions}>
          <Pressable disabled={saving} onPress={() => editScene(scene)} style={[styles.secondaryAction, { borderColor: palette.border }]}>
            <Text style={[styles.secondaryActionText, { color: palette.text }]}>Modifier</Text>
          </Pressable>
          <Pressable disabled={saving} onPress={() => setConfirmDelete(scene.id)} style={[styles.secondaryAction, { borderColor: palette.border }]}>
            <Text style={styles.dangerText}>Supprimer</Text>
          </Pressable>
        </View>}
        {confirmDelete === scene.id && <View style={[styles.confirmBox, { backgroundColor: palette.subtle }]}>
          <Text style={[styles.hint, { color: palette.text }]}>Supprimer définitivement « {scene.name} » ?</Text>
          <View style={styles.editActions}>
            <Pressable onPress={() => setConfirmDelete(null)} style={styles.smallButton}><Text style={{ color: palette.text }}>Annuler</Text></Pressable>
            <Pressable disabled={saving} onPress={() => { void deleteScene(scene.id); }} style={styles.smallButton}>
              <Text style={styles.dangerText}>Confirmer la suppression</Text>
            </Pressable>
          </View>
        </View>}
      </View>
    );
  };

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: palette.background }} edges={['top']}>
      <ScrollView contentContainerStyle={[styles.scrollContent, { paddingBottom: BottomTabInset + 35 }]}>
        <View style={styles.content}>
          <Text style={[styles.eyebrow, { color: palette.muted }]}>MA MAISON</Text>
          <Text style={[styles.title, { color: palette.text }]}>Scénarios</Text>
          <Text style={[styles.subtitle, { color: palette.muted }]}>Une ambiance pour chaque moment, pilotée par MQTT.</Text>
          <View style={[styles.statusBox, { backgroundColor: palette.card, borderColor: palette.border }]}>
            <View style={[styles.statusDot, { backgroundColor: available ? '#2FBE84' : '#E4A250' }]} />
            <Text style={[styles.statusText, { color: palette.muted }]}>
              {available ? 'Wokwi connecté : les scénarios sont prêts.' :
                'En attente de MQTT, de Wokwi ou de l’état confirmé des deux LED.'}
            </Text>
          </View>
          {notice && <View style={[styles.notice, { borderColor: notice.kind === 'error' ? '#D46A57' : '#2FBE84' }]}>
            <Text style={{ color: notice.kind === 'error' ? '#D46A57' : palette.text }}>{notice.text}</Text>
          </View>}
          <AutomationCard scenes={allScenes} />

          <Text style={[styles.section, { color: palette.text }]}>Ambiances prédéfinies</Text>
          {PRESET_SCENES.map((scene) => renderScene(scene, false))}

          <View style={styles.personalHeader}>
            <View style={{ flex: 1 }}>
              <Text style={[styles.section, { color: palette.text }]}>Mes scénarios</Text>
              <Text style={[styles.smallDescription, { color: palette.muted }]}>Sauvegardés localement pour ce compte ({customScenes.length}/{MAX_CUSTOM_SCENES}).</Text>
            </View>
            <Pressable disabled={loading || !!storageError || customScenes.length >= MAX_CUSTOM_SCENES}
              onPress={createScene} style={[styles.addButton, (loading || !!storageError) && styles.faded]}>
              <Text style={styles.addButtonText}>+ Créer</Text>
            </Pressable>
          </View>
          {loading && <ActivityIndicator color="#7C6DEE" />}
          {storageError && <Text style={styles.dangerText}>{storageError} Les scénarios existants ne seront pas écrasés.</Text>}
          {!loading && !storageError && customScenes.length === 0 &&
            <View style={[styles.emptyBox, { backgroundColor: palette.card, borderColor: palette.border }]}>
              <Text style={[styles.hint, { color: palette.muted }]}>Aucun scénario personnel. Crée ta première ambiance !</Text>
            </View>}
          {!loading && !storageError && customScenes.map((scene) => renderScene(scene, true))}
        </View>
      </ScrollView>

      <Modal visible={!!editor} animationType="slide" presentationStyle="pageSheet" onRequestClose={() => !saving && setEditor(null)}>
        <SafeAreaView style={{ flex: 1, backgroundColor: palette.background }} edges={['top', 'bottom']}>
          {editor && <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.editorContent}>
            <Text style={[styles.editorTitle, { color: palette.text }]}>{editor.id ? 'Modifier le scénario' : 'Nouveau scénario'}</Text>
            <Text style={[styles.inputLabel, { color: palette.muted }]}>Nom</Text>
            <TextInput value={editor.name} onChangeText={(name) => setEditor((old) => old ? { ...old, name } : old)}
              maxLength={36} placeholder="Ex. Ambiance détente" placeholderTextColor={palette.muted}
              style={[styles.textInput, { backgroundColor: palette.card, borderColor: palette.border, color: palette.text }]} />
            {([1, 2] as LedId[]).map((id) => {
              const light = editor.lights[id];
              return <View key={id} style={[styles.editorCard, { backgroundColor: palette.card, borderColor: palette.border }]}>
                <View style={styles.switchRow}>
                  <Text style={[styles.editorLedName, { color: palette.text }]}>LED {id}</Text>
                  <Switch value={light.on} onValueChange={(on) => changeLight(id, { on })}
                    trackColor={{ true: '#8E7DEA' }} thumbColor={light.on ? '#6A58D6' : '#D9DDE5'} />
                </View>
                <Text style={[styles.inputLabel, { color: palette.muted }]}>Couleur</Text>
                <View style={styles.paletteRow}>
                  {SCENE_COLORS.map((color) => (
                    <Pressable key={color} accessibilityRole="button" accessibilityLabel={`LED ${id} couleur ${color}`}
                      accessibilityState={{ selected: light.color.toUpperCase() === color }}
                      onPress={() => changeLight(id, { color })}
                      style={[styles.colorBorder, { borderColor: light.color.toUpperCase() === color ? '#7C6DEE' : 'transparent' }]}>
                      <View style={[styles.colorDot, { backgroundColor: color }]} />
                    </Pressable>
                  ))}
                </View>
                <View style={styles.switchRow}>
                  <Text style={[styles.inputLabel, { color: palette.muted }]}>Luminosité</Text>
                  <Text style={[styles.brightnessText, { color: palette.text }]}>{light.brightness} %</Text>
                </View>
                <View style={styles.stepRow}>
                  <Pressable accessibilityRole="button" accessibilityLabel={`Diminuer LED ${id}`}
                    onPress={() => changeLight(id, { brightness: Math.max(0, light.brightness - 5) })}
                    style={[styles.stepButton, { backgroundColor: palette.subtle }]}>
                    <Text style={[styles.stepButtonText, { color: palette.text }]}>−</Text>
                  </Pressable>
                  <View style={[styles.brightnessTrack, { backgroundColor: palette.subtle }]}>
                    <View style={{ height: '100%', width: `${light.brightness}%`, backgroundColor: light.color, borderRadius: 4 }} />
                  </View>
                  <Pressable accessibilityRole="button" accessibilityLabel={`Augmenter LED ${id}`}
                    onPress={() => changeLight(id, { brightness: Math.min(100, light.brightness + 5) })}
                    style={[styles.stepButton, { backgroundColor: palette.subtle }]}>
                    <Text style={[styles.stepButtonText, { color: palette.text }]}>+</Text>
                  </Pressable>
                </View>
              </View>;
            })}
            <Text style={[styles.hint, { color: palette.muted }]}>Enregistrer ne change pas les LED. Le bouton « Appliquer » enverra ensuite les deux commandes MQTT.</Text>
            <View style={styles.editorActions}>
              <Pressable disabled={saving} onPress={() => setEditor(null)} style={[styles.cancelButton, { borderColor: palette.border }]}>
                <Text style={[styles.secondaryActionText, { color: palette.text }]}>Annuler</Text>
              </Pressable>
              <Pressable disabled={saving} onPress={() => { void saveEditor(); }} style={styles.saveButton}>
                <Text style={styles.addButtonText}>{saving ? 'Enregistrement…' : 'Enregistrer'}</Text>
              </Pressable>
            </View>
            {notice?.kind === 'error' && <Text style={styles.dangerText}>{notice.text}</Text>}
          </ScrollView>}
        </SafeAreaView>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  scrollContent: { alignItems: 'center' },
  content: { maxWidth: 760, width: '100%', paddingHorizontal: 20, paddingTop: 24, gap: 14 },
  eyebrow: { fontSize: 11, fontWeight: '800', letterSpacing: 1.5 },
  title: { fontSize: 36, lineHeight: 43, fontWeight: '800' },
  subtitle: { fontSize: 14, marginBottom: 5 },
  statusBox: { borderWidth: 1, borderRadius: 13, padding: 14, flexDirection: 'row', alignItems: 'center', gap: 10 },
  statusDot: { width: 9, height: 9, borderRadius: 5 },
  statusText: { flex: 1, fontSize: 12, lineHeight: 18 },
  notice: { borderWidth: 1, padding: 12, borderRadius: 12 },
  section: { fontSize: 21, fontWeight: '800', marginTop: 8 },
  sceneCard: { borderWidth: 1, borderRadius: 18, padding: 16, gap: 12 },
  sceneTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 10 },
  sceneName: { fontSize: 18, fontWeight: '800' },
  sceneSubtitle: { fontSize: 12, marginTop: 4 },
  activePill: { backgroundColor: '#E8E3FF', paddingVertical: 5, paddingHorizontal: 9, borderRadius: 16 },
  activePillText: { color: '#5942AD', fontSize: 10, fontWeight: '800' },
  lightSummary: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  lightMini: { flexDirection: 'row', padding: 8, borderRadius: 10, alignItems: 'center', gap: 7 },
  dot: { width: 14, height: 14, borderRadius: 8, borderWidth: 1, borderColor: '#C4C6CA' },
  lightMiniText: { fontSize: 12, fontWeight: '600' },
  applyButton: { backgroundColor: '#6E5EE8', borderRadius: 12, paddingVertical: 12, alignItems: 'center' },
  applyText: { color: 'white', fontSize: 13, fontWeight: '800' },
  faded: { opacity: 0.4 },
  editActions: { flexDirection: 'row', gap: 8 },
  secondaryAction: { padding: 10, borderWidth: 1, borderRadius: 10, flex: 1, alignItems: 'center' },
  secondaryActionText: { fontWeight: '700', fontSize: 13 },
  dangerText: { color: '#D46A57', fontSize: 13, lineHeight: 19, fontWeight: '600' },
  confirmBox: { borderRadius: 12, padding: 12, gap: 8 },
  hint: { fontSize: 12, lineHeight: 19 },
  smallButton: { paddingVertical: 8, paddingHorizontal: 10 },
  personalHeader: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 12 },
  smallDescription: { fontSize: 12, marginTop: 4 },
  addButton: { backgroundColor: '#6E5EE8', borderRadius: 10, paddingHorizontal: 14, paddingVertical: 11 },
  addButtonText: { color: 'white', fontSize: 12, fontWeight: '800' },
  emptyBox: { padding: 20, borderWidth: 1, borderRadius: 16, alignItems: 'center' },
  editorContent: { padding: 22, paddingBottom: 55, gap: 14 },
  editorTitle: { fontSize: 24, fontWeight: '800' },
  inputLabel: { fontSize: 13, fontWeight: '700' },
  textInput: { borderWidth: 1, borderRadius: 11, padding: 12, fontSize: 16 },
  editorCard: { borderWidth: 1, borderRadius: 15, padding: 14, gap: 12 },
  switchRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  editorLedName: { fontSize: 18, fontWeight: '800' },
  paletteRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  colorBorder: { borderWidth: 2, padding: 3, borderRadius: 20 },
  colorDot: { width: 27, height: 27, borderRadius: 18, borderWidth: 1, borderColor: '#B9BCC7' },
  brightnessText: { fontSize: 14, fontWeight: '800' },
  stepRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  stepButton: { width: 42, height: 40, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  stepButtonText: { fontSize: 23, lineHeight: 29, fontWeight: '700' },
  brightnessTrack: { height: 8, flex: 1, borderRadius: 5, overflow: 'hidden' },
  editorActions: { flexDirection: 'row', gap: 10, marginTop: 12 },
  cancelButton: { flex: 1, borderRadius: 11, borderWidth: 1, paddingVertical: 15, alignItems: 'center' },
  saveButton: { flex: 1, borderRadius: 11, backgroundColor: '#6E5EE8', paddingVertical: 15, alignItems: 'center' },
});
