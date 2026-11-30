import { useEffect, useMemo, useState } from 'react';
import { Animated, Easing, StyleSheet, View, useWindowDimensions } from 'react-native';

const COLORS = ['#EF4444', '#F59E0B', '#FACC15', '#22C55E', '#3B82F6', '#A855F7', '#EC4899', '#14B8A6'];
const PER_SIDE = 38;

// 렌더 중에 Math.random()을 부르면 다시 그릴 때마다 모양이 바뀔 수 있어요(React 규칙) → 시드가 고정된 난수로
function seeded(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * 빵빠레(파티 폭죽) 효과: 화면 아래 양쪽 모서리에서 색종이가 '팡!' 하고 대각선으로 터져 나와
 * 하늘하늘 뒤집히며 떨어져요. 외부 라이브러리 없이 Animated + 네이티브 드라이버만 사용.
 */
export default function Confetti({ onDone }) {
  const { width, height } = useWindowDimensions();
  const [progress] = useState(() => new Animated.Value(0));

  const pieces = useMemo(() => {
    const list = [];
    const rand = seeded(20261121);
    for (const side of [-1, 1]) {
      // side -1: 왼쪽 아래에서 오른쪽 위로, 1: 오른쪽 아래에서 왼쪽 위로
      for (let i = 0; i < PER_SIDE; i++) {
        const shape = i % 5 === 0 ? 'ribbon' : i % 7 === 0 ? 'dot' : 'paper';
        const w = shape === 'ribbon' ? 4 : shape === 'dot' ? 7 : 7 + rand() * 4;
        const h = shape === 'ribbon' ? 16 + rand() * 10 : shape === 'dot' ? 7 : 11 + rand() * 5;
        const reach = width * (0.25 + rand() * 0.6); // 가로로 날아가는 거리
        const peak = height * (0.45 + rand() * 0.4); // 솟는 높이
        list.push({
          key: `${side}-${i}`,
          shape,
          w,
          h,
          color: COLORS[(i + (side > 0 ? 3 : 0)) % COLORS.length],
          startX: side < 0 ? 10 : width - 10 - w,
          dx: -side * reach,
          peak,
          fall: peak * (0.55 + rand() * 0.45),
          sway: (rand() - 0.5) * 70,
          spin: (rand() > 0.5 ? 1 : -1) * (540 + rand() * 720),
          flips: 3 + Math.floor(rand() * 4), // 종이가 뒤집히는 횟수
          delay: rand() * 0.06,
        });
      }
    }
    return list;
  }, [width, height]);

  useEffect(() => {
    Animated.timing(progress, {
      toValue: 1,
      duration: 3200,
      easing: Easing.linear,
      useNativeDriver: true,
    }).start(() => onDone?.());
  }, []);

  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      {pieces.map((p) => {
        const d = p.delay;
        const t = (v) => d + v * (1 - d);

        // 팡! 터진 직후 빠르게 날아가고(감속), 정점 이후엔 천천히 흔들리며 떨어짐
        const translateX = progress.interpolate({
          inputRange: [0, d, t(0.08), t(0.22), t(0.6), t(1)],
          outputRange: [0, 0, p.dx * 0.7, p.dx, p.dx + p.sway, p.dx - p.sway * 0.5],
          extrapolate: 'clamp',
        });
        const translateY = progress.interpolate({
          inputRange: [0, d, t(0.08), t(0.22), t(1)],
          outputRange: [0, 0, -p.peak * 0.8, -p.peak, -p.peak + p.fall],
          extrapolate: 'clamp',
        });
        const rotate = progress.interpolate({ inputRange: [0, 1], outputRange: ['0deg', `${p.spin}deg`] });

        // 종이가 앞뒤로 뒤집히는 느낌 (세로 크기를 1 ↔ 0.15로 반복)
        const flipIn = [0];
        const flipOut = [1];
        for (let k = 1; k <= p.flips * 2; k++) {
          flipIn.push(k / (p.flips * 2));
          flipOut.push(k % 2 ? 0.15 : 1);
        }
        const scaleY = p.shape === 'dot' ? 1 : progress.interpolate({ inputRange: flipIn, outputRange: flipOut });

        const opacity = progress.interpolate({
          inputRange: [0, d, d + 0.01, 0.8, 1],
          outputRange: [0, 0, 1, 1, 0],
          extrapolate: 'clamp',
        });

        return (
          <Animated.View
            key={p.key}
            style={{
              position: 'absolute',
              left: p.startX,
              bottom: 0,
              width: p.w,
              height: p.h,
              borderRadius: p.shape === 'dot' ? p.w / 2 : 1.5,
              backgroundColor: p.color,
              opacity,
              transform: [{ translateX }, { translateY }, { rotate }, { scaleY }],
            }}
          />
        );
      })}
    </View>
  );
}
