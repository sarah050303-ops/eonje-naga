// 막대 인간 자세 계산 (WalkerFigure가 UI 스레드에서 매 프레임 써요 → 함수마다 'worklet').
// 화면과 분리해 두어서 node로 프레임을 그려 확인할 수도 있어요.
//
// 사실적인 걸음: 사인파 대신 실제 보행 측정 그래프의 모양을 본뜬 관절 각도 곡선(한 걸음 주기 0~1)을 써요.
//  - 걷기 무릎: 발 디딘 직후 살짝 굽혔다(충격 흡수) → 거의 폄 → 발 떼기 직전 가장 많이 굽힘(약 60°)
//  - 뛰기 무릎: 디딜 때 40° 굽힘 → 차고 나갈 때 폄 → 공중에서 발뒤꿈치가 엉덩이 쪽으로 (약 115°)
//  - 몸 높이: 디딘 발이 늘 땅(FEET_VB)에 닿게 계산 → 자연스러운 오르내림. 뛰기는 두 발이 뜬 순간 살짝 떠올라요
//  - 팔: 같은 쪽 다리와 반대로 흔들고, 앞으로 갈 때 팔꿈치를 조금 더 굽혀요
// 각도: '똑바로 아래'에서 진행 방향(오른쪽)으로 + (도). 무릎·팔꿈치는 굽힌 정도(+)

export const VB_W = 40;
export const VB_H = 56;
export const FEET_VB = 49; // 땅 높이
export const SHOULDER = { x: 20, y: 17.5 };
export const HIP = { x: 20, y: 31 };
export const THIGH = 9;
export const SHIN = 9;
export const UPPER_ARM = 8;
export const FOREARM = 7.5;
export const HEAD = { x: 20.5, y: 8, r: 5.6 };
// 몸통: 둥근 어깨(위 모서리 곡선) → 엉덩이로 갈수록 좁아지는 쐐기
export const TORSO = 'M15.2 19.2C15.2 16.2 16.6 14.8 19.2 14.8L21.8 14.8C24.4 14.8 25.8 16.2 25.6 19.4L23 31.2L17 31.2Z';

// ── 관절 각도 곡선 [주기 위치, 각도] (0 = 이 다리 발이 땅에 닿는 순간) ──
const WALK_HIP = [[0, 26], [0.12, 22], [0.3, 6], [0.5, -11], [0.6, -7], [0.73, 12], [0.87, 27], [1, 26]];
const WALK_KNEE = [[0, 4], [0.12, 17], [0.27, 7], [0.42, 5], [0.52, 14], [0.62, 40], [0.72, 60], [0.82, 38], [0.93, 6], [1, 4]];
const RUN_HIP = [[0, 28], [0.15, 10], [0.33, -25], [0.45, -14], [0.6, 14], [0.8, 48], [0.92, 38], [1, 28]];
const RUN_KNEE = [[0, 22], [0.12, 42], [0.33, 20], [0.48, 78], [0.63, 116], [0.8, 68], [0.93, 22], [1, 22]];
const RUN_STANCE = 0.33; // 뛰기에서 한 발이 땅을 딛는 구간 비율 — 나머지는 공중 (걷기는 늘 한 발 이상 디딤)

/** 주기 곡선에서 x(0~1)의 값 — 부드럽게 잇는 Catmull-Rom 보간 (끝과 처음이 이어져요) */
export function sampleCurve(tbl, x) {
  'worklet';
  const n = tbl.length;
  x = x - Math.floor(x);
  let i = 0;
  while (i < n - 2 && x > tbl[i + 1][0]) i++;
  const x1 = tbl[i][0];
  const x2 = tbl[i + 1][0];
  const y1 = tbl[i][1];
  const y2 = tbl[i + 1][1];
  const y0 = i > 0 ? tbl[i - 1][1] : tbl[n - 2][1];
  const y3 = i + 2 < n ? tbl[i + 2][1] : tbl[1][1];
  const u = x2 > x1 ? (x - x1) / (x2 - x1) : 0;
  return 0.5 * (2 * y1 + (-y0 + y2) * u + (2 * y0 - 5 * y1 + 4 * y2 - y3) * u * u + (-y0 + 3 * y1 - 3 * y2 + y3) * u * u * u);
}

/** 관절 j에서 a1(도)로 len1, 이어서 a2(도)로 len2 — 두 마디 경로와 끝점 */
export function limb(j, len1, a1, len2, a2) {
  'worklet';
  const r1 = (a1 * Math.PI) / 180;
  const r2 = (a2 * Math.PI) / 180;
  const kx = j.x + len1 * Math.sin(r1);
  const ky = j.y + len1 * Math.cos(r1);
  const ex = kx + len2 * Math.sin(r2);
  const ey = ky + len2 * Math.cos(r2);
  return { d: `M${j.x} ${j.y}L${kx.toFixed(2)} ${ky.toFixed(2)}L${ex.toFixed(2)} ${ey.toFixed(2)}`, ex, ey };
}

/** 한쪽 다리 각도: 걷기·뛰기 곡선을 무게(w)로 섞고, 서 있는 자세(spread)를 더해요 */
function legAngles(ph, w, side) {
  'worklet';
  const hip = w.walk * sampleCurve(WALK_HIP, ph) + w.run * sampleCurve(RUN_HIP, ph) + w.spread * (side ? -1 : 1);
  const knee = w.walk * sampleCurve(WALK_KNEE, ph) + w.run * sampleCurve(RUN_KNEE, ph) + w.still * 2;
  return { hip, knee };
}

/** 팔: 같은 쪽 다리 엉덩이 각도의 반대로. 앞으로 갈수록 팔꿈치를 더 굽혀요 */
function armAngles(ph, w, side) {
  'worklet';
  const wh = sampleCurve(WALK_HIP, ph) - 8; // 가운데를 0으로
  const rh = sampleCurve(RUN_HIP, ph) - 12;
  // 몸통이 넓어서 걸을 때 팔이 몸 뒤에 숨지 않게 실제보다 조금 크게 흔들어요
  const upper = (-1.4 * wh * w.walk - 1.0 * rh * w.run + w.spread * 1.2 * (side ? 1 : -1)) * (1 - w.droop);
  const fwd = Math.max(0, upper) / 30; // 앞으로 간 정도 0~1
  const elbow = (w.walk * (18 + 16 * fwd) + w.run * (80 + 22 * fwd) + w.still * 8) * (1 - w.droop);
  return { upper, elbow };
}

// 뛰기 몸 높이: '낮은 발을 땅에' 규칙을 쓰면 발이 바뀌는 순간 몸이 툭 튀어서(한 주기의 7% 동안 4칸) 어색했어요.
// 실제 달리기처럼 한 걸음마다 한 번씩 매끄럽게 오르내리게: 디딘 발이 몸 아래 올 때(디딤 중간) 가장 낮고, 공중 중간에 가장 높아요
const RUN_MID_STANCE = RUN_STANCE / 2; // 디딤 중간 (주기 위치)
// 가장 낮을 때(= RUN_BASE_DY + RUN_BOB)가 디딤 중간에 발이 딱 땅에 닿는 높이(약 1.37)가 되게
const RUN_BASE_DY = 0.27;
const RUN_BOB = 1.1; // 오르내림 폭 (40 기준 좌표, 화면에선 약 0.8px)
function runBob(ph) {
  'worklet';
  return RUN_BASE_DY + RUN_BOB * Math.cos(4 * Math.PI * (ph - RUN_MID_STANCE));
}

/**
 * t: 걸음 주기(0~1 반복), w: 상태 무게 { walk, run, still, spread, droop } (0~1)
 * 반환: 네 팔다리 경로(d), 몸을 위아래로 옮길 양(dy, 40 기준 좌표), 앞으로 기울기(lean, 도)
 * 앞(front)=오른쪽 다리/왼쪽 팔(화면 앞쪽), 뒤(back)=반대쪽. 두 다리는 반 주기 차이
 */
export function poseAt(t, w) {
  'worklet';
  const legF = legAngles(t, w, 0);
  const legB = legAngles(t + 0.5, w, 1);
  const armF = armAngles(t + 0.5, w, 1); // 앞쪽 팔은 뒤쪽 다리와 같은 박자 (= 앞 다리와 반대)
  const armB = armAngles(t, w, 0);
  const lf = limb(HIP, THIGH, legF.hip, SHIN, legF.hip - legF.knee);
  const lb = limb(HIP, THIGH, legB.hip, SHIN, legB.hip - legB.knee);
  const af = limb(SHOULDER, UPPER_ARM, armF.upper, FOREARM, armF.upper + armF.elbow);
  const ab = limb(SHOULDER, UPPER_ARM, armB.upper, FOREARM, armB.upper + armB.elbow);
  // 걷기: 더 낮은 발이 땅에 닿게 (걷기는 늘 한 발 이상 디뎌서 매끄러워요). 뛰기: 매끄러운 오르내림 곡선
  const ground = FEET_VB - Math.max(lf.ey, lb.ey);
  const dy = w.walk * ground + w.run * runBob(t);
  return {
    legFront: lf.d,
    legBack: lb.d,
    armFront: af.d,
    armBack: ab.d,
    dy,
    lean: w.walk * 3 + w.run * 11,
  };
}

// 상태별 무게
export const STATE_WEIGHTS = {
  idle: { walk: 0, run: 0, still: 1, spread: 6, droop: 0 },
  walk: { walk: 1, run: 0, still: 0, spread: 0, droop: 0 },
  run: { walk: 0, run: 1, still: 0, spread: 0, droop: 0 },
  missed: { walk: 0, run: 0, still: 1, spread: 3, droop: 1 },
};
export const PERIOD_MS = { walk: 1100, run: 620 };
