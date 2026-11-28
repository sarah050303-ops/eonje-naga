import { StatusBar } from 'expo-status-bar';
import { View, Platform } from 'react-native';
import { useFonts } from 'expo-font';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import HomeScreen from './src/HomeScreen';
import { FONT_FILES } from './src/AppText';
import PhoneFrame from './src/PhoneFrame';

// 웹: 브라우저 기본(밝은) 스크롤 바를 어두운 화면에 맞춰요 (11/28 설정 건물 목록 드래그 바)
if (Platform.OS === 'web' && typeof document !== 'undefined') {
  const css = document.createElement('style');
  css.textContent = `
    * { scrollbar-width: thin; scrollbar-color: #48484A transparent; }
    ::-webkit-scrollbar { width: 6px; height: 6px; }
    ::-webkit-scrollbar-track { background: transparent; }
    ::-webkit-scrollbar-thumb { background: #48484A; border-radius: 3px; }
  `;
  document.head.appendChild(css);
}

export default function App() {
  // 앱 글꼴(Pretendard)을 먼저 불러와요. 앱 안 파일이라 금방 끝나요.
  // 실패하면(fontError) 기본 글꼴로라도 화면을 보여줘요
  const [fontsLoaded, fontError] = useFonts(FONT_FILES);
  if (!fontsLoaded && !fontError) return <View style={{ flex: 1, backgroundColor: '#141414' }} />;
  return (
    <SafeAreaProvider>
      <PhoneFrame>
        <HomeScreen />
      </PhoneFrame>
      <StatusBar style="light" />
    </SafeAreaProvider>
  );
}
