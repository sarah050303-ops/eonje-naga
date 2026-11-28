import { useEffect, useState } from 'react';
import { Animated, Pressable, StyleSheet } from 'react-native';
import { C } from './theme';

const SIZES = {
  sm: { w: 34, h: 20, knob: 16 }, // 홈 위 '시간표 켬' 같은 작은 곳
  md: { w: 46, h: 28, knob: 24 }, // 설정 화면 행
};

/**
 * 앱 공통 스위치: 흰 원이 트랙 안에서 좌우로 움직여요. 켜면 파랑, 끄면 회색.
 * onValueChange를 주면 직접 눌러져요. 안 주면 모양만 (바깥 Pressable이 눌림을 처리할 때).
 */
export default function MiniSwitch({ on, onValueChange, size = 'sm', disabled }) {
  const s = SIZES[size] ?? SIZES.sm;
  const pad = (s.h - s.knob) / 2;
  const [x] = useState(() => new Animated.Value(on ? 1 : 0));
  useEffect(() => {
    Animated.timing(x, { toValue: on ? 1 : 0, duration: 180, useNativeDriver: false }).start();
  }, [on, x]);
  const bg = x.interpolate({ inputRange: [0, 1], outputRange: ['#3A3A3A', C.blue] });
  const tx = x.interpolate({ inputRange: [0, 1], outputRange: [0, s.w - s.knob - pad * 2] });

  const track = (
    <Animated.View
      style={[
        styles.track,
        { width: s.w, height: s.h, borderRadius: s.h / 2, padding: pad, backgroundColor: bg },
        disabled && { opacity: 0.4 },
      ]}
    >
      <Animated.View
        style={[styles.knob, { width: s.knob, height: s.knob, borderRadius: s.knob / 2, transform: [{ translateX: tx }] }]}
      />
    </Animated.View>
  );
  if (!onValueChange) return track;
  return (
    <Pressable
      onPress={() => onValueChange(!on)}
      disabled={disabled}
      hitSlop={8}
      accessibilityRole="switch"
      accessibilityState={{ checked: on, disabled }}
    >
      {track}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  track: { justifyContent: 'center' },
  knob: { backgroundColor: '#fff' }, // 그림자 없이 (다크 테마)
});
