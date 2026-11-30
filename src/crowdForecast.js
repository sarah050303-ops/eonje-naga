// 시간대 혼잡 예보: 교통카드 통계(campusCrowdStats.js)로 '이 시간대엔 단국대학교에서 사람이 많이 타서
// 단국대입구에서는 버스가 그냥 지나칠 수 있다'를 미리 알려줘요.
// 실시간 측정(crowd.js, 단국대학교 GPS 정차 시간)은 앱을 켜 둔 동안만 쌓이니까, 막 앱을 연 사람에게도 줄 수 있는 기본 안내예요.
import { replayOffsetMs } from './replay';
import { CAMPUS_CROWD_STATS } from './campusCrowdStats';

export const ENTRANCE_STOP_ID = 'CAB285071397'; // 단국대입구 (TAGO)
// 통계에는 두정우남행 방향의 캠퍼스 구간만 있어요 (두정한성행이 캠퍼스를 지나는 구간은 통계에 안 나옴).
// 11/25 결정: 두정한성행도 같은 단국대학교 → 단국대입구를 지나고 GPS 기록에서도 지나친 운행이 보여서,
// 두정우남행 통계로 똑같이 안내하되 문장에 '두정우남행 기준'이라고 밝혀요.
export const STATS_ROUTE_ID = 'CAB285000006'; // 11번 두정우남행 (TAGO)
const ROUTE_IDS = [STATS_ROUTE_ID, 'CAB285000007']; // 11번 두정우남행 · 두정한성행

// '가장 붐비는 버스'의 혼잡도(%) 기준. 100 넘으면 정원 초과 → 입구에서 못 탈 수 있어요
const PASS_LIKELY = 100;
const BUSY = 80;

/**
 * atMs: 버스가 내 정류장에 도착하는 시각, routeId: 그 버스 노선(TAGO), stopId: 내 정류장(TAGO)
 * → null | { level: 'pass' | 'busy', hour, boarded, cgstMax, onboard, borrowed }
 *   borrowed: 이 버스 방향의 통계가 없어서 두정우남행 통계를 빌려 쓴 경우
 */
export function crowdForecast(atMs, routeId, stopId) {
  if (stopId !== ENTRANCE_STOP_ID || !ROUTE_IDS.includes(routeId)) return null;
  const d = new Date(atMs + replayOffsetMs()); // 기록 재생 중엔 기록 속 시각 기준
  if (d.getDay() === 0 || d.getDay() === 6) return null; // 통계는 평일만
  const h = CAMPUS_CROWD_STATS.hours.find((x) => x.hour === d.getHours());
  if (!h || h.cgstMax == null) return null;
  const level = h.cgstMax >= PASS_LIKELY ? 'pass' : h.cgstMax >= BUSY ? 'busy' : null;
  return (
    level && {
      level,
      hour: h.hour,
      boarded: h.boarded,
      cgstMax: Math.round(h.cgstMax),
      onboard: h.onboard,
      borrowed: routeId !== STATS_ROUTE_ID,
    }
  );
}

// 숫자는 '버스 한 대' 기준으로만 말해요. 시간당 합계(예: 208명)는 한 버스에 그만큼 탄다고 읽혀요 (11/25 사용자 의견)
// 확률은 말하지 않아요: 단국대입구에서 실제로 못 탄 비율은 아직 어떤 데이터에도 없어요
export function forecastMessage(f, altName, altHint) {
  const onboard = f.onboard != null ? `평균 ${Math.round(f.onboard)}명이 타 있고` : '사람이 많이 타 있고';
  const basis = f.borrowed ? ' (두정우남행 버스 통계예요.)' : '';
  if (f.level === 'pass') {
    return (
      `평일 ${f.hour}시대엔 ${altName}에서 떠나는 버스 한 대에 ${onboard}, 가장 붐비는 버스는 정원을 넘어요. ` +
      `단국대입구에서는 못 탈 수도 있어요.${altHint ? ` ${altHint}` : ''}${basis}`
    );
  }
  const onboardBusy = f.onboard != null ? `평균 ${Math.round(f.onboard)}명이 타 있어서` : '사람이 많이 타 있어서';
  return `평일 ${f.hour}시대엔 ${altName}에서 떠나는 버스 한 대에 ${onboardBusy} 붐벼요. 단국대입구에서는 자리가 없을 수 있어요.${basis}`;
}

export const forecastSummary = (f) => (f.level === 'pass' ? '이 시간대엔 꽉 찬 버스가 와요' : '이 시간대엔 붐벼요');
