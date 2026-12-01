// 알림 (로컬 알림이라 서버 없이 Expo Go에서 동작해요)
//  1) 수업 끝: 수업이 끝나는 시각에 '탈 버스 + 몇 분 뒤 나가면 되는지' 알림 (11/23: 예전 '끝나기 N분 전' 대신)
//     - 앞으로 2주 동안의 수업마다 한 번짜리 알림을 미리 예약해요 (앱을 열 때마다 다시 2주치로 채워요)
//     - 미리 예약할 땐 버스를 모르니 "탈 버스와 나갈 시간을 확인하세요"로, 누르면 앱이 실시간으로 보여줘요
//     - 수업 중에 앱이 열려 있으면 그 수업 알림을 실시간 계산 결과("13:31 버스 · 끝나고 2분 뒤 나가세요")로 덮어써요
//  2) 지금 나가세요: '다가오는 버스'의 시계 버튼으로 고른 버스 기준
// iOS는 앱이 꺼져 있으면 버스 정보를 계속 받을 수 없어서 (서버 푸시 없이) 이렇게 나눴어요.
import { Platform } from 'react-native';
import * as Notifications from 'expo-notifications';
import { effEnd } from './timetable';

export const supported = Platform.OS !== 'web';
const CLASS_PREFIX = 'class-';
const LEAVE_ID = 'leave-now';

if (supported) {
  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldShowBanner: true,
      shouldShowList: true,
      shouldPlaySound: true,
      shouldSetBadge: false,
    }),
  });
}

export async function ensurePermission() {
  if (!supported) return false;
  const cur = await Notifications.getPermissionsAsync();
  if (cur.granted) return true;
  const req = await Notifications.requestPermissionsAsync();
  return req.granted;
}

const DAYS_AHEAD = 14; // 수업 끝 알림을 미리 예약해 두는 기간
const ymd = (d) => `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
/** 수업 한 번(그 날짜)의 알림 id — 같은 id로 다시 예약하면 내용이 바뀌어요 */
export const classEndId = (c, date) => `${CLASS_PREFIX}${c.id}-${ymd(date)}`;
/** 그 날짜의 수업 끝 시각 */
export const classEndDate = (c, date) => {
  const d = new Date(date);
  d.setHours(0, 0, 0, 0);
  return new Date(d.getTime() + effEnd(c) * 60000);
};
const GENERIC_BODY = '탈 버스와 나갈 시간을 확인하세요';

/** 앞으로 2주 동안 수업이 끝나는 시각마다 '수업 끝' 알림을 다시 예약 (예전 예약은 모두 지우고) */
export async function syncClassEndAlerts(classes, enabled) {
  if (!supported) return;
  const all = await Notifications.getAllScheduledNotificationsAsync();
  await Promise.all(
    all.filter((n) => n.identifier.startsWith(CLASS_PREFIX)).map((n) => Notifications.cancelScheduledNotificationAsync(n.identifier))
  );
  if (!enabled || !classes?.length) return;
  if (!(await ensurePermission())) return;

  const now = Date.now();
  for (let i = 0; i < DAYS_AHEAD; i++) {
    const date = new Date(now + i * 86400000);
    const day = (date.getDay() + 6) % 7; // 월=0 (timetable.js와 같게)
    for (const c of classes.filter((x) => x.day === day)) {
      const at = classEndDate(c, date);
      if (at.getTime() <= now + 30000) continue;
      await Notifications.scheduleNotificationAsync({
        identifier: classEndId(c, date),
        content: { title: `${c.name} 끝!`, body: GENERIC_BODY },
        trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: at },
      });
    }
  }
}

/** 오늘 이 수업의 '수업 끝' 알림을 실시간 계산 결과로 덮어쓰기 (수업 중 앱이 열려 있을 때) */
export async function updateClassEndAlert(c, title, body) {
  if (!supported) return;
  const at = classEndDate(c, new Date());
  if (at.getTime() <= Date.now() + 15000) return; // 곧 끝나면 그대로 둬요 (중복 방지)
  await Notifications.scheduleNotificationAsync({
    identifier: classEndId(c, new Date()),
    content: { title, body },
    trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: at },
  });
}

/** 출발 알림 예약 (같은 id로 덮어쓰기) */
export async function scheduleLeave(secondsFromNow, title, body) {
  if (!supported) return;
  await Notifications.cancelScheduledNotificationAsync(LEAVE_ID);
  if (secondsFromNow < 5) return;
  if (!(await ensurePermission())) return;
  await Notifications.scheduleNotificationAsync({
    identifier: LEAVE_ID,
    content: { title, body },
    trigger: { type: Notifications.SchedulableTriggerInputTypes.TIME_INTERVAL, seconds: Math.round(secondsFromNow) },
  });
}

export async function cancelLeave() {
  if (!supported) return;
  await Notifications.cancelScheduledNotificationAsync(LEAVE_ID);
}

// ── '다가오는 버스'에서 시계를 눌러 고른 버스별 '지금 나가세요' 알림 ──
const BUS_PREFIX = 'bus-';
const busId = (key) => `${BUS_PREFIX}${key.replace(/[^\w-]/g, '_')}`;

// 12/1: 알림이 안 왔다는 제보 → 개발 중(Expo Go)엔 예약·취소를 노트북 로그에 남겨 원인을 봐요
const clock = (ms) => new Date(ms).toTimeString().slice(0, 8);
const devLog = (...a) => {
  if (__DEV__) console.log('[알림]', ...a);
};
async function logScheduled() {
  if (!__DEV__) return;
  const all = await Notifications.getAllScheduledNotificationsAsync();
  devLog(`예약된 알림 ${all.length}개:`, all.map((n) => n.identifier).join(', ') || '없음');
}

export async function scheduleBusAlarm(key, secondsFromNow, title, body) {
  if (!supported) return;
  await Notifications.cancelScheduledNotificationAsync(busId(key));
  if (secondsFromNow < 5) return devLog('예약 안 함: 나갈 시각까지', Math.round(secondsFromNow), '초');
  const perm = await Notifications.getPermissionsAsync();
  devLog('권한:', perm.status, '/ iOS:', perm.ios?.status);
  if (!(await ensurePermission())) return devLog('예약 안 함: 알림 권한 없음');
  await Notifications.scheduleNotificationAsync({
    identifier: busId(key),
    content: { title, body },
    trigger: { type: Notifications.SchedulableTriggerInputTypes.TIME_INTERVAL, seconds: Math.round(secondsFromNow) },
  });
  devLog('예약함:', busId(key), '→', clock(Date.now() + secondsFromNow * 1000), `(${Math.round(secondsFromNow)}초 뒤)`, body);
  await logScheduled();
}

export async function cancelBusAlarm(key) {
  if (!supported) return;
  await Notifications.cancelScheduledNotificationAsync(busId(key));
  devLog('취소함:', busId(key));
}
