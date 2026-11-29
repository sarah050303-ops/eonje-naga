// Compare ETA correction methods with GPS-based actual arrivals, leave-one-day-out.
// usage: node eta-fix.mjs data
import { readFileSync } from 'fs';
import { join } from 'path';
const dir = process.argv[2] ?? 'data';
const ORD = { 두정우남행: { dku: 32, entrance: 33 }, 두정한성행: { dku: 9, entrance: 10 } };
const ENT = { lat: 36.832982, lng: 127.166025 };
const DKU = { lat: 36.83519294, lng: 127.16890965 };
const csv = (f) => readFileSync(join(dir, f), 'utf8').replace(/^﻿/, '').trim().split('\n').slice(1).map((l) => l.split(','));
const ts = (d, t) => Date.parse(`${d}T${t}+09:00`);
const dist = (a, b) => {
  const k = Math.PI / 180;
  const x = (b.lng - a.lng) * k * Math.cos(((a.lat + b.lat) / 2) * k);
  return Math.hypot(x, (b.lat - a.lat) * k) * 6371000;
};
const pos = csv('campus-pos.csv')
  .map(([d, t, route, vehicle, ord, lat, lng]) => ({ d, t: ts(d, t), route, vehicle, ord: +ord, lat: +lat, lng: +lng }))
  .sort((a, b) => a.t - b.t);
const arrivals = [];
// 실제 도착 시각 (11/29부터 '보간'): 위치는 약 27초마다 한 번이라, 기록된 점 하나로 정하면 ±30초 흔들리고
// 정류장을 그냥 지나간 버스(점이 정류장 앞뒤에만 찍힘)는 아예 못 잡았어요.
// → 같은 운행의 연속한 두 위치 사이를 직선으로 잇고, 그 선이 정류장 ARR_R 안으로 처음 들어오는 순간을 도착으로 봐요.
//   안 들어오면 가장 가까이 지나간 순간(ARR_PASS 안일 때만). 두 위치 간격이 MAX_SEG보다 길면(접속 거절로 빈 구간) 안 써요.
//   방향: 그 정류장 순번 - 1 이상인 구간만 (TAGO 순번은 정류장 앞에서 아직 '앞 정류장'이에요).
//   단국대입구는 캠퍼스 순환 도로 올라가는 길에도 옆을 지나가서, 순번 조건으로 '나가는 길'만 봐요.
// ARR_MODE=old 로 실행하면 예전 방식(찍힌 점 하나)으로 계산해요 (비교용)
const ARR_R = 30, ARR_PASS = 60, MAX_SEG = 90e3;
if (process.env.ARR_MODE === 'old') {
  const state = new Map();
  for (const p of pos) {
    const o = ORD[p.route];
    if (!o) continue;
    const k = `${p.route}|${p.vehicle}`;
    let s = state.get(k);
    if (!s || p.t - s.last > 20 * 60e3 || p.ord < o.dku - 3) s = { dku: false, ent: false };
    s.last = p.t;
    state.set(k, s);
    const nearDku = dist(p, DKU) <= 50 && (p.ord === o.dku || p.ord === o.dku - 1);
    if (!s.dku && (nearDku || p.ord === o.dku)) {
      s.dku = true;
      arrivals.push({ d: p.d, stop: '단국대학교', route: p.route, vehicle: p.vehicle, t: p.t, gps: nearDku });
    }
    if (s.dku && !s.ent && (p.ord === o.entrance || dist(p, ENT) <= 45)) {
      s.ent = true;
      arrivals.push({ d: p.d, stop: '단국대입구', route: p.route, vehicle: p.vehicle, t: p.t, gps: dist(p, ENT) <= 45 });
    }
  }
} else {
  // 운행 단위로 묶기 (같은 버스·노선, 20분 넘게 안 보이면 다음 운행)
  const trips = [];
  const open = new Map();
  for (const p of pos) {
    if (!ORD[p.route]) continue;
    const k = `${p.route}|${p.vehicle}`;
    let tr = open.get(k);
    if (!tr || p.t - tr.at(-1).t > 20 * 60e3 || p.ord < tr.at(-1).ord - 5) {
      tr = [];
      trips.push(tr);
      open.set(k, tr);
    }
    tr.push(p);
  }
  // 점 a→b 직선 위에서 정류장 s에 처음 ARR_R 안으로 들어오는 비율(0~1), 없으면 가장 가까운 비율
  const toXY = (p, s) => {
    const k = Math.PI / 180;
    return [(p.lng - s.lng) * k * Math.cos(s.lat * k) * 6371000, (p.lat - s.lat) * k * 6371000];
  };
  const crossing = (a, b, s) => {
    const [ax, ay] = toXY(a, s);
    const [bx, by] = toXY(b, s);
    const dx = bx - ax, dy = by - ay;
    const L2 = dx * dx + dy * dy;
    const tc = L2 > 0 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / L2)) : 0;
    const dmin = Math.hypot(ax + dx * tc, ay + dy * tc);
    if (dmin > ARR_R) return { f: tc, d: dmin, inside: false };
    // |a + f(b-a)| = R 의 작은 근 (이미 안이면 0)
    const B = 2 * (ax * dx + ay * dy), C = ax * ax + ay * ay - ARR_R * ARR_R;
    if (C <= 0) return { f: 0, d: dmin, inside: true };
    const f = (-B - Math.sqrt(Math.max(0, B * B - 4 * L2 * C))) / (2 * L2);
    return { f: Math.max(0, Math.min(1, f)), d: dmin, inside: true };
  };
  const stopsOf = (route) => [
    ['단국대학교', DKU, ORD[route].dku],
    ['단국대입구', ENT, ORD[route].entrance],
  ];
  for (const tr of trips) {
    for (const [name, S, o] of stopsOf(tr[0].route)) {
      let best = null;
      for (let i = 0; i + 1 < tr.length; i++) {
        const a = tr[i], b = tr[i + 1];
        if (a.ord < o - 1 || b.ord > o + 1 || b.t - a.t > MAX_SEG) continue;
        const c = crossing(a, b, S);
        const t = a.t + c.f * (b.t - a.t);
        if (c.inside) { best = { t, d: c.d, seg: (b.t - a.t) / 1000, inside: true }; break; } // 처음 들어온 순간
        if (c.d <= ARR_PASS && (!best || c.d < best.d)) best = { t, d: c.d, seg: (b.t - a.t) / 1000, inside: false };
      }
      if (best) arrivals.push({ d: new Date(best.t + 9 * 3600e3).toISOString().slice(0, 10), stop: name, route: tr[0].route, vehicle: tr[0].vehicle, t: best.t, gps: best.inside, seg: best.seg });
    }
  }
}
if (process.env.DUMP_ARRIVALS) {
  // 도착 판정 비교용: 한 줄에 하나씩 JSON
  for (const a of arrivals) console.log(JSON.stringify({ stop: a.stop, route: a.route, vehicle: a.vehicle, t: a.t, seg: a.seg ?? null }));
  process.exit(0);
}
const preds = csv('eta-preds.csv').map(([d, t, stop, route, secs, sa, anchor, vehicle]) => ({ d, t: ts(d, t), stop, route, secs: +secs, sa: +sa, anchor: ts(d, anchor), vehicle: vehicle || '' }));
arrivals.sort((a, b) => a.t - b.t);
// samples: each poll before arrival, nearest-bus prediction. Also attach DKU prediction at same poll (for entrance).
const predIdx = new Map(); // stop|route|t(|차량) -> 예측. 차량 번호가 없는 옛 기록은 조회마다 가장 가까운 버스 하나
for (const p of preds) {
  const k = `${p.stop}|${p.route}|${p.t}|${p.vehicle}`;
  const c = predIdx.get(k);
  if (!c || p.secs < c.secs) predIdx.set(k, p);
}
// 기준 시각(anchor)을 앱처럼 다시 계산: 직전 조회(60초 안)와 남은 초가 같으면 그때 기준을 이어 쓰고, 아니면 이번 조회 시각.
// (로거의 anchor 열은 11/26 전까지 몇 시간 전 같은 값의 시각이 섞여 있어서 쓰지 않아요)
{
  const byKey = new Map();
  for (const p of predIdx.values()) {
    const k = `${p.stop}|${p.route}|${p.vehicle}`;
    if (!byKey.has(k)) byKey.set(k, []);
    byKey.get(k).push(p);
  }
  for (const list of byKey.values()) {
    list.sort((a, b) => a.t - b.t);
    for (let i = 0; i < list.length; i++) {
      const prev = list[i - 1];
      list[i].anchor = prev && list[i].t - prev.t <= 60e3 && prev.secs === list[i].secs ? prev.anchor : list[i].t;
    }
  }
}
const samples = [];
const prevArr = new Map();
for (const a of arrivals) {
  const key = `${a.stop}|${a.route}`;
  const from = prevArr.get(key) ?? a.t - 30 * 60e3;
  prevArr.set(key, a.t);
  for (const p of predIdx.values()) {
    if (p.stop !== a.stop || p.route !== a.route || p.t <= from || p.t > a.t) continue;
    if (p.vehicle && p.vehicle !== a.vehicle) continue; // 차량 번호가 있으면 같은 버스끼리만
    const lead = (a.t - p.t) / 1000;
    if (lead > 20 * 60) continue;
    const dkuP = a.stop === '단국대입구' ? predIdx.get(`단국대학교|${a.route}|${p.t}`) : null;
    samples.push({ d: a.d, stop: a.stop, route: a.route, lead, shownAt: p.anchor + p.secs * 1000, secs: p.secs, sa: p.sa, poll: p.t, actual: a.t, dkuAt: dkuP ? dkuP.anchor + dkuP.secs * 1000 : null, dkuSecs: dkuP?.secs, gps: a.gps });
  }
}
// DAYS=weekday / weekend 로 평일·주말만 볼 수 있어요
if (process.env.DAYS) {
  const wk = (s) => { const g = new Date(s.actual + 9 * 3600e3).getUTCDay(); return g === 0 || g === 6; };
  const keep = samples.filter((s) => (process.env.DAYS === 'weekend' ? wk(s) : !wk(s)));
  samples.length = 0;
  samples.push(...keep);
}
const med = (xs) => { const s = [...xs].sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; };
const q = (xs, f) => { const s = [...xs].sort((x, y) => x - y); return s[Math.floor(s.length * f)]; };
// travel dku -> entrance per route
const travel = {};
for (const a of arrivals.filter((x) => x.stop === '단국대입구')) {
  const dk = arrivals.find((x) => x.stop === '단국대학교' && x.vehicle === a.vehicle && x.route === a.route && x.t <= a.t && a.t - x.t < 15 * 60e3);
  if (dk) (travel[a.route] ??= []).push((a.t - dk.t) / 1000);
}
for (const [r, xs] of Object.entries(travel)) console.log(`단국대학교→단국대입구 ${r}: 중앙값 ${med(xs)}초, 25~75% ${q(xs, 0.25)}~${q(xs, 0.75)}초 (n=${xs.length})`);
console.log(`GPS로 잡은 도착 비율: ${['단국대학교', '단국대입구'].map((s) => { const a = arrivals.filter((x) => x.stop === s); return `${s} ${a.filter((x) => x.gps).length}/${a.length}`; }).join(', ')}`);
const days = [...new Set(samples.map((s) => s.d))].sort();
console.log('날짜:', days.join(' '));
const BUCKETS = [[0, 120], [120, 300], [300, 600], [600, 1200]];
// methods: f(sample, train) -> predicted arrival ms
const methods = {
  'TAGO 그대로': () => (s) => s.shownAt,
  '고정 보정(정류장별 중앙값 빼기)': (train) => {
    const b = {};
    for (const st of ['단국대학교', '단국대입구']) b[st] = med(train.filter((x) => x.stop === st && x.lead < 600).map((x) => (x.shownAt - x.actual) / 1000));
    return (s) => s.shownAt - b[s.stop] * 1000;
  },
  '정류장·노선별 고정 보정': (train) => {
    const b = {};
    for (const x of new Set(train.map((x) => `${x.stop}|${x.route}`))) b[x] = med(train.filter((y) => `${y.stop}|${y.route}` === x && y.lead < 600).map((y) => (y.shownAt - y.actual) / 1000));
    return (s) => s.poll + Math.max(0, s.secs - b[`${s.stop}|${s.route}`]) * 1000 + (s.shownAt - s.poll - s.secs * 1000);
  },
  '정류장·노선별, 짧으면 절반까지만': (train) => {
    const b = {};
    for (const x of new Set(train.map((x) => `${x.stop}|${x.route}`))) b[x] = med(train.filter((y) => `${y.stop}|${y.route}` === x && y.lead < 600).map((y) => (y.shownAt - y.actual) / 1000));
    return (s) => s.shownAt - Math.min(b[`${s.stop}|${s.route}`], s.secs * 0.5) * 1000;
  },
  '비율 보정(남은시간 × k)': (train) => {
    const k = {};
    for (const st of ['단국대학교', '단국대입구']) k[st] = med(train.filter((x) => x.stop === st && x.secs > 60 && x.lead < 900).map((x) => (x.actual - x.poll) / 1000 / x.secs));
    return (s) => s.poll + s.secs * k[s.stop] * 1000;
  },
  '입구=학교예측+이동시간': (train) => {
    const b = med(train.filter((x) => x.stop === '단국대학교' && x.lead < 600).map((x) => (x.shownAt - x.actual) / 1000));
    const bE = med(train.filter((x) => x.stop === '단국대입구' && x.lead < 600).map((x) => (x.shownAt - x.actual) / 1000));
    const tr = {};
    for (const r of Object.keys(ORD)) tr[r] = med(train.filter((x) => x.stop === '단국대입구' && x.route === r && x.dkuAt).map((x) => (x.actual - (x.dkuAt - b * 1000)) / 1000)) ?? 120;
    return (s) => {
      if (s.stop === '단국대학교') return s.shownAt - b * 1000;
      if (s.dkuAt && s.dkuSecs < s.secs) return s.dkuAt - b * 1000 + tr[s.route] * 1000;
      return s.shownAt - bE * 1000;
    };
  },
};
if (process.argv[3] === 'safe') {
  // 안전 쪽 보정: '버스가 보여준 시각보다 일찍 옴(놓침 위험)'을 얼마나 줄일 수 있는지, 대가로 얼마나 더 기다리는지
  // 남은 정류장 수(stopsAway)별로 따로 봐요: 멀수록 흔들림이 커서
  const saOf = (s) => s.sa;
  const groups = [[0, 1], [2, 3], [4, 6], [7, 99]];
  for (const st of ['단국대학교', '단국대입구']) for (const r of Object.keys(ORD)) {
    console.log(`\n${st} ${r}`);
    for (const [lo, hi] of groups) {
      const e = samples.filter((x) => x.stop === st && x.route === r && saOf(x) >= lo && saOf(x) <= hi).map((x) => (x.shownAt - x.actual) / 1000);
      if (e.length < 30) continue;
      const cols = [0.5, 0.8, 0.9, 0.95, 0.98].map((p) => {
        const o = q(e, p);
        const wait = med(e.map((x) => o - x).filter((x) => x > 0));
        return `${p * 100}%:${Math.round(o)}s(대기중앙${Math.round(wait)}s)`;
      });
      console.log(`  ${lo}~${hi}정류장 전 n=${e.length}  ${cols.join('  ')}`);
    }
  }
  process.exit(0);
}
if (process.argv[3] === 'perstop') {
  // 'N정거장 전에 있는 버스'가 실제로 몇 초 뒤 도착하나 (빠른 쪽 5%·10%, 중앙)
  //   A: 버스 위치 기준 (campus-pos: 정류장 3~4정거장 전까지만 기록돼요) — 앱이 위치로 '정거장 수'를 세는 방식과 같아요
  //   B: TAGO 'n정거장 전' 기준 (eta-preds, 6정거장 넘게도 있어요)
  const pq = (xs, f) => { const s = [...xs].sort((a, b) => a - b); return Math.round(s[Math.floor(s.length * f)]); };
  for (const st of ['단국대학교', '단국대입구']) {
    console.log(`\n${st}`);
    const arr = arrivals.filter((a) => a.stop === st);
    const byK = {};
    for (const a of arr) {
      const o = ORD[a.route][st === '단국대학교' ? 'dku' : 'entrance'];
      for (const p of pos) {
        if (p.vehicle !== a.vehicle || p.route !== a.route || p.t > a.t || a.t - p.t > 20 * 60e3) continue;
        const k = o - p.ord;
        if (k < 1 || k > 6) continue;
        (byK[k] ??= []).push((a.t - p.t) / 1000);
      }
    }
    for (const k of Object.keys(byK).sort()) {
      const xs = byK[k];
      console.log(`  A 위치 ${k}정거장 전 (n=${xs.length}): 빠르면 5% ${pq(xs, 0.05)}초 · 10% ${pq(xs, 0.1)}초 · 중앙 ${pq(xs, 0.5)}초`);
    }
    for (let k = 1; k <= 6; k++) {
      const xs = samples.filter((s) => s.stop === st && s.sa === k).map((s) => s.lead);
      if (xs.length > 30) console.log(`  B TAGO ${k}정거장 전 (n=${xs.length}): 빠르면 5% ${pq(xs, 0.05)}초 · 10% ${pq(xs, 0.1)}초 · 중앙 ${pq(xs, 0.5)}초`);
    }
  }
  process.exit(0);
}
if (process.argv[3] === 'jumps') {
  // 화면 숫자가 한 번 바뀔 때 얼마나 크게 바뀌는지 (같은 버스, 도착 15분 전부터)
  // 앱 보정값(config.js ETA_SAFE_SEC)과 같은 값
  const SAFE_OLD = { 단국대학교: { 두정우남행: [90, 340, 450, 430], 두정한성행: [70, 140, 280, 280] }, 단국대입구: { 두정우남행: [190, 290, 530, 520], 두정한성행: [200, 250, 320, 320] } };
  // 11/29 값 (config.js ETA_SAFE_SEC와 같게)
  const SAFE = { 단국대학교: { 두정우남행: [50, 310, 490, 490], 두정한성행: [50, 150, 290, 290] }, 단국대입구: { 두정우남행: [180, 250, 590, 590], 두정한성행: [160, 250, 380, 380] } };
  const g = (sa) => (sa <= 1 ? 0 : sa <= 3 ? 1 : sa <= 6 ? 2 : 3);
  const byArr = new Map();
  for (const s of samples) {
    if (s.lead > 900) continue;
    const k = `${s.stop}|${s.route}|${s.actual}`;
    if (!byArr.has(k)) byArr.set(k, []);
    byArr.get(k).push(s);
  }
  // 구간 대표 정류장 수(1, 2.5, 5, 8) 사이를 선으로 이어서 경계에서 튀지 않게
  const smooth = (row, sa) => {
    const xs = [1, 2.5, 5, 8];
    if (sa <= xs[0]) return row[0];
    if (sa >= xs[3]) return row[3];
    const i = xs.findIndex((x, k) => sa >= x && sa <= xs[k + 1]);
    return row[i] + ((row[i + 1] - row[i]) * (sa - xs[i])) / (xs[i + 1] - xs[i]);
  };
  const cut = {
    'TAGO 그대로': () => 0,
    '앱(11/26 값, 매끄럽게)': (s) => smooth(SAFE_OLD[s.stop][s.route], s.sa),
    '앱(11/29 값, 매끄럽게)': (s) => smooth(SAFE[s.stop][s.route], s.sa),
  };
  for (const mode of Object.keys(cut)) {
    const early = samples.filter((s) => s.lead < 900).map((s) => (s.shownAt - Math.min(s.secs, cut[mode](s)) * 1000 - s.actual) / 1000);
    console.log(`\n  [${mode}] 버스가 1분+ 일찍 옴 ${((early.filter((x) => x > 60).length / early.length) * 100).toFixed(1)}%, 더 기다림 중앙 ${Math.round(-med(early))}초`);
    if (process.env.BREAKDOWN && mode.includes('11/29')) {
      // 놓칠 뻔한 경우(1분+ 일찍 옴)가 '몇 정거장 전 예측'에서 주로 나오는지, 그때 남은 시간은 얼마였는지
      const all = samples.filter((s) => s.lead < 900);
      const bad = all.filter((s) => (s.shownAt - Math.min(s.secs, cut[mode](s)) * 1000 - s.actual) / 1000 > 60);
      for (const [lo, hi] of [[0, 1], [2, 3], [4, 6], [7, 99]]) {
        const g = all.filter((s) => s.sa >= lo && s.sa <= hi);
        const b = bad.filter((s) => s.sa >= lo && s.sa <= hi);
        console.log(`     ${lo}~${hi}정거장 전: 이 구간 예측 중 ${((b.length / g.length) * 100).toFixed(1)}% · 놓칠 뻔한 경우 전체의 ${((b.length / bad.length) * 100).toFixed(0)}%`);
      }
      const near = bad.filter((s) => s.sa <= 6).map((s) => (s.shownAt - Math.min(s.secs, cut[mode](s)) * 1000 - s.actual) / 1000);
      const nearAll = all.filter((s) => s.sa <= 6).length;
      for (const m of [1, 2, 3]) console.log(`     6정거장 안 예측에서 ${m}분 넘게 일찍 옴: ${((near.filter((x) => x > m * 60).length / nearAll) * 100).toFixed(1)}%`);
      for (const [lo, hi] of [[0, 3], [3, 6], [6, 10], [10, 15]]) {
        const g = all.filter((s) => s.lead >= lo * 60 && s.lead < hi * 60);
        const b = bad.filter((s) => s.lead >= lo * 60 && s.lead < hi * 60);
        console.log(`     실제 도착 ${lo}~${hi}분 전 예측: ${((b.length / g.length) * 100).toFixed(1)}% · 전체의 ${((b.length / bad.length) * 100).toFixed(0)}%`);
      }
    }
    for (const st of ['단국대학교', '단국대입구']) {
      const e = samples.filter((s) => s.lead < 900 && s.stop === st).map((s) => (s.shownAt - Math.min(s.secs, cut[mode](s)) * 1000 - s.actual) / 1000);
      console.log(`     ${st}: 1분+ 일찍 옴 ${((e.filter((x) => x > 60).length / e.length) * 100).toFixed(1)}%, 더 기다림 중앙 ${Math.round(-med(e))}초`);
    }
  }
  for (const mode of Object.keys(cut)) {
    const ups = [], downs = [];
    let polls = 0, trips = 0;
    for (const list of byArr.values()) {
      list.sort((a, b) => a.poll - b.poll);
      trips++;
      const shown = (s) => s.shownAt - Math.min(s.secs, cut[mode](s)) * 1000;
      for (let i = 1; i < list.length; i++) {
        if (list[i].poll - list[i - 1].poll > 60e3) continue;
        polls++;
        const j = (shown(list[i]) - shown(list[i - 1])) / 1000;
        if (j > 15) ups.push(j);
        else if (j < -15) downs.push(-j);
      }
    }
    const desc = (xs) => (xs.length ? `${xs.length}번(버스 1대당 ${(xs.length / trips).toFixed(1)}번), 크기 중앙 ${Math.round(med(xs))}초, 큰 쪽 10% ${Math.round(q(xs, 0.9))}초 이상` : '없음');
    console.log(`\n■ ${mode} (버스 ${trips}대, 도착 15분 전부터)`);
    console.log(`  늘어남(+15초 넘게): ${desc(ups)}`);
    console.log(`  줄어듦(-15초 넘게): ${desc(downs)}`);
  }
  process.exit(0);
}
if (process.argv[3] === 'safecv') {
  // 앱에 넣은 방식(정류장·노선·남은 정류장 수별 p% 지점 빼기)을 날짜 하나씩 빼고 검증
  const P = Number(process.argv[4] ?? 0.95);
  const g = (sa) => (sa <= 1 ? 0 : sa <= 3 ? 1 : sa <= 6 ? 2 : 3);
  const res = {};
  for (const d of days) {
    const train = samples.filter((s) => s.d !== d);
    const off = {};
    for (const s of train) ((off[`${s.stop}|${s.route}|${g(s.sa)}`] ??= [])).push((s.shownAt - s.actual) / 1000);
    const o = {};
    for (const [k, e] of Object.entries(off)) o[k] = q(e, P);
    for (const r of Object.keys(ORD)) for (const st of ['단국대학교', '단국대입구']) o[`${st}|${r}|3`] = Math.min(o[`${st}|${r}|3`], o[`${st}|${r}|2`]);
    for (const s of samples.filter((x) => x.d === d && x.lead < 900)) {
      const cut = Math.min(s.secs, o[`${s.stop}|${s.route}|${g(s.sa)}`] ?? 0);
      const e = (s.shownAt - cut * 1000 - s.actual) / 1000; // + = 버스가 보여준 것보다 일찍 옴
      (res[s.stop] ??= []).push(e);
    }
  }
  for (const [st, e] of Object.entries(res)) {
    const pct = (f) => ((e.filter(f).length / e.length) * 100).toFixed(1);
    console.log(`${st} (${P * 100}%, 15분 안 예측 ${e.length}개): 버스가 일찍 옴 ${pct((x) => x > 0)}% · 30초+ ${pct((x) => x > 30)}% · 1분+ ${pct((x) => x > 60)}% | 더 기다림 중앙 ${Math.round(-med(e))}초`);
  }
  process.exit(0);
}
if (process.argv[3] === 'sweep') {
  for (const st of ['단국대학교', '단국대입구']) {
    const e = samples.filter((x) => x.stop === st && x.lead < 600).map((x) => (x.shownAt - x.actual) / 1000);
    console.log(`\n${st} (도착 10분 안 예측 ${e.length}개) 보정값별: 1분+일찍옴 / 1분+늦게옴(더 기다림) / 2분+늦게옴`);
    for (const p of [0.4, 0.5, 0.55, 0.6, 0.65, 0.7]) {
      const o = q(e, p);
      const r = e.map((x) => x - o);
      const pct = (f) => Math.round((r.filter(f).length / r.length) * 100);
      console.log(`  ${Math.round(o)}초 빼기(${p * 100}%): ${pct((x) => x > 60)}% / ${pct((x) => x < -60)}% / ${pct((x) => x < -120)}%`);
    }
    for (const r of Object.keys(ORD)) {
      const er = samples.filter((x) => x.stop === st && x.route === r && x.lead < 600).map((x) => (x.shownAt - x.actual) / 1000);
      console.log(`  ${r}: 중앙 ${Math.round(med(er))}초`);
    }
    for (const d of days) console.log(`  ${d}: 중앙 ${Math.round(med(samples.filter((x) => x.stop === st && x.d === d && x.lead < 600).map((x) => (x.shownAt - x.actual) / 1000)))}초`);
  }
  process.exit(0);
}
for (const [name, mk] of Object.entries(methods)) {
  const res = {}; // stop -> bucket -> errs
  for (const d of days) {
    const f = mk(samples.filter((s) => s.d !== d));
    for (const s of samples.filter((x) => x.d === d)) {
      const b = BUCKETS.find(([lo, hi]) => s.lead >= lo && s.lead < hi);
      if (!b) continue;
      ((res[s.stop] ??= {})[b[0]] ??= []).push((f(s) - s.actual) / 1000);
    }
  }
  console.log(`\n■ ${name}`);
  for (const st of ['단국대학교', '단국대입구']) {
    const parts = BUCKETS.map(([lo, hi]) => {
      const e = res[st]?.[lo] ?? [];
      if (!e.length) return '';
      const early = e.filter((x) => x > 60).length / e.length; // bus came >1min earlier than shown (risk of missing)
      return `${lo / 60}~${hi / 60}분전: 중앙 ${Math.round(med(e))}s 절반 ${Math.round(q(e, 0.25))}~${Math.round(q(e, 0.75))} 1분+일찍옴 ${Math.round(early * 100)}%`;
    });
    console.log(`  ${st}\n    ${parts.join('\n    ')}`);
  }
}
