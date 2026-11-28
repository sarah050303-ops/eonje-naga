import { createElement } from 'react';
import { Pressable, Platform, StyleSheet } from 'react-native';
import { Text } from './AppText';
import DateTimePicker from '@react-native-community/datetimepicker';
import { fmtHM } from './timetable';
import { C } from './theme';

export const MINUTE_STEP = 5;
export const isWeb = Platform.OS === 'web';

const toDate = (mins) => new Date(2020, 0, 1, Math.floor(mins / 60), mins % 60);
const toMins = (d) => d.getHours() * 60 + d.getMinutes();
export const snap = (mins) => Math.round(mins / MINUTE_STEP) * MINUTE_STEP;

/** 칸에 보여줄 때: 13:30 → '오후 1:30' */
function korean(mins) {
  const h = Math.floor(mins / 60);
  const m = String(mins % 60).padStart(2, '0');
  return `${h < 12 ? '오전' : '오후'} ${h % 12 === 0 ? 12 : h % 12}:${m}`;
}

/**
 * 시간 입력 칸.
 * - 아이폰/안드로이드: 누르면 onPress → 부모가 아래에 <TimeWheel>을 펼쳐요
 * - 웹: 브라우저 기본 시간 선택 칸 (datetimepicker가 웹을 지원하지 않아서)
 * value: 자정부터 분 (없으면 null)
 */
export function TimeField({ placeholder, value, onChange, onPress, active }) {
  if (isWeb) {
    return createElement('input', {
      type: 'time',
      step: MINUTE_STEP * 60,
      value: value == null ? '' : fmtHM(value),
      onChange: (e) => {
        const [h, m] = String(e.target.value).split(':').map(Number);
        onChange(Number.isFinite(h) && Number.isFinite(m) ? h * 60 + m : null);
      },
      'aria-label': placeholder,
      style: {
        flex: 1,
        minWidth: 0,
        backgroundColor: C.card,
        border: 'none',
        borderRadius: 10,
        padding: '10px 12px',
        fontSize: 15,
        color: value == null ? C.gray : C.text,
        fontFamily: 'inherit',
        textAlign: 'center',
        colorScheme: 'dark', // 브라우저 시계 아이콘·선택 창도 어둡게
      },
    });
  }
  return (
    <Pressable onPress={onPress} style={[styles.field, active && styles.fieldOpen]}>
      <Text style={[styles.text, value == null && styles.placeholder]}>{value == null ? placeholder : korean(value)}</Text>
    </Pressable>
  );
}

/** 알람 앱 같은 휠. 한국어 설정이라 오전/오후가 왼쪽에 와요. 분은 5분 단위. */
export function TimeWheel({ value, onChange, onClose }) {
  return (
    <DateTimePicker
      value={toDate(value)}
      mode="time"
      display="spinner"
      locale="ko-KR"
      minuteInterval={MINUTE_STEP}
      themeVariant="dark"
      textColor={C.text}
      onChange={(event, date) => {
        if (Platform.OS === 'android') onClose(); // 안드로이드는 팝업이라 고르면 닫혀요
        if (event.type === 'dismissed' || !date) return;
        onChange(toMins(date));
      }}
      style={styles.wheel}
    />
  );
}

const styles = StyleSheet.create({
  field: {
    flex: 1,
    backgroundColor: C.card,
    borderRadius: 10,
    paddingVertical: 10,
    alignItems: 'center',
    borderWidth: 1.5,
    borderColor: 'transparent',
  },
  fieldOpen: { borderColor: C.blue },
  text: { fontSize: 15, color: C.text },
  placeholder: { color: C.gray },
  wheel: { height: 180, alignSelf: 'stretch' },
});
