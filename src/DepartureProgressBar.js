// 메인 카운트다운 아래 '걷기/뛰기 진행 바'. 바 + 양끝 라벨 + 바 위 막대 인간 위치 계산을 담당해요.
// 진행도는 버스 도착 시간으로 계산해요 (GPS 없이 어림, departureState.js):
//  나갈 때(여유 1분 남은 순간) 왼쪽 끝 → 버스 도착 순간 오른쪽 끝, 그 사이 일정한 속도로 채워져요.
import { useEffect, useState } from 'react';
import { View, StyleSheet } from 'react-native';
import { Text } from './AppText';
import Animated, { Easing, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import WalkerFigure, { FIGURE_W, FIGURE_H, FEET_Y } from './WalkerFigure';
import { getDepartureState } from './departureState';

const BAR_H = 6;
const BAR_BG = '#3A3A3C';
const BAR_FILL = '#FF9500';
const LABEL = '#8E8E93';
const FEET_GAP = 4; // 발이 바 위 약 4px
// 1초마다 다음 위치로 '일정한 속도'로 이어서 움직여요 (멈췄다 가는 느낌 없이)
const STEP = { duration: 1000, easing: Easing.linear };
const JUMP = { duration: 800, easing: Easing.inOut(Easing.ease) }; // 다음 버스로 바뀌는 등 위치가 크게 바뀔 때
export const RUN_RED = '#FF453A'; // run 상태일 때 카운트다운 숫자 색
// 바가 양옆에서 들어간 만큼 (캐릭터가 끝에서 잘리지 않게). 바 아래 문장도 이만큼 들여서 시작을 맞춰요
export const BAR_INSET = FIGURE_W / 2;

/**
 * etaSec: 버스 도착까지 남은 초, walkSec: 걷는 초, runSec: 뛰는 초(앱 기준)
 * fromName/toName: 바 양끝 라벨 (출발 건물 / 정류장)
 */
export default function DepartureProgressBar({ etaSec, walkSec, runSec, fromName, toName }) {
  const [barW, setBarW] = useState(0);
  const { state, progress, slackSec } = getDepartureState(etaSec, walkSec, runSec);

  const p = useSharedValue(progress);
  useEffect(() => {
    if (state === 'missed') return; // 놓치면 마지막 위치에 멈춰 서요
    const jump = Math.abs(progress - p.get()) > 0.05;
    p.set(withTiming(progress, jump ? JUMP : STEP));
  }, [progress, state]); // eslint-disable-line react-hooks/exhaustive-deps

  const fill = useAnimatedStyle(() => ({ width: barW * p.get() }));
  const walker = useAnimatedStyle(() => ({ transform: [{ translateX: barW * p.get() - FIGURE_W / 2 }] }));

  const leftMin = Math.max(0, Math.ceil(slackSec / 60));
  const a11y = `출발까지 ${leftMin}분, ${fromName ?? '지금 있는 곳'}에서 ${toName ?? '정류장'}까지`;

  return (
    <View style={styles.wrap} accessible accessibilityLabel={a11y}>
      <View style={styles.track} onLayout={(e) => setBarW(e.nativeEvent.layout.width)}>
        <Animated.View style={[styles.walker, walker]} pointerEvents="none">
          <WalkerFigure state={state} />
        </Animated.View>
        <View style={styles.bar}>
          <Animated.View style={[styles.fill, fill]} />
        </View>
      </View>
      <View style={styles.labels}>
        <Text style={styles.label} numberOfLines={1}>
          {fromName ?? ''}
        </Text>
        <Text style={[styles.label, styles.labelRight]} numberOfLines={1}>
          {toName ?? ''}
        </Text>
      </View>
    </View>
  );
}

const TRACK_H = FEET_Y + FEET_GAP + BAR_H; // 캐릭터(발까지) + 간격 + 바

const styles = StyleSheet.create({
  wrap: { marginTop: 6, marginHorizontal: BAR_INSET }, // 큰 숫자 바로 아래. 양끝에서 캐릭터가 잘리지 않게
  track: { height: TRACK_H, justifyContent: 'flex-end' },
  walker: { position: 'absolute', left: 0, top: 0, width: FIGURE_W, height: FIGURE_H },
  bar: { height: BAR_H, borderRadius: 3, backgroundColor: BAR_BG, overflow: 'hidden' },
  fill: { height: BAR_H, borderRadius: 3, backgroundColor: BAR_FILL },
  labels: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 6, gap: 12 },
  label: { flexShrink: 1, fontSize: 12, color: LABEL },
  labelRight: { textAlign: 'right' },
});
