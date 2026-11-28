// 데모 모드: API 키 없이도 앱을 확인할 수 있도록 시간에 따라 움직이는 가짜 버스를 만들어요.
// 정류장 이름과 좌표는 실제 노선과 관계없는 예시예요.

const NAMES = [
  '기점(데모)', '시청앞', '중앙시장', '역전사거리', '버스터미널', '신부동',
  '공원입구', '아파트단지', '주민센터', '도서관앞', '체육공원', '삼거리',
  '안서동입구', '상명대앞', '단국대학교', '단국대입구', '호수공원', '종점(데모)',
];
const N = NAMES.length;

const SEC_PER_STOP = 85;
const HEADWAY = 11 * 60; // 11분 간격
const BUS_COUNT = 4;
const CROWD_DWELL = 100; // '데모-2'는 단국대학교에서 사람이 많이 타서 100초 더 정차

export const DEMO_ROUTE = { id: 'DEMO-11', no: '11', dest: '종점', label: '종점행 (데모)' };
export const DEMO_ALT_ORD = 15; // 단국대학교 (사람이 많이 타는 앞 정류장)
export const DEMO_TARGET_ORD = 16; // 단국대입구 (내 정류장)

// 단국대 천안캠퍼스 근처를 대략 지나가게 만든 가짜 좌표
const TARGET = { lat: 36.8338, lng: 127.1792 };
export const stops = NAMES.map((name, i) => {
  const d = i + 1 - DEMO_TARGET_ORD;
  return { id: `DEMO-N${i + 1}`, name, ord: i + 1, lat: TARGET.lat + d * 0.0018, lng: TARGET.lng - d * 0.002 };
});

const STALL_ORD = 10; // '데모-3'은 도서관앞 근처에서 5분 동안 꼼짝 못 함 (정체 시연)
const STALL_SECS = 300;
const dwellAt = (k, ord) =>
  (k === 1 && ord === DEMO_ALT_ORD ? CROWD_DWELL : 0) + (k === 2 && ord === STALL_ORD ? STALL_SECS : 0);

/** k번 버스가 기점 출발 후 ord 정류장에 도착하기까지 걸리는 시간 */
function timeToReach(k, ord) {
  let t = 0;
  for (let i = 1; i < ord; i++) t += dwellAt(k, i) + SEC_PER_STOP;
  return t;
}

const LOOP = N * SEC_PER_STOP + CROWD_DWELL + STALL_SECS + 240; // 종점 회차 포함

function busStates() {
  const now = Date.now() / 1000;
  const list = [];
  for (let k = 0; k < BUS_COUNT; k++) {
    const elapsed = (now + k * HEADWAY) % LOOP;
    let t = elapsed;
    for (let ord = 1; ord < N; ord++) {
      const dwell = dwellAt(k, ord);
      if (t < dwell) {
        list.push({ k, elapsed, progress: ord });
        break;
      }
      t -= dwell;
      if (t < SEC_PER_STOP) {
        list.push({ k, elapsed, progress: ord + t / SEC_PER_STOP });
        break;
      }
      t -= SEC_PER_STOP;
    }
  }
  return list;
}

const vehicleName = (k) => `데모-${k + 1}`;

export async function getRoutes() {
  return [DEMO_ROUTE];
}

export async function getStops() {
  return stops;
}

export async function getBusLocations() {
  return busStates().map(({ k, progress }) => {
    const ord = Math.floor(progress);
    const a = stops[ord - 1];
    const b = stops[Math.min(ord, N - 1)];
    const f = progress - ord; // 다음 정류장까지 간 비율 → 가짜 GPS 좌표
    return {
      vehicle: vehicleName(k),
      ord,
      stopId: a.id,
      stopName: a.name,
      lat: a.lat + (b.lat - a.lat) * f,
      lng: a.lng + (b.lng - a.lng) * f,
    };
  });
}

export async function getArrivals(stopId) {
  const target = stops.find((s) => s.id === stopId);
  if (!target) return [];
  return busStates()
    .filter((b) => b.progress <= target.ord)
    .map((b) => ({
      vehicle: vehicleName(b.k),
      secs: Math.max(0, Math.round(timeToReach(b.k, target.ord) - b.elapsed)),
      stopsAway: target.ord - Math.floor(b.progress),
    }))
    .sort((a, b) => a.secs - b.secs)
    .slice(0, 2); // 실제 API처럼 가까운 2대만
}

/** 데모에서 앱을 켜자마자 혼잡 기록이 보이도록 넣어 두는 가짜 측정값 */
export function demoCrowdSeed(now = Date.now()) {
  return [{ vehicle: '데모-2', dwellSecs: 170, at: now - 12 * 60 * 1000 }];
}
