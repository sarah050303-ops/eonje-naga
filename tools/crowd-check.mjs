// 만원 기준(단국대학교 90초 정차) 검증 (12/1)
// 버스가 실제로 만원이었는지는 어떤 데이터에도 없어요. 그래서 두 가지 간접 증거와 맞춰 봐요.
//   ① 국토부 교통카드 통계(시간대별 단국대학교 출발 재차인원·혼잡도): 붐비는 시간대에 90초 정차가 몰리는가
//   ② 바로 다음 정류장(단국대입구) 정차: 오래 선 버스는 입구에서 덜 서는가(자리가 없어 못 태움?)
//   node tools/crowd-check.mjs [데이터 폴더]
import fs from 'fs';
import { join } from 'path';
import { CAMPUS_CROWD_STATS } from '../src/campusCrowdStats.js';

const DATA = process.argv[2] ?? join(import.meta.dirname, '..', '..', 'trip-log', 'data');
const rows = fs.readFileSync(join(DATA, 'campus-pos.csv'), 'utf8').replace(/^﻿/, '').trim().split(/\r?\n/).slice(1)
  .map((l) => { const [date, time, route, vehicle, ord, lat, lng] = l.split(','); return { date, time, route, vehicle, lat: +lat, lng: +lng, t: Date.parse(`${date}T${time}+09:00`) }; })
  .filter((r) => Number.isFinite(r.t));
const rad = (d) => (d * Math.PI) / 180;
const dist = (a, b) => { const x = rad(b.lng - a.lng) * Math.cos(rad((a.lat + b.lat) / 2)); const y = rad(b.lat - a.lat); return Math.hypot(x, y) * 6371000; };
const DKU = { lat: 36.83519294, lng: 127.16890965 };
const ENT = { lat: 36.832982, lng: 127.166025 };

// 정류장 50m 안에 들어와 70m 밖으로 나갈 때까지 (앱 crowd.js와 같은 기준), 90초 넘게 기록이 비면 끊음
function dwellsAt(stop) {
  const out = [];
  const byV = {};
  for (const r of rows) (byV[r.vehicle] ??= []).push(r);
  for (const list of Object.values(byV)) {
    list.sort((a, b) => a.t - b.t);
    let cur = null;
    for (const r of list) {
      const d = dist(r, stop);
      if (cur && (r.t - cur.last > 90000 || r.route !== cur.route)) cur = null; // 기록 공백: 측정 버림
      if (!cur && d <= 50) cur = { v: r.vehicle, route: r.route, date: r.date, first: r.t, last: r.t };
      else if (cur && d <= 70) cur.last = r.t;
      else if (cur) { out.push({ ...cur, secs: (cur.last - cur.first) / 1000, left: r.t }); cur = null; }
    }
  }
  return out;
}
const dku = dwellsAt(DKU);
const ent = dwellsAt(ENT);
const hourOf = (d) => new Date(d.first + 9 * 3600000).getUTCHours();
const weekday = (d) => { const w = new Date(`${d.date}T12:00:00+09:00`).getDay(); return w > 0 && w < 6; };
const q = (a, p) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.floor(p * (s.length - 1))] : null; };
const pct = (a, b) => (b ? `${Math.round((a / b) * 100)}%` : '-');

const days = [...new Set(dku.map((d) => d.date))].sort();
console.log(`기록: ${days[0]} ~ ${days.at(-1)} (${days.length}일), 단국대학교 정차 ${dku.length}회 측정`);
console.log(`정차 시간: 중앙값 ${q(dku.map((d) => d.secs), 0.5)}초, 상위 10% ${q(dku.map((d) => d.secs), 0.9)}초, 90초 이상 ${dku.filter((d) => d.secs >= 90).length}회 (${pct(dku.filter((d) => d.secs >= 90).length, dku.length)})`);
console.log('※ 기록이 약 25초마다라 정차 시간은 실제보다 0~25초 짧게 잡혀요\n');

// ① 시간대별: 평일 + 통계와 같은 방향(두정우남행)
const wk = dku.filter(weekday);
const S = Object.fromEntries(CAMPUS_CROWD_STATS.hours.map((h) => [h.hour, h]));
console.log('① 시간대별 (평일, 두 방향 합산 / 통계는 두정우남행 10월 평일 평균)');
console.log('시  측정  90초+  비율   중앙값 | 재차인원 평균  붐비는 날  최고 혼잡도');
const table = [];
for (let h = 7; h <= 22; h++) {
  const a = wk.filter((d) => hourOf(d) === h);
  if (!a.length) continue;
  const c = a.filter((d) => d.secs >= 90).length;
  const s = S[h];
  table.push({ h, n: a.length, c, share: c / a.length, med: q(a.map((d) => d.secs), 0.5), onboard: s?.onboard, high: s?.onboardHigh, cmax: s?.cgstMax });
  console.log(`${String(h).padStart(2)}  ${String(a.length).padStart(4)}  ${String(c).padStart(5)}  ${pct(c, a.length).padStart(4)}  ${String(q(a.map((d) => d.secs), 0.5)).padStart(5)}초 | ${String(s?.onboard ?? '-').padStart(10)}명  ${String(s?.onboardHigh ?? '-').padStart(7)}명  ${String(s?.cgstMax ?? '-').padStart(8)}`);
}
// 순위 상관(스피어만): 시간대별 90초+ 비율 ↔ 재차인원
const rank = (xs) => { const s = xs.map((x, i) => [x, i]).sort((a, b) => a[0] - b[0]); const r = []; s.forEach(([, i], k) => (r[i] = k)); return r; };
const spearman = (x, y) => {
  const ok = x.map((_, i) => x[i] != null && y[i] != null);
  const xs = x.filter((_, i) => ok[i]), ys = y.filter((_, i) => ok[i]);
  const rx = rank(xs), ry = rank(ys), n = xs.length;
  const d2 = rx.reduce((s, r, i) => s + (r - ry[i]) ** 2, 0);
  return { rho: 1 - (6 * d2) / (n * (n * n - 1)), n };
};
const r1 = spearman(table.map((t) => t.share), table.map((t) => t.onboard));
const r2 = spearman(table.map((t) => t.share), table.map((t) => t.high));
console.log(`\n순위 상관(스피어만, ${r1.n}개 시간대): 90초+ 비율 ↔ 평균 재차인원 ${r1.rho.toFixed(2)}, ↔ 붐비는 날 재차인원 ${r2.rho.toFixed(2)}`);

// 기준값 바꿔 보기: '붐비는 시간대'(통계상 재차인원 평균 이상)를 정답으로 놓고 경고가 얼마나 맞는지
const avgOn = table.reduce((s, t) => s + (t.onboard ?? 0), 0) / table.filter((t) => t.onboard != null).length;
const busyH = new Set(table.filter((t) => t.onboard != null && t.onboard >= avgOn).map((t) => t.h));
console.log(`\n② 기준값 비교 — 통계상 붐비는 시간대(재차인원 ${avgOn.toFixed(1)}명 이상: ${[...busyH].sort((a, b) => a - b).join('·')}시)를 정답으로 볼 때`);
console.log('기준   경고 수  붐비는 시간대에 뜬 비율  한가한 시간대 정차 중 경고 비율');
for (const T of [60, 75, 90, 105, 120, 150]) {
  const warn = wk.filter((d) => d.secs >= T);
  const inBusy = warn.filter((d) => busyH.has(hourOf(d))).length;
  const quiet = wk.filter((d) => !busyH.has(hourOf(d)));
  const quietWarn = quiet.filter((d) => d.secs >= T).length;
  console.log(`${String(T).padStart(3)}초  ${String(warn.length).padStart(6)}  ${pct(inBusy, warn.length).padStart(14)} (${inBusy}/${warn.length})  ${pct(quietWarn, quiet.length).padStart(14)} (${quietWarn}/${quiet.length})`);
}

// ③ 단국대학교에서 오래 선 버스는 단국대입구에서 어떻게 했나 (같은 차, 단국대학교 떠난 뒤 4분 안)
console.log('\n③ 바로 다음 정류장(단국대입구)에서');
const follow = (d) => ent.find((e) => e.v === d.v && e.route === d.route && e.first >= d.last && e.first - d.last < 240000);
for (const [label, f] of [['단국대학교 90초 미만', (d) => d.secs < 90], ['단국대학교 90초 이상', (d) => d.secs >= 90]]) {
  const a = dku.filter(f);
  const withE = a.map(follow).filter(Boolean);
  const quick = withE.filter((e) => e.secs <= 0).length; // 50m 안에서 한 번만 잡힘 = 거의 안 섬
  console.log(`${label}: ${a.length}회 중 입구 기록 ${withE.length}회 · 입구 정차 중앙값 ${q(withE.map((e) => e.secs), 0.5)}초 · 입구에서 거의 안 섬(한 번만 잡힘) ${pct(quick, withE.length)}`);
}
