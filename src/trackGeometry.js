// '버스 보기' 지도의 계산 부분 (화면과 분리해서 node로도 확인할 수 있게)
import { ROUTE_SHAPES } from './routeShape';

const PAD = 48; // 지도 가장자리 여백 (라벨이 잘리지 않게)

export const hasPt = (p) => p && Number.isFinite(p.lat) && Number.isFinite(p.lng);

/** 고른 버스의 현재 위치와, 그 버스가 내 정류장까지 지나갈 정류장들 */
export function trackFor(bus, locations, variants, stopId) {
  const v = variants.find((x) => x.id === bus?.routeId);
  const myStop = v?.stops.find((s) => s.id === stopId);
  if (!v || !myStop) return { loc: null, passed: null, ahead: [], myStop };
  const loc =
    (bus.vehicle &&
      (locations.find((b) => b.vehicle === bus.vehicle && b.routeId === bus.routeId) ??
        locations.find((b) => b.vehicle === bus.vehicle))) ||
    null;
  if (!loc) return { loc: null, passed: null, ahead: [], myStop };
  const onRoute = variants.find((x) => x.id === loc.routeId) ?? v;
  const passed = onRoute.stops.find((s) => s.ord === loc.ord) ?? null; // 마지막으로 지난 정류장
  const ahead =
    onRoute.id === v.id
      ? v.stops.filter((s) => s.ord > loc.ord && s.ord <= myStop.ord)
      : // 반대 노선 버스: 그 노선 종점까지 간 뒤 돌아서 이 노선 처음부터 내 정류장까지
        [...onRoute.stops.filter((s) => s.ord > loc.ord), ...v.stops.filter((s) => s.ord <= myStop.ord)];
  return { loc, passed, ahead, myStop, turnAt: onRoute.id !== v.id ? onRoute.stops[onRoute.stops.length - 1] : null };
}

// 웹 메르카토르 (지도 타일과 같은 좌표계). 확대 0단계 기준 세계 = 256×256
const TILE = 256;
const mx = (lng) => ((lng + 180) / 360) * TILE;
const my = (lat) => {
  const r = (lat * Math.PI) / 180;
  return ((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * TILE;
};
const MAX_ZOOM = 17; // 너무 가까우면(같은 정류장 근처) 이보다 더 확대하지 않아요 (약 300m가 화면에)
// 손가락으로 확대/축소할 수 있는 범위: 천안 시내 전체(약 11) ~ 골목 수준(17)
export const ZOOM_MIN_S = 2 ** 11;
export const ZOOM_MAX_S = 2 ** MAX_ZOOM;

/**
 * 핀치 확대/드래그 이동: 손가락을 댔을 때의 화면(base)과 그때 손가락 위치(start)에서
 * 지금 손가락 위치(cur)로 바뀐 화면을 계산해요. 두 손가락 가운데 아래 땅이 손가락을 따라오게.
 *  base: { s, cx, cy, w, h }, start/cur: { x, y, dist } (dist = 두 손가락 사이 거리, 한 손가락이면 0)
 */
export function gestureView(base, start, cur) {
  const k = start.dist > 0 && cur.dist > 0 ? cur.dist / start.dist : 1;
  const s = Math.max(ZOOM_MIN_S, Math.min(ZOOM_MAX_S, base.s * k));
  const wx = (start.x - base.w / 2) / base.s + base.cx; // 처음 손가락 아래 있던 땅
  const wy = (start.y - base.h / 2) / base.s + base.cy;
  return { ...base, s, cx: wx - (cur.x - base.w / 2) / s, cy: wy - (cur.y - base.h / 2) / s };
}

/**
 * 위경도 점들을 w×h 화면에 꽉 차게 그리는 함수.
 * 돌려주는 함수에 .view = { s, cx, cy, w, h } 를 붙여 둬요 (지도 타일 위치 계산용, s = 확대 0단계 1px당 화면 px)
 */
export function makeProjection(points, w, h, fixed = null) {
  // fixed: 손으로 옮기거나 확대한 화면 { s, cx, cy } — 있으면 자동 맞춤 대신 그대로 써요
  if (fixed && w && h) {
    const { s, cx, cy } = fixed;
    const proj = (p) => ({ x: (mx(p.lng) - cx) * s + w / 2, y: (my(p.lat) - cy) * s + h / 2 });
    proj.view = { s, cx, cy, w, h };
    return proj;
  }
  const pts = points.filter(hasPt);
  if (!pts.length || !w || !h) return null;
  const xs = pts.map((p) => mx(p.lng));
  const ys = pts.map((p) => my(p.lat));
  const [minX, maxX, minY, maxY] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const s = Math.min((w - PAD * 2) / Math.max(maxX - minX, 1e-9), (h - PAD * 2) / Math.max(maxY - minY, 1e-9), 2 ** MAX_ZOOM);
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  const proj = (p) => ({ x: (mx(p.lng) - cx) * s + w / 2, y: (my(p.lat) - cy) * s + h / 2 });
  proj.view = { s, cx, cy, w, h };
  return proj;
}



/** 두 정류장 사이 도로 모양 (없으면 직선) */
export function legShape(a, b) {
  const s = ROUTE_SHAPES[`${a.id}>${b.id}`];
  return s ? s.map(([lat, lng]) => ({ lat, lng })) : [a, b].map((p) => ({ lat: p.lat, lng: p.lng }));
}

/** 정류장들을 도로 모양으로 이은 점 목록. stopAt[i] = seq[i] 정류장이 pts에서 몇 번째 점인지 */
export function buildPath(seq) {
  const pts = [];
  const stopAt = [];
  seq.forEach((s, i) => {
    if (i === 0) pts.push({ lat: s.lat, lng: s.lng });
    else pts.push(...legShape(seq[i - 1], s).slice(1));
    stopAt.push(pts.length - 1);
  });
  return { pts, stopAt };
}

/** 점 p에서 가장 가까운 선분(pts[j]→pts[j+1], j < end)과 그 위의 점 (짧은 거리라 평면 근사) */
export function nearestOnPath(pts, p, end) {
  const kx = Math.cos((p.lat * Math.PI) / 180);
  let best = { j: 0, q: pts[0], d: Infinity };
  for (let j = 0; j < Math.min(end, pts.length - 1); j++) {
    const a = pts[j];
    const b = pts[j + 1];
    const ax = (b.lng - a.lng) * kx;
    const ay = b.lat - a.lat;
    const px = (p.lng - a.lng) * kx;
    const py = p.lat - a.lat;
    const l2 = ax * ax + ay * ay;
    const t = l2 ? Math.max(0, Math.min(1, (px * ax + py * ay) / l2)) : 0;
    const d = (px - ax * t) ** 2 + (py - ay * t) ** 2;
    if (d < best.d) best = { j, q: { lat: a.lat + (b.lat - a.lat) * t, lng: a.lng + (b.lng - a.lng) * t }, d };
  }
  return best;
}

/** 화면 좌표 선을 진행 방향 오른쪽으로 d만큼 평행 이동 (꺾이는 곳은 두 방향의 중간으로) */
export function offsetLine(P, d) {
  const n = P.length;
  // 각 구간의 오른쪽 방향. 화면은 y가 아래로 커져서 진행 방향 (dx, dy)의 오른쪽은 (-dy, dx)
  const N = [];
  for (let i = 0; i < n - 1; i++) {
    const dx = P[i + 1].x - P[i].x;
    const dy = P[i + 1].y - P[i].y;
    const l = Math.hypot(dx, dy);
    N.push(l > 0.01 ? { x: -dy / l, y: dx / l } : null);
  }
  const prev = [];
  const next = [];
  for (let i = 0, last = null; i < n; i++) {
    prev.push(last);
    if (i < n - 1 && N[i]) last = N[i];
  }
  for (let i = n - 1, last = null; i >= 0; i--) {
    if (i < n - 1 && N[i]) last = N[i];
    next[i] = last;
  }
  const Q = P.map((p, i) => {
    const a = prev[i] ?? next[i];
    const b = next[i] ?? prev[i];
    if (!a) return p;
    let nx = a.x + b.x;
    let ny = a.y + b.y;
    const l = Math.hypot(nx, ny);
    if (l < 1e-6) {
      nx = a.x; // 거의 되돌아가는 곳(회차)
      ny = a.y;
    } else {
      nx /= l;
      ny /= l;
    }
    const k = d / Math.max(nx * a.x + ny * a.y, 0.5); // 꺾인 곳에서도 선 사이 간격 유지 (너무 뾰족하면 제한)
    return { x: p.x + nx * k, y: p.y + ny * k };
  });
  // 급하게 도는 곳(회차 고리) 안쪽은 띄운 선이 거꾸로 꺾여 지그재그가 생겨요.
  // 원래 방향과 반대로 가게 되는 점은 바로 앞 점에 겹쳐 둬요 (점 개수는 그대로 → 정류장 번호 유지)
  let last = 0;
  for (let i = 1; i < n; i++) {
    const ox = P[i].x - P[last].x;
    const oy = P[i].y - P[last].y;
    const qx = Q[i].x - Q[last].x;
    const qy = Q[i].y - Q[last].y;
    if (ox * qx + oy * qy <= 0 && i < n - 1) Q[i] = Q[last];
    else last = i;
  }
  return Q;
}

/** 선을 따라 gap마다 놓을 화살표 위치와 각도 */
export function arrowsAlong(P, gap) {
  const out = [];
  let carry = gap / 2;
  for (let i = 0; i < P.length - 1; i++) {
    const dx = P[i + 1].x - P[i].x;
    const dy = P[i + 1].y - P[i].y;
    const l = Math.hypot(dx, dy);
    let t = carry;
    while (t < l) {
      out.push({ x: P[i].x + (dx * t) / l, y: P[i].y + (dy * t) / l, deg: (Math.atan2(dy, dx) * 180) / Math.PI });
      t += gap;
    }
    carry = t - l;
  }
  return out;
}

/**
 * 화면에 그릴 것 전부: 남은 길/지난 길(도로 모양, 오른쪽으로 띄움), 화살표, 정류장 위치, 내 정류장 위치.
 * 버스가 있으면 마지막으로 지난 정류장부터 이어 그린 뒤, 버스 위치에서 잘라 앞(남은 길)/뒤(지난 길)로 나눠요.
 */
export function buildTrackGeometry({ busPt, passed, pathStops, me, w, h, sideOffset, arrowGap, view = null }) {
  let aheadPts = [];
  let passedPts = [];
  let stopIdx = []; // pathStops[i]가 aheadPts에서 몇 번째 점인지
  if (busPt && hasPt(passed) && pathStops.length) {
    const { pts, stopAt } = buildPath([passed, ...pathStops]);
    const { j, q } = nearestOnPath(pts, busPt, stopAt[1]);
    aheadPts = [q, ...pts.slice(j + 1)];
    passedPts = [...pts.slice(0, j + 1), q];
    stopIdx = stopAt.slice(1).map((k) => k - j);
  } else if (busPt) {
    const { pts, stopAt } = buildPath(pathStops);
    aheadPts = [busPt, ...pts];
    stopIdx = stopAt.map((k) => k + 1);
  } else {
    const { pts, stopAt } = buildPath(pathStops);
    aheadPts = pts;
    stopIdx = stopAt;
  }
  const proj = makeProjection([...(busPt ? [busPt] : []), ...aheadPts, ...(me ? [me] : [])], w, h, view);
  const aheadLine = proj && aheadPts.length > 1 ? offsetLine(aheadPts.map(proj), sideOffset) : [];
  const passedLine = proj && passedPts.length > 1 ? offsetLine(passedPts.map(proj), sideOffset) : [];
  const arrows = busPt ? arrowsAlong(aheadLine, arrowGap) : [];
  const stopPos = (i) => aheadLine[stopIdx[i]] ?? (proj ? proj(pathStops[i]) : null);
  const meIsLast = !!me && pathStops.length > 0 && pathStops[pathStops.length - 1].id === me.id;
  const mePos = proj && hasPt(me) ? (meIsLast ? stopPos(pathStops.length - 1) : proj(me)) : null;
  return { proj, aheadLine, passedLine, arrows, stopPos, meIsLast, mePos };
}

export const toPts =(P) => P.map((q) => `${q.x.toFixed(1)},${q.y.toFixed(1)}`).join(' ');
