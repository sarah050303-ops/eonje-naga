// 걷는 시간 검증 기록 (12/1): '정류장까지 실제로 걸어서 맞추기'를 할 때마다
// 앱이 계산한 시간과 실제로 걸린 시간을 나란히 남겨서 표로 보여줘요 (앱 계산이 맞는지 확인용).
//   계산(보정 전): 거리·언덕·걸음 속도만으로 낸 모델 값 — 앱 계산이 맞는지는 이걸로 봐요
//   화면 값: 그때 앱 화면에 보이던 값 (이전에 걸어서 맞춘 보정이 들어가 있으면 다를 수 있어요)
import { View, Pressable, StyleSheet } from 'react-native';
import { Text } from './AppText';
import { C } from './theme';

const mmss = (s) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`;
const diff = (s) => (s === 0 ? '±0초' : `${s > 0 ? '+' : '−'}${Math.abs(s) >= 60 ? mmss(Math.abs(s)) : `${Math.abs(s)}초`}`);
const day = (ms) => {
  const d = new Date(ms);
  return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};

/** 새 기록의 id와 잰 시각 (버튼을 눌러 잰 뒤에 부르는 함수라 화면 그리는 중엔 안 불려요) */
export const walkCheckStamp = () => {
  const at = Date.now();
  return { id: `w${at}`, at };
};

export default function WalkChecks({ checks, onRemove }) {
  const list = [...(checks ?? [])].reverse();
  const withPred = list.filter((c) => c.predSecs != null);
  const errs = withPred.map((c) => c.actualSecs - c.predSecs);
  const meanAbs = errs.length ? Math.round(errs.reduce((a, e) => a + Math.abs(e), 0) / errs.length) : null;
  const pct = errs.length
    ? Math.round((withPred.reduce((a, c) => a + Math.abs(c.actualSecs - c.predSecs) / c.actualSecs, 0) / withPred.length) * 100)
    : null;

  return (
    <View style={styles.card}>
      {!list.length ? (
        <Text style={styles.small}>
          위 ‘정류장까지 실제로 걸어서 맞추기’를 하면 앱이 계산한 시간과 실제로 걸린 시간이 여기에 쌓여요.{'\n'}건물 3~5곳에서 한 번씩 걸어 보면 계산이 얼마나 맞는지 볼 수 있어요.
        </Text>
      ) : (
        <>
          {meanAbs != null && (
            <Text style={styles.sum}>
              {withPred.length}번 걸음 · 평균 오차 {meanAbs}초 ({pct}%)
            </Text>
          )}
          <View style={[styles.row, styles.headRow]}>
            <Text style={[styles.cell, styles.where, styles.head]}>건물 → 정류장</Text>
            <Text style={[styles.cell, styles.head]}>계산</Text>
            <Text style={[styles.cell, styles.head]}>실제</Text>
            <Text style={[styles.cell, styles.head]}>오차</Text>
            <View style={styles.x} />
          </View>
          {list.map((c) => {
            const e = c.predSecs != null ? c.actualSecs - c.predSecs : null;
            return (
              <View key={c.id} style={styles.row}>
                <View style={[styles.cell, styles.where]}>
                  <Text style={styles.name} numberOfLines={2}>
                    {c.building} → {c.stop}
                  </Text>
                  <Text style={styles.meta}>
                    {day(c.at)}
                    {c.auto ? ' · 자동 도착' : ' · 직접 끝냄'}
                    {c.shownSecs != null && c.shownSecs !== c.predSecs ? ` · 화면 ${mmss(c.shownSecs)}` : ''}
                  </Text>
                </View>
                <Text style={styles.cell}>{c.predSecs != null ? mmss(c.predSecs) : '–'}</Text>
                <Text style={styles.cell}>{mmss(c.actualSecs)}</Text>
                <Text style={[styles.cell, e != null && Math.abs(e) > 60 && { color: C.orange }]}>{e != null ? diff(e) : '–'}</Text>
                <Pressable onPress={() => onRemove(c.id)} hitSlop={8} style={styles.x}>
                  <Text style={styles.xText}>✕</Text>
                </Pressable>
              </View>
            );
          })}
          <Text style={styles.note}>
            계산 = 거리·언덕·내 걸음 속도로 낸 값(걸어서 맞춘 보정 전). 오차 + 는 실제가 더 오래 걸렸다는 뜻이에요. 잘못 잰 기록은 ✕로 지워요.
          </Text>
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { backgroundColor: C.card, borderRadius: 14, padding: 14 },
  small: { fontSize: 13, color: C.sub, lineHeight: 18 },
  sum: { fontSize: 15, fontWeight: '700', color: C.text, marginBottom: 8 },
  row: { flexDirection: 'row', alignItems: 'center', paddingVertical: 8, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.line ?? '#333' },
  headRow: { borderTopWidth: 0, paddingVertical: 4 },
  head: { fontSize: 12, color: C.gray },
  cell: { width: 52, fontSize: 13, color: C.text, textAlign: 'right' },
  where: { flex: 1, width: undefined, textAlign: 'left' },
  name: { fontSize: 13, color: C.text },
  meta: { fontSize: 11, color: C.gray, marginTop: 2 },
  x: { width: 26, alignItems: 'flex-end' },
  xText: { fontSize: 12, color: C.gray },
  note: { fontSize: 11.5, color: C.gray, marginTop: 8, lineHeight: 16 },
});
