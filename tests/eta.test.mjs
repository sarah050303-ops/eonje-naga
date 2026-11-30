// 도착 예측 보정과 버스 목록 (src/config.js, src/time.js)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { etaSafeSec, gpsSafeSec } from '../src/config.js';
import { buildUpcoming, buildUpcomingAll, planFor, runSecsFor } from '../src/time.js';

const DKU = 'CAB285001478';
const ENT = 'CAB285071397';
const WOONAM = 'CAB285000006'; // 두정우남행

test('보정값: 표에 있는 정거장 수는 그 값', () => {
  assert.equal(etaSafeSec(ENT, WOONAM, 1), 180);
  assert.equal(etaSafeSec(ENT, WOONAM, 5), 590);
  assert.equal(etaSafeSec(ENT, WOONAM, 12), 590); // 8정거장 넘으면 마지막 값
});

test('보정값: 사이 정거장은 선으로 이어서 숫자가 한 번에 튀지 않아요', () => {
  // 1 → 2.5정거장 사이: 180 → 250
  const v2 = etaSafeSec(ENT, WOONAM, 2);
  assert.ok(v2 > 180 && v2 < 250, `${v2}`);
  assert.equal(v2, Math.round(180 + (70 * 1) / 1.5));
});

test('보정값: 모르는 정류장·노선은 보정 안 해요', () => {
  assert.equal(etaSafeSec('X', WOONAM, 3), 0);
  assert.equal(etaSafeSec(ENT, 'Y', 3), 0);
});

test('위치 기준 시간: 기록이 있는 6정거장까지만, 그보다 멀면 null(흐린 추정으로)', () => {
  assert.equal(gpsSafeSec(ENT, 1), 10);
  assert.equal(gpsSafeSec(ENT, 6), 300);
  assert.equal(gpsSafeSec(ENT, 7), null);
  assert.equal(gpsSafeSec(ENT, 0), null);
});

test('나갈 시간: 여유 있으면 wait, 여유를 빼면 빠듯하면 go', () => {
  // 버스 10분 뒤, 걸어서 4분, 여유 2분 → 4분 뒤 출발
  assert.deepEqual(planFor(600, 240, 120), { status: 'wait', leaveSecs: 240 });
  // 버스 5분 뒤, 걸어서 4분, 여유 2분 → 여유는 못 지키지만 지금 나가면 탐
  assert.deepEqual(planFor(300, 240, 120), { status: 'go', leaveSecs: 0 });
});

test('서두르면(뛰면): 걷는 시간의 30%까지, 최대 1분만 줄여요 (12/1 보수적으로)', () => {
  assert.equal(runSecsFor(100), 70); // 30초 단축
  assert.equal(runSecsFor(600), 540); // 30%면 3분이지만 최대 1분
  // 걸어서 5분인데 버스 4분 10초 뒤 → 50초 부족 → 서두르면 가능
  assert.equal(planFor(250, 300, 120).status, 'run');
  // 버스 3분 뒤 → 2분 부족 → 못 탐 (예전 기준이면 '뛰면 가능'이었어요)
  assert.equal(planFor(180, 300, 120).status, 'miss');
});

test('수업 중: 수업이 끝나야 나갈 수 있으면 그 시각 기준', () => {
  // 버스 8분 뒤, 걸어서 4분
  //   수업 3분 뒤 끝 → 끝나자마자 나가면 7분에 도착 → go
  assert.deepEqual(planFor(480, 240, 120, 180), { status: 'go', leaveSecs: 180 });
  //   수업 5분 뒤 끝 → 걸으면 9분(1분 늦음), 서두르면 약 6분 12초 → run
  assert.deepEqual(planFor(480, 240, 120, 300), { status: 'run', leaveSecs: 300 });
  //   수업 10분 뒤 끝 → 못 탐
  assert.equal(planFor(480, 240, 120, 600).status, 'miss');
});

test('버스 목록: 차량번호 없는 도착 정보에 가까운 위치의 버스를 짝지어요', () => {
  const arrivals = [{ vehicle: '', secs: 300, stopsAway: 3 }];
  const locations = [{ vehicle: '1453', ord: 29 }];
  const list = buildUpcoming(arrivals, locations, 33);
  assert.equal(list.length, 1);
  assert.equal(list[0].vehicle, '1453');
  assert.equal(list[0].stopsAway, 4); // 정거장 수는 실제 위치 기준
});

test('버스 목록: TAGO가 빼먹은 가까운 버스는 위치로 넣어요 ("5분이라더니 2분")', () => {
  const arrivals = [{ vehicle: '', secs: 500, stopsAway: 6 }];
  const locations = [{ vehicle: 'A', ord: 27 }, { vehicle: 'B', ord: 31 }];
  const list = buildUpcoming(arrivals, locations, 33, (k) => gpsSafeSec(ENT, k));
  const b = list.find((x) => x.vehicle === 'B');
  assert.ok(b.fromGps);
  assert.equal(b.secs, gpsSafeSec(ENT, 2));
  assert.equal(list[0].vehicle, 'B'); // 가장 먼저 오는 버스로
});

test('버스 목록: 이미 내 정류장을 지난 버스는 넣지 않아요', () => {
  const list = buildUpcoming([], [{ vehicle: 'P', ord: 33 }], 33, (k) => gpsSafeSec(ENT, k));
  assert.equal(list.length, 0);
});

test('두 방향 합치기: 반대 노선 버스는 종점에서 돌아올 "추정" 버스로', () => {
  const variants = [
    { id: 'R1', dest: '두정우남', stops: [{ id: ENT, ord: 33 }], len: 42 },
    { id: 'R2', dest: '두정한성', stops: [{ id: ENT, ord: 10 }], len: 43 },
  ];
  const list = buildUpcomingAll(variants, ENT, [], [{ routeId: 'R2', vehicle: 'X', ord: 40 }]);
  const turn = list.find((b) => b.turn && b.routeId === 'R1');
  assert.ok(turn && turn.estimated);
  assert.equal(turn.stopsAway, 43 - 40 + (33 - 1));
});
