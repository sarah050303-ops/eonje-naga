// '기록 재생' 데이터 만들기 → src/replayData.js
// 노트북 기록기(trip-log)가 실제로 모은 캠퍼스 버스 GPS(campus-pos.csv)와 TAGO 도착 예측(eta-preds.csv)에서
// 장면 몇 개를 잘라 그대로 담아요. 앱은 이 값을 실제 API 응답처럼 받아서 평소와 똑같이 계산해요.
//   node tools/make-replay.mjs [데이터 폴더]   (기본: ../trip-log/data)
import fs from 'fs';
import { join } from 'path';

const DATA = process.argv[2] ?? join(import.meta.dirname, '..', '..', 'trip-log', 'data');
const ROUTE = { 두정우남행: 'CAB285000006', 두정한성행: 'CAB285000007' };
const STOP = { 단국대학교: 'CAB285001478', 단국대입구: 'CAB285071397' };

// warmFrom: 재생을 시작하기 전 기록. 앱이 그때부터 켜져 있었던 것처럼 정차·정체 측정에만 미리 넣어요
const SCENES = [
  {
    id: 'crowd',
    title: '만원 의심: 단국대학교에서 오래 정차',
    desc: '11/24(화) 17시 44분. 두정우남행 버스가 단국대학교에 약 3분 40초 서 있었어요 (평소 중앙값 32초).',
    dir: 'CAB285000006', date: '2026-11-24', warmFrom: '17:42:30', start: '17:44:40', end: '17:52:00',
  },
  {
    id: 'stall',
    title: '정체: 버스가 13분 넘게 제자리',
    desc: '11/27(금) 9시 49분. 두정우남행 버스가 단국대 삼거리 근처에서 13분 넘게 움직이지 않았어요.',
    dir: 'CAB285000006', date: '2026-11-27', warmFrom: '09:44:30', start: '09:49:30', end: '10:00:30',
  },
];

const read = (f) =>
  fs.readFileSync(join(DATA, f), 'utf8').replace(/^﻿/, '').trim().split(/\r?\n/).slice(1).map((l) => l.split(','));
const pos = read('campus-pos.csv');
const preds = read('eta-preds.csv');
const sec = (hms) => { const [h, m, s] = hms.split(':').map(Number); return h * 3600 + m * 60 + s; };

const out = SCENES.map((sc) => {
  const base = sec(sc.start);
  const inWin = (d, t) => d === sc.date && sec(t) >= sec(sc.warmFrom) && sec(t) <= sec(sc.end);
  // [재생 시작 기준 초, 노선 id, 차량, 순번, 위도, 경도]
  const locs = pos.filter(([d, t]) => inWin(d, t)).map(([, t, r, v, o, la, ln]) => [sec(t) - base, ROUTE[r], v, +o, +la, +ln]);
  // [재생 시작 기준 초, 정류장 id, 노선 id, 남은 초(TAGO 그대로), n정거장 전]
  const arr = preds.filter(([d, t]) => inWin(d, t)).map(([, t, s, r, secs, away]) => [sec(t) - base, STOP[s], ROUTE[r], +secs, +away]);
  console.log(sc.id, '위치', locs.length, '도착', arr.length);
  return { ...sc, startAt: `${sc.date}T${sc.start}+09:00`, len: sec(sc.end) - base, locs, arr };
});

const file = join(import.meta.dirname, '..', 'src', 'replayData.js');
fs.writeFileSync(
  file,
  '// tools/make-replay.mjs가 만든 파일이에요 (직접 고치지 마세요). 실제 기록: campus-pos.csv · eta-preds.csv\n' +
    `export default ${JSON.stringify(out)};\n`
);
console.log('→', file);
