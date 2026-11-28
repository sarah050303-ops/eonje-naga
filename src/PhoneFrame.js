// 웹(노트북 브라우저)에서 휴대폰용 화면이 가로로 늘어나지 않게, 가운데 휴대폰 폭으로만 보여줘요.
// 양옆은 더 어두운 바탕. 휴대폰(앱·좁은 브라우저)에선 아무것도 안 바뀌어요.
// 메인 화면(App.js)과 웹에서 화면 전체를 덮는 팝업(Modal) 안쪽에 씌워요 — 웹 Modal은 앱 바깥에 따로 그려져서요.
import { Platform, View, StyleSheet } from 'react-native';

export const PHONE_MAX_W = 430;

export default function PhoneFrame({ children }) {
  if (Platform.OS !== 'web') return children;
  return (
    <View style={styles.outer}>
      <View style={styles.inner}>{children}</View>
    </View>
  );
}

const styles = StyleSheet.create({
  outer: { flex: 1, backgroundColor: '#050505', alignItems: 'center' },
  inner: {
    flex: 1,
    width: '100%',
    maxWidth: PHONE_MAX_W,
    overflow: 'hidden',
    borderLeftWidth: StyleSheet.hairlineWidth,
    borderRightWidth: StyleSheet.hairlineWidth,
    borderColor: '#2C2C2E',
  },
});
