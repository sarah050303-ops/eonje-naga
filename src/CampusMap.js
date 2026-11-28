// 위에서 내려다본 캠퍼스 지도. 바탕은 OpenStreetMap 데이터로 직접 그려서 글자·색 도로가 없어요.
// 건물(테두리 영역이나 이름)을 누르면 '지금 있는 곳'으로 정하고, 고른 건물 테두리를 파란 선으로 강조해요.
import { useState } from 'react';
import { View, Pressable, StyleSheet, Linking } from 'react-native';
import { Text } from './AppText';
import Svg, { Polygon, Circle, Rect, Path, G, Defs, LinearGradient, Stop, Mask } from 'react-native-svg';
import { CAMPUS_BOUNDS } from './campus';
import { BASEMAP, BASEMAP_SIZE } from './basemap';
import { CITY_BASEMAP, CITY_BASEMAP_ORIGIN } from './cityBasemap';
import { C } from './theme';

const Z = 16; // 확대 단계
const TILE = 256;

// 위경도 → 확대 단계 Z의 전체 지도 픽셀 좌표 (웹 메르카토르)
const px = (lng) => ((lng + 180) / 360) * 2 ** Z * TILE;
const py = (lat) => {
  const r = (lat * Math.PI) / 180;
  return ((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * 2 ** Z * TILE;
};

const X0 = px(CAMPUS_BOUNDS.west);
const X1 = px(CAMPUS_BOUNDS.east);
const Y0 = py(CAMPUS_BOUNDS.north);
const Y1 = py(CAMPUS_BOUNDS.south);

// 바탕 지도 색 (아래에서 위 순서로 그려요). 도로는 모두 흰색 + 연회색 가장자리
// 다크 단색 지도: 도로는 #3A3A3A + 가장자리 #2A2A2A
const LAND = '#1C1C1C';
const BUILDING = '#2E2E2E';
const BUILDING_LINE = '#383838';
// 누를 수 있는 캠퍼스 건물 (바탕 건물보다 한 단계 밝게 + 옅은 테두리)
const PLACE_FILL = '#3A3A3A';
const PLACE_LINE = '#5A5A5C';
const ROAD = '#3A3A3A';
const ROAD_EDGE = '#2A2A2A';
const BASE_LAYERS = [
  ['campus', { fill: '#202020' }],
  ['green', { fill: '#252525' }],
  ['pitch', { fill: '#252525' }],
  ['parking', { fill: '#262626' }],
  ['water', { fill: '#1F2A33' }],
  ['stream', { stroke: '#1F2A33', strokeWidth: 2 }],
  ['building', { fill: BUILDING, stroke: BUILDING_LINE, strokeWidth: 0.8 }],
  ['foot', { stroke: ROAD_EDGE, strokeWidth: 1.4 }],
  ['service', { stroke: ROAD_EDGE, strokeWidth: 4.5 }],
  ['minor', { stroke: ROAD_EDGE, strokeWidth: 6 }],
  ['major', { stroke: ROAD_EDGE, strokeWidth: 9 }],
  ['service', { stroke: ROAD, strokeWidth: 3 }],
  ['minor', { stroke: ROAD, strokeWidth: 4.5 }],
  ['major', { stroke: ROAD, strokeWidth: 7 }],
];

// 캠퍼스 지도 위·아래 끝을 이만큼(16단계 지도 픽셀) 서서히 투명하게 → 밑에 깔린 캠퍼스 밖 도로와 섞여서 직선 경계가 안 보여요
// (좌우 끝은 화면 끝과 같아서 그대로)
const FEATHER = 34;

function BaseMap({ w, h }) {
  const fy = FEATHER / BASEMAP_SIZE.h;
  return (
    <Svg width={w} height={h} viewBox={`0 0 ${BASEMAP_SIZE.w} ${BASEMAP_SIZE.h}`} style={StyleSheet.absoluteFill} pointerEvents="none">
      <Defs>
        <LinearGradient id="campusFeather" x1="0" y1="0" x2="0" y2={BASEMAP_SIZE.h} gradientUnits="userSpaceOnUse">
          <Stop offset="0" stopColor="#FFFFFF" stopOpacity={0} />
          <Stop offset={fy} stopColor="#FFFFFF" stopOpacity={1} />
          <Stop offset={1 - fy} stopColor="#FFFFFF" stopOpacity={1} />
          <Stop offset="1" stopColor="#FFFFFF" stopOpacity={0} />
        </LinearGradient>
        <Mask id="campusMask" maskUnits="userSpaceOnUse" x="0" y="0" width={BASEMAP_SIZE.w} height={BASEMAP_SIZE.h}>
          <Rect x={0} y={0} width={BASEMAP_SIZE.w} height={BASEMAP_SIZE.h} fill="url(#campusFeather)" />
        </Mask>
      </Defs>
      <G mask="url(#campusMask)">
      <Rect x={0} y={0} width={BASEMAP_SIZE.w} height={BASEMAP_SIZE.h} fill={LAND} />
      {BASE_LAYERS.map(([key, style], i) =>
        BASEMAP[key] ? (
          <Path
            key={`${key}-${i}`}
            d={BASEMAP[key]}
            fill={style.fill ?? 'none'}
            stroke={style.stroke ?? 'none'}
            strokeWidth={style.strokeWidth ?? 0}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        ) : null
      )}
      </G>
    </Svg>
  );
}

// 캠퍼스 밖 도로: '버스 보기'용 도시 도로(src/cityBasemap.js, 같은 16단계 픽셀 좌표)를 캠퍼스 도로와 같은 색·굵기로.
// 캠퍼스 사각형 안은 BaseMap이 덮어서, 밖에서만 보이고 길이 화면 끝까지 이어져요
const CITY_LAYERS = [
  ['minor', ROAD_EDGE, 4.5],
  ['mid', ROAD_EDGE, 6],
  ['major', ROAD_EDGE, 9],
  ['minor', ROAD, 3],
  ['mid', ROAD, 4.5],
  ['major', ROAD, 7],
];
function CityRoads({ w, H, k, padTop }) {
  const tx = (CITY_BASEMAP_ORIGIN.x - X0) * k;
  const ty = (CITY_BASEMAP_ORIGIN.y - Y0) * k + padTop;
  return (
    <Svg width={w} height={H} style={StyleSheet.absoluteFill} pointerEvents="none">
      <G transform={`translate(${tx} ${ty}) scale(${k})`}>
        <Path d={CITY_BASEMAP.water} fill="#1F2A33" />
        <Path d={CITY_BASEMAP.stream} fill="none" stroke="#1F2A33" strokeWidth={2} />
        {CITY_LAYERS.map(([key, color, sw], i) => (
          <Path key={i} d={CITY_BASEMAP[key]} fill="none" stroke={color} strokeWidth={sw} strokeLinecap="round" strokeLinejoin="round" />
        ))}
      </G>
    </Svg>
  );
}

/** 위·아래 가장자리를 바탕색으로 서서히 덮어요 (지도가 직선으로 끝나는 느낌 없이) */
function EdgeFade({ w, H, topH, bottomH, bottomColor }) {
  return (
    <Svg width={w} height={H} style={StyleSheet.absoluteFill} pointerEvents="none">
      <Defs>
        <LinearGradient id="fadeTop" x1="0" y1="0" x2="0" y2={topH} gradientUnits="userSpaceOnUse">
          <Stop offset="0" stopColor={LAND} stopOpacity={0.92} />
          <Stop offset="1" stopColor={LAND} stopOpacity={0} />
        </LinearGradient>
        <LinearGradient id="fadeBottom" x1="0" y1={H - bottomH} x2="0" y2={H} gradientUnits="userSpaceOnUse">
          <Stop offset="0" stopColor={bottomColor} stopOpacity={0} />
          <Stop offset="0.75" stopColor={bottomColor} stopOpacity={1} />
          <Stop offset="1" stopColor={bottomColor} stopOpacity={1} />
        </LinearGradient>
      </Defs>
      {topH > 0 && <Rect x={0} y={0} width={w} height={topH} fill="url(#fadeTop)" />}
      <Rect x={0} y={H - bottomH} width={w} height={bottomH} fill="url(#fadeBottom)" />
    </Svg>
  );
}

const LABEL_W = 84;
const LABEL_H = 16;

const STOP_SIZE = 28; // 고른 정류장
const STOP_SIZE_OFF = Math.round(STOP_SIZE * 0.82); // 안 고른 정류장은 살짝 작게 (위계 유지)
const GLOW = 1.7; // 고른 정류장 빛 번짐 원 반지름 배율
const STOP_OFF_FILL = '#1C1C1E';
const STOP_OFF_RING = '#E5E5EA';

/**
 * 버스 정류장 아이콘. 색 대신 대비로 구분:
 *  고름 = 속 찬 주황 원 + 흰 버스(아래에 빛 번짐) / 안 고름(고를 수 있음) = 어두운 원 + 밝은 테두리 2px + 흰 버스
 */
function BusIcon({ size, on }) {
  const bg = on ? C.blue : STOP_OFF_FILL;
  const body = '#FFFFFF';
  const ring = (2 * 24) / size; // 화면에서 2px가 되게 (viewBox 24 기준)
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      {on ? (
        <Circle cx={12} cy={12} r={12} fill={bg} />
      ) : (
        <Circle cx={12} cy={12} r={12 - ring / 2} fill={bg} stroke={STOP_OFF_RING} strokeWidth={ring} />
      )}
      <Rect x={6.5} y={5} width={11} height={12} rx={2.5} fill={body} />
      <Rect x={8} y={6.8} width={8} height={4.2} rx={1} fill={bg} />
      <Circle cx={9.2} cy={14.2} r={1} fill={bg} />
      <Circle cx={14.8} cy={14.2} r={1} fill={bg} />
      <Rect x={7.5} y={17} width={2} height={1.8} rx={0.6} fill={body} />
      <Rect x={14.5} y={17} width={2} height={1.8} rx={0.6} fill={body} />
    </Svg>
  );
}

/**
 * places:   [{ key, name, lat, lng, outlines? }] — 누를 수 있는 건물 (outlines: [[[lat, lng], ...], ...])
 * busStops: [{ id, name, lat, lng }] — 누를 수 있는 정류장. 고른 정류장(selectedStopId)은 주황 원
 */
export default function CampusMap({ places, selectedName, onPick, busStops, selectedStopId, onPickStop, padTop = 0, padBottom = 0, fadeTo = LAND }) {
  const [w, setW] = useState(0);
  const k = w / (X1 - X0); // 화면 픽셀 / 지도 픽셀
  const h = (Y1 - Y0) * k;
  const H = padTop + h + padBottom; // 위아래 여백(떠 있는 헤더·시트 자리)까지 포함한 전체 높이
  const at = (lat, lng) => ({ x: (px(lng) - X0) * k, y: (py(lat) - Y0) * k });
  const ring = (pts) =>
    pts
      .map(([lat, lng]) => {
        const p = at(lat, lng);
        return `${p.x.toFixed(1)},${p.y.toFixed(1)}`;
      })
      .join(' ');

  return (
    <View style={styles.wrap} onLayout={(e) => setW(e.nativeEvent.layout.width)}>
      {w > 0 && (
        <View style={{ width: w, height: H }}>
          {/* 캠퍼스 밖까지 이어지는 도로 (캠퍼스 사각형에서 길이 뚝 끊기지 않게) */}
          <CityRoads w={w} H={H} k={k} padTop={padTop} />

          <View style={[styles.layer, { top: padTop, width: w, height: h }]} pointerEvents="box-none">
          <BaseMap w={w} h={h} />

          {/* 건물 영역 (누를 수 있음) + 고른 건물 테두리 강조 */}
          <Svg width={w} height={h} style={StyleSheet.absoluteFill}>
            {places.map((p) => {
              const on = p.name === selectedName;
              if (p.outlines?.length) {
                return p.outlines.map((o, i) => (
                  <Polygon
                    key={`${p.key}-${i}`}
                    points={ring(o)}
                    // 누를 수 있는 건물은 바탕 건물보다 한 단계 밝게 + 옅은 테두리 → '누를 수 있다'가 보여요.
                    // 고른 건물은 주황 30% 채우기 + 주황 테두리 2px (바탕 지도에 빠진 건물도 이렇게 직접 그려요)
                    fill={on ? C.blue : PLACE_FILL}
                    fillOpacity={on ? 0.3 : 1}
                    stroke={on ? C.blue : PLACE_LINE}
                    strokeWidth={on ? 2 : 1}
                    strokeLinejoin="round"
                    onPress={() => onPick(p)}
                  />
                ));
              }
              // 테두리 정보가 없는 건물(직접 위치 저장한 건물): 고르면 파란 원으로 표시
              if (!on) return null;
              const c = at(p.lat, p.lng);
              return <Circle key={p.key} cx={c.x} cy={c.y} r={10} fill={C.blue} fillOpacity={0.18} stroke={C.blue} strokeWidth={2.5} />;
            })}
          </Svg>
          </View>

          {/* 위(헤더 밑)·아래(시트와 만나는 곳)를 부드럽게 흐려요. 이름·정류장은 이 위에 그려서 흐려지지 않아요 */}
          <EdgeFade w={w} H={H} topH={padTop * 0.9} bottomH={padBottom + 40} bottomColor={fadeTo} />

          <View style={[styles.layer, { top: padTop, width: w, height: h }]} pointerEvents="box-none">
          {/* 건물 이름 (이름을 눌러도 골라져요) */}
          {places.map((p) => {
            const { x, y } = at(p.lat, p.lng);
            const on = p.name === selectedName;
            const left = Math.max(2, Math.min(w - LABEL_W - 2, x - LABEL_W / 2));
            // 고른 건물 이름은 주황 채우기를 가리지 않게 건물 아래쪽 바깥으로 살짝 빼요
            const bottom = on && p.outlines?.length ? Math.max(...p.outlines.flat().map(([la, ln]) => at(la, ln).y)) : null;
            const top = bottom != null ? bottom + 3 : y - LABEL_H / 2;
            return (
              <Pressable
                key={p.key}
                onPress={() => onPick(p)}
                hitSlop={4}
                style={[styles.labelBox, { left, top }, on && { zIndex: 2 }]}
              >
                <Text style={[styles.label, on && styles.labelOn]} numberOfLines={1}>
                  {p.name}
                </Text>
              </Pressable>
            );
          })}

          {/* 정류장 (건물 이름보다 위에 놓여서 겹쳐도 정류장이 눌려요) */}
          {busStops.map((s) => {
            const { x, y } = at(s.lat, s.lng);
            const on = s.id === selectedStopId;
            const size = on ? STOP_SIZE : STOP_SIZE_OFF;
            const left = Math.max(2, Math.min(w - LABEL_W - 2, x - LABEL_W / 2));
            return (
              <Pressable
                key={s.id}
                onPress={() => onPickStop(s)}
                hitSlop={6 + (STOP_SIZE - size) / 2}
                style={[styles.stopBox, { left, top: y - size / 2 }]}
              >
                <View style={{ width: size, height: size, marginLeft: x - left - size / 2 }}>
                  {on && <View style={styles.glow} pointerEvents="none" />}
                  <BusIcon size={size} on={on} />
                </View>
                <Text style={[styles.stopLabel, on && styles.stopLabelOn]} numberOfLines={1}>
                  {s.name}
                </Text>
              </Pressable>
            );
          })}

          <Pressable style={styles.attr} onPress={() => Linking.openURL('https://www.openstreetmap.org/copyright')}>
            <Text style={styles.attrText}>© OpenStreetMap</Text>
          </Pressable>
          </View>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { overflow: 'hidden', backgroundColor: LAND },
  layer: { position: 'absolute', left: 0 },
  labelBox: { position: 'absolute', width: LABEL_W, height: LABEL_H, justifyContent: 'center' },
  label: {
    textAlign: 'center',
    fontSize: 10,
    fontWeight: '600',
    color: C.sub,
    textShadowColor: LAND,
    textShadowRadius: 3,
    textShadowOffset: { width: 0, height: 0 },
  },
  // 고른 건물 이름: 주황 글자 + 검은 halo (주황 채우기 위·아래 어디서든 또렷하게)
  labelOn: { fontSize: 12, fontWeight: '800', color: C.blue, textShadowColor: '#000000', textShadowRadius: 4 },
  stopBox: { position: 'absolute', width: LABEL_W, zIndex: 3 },
  glow: {
    position: 'absolute',
    width: STOP_SIZE * GLOW,
    height: STOP_SIZE * GLOW,
    borderRadius: (STOP_SIZE * GLOW) / 2,
    left: (STOP_SIZE - STOP_SIZE * GLOW) / 2,
    top: (STOP_SIZE - STOP_SIZE * GLOW) / 2,
    backgroundColor: C.blue,
    opacity: 0.18,
  },
  stopLabel: {
    textAlign: 'center',
    fontSize: 10,
    fontWeight: '700',
    color: 'rgba(255,255,255,0.78)', // 회색 → 흰색 78%로 대비 올림
    marginTop: 1,
    textShadowColor: '#000000', // 어두운 halo
    textShadowRadius: 4,
    textShadowOffset: { width: 0, height: 0 },
  },
  stopLabelOn: { fontSize: 11, fontWeight: '800', color: C.blue },
  attr: { position: 'absolute', right: 0, bottom: 0, backgroundColor: 'rgba(20,20,20,0.7)', paddingHorizontal: 4 },  attrText: { fontSize: 9, color: C.gray },
});
