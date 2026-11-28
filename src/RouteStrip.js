import { useEffect, useRef, useState } from 'react';
import { View, StyleSheet, Animated, Easing, Platform } from 'react-native';
import { Text } from './AppText';
import Svg, { Rect, Circle, Line } from 'react-native-svg';
import { DWELL_CROWDED_SEC } from './config';
import { mmss } from './time';
import { C } from './theme';

const MAX_FRAC = 0.85; // 다음 정류장 도착이 확인되기 전엔 구간의 85%까지만 가요
const MAX_SPEED = 0.05; // 예측 속도 상한: 20초에 정류장 하나
const EXTRAPOLATE_SECS = 45; // 새 위치가 안 오면 최대 45초까지만 예측해서 가요
const STOP_PAUSE_MS = 10000; // 정류장 도착이 확인되면 10초는 그 자리에 있어요 (승하차)

const PAD = 14; // 양 끝 정류장 점이 카드 가장자리에서 떨어진 거리
const CY = 16; // 노선(가로 선)의 세로 위치
const BUS = 22; // 버스 원 지름
const LINE_COLOR = '#5A3A12';

/** 버스 GPS가 정류장 a → b 구간에서 얼마나 왔는지 (0~1, 직선에 투영) */
function segFrac(a, b, p) {
  if (!a || !b || !p?.lat || !p?.lng || !a.lat || !b.lat) return 0;
  const k = Math.cos((a.lat * Math.PI) / 180);
  const bx = (b.lng - a.lng) * k;
  const by = b.lat - a.lat;
  const px = (p.lng - a.lng) * k;
  const py = p.lat - a.lat;
  const len2 = bx * bx + by * by;
  if (!len2) return 0;
  return Math.min(1, Math.max(0, (px * bx + py * by) / len2));
}

/** 내 정류장 직전 몇 정거장을 가로 한 줄로 그리고(왼쪽 = 먼 정류장 → 오른쪽 = 내 정류장), 버스 아이콘이 실제 위치에 맞춰 움직여요. */
export default function RouteStrip({ stops, stopOrd, altOrd, locations, dwellFor, stallFor, before = 5 }) {
  const [w, setW] = useState(0);
  const from = Math.min(stopOrd - before, (altOrd ?? stopOrd) - 2);
  const shown = stops.filter((s) => s.ord >= from && s.ord <= stopOrd);
  if (!shown.length) return <Text style={styles.empty}>정류장 정보를 불러오는 중…</Text>;
  // 위 목록보다 멀리 있는 버스 (가까운 순)
  const far = locations.filter((b) => b.ord < from).sort((a, b) => b.ord - a.ord);

  // 비교 정류장(단국대학교)에 버스가 평소보다 오래 머무는 중이면: 사람이 많이 타는 중일 수 있어요
  // dwellFor는 지금 단국대학교 앞에 머무는 버스만 값을 줘요 (GPS 기준이라 TAGO 순번으로 거르지 않아요)
  const altDwell =
    altOrd != null && dwellFor ? Math.max(-1, ...locations.map((b) => dwellFor(b.vehicle) ?? -1)) : -1;
  const altCrowded = altDwell >= DWELL_CROWDED_SEC;

  const step = shown.length > 1 ? (w - PAD * 2) / (shown.length - 1) : 0;
  const xAt = (i) => PAD + i * step;

  // 목록 안에 있는 버스: 마지막으로 도착한 정류장 + 다음 정류장까지 간 비율
  const markers = locations
    .map((b) => {
      const idx = shown.findIndex((s) => s.ord === b.ord);
      if (idx < 0) return null;
      const next = b.ord < stopOrd ? stops.find((s) => s.ord === b.ord + 1) : null;
      const frac = next ? Math.min(MAX_FRAC, segFrac(shown[idx], next, b)) : 0;
      const stall = stallFor ? stallFor(b.vehicle) : null;
      const dwell = altOrd != null && dwellFor ? dwellFor(b.vehicle) : null;
      const tone = stall ? C.red : dwell != null && dwell >= DWELL_CROWDED_SEC ? C.purple : C.blue;
      return { key: b.vehicle || `bus-${b.ord}`, ord: b.ord, base: xAt(idx), frac, tone, hasNext: !!next };
    })
    .filter(Boolean);

  // 11/28: 긴 정류장 이름은 뜻이 끊기지 않는 곳에서 줄을 바꿔요 (사용자 지정, TAGO 이름 그대로 키)
  const BREAKS = {
    '나은필병원(대림한숲아파트)': '나은필병원\n(대림한숲아파트)',
    방죽안오거리: '방죽안\n오거리',
    '이안이파트 코아루아파트': '이안이파트\n코아루아파트',
    '포레나신부 힐스테이트': '포레나신부\n힐스테이트',
    '힐스테이트 포레나신부': '힐스테이트\n포레나신부',
    북일고북일여고: '북일고\n북일여고',
  };
  // 11/28: 이름이 옆 정류장 이름과 겹치던 것 → 각 이름은 '양옆 정류장과의 중간 지점' 사이 칸 안에서만 (좁으면 줄바꿈)
  //   (예전엔 칸 너비가 간격보다 넓고, 끝 칸은 화면 안으로 밀리면서 옆 칸을 덮었어요)
  const GAP = 2;
  const slot = (x) => {
    const l = Math.max(0, x - step / 2) + GAP;
    const r = Math.min(w, x + step / 2) - GAP;
    return { left: l, width: Math.max(0, r - l) };
  };
  return (
    <View>
      {far.length > 0 && (
        <Text style={styles.far}>더 멀리: {far.map((b) => `${stopOrd - b.ord}정거장 전`).join(' · ')}</Text>
      )}
      <View style={styles.strip} onLayout={(e) => setW(e.nativeEvent.layout.width)}>
        {w > 0 && (
          <>
            <Svg width={w} height={CY * 2} style={styles.lineLayer} pointerEvents="none">
              <Line
                x1={xAt(0)}
                y1={CY}
                x2={xAt(shown.length - 1)}
                y2={CY}
                stroke={LINE_COLOR}
                strokeWidth={2}
                strokeDasharray="4 4"
              />
            </Svg>
            {shown.map((s, i) => {
              const isTarget = s.ord === stopOrd;
              const isAlt = s.ord === altOrd && altCrowded; // 붐빌 가능성이 있을 때만 강조
              const x = xAt(i);
              return (
                <View key={s.id + s.ord}>
                  <View style={[styles.dot, isAlt && styles.dotAlt, isTarget && styles.dotTarget, dotPos(x, isTarget)]} />
                  <Text
                    style={[styles.name, slot(x), isAlt && styles.nameAlt, isTarget && styles.nameTarget]}
                    numberOfLines={isTarget ? 4 : 3}
                  >
                    {BREAKS[s.name] ?? s.name}
                    {isTarget ? '\n· 내 정류장' : ''}
                  </Text>
                </View>
              );
            })}
            {markers.map((m) => (
              <BusMarker key={m.key} ord={m.ord} base={m.base} seg={step} frac={m.frac} tone={m.tone} hasNext={m.hasNext} />
            ))}
          </>
        )}
      </View>
      {altCrowded && (
        <Text style={styles.altNote} numberOfLines={1}>
          {shown.find((s) => s.ord === altOrd)?.name}: {mmss(altDwell)}째 머무는 중 · 사람이 많이 타는 것 같아요
        </Text>
      )}
    </View>
  );
}

/** 점을 x 위치(가운데 기준)에 놓는 스타일 */
function dotPos(x, isTarget) {
  const size = isTarget ? 20 : 8;
  return { left: x - size / 2, top: CY - size / 2 };
}

/**
 * 새 위치가 들어오면 부드럽게 옮기고, 다음 위치가 올 때까지 직전 속도로 조금씩 계속 가요.
 * - 같은 정류장 구간에서는 뒤로 가지 않아요 (GPS 흔들림·예측이 앞서간 경우)
 * - 다음 정류장 도착이 확인되기 전엔 구간의 MAX_FRAC까지만 가요
 * - 다음 정류장 도착이 확인되면 그 정류장 위치로 바로 옮겨요
 * base: 지금 정류장의 x(px), seg: 정류장 한 칸의 길이(px)
 */
function BusMarker({ ord, base, seg, frac, tone, hasNext }) {
  const [x] = useState(() => new Animated.Value(base + frac * seg));
  const mem = useRef(null); // { ord, obsFrac, obsT, v(구간 비율/초) }
  useEffect(() => {
    const now = Date.now();
    const prev = mem.current;
    let v = prev?.v ?? 0;
    const changed = !prev || prev.ord !== ord || prev.obsFrac !== frac;
    if (prev && changed) {
      // 직전 관측 → 지금 관측 사이 이동량으로 속도 추정 (구간이 바뀌었으면 정류장 하나 = 1)
      const moved = ord - prev.ord + frac - prev.obsFrac;
      const dt = (now - prev.obsT) / 1000;
      if (moved > 0 && dt > 3) v = Math.min(MAX_SPEED, moved / dt);
    }
    if (changed) mem.current = { ord, obsFrac: frac, obsT: now, v };

    const cap = hasNext ? MAX_FRAC : 0;
    const useNativeDriver = Platform.OS !== 'web';
    x.stopAnimation((curX) => {
      const curFrac = seg ? (curX - base) / seg : 0;
      const sameSeg = prev && prev.ord === ord;
      const start = Math.min(cap, sameSeg ? Math.max(curFrac, frac) : frac);
      const end = v > 0 ? Math.min(cap, start + v * EXTRAPOLATE_SECS) : start;
      const steps = [Animated.timing(x, { toValue: base + start * seg, duration: 800, easing: Easing.out(Easing.cubic), useNativeDriver })];
      if (end > start) {
        // 방금 정류장에 도착했으면 잠깐 정차한다고 보고, 조금 있다가 출발시켜요
        if (!sameSeg && frac === 0) steps.push(Animated.delay(STOP_PAUSE_MS));
        steps.push(
          Animated.timing(x, { toValue: base + end * seg, duration: ((end - start) / v) * 1000, easing: Easing.linear, useNativeDriver })
        );
      }
      Animated.sequence(steps).start();
    });
  }, [ord, base, seg, frac, hasNext, x]);
  return (
    <Animated.View style={[styles.bus, { backgroundColor: tone, transform: [{ translateX: x }] }]} pointerEvents="none">
      <BusIcon tone={tone} />
    </Animated.View>
  );
}

/** 원 안의 버스 그림: 몸체는 C.onAccent, 창문·바퀴 자리는 원 색(tone)으로 뚫어 보이게 */
function BusIcon({ tone }) {
  const body = C.onAccent;
  return (
    <Svg width={12} height={13} viewBox="0 0 18 20">
      <Rect x={1} y={1} width={16} height={15} rx={3.5} fill={body} />
      <Rect x={3} y={3.5} width={12} height={6} rx={1.2} fill={tone} />
      <Circle cx={5} cy={12.8} r={1.3} fill={tone} />
      <Circle cx={13} cy={12.8} r={1.3} fill={tone} />
      <Rect x={3} y={15.5} width={3} height={3.5} rx={1} fill={body} />
      <Rect x={12} y={15.5} width={3} height={3.5} rx={1} fill={body} />
    </Svg>
  );
}

const styles = StyleSheet.create({
  empty: { color: C.sub, paddingVertical: 12 },
  far: { fontSize: 11, color: C.sub, paddingBottom: 8 },
  strip: { height: CY + 12 + 50, position: 'relative' }, // 선 + 이름 최대 4줄(내 정류장: 이름 3줄 + '내 정류장')
  lineLayer: { position: 'absolute', left: 0, top: 0 },
  dot: { position: 'absolute', width: 8, height: 8, borderRadius: 4, backgroundColor: '#555555' },
  dotAlt: { backgroundColor: C.purple },
  dotTarget: { width: 20, height: 20, borderRadius: 10, backgroundColor: C.blue, borderWidth: 3, borderColor: '#4A2E0E' },
  name: { position: 'absolute', top: CY + 12, fontSize: 10, lineHeight: 12, color: C.sub, textAlign: 'center' },
  nameTarget: { color: C.blue, fontWeight: '700' },
  nameAlt: { color: C.purple, fontWeight: '700' },
  altNote: { fontSize: 11, color: C.purple, marginTop: 6 },
  // 노선(가로 선) 위에 겹쳐서 움직여요
  bus: {
    position: 'absolute',
    left: -BUS / 2,
    top: CY - BUS / 2,
    width: BUS,
    height: BUS,
    borderRadius: BUS / 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
