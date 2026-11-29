// 11번 버스 '캠퍼스에서 타면 각 정류장에 몇 시에 도착하나' 기록기
//   단국대학교(또는 단국대입구)를 지난 버스를 끝까지 따라가며, 이후 정류장마다 처음 도착한 시각을 남겨요.
//   나중에 '몇 시에 도착할까요?' 기능(시간대·요일별 평균 소요 시간)에 쓸 데이터예요.
//
// 실행:  node tools/trip-log.mjs --until "2026-11-23 23:00"
//        (노드만 있으면 돼서 노트북이든 학교 서버든 같은 파일로 돌아가요)
// 결과:  data/trip-times.csv — 한 줄 = 한 번의 운행(trip)에서 한 정류장
//   trip_id        같은 운행끼리 묶는 값 (날짜_차량_단국대학교 도착시각)
//   at_dku         단국대학교에 처음 찍힌 시각 (이 버스를 단국대학교에서 탄다면 대략 이때)
//   at_entrance    단국대입구에 처음 찍힌 시각
//   arrived        그 정류장에 처음 찍힌 시각
//   min_from_dku / min_from_entrance   탄 정류장에서 여기까지 걸린 분 (소수 1자리)
//   interp         1이면 조회 사이에 지나가 버려서 앞뒤 시각으로 어림한 값
//
// 정확도: 버스 위치는 POLL_SEC마다 받아요. '정류장에 처음 찍힌 시각'은 실제보다 최대 POLL_SEC 늦을 수 있어요.
// API: 우리 중계 서버(/api/tago, 서울 CDN 5초 캐시)를 거쳐서, 앱과 같은 요청은 한 번만 TAGO까지 가요.
//
// (11/23 추가) 도착 예측 정확도 측정용 — 07~23시에만:
//  data/eta-preds.csv   매 조회의 TAGO 도착 예측 (단국대학교·단국대입구): 받은 시각, 남은 초, n정거장 전,
//                       anchor = 그 값을 처음 본 시각 (앱이 카운트다운을 시작하는 기준과 같아요)
//  data/campus-pos.csv  캠퍼스 근처 버스의 위치(순번·GPS). 실제 도착 판정용 —
//                       캠퍼스 순환 도로는 올라가는 길에 두 정류장 옆을 지나가서 GPS 거리만으로는 틀려요.
//                       순번(단국대학교 이후인지)과 함께 남겨서 '나가는 길'에서만 도착으로 봐요.
import { appendFileSync, existsSync, mkdirSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';

const PROXY = process.env.TAGO_PROXY ?? 'https://bus-app-phi.vercel.app/api/tago';
const POLL_SEC = 25;
const MISSING_POLLS = 4; // 이만큼 연속으로 안 보이면 운행 끝(차고지·노선 바꿈)으로 봐요
const ROUTES = { CAB285000006: '두정우남행', CAB285000007: '두정한성행' };
const DKU = 'CAB285001478'; // 단국대학교
const ENTRANCE = 'CAB285071397'; // 단국대입구
const OUT = join(dirname(fileURLToPath(import.meta.url)), '..', 'data', 'trip-times.csv');
const DAYS = ['일', '월', '화', '수', '목', '금', '토'];

const arg = (name) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : null;
};
const until = arg('until') ? new Date(arg('until').replace(' ', 'T') + '+09:00') : new Date(Date.now() + 6 * 3600e3);

// 한국 시각 문자열 (서버 시간대와 상관없이)
const kst = (d) => new Date(d.getTime() + 9 * 3600e3);
const ymd = (d) => kst(d).toISOString().slice(0, 10);
const hms = (d) => kst(d).toISOString().slice(11, 19);
const weekday = (d) => DAYS[kst(d).getUTCDay()];
const log = (...a) => console.log(hms(new Date()), ...a);

async function api(q) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 15000);
  try {
    const res = await fetch(`${PROXY}?${q}`, { signal: ctrl.signal });
    const j = await res.json();
    if (j?.response?.header && String(j.response.header.resultCode) !== '00') throw new Error(j.response.header.resultMsg);
    const it = j?.response?.body?.items?.item;
    return !it ? [] : Array.isArray(it) ? it : [it];
  } finally {
    clearTimeout(timer);
  }
}

// 노선별 정류장 (ord → {id, name}) 과 캠퍼스 정류장 순번
const routeStops = {};
for (const rid of Object.keys(ROUTES)) {
  const stops = (await api(`op=stops&routeId=${rid}`)).map((s) => ({ ord: Number(s.nodeord), id: s.nodeid, name: s.nodenm }));
  routeStops[rid] = {
    byOrd: new Map(stops.map((s) => [s.ord, s])),
    last: Math.max(...stops.map((s) => s.ord)),
    dku: stops.find((s) => s.id === DKU)?.ord,
    entrance: stops.find((s) => s.id === ENTRANCE)?.ord,
  };
}

mkdirSync(dirname(OUT), { recursive: true });
if (!existsSync(OUT)) {
  appendFileSync(OUT, '﻿trip_id,date,weekday,route,vehicle,at_dku,at_entrance,stop_ord,stop_name,arrived,min_from_dku,min_from_entrance,interp\n');
}
const PREDS_OUT = join(dirname(OUT), 'eta-preds.csv');
const POS_OUT = join(dirname(OUT), 'campus-pos.csv');
if (!existsSync(PREDS_OUT)) appendFileSync(PREDS_OUT, '﻿date,time,stop,route,secs,stops_away,anchor,vehicle\n'); // vehicle: 11/29부터 (그 전 줄엔 없어요)
if (!existsSync(POS_OUT)) appendFileSync(POS_OUT, '﻿date,time,route,vehicle,ord,lat,lng\n');
const ROUTE_POS_OUT = join(dirname(OUT), 'route-pos.csv'); // 노선 전체 버스 위치 (11/29부터, 07~23시)
if (!existsSync(ROUTE_POS_OUT)) appendFileSync(ROUTE_POS_OUT, '﻿date,time,route,vehicle,ord,lat,lng\n');
const ETA_HOURS = [7, 23]; // 이 시간대에만 예측·위치 기록 (밤엔 API 아끼기)
const predAnchors = new Map(); // 정류장|노선|n정거장전|남은초 -> 처음 본 시각
const STOP_NAME = { [DKU]: '단국대학교', [ENTRANCE]: '단국대입구' };

// vehicle -> { rid, ord, missing, trip: { firsts: Map(ord -> Date) } | null }
const track = new Map();

function writeTrip(v, rid, trip, why) {
  const rs = routeStops[rid];
  const f = trip.firsts;
  const ords = [...f.keys()].sort((a, b) => a - b);
  if (ords.length < 2) return; // 캠퍼스만 찍히고 끝난 건 버려요
  // 조회 사이에 건너뛴 정류장은 앞뒤 시각으로 고르게 어림
  const rows = [];
  for (let i = 0; i < ords.length; i++) {
    rows.push({ ord: ords[i], t: f.get(ords[i]), interp: 0 });
    const next = ords[i + 1];
    if (next == null) continue;
    const a = f.get(ords[i]).getTime();
    const b = f.get(next).getTime();
    for (let k = ords[i] + 1; k < next; k++) rows.push({ ord: k, t: new Date(a + ((b - a) * (k - ords[i])) / (next - ords[i])), interp: 1 });
  }
  const atDku = f.get(rs.dku) ?? null;
  const atEnt = f.get(rs.entrance) ?? null;
  const start = atDku ?? atEnt;
  const id = `${ymd(start)}_${v}_${hms(start).replace(/:/g, '')}`;
  const min = (t, from) => (from && t >= from ? ((t - from) / 60000).toFixed(1) : '');
  const lines = rows.map((r) =>
    [
      id,
      ymd(start),
      weekday(start),
      ROUTES[rid],
      v,
      atDku ? hms(atDku) : '',
      atEnt ? hms(atEnt) : '',
      r.ord,
      (rs.byOrd.get(r.ord)?.name ?? '').replace(/,/g, ' '),
      hms(r.t),
      min(r.t, atDku),
      min(r.t, atEnt),
      r.interp,
    ].join(',')
  );
  appendFileSync(OUT, lines.join('\n') + '\n');
  const lastRow = rows[rows.length - 1];
  log(`기록 ${ROUTES[rid]} ${v}: ${hms(start)} 캠퍼스 → ${rs.byOrd.get(lastRow.ord)?.name} ${hms(lastRow.t)} (${rows.length}개 정류장, ${why})`);
}

function endTrip(v, why) {
  const s = track.get(v);
  if (s?.trip) writeTrip(v, s.rid, s.trip, why);
  if (s) s.trip = null;
}

log(`기록 시작 → ${ymd(until)} ${hms(until)} 까지, ${POLL_SEC}초 간격, 파일 ${OUT}`);
let stopping = false;
const shutdown = () => {
  if (stopping) return;
  stopping = true;
  for (const v of track.keys()) endTrip(v, '기록 종료');
  log('기록 끝');
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

while (Date.now() < until.getTime()) {
  const now = new Date();
  const seen = new Map(); // vehicle -> { rid, ord, lat, lng }
  let ok = true;
  for (const rid of Object.keys(ROUTES)) {
    try {
      for (const b of await api(`op=locations&routeId=${rid}`)) {
        const v = String(b.vehicleno ?? '');
        if (v) seen.set(v, { rid, ord: Number(b.nodeord), lat: Number(b.gpslati), lng: Number(b.gpslong) });
      }
    } catch (e) {
      ok = false;
      log('API 오류:', e.message);
    }
  }
  // 도착 예측 정확도 측정 (07~23시)
  const hour = kst(now).getUTCHours();
  if (hour >= ETA_HOURS[0] && hour < ETA_HOURS[1]) {
    for (const sid of [DKU, ENTRANCE]) {
      try {
        const lines = [];
        const keep = new Set();
        for (const a of await api(`op=stopArrivals&nodeId=${sid}`)) {
          if (!ROUTES[a.routeid]) continue;
          const k = `${sid}|${a.routeid}|${a.arrprevstationcnt}|${a.arrtime}`;
          keep.add(k);
          if (!predAnchors.has(k)) predAnchors.set(k, now);
          // 11/29: 끝에 차량 번호 추가 → 분석에서 '그 버스의 예측'과 '그 버스의 실제 도착'을 정확히 짝지어요
          //   (전엔 조회마다 가장 가까운 버스 예측만 써서, 앞 버스가 목록에서 빠지면 뒤 버스 예측과 섞였어요)
          //   TAGO 도착 정보엔 차량 번호가 없어서, 같은 조회의 위치 정보에서 '정류장 순번 − 남은 정거장 수'에 있는 버스를 찾아요.
          //   딱 한 대일 때만 적고, 없거나 여러 대면 비워요
          const rs = routeStops[a.routeid];
          const stopOrd = sid === DKU ? rs?.dku : rs?.entrance;
          const cand = stopOrd == null ? [] : [...seen].filter(([, b]) => b.rid === a.routeid && b.ord === stopOrd - Number(a.arrprevstationcnt));
          const vehicle = cand.length === 1 ? cand[0][0] : '';
          lines.push([ymd(now), hms(now), STOP_NAME[sid], ROUTES[a.routeid], a.arrtime, a.arrprevstationcnt, hms(predAnchors.get(k)), vehicle].join(','));
        }
        // 11/26 수정: 이번 조회에 없는 값의 기준 시각은 지워요. 앱처럼 '직전 조회와 같은 값'일 때만 이어 써요.
        //   (전엔 몇 시간 뒤 같은 값이 다시 나와도 옛 시각을 써서 anchor 열이 틀렸어요 → 분석은 tools/eta-fix.mjs가 다시 계산)
        for (const k of predAnchors.keys()) if (k.startsWith(`${sid}|`) && !keep.has(k)) predAnchors.delete(k);
        if (lines.length) appendFileSync(PREDS_OUT, lines.join('\n') + '\n');
      } catch (e) {
        log('도착 예측 오류:', e.message);
      }
    }
    // 캠퍼스 근처(단국대학교 3정거장 전 ~ 단국대입구 다음) 버스 위치
    const pos = [];
    for (const [v, b] of seen) {
      const rs = routeStops[b.rid];
      if (b.ord >= rs.dku - 3 && b.ord <= rs.entrance + 1) pos.push([ymd(now), hms(now), ROUTES[b.rid], v, b.ord, b.lat, b.lng].join(','));
    }
    if (pos.length) appendFileSync(POS_OUT, pos.join('\n') + '\n');
    // 11/29: 노선 전체 버스 위치도 남겨요 → 나중에 '버스가 지금 여기 있으면 캠퍼스까지 몇 분'을 TAGO 없이 직접 계산(우리만의 예측)
    //   지금 앱의 '위치 기준' 안전 시간(config.js GPS_SAFE_SEC)도 4정거장보다 먼 곳은 어림값이라 이걸로 다시 재요
    const all = [];
    for (const [v, b] of seen) all.push([ymd(now), hms(now), ROUTES[b.rid], v, b.ord, b.lat, b.lng].join(','));
    if (all.length) appendFileSync(ROUTE_POS_OUT, all.join('\n') + '\n');
    if (predAnchors.size > 5000) predAnchors.clear(); // 오래된 기준값 정리
  }
  if (ok) {
    for (const [v, cur] of seen) {
      const rs = routeStops[cur.rid];
      let s = track.get(v);
      if (!s) {
        s = { rid: cur.rid, ord: cur.ord, missing: 0, trip: null };
        track.set(v, s);
      }
      // 노선이 바뀌었거나 순번이 뒤로 갔으면(새 운행) 이전 운행 마무리
      if (s.rid !== cur.rid || cur.ord < s.ord) endTrip(v, s.rid !== cur.rid ? '노선 바뀜' : '새 운행');
      s.rid = cur.rid;
      s.missing = 0;
      // 단국대학교·단국대입구에서 운행 기록 시작 (처음 봤을 때 이미 지나 있었으면 시작 안 함)
      if (!s.trip && (cur.ord === rs.dku || cur.ord === rs.entrance)) s.trip = { firsts: new Map() };
      if (s.trip && !s.trip.firsts.has(cur.ord)) s.trip.firsts.set(cur.ord, now);
      s.ord = cur.ord;
      if (s.trip && cur.ord >= rs.last) endTrip(v, '종점');
    }
    for (const [v, s] of track) {
      if (seen.has(v)) continue;
      if (++s.missing >= MISSING_POLLS) {
        endTrip(v, '사라짐');
        track.delete(v);
      }
    }
  }
  await new Promise((r) => setTimeout(r, POLL_SEC * 1000));
}
shutdown();
