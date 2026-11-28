// '버스 보기' 지도 바탕: 11번 노선 주변 도로·물길을 OpenStreetMap(Overpass)에서 한 번 받아
// SVG 경로로 src/cityBasemap.js 에 저장해요. 그림(타일)이 아니라 선이라 확대해도 안 깨지고, 글자가 없어요.
// 앱은 실행할 때 외부 호출 없이 이 파일만 써요.
//   node tools/build-city-basemap.mjs   (src/routeShape.js 를 먼저 만들어 두세요 — 범위를 거기서 잡아요)
// 좌표: 확대 16단계 지도 픽셀, 범위 왼쪽 위가 (0, 0). 소수 1자리(약 0.2m)
import { writeFileSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath, pathToFileURL } from 'url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'src', 'cityBasemap.js');
const MARGIN = 0.008; // 노선 바깥으로 약 800m까지
const Z = 16;
const SIMPLIFY_PX = 0.6; // 16단계 픽셀 기준 (약 1.4m)

// routeShape.js 는 ESM 문법이라 그대로 import
const { ROUTE_SHAPES } = await import(pathToFileURL(join(ROOT, 'src', 'routeShape.js')).href);
const all = Object.values(ROUTE_SHAPES).flat();
const south = Math.min(...all.map((p) => p[0])) - MARGIN;
const north = Math.max(...all.map((p) => p[0])) + MARGIN;
const west = Math.min(...all.map((p) => p[1])) - MARGIN;
const east = Math.max(...all.map((p) => p[1])) + MARGIN;

const px = (lng) => ((lng + 180) / 360) * 256 * 2 ** Z;
const py = (lat) => {
  const r = (lat * Math.PI) / 180;
  return ((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * 256 * 2 ** Z;
};
const X0 = px(west);
const Y0 = py(north);

const CLASSES = {
  major: /^(motorway|trunk|primary)(_link)?$/,
  mid: /^(secondary|tertiary)(_link)?$/,
  minor: /^(unclassified|residential|living_street|service)$/, // service: 캠퍼스 안 길 (버스가 다니는 길 포함)
};
const query = `[out:json][timeout:120];
(
  way["highway"~"^(motorway|trunk|primary|secondary|tertiary|motorway_link|trunk_link|primary_link|secondary_link|tertiary_link|unclassified|residential|living_street)$"](${south},${west},${north},${east});
  way["highway"="service"]["service"!~"^(parking_aisle|driveway|drive-through)$"](${south},${west},${north},${east});
  way["natural"="water"](${south},${west},${north},${east});
  way["landuse"="reservoir"](${south},${west},${north},${east});
  way["waterway"~"^(river|stream|canal)$"](${south},${west},${north},${east});
);
out geom;`;

console.log(`bbox ${south.toFixed(4)},${west.toFixed(4)} ~ ${north.toFixed(4)},${east.toFixed(4)} — Overpass 요청 중…`);
const res = await fetch('https://overpass-api.de/api/interpreter', {
  method: 'POST',
  headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': 'bus-basemap-script' },
  body: 'data=' + encodeURIComponent(query),
});
if (!res.ok) throw new Error(`Overpass ${res.status}: ${(await res.text()).slice(0, 300)}`);
const { elements } = await res.json();

function simplify(pts, tol) {
  if (pts.length < 3) return pts;
  const keep = new Uint8Array(pts.length);
  keep[0] = keep[pts.length - 1] = 1;
  const stack = [[0, pts.length - 1]];
  while (stack.length) {
    const [s, e] = stack.pop();
    const [ax, ay] = pts[s];
    const [bx, by] = pts[e];
    const dx = bx - ax;
    const dy = by - ay;
    const l = Math.hypot(dx, dy) || 1e-9;
    let best = -1;
    let bi = -1;
    for (let i = s + 1; i < e; i++) {
      const d = Math.abs((pts[i][0] - ax) * dy - (pts[i][1] - ay) * dx) / l;
      if (d > best) {
        best = d;
        bi = i;
      }
    }
    if (best > tol) {
      keep[bi] = 1;
      stack.push([s, bi], [bi, e]);
    }
  }
  return pts.filter((_, i) => keep[i]);
}

const out = { major: [], mid: [], minor: [], water: [], stream: [] };
for (const el of elements) {
  if (el.type !== 'way' || !el.geometry?.length) continue;
  const t = el.tags ?? {};
  let cls = null;
  if (t.highway) cls = Object.keys(CLASSES).find((k) => CLASSES[k].test(t.highway));
  else if (t.natural === 'water' || t.landuse === 'reservoir') cls = 'water';
  else if (t.waterway) cls = 'stream';
  if (!cls) continue;
  const pts = simplify(
    el.geometry.map((g) => [px(g.lon) - X0, py(g.lat) - Y0]),
    SIMPLIFY_PX
  );
  if (pts.length < 2) continue;
  const d = 'M' + pts.map(([x, y]) => `${x.toFixed(1)} ${y.toFixed(1)}`).join('L') + (cls === 'water' ? 'Z' : '');
  out[cls].push(d);
}

const paths = Object.fromEntries(Object.entries(out).map(([k, v]) => [k, v.join('')]));
const header = `// 자동 생성 파일 — tools/build-city-basemap.mjs (${new Date().toISOString().slice(0, 10)})
// '버스 보기' 지도 바탕: 11번 노선 주변 도로·물길 (글자 없음). 데이터 © OpenStreetMap contributors (ODbL)
// 좌표: 확대 ${Z}단계 지도 픽셀, 범위 왼쪽 위(북서쪽) = (0, 0)
`;
writeFileSync(
  OUT,
  `${header}export const CITY_BASEMAP_ORIGIN = { z: ${Z}, x: ${X0.toFixed(1)}, y: ${Y0.toFixed(1)} };\nexport const CITY_BASEMAP = ${JSON.stringify(paths)};\n`
);
for (const [k, v] of Object.entries(out)) console.log(`${k}: ${v.length} ways, ${(paths[k].length / 1024).toFixed(0)} KB`);
console.log(`→ ${OUT}`);
