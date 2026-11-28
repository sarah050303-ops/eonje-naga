// 평소 걸음으로 내 걸음 속도를 자동으로 맞춰요 (iPhone 전용).
//
// iPhone은 앱이 꺼져 있어도 걸음 수를 계속 기록하고 최근 7일 치를 보관해요.
// 앱이 켜질 때 그 기록을 1분 단위로 읽어서 '쉬지 않고 걷던 1분'(분당 90~140걸음)만 골라요.
// 걸음 속도 = 분당 걸음 수(중앙값) × 내 보폭. 보폭은 '걸으면서 내 속도 재기'에서 저장돼요.
//
// 저장 형태 state.walkAuto = { on, cadences: [{ t, spm }], scannedUntil, permSeq(권한 허용 신호) }
//   cadences에는 속도 대신 분당 걸음 수를 저장해요. 보폭을 다시 재면 속도도 바로 다시 계산돼요.
import { Platform } from 'react-native';
import { Pedometer } from 'expo-sensors';
import { getStrideM } from './walkSpeed';

const MIN = 60 * 1000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

const CADENCE_MIN = 90; // 이보다 적으면 서성이거나 멈췄다 걸은 1분
const CADENCE_MAX = 140; // 이보다 많으면 뛴 1분
const HOUR_MIN_STEPS = CADENCE_MIN * 2; // 이보다 적게 걸은 시간대는 1분 단위로 안 봐요
const FIRST_SCAN = 2 * DAY; // 처음엔 최근 이틀만 (조회가 너무 많아지지 않게)
const MAX_DRILL = 6; // 한 번에 1분 단위로 살펴볼 시간대 수. 남은 건 다음에 이어서 봐요
const KEEP = 7 * DAY;
const MAX_KEEP = 1000;
export const MIN_SAMPLES = 10; // 걷는 1분이 이만큼 모여야 속도를 정해요

export const autoSupported = Platform.OS === 'ios';

export const isAutoOn = (state) => autoSupported && state?.walkAuto?.on !== false;

// 권한을 '물어보지 않고' 확인만 해요. (앱을 켜자마자 권한 창이 뜨지 않게)
export async function hasStepPermission() {
  if (!autoSupported) return false;
  try {
    if (!(await Pedometer.isAvailableAsync())) return false;
    return (await Pedometer.getPermissionsAsync()).granted;
  } catch {
    return false;
  }
}

export async function requestStepPermission() {
  if (!autoSupported) return false;
  try {
    if (!(await Pedometer.isAvailableAsync())) return false;
    return (await Pedometer.requestPermissionsAsync()).granted;
  } catch {
    return false;
  }
}

const stepsBetween = async (a, b) => (await Pedometer.getStepCountAsync(new Date(a), new Date(b))).steps;
const walking = (n) => n >= CADENCE_MIN && n <= CADENCE_MAX;

/** 지난번에 본 곳부터 지금까지의 걸음 기록에서 '쉬지 않고 걷던 1분'을 찾아요. */
export async function scanWalking(auto, now) {
  const end = Math.floor(now / MIN) * MIN;
  const from = Math.floor(Math.max(auto?.scannedUntil ?? 0, end - FIRST_SCAN) / MIN) * MIN;
  const cadences = [];
  let drilled = 0;
  let t = from;
  while (t < end) {
    const hEnd = Math.min(t + HOUR, end);
    if ((await stepsBetween(t, hEnd)) >= HOUR_MIN_STEPS) {
      if (drilled >= MAX_DRILL) break; // 이 시간대부터는 다음에 이어서
      drilled += 1;
      const mins = Math.round((hEnd - t) / MIN);
      const counts = await Promise.all(
        Array.from({ length: mins }, (_, i) => stepsBetween(t + i * MIN, t + (i + 1) * MIN))
      );
      // 앞뒤 1분 중 하나도 걷고 있었을 때만: 잠깐 몇 걸음 뛴 건 빼고 꾸준히 걸은 구간만 써요
      counts.forEach((n, i) => {
        if (walking(n) && (walking(counts[i - 1]) || walking(counts[i + 1]))) {
          cadences.push({ t: t + i * MIN, spm: n });
        }
      });
    }
    t = hEnd;
  }
  return { cadences, scannedUntil: t };
}

const median = (arr) => {
  const s = [...arr].sort((a, b) => a - b);
  return s.length ? s[Math.floor(s.length / 2)] : null;
};

/** 모은 분당 걸음 수 × 보폭 → km/h. 걷는 1분이 모자라면 null */
export function estimateKmh(cadences, strideM) {
  if (!strideM || !cadences || cadences.length < MIN_SAMPLES) return null;
  const kmh = (median(cadences.map((c) => c.spm)) * strideM * 60) / 1000;
  return Math.min(8, Math.max(2, Math.round(kmh * 10) / 10));
}

/** 검색 결과를 상태에 합치고, 보폭이 있으면 걸음 속도를 맞춰요. setState(prev => ...)에 그대로 써요. */
export function applyScan(prev, { cadences, scannedUntil }) {
  const auto = prev.walkAuto ?? {};
  if (auto.on === false) return prev; // 검색하는 사이에 스위치를 끈 경우
  const merged = [...(auto.cadences ?? []), ...cadences].filter((c) => c.t >= scannedUntil - KEEP).slice(-MAX_KEEP);
  const next = { ...prev, walkAuto: { ...auto, cadences: merged, scannedUntil } };
  const kmh = estimateKmh(merged, getStrideM(prev));
  if (kmh != null) next.walkSpeedKmh = kmh;
  return next;
}
