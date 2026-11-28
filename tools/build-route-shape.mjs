// 11번 노선의 정류장 사이 '실제 도로 모양'을 한 번 받아서 src/routeShape.js 로 저장해요.
// 앱은 실행할 때 외부 호출 없이 이 파일만 써요. 노선이 바뀌면 다시 실행하세요:
//   node tools/build-route-shape.mjs
// - 정류장: 우리 중계 서버(/api/tago) → 키 필요 없음
// - 도로 경로: OSRM 공개 서버 (OpenStreetMap 기반, 무료). 보내는 건 공개된 정류장 좌표뿐
// - 도로 길이가 직선거리보다 너무 길면(캠퍼스 안 길을 못 찾고 돌아간 경우 등) 그 구간은 직선으로 둬요
import { writeFileSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';

const PROXY = 'https://bus-app-phi.vercel.app/api/tago?';
const OSRM = 'https://router.project-osrm.org/route/v1/driving/';
// 도로 길이 / 직선거리가 이보다 크면 의심 → 직선.
// 2.2로 했더니 단국대학교→단국대입구(위로 올라가 돌아 나옴, 850m/355m)처럼 진짜 회차 구간까지 걸러져서 4로
const MAX_DETOUR = 4;
const SIMPLIFY_M = 4; // 이 정도 오차 안의 점은 줄여요 (파일 크기)
const OUT = join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'routeShape.js');

const items = async (q) => {
  const it = (await (await fetch(PROXY + q)).json())?.response?.body?.items?.item;
  return !it ? [] : Array.isArray(it) ? it : [it];
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const R = 6371000;
const dist = (a, b) => {
  const k = Math.PI / 180;
  const x = (b[1] - a[1]) * k * Math.cos(((a[0] + b[0]) / 2) * k);
  const y = (b[0] - a[0]) * k;
  return Math.hypot(x, y) * R;
};
// 더글러스-포이커 (미터 기준, 짧은 구간이라 평면 근사)
function simplify(pts, tol) {
  if (pts.length < 3) return pts;
  const keep = new Array(pts.length).fill(false);
  keep[0] = keep[pts.length - 1] = true;
  const stack = [[0, pts.length - 1]];
  while (stack.length) {
    const [s, e] = stack.pop();
    let best = -1;
    let bi = -1;
    const a = pts[s];
    const b = pts[e];
    const ab = dist(a, b);
    for (let i = s + 1; i < e; i++) {
      const d = ab < 0.01 ? dist(a, pts[i]) : (() => {
        // 점과 선분 사이 거리 (근사)
        const pa = dist(a, pts[i]);
        const pb = dist(b, pts[i]);
        const sp = (pa + pb + ab) / 2;
        const area = Math.sqrt(Math.max(0, sp * (sp - pa) * (sp - pb) * (sp - ab)));
        return (2 * area) / ab;
      })();
      if (d > best) {
        best = d;
        bi = i;
      }
    }
    if (best > tol) {
      keep[bi] = true;
      stack.push([s, bi], [bi, e]);
    }
  }
  return pts.filter((_, i) => keep[i]);
}

const routes = (await items('op=routes&routeNo=11')).filter((r) => String(r.routeno) === '11');
const shapes = {};
const report = [];
for (const r of routes) {
  const stops = (await items(`op=stops&routeId=${r.routeid}`))
    .map((s) => ({ id: s.nodeid, name: s.nodenm, ord: Number(s.nodeord), lat: Number(s.gpslati), lng: Number(s.gpslong) }))
    .sort((a, b) => a.ord - b.ord);
  for (let i = 0; i < stops.length - 1; i++) {
    const a = stops[i];
    const b = stops[i + 1];
    const key = `${a.id}>${b.id}`;
    if (shapes[key]) continue; // 두 노선이 같이 지나는 구간은 한 번만
    const url = `${OSRM}${a.lng},${a.lat};${b.lng},${b.lat}?overview=full&geometries=geojson`;
    let line = null;
    let note = '';
    try {
      const j = await (await fetch(url, { headers: { 'User-Agent': 'bus-route-shape-script' } })).json();
      const g = j?.routes?.[0]?.geometry?.coordinates;
      if (g?.length) {
        let pts = g.map(([lng, lat]) => [lat, lng]);
        // 출발 정류장 좌표가 반대 차선으로 잡히면 OSRM이 반대로 출발해 한 바퀴 돌고 정류장 옆을 다시 지나가요.
        // (단국대학교→단국대입구: 회차 고리를 한 번 더 돌았음 — 고리는 앞 구간 단국대 삼거리→단국대학교에 이미 있어요)
        // 멀리(100m+) 갔다가 출발점 25m 안으로 돌아온 마지막 점부터 쓰면 그 헛바퀴가 빠져요.
        const A = [a.lat, a.lng];
        const far = pts.findIndex((p) => dist(p, A) > 100);
        if (far > 0) {
          let back = -1;
          for (let k = pts.length - 1; k > far; k--) if (dist(pts[k], A) < 25) { back = k; break; }
          if (back > 0) {
            pts = pts.slice(back);
            note = '출발 헛바퀴 제거 · ';
          }
        }
        const road = pts.slice(1).reduce((m, p, k) => m + dist(pts[k], p), 0);
        const straight = dist([a.lat, a.lng], [b.lat, b.lng]);
        const ratio = straight > 30 ? road / straight : 1;
        if (ratio > MAX_DETOUR) note = `직선 사용 (도로 ${Math.round(road)}m / 직선 ${Math.round(straight)}m)`;
        else line = simplify([[a.lat, a.lng], ...pts, [b.lat, b.lng]], SIMPLIFY_M);
      } else note = '경로 없음 → 직선';
    } catch (e) {
      note = `오류 → 직선 (${e.message})`;
    }
    if (line) shapes[key] = line.map(([la, ln]) => [Number(la.toFixed(5)), Number(ln.toFixed(5))]);
    report.push(`${r.endnodenm} ${a.ord}:${a.name} → ${b.ord}:${b.name}  ${line ? `${note}${line.length}점` : note}`);
    await sleep(1100); // 공개 서버 예의: 1초에 1번
  }
}

const header = `// 자동 생성 파일 — tools/build-route-shape.mjs (${new Date().toISOString().slice(0, 10)})
// 정류장 사이 실제 도로 모양. 키 = '출발정류장id>도착정류장id', 값 = [[위도, 경도], ...] (양 끝 = 정류장)
// 없는 구간은 직선으로 그려요. 도로 데이터 © OpenStreetMap contributors (OSRM)
`;
writeFileSync(OUT, `${header}export const ROUTE_SHAPES = ${JSON.stringify(shapes)};\n`);
console.log(report.join('\n'));
console.log(`\n${Object.keys(shapes).length} segments → ${OUT}`);
