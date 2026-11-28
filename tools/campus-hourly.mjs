// 서버 GPS 기록(campus-pos.csv)으로 시간대별 '단국대학교 정차 시간'과 '단국대입구 통과로 보이는 비율'을 구해서
// 교통카드 통계(src/campusCrowdStats.js)의 시간대별 혼잡도와 나란히 놓아요.
// 실행: node tools/campus-hourly.mjs [data/campus-pos.csv] [src/campusCrowdStats.js]
// (11/25: 13시를 '붐빔'에 넣을지 1주일치로 다시 보려고 만듦. 정차 시간은 GPS 30초 간격이라 거칠어요)
import { readFileSync } from 'node:fs';

const [, , csv = 'data/campus-pos.csv', statsFile = 'src/campusCrowdStats.js'] = process.argv;
const rows = readFileSync(csv, 'utf8').replace(/^﻿/, '').trim().split(/\r?\n/).slice(1).map((l) => {
  const [date, time, route, vehicle, ord, lat, lng] = l.split(',');
  return { date, time, route, vehicle, ord: +ord, lat: +lat, lng: +lng, t: Date.parse(`${date}T${time}+09:00`) };
});
const stats = JSON.parse(readFileSync(statsFile, 'utf8').match(/=\s*(\{[\s\S]*\});/)[1]);
const U = { lat: 36.83519294, lng: 127.16890965 };
const E = { lat: 36.832982, lng: 127.166025 };
const uOrd = { 두정우남행: 32, 두정한성행: 9 };
const dist = (a, b) => {
  const r = Math.PI / 180;
  const x = (b.lng - a.lng) * r * Math.cos(((a.lat + b.lat) / 2) * r);
  const y = (b.lat - a.lat) * r;
  return Math.sqrt(x * x + y * y) * 6371000;
};
const inU = (p) => (p.ord === uOrd[p.route] || p.ord === uOrd[p.route] - 1) && dist(p, U) <= 50;

const byV = {};
rows.forEach((r) => (byV[`${r.date}|${r.vehicle}`] ??= []).push(r));
const visits = [];
for (const list of Object.values(byV)) {
  list.sort((a, b) => a.t - b.t);
  for (let i = 0; i < list.length; i++) {
    if (!inU(list.at(i))) continue;
    let j = i;
    while (j + 1 < list.length && inU(list.at(j + 1)) && list.at(j + 1).t - list.at(j).t < 120000) j++;
    // 단국대학교를 떠난 뒤 4분 안의 점들로 단국대입구 50m 안에 찍혔는지
    const after = list.slice(j + 1).filter((p) => p.t - list.at(j).t < 240000);
    const nearE = after.filter((p) => dist(p, E) <= 50).length;
    const d = new Date(list.at(i).t);
    visits.push({
      date: list.at(i).date,
      dow: d.getDay(),
      hour: Number(list.at(i).time.slice(0, 2)),
      route: list.at(i).route,
      dwell: (list.at(j).t - list.at(i).t) / 1000,
      entranceSeen: after.length >= 2 ? nearE > 0 : null, // 뒤 기록이 너무 적으면 모름
    });
    i = j;
  }
}
const weekday = visits.filter((v) => v.dow >= 1 && v.dow <= 5);
const days = [...new Set(weekday.map((v) => v.date))];
console.log(`평일 단국대학교 방문 ${weekday.length}회 (${days.join(', ')})\n`);
const med = (a) => (a.length ? [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)] : '-');
console.log('시 | 방문 | 정차 중앙값 | 90초↑ 비율 | 입구 안 찍힘 비율 | 통계: 가장 붐비는 버스 혼잡도 | 통계 안내');
for (let h = 7; h <= 22; h++) {
  const v = weekday.filter((x) => x.hour === h);
  const s = stats.hours.find((x) => x.hour === h);
  const known = v.filter((x) => x.entranceSeen != null);
  const level = !s ? '' : s.cgstMax >= 100 ? '지나칠 수 있음' : s.cgstMax >= 80 ? '붐빔' : '';
  console.log(
    `${String(h).padStart(2, '0')} | ${String(v.length).padStart(2)} | ${String(med(v.map((x) => x.dwell))).padStart(3)}s | ${
      v.length ? Math.round((v.filter((x) => x.dwell >= 90).length / v.length) * 100) : '-'
    }% | ${known.length ? Math.round((known.filter((x) => !x.entranceSeen).length / known.length) * 100) + '% (' + known.length + ')' : '-'} | ${s ? Math.round(s.cgstMax) + '%' : '-'} | ${level}`
  );
}
// 통계로 '안내'하는 시간대 vs 나머지 시간대
const group = (pred) => weekday.filter((v) => {
  const s = stats.hours.find((x) => x.hour === v.hour);
  return s && pred(s.cgstMax);
});
for (const [label, g] of [['통계 안내 시간대(혼잡도 80%↑)', group((c) => c >= 80)], ['나머지 시간대', group((c) => c < 80)]]) {
  const known = g.filter((x) => x.entranceSeen != null);
  console.log(`\n${label}: 방문 ${g.length}회, 정차 중앙값 ${med(g.map((x) => x.dwell))}s, 90초↑ ${Math.round((g.filter((x) => x.dwell >= 90).length / g.length) * 100)}%, 입구 안 찍힘 ${Math.round((known.filter((x) => !x.entranceSeen).length / known.length) * 100)}% (${known.length}회 중)`);
}
