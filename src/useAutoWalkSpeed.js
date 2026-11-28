import { useEffect, useRef } from 'react';
import { AppState } from 'react-native';
import { applyScan, hasStepPermission, isAutoOn, scanWalking } from './autoWalkSpeed';

const THROTTLE = 10 * 60 * 1000; // 앱을 자주 열었다 닫아도 10분에 한 번만 살펴봐요

/**
 * 앱이 켜지거나 다시 화면에 올 때 평소 걸음 기록을 읽어서 걸음 속도를 맞춰요.
 * commit(fn): fn(prev) → next 로 상태를 바꾸고 저장하는 함수
 */
export function useAutoWalkSpeed(state, commit) {
  const busy = useRef(false);
  const last = useRef(0);
  const autoRef = useRef(state?.walkAuto);
  useEffect(() => {
    autoRef.current = state?.walkAuto;
  }, [state?.walkAuto]);

  const enabled = !!state && isAutoOn(state);
  const permSeq = state?.walkAuto?.permSeq; // 설정에서 권한을 허용하면 바로 한 번 살펴봐요

  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    const run = async () => {
      if (busy.current || Date.now() - last.current < THROTTLE) return;
      busy.current = true;
      try {
        if (!(await hasStepPermission())) return;
        last.current = Date.now();
        const res = await scanWalking(autoRef.current, Date.now());
        if (alive) commit((prev) => applyScan(prev, res));
      } catch {
        // 걸음 기록을 못 읽어도 앱은 저장된 속도로 계속 동작
      } finally {
        busy.current = false;
      }
    };
    run();
    const sub = AppState.addEventListener('change', (s) => s === 'active' && run());
    return () => {
      alive = false;
      sub.remove();
    };
  }, [enabled, permSeq, commit]);
}
