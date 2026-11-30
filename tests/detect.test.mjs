// 만원 의심(단국대학교 오래 정차)과 정체 감지 (src/crowd.js, src/stall.js)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createTracker, updateTracker, crowdedInfo, dwellingNow, summary } from '../src/crowd.js';
import { createStallTracker, updateStall, stallInfo } from '../src/stall.js';

const DKU = { lat: 36.83519294, lng: 127.16890965 };
const ALT_ORD = 32;
const at = (v, ord, p) => ({ vehicle: v, ord, lat: p.lat, lng: p.lng });
const away = { lat: 36.8305, lng: 127.164 }; // 정류장에서 수백 m
const T0 = 1_000_000_000_000;

function run(steps) {
  const tr = createTracker();
  for (const [sec, locs] of steps) updateTracker(tr, locs, DKU, () => ALT_ORD, T0 + sec * 1000);
  return tr;
}

test('단국대학교에 90초 넘게 머물면 만원 의심', () => {
  const tr = run([[0, [at('1453', 32, DKU)]], [50, [at('1453', 32, DKU)]], [100, [at('1453', 32, DKU)]]]);
  assert.equal(dwellingNow(tr, '1453', T0 + 100_000), 100);
  const c = crowdedInfo(tr, '1453', T0 + 100_000);
  assert.ok(c && c.ongoing);
});

test('평소처럼 30초 서면 경고 없음, 떠나면 기록에 남아요', () => {
  const tr = run([[0, [at('7', 32, DKU)]], [30, [at('7', 32, DKU)]], [55, [at('7', 33, away)]]]);
  assert.equal(crowdedInfo(tr, '7', T0 + 55_000), null);
  assert.equal(summary(tr).measured.length, 1);
  assert.equal(summary(tr).measured[0].dwellSecs, 30);
});

test('오래 섰다가 떠난 버스는 20분 동안 "붐빔 의심" 유지', () => {
  const tr = run([[0, [at('9', 32, DKU)]], [120, [at('9', 32, DKU)]], [150, [at('9', 33, away)]]]);
  const c = crowdedInfo(tr, '9', T0 + 300_000);
  assert.ok(c && !c.ongoing && c.dwellSecs === 120);
  assert.ok(summary(tr).recentlyCrowded);
});

test('다른 방향 버스가 근처 길을 지나가는 건 세지 않아요 (순번이 다르면)', () => {
  const tr = run([[0, [at('Z', 10, DKU)]], [200, [at('Z', 10, DKU)]]]);
  assert.equal(dwellingNow(tr, 'Z', T0 + 200_000), null);
});

test('정체: 25m 안에서 4분이면 warn, 7분이면 alert, 움직이면 다시 처음부터', () => {
  const tr = createStallTracker();
  const p = { lat: 36.8302, lng: 127.1618 };
  const bus = { vehicle: '1498', ord: 31, lastOrd: 42 };
  updateStall(tr, [{ ...bus, ...p }], T0);
  updateStall(tr, [{ ...bus, lat: p.lat + 0.00005, lng: p.lng }], T0 + 250_000); // 약 5m 흔들림
  assert.equal(stallInfo(tr, bus, T0 + 250_000).level, 'warn');
  assert.equal(stallInfo(tr, bus, T0 + 430_000).level, 'alert');
  updateStall(tr, [{ ...bus, lat: p.lat + 0.001, lng: p.lng }], T0 + 440_000); // 약 110m 이동
  assert.equal(stallInfo(tr, bus, T0 + 450_000), null);
});

test('정체: 기점·종점에서 오래 서 있는 건 원래 쉬는 거라 제외', () => {
  const tr = createStallTracker();
  const p = { lat: 36.8, lng: 127.1 };
  updateStall(tr, [{ vehicle: 'E', ord: 42, ...p }], T0);
  assert.equal(stallInfo(tr, { vehicle: 'E', ord: 42, lastOrd: 42 }, T0 + 600_000), null);
});
