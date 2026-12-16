import { Pressable, ScrollView, StyleSheet, Switch, Text, View, useColorScheme } from 'react-native';

import { useAutomation } from '@/automation/automation-context';
import { useMqtt } from '@/mqtt/mqtt-context';
import type { LightingScene } from '@/scenes/scenes';

export function AutomationCard({ scenes }: { scenes: LightingScene[] }) {
  const dark = useColorScheme() === 'dark';
  const automation = useAutomation();
  const mqtt = useMqtt();
  const colors = {
    background: dark ? '#1B2030' : '#FFFFFF',
    border: dark ? '#32384D' : '#E5E9F2',
    text: dark ? '#F6F7FB' : '#182033',
    muted: dark ? '#ADB7C9' : '#68758B',
    chip: dark ? '#30384D' : '#EEF1F7',
  };
  const selected = scenes.find((scene) => scene.id === automation.sceneId);
  const available = mqtt.canControl && mqtt.knownLedIds[1] && mqtt.knownLedIds[2];
  const notEditable = !automation.ready || automation.running;
  return (
    <View style={[styles.card, { backgroundColor: colors.background, borderColor: colors.border }]}>
      <View style={styles.heading}>
        <View style={styles.titleArea}>
          <Text style={[styles.title, { color: colors.text }]}>Éclairage automatique</Text>
          <Text style={[styles.description, { color: colors.muted }]}>Activer un scénario à la prochaine entrée en alerte de faible luminosité.</Text>
        </View>
        <Switch
          accessibilityLabel="Activer l'éclairage automatique"
          value={automation.enabled}
          disabled={notEditable}
          onValueChange={(enabled) => { void automation.setEnabled(enabled); }}
          trackColor={{ true: '#8E7DEA' }}
          thumbColor={automation.enabled ? '#6A58D6' : '#D9DDE5'}
        />
      </View>

      <Text style={[styles.smallTitle, { color: colors.text }]}>Scénario à déclencher</Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
        {scenes.map((scene) => {
          const isSelected = scene.id === automation.sceneId;
          return (
            <Pressable key={scene.id}
              accessibilityRole="button"
              accessibilityLabel={`Automatisation avec ${scene.name}`}
              accessibilityState={{ selected: isSelected, disabled: notEditable }}
              disabled={notEditable}
              onPress={() => { void automation.selectScene(scene.id); }}
              style={[styles.chip, { backgroundColor: isSelected ? '#6E5EE8' : colors.chip }, notEditable && styles.disabled]}>
              <Text style={[styles.chipText, { color: isSelected ? '#FFFFFF' : colors.text }]}>{scene.name}</Text>
            </Pressable>
          );
        })}
      </ScrollView>
      <Text style={[styles.detail, { color: colors.muted }]}>
        Sélection : {selected?.name ?? 'scénario introuvable'}
        {' · '}Seuil Wokwi : {mqtt.thresholdLux === null ? 'non reçu' : `${mqtt.thresholdLux} lux`}
      </Text>
      <Text style={[styles.status, { color: automation.running ? '#C68B3B' : automation.enabled ? '#2B9B74' : colors.muted }]}>
        {!automation.ready ? 'Chargement des réglages…' : automation.running ? 'Application automatique en cours…' :
          !automation.enabled ? 'Mode automatique désactivé' :
          !automation.foreground ? 'En pause : application en arrière-plan' :
          !available ? 'En attente de la connexion MQTT et de Wokwi' : 'Actif : attend le prochain franchissement du seuil'}
      </Text>
      {automation.lastTriggered && (
        <Text style={[styles.detail, { color: colors.muted }]}>
          Dernière activation cette session : « {automation.lastTriggered.sceneName} » à{' '}
          {new Date(automation.lastTriggered.at).toLocaleTimeString('fr-FR')}.
        </Text>
      )}
      {automation.notice && (
        <View style={[styles.notice, { borderColor: automation.notice.kind === 'error' ? '#D46A57' : colors.border }]}>
          <Text style={[styles.detail, { color: automation.notice.kind === 'error' ? '#D46A57' : colors.text }]}>
            {automation.notice.text}
          </Text>
        </View>
      )}
      <Text style={[styles.hint, { color: colors.muted }]}>
        Les alertes proviennent de Wokwi (seuil et hystérésis). Un seul déclenchement par nouvelle entrée en alerte,
        avec 30 s de protection entre deux tentatives. Une commande manuelle désactive l'automatisation.
        Aucun changement automatique lors du retour à la normale.
      </Text>
      <Text style={[styles.hint, { color: colors.muted }]}>
        Cette V1 ne fonctionne que lorsque l'application Expo Go est ouverte au premier plan et connectée.
        Pour automatiser téléphone fermé, il faudra déplacer la règle vers AWS ou l'ESP32.
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderWidth: 1, borderRadius: 18, padding: 16, gap: 12 },
  heading: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  titleArea: { flex: 1, gap: 5 },
  title: { fontSize: 18, fontWeight: '800' },
  description: { fontSize: 12, lineHeight: 18 },
  smallTitle: { fontSize: 13, fontWeight: '700' },
  chips: { gap: 8, paddingRight: 4 },
  chip: { paddingVertical: 9, paddingHorizontal: 13, borderRadius: 12 },
  chipText: { fontSize: 12, fontWeight: '700' },
  detail: { fontSize: 12, lineHeight: 18 },
  status: { fontSize: 12, fontWeight: '700' },
  notice: { borderRadius: 10, borderWidth: 1, padding: 11 },
  hint: { fontSize: 11, lineHeight: 17 },
  disabled: { opacity: 0.6 },
});
