// 혼잡 추정: 버스가 '앞 정류장(단국대학교)'에 얼마나 오래 머물렀는지 재요.
// 사람이 많이 타면 문 열고 닫는 데 오래 걸리니까, 평소보다 길면 '많이 탔다'고 봐요.
// 측정은 앱을 켜 둔 동안만 쌓여요 (REFRESH_SEC마다 위치를 받을 때마다 갱신).
//
// 버스 GPS가 정류장 DWELL_ZONE_M 안에 있던 시간을 재요. (11/25부터)
// TAGO 순번은 한 정거장 늦게 바뀌어서, 순번만 보면 다음 정류장(단국대입구)까지 가는 시간과
// 거기서 정차한 시간까지 섞여요. GPS나 정류장 좌표가 없을 때만 예전처럼 순번으로 재요.
import { DWELL_CROWDED_SEC, CROWD_MEMORY_MIN, DWELL_ZONE_M, DWELL_ZONE_EXIT_M } from './config';
import { distanceM } from './walk';

const hasPt = (p) => p && Number.isFinite(p.lat) && Number.isFinite(p.lng);

export function createTracker(seed = []) {
  return { seen: {}, history: [...seed] };
}

/**
 * 새 위치 정보가 올 때마다 호출.
 * altStop: 앞 정류장 { lat, lng }
 * altOrdOf(bus): 그 버스 노선에서 앞 정류장의 순번 (노선마다 달라요. 없으면 null)
 */
export function updateTracker(tr, locations, altStop, altOrdOf, now = Date.now()) {
  const gps = hasPt(altStop);
  // TAGO 순번이 늦게 바뀌니까 정류장 앞에 있을 땐 순번이 '앞 정류장' 또는 그 바로 전이에요.
  // 순번도 같이 보는 건 다른 방향 버스가 근처 길을 지나가는 걸 빼려는 것
  const isHere = (b, ao) => {
    if (!gps || !hasPt(b)) return b.ord === ao;
    if (b.ord !== ao && b.ord !== ao - 1) return false;
    return distanceM(b, altStop) <= (tr.seen[b.vehicle] ? DWELL_ZONE_EXIT_M : DWELL_ZONE_M);
  };

  const atAlt = new Set();
  for (const b of locations) {
    const ao = altOrdOf(b);
    if (!b.vehicle || ao == null || !isHere(b, ao)) continue;
    atAlt.add(b.vehicle);
    const rec = tr.seen[b.vehicle];
    if (rec) rec.last = now;
    else tr.seen[b.vehicle] = { first: now, last: now };
  }

  for (const [vehicle, rec] of Object.entries(tr.seen)) {
    if (atAlt.has(vehicle)) continue;
    const bus = locations.find((b) => b.vehicle === vehicle);
    // 정류장을 떠났으면 측정 완료. 순번이 정류장 앞쪽으로 되돌아간 경우는 데이터 오류로 보고 버림
    //   GPS: 순번이 '앞 정류장 바로 전' 이상이면 떠난 것 (순번이 늦게 바뀌어서 아직 그대로일 수 있어요)
    //   순번만: 순번이 앞 정류장을 넘어가야 떠난 것
    const ao = bus ? altOrdOf(bus) : null;
    const left = !bus || ao == null || (gps ? bus.ord >= ao - 1 : bus.ord > ao);
    if (left) {
      tr.history.push({ vehicle, dwellSecs: (rec.last - rec.first) / 1000, at: rec.last });
    }
    delete tr.seen[vehicle];
  }

  const cutoff = now - CROWD_MEMORY_MIN * 60 * 1000;
  tr.history = tr.history.filter((h) => h.at >= cutoff).slice(-12);
}

/** 지금 앞 정류장에 머무르는 중이면 몇 초째인지 */
export function dwellingNow(tr, vehicle, now = Date.now()) {
  const rec = tr.seen[vehicle];
  return rec ? (now - rec.first) / 1000 : null;
}

/** 이 버스가 앞 정류장에서 사람을 많이 태운 것 같은지 */
export function crowdedInfo(tr, vehicle, now = Date.now()) {
  if (!vehicle) return null;
  const cur = dwellingNow(tr, vehicle, now);
  if (cur != null && cur >= DWELL_CROWDED_SEC) return { dwellSecs: cur, ongoing: true };
  const h = [...tr.history].reverse().find((x) => x.vehicle === vehicle && now - x.at < 20 * 60 * 1000);
  if (h && h.dwellSecs >= DWELL_CROWDED_SEC) return { dwellSecs: h.dwellSecs, ongoing: false };
  return null;
}

/** 최근 측정 요약 */
export function summary(tr) {
  const measured = tr.history;
  const crowded = measured.filter((h) => h.dwellSecs >= DWELL_CROWDED_SEC);
  const lastTwo = measured.slice(-2);
  return {
    measured,
    crowded,
    recentlyCrowded: lastTwo.some((h) => h.dwellSecs >= DWELL_CROWDED_SEC),
  };
}
