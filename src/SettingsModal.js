import { useEffect, useState } from 'react';
import { Modal, View, Pressable, ScrollView, StyleSheet, ActivityIndicator, Alert } from 'react-native';
import { Text, TextInput } from './AppText';
import MiniSwitch from './MiniSwitch';
import * as Location from 'expo-location';
import TimetableSection from './TimetableSection';
import WalkMeasure from './WalkMeasure';
import { ensurePermission, supported as notifySupported } from './notify';
import { SEC_PER_FLOOR } from './config';
import { isDemo } from './api';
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
function BuildingRow({ b, est, onChange, onRemove, onCalibrate, open, onToggle, picker }) {
  const [locating, setLocating] = useState(false);
  const hasLoc = Number.isFinite(b.lat);

  const saveHere = async () => {
    setLocating(true);
    try {
      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status !== 'granted') {
        Alert.alert('위치 권한이 필요해요', '설정 앱에서 Expo Go의 위치 권한을 허용해 주세요.');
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
      Alert.alert('위치를 가져오지 못했어요', e.message);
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
        <Pressable onPress={onRemove} hitSlop={8} style={{ paddingLeft: 10 }}>
          <Text style={styles.remove}>✕</Text>
        </Pressable>
      </View>
      {open && picker}
      <Text style={styles.small}>{describe(est)}</Text>

      <View style={styles.bActions}>
        <Pressable style={styles.locBtn} onPress={saveHere} disabled={locating}>
          {locating ? (
            <ActivityIndicator size="small" color={C.blue} />
          ) : (
            <Text style={styles.locBtnText}>📍 {hasLoc ? '위치 다시 저장' : '지금 위치를 이 건물로'}</Text>
          )}
        </Pressable>
        {hasLoc ? (
          <View style={styles.adjust}>
            <Text style={styles.small}>보정</Text>
            <Stepper
              value={b.adjustMin ?? 0}
              min={-10}
              max={10}
              format={signed}
              onChange={(adjustMin) => onChange({ adjustMin })}
            />
          </View>
        ) : (
          <Stepper value={b.walkMin ?? 5} onChange={(walkMin) => onChange({ walkMin })} />
        )}
      </View>
      <View style={styles.exitRow}>
        <Text style={[styles.small, { flex: 1, marginTop: 0 }]}>정류장 쪽 출구가 있는 층</Text>
        <Stepper
          value={b.exitFloor ?? 1}
          min={-2}
          max={10}
          format={(v) => (v > 0 ? `${v}층` : `B${1 - v}`)}
          onChange={(exitFloor) => onChange({ exitFloor })}
        />
      </View>
      <Pressable style={styles.calibBtn} onPress={onCalibrate}>
        <Text style={styles.calibText}>🚶 정류장까지 실제로 걸어서 맞추기</Text>
      </Pressable>
      {hasLoc && (
        <Pressable onPress={() => onChange({ lat: undefined, lng: undefined, elev: undefined })} hitSlop={6}>
          <Text style={styles.clear}>위치 지우고 직접 입력하기</Text>
        </Pressable>
      )}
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
      Alert.alert('걸음 기록 권한이 필요해요', "설정 앱 → 개인정보 보호 → 동작 및 피트니스에서 Expo Go를 허용해 주세요.");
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
export default function SettingsModal({ visible, state, update, onClose, estimateFor }) {
  const [picking, setPicking] = useState(null); // null | 'speed' | 'calib:<건물id>'
  const calibBuilding = picking?.startsWith('calib:') ? state.buildings.find((b) => `calib:${b.id}` === picking) : null;
  const [newName, setNewName] = useState('');
  const [editId, setEditId] = useState(null); // 걷는 시간을 고치는 건물 (처음엔 홈에서 고른 건물)
  const [listOpen, setListOpen] = useState(false);
  const editB =
    state.buildings.find((b) => b.id === editId) ??
    state.buildings.find((b) => b.id === state.buildingId) ??
    state.buildings[0];
  const mode = picking;

  const setBuilding = (id, patch) =>
    update({ buildings: state.buildings.map((b) => (b.id === id ? { ...b, ...patch } : b)) });

  const removeBuilding = (id) => {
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
            stop={state.stop}
            baseSecs={estimateFor(calibBuilding).baseSecs}
            onCancel={() => setPicking(null)}
            onSaveRoute={(patch) => {
              setBuilding(calibBuilding.id, patch);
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
                  홈 화면의 시간표 스위치가 꺼져 있어서 수업 카드·강의실 기준·수업 알림이 모두 꺼져 있어요. 시간표는 미리
                  등록해 둘 수 있어요.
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
                    수업이 끝나는 시각에 탈 버스와 몇 분 뒤 나가면 되는지 알려줘요. 수업 중에 앱이 꺼져 있으면 버스 정보 없이 오고, 누르면 바로
                    확인할 수 있어요.
                  </Text>
                </View>
                <MiniSwitch
                  size="md"
                  on={state.notify.classReminder}
                  onValueChange={async (v) => {
                    if (v && !(await ensurePermission())) return Alert.alert('알림 권한이 필요해요', '설정 앱에서 Expo Go 알림을 허용해 주세요.');
                    update({ notify: { ...state.notify, classReminder: v } });
                  }}
                />
              </View>
              </>
              )}
              {state.useTimetable === false && (
                <Text style={styles.small}>홈 화면의 시간표 스위치가 꺼져 있어서 수업 알림도 꺼져 있어요.</Text>
              )}
              <Text style={[styles.small, { marginTop: 10 }]}>
                '지금 나가세요' 알림은 홈 화면 다가오는 버스 옆 시계를 누르면 그 버스 기준으로 받을 수 있어요.
              </Text>
            </View>

            <Text style={styles.section}>내 걸음 속도</Text>
            <View style={styles.card}>
              <View style={styles.inline}>
                <Text style={[styles.small, { flex: 1 }]}>
                  앱에서 직접 재거나, 건강 앱 → 탐색 → 이동성 → '걷기 속도' 평균값을 넣어 주세요.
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
                건물 출구에서 '지금 위치를 이 건물로'를 누르면 거리·언덕·내 속도로 계산해요. 실제로 걸어보고 차이가
                나면 '보정'으로 맞춰 주세요. 강의실이 출구보다 위층이면 층마다 {SEC_PER_FLOOR}초(계단)를 더해요.
              </Text>
              {editB && (
                <BuildingRow
                  key={editB.id}
                  b={editB}
                  est={estimateFor(editB)}
                  onChange={(patch) => setBuilding(editB.id, patch)}
                  onRemove={() => {
                    removeBuilding(editB.id);
                    setEditId(null);
                  }}
                  onCalibrate={() =>
                    state.stop
                      ? setPicking(`calib:${editB.id}`)
                      : Alert.alert('정류장을 먼저 골라 주세요')
                  }
                  open={listOpen}
                  onToggle={() => setListOpen((o) => !o)}
                  picker={
                    <View style={styles.pickList}>
                      {state.buildings.map((b) => {
                        const on = b.id === editB.id;
                        return (
                          <Pressable
                            key={b.id}
                            style={[styles.pickItem, on && styles.pickItemOn]}
                            onPress={() => {
                              setEditId(b.id);
                              setListOpen(false);
                            }}
                          >
                            <Text style={[styles.pickName, on && { color: C.blue }]} numberOfLines={1}>
                              {b.name}
                            </Text>
                            <Text style={styles.pickTime}>{walkLabel(estimateFor(b).secs)}</Text>
                          </Pressable>
                        );
                      })}
                    </View>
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

            <Text style={styles.section}>데이터</Text>
            <View style={styles.card}>
              {isDemo ? (
                <>
                  <Text style={[styles.value, { color: C.orange }]}>데모 모드</Text>
                  <Text style={styles.small}>
                    지금은 가짜 버스 데이터예요. 중계 서버 주소(EXPO_PUBLIC_TAGO_PROXY)를 설정하면 실제 천안 버스
                    정보로 바뀌어요.
                  </Text>
                </>
              ) : (
                <>
                  <Text style={[styles.value, { color: C.green }]}>실시간 (국토교통부 TAGO)</Text>
                  <Text style={styles.small}>도착 시간은 TAGO 예측값, 그 뒤 버스는 위치 기반 추정이에요.</Text>
                </>
              )}
            </View>
          </ScrollView>
        )}
      </View>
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
  bNameBtn: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 6, paddingVertical: 2, marginRight: 8 },
  bName: { flexShrink: 1, fontSize: 16, fontWeight: '600', color: C.text },
  chevron: { fontSize: 13, color: C.sub },
  pickList: { marginTop: 10, backgroundColor: C.cardHigh, borderRadius: 10, overflow: 'hidden' },
  pickItem: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12, paddingVertical: 11, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: C.line },
  pickItemOn: { backgroundColor: C.blueSoft },
  pickName: { flex: 1, fontSize: 15, color: C.text },
  pickTime: { fontSize: 14, color: C.sub, fontVariant: ['tabular-nums'], marginLeft: 8 },
  bTime: { fontSize: 16, fontWeight: '700', color: C.blue, fontVariant: ['tabular-nums'] },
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
