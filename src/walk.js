// 건물 → 정류장 걷는 시간 계산
//   거리: 두 좌표의 직선거리 × 우회 계수(실제 길은 돌아가니까)
//   경사: 토블러 공식(Tobler's hiking function)으로 오르막은 느리게, 완만한 내리막은 빠르게
//   개인화: 내 평지 걸음 속도 ÷ 토블러 평지 속도(5.04km/h) 비율을 곱함
import { DETOUR_FACTOR, SEC_PER_FLOOR } from './config';

/** 강의실 층 → 건물 출구(1층)까지 계단 시간.
 * 11/28: 설정의 '출구 층'(exitFloor)을 없애서 출구는 늘 1층으로 봐요. 예전에 저장된 exitFloor는 무시해요 */
export function stairSecs(building, floor) {
  if (!building || !Number.isFinite(floor)) return 0;
  const diff = floor - 1;
  return diff >= 0 ? diff * SEC_PER_FLOOR : -diff * SEC_PER_FLOOR * 1.5;
}

const TOBLER_FLAT = 6 * Math.exp(-3.5 * 0.05); // ≈ 5.04 km/h

export function distanceM(a, b) {
  const R = 6371000;
  const rad = (d) => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

function toblerKmh(slope) {
  return 6 * Math.exp(-3.5 * Math.abs(slope + 0.05));
}

const hasPoint = (p) => p && Number.isFinite(p.lat) && Number.isFinite(p.lng);

/**
 * @returns {{ secs, source: 'gps'|'manual', distM?, climbM?, baseSecs? }}
 *  climbM > 0 이면 정류장 쪽이 오르막, < 0 이면 내리막
 */
export function walkEstimate(building, stop, speedKmh) {
  // 보정은 정류장마다 (11/28 adjustByStop). 정류장별 값이 없으면 예전처럼 건물 하나의 adjustMin
  const adjust = (building.adjustByStop?.[stop?.id] ?? building.adjustMin ?? 0) * 60;

  if (!hasPoint(building) || !hasPoint(stop)) {
    return { secs: Math.max(0, (building.walkMin ?? 0) * 60), source: 'manual' };
  }

  const distM = distanceM(building, stop) * DETOUR_FACTOR;
  const climbM =
    Number.isFinite(building.elev) && Number.isFinite(stop.elev) ? stop.elev - building.elev : 0;
  const slope = distM > 0 ? Math.max(-0.3, Math.min(0.3, climbM / distM)) : 0;
  const kmh = toblerKmh(slope) * (speedKmh / TOBLER_FLAT);
  const baseSecs = distM / (kmh / 3.6);

  return { secs: Math.max(0, baseSecs + adjust), baseSecs, distM, climbM, source: 'gps' };
}

export function walkLabel(secs) {
  const s = Math.round(secs);
  const m = Math.floor(s / 60);
  const r = s % 60;
  if (m === 0) return `${r}초`;
  return r ? `${m}분 ${r}초` : `${m}분`;
}

/** 칩 같은 좁은 곳용: 올림한 분 */
export function walkMinCeil(secs) {
  return Math.max(1, Math.ceil(secs / 60));
}

export function describe(est) {
  if (est.source === 'manual') return '위치 미저장 · 직접 입력한 시간';
  const parts = [est.distM >= 1000 ? `${(est.distM / 1000).toFixed(2)}km` : `${Math.round(est.distM)}m`];
  if (Math.abs(est.climbM) >= 2) parts.push(`${est.climbM > 0 ? '오르막' : '내리막'} ${Math.round(Math.abs(est.climbM))}m`);
  else parts.push('평지');
  return parts.join(' · ');
}
