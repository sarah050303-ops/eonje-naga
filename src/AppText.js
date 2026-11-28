// 앱 전체 글꼴: Pretendard (SIL Open Font License 1.1 — assets/fonts/Pretendard-LICENSE.txt)
// React Native는 '기본 글꼴'을 한 번에 바꾸는 방법이 없어서, 모든 화면이 react-native의 Text 대신 이 Text를 써요.
// 글꼴 파일은 굵기마다 따로라서, 스타일의 fontWeight를 보고 맞는 파일(fontFamily)을 골라 줘요.
// 위치·크기·배열은 그대로 — 글꼴만 바뀌어요.
import { createContext, useContext } from 'react';
import { Text as RNText, TextInput as RNTextInput, StyleSheet } from 'react-native';

// App.js에서 불러오는 이름과 같아야 해요
export const FONT_FILES = {
  'Pretendard-Regular': require('../assets/fonts/Pretendard-Regular.otf'),
  'Pretendard-SemiBold': require('../assets/fonts/Pretendard-SemiBold.otf'),
  'Pretendard-Bold': require('../assets/fonts/Pretendard-Bold.otf'),
  'Pretendard-ExtraBold': require('../assets/fonts/Pretendard-ExtraBold.otf'),
};

// 앱에서 쓰는 굵기: 400(기본)·600·700·800. 그 밖의 값은 가까운 쪽으로
const BY_WEIGHT = {
  100: 'Pretendard-Regular',
  200: 'Pretendard-Regular',
  300: 'Pretendard-Regular',
  400: 'Pretendard-Regular',
  normal: 'Pretendard-Regular',
  500: 'Pretendard-SemiBold',
  600: 'Pretendard-SemiBold',
  700: 'Pretendard-Bold',
  bold: 'Pretendard-Bold',
  800: 'Pretendard-ExtraBold',
  900: 'Pretendard-ExtraBold',
};

// 글자 안의 글자(<Text>…<Text style={굵게}>…</Text></Text>)는 굵기를 따로 안 정하면 바깥 글꼴을 그대로 이어받아요
const InText = createContext(false);

function fontStyle(style, nested) {
  const s = StyleSheet.flatten(style) ?? {};
  if (s.fontFamily) return null; // 직접 글꼴을 정한 곳은 그대로
  if (s.fontWeight == null) return nested ? null : { fontFamily: BY_WEIGHT[400] };
  // 굵기는 글꼴 파일이 이미 담고 있어서 fontWeight는 'normal'로 (iOS가 한 번 더 굵게 만들지 않게)
  return { fontFamily: BY_WEIGHT[String(s.fontWeight)] ?? BY_WEIGHT[400], fontWeight: 'normal' };
}

// 한 줄짜리 글자(numberOfLines=1)는 iOS가 줄 높이에 맞춰 잘라요. Pretendard는 기본 줄 높이가 낮아서
// 이모지(📍 등)나 받침 아래가 잘렸어요 → 줄 높이를 따로 안 정한 한 줄 글자는 글자 크기의 1.35배로
const SINGLE_LINE_HEIGHT = 1.35;

export function Text({ style, ...rest }) {
  const nested = useContext(InText);
  const f = fontStyle(style, nested);
  let fix = f;
  if (!nested && rest.numberOfLines === 1) {
    const s = StyleSheet.flatten(style) ?? {};
    if (s.lineHeight == null) fix = { ...f, lineHeight: Math.ceil((s.fontSize ?? 14) * SINGLE_LINE_HEIGHT) };
  }
  return (
    <InText.Provider value>
      <RNText {...rest} style={fix ? [style, fix] : style} />
    </InText.Provider>
  );
}

export function TextInput({ style, ...rest }) {
  const f = fontStyle(style, false);
  return <RNTextInput {...rest} style={f ? [style, f] : style} />;
}
