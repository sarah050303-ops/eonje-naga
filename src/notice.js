// 확인 버튼 하나짜리 안내 창. RN의 Alert.alert는 웹에서 아무것도 안 띄워서(12/1 확인) 웹은 브라우저 alert로 보여요.
import { Alert, Platform } from 'react-native';

export function notice(title, msg) {
  if (Platform.OS === 'web') window.alert(msg ? `${title}\n${msg}` : title);
  else Alert.alert(title, msg);
}

// 권한을 거부했을 때 어디서 다시 켜는지: 웹은 브라우저, 앱은 아이폰 설정 앱
export const permHelp = (what) =>
  Platform.OS === 'web'
    ? `브라우저 주소창 왼쪽의 자물쇠(사이트 설정)를 눌러 ${what} 권한을 허용해 주세요.`
    : `설정 앱에서 Expo Go의 ${what} 권한을 허용해 주세요.`;
