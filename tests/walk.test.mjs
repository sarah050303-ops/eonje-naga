// 걷는 시간 계산 (src/walk.js)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { distanceM, walkEstimate, stairSecs, walkLabel } from '../src/walk.js';

const LIB = { lat: 36.835922, lng: 127.166537 }; // 율곡기념도서관
const DKU = { id: 'CAB285001478', lat: 36.83519294, lng: 127.16890965 }; // 단국대학교 정류장

test('두 좌표 거리: 위도 0.001도 ≈ 111m', () => {
  const d = distanceM({ lat: 36.83, lng: 127.16 }, { lat: 36.831, lng: 127.16 });
  assert.ok(Math.abs(d - 111.2) < 1, `${d}m`);
});

test('평지: 실제 걷는 길은 직선의 1.3배, 시속 5.04km면 그대로', () => {
  const est = walkEstimate({ ...LIB, elev: 50 }, { ...DKU, elev: 50 }, 5.04);
  assert.equal(est.source, 'gps');
  assert.ok(Math.abs(est.distM - distanceM(LIB, DKU) * 1.3) < 0.01);
  // 토블러 공식은 평지(경사 0)에서 약 5.04km/h → 내 속도가 5.04면 거리 ÷ 1.4m/s
  assert.ok(Math.abs(est.secs - est.distM / (5.04 / 3.6)) < 1, `${est.secs}초`);
});

test('언덕: 같은 길이면 오르막이 내리막보다 오래 걸려요', () => {
  const up = walkEstimate({ ...LIB, elev: 40 }, { ...DKU, elev: 70 }, 4.8);
  const down = walkEstimate({ ...LIB, elev: 70 }, { ...DKU, elev: 40 }, 4.8);
  assert.ok(up.secs > down.secs, `오르막 ${up.secs} vs 내리막 ${down.secs}`);
  assert.equal(up.climbM, 30);
});

test('내 걸음이 빠르면 시간이 그만큼 줄어요', () => {
  const slow = walkEstimate({ ...LIB }, { ...DKU }, 4);
  const fast = walkEstimate({ ...LIB }, { ...DKU }, 6);
  assert.ok(Math.abs(slow.secs / fast.secs - 1.5) < 0.001);
});

test('걸어서 맞춘 보정은 그 정류장에만 더해요', () => {
  const b = { ...LIB, adjustByStop: { [DKU.id]: 1 } };
  const withAdj = walkEstimate(b, DKU, 4.8);
  assert.ok(Math.abs(withAdj.secs - withAdj.baseSecs - 60) < 0.001);
  const other = walkEstimate(b, { id: 'OTHER', lat: DKU.lat, lng: DKU.lng }, 4.8);
  assert.equal(other.secs, other.baseSecs);
});

test('건물 위치가 없으면 직접 입력한 시간(walkMin)', () => {
  const est = walkEstimate({ walkMin: 7 }, DKU, 4.8);
  assert.deepEqual(est, { secs: 420, source: 'manual' });
});

test('계단: 1층은 0초, 3층은 2층 내려가니 40초, 지하 1층은 올라가서 30초', () => {
  assert.equal(stairSecs({}, 1), 0);
  assert.equal(stairSecs({}, 3), 40);
  assert.equal(stairSecs({}, 0), 30);
});

test('시간 표시', () => {
  assert.equal(walkLabel(45), '45초');
  assert.equal(walkLabel(120), '2분');
  assert.equal(walkLabel(285), '4분 45초');
});
