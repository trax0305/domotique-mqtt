import { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View, useColorScheme } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { LuminosityHistoryChart } from '@/components/luminosity-history-chart';
import { BottomTabInset } from '@/constants/theme';
import { loadDemoHistory } from '@/history/mock-history';
import { HISTORY_RANGES, type HistoryRange, type LuminosityHistory } from '@/history/history-types';

type Result = { status: 'loading'; data: null; error: null } |
  { status: 'ready'; data: LuminosityHistory; error: null } |
  { status: 'error'; data: null; error: string };

const RANGE_LABELS: Record<HistoryRange, string> = {
  '1h': '1 h', '6h': '6 h', '24h': '24 h', '7d': '7 j',
};

function formatLux(value: number | null): string {
  return value === null ? '—' : `${value.toLocaleString('fr-FR', { maximumFractionDigits: 1 })} lux`;
}

export default function HistoryScreen() {
  const dark = useColorScheme() === 'dark';
  const [range, setRange] = useState<HistoryRange>('24h');
  const [refresh, setRefresh] = useState(0);
  const [result, setResult] = useState<Result>({ status: 'loading', data: null, error: null });

  const palette = {
    background: dark ? '#101521' : '#F6F8FC',
    text: dark ? '#F6F7FB' : '#182033',
    muted: dark ? '#ADB7C9' : '#667085',
    card: dark ? '#1B2030' : '#FFFFFF',
    border: dark ? '#32384D' : '#E5E9F2',
    chip: dark ? '#30384D' : '#EEF1F7',
  };

  useEffect(() => {
    let cancelled = false;
    setResult({ status: 'loading', data: null, error: null });
    // Source démo uniquement : l'URL de la Lambda n'a pas encore été déployée.
    void loadDemoHistory(range)
      .then((data) => {
        if (!cancelled) setResult({ status: 'ready', data, error: null });
      })
      .catch(() => {
        if (!cancelled) setResult({ status: 'error', data: null, error: 'Historique de démonstration indisponible.' });
      });
    return () => { cancelled = true; };
  }, [range, refresh]);

  const data = result.status === 'ready' ? result.data : null;
  const stats = useMemo(() => {
    const points = data?.points ?? [];
    if (!points.length) return { mean: null, min: null, max: null, alerts: 0 };
    return {
      mean: points.reduce((sum, point) => sum + point.lux, 0) / points.length,
      min: Math.min(...points.map((point) => point.min)),
      max: Math.max(...points.map((point) => point.max)),
      alerts: points.filter((point) => point.alert).length,
    };
  }, [data]);

  const retry = useCallback(() => setRefresh((old) => old + 1), []);

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: palette.background }} edges={['top']}>
      <ScrollView contentContainerStyle={styles.scrollContent}>
        <View style={styles.content}>
          <Text style={[styles.eyebrow, { color: palette.muted }]}>SUIVI DE LA MAISON</Text>
          <Text style={[styles.title, { color: palette.text }]}>Historique</Text>
          <Text style={[styles.description, { color: palette.muted }]}>Évolution de la luminosité ambiante</Text>

          <View style={styles.demoNotice}>
            <Text style={styles.demoTitle}>DONNÉES DE DÉMONSTRATION</Text>
            <Text style={styles.demoText}>
              Ces mesures sont fictives. Elles ne proviennent ni du capteur Wokwi ni d'InfluxDB.
              La connexion à l'API AWS sera ajoutée après son déploiement.
            </Text>
          </View>

          <View style={[styles.card, { backgroundColor: palette.card, borderColor: palette.border }]}>
            <View style={styles.rowBetween}>
              <Text style={[styles.cardTitle, { color: palette.text }]}>Luminosité (lux)</Text>
              <Pressable accessibilityRole="button" accessibilityLabel="Actualiser l'historique de démonstration" onPress={retry} style={styles.refreshButton}>
                <Text style={styles.refreshText}>Actualiser</Text>
              </Pressable>
            </View>
            <View style={styles.rangeRow}>
              {HISTORY_RANGES.map((item) => {
                const selected = range === item;
                return (
                  <Pressable key={item} accessibilityRole="button" accessibilityLabel={`Afficher ${RANGE_LABELS[item]}`} accessibilityState={{ selected }}
                    onPress={() => setRange(item)}
                    style={[styles.rangeButton, { backgroundColor: selected ? '#6E5EE8' : palette.chip }]}>
                    <Text style={[styles.rangeText, { color: selected ? '#FFFFFF' : palette.text }]}>{RANGE_LABELS[item]}</Text>
                  </Pressable>
                );
              })}
            </View>

            {result.status === 'loading' ? (
              <View style={styles.center}><ActivityIndicator color="#7E6CED" /><Text style={[styles.helper, { color: palette.muted }]}>Chargement de la démonstration…</Text></View>
            ) : result.status === 'error' ? (
              <View style={styles.center}>
                <Text style={styles.error}>{result.error}</Text>
                <Pressable onPress={retry} style={styles.retryButton}><Text style={styles.retryText}>Réessayer</Text></Pressable>
              </View>
            ) : data && data.points.length > 0 ? (
              <LuminosityHistoryChart key={range} history={data} dark={dark} />
            ) : (
              <View style={styles.center}><Text style={[styles.helper, { color: palette.muted }]}>Aucune mesure sur cette période.</Text></View>
            )}
          </View>

          <View style={styles.statGrid}>
            {[
              { label: 'MOYENNE', value: formatLux(stats.mean), highlight: '#7E6CED' },
              { label: 'MINIMUM', value: formatLux(stats.min), highlight: '#2C9FB9' },
              { label: 'MAXIMUM', value: formatLux(stats.max), highlight: '#E79E43' },
              { label: 'INTERVALLES EN ALERTE', value: String(stats.alerts), highlight: '#D46F63' },
            ].map((item) => (
              <View key={item.label} style={[styles.statCard, { backgroundColor: palette.card, borderColor: palette.border }]}>
                <Text style={[styles.statLabel, { color: palette.muted }]}>{item.label}</Text>
                <Text style={[styles.statValue, { color: item.highlight }]}>{item.value}</Text>
              </View>
            ))}
          </View>

          <View style={[styles.card, { backgroundColor: palette.card, borderColor: palette.border }]}>
            <Text style={[styles.cardTitle, { color: palette.text }]}>À propos des données</Text>
            <Text style={[styles.helper, { color: palette.muted }]}>Objet prévu : esp32-01 · Source actuelle : démonstration.</Text>
            <Text style={[styles.helper, { color: palette.muted }]}>La future API renverra les moyennes, minima et maxima par intervalle, avec les périodes sans mesure laissées vides et les alertes signalées.</Text>
            <Text style={[styles.helper, { color: palette.muted }]}>Les mesures réelles seront conservées jusqu'à 30 jours dans InfluxDB. La période « 7 j » sera alors disponible sans changer l'interface.</Text>
          </View>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  scrollContent: { alignItems: 'center', paddingBottom: BottomTabInset + 35 },
  content: { maxWidth: 760, width: '100%', paddingHorizontal: 20, paddingTop: 28, gap: 16 },
  eyebrow: { fontSize: 11, fontWeight: '800', letterSpacing: 1.5 },
  title: { fontSize: 36, fontWeight: '800', marginTop: -6 },
  description: { fontSize: 14, marginTop: -10, marginBottom: 5 },
  demoNotice: { padding: 14, borderRadius: 14, backgroundColor: '#FFF1D8', borderWidth: 1, borderColor: '#F3D69A', gap: 5 },
  demoTitle: { fontSize: 11, fontWeight: '900', letterSpacing: 1, color: '#805112' },
  demoText: { fontSize: 12, lineHeight: 18, color: '#765222' },
  card: { borderWidth: 1, borderRadius: 18, padding: 16, gap: 14 },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  cardTitle: { fontSize: 18, fontWeight: '800', flexShrink: 1 },
  refreshButton: { backgroundColor: '#EEEAFE', paddingHorizontal: 12, paddingVertical: 9, borderRadius: 10 },
  refreshText: { color: '#6654C5', fontWeight: '800', fontSize: 12 },
  rangeRow: { flexDirection: 'row', gap: 7 },
  rangeButton: { flex: 1, paddingVertical: 11, alignItems: 'center', borderRadius: 10 },
  rangeText: { fontSize: 13, fontWeight: '800' },
  center: { alignItems: 'center', justifyContent: 'center', gap: 10, paddingVertical: 55 },
  helper: { fontSize: 12, lineHeight: 20 },
  error: { fontSize: 13, lineHeight: 20, color: '#D46A57' },
  retryButton: { backgroundColor: '#6E5EE8', borderRadius: 10, padding: 10 },
  retryText: { fontSize: 12, color: '#FFFFFF', fontWeight: '700' },
  statGrid: { flexDirection: 'row', gap: 10, flexWrap: 'wrap' },
  statCard: { flexBasis: '47%', flexGrow: 1, borderWidth: 1, borderRadius: 14, padding: 14, gap: 8 },
  statLabel: { fontSize: 10, letterSpacing: 0.5, fontWeight: '800' },
  statValue: { fontSize: 21, fontWeight: '800' },
});
