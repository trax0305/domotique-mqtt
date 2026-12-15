import { useEffect, useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View, useColorScheme } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { BottomTabInset } from '@/constants/theme';
import { useMqtt } from '@/mqtt/mqtt-context';

const MEASUREMENT_MAX_AGE_MS = 15000;

function parseLux(text: string): number | null {
  const trimmed = text.trim();
  // Saisie en français (virgule) ou en anglais (point), 2 décimales au maximum.
  if (!/^\d+(?:[.,]\d{1,2})?$/.test(trimmed)) return null;
  const value = Number(trimmed.replace(',', '.'));
  return Number.isFinite(value) && value >= 0 ? value : null;
}

export default function CapteursScreen() {
  const mqtt = useMqtt();
  const { measurement, lastAlert, thresholdLux, thresholdPending, thresholdError,
    setAlertThreshold, canConfigureThreshold, connection, deviceOnline } = mqtt;
  const dark = useColorScheme() === 'dark';
  const [now, setNow] = useState(Date.now());
  const [thresholdDraft, setThresholdDraft] = useState('');

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 3000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    if (thresholdLux !== null) setThresholdDraft(String(thresholdLux));
    else setThresholdDraft('');
  }, [thresholdLux]);

  const online = connection === 'connected' && deviceOnline === true;
  const ageMs = measurement ? Math.max(0, now - measurement.receivedAt) : null;
  const fresh = !!measurement && online && ageMs !== null && ageMs <= MEASUREMENT_MAX_AGE_MS;
  const luxDraftValue = useMemo(() => parseLux(thresholdDraft), [thresholdDraft]);
  const edited = thresholdLux !== null && luxDraftValue !== null && luxDraftValue !== thresholdLux;
  const canSave = canConfigureThreshold && thresholdPending === null && edited;

  const palette = {
    background: dark ? '#101521' : '#F6F8FC',
    text: dark ? '#F6F7FB' : '#182033',
    muted: dark ? '#ADB7C9' : '#667085',
    card: dark ? '#1B2030' : '#FFFFFF',
    border: dark ? '#32384D' : '#E5E9F2',
    input: dark ? '#151B28' : '#F7F9FD',
    inactive: dark ? '#444D61' : '#BDC3D0',
  };
  const alertTone = !fresh ? (dark ? '#A7B0C1' : '#68758B')
    : measurement!.alertActive ? '#E46B5B' : '#2B9B74';
  const alertText = !measurement
    ? 'Aucune mesure reçue : attendre Wokwi.'
    : !fresh ? 'Mesure ancienne ou objet déconnecté : état actuel inconnu.'
    : measurement.alertActive ? 'Alerte : luminosité trop faible.'
    : 'Luminosité suffisante : aucune alerte active.';

  const connectionText = connection !== 'connected' ? `MQTT : ${connection}`
    : deviceOnline === true ? 'ESP32 : en ligne (dernier message reçu)'
    : deviceOnline === false ? 'ESP32 : hors ligne' : 'ESP32 : état inconnu';

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: palette.background }} edges={['top']}>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.scrollContent}>
        <View style={styles.content}>
          <Text style={[styles.eyebrow, { color: palette.muted }]}>ENVIRONNEMENT</Text>
          <Text style={[styles.title, { color: palette.text }]}>Capteurs</Text>
          <Text style={[styles.description, { color: palette.muted }]}>Luminosité et alertes de ton ESP32</Text>

          <View style={[styles.card, { backgroundColor: palette.card, borderColor: palette.border }]}>
            <View style={styles.headerRow}>
              <Text style={[styles.label, { color: palette.muted }]}>LUMINOSITÉ AMBIANTE</Text>
              <View style={[styles.statusPill, { backgroundColor: fresh ? (dark ? '#173F36' : '#E0F5EA') : palette.input }]}>
                <Text style={{ color: fresh ? (dark ? '#8DE7BF' : '#217C56') : palette.muted, fontSize: 11, fontWeight: '700' }}>
                  {fresh ? 'EN DIRECT' : measurement ? 'ANCIENNE' : 'EN ATTENTE'}
                </Text>
              </View>
            </View>
            <Text style={[styles.measure, { color: palette.text }]}>
              {measurement ? measurement.lux.toFixed(1) : '—'} <Text style={[styles.unit, { color: palette.muted }]}>lux</Text>
            </Text>
            <Text style={[styles.helper, { color: palette.muted }]}>
              {measurement
                ? `Dernière réception : ${new Date(measurement.receivedAt).toLocaleTimeString('fr-FR')}`
                : 'En attente de la première mesure MQTT.'}
            </Text>
            {!fresh && measurement ? (
              <Text style={[styles.helper, { color: '#C68B3B' }]}>
                Ce chiffre est la dernière mesure connue, pas une mesure en temps réel.
              </Text>
            ) : null}
          </View>

          <View style={[styles.card, { backgroundColor: palette.card, borderColor: palette.border }]}>
            <View style={styles.headerRow}>
              <Text style={[styles.cardTitle, { color: palette.text }]}>Alertes</Text>
              <View style={[styles.alertDot, { backgroundColor: alertTone }]} />
            </View>
            <Text style={[styles.alertText, { color: alertTone }]}>{alertText}</Text>
            {lastAlert ? (
              <View style={[styles.subsection, { borderTopColor: palette.border }]}>
                <Text style={[styles.helper, { color: palette.muted }]}>
                  Dernière transition : {lastAlert.active ? 'entrée en alerte' : 'retour à la normale'}
                  {' · '}{new Date(lastAlert.receivedAt).toLocaleTimeString('fr-FR')}
                </Text>
                <Text style={[styles.helper, { color: palette.muted }]}>
                  Mesure : {lastAlert.lux} lux · seuil lors de l'événement : {lastAlert.thresholdLux} lux
                </Text>
              </View>
            ) : (
              <Text style={[styles.helper, { color: palette.muted }]}>
                Les transitions sont envoyées par Wokwi au franchissement du seuil.
              </Text>
            )}
          </View>

          <View style={[styles.card, { backgroundColor: palette.card, borderColor: palette.border }]}>
            <Text style={[styles.cardTitle, { color: palette.text }]}>Seuil d'alerte</Text>
            <Text style={[styles.helper, { color: palette.muted }]}>
              Valeur confirmée par Wokwi : {thresholdLux !== null ? `${thresholdLux} lux` : 'en attente de /config/state'}.
            </Text>
            <Text style={[styles.helper, { color: palette.muted }]}>
              L'alerte apparaît sous le seuil et se termine avec une marge de 10 lux (hystérésis).
            </Text>
            <Text style={[styles.fieldLabel, { color: palette.text }]}>Nouveau seuil (lux)</Text>
            <View style={styles.editRow}>
              <TextInput
                accessibilityLabel="Nouveau seuil d'alerte en lux"
                value={thresholdDraft}
                onChangeText={setThresholdDraft}
                keyboardType="decimal-pad"
                maxLength={12}
                placeholder="Ex. 200"
                placeholderTextColor={palette.muted}
                selectionColor="#8073E8"
                style={[styles.input, { backgroundColor: palette.input, color: palette.text, borderColor: palette.border }]}
              />
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Enregistrer le seuil d'alerte"
                disabled={!canSave}
                onPress={() => { if (luxDraftValue !== null) setAlertThreshold(luxDraftValue); }}
                style={({ pressed }) => [styles.saveButton, { backgroundColor: canSave ? '#6E5EE8' : palette.inactive }, pressed && canSave ? styles.pressed : null]}>
                <Text style={styles.saveButtonText}>{thresholdPending !== null ? 'En cours…' : 'Enregistrer'}</Text>
              </Pressable>
            </View>
            {thresholdDraft.trim() !== '' && luxDraftValue === null ? (
              <Text style={styles.error}>Entre un nombre positif ou nul (2 décimales maximum).</Text>
            ) : null}
            {thresholdPending !== null ? (
              <Text style={[styles.helper, { color: '#C68B3B' }]}>
                Seuil demandé : {thresholdPending} lux. Attente de la confirmation /config/state…
              </Text>
            ) : null}
            {thresholdError ? <Text style={styles.error}>{thresholdError}</Text> : null}
            {!canConfigureThreshold ? (
              <Text style={[styles.helper, { color: palette.muted }]}>
                La modification nécessite MQTT connecté, Wokwi en ligne et un seuil initial confirmé.
              </Text>
            ) : null}
          </View>

          <View style={[styles.footerCard, { backgroundColor: palette.card, borderColor: palette.border }]}>
            <Text style={[styles.helper, { color: palette.muted }]}>{connectionText}</Text>
            <Text style={[styles.helper, { color: palette.muted }]}>
              Les valeurs sont simulées dans Wokwi ; une mesure affichée n'est pas une valeur de capteur physique calibré.
            </Text>
          </View>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  scrollContent: { alignItems: 'center', paddingBottom: BottomTabInset + 36 },
  content: { maxWidth: 760, width: '100%', paddingHorizontal: 20, paddingTop: 28, gap: 16 },
  eyebrow: { fontSize: 11, fontWeight: '800', letterSpacing: 1.5 },
  title: { fontSize: 36, fontWeight: '800', marginTop: -6 },
  description: { fontSize: 14, marginTop: -10, marginBottom: 10 },
  card: { borderWidth: 1, borderRadius: 20, padding: 20, gap: 10 },
  headerRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 10 },
  label: { fontSize: 11, fontWeight: '800', letterSpacing: 0.8, flexShrink: 1 },
  statusPill: { borderRadius: 30, paddingHorizontal: 10, paddingVertical: 6 },
  measure: { fontSize: 46, fontWeight: '800' },
  unit: { fontSize: 16, fontWeight: '500' },
  helper: { fontSize: 13, lineHeight: 20 },
  cardTitle: { fontSize: 19, fontWeight: '800' },
  alertText: { fontSize: 15, fontWeight: '700', lineHeight: 22 },
  alertDot: { width: 10, height: 10, borderRadius: 5 },
  subsection: { borderTopWidth: 1, paddingTop: 9, gap: 4, marginTop: 4 },
  fieldLabel: { fontSize: 13, fontWeight: '700', marginTop: 6 },
  editRow: { flexDirection: 'row', gap: 10, alignItems: 'stretch' },
  input: { flex: 1, minWidth: 0, borderWidth: 1, borderRadius: 12, paddingVertical: 12, paddingHorizontal: 13, fontSize: 16 },
  saveButton: { borderRadius: 12, justifyContent: 'center', alignItems: 'center', paddingHorizontal: 16, minWidth: 112 },
  saveButtonText: { color: '#FFFFFF', fontSize: 12, fontWeight: '800' },
  pressed: { opacity: 0.75 },
  error: { color: '#DC6658', fontSize: 12, lineHeight: 18 },
  footerCard: { borderWidth: 1, borderRadius: 14, padding: 14, gap: 6 },
});
