// 내 평지 걸음 속도(km/h)를 어디서 가져올지 한 곳에 모아 둔 파일.
//
// 지금: 설정에 저장된 값을 써요. 이 값은 세 가지로 정해져요.
//   1) 직접 입력 (건강 앱 → 탐색 → 이동성 → '걷기 속도'를 보고)
//   2) '걸으면서 내 속도 재기' (GPS + 만보계, WalkMeasure.js)
//   3) 평소 걸음으로 자동 맞추기 (iPhone 걸음 기록 × 내 보폭, autoWalkSpeed.js)
// 나중에: Apple 개발자 계정으로 개발 빌드를 만들면 이 함수만 HealthKit의
//         HKQuantityTypeIdentifierWalkingSpeed 를 읽도록 바꾸면 돼요.
//         (Expo Go에서는 HealthKit을 쓸 수 없어요)
export const DEFAULT_WALK_SPEED = 4.8;

export function getWalkSpeedKmh(state) {
  const v = Number(state?.walkSpeedKmh);
  return Number.isFinite(v) && v > 0 ? v : DEFAULT_WALK_SPEED;
}

// 내 보폭(m/걸음). 밖에서 GPS로 걸음 속도를 잴 때 'GPS 거리 ÷ 걸음 수'로 저장돼요.
// 저장된 값이 없으면 성인 평균 보폭으로 추정해요.
export const DEFAULT_STRIDE_M = 0.7;
export const STRIDE_RANGE = [0.4, 1.1]; // 이 범위를 벗어나면 측정 오류로 봐요

export function getStrideM(state) {
  const v = Number(state?.strideM);
  return Number.isFinite(v) && v >= STRIDE_RANGE[0] && v <= STRIDE_RANGE[1] ? v : null;
}
