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
const preds = csv('eta-preds.csv').map(([d, t, stop, route, secs, sa, anchor]) => ({ d, t: ts(d, t), stop, route, secs: +secs, sa: +sa, anchor: ts(d, anchor) }));
arrivals.sort((a, b) => a.t - b.t);
// samples: each poll before arrival, nearest-bus prediction. Also attach DKU prediction at same poll (for entrance).
const predIdx = new Map(); // stop|route|t -> min secs pred
for (const p of preds) {
  const k = `${p.stop}|${p.route}|${p.t}`;
  const c = predIdx.get(k);
  if (!c || p.secs < c.secs) predIdx.set(k, p);
}
// 기준 시각(anchor)을 앱처럼 다시 계산: 직전 조회(60초 안)와 남은 초가 같으면 그때 기준을 이어 쓰고, 아니면 이번 조회 시각.
// (로거의 anchor 열은 11/26 전까지 몇 시간 전 같은 값의 시각이 섞여 있어서 쓰지 않아요)
{
  const byKey = new Map();
  for (const p of predIdx.values()) {
    const k = `${p.stop}|${p.route}`;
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
    const lead = (a.t - p.t) / 1000;
    if (lead > 20 * 60) continue;
    const dkuP = a.stop === '단국대입구' ? predIdx.get(`단국대학교|${a.route}|${p.t}`) : null;
    samples.push({ d: a.d, stop: a.stop, route: a.route, lead, shownAt: p.anchor + p.secs * 1000, secs: p.secs, sa: p.sa, poll: p.t, actual: a.t, dkuAt: dkuP ? dkuP.anchor + dkuP.secs * 1000 : null, dkuSecs: dkuP?.secs, gps: a.gps });
  }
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
if (process.argv[3] === 'jumps') {
  // 화면 숫자가 한 번 바뀔 때 얼마나 크게 바뀌는지 (같은 버스, 도착 15분 전부터)
  // 앱 보정값(config.js ETA_SAFE_SEC)과 같은 값
  const SAFE = { 단국대학교: { 두정우남행: [90, 340, 450, 430], 두정한성행: [70, 140, 280, 280] }, 단국대입구: { 두정우남행: [190, 290, 530, 520], 두정한성행: [200, 250, 320, 320] } };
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
    '앱(안전 보정, 구간)': (s) => SAFE[s.stop][s.route][g(s.sa)],
    '앱(안전 보정, 매끄럽게)': (s) => smooth(SAFE[s.stop][s.route], s.sa),
  };
  for (const mode of Object.keys(cut)) {
    const early = samples.filter((s) => s.lead < 900).map((s) => (s.shownAt - Math.min(s.secs, cut[mode](s)) * 1000 - s.actual) / 1000);
    console.log(`\n  [${mode}] 버스가 1분+ 일찍 옴 ${((early.filter((x) => x > 60).length / early.length) * 100).toFixed(1)}%, 더 기다림 중앙 ${Math.round(-med(early))}초`);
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
