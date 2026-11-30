// 기록 재생 (src/replay.js): 실제 기록을 API 응답처럼 돌려주는지
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { SCENES, startReplay, stopReplay, serveReplay, replayNow, replayWarmup, replayToken } from '../src/replay.js';

after(() => stopReplay());

test('재생 중이 아니면 실제 서버로 (null)', () => {
  stopReplay();
  assert.equal(serveReplay('locations', { routeId: 'CAB285000006' }), null);
  assert.equal(replayToken(), '');
});

test('만원 장면: 기록 속 시각과 TAGO 형식 응답', () => {
  startReplay('crowd');
  const scene = SCENES.find((s) => s.id === 'crowd');
  assert.ok(Math.abs(replayNow() - Date.parse(scene.startAt)) < 2000);
  const locs = serveReplay('locations', { routeId: 'CAB285000006' });
  assert.ok(Array.isArray(locs) && locs.length > 0);
  assert.ok('vehicleno' in locs[0] && 'nodeord' in locs[0] && 'gpslati' in locs[0]);
  const arr = serveReplay('stopArrivals', { nodeId: 'CAB285071397' });
  assert.ok(arr.length > 0 && 'arrtime' in arr[0] && 'arrprevstationcnt' in arr[0]);
  // 노선·정류장 목록은 재생과 상관없이 실제 서버로
  assert.equal(serveReplay('stops', { routeId: 'CAB285000006' }), null);
});

test('재생 시작 전 기록은 정차 측정에 미리 넣을 수 있게 따로 줘요', () => {
  startReplay('crowd');
  const warm = replayWarmup();
  assert.ok(warm.length > 0);
  assert.ok(warm.every((w) => w.ago > 0));
  // 이 장면의 주인공 버스가 단국대학교 근처에 있어야 해요
  assert.ok(warm.some((w) => (w.lists.CAB285000006 ?? []).some((b) => b.vehicle.endsWith('1453'))));
});
