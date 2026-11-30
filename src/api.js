// 국토교통부 TAGO 버스 API (천안 포함 전국 대부분 시·군 지원)
// 키는 앱에 없어요. 우리 중계 서버(api/tago.js, Vercel 서울)를 거쳐 불러요.
import { TAGO_PROXY_URL, etaSafeSec } from './config';
import * as demo from './demo';
import { serveReplay } from './replay';

const FETCH_TIMEOUT_MS = 10000;

export const isDemo = !TAGO_PROXY_URL.trim();

// op 이름은 api/tago.js 의 OPS 와 같아요
async function call(op, params) {
  // 기록 재생 중이면 버스 위치·도착 정보는 실제 기록에서 (replay.js)
  const replayed = serveReplay(op, params);
  if (replayed) return replayed;
  const qs = Object.entries({ op, ...params })
    .map(([k, v]) => `${k}=${encodeURIComponent(v)}`)
    .join('&');

  // 응답이 안 오면 10초 뒤 포기해요 (멈춘 요청 하나 때문에 실시간 갱신이 끊기지 않게)
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS);
  let res, text;
  try {
    res = await fetch(`${TAGO_PROXY_URL.trim()}?${qs}`, { signal: ctrl.signal });
    text = await res.text();
  } catch (e) {
    if (e?.name === 'AbortError') throw new Error('응답이 늦어요. 잠시 뒤 다시 시도할게요');
    // fetch 자체가 실패 = 인터넷이 끊겼거나 서버에 닿지 못함 ("Failed to fetch" / "Network request failed")
    throw new Error('인터넷에 연결되어 있지 않아요. 연결되면 바로 다시 불러올게요');
  } finally {
    clearTimeout(timer);
  }

  let json;
  try {
    json = JSON.parse(text);
  } catch {
    // 키 오류는 JSON이 아니라 XML로 와요
    if (text.includes('SERVICE_KEY')) throw new Error('API 키가 아직 활성화되지 않았거나 잘못됐어요');
    if (text.includes('LIMITED')) throw new Error('오늘 API 호출 한도를 넘었어요');
    if (!res.ok) throw new Error(`중계 서버 오류 (${res.status})`);
    throw new Error(`API 응답을 읽을 수 없어요 (${res.status})`);
  }

  const header = json?.response?.header;
  if (header && String(header.resultCode) !== '00') {
    // TAGO는 접속이 몰리면 "가용한 세션이 존재하지 않습니다 (30/30)"로 거절해요 (보통 25~50초 뒤 회복)
    if (String(header.resultMsg).includes('세션')) throw new Error('버스 정보 서버(국토교통부)가 붐벼요. 잠시 뒤 다시 불러올게요');
    throw new Error(header.resultMsg || 'API 오류');
  }
  const item = json?.response?.body?.items?.item;
  const out = !item ? [] : Array.isArray(item) ? item : [item];
  // 중계 서버 캐시에서 몇 초 묵은 값인지 (CDN이 Age 헤더로 알려줘요). 카운트다운 시작점을 그만큼 앞당겨요
  out.ageSec = Math.max(0, Number(res.headers?.get?.('age')) || 0);
  return out;
}

// 종점 이름 고정: 11/28 TAGO 노선 정보가 CAB285000007의 종점을 '대림한숲아파트'(실제로는 14번째 중간 정류장)로
// 바꿔서 줬어요. 정류장 목록의 마지막은 여전히 두정한성아파트(43번째)라서 이름만 틀린 거예요.
// 앱 곳곳이 '두정한성'이라는 이름을 기준으로 쓰니까(목록 2대 제한 등) 11번 두 노선은 이름을 고정해요.
const ROUTE_DEST = { CAB285000006: '두정우남', CAB285000007: '두정한성' };
const ROUTE_START = { CAB285000006: '두정우성', CAB285000007: '두정우남' };

/** 버스 번호로 노선 찾기 (상행/하행 등 여러 개가 나올 수 있어요) */
export async function getRoutes(routeNo) {
  if (isDemo) return demo.getRoutes();
  const items = await call('routes',{ routeNo });
  const exact = items.filter((r) => String(r.routeno) === String(routeNo));
  return (exact.length ? exact : items).map((r) => {
    const dest = ROUTE_DEST[r.routeid] ?? String(r.endnodenm ?? '?').replace(/아파트$/, ''); // 두정우남아파트 → 두정우남
    const start = ROUTE_START[r.routeid] ?? String(r.startnodenm ?? '?').replace(/아파트$/, '');
    return {
      id: r.routeid,
      no: String(r.routeno),
      dest,
      label: `${dest}행 (${start} 출발)`,
    };
  });
}

/** 정류장에 오는 모든 노선의 도착정보 (11번 두 방향을 한 번에 받으려고 노선 지정 없이 불러요) */
export async function getStopArrivals(stopId) {
  if (isDemo) return (await demo.getArrivals(stopId)).map((a) => ({ ...a, routeId: demo.DEMO_ROUTE.id }));
  const items = await call('stopArrivals',{ nodeId: stopId });
  return items
    .map((a) => ({
      routeId: a.routeid,
      vehicle: String(a.vehicleno ?? ''),
      // TAGO 예측을 '버스가 빠르면 이때 와요' 쪽으로 당겨요 (config.js ETA_SAFE_SEC). 놓치지 않는 게 우선
      secs: Math.max(0, Number(a.arrtime) - etaSafeSec(stopId, a.routeid, Number(a.arrprevstationcnt))),
      rawSecs: Number(a.arrtime),
      stopsAway: Number(a.arrprevstationcnt),
      ageSec: items.ageSec ?? 0,
    }))
    .filter((a) => Number.isFinite(a.secs))
    .sort((a, b) => a.secs - b.secs);
}

/** 노선이 지나는 정류장 목록 (순서대로) */
export async function getStops(routeId) {
  if (isDemo) return demo.getStops();
  const items = await call('stops',{ routeId });
  return items
    .map((s) => ({
      id: s.nodeid,
      name: s.nodenm,
      ord: Number(s.nodeord),
      lat: Number(s.gpslati),
      lng: Number(s.gpslong),
    }))
    .sort((a, b) => a.ord - b.ord);
}

/** 노선 위 버스들의 실시간 위치 */
export async function getBusLocations(routeId) {
  if (isDemo) return demo.getBusLocations();
  const items = await call('locations',{ routeId });
  return items.map((b) => ({
    vehicle: String(b.vehicleno ?? ''),
    ord: Number(b.nodeord),
    stopId: b.nodeid,
    stopName: b.nodenm,
    lat: Number(b.gpslati), // 실제 버스 GPS (정체 감지용)
    lng: Number(b.gpslong),
  }));
}

/** 특정 정류장에 이 노선 버스가 도착하기까지 남은 시간 */
export async function getArrivals(stopId, routeId) {
  if (isDemo) return demo.getArrivals(stopId);
  const items = await call('arrivals', {
    nodeId: stopId,
    routeId,
  });
  return items
    .map((a) => ({
      vehicle: String(a.vehicleno ?? ''),
      secs: Number(a.arrtime),
      stopsAway: Number(a.arrprevstationcnt),
    }))
    .filter((a) => Number.isFinite(a.secs))
    .sort((a, b) => a.secs - b.secs);
}
