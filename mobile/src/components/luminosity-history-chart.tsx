import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View, type LayoutChangeEvent } from 'react-native';
import Svg, { Circle, Line, Path, Text as SvgText } from 'react-native-svg';

import type { LuminosityHistory, LuminosityPoint } from '@/history/history-types';

const HEIGHT = 244;
const LEFT = 43;
const RIGHT = 13;
const TOP = 16;
const BOTTOM = 34;
const PURPLE = '#7E6CED';
const RED = '#EA7668';

function formatTick(t: number, days: boolean): string {
  const date = new Date(t);
  return days
    ? date.toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit' })
    : date.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
}

export function LuminosityHistoryChart({
  history, dark,
}: { history: LuminosityHistory; dark: boolean }) {
  const [width, setWidth] = useState(330);
  const [selectedT, setSelectedT] = useState<number | null>(null);
  const points = history.points;
  const grid = dark ? '#343B4E' : '#E5EAF3';
  const labels = dark ? '#AAB5C7' : '#69758A';
  const plotWidth = Math.max(1, width - LEFT - RIGHT);
  const plotHeight = HEIGHT - TOP - BOTTOM;
  const start = Date.parse(history.from);
  const end = Date.parse(history.to);
  const span = Math.max(1, end - start);
  const maximum = Math.max(100, ...points.map((point) => point.max));
  const yMax = Math.ceil(maximum / 100) * 100;
  const x = (t: number) => LEFT + ((t - start) / span) * plotWidth;
  const y = (lux: number) => TOP + (1 - lux / yMax) * plotHeight;

  const paths = useMemo(() => {
    const segments: string[] = [];
    let segment = '';
    let previous: LuminosityPoint | undefined;
    for (const point of points) {
      const current = `${x(point.t).toFixed(1)} ${y(point.lux).toFixed(1)}`;
      if (!previous || point.t - previous.t > history.stepSeconds * 1000 * 1.6) {
        if (segment) segments.push(segment);
        segment = `M ${current}`;
      } else {
        segment += ` L ${current}`;
      }
      previous = point;
    }
    if (segment) segments.push(segment);
    return segments;
  // Width is necessary because X coordinates depend on the layout.
  }, [points, width, history.stepSeconds, start, span, plotWidth, plotHeight, yMax]);

  const selected = points.find((point) => point.t === selectedT) ?? points[points.length - 1];
  const days = history.range === '7d';
  const onLayout = (event: LayoutChangeEvent) => {
    const next = Math.round(event.nativeEvent.layout.width);
    if (next > 120 && next !== width) setWidth(next);
  };
  const choosePoint = (event: { nativeEvent: { locationX: number } }) => {
    const t = start + (event.nativeEvent.locationX / plotWidth) * span;
    let closest = points[0];
    for (const point of points) {
      if (Math.abs(point.t - t) < Math.abs(closest.t - t)) closest = point;
    }
    if (closest) setSelectedT(closest.t);
  };

  return (
    <View>
      <View style={styles.selection}>
        <View>
          <Text style={[styles.selectionCaption, { color: labels }]}>POINT SÉLECTIONNÉ · APPUIE SUR LA COURBE</Text>
          <Text style={[styles.selectionValue, { color: dark ? '#F5F7FF' : '#172033' }]}>
            {selected ? `${selected.lux.toLocaleString('fr-FR')} lux` : 'Aucune mesure'}
          </Text>
        </View>
        {selected ? (
          <View style={styles.selectionRight}>
            <Text style={[styles.selectionTime, { color: labels }]}>
              {new Date(selected.t).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}
            </Text>
            <Text style={{ color: selected.alert ? RED : '#31A681', fontSize: 12, fontWeight: '700' }}>
              {selected.alert ? 'Alerte sur cet intervalle' : 'Pas d’alerte sur cet intervalle'}
            </Text>
          </View>
        ) : null}
      </View>

      <View style={{ width: '100%', height: HEIGHT }} onLayout={onLayout}>
        <Svg width={width} height={HEIGHT}>
          {[0, 0.25, 0.5, 0.75, 1].map((fraction) => {
            const yy = TOP + fraction * plotHeight;
            return (
              <Line key={`grid-${fraction}`} x1={LEFT} x2={width - RIGHT} y1={yy} y2={yy} stroke={grid} strokeWidth={1} strokeDasharray={fraction === 1 ? undefined : '3 5'} />
            );
          })}
          {[0, 0.25, 0.5, 0.75, 1].map((fraction) => (
            <SvgText key={`y-${fraction}`} x={LEFT - 9} y={TOP + fraction * plotHeight + 4} fontSize={10} textAnchor="end" fill={labels}>
              {Math.round(yMax * (1 - fraction))}
            </SvgText>
          ))}
          {[0, 0.5, 1].map((fraction) => (
            <SvgText key={`x-${fraction}`} x={LEFT + fraction * plotWidth} y={HEIGHT - 8} fontSize={10} textAnchor={fraction === 0 ? 'start' : fraction === 1 ? 'end' : 'middle'} fill={labels}>
              {formatTick(start + fraction * span, days)}
            </SvgText>
          ))}
          {paths.map((path, index) => (
            <Path key={`line-${index}`} d={path} fill="none" stroke={PURPLE} strokeWidth={2.8} strokeLinecap="round" strokeLinejoin="round" />
          ))}
          {points.filter((point, index) => point.alert && index % 2 === 0).map((point) => (
            <Circle key={`alert-${point.t}`} cx={x(point.t)} cy={y(point.lux)} r={2.7} fill={RED} />
          ))}
          {selected ? (
            <>
              <Line x1={x(selected.t)} x2={x(selected.t)} y1={TOP} y2={TOP + plotHeight} stroke={PURPLE} strokeDasharray="4 5" opacity={0.65} />
              <Circle cx={x(selected.t)} cy={y(selected.lux)} r={5.5} fill={dark ? '#1B2030' : '#FFFFFF'} stroke={PURPLE} strokeWidth={2.7} />
            </>
          ) : null}
        </Svg>
        {points.length > 0 ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Sélectionner un point de la courbe de luminosité"
            onPress={choosePoint}
            style={{ position: 'absolute', top: TOP, bottom: BOTTOM, left: LEFT, right: RIGHT }}
          />
        ) : null}
      </View>
      <View style={styles.legend}>
        <View style={[styles.legendDash, { backgroundColor: PURPLE }]} />
        <Text style={[styles.legendText, { color: labels }]}>Luminosité moyenne</Text>
        <View style={[styles.legendDot, { backgroundColor: RED }]} />
        <Text style={[styles.legendText, { color: labels }]}>Alerte</Text>
      </View>
      <Text style={[styles.hint, { color: labels }]}>Les interruptions de courbe représentent des périodes sans mesure, jamais des valeurs nulles.</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  selection: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 8 },
  selectionCaption: { fontSize: 9, fontWeight: '800', letterSpacing: 0.8 },
  selectionValue: { fontSize: 24, fontWeight: '800', marginTop: 4 },
  selectionRight: { flex: 1, alignItems: 'flex-end', gap: 4 },
  selectionTime: { fontSize: 11, fontWeight: '600' },
  legend: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', flexWrap: 'wrap', gap: 7 },
  legendDash: { width: 20, height: 3, borderRadius: 2 },
  legendDot: { width: 8, height: 8, borderRadius: 4, marginLeft: 10 },
  legendText: { fontSize: 11, fontWeight: '600' },
  hint: { fontSize: 11, textAlign: 'center', lineHeight: 16, marginTop: 12 },
});
