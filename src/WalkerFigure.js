// 출발 진행 바 위의 막대 인간. 상태별 자세·움직임만 담당해요 (나중에 Lottie로 바꾸기 쉽게 독립 컴포넌트)
//   <WalkerFigure state="idle|walk|run|missed" />
// 자세 계산(실제 보행 곡선, 발이 땅에 닿는 몸 높이 등)은 walkerPose.js — 여기는 그리기와 애니메이션 시간만.
// 움직임은 reanimated로 UI 스레드에서 돌아서, 홈 화면이 1초마다 다시 그려져도 끊기거나 처음부터 다시 시작하지 않아요.
// iOS '동작 줄이기'가 켜져 있으면 움직이지 않고 상태별 정지 자세만 보여줘요.
// 픽토그램 느낌: 굵고 끝이 둥근 팔다리, 둥근 어깨의 쐐기 몸통, 목 없이 떨어진 꽉 찬 머리, 뛸 때 속도선.
import { useEffect } from 'react';
import Animated, {
  Easing,
  cancelAnimation,
  useAnimatedProps,
  useAnimatedStyle,
  useDerivedValue,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';
import Svg, { Circle, G, Line, Path } from 'react-native-svg';
import { VB_W, VB_H, FEET_VB, HIP, HEAD, TORSO, STATE_WEIGHTS, PERIOD_MS, poseAt } from './walkerPose';

// 그림은 40×56 좌표로 그리고 화면엔 SCALE배로 작게 보여줘요
const SCALE = 0.58;
export const FIGURE_W = VB_W * SCALE; // 23.2
export const FIGURE_H = VB_H * SCALE; // 32.5
export const FEET_Y = FEET_VB * SCALE; // 발 위치(화면 px) — 바 위에 올릴 때 기준

const COLOR = '#3A3A3C'; // 바 바탕 회색과 같게
const BACK_COLOR = '#2C2C2E'; // 뒤쪽 팔다리는 한 톤 어둡게 (굵은 팔다리가 겹쳐도 앞뒤 구분)
const SWEAT = '#64D2FF';
const LIMB = 5.6; // 팔다리 굵기 (40 기준 좌표)
// 뛸 때 몸 뒤에 붙는 속도선 (짧은 둥근 막대 세 개, 위아래 길이가 달라요)
const SPEED_LINES = [
  { y: 19, x1: 3, x2: 10 },
  { y: 27, x1: 1, x2: 9.5 },
  { y: 35, x1: 4.5, x2: 10 },
];
const STILL_PHASE = 0.15; // '동작 줄이기'일 때 걷기/뛰기 정지 장면
const SWEAT_PERIOD = 600;
const BLEND_MS = 250; // 상태가 바뀔 때 자세가 넘어가는 시간

const AnimatedPath = Animated.createAnimatedComponent(Path);
const AnimatedCircle = Animated.createAnimatedComponent(Circle);
const AnimatedG = Animated.createAnimatedComponent(G);

export default function WalkerFigure({ state = 'idle' }) {
  const reduced = useReducedMotion();
  const t = useSharedValue(0); // 걸음 주기 0→1 반복
  const sweat = useSharedValue(0);
  const sweatOn = useSharedValue(0);
  // 상태 무게 (걷기·뛰기·서 있기 자세를 섞는 비율) — 바뀔 때 부드럽게 넘어가요
  const wWalk = useSharedValue(0);
  const wRun = useSharedValue(0);
  const wStill = useSharedValue(1);
  const wSpread = useSharedValue(STATE_WEIGHTS.idle.spread);
  const wDroop = useSharedValue(0);

  useEffect(() => {
    const w = STATE_WEIGHTS[state] ?? STATE_WEIGHTS.idle;
    const set = (sv, v) => sv.set(reduced ? v : withTiming(v, { duration: BLEND_MS }));
    set(wWalk, w.walk);
    set(wRun, w.run);
    set(wStill, w.still);
    set(wSpread, w.spread);
    set(wDroop, w.droop);
    cancelAnimation(t);
    cancelAnimation(sweat);
    const period = PERIOD_MS[state];
    if (reduced || !period) {
      t.set(period ? STILL_PHASE : t.get() % 1);
    } else {
      // 지금 위치에서 이어서 돌아요 (상태가 바뀌어도 발이 튀지 않게)
      const from = t.get() % 1;
      t.set(from);
      t.set(withRepeat(withTiming(from + 1, { duration: period, easing: Easing.linear }), -1, false));
    }
    const running = state === 'run' && !reduced;
    sweatOn.set(running ? 1 : 0);
    if (running) {
      sweat.set(0);
      sweat.set(withRepeat(withTiming(1, { duration: SWEAT_PERIOD, easing: Easing.linear }), -1, false));
    }
  }, [state, reduced]); // eslint-disable-line react-hooks/exhaustive-deps

  // 매 프레임 자세 한 번 계산 → 팔다리·몸 위치가 같이 써요
  const pose = useDerivedValue(() =>
    poseAt(t.get(), { walk: wWalk.get(), run: wRun.get(), still: wStill.get(), spread: wSpread.get(), droop: wDroop.get() })
  );
  const legFront = useAnimatedProps(() => ({ d: pose.get().legFront }));
  const legBack = useAnimatedProps(() => ({ d: pose.get().legBack }));
  const armFront = useAnimatedProps(() => ({ d: pose.get().armFront }));
  const armBack = useAnimatedProps(() => ({ d: pose.get().armBack }));
  const head = useAnimatedProps(() => ({ cy: HEAD.y + 3 * wDroop.get(), cx: HEAD.x + 1.5 * wDroop.get() }));
  // 속도선: 뛸 때만, 땀 주기에 맞춰 살짝 흐려졌다 진해져요
  const speed = useAnimatedProps(() => ({ opacity: sweatOn.get() * (0.35 + 0.25 * Math.sin(sweat.get() * 2 * Math.PI)) }));

  // 땀 두 방울: 머리 뒤에서 뒤쪽 아래(-7, +10)로, 반 주기 차이
  const drop = (offset) => {
    'worklet';
    const p = (sweat.get() + offset) % 1;
    return { cx: 13 - 7 * p, cy: 6 + 10 * p, opacity: sweatOn.get() * Math.sin(Math.PI * p) };
  };
  const drop1 = useAnimatedProps(() => drop(0));
  const drop2 = useAnimatedProps(() => drop(0.5));

  // 몸 전체: 디딘 발이 땅에 닿게 위아래로(+ 뛸 때 공중), 발 기준으로 앞으로 기울기
  const body = useAnimatedStyle(() => {
    const p = pose.get();
    return { transform: [{ translateY: p.dy * SCALE }, { rotate: `${p.lean}deg` }] };
  });

  const line = { stroke: COLOR, strokeWidth: LIMB, strokeLinecap: 'round', strokeLinejoin: 'round', fill: 'none' };
  return (
    <Animated.View style={[{ width: FIGURE_W, height: FIGURE_H, transformOrigin: `${HIP.x * SCALE}px ${FEET_Y}px` }, body]}>
      <Svg width={FIGURE_W} height={FIGURE_H} viewBox={`0 0 ${VB_W} ${VB_H}`}>
        <AnimatedG animatedProps={speed} opacity={0}>
          {SPEED_LINES.map((s) => (
            <Line key={s.y} x1={s.x1} y1={s.y} x2={s.x2} y2={s.y} stroke={COLOR} strokeWidth={2.4} strokeLinecap="round" />
          ))}
        </AnimatedG>
        <AnimatedCircle animatedProps={drop1} r={2} fill={SWEAT} opacity={0} />
        <AnimatedCircle animatedProps={drop2} r={1.6} fill={SWEAT} opacity={0} />
        {/* 뒤쪽 팔다리를 먼저 그려서 몸통 뒤로 */}
        <AnimatedPath animatedProps={armBack} {...line} stroke={BACK_COLOR} />
        <AnimatedPath animatedProps={legBack} {...line} stroke={BACK_COLOR} />
        <Path d={TORSO} fill={COLOR} stroke={COLOR} strokeWidth={2.4} strokeLinejoin="round" />
        <AnimatedPath animatedProps={legFront} {...line} />
        <AnimatedPath animatedProps={armFront} {...line} />
        <AnimatedCircle animatedProps={head} cx={HEAD.x} r={HEAD.r} fill={COLOR} />
      </Svg>
    </Animated.View>
  );
}
