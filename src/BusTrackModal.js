// '버스 보기': 배달앱 라이더 보기처럼 고른 버스와 내 정류장을 한 화면에 맞춰 보여줘요.
// 두 가지 보기 (위 오른쪽 지도 버튼으로 전환):
//  - 노선: 바탕 없이 남은 노선(실제 도로 모양, src/routeShape.js)과 버스만
//  - 지도: 그 아래에 노선 주변 도로·물길(OpenStreetMap, src/cityBasemap.js)을 선으로 그려요 (외부 호출 없음)
// 둘 다 추가 라이브러리 없이 Expo Go·웹에서 동작해요.
// 버스 위치는 홈 화면이 REFRESH_SEC(10초)마다 받아오는 값을 그대로 쓰고, 바뀔 때마다 아이콘이 부드럽게 미끄러져 가요.
import { memo, useEffect, useRef, useState } from 'react';
import { View, Pressable, Modal, ScrollView, Animated, StyleSheet, Platform, Linking, PanResponder } from 'react-native';
import { Text } from './AppText';
import Svg, { Polyline, Circle, Rect, G, Path } from 'react-native-svg';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { clockAfter, minLabel, estimateRangeLabel } from './time';
import { CAMPUS_STOPS, CAMPUS_BOUNDS } from './campus';
import { hasPt, trackFor, buildTrackGeometry, toPts, gestureView } from './trackGeometry';
import { CITY_BASEMAP, CITY_BASEMAP_ORIGIN } from './cityBasemap';
import { BASEMAP } from './basemap';
import { C } from './theme';
import { REFRESH_SEC } from './config';
import PhoneFrame from './PhoneFrame';

const BUS = 26; // 버스 아이콘 크기
const LINE_W = 6; // 남은 길 선 굵기
// 선을 진행 방향 오른쪽으로 이만큼 띄워요. 캠퍼스 안처럼 같은 길을 들어갔다 나오는 구간이
// 한 줄로 겹치지 않고 사이가 뜬 두 줄로 보여요 (들어가는 길 / 나오는 길). 우측통행이라 실제 차선 쪽과도 맞아요
// 바탕 지도가 없어서 선을 띄워도 위치가 틀려 보이지 않아요 → 두 줄 사이가 확실히 뜨게 넉넉히
const SIDE_OFFSET = 10;
// 지도 보기에선 선이 실제 도로 위에 있어야 해서 덜 띄워요 (그래도 두 줄 사이는 떠 보이게)
const SIDE_OFFSET_MAP = 6;
const LINE_W_MAP = 5;
// 지도 바탕은 그림 타일이 아니라 OpenStreetMap 도로·물길 선(src/cityBasemap.js)을 직접 그려요.
// (예전 Esri 타일은 아이폰 화면에서 늘어나 흐릿했어요. 선은 확대해도 선명하고 글자도 없어요)
const MAP_ROAD = { major: '#4A4A4A', mid: '#3D3D3D', minor: '#303030' };
const MAP_WATER = '#1F2A33';
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

// 캠퍼스 지도(src/basemap.js)의 캠퍼스 영역·녹지·건물도 같이 깔아요. 같은 16단계 픽셀 좌표라 시작점 차이만 옮기면 돼요
const z16x = (lng) => ((lng + 180) / 360) * 256 * 2 ** 16;
const z16y = (lat) => {
  const r = (lat * Math.PI) / 180;
  return ((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * 256 * 2 ** 16;
};
const CAMPUS_DX = z16x(CAMPUS_BOUNDS.west) - CITY_BASEMAP_ORIGIN.x;
const CAMPUS_DY = z16y(CAMPUS_BOUNDS.north) - CITY_BASEMAP_ORIGIN.y;

/** 도시 바탕 지도: 경로 문자열은 그대로 두고 G 변환(이동·확대)만 바꿔서 손가락 움직일 때도 가볍게 */
const CityBase = memo(function CityBase({ w, h, tx, ty, k, zoom }) {
  // 선 굵기는 화면 px 기준 → 확대 배율 k로 나눠요. 멀리서 보면 작은 길은 가늘게
  const sw = (px) => px / k;
  const majorW = clamp((zoom - 10) * 1.1, 1.5, 6);
  const midW = clamp((zoom - 11) * 0.9, 1, 4);
  const minorW = clamp((zoom - 12) * 0.6, 0.4, 2.2);
  return (
    <Svg width={w} height={h} style={StyleSheet.absoluteFill} pointerEvents="none">
      <G transform={`translate(${tx} ${ty}) scale(${k})`}>
        <G transform={`translate(${CAMPUS_DX} ${CAMPUS_DY})`}>
          <Path d={BASEMAP.campus} fill="#202020" stroke="none" />
          <Path d={BASEMAP.green} fill="#252525" stroke="none" />
          {zoom >= 14 && <Path d={BASEMAP.building} fill="#2A2A2A" stroke="#333333" strokeWidth={sw(0.8)} />}
        </G>
        <Path d={CITY_BASEMAP.water} fill={MAP_WATER} stroke="none" />
        <Path d={CITY_BASEMAP.stream} fill="none" stroke={MAP_WATER} strokeWidth={sw(2)} strokeLinecap="round" strokeLinejoin="round" />
        <Path d={CITY_BASEMAP.minor} fill="none" stroke={MAP_ROAD.minor} strokeWidth={sw(minorW)} strokeLinecap="round" strokeLinejoin="round" />
        <Path d={CITY_BASEMAP.mid} fill="none" stroke={MAP_ROAD.mid} strokeWidth={sw(midW)} strokeLinecap="round" strokeLinejoin="round" />
        <Path d={CITY_BASEMAP.major} fill="none" stroke={MAP_ROAD.major} strokeWidth={sw(majorW)} strokeLinecap="round" strokeLinejoin="round" />
      </G>
    </Svg>
  );
});
let lastMode = 'line'; // 앱을 켜 둔 동안 마지막으로 고른 보기를 기억해요
const ARROW_GAP = 56; // 방향 화살표 간격(px)
const MOVE_MS = 1200; // 새 위치로 미끄러지는 시간
const MAX_LABELS = 6; // 경로가 길면 정류장 이름은 이 정도만
const CAMPUS_IDS = new Set(CAMPUS_STOPS.map((s) => s.id)); // 캠퍼스 정류장은 이름을 항상 보여줘요


function BusGlyph({ size, color = C.onAccent, bg = C.blue }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <Circle cx={12} cy={12} r={12} fill={bg} />
      <Rect x={6.5} y={5} width={11} height={12} rx={2.5} fill={color} />
      <Rect x={8} y={6.8} width={8} height={4.2} rx={1} fill={bg} />
      <Circle cx={9.2} cy={14.2} r={1} fill={bg} />
      <Circle cx={14.8} cy={14.2} r={1} fill={bg} />
      <Rect x={7.5} y={17} width={2} height={1.8} rx={0.6} fill={color} />
      <Rect x={14.5} y={17} width={2} height={1.8} rx={0.6} fill={color} />
    </Svg>
  );
}

/** 접힌 지도 아이콘 (노선 ↔ 지도 전환 버튼) */
function MapIcon({ color, size = 16 }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <Path d="M3 6.5 L9 4 L15 6.5 L21 4 V17.5 L15 20 L9 17.5 L3 20 Z" fill="none" stroke={color} strokeWidth={2} strokeLinejoin="round" />
      <Path d="M9 4 V17.5 M15 6.5 V20" stroke={color} strokeWidth={2} />
    </Svg>
  );
}

/** 과녁 아이콘 (다시 버스 따라가기) */
function FollowIcon({ color, size = 20 }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <Circle cx={12} cy={12} r={6.5} fill="none" stroke={color} strokeWidth={2} />
      <Circle cx={12} cy={12} r={2.5} fill={color} />
      <Path d="M12 2 V5.5 M12 18.5 V22 M2 12 H5.5 M18.5 12 H22" stroke={color} strokeWidth={2} strokeLinecap="round" />
    </Svg>
  );
}

/** 지도 밖에서도 쓰는 작은 버스 아이콘 (홈 화면 '버스 보기' 버튼) */
export function BusTrackIcon({ size = 16 }) {
  return <BusGlyph size={size} />;
}

const etaText = (b) => (b.estimated ? estimateRangeLabel(b.eta) : b.eta < 60 ? '곧 도착' : `${minLabel(b.eta)} 뒤`);

/**
 * buses:     [{ key, routeId, vehicle, eta, stopsAway, estimated, turn, dest }] — 다가오는 버스 (+ 추정 1대)
 * locations: 홈 화면 live.locations (버스 GPS)
 */
export default function BusTrackModal({ visible, onClose, buses, initialKey, variants, stopId, stopName, locations, fetchedAt, now, destTag }) {
  const insets = useSafeAreaInsets();
  const [size, setSize] = useState({ w: 0, h: 0 });
  // 직접 고른 버스 (null이면 메인 화면이 보던 버스). 닫으면 초기화해서 다음에 열 때 다시 메인 버스부터
  const [sel, setSel] = useState(null);
  const [mode, setMode] = useState(lastMode); // 'line' | 'map'
  const isMap = mode === 'map';
  const toggleMode = () => {
    lastMode = isMap ? 'line' : 'map';
    setMode(lastMode);
  };
  // 손으로 옮기거나 확대한 화면 { s, cx, cy } (null = 버스·내 정류장에 자동 맞춤)
  const [manual, setManual] = useState(null);
  const close = () => {
    setSel(null);
    setManual(null);
    onClose();
  };
  const pickBus = (k) => {
    setSel(k);
    setManual(null); // 다른 버스를 고르면 그 버스에 다시 맞춰요
  };

  const bus = buses.find((b) => b.key === sel) ?? buses.find((b) => b.key === initialKey) ?? buses[0] ?? null;
  const { loc, passed, ahead, myStop, turnAt } = bus
    ? trackFor(bus, locations, variants, stopId)
    : { loc: null, passed: null, ahead: [], myStop: null, turnAt: null };

  // 버스가 없거나 위치를 모르면 내 정류장 앞쪽 몇 정류장만 보여줘요
  const v = variants.find((x) => x.id === (bus?.routeId ?? variants[0]?.id));
  const me = myStop ?? v?.stops.find((s) => s.id === stopId);
  const fallback = me && v ? v.stops.filter((s) => s.ord >= me.ord - 4 && s.ord <= me.ord) : [];
  const busPt = hasPt(loc) ? loc : null;
  const pathStops = (busPt ? ahead : fallback).filter(hasPt);
  const { proj, aheadLine, passedLine, arrows, stopPos, meIsLast, mePos } = buildTrackGeometry({
    busPt,
    passed,
    pathStops,
    me,
    w: size.w,
    h: size.h,
    sideOffset: isMap ? SIDE_OFFSET_MAP : SIDE_OFFSET,
    arrowGap: ARROW_GAP,
    view: manual,
  });

  // ── 핀치 확대·드래그 이동 ──
  // 손가락 처리 함수는 처음 한 번 만들고, 최신 화면은 viewRef로 읽어요 (그릴 때마다 아래 effect가 넣어 줘요)
  const viewRef = useRef(null);
  // viewRef는 손가락 이벤트 때만 읽고 그리는 중엔 안 읽어요 → lint가 구분을 못 해서 이 줄만 예외
  // eslint-disable-next-line react-hooks/refs
  const [responder] = useState(() => {
    const g = { base: null, start: null, n: 0, cur: null };
    const read = (e) => {
      const t = e.nativeEvent.touches?.length ? e.nativeEvent.touches : [e.nativeEvent];
      if (t.length >= 2) {
        const [a, b] = t;
        return { n: 2, x: (a.pageX + b.pageX) / 2, y: (a.pageY + b.pageY) / 2, dist: Math.hypot(a.pageX - b.pageX, a.pageY - b.pageY) };
      }
      return { n: 1, x: t[0].pageX, y: t[0].pageY, dist: 0 };
    };
    const begin = (e, base) => {
      if (!base) return;
      const m = read(e);
      Object.assign(g, { base, start: m, n: m.n, cur: base });
    };
    const responder = PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderGrant: (e) => begin(e, viewRef.current),
      onPanResponderMove: (e) => {
        if (!g.base) return begin(e, viewRef.current);
        const m = read(e);
        if (m.n !== g.n) return begin(e, g.cur); // 손가락 수가 바뀌면 지금 화면에서 다시 시작
        g.cur = gestureView(g.base, g.start, m);
        setManual({ s: g.cur.s, cx: g.cur.cx, cy: g.cur.cy });
      },
      onPanResponderRelease: () => {
        g.base = null;
      },
      onPanResponderTerminate: () => {
        g.base = null;
      },
    });
    return responder;
  });
  useEffect(() => {
    viewRef.current = proj?.view ?? null;
  });
  // 바탕 지도 좌표(16단계 픽셀) → 화면: 화면 = 바탕 × k + (tx, ty)
  const base = (() => {
    const v = isMap ? proj?.view : null;
    if (!v) return null;
    const n = 2 ** CITY_BASEMAP_ORIGIN.z;
    return {
      k: v.s / n,
      tx: (CITY_BASEMAP_ORIGIN.x / n - v.cx) * v.s + v.w / 2,
      ty: (CITY_BASEMAP_ORIGIN.y / n - v.cy) * v.s + v.h / 2,
      zoom: Math.log2(v.s),
    };
  })();
  const lineW = isMap ? LINE_W_MAP : LINE_W;

  // ── 버스 아이콘: 새 위치로 미끄러지게 (선 위에 올려요) ──
  const [pos] = useState(() => new Animated.ValueXY({ x: -100, y: -100 }));
  const lastBus = useRef(null); // 마지막으로 그린 버스 { key, lat, lng }
  const target = busPt && aheadLine.length ? aheadLine[0] : null;
  useEffect(() => {
    if (!target) return;
    const to = { x: target.x - BUS / 2, y: target.y - BUS / 2 };
    const prev = lastBus.current;
    const moved = prev && prev.key === bus?.key && (prev.lat !== busPt.lat || prev.lng !== busPt.lng);
    lastBus.current = { key: bus?.key, lat: busPt.lat, lng: busPt.lng };
    // 버스가 실제로 움직였을 때만 미끄러지게. 다른 버스를 골랐거나 지도를 옮기고 확대할 땐 바로 그 자리로
    if (moved) Animated.timing(pos, { toValue: to, duration: MOVE_MS, useNativeDriver: Platform.OS !== 'web' }).start();
    else {
      pos.stopAnimation();
      pos.setValue(to);
    }
  }, [target?.x, target?.y, bus?.key]); // eslint-disable-line react-hooks/exhaustive-deps

  // 정류장 이름: 캠퍼스 정류장·회차 종점은 항상, 나머지는 골고루 몇 개만. 이미 놓인 이름과 겹치면 빼요
  const step = Math.max(1, Math.ceil(pathStops.length / MAX_LABELS));
  const candidates = [];
  pathStops.forEach((s, i) => {
    if (meIsLast && i === pathStops.length - 1) return; // 내 정류장은 아래 큰 이름표로
    const isTurn = !!turnAt && s.id === turnAt.id;
    const pri = CAMPUS_IDS.has(s.id) || isTurn ? 0 : i % step === 0 ? 1 : 2;
    if (pri < 2) candidates.push({ key: `p${i}`, name: isTurn ? `${s.name} · 여기서 돌아와요` : s.name, p: stopPos(i), pri, dot: false });
  });
  // 경로에 없는 캠퍼스 정류장도 위치를 알 수 있게 (예: 내 정류장이 단국대학교일 때 단국대입구)
  if (proj) {
    CAMPUS_STOPS.filter((c) => c.id !== me?.id && !pathStops.some((s) => s.id === c.id)).forEach((c) =>
      candidates.push({ key: `c${c.id}`, name: c.name, p: proj(c), pri: 0, dot: true })
    );
  }
  const placed = [];
  const meBox = mePos && { x: mePos.x - 70, y: mePos.y + 12, w: 140, h: 18 };
  const hits = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
  for (const c of candidates.sort((a, b) => a.pri - b.pri)) {
    if (!c.p || c.p.x < 0 || c.p.x > size.w || c.p.y < 0 || c.p.y > size.h) continue;
    const box = { x: c.p.x + 8, y: c.p.y - 8, w: Math.min(150, c.name.length * 11 + 4), h: 16 };
    if (c.pri > 0 && (placed.some((o) => hits(o.box, box)) || (meBox && hits(meBox, box)))) continue;
    placed.push({ ...c, box });
  }

  // 화면 안에 들어오는 다른 버스들 (흐린 점)
  const others = proj
    ? locations
        .filter((b) => hasPt(b) && b.vehicle !== bus?.vehicle)
        .map((b) => ({ ...proj(b), vehicle: b.vehicle }))
        .filter((p) => p.x > 0 && p.x < size.w && p.y > 0 && p.y < size.h)
    : [];

  const ago = fetchedAt ? Math.max(0, Math.round((now - fetchedAt) / 1000)) : null;

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={close}>
      <PhoneFrame>
      <View style={styles.screen}>
        {/* 지도 */}
        <View
          style={styles.map}
          onLayout={(e) => setSize({ w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height })}
          {...responder.panHandlers}
        >
          {/* 지도 보기: 도로·물길 바탕 */}
          {base && <CityBase w={size.w} h={size.h} {...base} />}
          {proj && (
            <Svg width={size.w} height={size.h} style={StyleSheet.absoluteFill}>
              {/* 이미 지난 구간 (마지막 정류장 → 지금 버스 위치) */}
              {passedLine.length > 1 && (
                <Polyline points={toPts(passedLine)} stroke={C.gray} strokeWidth={3} strokeDasharray="4 5" fill="none" />
              )}
              {/* 남은 길: 실제 도로 모양, 진행 방향 오른쪽으로 띄운 선 */}
              {aheadLine.length > 1 && (
                <Polyline
                  points={toPts(aheadLine)}
                  stroke={busPt ? C.blue : C.line}
                  strokeWidth={lineW}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  fill="none"
                />
              )}
              {/* 방향 화살표 */}
              {arrows.map((a, i) => (
                <G key={`a${i}`} transform={`translate(${a.x.toFixed(1)} ${a.y.toFixed(1)}) rotate(${a.deg.toFixed(0)})`}>
                  <Path d="M -2 -2.8 L 1.6 0 L -2 2.8" stroke={C.onAccent} strokeWidth={1.6} fill="none" strokeLinecap="round" strokeLinejoin="round" />
                </G>
              ))}
              {/* 정류장 점 */}
              {pathStops.map((s, i) => {
                if (meIsLast && i === pathStops.length - 1) return null;
                const q = stopPos(i);
                return q ? <Circle key={`d${i}`} cx={q.x} cy={q.y} r={3} fill={C.bg} stroke={busPt ? C.blue : C.gray} strokeWidth={1.5} /> : null;
              })}
              {/* 경로 밖 캠퍼스 정류장 */}
              {placed
                .filter((c) => c.dot)
                .map((c) => (
                  <Circle key={`cd${c.key}`} cx={c.p.x} cy={c.p.y} r={4} fill={C.bg} stroke={C.gray} strokeWidth={1.5} />
                ))}
              {others.map((p) => (
                <Circle key={p.vehicle} cx={p.x} cy={p.y} r={5} fill={C.gray} opacity={0.7} />
              ))}
              {mePos && (
                <>
                  <Circle cx={mePos.x} cy={mePos.y} r={16} fill={C.blue} opacity={0.18} />
                  <Circle cx={mePos.x} cy={mePos.y} r={7} fill="#FFFFFF" stroke={C.blue} strokeWidth={4} />
                </>
              )}
            </Svg>
          )}

          {/* 정류장 이름 */}
          {placed.map((c) => (
            <Text
              key={`l${c.key}`}
              style={[styles.stopLabel, c.pri === 0 && styles.stopLabelKey, { left: c.box.x, top: c.box.y }]}
              numberOfLines={1}
            >
              {c.name}
            </Text>
          ))}
          {mePos && (
            <View style={[styles.meTag, { left: Math.max(4, Math.min(size.w - 144, mePos.x - 70)), top: mePos.y + 14 }]} pointerEvents="none">
              <Text style={styles.meTagText} numberOfLines={1}>
                내 정류장 · {stopName}
              </Text>
            </View>
          )}

          {/* 버스 */}
          {target && (
            <Animated.View style={[styles.bus, { transform: pos.getTranslateTransform() }]} pointerEvents="none">
              <BusGlyph size={BUS} />
            </Animated.View>
          )}

          {!busPt && (
            <View style={styles.noPos}>
              <Text style={styles.noPosText}>
                {bus ? '이 버스는 아직 위치 정보가 없어요' : '지금 다가오는 버스가 없어요'}
              </Text>
            </View>
          )}

          {/* 위 헤더 */}
          <View style={[styles.header, { top: insets.top + 8 }]}>
            <Pressable onPress={close} hitSlop={10} style={styles.close} accessibilityLabel="닫기">
              <Text style={styles.closeText}>✕</Text>
            </Pressable>
            <View style={styles.headerBox}>
              <Text style={styles.headerTitle}>버스 위치</Text>
              {ago != null && <Text style={styles.headerSub}>↻ {ago}초 전 · {REFRESH_SEC}초마다 갱신</Text>}
            </View>
            <View style={{ flex: 1 }} />
            {/* 노선만 ↔ 지도 */}
            <Pressable
              onPress={toggleMode}
              hitSlop={8}
              style={[styles.modeBtn, isMap && styles.modeBtnOn]}
              accessibilityLabel={isMap ? '노선만 보기' : '지도로 보기'}
            >
              <MapIcon color={isMap ? C.onAccent : C.text} size={18} />
            </Pressable>
          </View>

          {/* 지도를 손으로 옮겼으면: 다시 버스 따라가기 */}
          {manual && (
            <Pressable onPress={() => setManual(null)} hitSlop={8} style={styles.follow} accessibilityLabel="버스 따라가기">
              <FollowIcon color={C.blue} />
            </Pressable>
          )}

          {isMap && (
            <Pressable style={styles.attr} onPress={() => Linking.openURL('https://www.openstreetmap.org/copyright')}>
              <Text style={styles.attrText}>© OpenStreetMap</Text>
            </Pressable>
          )}
        </View>

        {/* 아래 카드 */}
        <View style={[styles.panel, { paddingBottom: insets.bottom + 16 }]}>
          {buses.length > 1 && (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
              {buses.map((b) => {
                const on = b.key === bus?.key;
                return (
                  <Pressable key={b.key} onPress={() => pickBus(b.key)} style={[styles.chip, b.estimated && styles.chipGuess, on && styles.chipOn]}>
                    <Text style={[styles.chipText, on && styles.chipTextOn]}>{etaText(b)}</Text>
                  </Pressable>
                );
              })}
            </ScrollView>
          )}
          {bus ? (
            <>
              <Text style={styles.big}>
                {etaText(bus)}
                {bus.estimated ? <Text style={styles.bigSuffix}> (추정)</Text> : <Text style={styles.bigSuffix}> 도착</Text>}
              </Text>
              <Text style={styles.line}>
                {destTag(bus) ? `${destTag(bus)} · ` : ''}
                {bus.estimated ? '' : `${clockAfter(bus.eta, now)} 도착 · `}
                {bus.stopsAway}정거장 전
              </Text>
              <Text style={styles.where}>
                {loc
                  ? (() => {
                      // 기록 재생 위치엔 정류장 이름이 없어서 노선 정류장 목록에서 순번으로 찾아요
                      const near = loc.stopName ?? v?.stops.find((s) => s.ord === loc.ord)?.name;
                      const here = near ? `지금 ${near} 근처` : '지금 지도에 보이는 곳';
                      return turnAt ? `${here} · ${turnAt.name}에서 돌아 나와요` : here;
                    })()
                  : '위치를 받으면 지도에 보여줄게요'}
              </Text>
            </>
          ) : (
            <Text style={styles.line}>버스가 출발하면 여기에서 바로 볼 수 있어요.</Text>
          )}
        </View>
      </View>
      </PhoneFrame>
    </Modal>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#1C1C1C' },
  map: { flex: 1, overflow: 'hidden' },
  stopLabel: {
    position: 'absolute',
    maxWidth: 150,
    fontSize: 11,
    fontWeight: '600',
    color: C.sub,
    textShadowColor: '#1C1C1C',
    textShadowRadius: 3,
    textShadowOffset: { width: 0, height: 0 },
  },
  stopLabelKey: { color: C.text, fontWeight: '700' }, // 캠퍼스 정류장·회차 종점
  meTag: { position: 'absolute', width: 140, alignItems: 'center' },
  meTagText: {
    fontSize: 12,
    fontWeight: '800',
    color: C.blue,
    textShadowColor: '#1C1C1C',
    textShadowRadius: 3,
    textShadowOffset: { width: 0, height: 0 },
  },
  bus: { position: 'absolute', left: 0, top: 0, width: BUS, height: BUS },
  noPos: { position: 'absolute', left: 0, right: 0, bottom: 32, alignItems: 'center' },
  noPosText: { fontSize: 12, color: C.sub, backgroundColor: C.overlay, paddingHorizontal: 12, paddingVertical: 6, borderRadius: 999, overflow: 'hidden' },
  header: { position: 'absolute', left: 12, right: 12, flexDirection: 'row', alignItems: 'center', gap: 8 },
  close: { width: 40, height: 40, borderRadius: 20, backgroundColor: C.overlay, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: C.line },
  closeText: { fontSize: 16, color: C.text, fontWeight: '700' },
  headerBox: { backgroundColor: C.overlay, borderRadius: 14, paddingHorizontal: 12, paddingVertical: 6, borderWidth: 1, borderColor: C.line },
  modeBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: C.overlay,
    borderWidth: 1,
    borderColor: C.line,
  },
  modeBtnOn: { backgroundColor: C.blue, borderColor: C.blue },
  follow: {
    position: 'absolute',
    right: 12,
    bottom: 32,
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: C.overlay,
    borderWidth: 1,
    borderColor: C.line,
  },
  attr: { position: 'absolute', left: 0, bottom: 16, backgroundColor: 'rgba(20,20,20,0.7)', paddingHorizontal: 4 },
  attrText: { fontSize: 9, color: C.gray },
  headerTitle: { fontSize: 14, fontWeight: '800', color: C.text },
  headerSub: { fontSize: 11, color: C.sub, marginTop: 1 },
  panel: { backgroundColor: C.bg, borderTopLeftRadius: 20, borderTopRightRadius: 20, paddingHorizontal: 20, paddingTop: 16, marginTop: -16 },
  chips: { gap: 8, paddingBottom: 12 },
  chip: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: 999, backgroundColor: C.card, borderWidth: 1.5, borderColor: 'transparent' },
  chipOn: { borderColor: C.blue },
  chipGuess: { borderStyle: 'dashed', borderColor: C.gray, opacity: 0.75 },
  chipText: { fontSize: 13, fontWeight: '700', color: C.sub },
  chipTextOn: { color: C.text },
  big: { fontSize: 30, fontWeight: '800', color: C.text, fontVariant: ['tabular-nums'] },
  bigSuffix: { fontSize: 16, fontWeight: '600', color: C.sub },
  line: { fontSize: 13, color: C.sub, marginTop: 4 },
  where: { fontSize: 13, color: C.text, marginTop: 8, fontWeight: '600' },
});
