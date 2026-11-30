// 기록 재생 (12/1): 노트북 기록기가 실제로 모은 버스 GPS·TAGO 도착 예측을
// 그 시각 그대로 다시 틀어요. api.js가 '버스 위치'와 '도착 정보' 두 가지를 실제 서버 대신 여기서 받아요.
// 나머지 계산(보정·정차 측정·정체 감지·화면)은 평소와 똑같아서, 실제로 그 순간 앱을 켰다면 보였을 화면이 나와요.
//   - 속도는 실제 시간과 같아요 (카운트다운이 실제 시계로 흐르니까 빠르게 돌리면 계산이 어긋나요)
//   - 재생 시작 전 기록(warm)은 '그때부터 앱이 켜져 있었다'고 보고 정차·정체 측정에만 미리 넣어요
import SCENES from './replayData';

export { SCENES };

let cur = null; // { scene, startedAt }
const subs = new Set();
const emit = () => subs.forEach((f) => f(cur));

export const replayActive = () => !!cur;
/** 지금 재생이 어느 장면·언제 시작한 건지 (화면이 예전 정보를 안 쓰게 구분하는 값). 재생 중이 아니면 '' */
export const replayToken = () => (cur ? `${cur.scene.id}@${cur.startedAt}` : '');
export const replayScene = () => cur?.scene ?? null;

/** 지금 재생 중인 기록 속 시각(ms). 재생 중이 아니면 null */
export function replayNow(now = Date.now()) {
  if (!cur) return null;
  return Date.parse(cur.scene.startAt) + (now - cur.startedAt);
}
/** 화면에 보이는 'HH:MM 도착' 같은 시각을 기록 속 시각으로 맞추는 차이(ms) */
export const replayOffsetMs = (now = Date.now()) => (cur ? replayNow(now) - now : 0);

export function startReplay(id) {
  const scene = SCENES.find((s) => s.id === id);
  if (!scene) return;
  cur = { scene, startedAt: Date.now() };
  emit();
}
export function stopReplay() {
  if (!cur) return;
  cur = null;
  emit();
}
export function onReplayChange(fn) {
  subs.add(fn);
  return () => subs.delete(fn);
}

const elapsed = () => (Date.now() - cur.startedAt) / 1000;

// 기록은 25초쯤마다 한 번씩. 지금 시각까지 받은 마지막 조회 묶음을 돌려줘요
function latest(rows, match, t) {
  let at = -Infinity;
  for (const r of rows) if (r[0] <= t && r[0] > at && match(r)) at = r[0];
  return { at, rows: rows.filter((r) => r[0] === at && match(r)) };
}

const locItem = ([, , vehicle, ord, lat, lng]) => ({ vehicleno: vehicle, nodeord: ord, gpslati: lat, gpslong: lng });

/** api.js의 call()을 대신해요. 재생과 상관없는 요청(노선·정류장 목록)은 null → 실제 서버로 */
export function serveReplay(op, params) {
  if (!cur) return null;
  const t = elapsed();
  if (t > cur.scene.len) {
    stopReplay(); // 장면이 끝나면 실시간으로 돌아가요
    return null;
  }
  let items = null;
  if (op === 'locations') {
    // 캠퍼스 근처 버스만 기록돼 있어서, 조회 묶음이 75초 넘게 없으면 '근처에 버스 없음'.
    // 기록기가 TAGO 오류로 한두 번(약 60초) 건너뛴 구간이 있어서 그보다 길게 잡아요 — 짧으면 정체 측정이 끊겨요
    const { at, rows } = latest(cur.scene.locs, () => true, t);
    items = t - at > 75 ? [] : rows.filter((r) => r[1] === params.routeId).map(locItem);
  } else if (op === 'stopArrivals') {
    const { rows } = latest(cur.scene.arr, (r) => r[1] === params.nodeId, t);
    items = rows.map(([, , routeid, arrtime, away]) => ({ routeid, arrtime, arrprevstationcnt: away }));
  }
  if (items) items.ageSec = 0;
  return items;
}

/** 재생 시작 전 기록: [{ ago(초), lists: { routeId: [위치…] } }] — 정차·정체 측정에 미리 넣을 것 */
export function replayWarmup() {
  if (!cur) return [];
  const times = [...new Set(cur.scene.locs.map((r) => r[0]).filter((t) => t < 0))].sort((a, b) => a - b);
  return times.map((t) => {
    const lists = {};
    for (const r of cur.scene.locs) {
      if (r[0] !== t) continue;
      (lists[r[1]] ??= []).push({ vehicle: r[2], ord: r[3], lat: r[4], lng: r[5] });
    }
    return { ago: -t, lists };
  });
}
