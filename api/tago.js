// TAGO 중계 서버 (Vercel 함수, 서울 리전 icn1 — vercel.json)
// 앱은 키 없이 여기를 부르고, TAGO 키는 이 서버의 환경변수 TAGO_KEY 에만 있어요.
//   GET /api/tago?op=routes&routeNo=11

const BASE = 'https://apis.data.go.kr/1613000';
const CITY_CODE = '34010'; // 천안시 — 다른 도시 조회에 쓰이지 않게 고정
const TIMEOUT_MS = 8000;

// 앱이 쓰는 API만 허용해요. 받을 수 있는 값도 정해 둬요.
// cache: Vercel CDN(서울)에 보관하는 초 — 그동안 같은 요청은 TAGO까지 가지 않아요.
// 실시간(위치·도착)은 5초만: 캐시가 길면 앱 카운트다운이 그만큼 늦게 보여요 (11/23: 10초 + 묵은 값 10초 → 5초로)
const REALTIME_CACHE = 5;
const OPS = {
  routes: { path: 'BusRouteInfoInqireService/getRouteNoList', params: ['routeNo'], cache: 3600 },
  stops: { path: 'BusRouteInfoInqireService/getRouteAcctoThrghSttnList', params: ['routeId'], cache: 3600 },
  locations: { path: 'BusLcInfoInqireService/getRouteAcctoBusLcList', params: ['routeId'], cache: REALTIME_CACHE },
  stopArrivals: { path: 'ArvlInfoInqireService/getSttnAcctoArvlPrearngeInfoList', params: ['nodeId'], cache: REALTIME_CACHE },
  arrivals: {
    path: 'ArvlInfoInqireService/getSttnAcctoSpcifyRouteBusArvlPrearngeInfoList',
    params: ['nodeId', 'routeId'],
    cache: REALTIME_CACHE,
  },
};

const ID_RE = /^[A-Za-z0-9_-]{1,40}$/;

function reply(body, status, cacheSecs, contentType = 'application/json; charset=utf-8') {
  return new Response(body, {
    status,
    headers: {
      'Content-Type': contentType,
      // 로컬 웹 개발(localhost)에서도 부를 수 있게
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Expose-Headers': 'Age', // 다른 주소의 웹에서도 '몇 초 묵은 값인지' 읽을 수 있게
      // 묵은 값 내주기(stale-while-revalidate)는 오래 두는 노선·정류장 목록만. 실시간 값은 묵으면 안 돼요
      'Cache-Control': !cacheSecs
        ? 'no-store'
        : cacheSecs >= 60
          ? `public, s-maxage=${cacheSecs}, stale-while-revalidate=${cacheSecs}`
          : `public, s-maxage=${cacheSecs}`,
    },
  });
}

function fail(status, message) {
  return reply(JSON.stringify({ error: message }), status, 0);
}

export async function GET(request) {
  const key = (process.env.TAGO_KEY ?? '').trim();
  if (!key) return fail(500, '서버에 TAGO_KEY가 설정되지 않았어요');

  const url = new URL(request.url);
  const op = OPS[url.searchParams.get('op')];
  if (!op) return fail(400, '지원하지 않는 요청이에요');

  const query = { serviceKey: key, cityCode: CITY_CODE, _type: 'json', numOfRows: 500, pageNo: 1 };
  for (const name of op.params) {
    const v = url.searchParams.get(name);
    if (!v || !ID_RE.test(v)) return fail(400, `${name} 값이 올바르지 않아요`);
    query[name] = v;
  }
  const qs = Object.entries(query)
    .map(([k, v]) => `${k}=${encodeURIComponent(v)}`)
    .join('&');

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  let res, text;
  try {
    res = await fetch(`${BASE}/${op.path}?${qs}`, { signal: ctrl.signal });
    text = await res.text();
  } catch (e) {
    return fail(504, e?.name === 'AbortError' ? 'TAGO 응답이 늦어요' : 'TAGO에 연결하지 못했어요');
  } finally {
    clearTimeout(timer);
  }

  // 정상 JSON(resultCode 00)만 캐시해요. 키 오류·한도 초과(XML) 같은 응답은 그대로 넘기되 캐시하지 않아요.
  let ok = false;
  try {
    ok = String(JSON.parse(text)?.response?.header?.resultCode) === '00';
  } catch {
    // XML 오류 응답
  }
  const contentType = ok ? 'application/json; charset=utf-8' : 'text/plain; charset=utf-8';
  return reply(text, res.status, ok ? op.cache : 0, contentType);
}

export function OPTIONS() {
  return new Response(null, {
    status: 204,
    headers: { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET' },
  });
}
