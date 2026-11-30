// 출발 진행 바의 상태 계산 (순수 함수 — 화면과 분리해서 테스트하기 쉽게)
import { runSecsFor } from './time';

// 지금 걸어 나가도 이보다 여유가 많으면 '가만히 서 있음'(idle)
export const IDLE_SLACK_SEC = 60;
// 뛰는 시간은 따로 상수를 두지 않고 앱의 기존 기준(time.js runSecsFor: 걷는 시간의 30%, 최대 1분 단축)을 써요.
// 그래야 메인 문구('뛰어야 해요')·버스 목록('뛰면 가능')과 캐릭터 상태가 엇갈리지 않아요.

const clamp01 = (v) => Math.max(0, Math.min(1, v));

/**
 * etaSec:  버스 도착까지 남은 초 (busArrivalAt - now)
 * walkSec: 출발 건물 → 정류장 걷는 초
 * runSec:  뛰면 걸리는 초 (기본: 앱 기준)
 * 반환 { state: 'idle'|'walk'|'run'|'missed', slackSec, progress(0~1) }
 *  - slackSec = 지금 바로 걸어 나가면 남는 여유 (음수면 이미 늦음)
 *  - progress = 나갈 때(걷기 시작 = 여유가 IDLE_SLACK_SEC 남은 순간)부터 버스 도착까지를 0→1로.
 *    그 사이 캐릭터가 일정한 속도로 오른쪽(정류장)으로 가고, 버스가 도착하는 순간 끝에 닿아요 (GPS 없이 어림)
 */
export function getDepartureState(etaSec, walkSec, runSec = runSecsFor(walkSec)) {
  const slackSec = etaSec - walkSec;
  let state;
  if (etaSec < runSec) state = 'missed';
  else if (slackSec > IDLE_SLACK_SEC) state = 'idle';
  else if (slackSec >= 0) state = 'walk';
  else state = 'run';
  const span = walkSec + IDLE_SLACK_SEC; // 걷기 시작 ~ 버스 도착
  const progress = span > 0 ? clamp01(1 - etaSec / span) : 0;
  return { state, slackSec, progress };
}
