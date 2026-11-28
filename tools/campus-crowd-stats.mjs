// 국토부 재차인원·혼잡도 통계(교통카드 기반)로 11번 버스가 단국대학교에서 사람을 많이 태우는 시간대를 구해요.
// 통계는 실시간이 아니고 약 4주 늦게 나와요 → 한 달에 한 번 정도 다시 돌려서 src/campusCrowdStats.js 를 갱신하세요.
//
// 실행: node tools/campus-crowd-stats.mjs [--days 20] [--write]
//   키: 환경변수 TAGO_KEY 또는 .env.local 의 TAGO_KEY (출력하지 않아요)
//   --write 를 주면 src/campusCrowdStats.js 를 새로 써요. 없으면 표만 보여줘요.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const DAYS = Number(args[args.indexOf('--days') + 1]) || 20; // 모을 평일 수
const WRITE = args.includes('--write');

const envFile = join(ROOT, '.env.local');
const key = (process.env.TAGO_KEY ?? (existsSync(envFile) ? readFileSync(envFile, 'utf8').match(/^TAGO_KEY=(.*)$/m)?.[1] : '') ?? '')
  .trim()
  .replace(/^"|"$/g, '');
if (!key) throw new Error('TAGO_KEY가 없어요 (환경변수 또는 .env.local)');

const BASE = 'https://apis.data.go.kr/1613000';
const ONBOARD = 'NumberofOnBoardPassengersbyRoute/getNumberofOnBoardPassengersbyRoute';
const CONGESTION = 'RouteCongestionLevel/getRouteCongestionLevel';
const RTE = '29001504'; // 11번 (통계 노선 ID. TAGO 실시간 노선 ID와 달라요)
const SGG = '44131'; // 천안시 동남구 (단국대학교·단국대입구가 여기)
const DKU = '2923042'; // 단국대학교
const BEFORE = '2922092'; // 단국대삼거리 (단국대학교 바로 전)

async function fetchAll(path, date) {
  const out = [];
  for (let page = 1; page <= 20; page++) {
    const qs = new URLSearchParams({ serviceKey: key, pageNo: String(page), numOfRows: '1000', dataType: 'JSON', ctpv_cd: '44', sgg_cd: SGG, opr_ymd: date, rte_id: RTE });
    const res = await fetch(`${BASE}/${path}?${qs}`);
    const text = await res.text();
    let j;
    try {
      j = JSON.parse(text);
    } catch {
      throw new Error(`응답을 읽을 수 없어요 (${res.status}): ${text.slice(0, 120)}`);
    }
    // 응답 최상위 키가 'Response'(대문자)예요
    const it = (j.Response ?? j.response ?? j)?.body?.items?.item ?? [];
    const items = Array.isArray(it) ? it : [it];
    out.push(...items.filter((x) => x.rte_id === RTE));
    if (items.length < 1000) break;
  }
  return out;
}

const ymd = (d) => `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
const DOW = ['일', '월', '화', '수', '목', '금', '토'];

// 오늘부터 거슬러 올라가며 데이터가 있는 평일을 모아요 (최근 2주는 아직 없을 가능성이 커서 건너뛰어요)
const days = [];
const d = new Date();
d.setDate(d.getDate() - 14);
for (let tries = 0; days.length < DAYS && tries < 90; tries++, d.setDate(d.getDate() - 1)) {
  if (d.getDay() === 0 || d.getDay() === 6) continue;
  const date = ymd(d);
  const onboard = await fetchAll(ONBOARD, date);
  if (!onboard.length) continue;
  const congestion = await fetchAll(CONGESTION, date);
  days.push({ date, dow: d.getDay(), onboard, congestion });
  process.stdout.write(`${date}(${DOW[d.getDay()]}) `);
}
console.log(`\n평일 ${days.length}일 (${days.at(-1)?.date} ~ ${days[0]?.date})`);

// 시간대별: 단국대학교 출발 재차인원, 단국대학교에서 늘어난 인원(= 탄 사람 - 내린 사람), 단국대학교 혼잡도
const hours = {};
for (const day of days) {
  const nope = (id, h) => day.onboard.find((x) => x.sttn_id === id && x.tzon === h)?.avg_scdtm_nope;
  const tz = [...new Set(day.onboard.map((x) => x.tzon))];
  for (const h of tz) {
    const atDku = nope(DKU, h);
    if (atDku == null) continue;
    const before = nope(BEFORE, h);
    const cg = day.congestion.filter((x) => x.sttn_id === DKU && x.tzon === h).map((x) => Number(x.cgst));
    const e = (hours[+h] ??= { onboard: [], boarded: [], cgst: [], cgstMax: [] });
    e.onboard.push(Number(atDku));
    if (before != null) e.boarded.push(Number(atDku) - Number(before));
    if (cg.length) {
      e.cgst.push(cg.reduce((a, b) => a + b, 0) / cg.length);
      e.cgstMax.push(Math.max(...cg));
    }
  }
}
const avg = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);
const med = (a) => (a.length ? [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)] : null);
const r1 = (v) => (v == null ? null : Math.round(v * 10) / 10);

const table = Object.entries(hours)
  .map(([h, e]) => ({
    hour: +h,
    days: e.onboard.length,
    onboard: r1(avg(e.onboard)), // 단국대학교 출발 평균 재차인원
    onboardHigh: r1([...e.onboard].sort((x, y) => x - y)[Math.floor(e.onboard.length * 0.8)] ?? null), // 붐비는 날(상위 20%)
    boarded: r1(med(e.boarded)), // 단국대학교에서 늘어난 인원 (중앙값)
    cgst: r1(avg(e.cgst)), // 단국대학교 평균 혼잡도
    cgstMax: r1(med(e.cgstMax)), // 그 시간대 가장 붐빈 운행의 혼잡도 (날짜별 중앙값)
  }))
  .sort((a, b) => a.hour - b.hour);

console.log('\n시 | 일수 | 단국대학교 출발 재차인원(평균/붐비는 날) | 단국대학교에서 늘어난 인원 | 혼잡도 평균/최대');
for (const t of table) {
  console.log(`${String(t.hour).padStart(2, '0')} | ${t.days} | ${t.onboard} / ${t.onboardHigh} | ${t.boarded} | ${t.cgst} / ${t.cgstMax}`);
}

if (WRITE) {
  const file = join(ROOT, 'src', 'campusCrowdStats.js');
  const body = `// 자동 생성: node tools/campus-crowd-stats.mjs --write  (손으로 고치지 마세요)
// 국토부 재차인원·혼잡도 통계(교통카드 기반, 약 4주 늦게 나옴), 11번 두정우남행 방향 단국대학교 정류장, 평일 평균
// hour: 시(0~23), onboard: 단국대학교 출발 평균 재차인원, onboardHigh: 붐비는 날(상위 20%) 재차인원,
// boarded: 단국대학교에서 늘어난 인원(중앙값), cgst: 평균 혼잡도, cgstMax: 그 시간대 가장 붐빈 운행의 혼잡도
export const CAMPUS_CROWD_STATS = ${JSON.stringify(
    { from: days.at(-1)?.date, to: days[0]?.date, weekdays: days.length, hours: table },
    null,
    2
  )};
`;
  writeFileSync(file, body);
  console.log(`\n저장: ${file}`);
}
