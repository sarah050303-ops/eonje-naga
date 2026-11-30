import { useEffect, useState } from 'react';
import { Modal, View, Pressable, ScrollView, StyleSheet, ActivityIndicator } from 'react-native';
import { notice, permHelp } from './notice';
import { Text, TextInput } from './AppText';
import MiniSwitch from './MiniSwitch';
import * as Location from 'expo-location';
import TimetableSection from './TimetableSection';
import WalkMeasure from './WalkMeasure';
import WalkChecks from './WalkChecks';
import { ensurePermission, supported as notifySupported } from './notify';
import { isDemo } from './api';
import { SCENES as REPLAY_SCENES } from './replay';
import { getElevations } from './elevation';
import { getWalkSpeedKmh, getStrideM, DEFAULT_STRIDE_M } from './walkSpeed';
import {
  autoSupported,
  isAutoOn,
  hasStepPermission,
  requestStepPermission,
  estimateKmh,
  MIN_SAMPLES,
} from './autoWalkSpeed';
import { walkLabel, describe } from './walk';
import { CAMPUS_BUILDINGS, CAMPUS_STOPS } from './campus';
import PhoneFrame from './PhoneFrame';
import { C } from './theme';

function Stepper({ value, onChange, min = 0, max = 60, step = 1, format = (v) => `${v}분` }) {
  const round = (v) => Math.round(v * 10) / 10;
  return (
    <View style={styles.stepper}>
      <Pressable style={styles.stepBtn} onPress={() => onChange(round(Math.max(min, value - step)))} hitSlop={6}>
        <Text style={styles.stepBtnText}>−</Text>
      </Pressable>
      <Text style={styles.stepVal}>{format(value)}</Text>
      <Pressable style={styles.stepBtn} onPress={() => onChange(round(Math.min(max, value + step)))} hitSlop={6}>
        <Text style={styles.stepBtnText}>+</Text>
      </Pressable>
    </View>
  );
}

const signed = (v) => (v > 0 ? `+${v}분` : v < 0 ? `−${-v}분` : '0분');

// 11/28: 건물마다 박스를 다 펼치던 것 → 박스 하나 + 이름을 누르면 건물 목록에서 고르기 (사용자 요청)
function BuildingRow({ b, est, onChange, onCalibrate, open, onToggle, picker, stops, selStop, onPickStop, adjust, onAdjust }) {
  const [locating, setLocating] = useState(false);
  const hasLoc = Number.isFinite(b.lat);

  const saveHere = async () => {
    setLocating(true);
    try {
      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status !== 'granted') {
        notice('위치 권한이 필요해요', `${permHelp('위치')}\n위치를 저장하지 않아도 지도에서 고른 건물 위치로 계산해요.`);
        return;
      }
      const pos = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High });
      const point = { lat: pos.coords.latitude, lng: pos.coords.longitude };
      let elev = null;
      try {
        [elev] = await getElevations([point]);
      } catch {
        // 고도 실패 시 평지로 계산
      }
      onChange({ ...point, elev });
    } catch (e) {
      notice('위치를 가져오지 못했어요', e.message);
    } finally {
      setLocating(false);
    }
  };

  return (
    <View style={styles.bRow}>
      <View style={styles.bTop}>
        <Pressable onPress={onToggle} hitSlop={6} style={styles.bNameBtn} accessibilityLabel="건물 고르기">
          <Text style={styles.bName} numberOfLines={1}>
            {b.name}
          </Text>
          <Text style={styles.chevron}>{open ? '▴' : '▾'}</Text>
        </Pressable>
        <Text style={styles.bTime}>{walkLabel(est.secs)}</Text>
        {/* 11/28: 이름 줄의 ✕는 뺌. 지우기는 건물 목록의 ✕로 (사용자 요청) */}
      </View>
      {open && picker}
      <View style={styles.stopSeg}>
        {stops.map((s) => {
          const on = s.id === selStop.id;
          return (
            <Pressable key={s.id} onPress={() => onPickStop(s.id)} style={[styles.stopSegBtn, on && styles.stopSegOn]}>
              <Text style={[styles.stopSegText, on && styles.stopSegTextOn]}>{s.name}까지</Text>
            </Pressable>
          );
        })}
      </View>
      {/* 11/28: 위치 없는 건물의 '위치 미저장 · 직접 입력한 시간' 문구는 뺌 (사용자 요청). 위치가 있으면 거리·언덕은 보여줘요 */}
      {hasLoc && <Text style={styles.small}>{describe(est)}</Text>}

      <View style={styles.bActions}>
        <Pressable style={styles.locBtn} onPress={saveHere} disabled={locating}>
          {locating ? (
            <ActivityIndicator size="small" color={C.blue} />
          ) : (
            // 11/28: 위치가 있든 없든 같은 이름 (지도 건물은 늘 위치가 있어서 '다시 저장'만 보여 헷갈렸어요)
            <Text style={styles.locBtnText}>📍 지금 위치를 출구로 저장</Text>
          )}
        </Pressable>
        {hasLoc ? (
          <View style={styles.adjust}>
            <Text style={styles.small}>보정</Text>
            <Stepper value={adjust} min={-10} max={10} format={signed} onChange={onAdjust} />
          </View>
        ) : (
          <Stepper value={b.walkMin ?? 5} onChange={(walkMin) => onChange({ walkMin })} />
        )}
      </View>
      {/* 11/28: '정류장 쪽 출구가 있는 층' 삭제 (사용자: 시간표에서 층을 넣으니까). 출구는 1층으로 봐요 → walk.js stairSecs */}
      {/* 11/28: '걸으면서 내 속도 재기'와 같은 채운 버튼 모양 (사용자 요청) */}
      <Pressable style={styles.btn} onPress={onCalibrate}>
        <Text style={styles.btnText}>🚶 정류장까지 실제로 걸어서 맞추기</Text>
      </Pressable>
    </View>
  );
}

// 평소 걸음으로 자동 맞추기 (iPhone): 스위치 + 지금 상태 안내
function AutoWalk({ state, update }) {
  const [perm, setPerm] = useState(null); // null(확인 중) | true | false
  useEffect(() => {
    let alive = true;
    hasStepPermission().then((g) => alive && setPerm(g));
    return () => {
      alive = false;
    };
  }, []);

  const auto = state.walkAuto ?? {};
  const on = isAutoOn(state);
  const stride = getStrideM(state);
  const samples = auto.cadences?.length ?? 0;

  const askPermission = async () => {
    const granted = await requestStepPermission();
    setPerm(granted);
    if (!granted) {
      notice('걸음 기록 권한이 필요해요', "설정 앱 → 개인정보 보호 → 동작 및 피트니스에서 Expo Go를 허용해 주세요.");
    }
    return granted;
  };

  const toggle = async (v) => {
    if (!v) return update({ walkAuto: { ...auto, on: false } });
    if (!perm && !(await askPermission())) return;
    // 이미 모아 둔 걸음이 있으면 켜자마자 반영해요
    const kmh = estimateKmh(auto.cadences, stride);
    update({ walkAuto: { ...auto, on: true, permSeq: (auto.permSeq ?? 0) + 1 }, ...(kmh != null ? { walkSpeedKmh: kmh } : {}) });
  };

  let status = null;
  if (on && perm === false) {
    status = '걸음 기록 권한이 있어야 평소 걸음을 볼 수 있어요.';
  } else if (on && perm) {
    if (samples < MIN_SAMPLES) {
      status = `평소 걸음을 모으는 중이에요 (꾸준히 걸은 시간 ${samples}/${MIN_SAMPLES}분). 앱을 열 때마다 최근 기록을 살펴봐요.`;
    } else if (!stride) {
      status = `아직 내 보폭을 몰라서 적용하지 않았어요. 평균 보폭으로 추정하면 약 ${estimateKmh(
        auto.cadences,
        DEFAULT_STRIDE_M
      ).toFixed(1)}km/h예요. 아래 '걸으면서 내 속도 재기'를 밖에서 한 번 해 주세요.`;
    } else {
      status = `최근 7일 동안 꾸준히 걸은 ${samples}분 기준 ${estimateKmh(auto.cadences, stride).toFixed(1)}km/h로 맞췄어요.`;
    }
  }

  return (
    <View style={{ marginTop: 14 }}>
      <View style={styles.switchRow}>
        <View style={{ flex: 1 }}>
          <Text style={styles.switchTitle}>평소 걸음으로 자동 맞추기</Text>
          <Text style={styles.small}>
            iPhone이 기록한 걸음 수로 평소 걷는 속도를 계산해요. 위 속도를 직접 바꾸면 자동 맞추기는 꺼져요.
          </Text>
        </View>
        <MiniSwitch size="md" on={on} onValueChange={toggle} />
      </View>
      {status ? <Text style={[styles.small, { marginTop: 8 }]}>{status}</Text> : null}
      {on && perm === false && (
        <Pressable
          style={styles.btn}
          onPress={async () => {
            if (await askPermission()) update({ walkAuto: { ...auto, permSeq: (auto.permSeq ?? 0) + 1 } });
          }}
        >
          <Text style={styles.btnText}>걸음 기록 허용하기</Text>
        </Pressable>
      )}
    </View>
  );
}

// 내 정류장·비교 정류장은 홈 지도에서 정류장을 눌러 골라요 (비교 정류장은 자동)
export default function SettingsModal({ visible, state, update, onClose, estimateFor, onReplay }) {
  const [picking, setPicking] = useState(null); // null | 'speed' | 'calib:<건물id>'
  const calibBuilding = picking?.startsWith('calib:') ? state.buildings.find((b) => `calib:${b.id}` === picking) : null;
  const [newName, setNewName] = useState('');
  const [editId, setEditId] = useState(null); // 걷는 시간을 고치는 건물 (처음엔 홈에서 고른 건물)
  const [listOpen, setListOpen] = useState(false);
  const editB =
    state.buildings.find((b) => b.id === editId) ??
    state.buildings.find((b) => b.id === state.buildingId) ??
    state.buildings[0];
  // 고를 수 있는 건물: 내 건물 목록 + 캠퍼스 지도의 나머지 건물(가나다순). 지도 건물은 고르는 순간 내 목록에 넣어요
  // (11/28: 내 목록은 기본 몇 개 + 지도에서 눌러 본 건물뿐이라 '모든 건물이 다 안 들어왔다'는 지적)
  const campusRest = CAMPUS_BUILDINGS.filter((c) => !state.buildings.some((b) => b.name === c.name))
    .map((c) => ({ id: `map-${c.name}`, name: c.name, lat: c.lat, lng: c.lng, fromMap: true }))
    .sort((a, b) => a.name.localeCompare(b.name, 'ko'));
  const pickBuilding = (b) => {
    setListOpen(false);
    setEditId(b.id);
    if (!b.fromMap) return;
    const nb = { id: b.id, name: b.name, lat: b.lat, lng: b.lng };
    update((prev) => ({ buildings: [...prev.buildings, nb] }));
    getElevations([nb])
      .then(([elev]) => update((prev) => ({ buildings: prev.buildings.map((x) => (x.id === nb.id ? { ...x, elev } : x)) })))
      .catch(() => {}); // 실패하면 평지로 계산
  };
  const mode = picking;

  // ── 어느 정류장까지 걷는 시간인지 (11/28: 캠퍼스 정류장이 두 개인데 고르는 게 없다는 지적) ──
  // 고도: 홈에서 이미 받은 값(내 정류장·비교 정류장)을 쓰고, 없으면 설정을 열 때 한 번 받아요
  const [stopId, setStopId] = useState(null);
  const [stopElev, setStopElev] = useState({});
  useEffect(() => {
    if (!visible || Object.keys(stopElev).length) return;
    getElevations(CAMPUS_STOPS)
      .then((es) => setStopElev(Object.fromEntries(CAMPUS_STOPS.map((s, i) => [s.id, es[i]]))))
      .catch(() => {}); // 실패하면 홈에서 받은 고도만, 그것도 없으면 평지로 계산
  }, [visible, stopElev]);
  const stops = CAMPUS_STOPS.map((s) => {
    const known = [state.stop, state.altStop].find((x) => x?.id === s.id && Number.isFinite(x.elev));
    return { ...s, elev: known?.elev ?? stopElev[s.id] };
  });
  const selStop = stops.find((s) => s.id === (stopId ?? state.stop?.id)) ?? stops[0];
  const adjustOf = (b) => b.adjustByStop?.[selStop.id] ?? b.adjustMin ?? 0;
  const setAdjust = (b, min) => setBuilding(b.id, { adjustByStop: { ...(b.adjustByStop ?? {}), [selStop.id]: min } });

  const setBuilding = (id, patch) =>
    update({ buildings: state.buildings.map((b) => (b.id === id ? { ...b, ...patch } : b)) });

  const removeBuilding = (id) => {
    // 시간표에서 쓰는 건물을 지우면 수업이 '건물 삭제됨'이 돼서 막아요
    const used = (state.classes ?? []).filter((c) => c.buildingId === id);
    if (used.length) {
      const title = '시간표에서 쓰는 건물이에요';
      const msg = `${used.map((c) => c.name).join(', ')} 수업을 먼저 지워 주세요.`;
      notice(title, msg);
      return;
    }
    if (editId === id) setEditId(null);
    const buildings = state.buildings.filter((b) => b.id !== id);
    update({ buildings, buildingId: state.buildingId === id ? buildings[0]?.id ?? null : state.buildingId });
  };

  const addBuilding = () => {
    const name = newName.trim();
    if (!name) return;
    const id = `b${Date.now()}`;
    update({ buildings: [...state.buildings, { id, name, walkMin: 5 }] });
    setNewName('');
    setEditId(id); // 추가한 건물을 바로 고칠 수 있게
    setListOpen(false);
  };

  return (
    <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <PhoneFrame>
      <View style={styles.sheet}>
        {mode === 'speed' ? (
          <WalkMeasure
            mode="speed"
            savedStride={getStrideM(state)}
            onCancel={() => setPicking(null)}
            onSaveSpeed={(walkSpeedKmh, strideM) => {
              // 자동 맞추기가 켜져 있고 평소 걸음이 충분히 모였으면, 새 보폭으로 평소 속도를 바로 다시 계산해요
              const auto = isAutoOn(state) ? estimateKmh(state.walkAuto?.cadences, strideM ?? getStrideM(state)) : null;
              update({ walkSpeedKmh: auto ?? walkSpeedKmh, ...(strideM ? { strideM } : {}) });
              setPicking(null);
            }}
          />
        ) : calibBuilding ? (
          <WalkMeasure
            mode="route"
            building={calibBuilding}
            stop={selStop}
            baseSecs={estimateFor(calibBuilding, selStop).baseSecs}
            onResult={(actualSecs, auto) => {
              // 걷는 시간 검증 기록: 앱 계산(보정 전 모델)과 그때 화면에 보이던 값(보정 포함)을 실제 시간과 같이 남겨요
              const est = estimateFor(calibBuilding, selStop);
              const rec = {
                id: `w${Date.now()}`,
                at: Date.now(),
                building: calibBuilding.name,
                stop: selStop.name,
                predSecs: Number.isFinite(est.baseSecs) ? Math.round(est.baseSecs) : null,
                shownSecs: Math.round(est.secs),
                actualSecs: Math.round(actualSecs),
                speedKmh: state.walkSpeedKmh,
                auto,
              };
              update((prev) => ({ walkChecks: [...(prev.walkChecks ?? []), rec].slice(-50) }));
            }}
            onCancel={() => setPicking(null)}
            onSaveRoute={(patch) => {
              // 실제로 걸어서 잰 보정은 그 정류장에만
              if (patch.adjustMin != null) setAdjust(calibBuilding, patch.adjustMin);
              else setBuilding(calibBuilding.id, patch);
              setPicking(null);
            }}
          />
        ) : (
          <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
            <View style={styles.head}>
              <Text style={styles.title}>설정</Text>
              <Pressable onPress={onClose} hitSlop={10}>
                <Text style={styles.done}>완료</Text>
              </Pressable>
            </View>

            {/* 11/28: 여유 시간을 맨 위로 (사용자 요청) */}
            <Text style={styles.section}>여유 시간</Text>
            <View style={[styles.card, styles.inline]}>
              <Text style={[styles.small, { flex: 1 }]}>버스보다 이만큼 먼저 정류장에 도착하도록 알려줘요.</Text>
              <Stepper value={state.bufferMin} max={10} onChange={(bufferMin) => update({ bufferMin })} />
            </View>

            <Text style={styles.section}>시간표</Text>
            <View style={styles.card}>
              <Text style={styles.small}>
                수업 중에는 그 강의실(건물·층) 기준으로, 수업이 끝난 뒤 탈 수 있는 버스를 알려줘요.
              </Text>
              {state.useTimetable === false && (
                <Text style={[styles.small, { color: C.orange }]}>
                  홈 화면의 시간표 스위치가 꺼져 있어서 수업 카드·강의실 기준·수업 알림이 모두 꺼져 있어요.
                </Text>
              )}
              <TimetableSection
                classes={state.classes ?? []}
                buildings={state.buildings}
                onChange={(classes) => update({ classes })}
              />
            </View>

            <Text style={styles.section}>알림</Text>
            <View style={styles.card}>
              {!notifySupported && <Text style={[styles.small, { color: C.orange }]}>알림은 아이폰(Expo Go)에서만 동작해요.</Text>}
              {state.useTimetable !== false && (
              <>
              <View style={styles.switchRow}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.switchTitle}>수업 끝 알림</Text>
                  <Text style={styles.small}>
                    수업이 끝나면 탈 버스와 나갈 시간을 알려줘요.{'\n'}앱이 꺼져 있었다면 알림을 눌러 확인하세요.
                  </Text>
                </View>
                <MiniSwitch
                  size="md"
                  on={state.notify.classReminder}
                  onValueChange={async (v) => {
                    if (v && !(await ensurePermission())) return notice('알림 권한이 필요해요', permHelp('알림'));
                    update({ notify: { ...state.notify, classReminder: v } });
                  }}
                />
              </View>
              </>
              )}
              {state.useTimetable === false && (
                <Text style={styles.small}>홈 화면의 시간표 스위치가 꺼져 있어서 수업 알림도 꺼져 있어요.</Text>
              )}
            </View>

            <Text style={styles.section}>내 걸음 속도</Text>
            <View style={styles.card}>
              <View style={styles.inline}>
                <Text style={[styles.small, { flex: 1 }]}>
                  앱에서 직접 재거나, 건강 앱 → 탐색 → 이동성 → '걷기 속도'{'\n'}평균값을 넣어 주세요.
                </Text>
                <Stepper
                  value={getWalkSpeedKmh(state)}
                  min={2}
                  max={8}
                  step={0.1}
                  format={(v) => `${v.toFixed(1)}km/h`}
                  onChange={(walkSpeedKmh) =>
                    // 손으로 바꾸면 그 값을 존중해서 자동 맞추기를 꺼요
                    update(
                      isAutoOn(state)
                        ? { walkSpeedKmh, walkAuto: { ...state.walkAuto, on: false } }
                        : { walkSpeedKmh }
                    )
                  }
                />
              </View>
              {autoSupported && <AutoWalk state={state} update={update} />}
              {getStrideM(state) ? (
                <Text style={[styles.small, { marginTop: 8 }]}>
                  저장된 내 보폭 {getStrideM(state).toFixed(2)}m · GPS가 약한 곳에서도 걸음 수로 잴 수 있어요.
                </Text>
              ) : null}
              <Pressable style={styles.btn} onPress={() => setPicking('speed')}>
                <Text style={styles.btnText}>📏 걸으면서 내 속도 재기</Text>
              </Pressable>
            </View>

            <Text style={styles.section}>건물에서 정류장까지 걷는 시간</Text>
            <View style={styles.card}>
              <Text style={styles.small}>
                건물 위치·언덕·내 걸음 속도로 자동 계산해요.{'\n'}더 정확하게 하려면 ‘정류장까지 실제로 걸어서 맞추기’로 한 번 재 보세요.
              </Text>
              {editB && (
                <BuildingRow
                  key={editB.id}
                  b={editB}
                  est={estimateFor(editB, selStop)}
                  stops={stops}
                  selStop={selStop}
                  onPickStop={setStopId}
                  adjust={adjustOf(editB)}
                  onAdjust={(min) => setAdjust(editB, min)}
                  onChange={(patch) => setBuilding(editB.id, patch)}
                  onCalibrate={() => setPicking(`calib:${editB.id}`)}
                  open={listOpen}
                  onToggle={() => setListOpen((o) => !o)}
                  picker={
                    // 11/28: 다 펼치지 않고 5개 정도 높이 안에서 드래그 (사용자 요청)
                    <ScrollView style={styles.pickList} nestedScrollEnabled showsVerticalScrollIndicator indicatorStyle="white" keyboardShouldPersistTaps="handled">
                      {[...state.buildings, ...campusRest].map((b) => {
                        const on = b.id === editB.id;
                        return (
                          <Pressable
                            key={b.id}
                            style={[styles.pickItem, on && styles.pickItemOn]}
                            onPress={() => pickBuilding(b)}
                          >
                            <Text style={[styles.pickName, on && { color: C.blue }]} numberOfLines={1}>
                              {b.name}
                            </Text>
                            <Text style={styles.pickTime}>{walkLabel(estimateFor(b, selStop).secs)}</Text>
                            {/* 11/28: 목록에서 바로 지우기 (내가 등록한 건물만. 지도 건물은 지우면 아래 '캠퍼스 건물'로 돌아가요) */}
                            {!b.fromMap && (
                              <Pressable onPress={() => removeBuilding(b.id)} hitSlop={8} style={styles.pickRemove} accessibilityLabel={`${b.name} 지우기`}>
                                <Text style={styles.remove}>✕</Text>
                              </Pressable>
                            )}
                          </Pressable>
                        );
                      })}
                    </ScrollView>
                  }
                />
              )}
              <View style={styles.addRow}>
                <TextInput
                  style={styles.addInput}
                  value={newName}
                  onChangeText={setNewName}
                  placeholder="건물 추가 (예: 제2공학관)"
                  placeholderTextColor={C.gray}
                  onSubmitEditing={addBuilding}
                  returnKeyType="done"
                />
                <Pressable style={styles.addBtn} onPress={addBuilding}>
                  <Text style={styles.btnText}>추가</Text>
                </Pressable>
              </View>
            </View>

            {/* 12/1: 걷는 시간 검증 기록 — 걸어서 맞출 때마다 앱 계산 vs 실제 */}
            <Text style={styles.section}>걷는 시간 검증 기록</Text>
            <WalkChecks
              checks={state.walkChecks}
              onRemove={(id) => update((prev) => ({ walkChecks: (prev.walkChecks ?? []).filter((c) => c.id !== id) }))}
            />

            {/* 12/1: 기록 재생 —실제로 기록된 장면을 다시 틀어 만원 경고·정체 감지가 뜨는 화면을 보여줘요 */}
            {!isDemo && onReplay && (
              <>
                <Text style={styles.section}>기록 재생</Text>
                <View style={styles.card}>
                  <Text style={styles.small}>
                    실제로 기록해 둔 버스 위치와 도착 정보를 그 시각 그대로 다시 틀어요.{'\n'}만원 경고·정체 감지가 실제
                    상황에서 어떻게 뜨는지 볼 수 있어요. 끝나면 실시간으로 돌아가요.
                  </Text>
                  {REPLAY_SCENES.map((s) => (
                    <Pressable key={s.id} style={styles.btn} onPress={() => onReplay(s)}>
                      <Text style={styles.btnText}>▶ {s.title}</Text>
                    </Pressable>
                  ))}
                </View>
              </>
            )}

            {/* 11/28: '데이터(실시간 TAGO)' 칸 뺌 (사용자 요청). 중계 서버 주소가 빠진 데모 모드일 때만 경고 */}
            {isDemo && (
              <>
                <Text style={styles.section}>데이터</Text>
                <View style={styles.card}>
                  <Text style={[styles.value, { color: C.orange }]}>데모 모드</Text>
                  <Text style={styles.small}>
                    지금은 가짜 버스 데이터예요. 중계 서버 주소(EXPO_PUBLIC_TAGO_PROXY)를 설정하면 실제 천안 버스
                    정보로 바뀌어요.
                  </Text>
                </View>
              </>
            )}
          </ScrollView>
        )}
      </View>
      </PhoneFrame>
    </Modal>
  );
}

const styles = StyleSheet.create({
  sheet: { flex: 1, backgroundColor: C.bg },
  content: { padding: 16, paddingBottom: 48 },
  head: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 },
  title: { fontSize: 22, fontWeight: '700', color: C.text },
  done: { fontSize: 16, fontWeight: '600', color: C.blue },
  section: { fontSize: 13, color: C.sub, marginTop: 20, marginBottom: 6, marginLeft: 4 },
  card: { backgroundColor: C.card, borderRadius: 14, padding: 14 },
  inline: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  value: { fontSize: 17, fontWeight: '600', color: C.text },
  small: { fontSize: 13, color: C.sub, marginTop: 4, lineHeight: 18 },
  btn: { marginTop: 12, backgroundColor: C.blueSoft, borderRadius: 10, paddingVertical: 10, alignItems: 'center' },
  btnText: { color: C.blue, fontWeight: '600' },
  btnRow: { flexDirection: 'row', gap: 8 },
  btnGray: { backgroundColor: C.cardHigh },
  bRow: { paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: C.line },
  bTop: { flexDirection: 'row', alignItems: 'center' },
  // 11/28: 누르는 버튼이라는 게 보이게 알약 모양 (사용자 요청)
  bNameBtn: {
    flexShrink: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 14,
    paddingVertical: 7,
    marginRight: 8,
    borderRadius: 999,
    backgroundColor: C.cardHigh,
  },
  bName: { flexShrink: 1, fontSize: 16, fontWeight: '600', color: C.text },
  chevron: { fontSize: 13, color: C.sub },
  stopSeg: { flexDirection: 'row', marginTop: 10, padding: 3, borderRadius: 10, backgroundColor: C.bg, gap: 3 },
  stopSegBtn: { flex: 1, alignItems: 'center', paddingVertical: 7, borderRadius: 8 },
  stopSegOn: { backgroundColor: C.cardHigh },
  stopSegText: { fontSize: 13, color: C.sub },
  stopSegTextOn: { color: C.text, fontWeight: '600' },
  pickList: { marginTop: 10, maxHeight: 236, backgroundColor: C.cardHigh, borderRadius: 10, overflow: 'hidden' }, // 약 5개 + 반 칸(더 있다는 걸 보이게)
  pickItem: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12, paddingVertical: 11, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: C.line },
  pickItemOn: { backgroundColor: C.blueSoft },
  pickName: { flex: 1, fontSize: 15, color: C.text },
  pickRemove: { paddingLeft: 14 },
  pickTime: { fontSize: 14, color: C.sub, fontVariant: ['tabular-nums'], marginLeft: 8 },
  bTime: { marginLeft: 'auto', fontSize: 16, fontWeight: '700', color: C.blue, fontVariant: ['tabular-nums'] },
  bActions: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 10, gap: 8 },
  locBtn: { backgroundColor: C.blueSoft, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 8, minHeight: 34, justifyContent: 'center' },
  locBtnText: { color: C.blue, fontWeight: '600', fontSize: 13 },
  adjust: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  clear: { color: C.gray, fontSize: 12, marginTop: 8 },
  exitRow: { flexDirection: 'row', alignItems: 'center', marginTop: 8 },
  calibBtn: { marginTop: 10, borderWidth: 1, borderColor: C.blueSoft, borderRadius: 10, paddingVertical: 8, alignItems: 'center' },
  calibText: { color: C.blue, fontSize: 13, fontWeight: '600' },
  switchRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  switchDivider: { borderTopWidth: 1, borderTopColor: C.line, marginTop: 12, paddingTop: 12 },
  switchTitle: { fontSize: 15, fontWeight: '600', color: C.text },
  remove: { color: C.gray, fontSize: 16 },
  addRow: { flexDirection: 'row', marginTop: 10, gap: 8 },
  addInput: {
    flex: 1,
    backgroundColor: C.bg,
    borderWidth: 1,
    borderColor: C.line,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 15,
    color: C.text,
  },
  addBtn: { backgroundColor: C.blueSoft, borderRadius: 10, paddingHorizontal: 16, justifyContent: 'center' },
  stepper: { flexDirection: 'row', alignItems: 'center' },
  stepBtn: { width: 32, height: 32, borderRadius: 16, backgroundColor: C.cardHigh, alignItems: 'center', justifyContent: 'center' },
  stepBtnText: { fontSize: 18, color: C.text, fontWeight: '600' },
  stepVal: { minWidth: 44, textAlign: 'center', fontSize: 15, fontWeight: '600', color: C.text, fontVariant: ['tabular-nums'] },
});
