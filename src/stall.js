// 정체 감지: 버스가 신호 대기로 보기엔 너무 오래 제자리에 있으면 알려줘요.
// TAGO 위치정보는 실제 버스 GPS를 20~40초마다 갱신해요 (천안 실측).
import { STALL_MOVE_M, STALL_WARN_SEC, STALL_ALERT_SEC } from './config';
import { distanceM } from './walk';

export function createStallTracker() {
  return {}; // vehicle → { lat, lng, since }
}

/** 새 위치 정보가 올 때마다 호출. 25m 넘게 움직이면 '마지막으로 움직인 시각'을 갱신해요. */
export function updateStall(tr, locations, now = Date.now()) {
  const seen = new Set();
  for (const b of locations) {
    if (!b.vehicle || !Number.isFinite(b.lat)) continue;
    seen.add(b.vehicle);
    const rec = tr[b.vehicle];
    if (!rec || distanceM(rec, b) >= STALL_MOVE_M) {
      tr[b.vehicle] = { lat: b.lat, lng: b.lng, since: now };
    }
  }
  for (const v of Object.keys(tr)) if (!seen.has(v)) delete tr[v]; // 운행 끝난 버스
}

/**
 * @returns null | { secs, level: 'warn'|'alert' }
 *  기점·종점에서는 원래 오래 대기하니까 제외해요.
 */
export function stallInfo(tr, bus, now = Date.now()) {
  if (!bus) return null;
  const rec = tr[bus.vehicle];
  if (!rec) return null;
  if (bus.ord <= 1 || bus.ord >= (bus.lastOrd ?? Infinity)) return null;
  const secs = (now - rec.since) / 1000;
  if (secs >= STALL_ALERT_SEC) return { secs, level: 'alert' };
  if (secs >= STALL_WARN_SEC) return { secs, level: 'warn' };
  return null;
}

export function stallMessage(info, where) {
  const m = Math.floor(info.secs / 60);
  const place = where ? `${where} 근처에서 ` : '';
  return info.level === 'alert'
    ? `타려는 버스가 ${place}${m}분째 전혀 움직이지 않아요. 사고나 고장 같은 일이 생겼을 수도 있어요. 다음 버스도 함께 확인하세요.`
    : `타려는 버스가 ${place}${m}분째 움직이지 않아요. 신호 대기치고는 길어요 — 길이 막힌 것 같아요. 도착이 늦어질 수 있어요.`;
}
