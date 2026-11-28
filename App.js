import { StatusBar } from 'expo-status-bar';
import { View } from 'react-native';
import { useFonts } from 'expo-font';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import HomeScreen from './src/HomeScreen';
import { FONT_FILES } from './src/AppText';

export default function App() {
  // 앱 글꼴(Pretendard)을 먼저 불러와요. 앱 안 파일이라 금방 끝나요.
  // 실패하면(fontError) 기본 글꼴로라도 화면을 보여줘요
  const [fontsLoaded, fontError] = useFonts(FONT_FILES);
  if (!fontsLoaded && !fontError) return <View style={{ flex: 1, backgroundColor: '#141414' }} />;
  return (
    <SafeAreaProvider>
      <HomeScreen />
      <StatusBar style="light" />
    </SafeAreaProvider>
  );
}
