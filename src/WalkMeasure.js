import { useEffect, useRef, useState } from 'react';
import { View, Pressable, StyleSheet, Platform } from 'react-native';
import { notice, permHelp } from './notice';
import { Text } from './AppText';
import * as Location from 'expo-location';
import { Pedometer } from 'expo-sensors';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import { distanceM, walkLabel } from './walk';
import { mmss } from './time';
import { DEFAULT_STRIDE_M, STRIDE_RANGE } from './walkSpeed';
import { C } from './theme';

const KEEP_AWAKE_TAG = 'walk-measure';
const MIN_SECS = 60;
const MIN_DIST = 80;
const MIN_STEPS = 80; // 1분에 보통 100걸음 넘게 걸어요

const METHOD_LABEL = {
  'gps-speed': 'GPS 순간 속도 중앙값',
  distance: '거리÷시간',
  steps: '걸음 수 × 내 보폭',
  'steps-default': '걸음 수 × 평균 보폭(추정)',
};

// 만보계를 쓸 수 있으면 권한까지 받아요. (Android Expo Go에서는 쓸 수 없어요)
async function enablePedometer() {
  try {
    if (!(await Pedometer.isAvailableAsync())) return false;
    const { granted } = await Pedometer.requestPermissionsAsync();
    return granted;
  } catch {
    return false;
  }
}

const median = (arr) => {
  const s = [...arr].sort((a, b) => a - b);
  return s.length ? s[Math.floor(s.length / 2)] : null;
};
const roundHalf = (v) => Math.round(v * 2) / 2;

/**
 * mode 'speed': 평소처럼 1분 이상 걸으면 내 평지 걸음 속도를 재요.
 *               GPS와 만보계를 함께 써요. GPS가 좋으면 GPS 속도를 쓰고 'GPS 거리 ÷ 걸음 수'로
 *               내 보폭을 저장해요. GPS가 약하거나 없으면 '걸음 수 × 보폭 ÷ 시간'으로 재요.
 * mode 'route': 건물 출구 → 정류장을 실제로 걸어서 그 건물의 도보 시간을 맞춰요.
 *               정류장 20m 안에 들어오면 자동으로 끝나요.
 */
export default function WalkMeasure({ mode, building, stop, baseSecs, savedStride, onSaveSpeed, onSaveRoute, onResult, onCancel }) {
  const [status, setStatus] = useState('idle'); // idle | running | done
  const [now, setNow] = useState(() => Date.now());
  const [dist, setDist] = useState(0);
  const [steps, setSteps] = useState(0);
  const [result, setResult] = useState(null);
  const [gpsNote, setGpsNote] = useState('');
  const [stepsOn, setStepsOn] = useState(false);
  const [gpsTrusted, setGpsTrusted] = useState(false);
  const startAt = useRef(0); // 콜백에서 쓰는 시작 시각
  const [startedAt, setStartedAt] = useState(0); // 화면에 보이는 경과 시간용 (렌더 중엔 ref를 안 읽어요)
  const last = useRef(null);
  const speeds = useRef([]);
  const sub = useRef(null);
  const stepSub = useRef(null);
  const distRef = useRef(0);
  const stepsRef = useRef(0);
  const gpsFix = useRef({ good: 0, weak: 0, granted: false });
  const running = useRef(false);
  const stepsOnRef = useRef(false);

  const stride =savedStride ?? DEFAULT_STRIDE_M;

  const stopWatching = () => {
    running.current = false;
    sub.current?.remove();
    sub.current = null;
    stepSub.current?.remove();
    stepSub.current = null;
    // 웹에선 켜지기 전에 끄면 오류가 나요 (12/1 테스트에서 확인) → 무시
    Promise.resolve().then(() => deactivateKeepAwake(KEEP_AWAKE_TAG)).catch(() => {});
  };
  useEffect(() => stopWatching, []);

  useEffect(() => {
    if (status !== 'running') return;
    const id = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(id);
  }, [status]);

  const hasStop = stop && Number.isFinite(stop.lat);

  // iOS는 실시간 갱신이 조금 늦게 와서, 끝날 때 구간 걸음 수를 한 번 더 물어봐요
  const finalSteps = async (from, to) => {
    let n = stepsRef.current;
    if (Platform.OS === 'ios' && stepsOnRef.current) {
      try {
        const r = await Pedometer.getStepCountAsync(new Date(from), new Date(to));
        n = Math.max(n, r.steps);
      } catch {}
    }
    return n;
  };

  const finish = async (how) => {
    if (!running.current) return; // 자동 도착 감지와 버튼이 겹쳐도 한 번만
    const endAt = Date.now();
    const secs = (endAt - startAt.current) / 1000;
    stopWatching();
    if (mode !== 'speed') {
      setResult({ secs });
      // 12/1: 걷는 시간 검증 기록 — 저장 여부와 상관없이 잰 결과는 남겨요 (정류장 20m 안 자동 종료인지 버튼으로 끝냈는지도)
      onResult?.(secs, how === 'auto');
      setStatus('done');
      return;
    }

    const n = await finalSteps(startAt.current, endAt);
    const d = distRef.current;
    const { good, weak, granted } = gpsFix.current;
    // 약한 신호로 버린 위치가 받은 위치보다 많으면 GPS 거리를 믿지 않아요
    const gpsOk = granted && d >= MIN_DIST && good > weak;
    const stepsOk = n >= MIN_STEPS;

    if (secs < MIN_SECS || (!gpsOk && !stepsOk)) {
      notice(
        '조금 더 걸어 주세요',
        stepsOn
          ? `정확하게 재려면 ${MIN_SECS}초 이상, ${MIN_STEPS}걸음 이상 걸어야 해요.`
          : `정확하게 재려면 ${MIN_SECS}초, ${MIN_DIST}m 이상 걸어야 해요.`
      );
      setStatus('idle');
      return;
    }

    let kmh;
    let method;
    let newStride = null;
    if (gpsOk) {
      // iPhone이 주는 순간 속도(도플러 기반)가 있으면 그 중앙값, 없으면 거리÷시간
      const med = speeds.current.length >= 15 ? median(speeds.current) : null;
      kmh = (med ?? d / secs) * 3.6;
      method = med ? 'gps-speed' : 'distance';
      if (stepsOk) {
        const s = d / n;
        if (s >= STRIDE_RANGE[0] && s <= STRIDE_RANGE[1]) newStride = Math.round(s * 100) / 100;
      }
    } else {
      kmh = ((n * stride) / secs) * 3.6;
      method = savedStride ? 'steps' : 'steps-default';
    }
    setResult({
      kmh: Math.min(8, Math.max(2, Math.round(kmh * 10) / 10)),
      secs,
      dist: gpsOk ? d : n * stride,
      steps: n,
      stride: newStride,
      method,
    });
    setStatus('done');
  };

  const start = async () => {
    const { status: perm } = await Location.requestForegroundPermissionsAsync();
    const pedo = mode === 'speed' ? await enablePedometer() : false;
    stepsOnRef.current = pedo;
    setStepsOn(pedo);
    if (perm !== 'granted') {
      if (mode === 'speed') {
        if (!pedo) return notice('위치 권한이 필요해요', permHelp('위치'));
        setGpsNote('위치 권한이 없어서 걸음 수로만 재요.');
      } else {
        setGpsNote('위치 권한이 없어서 자동 도착 감지 없이 시간만 재요.');
      }
    } else {
      setGpsNote('');
    }
    distRef.current = 0;
    setDist(0);
    stepsRef.current = 0;
    setSteps(0);
    gpsFix.current = { good: 0, weak: 0, granted: perm === 'granted' };
    setGpsTrusted(false);
    speeds.current = [];
    last.current = null;
    startAt.current = Date.now();
    setStartedAt(startAt.current);
    setNow(Date.now());
    setResult(null);
    running.current = true;
    setStatus('running');
    activateKeepAwakeAsync(KEEP_AWAKE_TAG).catch(() => {});
    if (pedo) {
      // 콜백은 구독을 시작한 뒤부터 센 누적 걸음 수를 줘요
      stepSub.current = Pedometer.watchStepCount(({ steps: s }) => {
        stepsRef.current = s;
        setSteps(s);
      });
    }
    if (perm !== 'granted') return;

    const subscription = await Location.watchPositionAsync(
      { accuracy: Location.Accuracy.BestForNavigation, timeInterval: 1000, distanceInterval: 2 },
      (pos) => {
        const { latitude, longitude, accuracy, speed } = pos.coords;
        if (accuracy != null && accuracy > 25) {
          gpsFix.current.weak += 1;
          setGpsTrusted(gpsFix.current.good > gpsFix.current.weak);
          setGpsNote(
            pedo && mode === 'speed'
              ? 'GPS 신호가 약해요. 걸음 수로도 재고 있어요.'
              : 'GPS 신호가 약해요. 하늘이 보이는 곳에서 걸어 주세요.'
          );
          return;
        }
        gpsFix.current.good += 1;
        setGpsTrusted(gpsFix.current.good > gpsFix.current.weak);
        setGpsNote('');
        const p = { lat: latitude, lng: longitude, t: pos.timestamp };
        if (last.current) {
          const d = distanceM(last.current, p);
          const dt = (p.t - last.current.t) / 1000;
          if (dt > 0 && d / dt < 3) {
            distRef.current += d; // 초속 3m 넘는 튐은 GPS 오차로 보고 버림
            setDist(distRef.current);
          }
        }
        last.current = p;
        if (speed != null && speed >= 0.3) speeds.current.push(speed);
        if (mode === 'route' && hasStop && distanceM(p, stop) <= 20) finish('auto');
      }
    );
    if (running.current) sub.current = subscription;
    else subscription.remove(); // 구독이 시작되기 전에 이미 끝난 경우
  };

  // 걷는 중 보여주는 속도: GPS가 괜찮으면 GPS 거리, 아니면 걸음 수 × 보폭
  const liveKmh = (d, n, secs) => {
    const m = d > 0 && gpsTrusted ? d : stepsOn ? n * stride : d;
    return ((m / secs) * 3.6).toFixed(1);
  };

  const elapsed = status === 'running' ? (now - startedAt) / 1000 : result?.secs ?? 0;

  // ── 결과 ──
  let summary = null;
  if (status === 'done' && mode === 'route') {
    const hasLoc = Number.isFinite(building.lat);
    if (hasLoc && Number.isFinite(baseSecs)) {
      const adjustMin = roundHalf((result.secs - baseSecs) / 60);
      summary = {
        text: `실제 ${walkLabel(result.secs)} · 계산 ${walkLabel(baseSecs)}\n→ 보정 ${adjustMin > 0 ? '+' : ''}${adjustMin}분으로 저장해요`,
        save: () => onSaveRoute({ adjustMin }),
      };
    } else {
      const walkMin = Math.max(0.5, roundHalf(result.secs / 60));
      summary = {
        text: `실제 ${walkLabel(result.secs)}\n→ 도보 ${walkMin}분으로 저장해요`,
        save: () => onSaveRoute({ walkMin }),
      };
    }
  }

  return (
    <View style={styles.wrap}>
      <View style={styles.head}>
        <Text style={styles.title}>{mode === 'speed' ? '걸음 속도 재기' : `${building.name} → ${stop?.name ?? '정류장'}`}</Text>
        <Pressable
          onPress={() => {
            stopWatching();
            onCancel();
          }}
          hitSlop={10}
        >
          <Text style={styles.cancel}>닫기</Text>
        </Pressable>
      </View>

      <Text style={styles.guide}>
        {mode === 'speed'
          ? `평평한 길에서 평소 속도로 1분 이상 걸어 주세요. 걷는 동안 화면은 켜 둘게요.\n${
              savedStride
                ? 'GPS가 약한 실내에서도 저장된 내 보폭으로 걸음 수를 세서 잴 수 있어요.'
                : '처음엔 하늘이 보이는 밖에서 재 주세요. GPS 거리와 걸음 수로 내 보폭을 기억해 둘게요.'
            }`
          : `${building.name} 출구에서 '시작'을 누르고 평소처럼 ${stop?.name ?? '정류장'}까지 걸어가세요.${
              hasStop ? ' 정류장 근처에 오면 자동으로 끝나요.' : ''
            }`}
      </Text>

      <View style={styles.meter}>
        <Text style={styles.big}>{mmss(elapsed)}</Text>
        {mode === 'speed' && (
          <Text style={styles.sub}>
            {Math.round(dist)}m{stepsOn ? ` · ${steps}걸음` : ''}
            {status === 'running' && elapsed > 5 ? ` · 지금 ${liveKmh(dist, steps, elapsed)}km/h` : ''}
          </Text>
        )}
        {gpsNote ? <Text style={styles.note}>{gpsNote}</Text> : null}
      </View>

      {status === 'idle' && (
        <Pressable style={styles.primary} onPress={start}>
          <Text style={styles.primaryText}>시작</Text>
        </Pressable>
      )}
      {status === 'running' && (
        <Pressable style={[styles.primary, { backgroundColor: C.orange }]} onPress={finish}>
          <Text style={[styles.primaryText, { color: C.onAccent }]}>{mode === 'speed' ? '그만 걷기' : '정류장 도착'}</Text>
        </Pressable>
      )}
      {status === 'done' && mode === 'speed' && (
        <View>
          <Text style={styles.result}>{result.kmh.toFixed(1)} km/h</Text>
          <Text style={styles.resultSub}>
            {Math.round(result.dist)}m{result.steps ? ` · ${result.steps}걸음` : ''} · {walkLabel(result.secs)} ·{' '}
            {METHOD_LABEL[result.method]}
            {result.stride ? `\n내 보폭 ${result.stride.toFixed(2)}m도 함께 저장해요` : ''}
          </Text>
          <Pressable style={styles.primary} onPress={() => onSaveSpeed(result.kmh, result.stride)}>
            <Text style={styles.primaryText}>이 속도로 저장</Text>
          </Pressable>
          <Pressable style={styles.secondary} onPress={() => setStatus('idle')}>
            <Text style={styles.secondaryText}>다시 재기</Text>
          </Pressable>
        </View>
      )}
      {summary && (
        <View>
          <Text style={styles.resultSub}>{summary.text}</Text>
          <Pressable style={styles.primary} onPress={summary.save}>
            <Text style={styles.primaryText}>저장</Text>
          </Pressable>
          <Pressable style={styles.secondary} onPress={() => setStatus('idle')}>
            <Text style={styles.secondaryText}>다시 재기</Text>
          </Pressable>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { flex: 1, padding: 16 },
  head: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 },
  title: { fontSize: 20, fontWeight: '700', color: C.text, flex: 1 },
  cancel: { fontSize: 16, color: C.blue },
  guide: { fontSize: 15, color: C.sub, lineHeight: 22 },
  meter: { alignItems: 'center', marginVertical: 40 },
  big: { fontSize: 64, fontWeight: '800', color: C.blue, fontVariant: ['tabular-nums'] },
  sub: { fontSize: 16, color: C.sub, marginTop: 4 },
  note: { fontSize: 13, color: C.orange, marginTop: 10, textAlign: 'center' },
  primary: { backgroundColor: C.blue, borderRadius: 14, paddingVertical: 15, alignItems: 'center', marginTop: 12 },
  primaryText: { color: '#fff', fontWeight: '700', fontSize: 17 },
  secondary: { paddingVertical: 12, alignItems: 'center' },
  secondaryText: { color: C.blue, fontSize: 15 },
  result: { fontSize: 40, fontWeight: '800', color: C.blue, textAlign: 'center' },
  resultSub: { fontSize: 15, color: C.sub, textAlign: 'center', marginTop: 6, lineHeight: 22 },
});
