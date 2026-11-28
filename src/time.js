import { SEC_PER_STOP, TURN_SEC, ESTIMATE_LOW, ESTIMATE_HIGH } from './config';

/**
 * 도착정보 API 결과(가까운 1~2대)에 위치정보로 추정한 뒤차들을 이어 붙여
 * "다가오는 버스" 목록을 만들어요.
 */
const MATCH_STOPS = 2; // 도착정보의 'n정거장 전'이 실제 위치와 이만큼까지 어긋나도 같은 버스로 봐요

export function buildUpcoming(arrivals, locations, stopOrd) {
  // 천안 TAGO 도착정보는 차량번호를 비워 보내고, 'n정거장 전'도 위치정보보다 늦게 바뀌어요.
  // 그래서 가까운 순서로 아직 안 쓴 버스 중 가장 가까운 위치(±2정거장)의 차량을 붙이고, 정거장 수는 실제 위치로 바꿔요.
  const ahead = locations.filter((b) => b.ord <= stopOrd);
  const used = new Set();
  const list = [...arrivals]
    .sort((a, b) => a.stopsAway - b.stopsAway)
    .map((a) => {
      let match = a.vehicle ? ahead.find((b) => b.vehicle === a.vehicle) : null;
      if (!match) {
        let best = MATCH_STOPS + 1;
        for (const b of ahead) {
          const d = Math.abs(stopOrd - b.ord - a.stopsAway);
          if (!used.has(b.vehicle) && d < best) {
            best = d;
            match = b;
          }
        }
      }
      if (match) used.add(match.vehicle);
      return {
        ...a,
        vehicle: a.vehicle || match?.vehicle || '',
        stopsAway: match ? stopOrd - match.ord : a.stopsAway,
        estimated: false,
      };
    });
  const farthest = list.reduce((m, a) => Math.max(m, a.stopsAway), -1);

  for (const b of ahead) {
    if (used.has(b.vehicle)) continue; // 도착정보에 이미 있는 버스
    const stopsAway = stopOrd - b.ord;
    if (list.length && stopsAway <= farthest) continue; // 도착정보 범위 안인데 안 잡힌 버스는 도착정보를 믿어요
    list.push({ vehicle: b.vehicle, stopsAway, secs: stopsAway * SEC_PER_STOP, estimated: true });
  }
  return list.sort((a, b) => a.secs - b.secs);
}

const TERMINUS_NEAR = 3; // 반대 노선 종점까지 이 정거장 수 안에 있으면 곧 이 노선 기점 버스가 돼요

/**
 * 같은 번호의 여러 노선(11번: 두정우남행 / 두정한성행)을 합쳐 내 정류장의 "다가오는 버스" 목록을 만들어요.
 *  variants: [{ id, dest, stops, len }]
 *  arrivals: [{ routeId, vehicle, secs, stopsAway }]  (정류장 기준 모든 노선 도착정보)
 *  locations: [{ routeId, vehicle, ord, ... }]
 * 노선이 2개면 한쪽 종점이 다른 쪽 기점이라(두정우남), 지금 반대 노선을 달리는 버스가
 * 종점에서 돌아 이 노선으로 다시 오는 것도 '추정'으로 넣어요.
 */
export function buildUpcomingAll(variants, stopId, arrivals, locations) {
  const ordIn = (v) => v.stops.find((s) => s.id === stopId)?.ord;
  const all = [];
  for (const v of variants) {
    const myOrd = ordIn(v);
    if (myOrd == null) continue; // 이 정류장을 안 지나는 노선
    const tag = { routeId: v.id, dest: v.dest };
    const own = buildUpcoming(
      arrivals.filter((a) => a.routeId === v.id),
      locations.filter((b) => b.routeId === v.id),
      myOrd
    );
    const other = variants.length === 2 ? variants.find((o) => o.id !== v.id) : null;
    // 도착정보에 기점(1~2번째 정류장) 근처 버스가 있는데 위치정보로는 이 노선에 그런 버스가 없으면,
    // 반대 노선 종점에 거의 다 온 버스를 미리 잡은 것일 수 있어요 → 그 버스와 같은 것으로 보고 한 번만 넣어요.
    const orphans = own.filter((b) => !b.estimated && !b.vehicle && myOrd - b.stopsAway <= 2);
    const nearEnd = other
      ? locations
          .filter((b) => b.routeId === other.id && other.len - b.ord <= TERMINUS_NEAR)
          .sort((a, b) => b.ord - a.ord)
      : [];
    const merged = new Set();
    orphans.sort((a, b) => a.secs - b.secs).forEach((o, i) => {
      const b = nearEnd[i];
      if (!b) return;
      o.vehicle = b.vehicle;
      merged.add(b.vehicle);
    });
    all.push(...own.map((b) => ({ ...b, ...tag })));
    if (!other) continue;

    // 반대 노선 버스는 캠퍼스를 지나기 전이든 후든 종점에서 돌아 이 노선으로 다시 와요.
    // (캠퍼스 전이면 반대 노선으로 한 번 지나간 뒤 다시 오는 것 — 방향을 골라서 보니 중복으로 안 보여요)
    // 종점에서 바꿔 타는 순간엔 같은 차량이 두 노선 위치에 다 잡힐 수 있어요
    const ownVehicles = new Set([
      ...own.map((b) => b.vehicle).filter(Boolean),
      ...locations.filter((b) => b.routeId === v.id).map((b) => b.vehicle),
    ]);
    for (const b of locations) {
      if (b.routeId !== other.id) continue;
      if (merged.has(b.vehicle) || ownVehicles.has(b.vehicle)) continue; // 이미 이 노선 버스로 들어 있어요
      const stopsAway = other.len - b.ord + (myOrd - 1);
      all.push({ vehicle: b.vehicle, stopsAway, secs: stopsAway * SEC_PER_STOP + TURN_SEC, estimated: true, turn: true, ...tag });
    }
  }
  // 추정 버스(estimated)도 같이 돌려줘요. 화면에서는 따로 떼어 흐리게, 범위로만 보여주고
  // 출발 시각 계산·알림에는 쓰지 않아요 (HomeScreen 참고).
  return all.sort((a, b) => a.secs - b.secs);
}

/**
 * 추정 버스의 도착 시간을 '약 30~40분 뒤'처럼 5분 단위 범위로.
 * 정류장 수 × 평균 시간이라 실제와 많이 어긋날 수 있어서 일부러 넓게 잡아요.
 */
export function estimateRangeLabel(secs) {
  const min = secs / 60;
  const lo = Math.max(0, Math.floor((min * ESTIMATE_LOW) / 5) * 5);
  const hi = Math.max(lo + 5, Math.ceil((min * ESTIMATE_HIGH) / 5) * 5);
  return lo === 0 ? `약 ${hi}분 안에` : `약 ${lo}~${hi}분 뒤`;
}

/**
 * 버스 도착까지 etaSecs초, 걸어서 walkSecs초, 여유 bufferSecs초,
 * earliestSecs초 뒤부터 출발 가능(수업 중이면 수업 끝나는 시각)일 때
 *  - wait: 여유 있음. leaveSecs초 뒤에 출발
 *  - go:   출발 가능해지자마자(지금 또는 수업 끝나자마자) 나가야 탈 수 있음
 *  - run:  걸어서는 못 타지만 뛰면 탈 수 있음 (뛰는 속도 = 걷기의 2배, 최대 2분 단축)
 *  - miss: 못 탐
 */
export const RUN_MAX_SAVE_SECS = 120;

export function runSecsFor(walkSecs) {
  return Math.max(walkSecs / 2, walkSecs - RUN_MAX_SAVE_SECS);
}

export function planFor(etaSecs, walkSecs, bufferSecs, earliestSecs = 0) {
  const slack = etaSecs - walkSecs - bufferSecs;
  if (slack > earliestSecs) return { status: 'wait', leaveSecs: slack };
  if (etaSecs - walkSecs >= earliestSecs) return { status: 'go', leaveSecs: earliestSecs };
  if (etaSecs - runSecsFor(walkSecs) >= earliestSecs) return { status: 'run', leaveSecs: earliestSecs };
  return { status: 'miss', leaveSecs: null };
}

export function clockAfter(secs, now = Date.now()) {
  const d = new Date(now + secs * 1000);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

export function mmss(secs) {
  const s = Math.max(0, Math.round(secs));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

export function minLabel(secs) {
  if (secs < 60) return '곧 도착';
  return `${Math.floor(secs / 60)}분`;
}
