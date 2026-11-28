import AsyncStorage from '@react-native-async-storage/async-storage';

const KEY = 'bus-app-state-v1';

import { DEFAULT_WALK_SPEED } from './walkSpeed';

// 건물 이름과 walkMin(위치 저장 전 임시 도보 시간)은 예시값이에요.
// 각 건물에서 '현재 위치로 저장'을 누르면 거리·경사·내 속도로 계산해요.
//   lat/lng/elev: 건물 위치와 고도, adjustMin: 실제로 걸어보고 더하거나 빼는 보정(분)
export const DEFAULT_BUILDINGS = [
  { id: 'b1', name: '율곡기념도서관', walkMin: 7 },
  { id: 'b2', name: '공학관', walkMin: 10 },
  { id: 'b3', name: '인문과학관', walkMin: 8 },
  { id: 'b4', name: '학생회관', walkMin: 5 },
  { id: 'b5', name: '기숙사', walkMin: 12 },
];

export const DEFAULT_STATE = {
  route: null, // { id, no, label }
  stop: null, // { id, name, ord, lat, lng, elev }
  buildings: DEFAULT_BUILDINGS,
  buildingId: 'b1',
  bufferMin: 1,
  walkSpeedKmh: DEFAULT_WALK_SPEED,
  // 평소 걸음으로 걸음 속도 자동 맞추기 (iPhone). 보폭을 잰 뒤부터 실제로 적용돼요. → autoWalkSpeed.js
  walkAuto: { on: true },
  floor: 1, // 시간표 밖에서 '지금 있는 곳'의 층
  // 시간표: { id, name, day(0=월), start, end(자정부터 분), buildingId, floor }
  classes: [],
  useTimetable: true, // 홈 위 스위치: 끄면 수업 중이어도 지도에서 고른 건물 기준
  notify: { classReminder: true, remindMin: 5, leaveNow: true },
};

export async function loadState() {
  try {
    const raw = await AsyncStorage.getItem(KEY);
    return raw ? { ...DEFAULT_STATE, ...JSON.parse(raw) } : DEFAULT_STATE;
  } catch {
    return DEFAULT_STATE;
  }
}

export async function saveState(state) {
  try {
    await AsyncStorage.setItem(KEY, JSON.stringify(state));
  } catch {
    // 저장 실패해도 앱은 계속 동작
  }
}
