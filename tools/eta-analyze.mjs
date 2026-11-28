// TAGO 도착 예측이 실제보다 얼마나 빠르거나 늦는지 (trip-log.mjs가 모은 data/eta-preds.csv + data/campus-pos.csv)
//   node tools/eta-analyze.mjs [data 폴더] [날짜 YYYY-MM-DD(생략하면 전부)]
// 실제 도착:
//   단국대학교 = 그 버스가 단국대학교 순번으로 처음 찍힌 때
//   단국대입구 = 단국대학교를 지난 뒤(순번 ≥ 단국대학교)에 GPS가 45m 안에 들어왔거나 단국대입구 순번으로 찍힌 때 중 이른 쪽
//   (캠퍼스 순환 도로는 올라가는 길에 두 정류장 옆을 지나가서, '나가는 길'에서만 도착으로 봐요)
// 오차(초) = (앱이 보여주는 도착 시각) − (실제 도착). + 면 예측이 실제보다 늦음 = 앱이 '느리게' 보임
//   앱이 보여주는 도착 시각 = 그 값을 처음 본 시각(anchor) + 남은 초  (앱의 카운트다운 방식)
import { readFileSync } from 'fs';
import { join } from 'path';

const dir = process.argv[2] ?? 'data';
const onlyDate = process.argv[3] ?? null;
const ORD = { 두정우남행: { dku: 32, entrance: 33 }, 두정한성행: { dku: 9, entrance: 10 } };
const ENT = { lat: 36.832982, lng: 127.166025 };
const NEAR_M = 45;
const PASS_GAP_MS = 20 * 60e3; // 같은 버스가 이만큼 안 보이면 다음 운행으로

const csv = (f) =>
  readFileSync(join(dir, f), 'utf8').replace(/^﻿/, '').trim().split('\n').slice(1).map((l) => l.split(','));
const ts = (d, t) => Date.parse(`${d}T${t}+09:00`);
const dist = (a, b) => {
  const k = Math.PI / 180;
  const x = (b.lng - a.lng) * k * Math.cos(((a.lat + b.lat) / 2) * k);
  return Math.hypot(x, (b.lat - a.lat) * k) * 6371000;
};

// ── 실제 도착 ──
const pos = csv('campus-pos.csv')
  .filter((r) => !onlyDate || r[0] === onlyDate)
  .map(([d, t, route, vehicle, ord, lat, lng]) => ({ t: ts(d, t), route, vehicle, ord: Number(ord), lat: Number(lat), lng: Number(lng) }))
  .sort((a, b) => a.t - b.t);
const arrivals = []; // { stop, route, vehicle, t }
const state = new Map(); // route|vehicle -> { last, dku, ent }
for (const p of pos) {
  const o = ORD[p.route];
  if (!o) continue;
  const k = `${p.route}|${p.vehicle}`;
  let s = state.get(k);
  if (!s || p.t - s.last > PASS_GAP_MS || p.ord < o.dku - 3) s = { dku: false, ent: false };
  s.last = p.t;
  state.set(k, s);
  if (!s.dku && p.ord === o.dku) {
    s.dku = true;
    arrivals.push({ stop: '단국대학교', route: p.route, vehicle: p.vehicle, t: p.t });
  }
  if (!s.ent && p.ord >= o.dku && (p.ord === o.entrance || dist(p, ENT) <= NEAR_M)) {
    s.ent = true;
    arrivals.push({ stop: '단국대입구', route: p.route, vehicle: p.vehicle, t: p.t });
  }
}

// ── 예측 ──
const preds = csv('eta-preds.csv')
  .filter((r) => !onlyDate || r[0] === onlyDate)
  .map(([d, t, stop, route, secs, sa, anchor]) => ({ t: ts(d, t), stop, route, secs: Number(secs), stopsAway: Number(sa), anchor: ts(d, anchor) }));

// 각 실제 도착에 대해: 그 정류장·노선의 직전 도착 이후 예측 중, 조회마다 가장 가까운 버스(남은 초 최소)
const BUCKETS = [[0, 2], [2, 5], [5, 10], [10, 20]];
const errs = {}; // stop -> bucket -> [err]
arrivals.sort((a, b) => a.t - b.t);
const prevArr = new Map();
for (const a of arrivals) {
  const key = `${a.stop}|${a.route}`;
  const from = prevArr.get(key) ?? a.t - 30 * 60e3;
  prevArr.set(key, a.t);
  const byPoll = new Map();
  for (const p of preds) {
    if (p.stop !== a.stop || p.route !== a.route || p.t <= from || p.t > a.t) continue;
    const cur = byPoll.get(p.t);
    if (!cur || p.secs < cur.secs) byPoll.set(p.t, p);
  }
  for (const p of byPoll.values()) {
    const lead = (a.t - p.t) / 60e3;
    const b = BUCKETS.find(([lo, hi]) => lead >= lo && lead < hi);
    if (!b) continue;
    const e = (p.anchor + p.secs * 1000 - a.t) / 1000;
    ((errs[a.stop] ??= {})[b.join('-')] ??= []).push(e);
  }
}

const med = (xs) => {
  const s = [...xs].sort((x, y) => x - y);
  return s[Math.floor(s.length / 2)];
};
console.log(`실제 도착 ${arrivals.length}건 (단국대학교 ${arrivals.filter((a) => a.stop === '단국대학교').length}, 단국대입구 ${arrivals.filter((a) => a.stop === '단국대입구').length}) · 예측 ${preds.length}줄`);
console.log('오차 = 앱이 보여준 도착 시각 − 실제 도착 (초). + 면 앱이 늦게(느리게) 보여줌\n');
for (const stop of ['단국대학교', '단국대입구']) {
  console.log(stop);
  for (const [lo, hi] of BUCKETS) {
    const e = errs[stop]?.[`${lo}-${hi}`] ?? [];
    if (!e.length) {
      console.log(`  도착 ${lo}~${hi}분 전 예측: 자료 없음`);
      continue;
    }
    const s = [...e].sort((x, y) => x - y);
    console.log(
      `  도착 ${lo}~${hi}분 전 예측: 중앙값 ${Math.round(med(e))}초, 가운데 절반 ${Math.round(s[Math.floor(s.length / 4)])}~${Math.round(s[Math.floor((s.length * 3) / 4)])}초 (n=${e.length})`
    );
  }
}
