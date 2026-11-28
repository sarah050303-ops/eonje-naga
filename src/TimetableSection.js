import { useState } from 'react';
import { View, Pressable, ScrollView, Alert, StyleSheet } from 'react-native';
import { Text, TextInput } from './AppText';
import { DAYS, fmtHM, effEnd } from './timetable';
import { TimeField, TimeWheel, isWeb, snap } from './TimeField';
import { C } from './theme';

const CLASS_MIN = 75; // 종료 시간 휠을 처음 펼칠 때: 시작 + 75분

const floorLabel = (v) => (v > 0 ? `${v}층` : `B${1 - v}`);

// 수업이 거의 없는 건물은 장소 고르기에서 맨 뒤로
const RARE_PLACES = ['도서관', '기숙사', '단우홀', '봉사관', '학생회관'];
const isRare = (b) => RARE_PLACES.some((k) => b.name.includes(k));
const isField = (b) => b.name.includes('대운동장');

/** 장소 순서: 일반 건물 → (대운동장은 융합기술대학 바로 뒤) → 수업이 거의 없는 곳 */
function orderPlaces(buildings) {
  const field = buildings.find(isField);
  const main = buildings.filter((b) => !isRare(b) && !isField(b));
  const rare = buildings.filter((b) => isRare(b) && !isField(b));
  if (!field) return [...main, ...rare];
  const i = main.findIndex((b) => b.name.includes('융합기술대학'));
  if (i < 0) return [...main, field, ...rare]; // 융합기술대학이 목록에 없으면 일반 건물 맨 끝
  return [...main.slice(0, i + 1), field, ...main.slice(i + 1), ...rare];
}

export default function TimetableSection({ classes, buildings, onChange }) {
  const places = orderPlaces(buildings);
  const [name, setName] = useState('');
  const [day, setDay] = useState(0);
  const [start, setStart] = useState(null); // 자정부터 분
  const [end, setEnd] = useState(null);
  const [wheel, setWheel] = useState(null); // 펼쳐진 휠: 'start' | 'end' | null

  // 칸을 누르면 휠을 펼치거나 접어요. 비어 있으면 펼치자마자 기본값을 넣어서 휠에 보이는 값 = 칸의 값
  const toggleWheel = (which) => {
    if (wheel === which) return setWheel(null);
    if (which === 'start' && start == null) setStart(9 * 60);
    if (which === 'end' && end == null) setEnd(snap((start ?? 9 * 60) + CLASS_MIN)); // 보통 75분 수업
    setWheel(which);
  };
  const [buildingId, setBuildingId] = useState(places[0]?.id ?? null);
  const [floor, setFloor] = useState(1);

  const sorted = [...classes].sort((a, b) => a.day - b.day || a.start - b.start);

  const add = () => {
    const s = start;
    const e = end;
    if (!name.trim()) return Alert.alert('수업 이름을 입력해 주세요');
    if (s == null || e == null) return Alert.alert('시작 시간과 종료 시간을 골라 주세요');
    if (e <= s) return Alert.alert('끝나는 시간이 시작보다 늦어야 해요');
    if (!buildings.some((b) => b.id === buildingId)) return Alert.alert('건물을 골라 주세요');
    onChange([...classes, { id: `c${Date.now()}`, name: name.trim(), day, start: s, end: e, buildingId, floor }]);
    setName('');
    setStart(null);
    setEnd(null);
    setWheel(null);
  };

  const setEarly = (id, earlyMin) => onChange(classes.map((x) => (x.id === id ? { ...x, earlyMin } : x)));

  return (
    <View>
      {sorted.length === 0 ? (
        <Text style={styles.small}>아직 수업이 없어요. 아래에서 추가해 주세요.</Text>
      ) : (
        sorted.map((c) => {
          const b = buildings.find((x) => x.id === c.buildingId);
          return (
            <View key={c.id} style={styles.rowWrap}>
              <View style={styles.rowTop}>
                <Text style={styles.day}>{DAYS[c.day]}</Text>
                <View style={{ flex: 1 }}>
                  <Text style={styles.name}>{c.name}</Text>
                  <Text style={styles.small}>
                    {fmtHM(c.start)}–{fmtHM(c.end)} · {b ? `${b.name} ${floorLabel(c.floor)}` : '건물 삭제됨'}
                  </Text>
                </View>
                <Pressable onPress={() => onChange(classes.filter((x) => x.id !== c.id))} hitSlop={8}>
                  <Text style={styles.remove}>✕</Text>
                </Pressable>
              </View>
              <View style={styles.earlyRow}>
                <Text style={[styles.small, { flex: 1 }, c.earlyMin ? styles.earlyOn : null]}>
                  {c.earlyMin ? `실제로는 ${fmtHM(effEnd(c))}에 끝나요 (${c.earlyMin}분 일찍)` : '보통 시간표대로 끝나요'}
                </Text>
                {[0, 15, 30].map((m) => (
                  <Pressable
                    key={m}
                    onPress={() => setEarly(c.id, m)}
                    style={[styles.earlyChip, (c.earlyMin ?? 0) === m && styles.on]}
                  >
                    <Text style={[styles.earlyText, (c.earlyMin ?? 0) === m && styles.onText]}>
                      {m === 0 ? '정시' : `−${m}분`}
                    </Text>
                  </Pressable>
                ))}
              </View>
            </View>
          );
        })
      )}

      <View style={styles.form}>
        <Text style={styles.formTitle}>수업 추가</Text>
        <TextInput
          style={styles.input}
          value={name}
          onChangeText={setName}
          placeholder="수업 이름"
          placeholderTextColor={C.gray}
        />

        <View style={styles.days}>
          {DAYS.slice(0, 6).map((d, i) => (
            <Pressable key={d} onPress={() => setDay(i)} style={[styles.dayChip, day === i && styles.on]}>
              <Text style={[styles.dayText, day === i && styles.onText]}>{d}</Text>
            </Pressable>
          ))}
        </View>

        <View style={styles.times}>
          <TimeField
            placeholder="시작 시간"
            value={start}
            onChange={setStart}
            onPress={() => toggleWheel('start')}
            active={wheel === 'start'}
          />
          <Text style={styles.small}>~</Text>
          <TimeField
            placeholder="종료 시간"
            value={end}
            onChange={setEnd}
            onPress={() => toggleWheel('end')}
            active={wheel === 'end'}
          />
        </View>
        {wheel && !isWeb && (
          <View style={styles.wheelBox}>
            <TimeWheel
              value={wheel === 'start' ? start ?? 9 * 60 : end ?? 9 * 60}
              onChange={wheel === 'start' ? setStart : setEnd}
              onClose={() => setWheel(null)}
            />
            <Pressable onPress={() => setWheel(null)} style={styles.wheelDone} hitSlop={6}>
              <Text style={styles.wheelDoneText}>완료</Text>
            </Pressable>
          </View>
        )}

        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.bChips}>
          {places.map((b) => (
            <Pressable
              key={b.id}
              onPress={() => {
                setBuildingId(b.id);
                setFloor(b.exitFloor ?? 1);
              }}
              style={[styles.bChip, buildingId === b.id && styles.on]}
            >
              <Text style={[styles.dayText, buildingId === b.id && styles.onText]}>{b.name}</Text>
            </Pressable>
          ))}
        </ScrollView>

        <View style={styles.floorRow}>
          <Text style={[styles.small, { flex: 1 }]}>강의실 층</Text>
          <Pressable style={styles.stepBtn} onPress={() => setFloor((f) => Math.max(-2, f - 1))} hitSlop={6}>
            <Text style={styles.stepText}>−</Text>
          </Pressable>
          <Text style={styles.floorVal}>{floorLabel(floor)}</Text>
          <Pressable style={styles.stepBtn} onPress={() => setFloor((f) => Math.min(20, f + 1))} hitSlop={6}>
            <Text style={styles.stepText}>+</Text>
          </Pressable>
        </View>

        <Pressable style={styles.addBtn} onPress={add}>
          <Text style={styles.addText}>추가</Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  small: { fontSize: 13, color: C.sub, marginTop: 2, lineHeight: 18 },
  rowWrap: { paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: C.line },
  rowTop: { flexDirection: 'row', alignItems: 'center' },
  earlyRow: { flexDirection: 'row', alignItems: 'center', gap: 5, marginTop: 6, paddingLeft: 28 },
  earlyOn: { color: C.purple, fontWeight: '600' },
  earlyChip: { paddingHorizontal: 9, paddingVertical: 4, borderRadius: 10, backgroundColor: C.bg },
  earlyText: { fontSize: 12, color: C.text },
  day: { width: 28, fontSize: 15, fontWeight: '700', color: C.purple },
  name: { fontSize: 15, fontWeight: '600', color: C.text },
  remove: { color: C.gray, fontSize: 16, paddingLeft: 10 },
  form: { marginTop: 14, padding: 12, backgroundColor: C.bg, borderRadius: 12, gap: 10 },
  formTitle: { fontSize: 14, fontWeight: '600', color: C.text },
  input: {
    backgroundColor: C.bg,
    borderWidth: 1,
    borderColor: C.line,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 15,
    color: C.text,
  },
  days: { flexDirection: 'row', gap: 6 },
  dayChip: { flex: 1, alignItems: 'center', paddingVertical: 8, borderRadius: 10, backgroundColor: C.card },
  dayText: { color: C.text, fontSize: 14 },
  on: { backgroundColor: C.text },
  onText: { color: C.bg, fontWeight: '600' }, // 밝은 칩(C.text) 위 글씨
  times: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  wheelBox: { backgroundColor: C.card, borderRadius: 12, overflow: 'hidden' },
  wheelDone: { alignSelf: 'flex-end', paddingHorizontal: 16, paddingVertical: 10 },
  wheelDoneText: { color: C.blue, fontWeight: '700', fontSize: 15 },
  bChips: { gap: 6 },
  bChip: { paddingHorizontal: 12, paddingVertical: 8, borderRadius: 16, backgroundColor: C.card },
  floorRow: { flexDirection: 'row', alignItems: 'center' },
  stepBtn: { width: 30, height: 30, borderRadius: 15, backgroundColor: C.card, alignItems: 'center', justifyContent: 'center' },
  stepText: { fontSize: 17, color: C.blue, fontWeight: '600' },
  floorVal: { minWidth: 48, textAlign: 'center', fontSize: 15, fontWeight: '600', color: C.text },
  addBtn: { backgroundColor: C.blue, borderRadius: 10, paddingVertical: 11, alignItems: 'center' },
  addText: { color: '#fff', fontWeight: '700', fontSize: 15 },
});
