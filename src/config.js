// ─────────────────────────────────────────────────────────────
// TAGO 인증키는 앱에 넣지 않아요 (EXPO_PUBLIC_ 값은 누구나 볼 수 있는 앱 코드에 박혀요).
// 키는 Vercel 환경변수 TAGO_KEY 에만 두고, 앱은 중계 서버 주소만 알아요.
//   웹 배포본: vercel.json 빌드 명령이 /api/tago 로 정해 줘요
//   폰·로컬 개발: .env.local 에 EXPO_PUBLIC_TAGO_PROXY=https://<배포주소>/api/tago
// 주소가 없으면 데모 모드(가짜 버스 데이터)로 동작해요.
// ─────────────────────────────────────────────────────────────
export const TAGO_PROXY_URL = process.env.EXPO_PUBLIC_TAGO_PROXY ?? '';

export const CITY_CODE = '34010'; // 천안시
export const ROUTE_NO = '11'; // 추적할 버스 번호

export const REFRESH_SEC = 10; // 실시간 정보 새로고침 간격 (11/23: 20→10초, 카운트다운이 늦게 보이던 것 줄이기)
export const SEC_PER_STOP = 90; // 도착정보가 없을 때 정류장 1개당 추정 소요시간(초)
// 도착정보(TAGO)에 없는 버스를 위치 × SEC_PER_STOP으로 어림한 '추정' 버스를 보여줄지.
// 정확한 'N분'으로 보여주니 실제와 많이 어긋나서 한때 껐어요 (2026-11-22).
// 2026-11-23부터: 흐린 칸 1개에 5분 단위 범위로만 보여주고, 출발 시각·알림 계산에는 안 써요.
export const SHOW_ESTIMATED = true;
// 범위 폭: 계산값 × LOW ~ × HIGH. data/route-switch.csv(종점 이어 타기 기록)를 보고 조정하세요.
export const ESTIMATE_LOW = 0.8;
export const ESTIMATE_HIGH = 1.3;
// TAGO 도착 예측 '안전 쪽' 보정 (초): TAGO는 캠퍼스 정류장에서 버스가 실제보다 늦게 온다고 말하고, 흔들림도 커요.
// 사용자 원칙(11/26): "정류장에 일찍 가서 기다리는 건 괜찮지만 버스를 놓치면 안 된다."
// → 남은 시간에서 아래 값만큼 빼요. 값 = 11/23~26 서버 기록(GPS로 잡은 실제 도착 약 590건)에서
//   '보여준 도착 − 실제 도착'의 95% 지점 = 버스가 앱이 말한 것보다 일찍 오는 경우가 약 5%만 남게.
//   대가: 정류장에서 평균 1~5분 더 기다릴 수 있어요.
// [단국대학교|단국대입구][노선] = [0~1, 2~3, 4~6, 7정거장 이상 전]
//   7정거장 이상은 4~6과 같거나 작게 (먼 버스는 다른 버스 예측과 섞인 기록이 많고, 가까워지면 다시 계산돼요)
// 다시 재기: 서버에서 node tools/eta-fix.mjs data safe (95% 열)
// 11/29 다시 정함: 11/23~29 7일 치(주말 포함), 실제 도착은 '보간'(두 위치 사이를 이어 정류장에 들어온 순간)으로
//   예전 값(4일 치): 단국대학교 [90,340,450,430]/[70,140,280,280], 단국대입구 [190,290,530,520]/[200,250,320,320]
export const ETA_SAFE_SEC = {
  CAB285001478: { CAB285000006: [50, 310, 490, 490], CAB285000007: [50, 150, 290, 290] }, // 단국대학교: 두정우남행, 두정한성행
  CAB285071397: { CAB285000006: [180, 250, 590, 590], CAB285000007: [160, 250, 380, 380] }, // 단국대입구
};
// 구간 대표 정류장 수(1, 2.5, 5, 8) 사이는 선으로 이어요. 구간이 바뀔 때 숫자가 한 번에 몇 분씩 튀지 않게
//   (11/27 서버 기록: 늘어나는 점프 크기 중앙 174→147초, 놓칠 위험은 그대로)
const SAFE_AT = [1, 2.5, 5, 8];
export const etaSafeSec = (stopId, routeId, stopsAway) => {
  const row = ETA_SAFE_SEC[stopId]?.[routeId];
  if (!row) return 0;
  const sa = Number.isFinite(stopsAway) ? stopsAway : 99;
  if (sa <= SAFE_AT[0]) return row[0];
  if (sa >= SAFE_AT[3]) return row[3];
  const i = SAFE_AT.findIndex((x, k) => sa >= x && sa <= SAFE_AT[k + 1]);
  return Math.round(row[i] + ((row[i + 1] - row[i]) * (sa - SAFE_AT[i])) / (SAFE_AT[i + 1] - SAFE_AT[i]));
};
// TAGO 도착 정보가 빼먹은 버스를 버스 위치로 채워 넣을 때의 '안전한' 도착 시간 (초), 내 정류장까지 [1, 2, …, 6]정거장 전
// (11/29: 놓칠 뻔한 경우의 63%가 TAGO가 더 가까운 버스를 목록에서 빼먹은 경우였어요 — '5분인 줄 알았는데 2분')
// 값 = 11/23~29 기록에서 그 위치의 버스가 실제로 도착하기까지 걸린 시간 중 빠른 쪽 5% (tools/eta-fix.mjs perstop, 'A 위치')
//   위치 기록이 캠퍼스 3~4정거장 전까지라 그보다 먼 곳은 정거장당 30~60초씩 보수적으로 더했어요. 노선 전체 위치(route-pos.csv)가 쌓이면 다시 재요
// 이 정거장 수 안의 버스만 정식 안내(나갈 시간·알림)에 넣고, 더 먼 버스는 예전처럼 흐린 '추정' 칸으로 보여줘요
export const GPS_SAFE_SEC = {
  CAB285001478: [20, 110, 160, 190, 220, 270], // 단국대학교
  CAB285071397: [10, 100, 190, 245, 270, 300], // 단국대입구
};
export const gpsSafeSec = (stopId, stopsAway) => {
  if (!(stopsAway >= 1)) return null;
  const row = GPS_SAFE_SEC[stopId];
  if (row) return stopsAway <= row.length ? row[stopsAway - 1] : null;
  // 캠퍼스 밖 정류장: 기록이 없어서 정거장당 약 55초에서 35초를 뺀 보수적인 값 (6정거장까지만)
  return stopsAway <= 6 ? Math.max(0, 55 * stopsAway - 35) : null;
};
export const TURN_SEC = 180; // 종점에서 반대 방향으로 돌아 나오기까지 쉬는 시간(추정)
export const DETOUR_FACTOR = 1.3; // 직선거리 대비 실제 걷는 길 비율
export const SEC_PER_FLOOR = 20; // 계단 한 층 내려가는 시간(가정, 복도 시간은 따로 넣지 않음). 올라갈 땐 1.5배

// 혼잡 추정: 버스 GPS가 '앞 정류장(단국대학교)' 근처(DWELL_ZONE_M 안)에 머문 시간이 이보다 길면
// 사람이 많이 탄 것으로 봐요.
// 11/25 변경: 예전엔 TAGO 순번이 '단국대학교'로 찍혀 있던 시간을 썼는데, TAGO 순번은 한 정거장 늦게 바뀌어서
//   (버스가 단국대입구를 약 320m 지나서야 '단국대입구'로 바뀜) 입구까지 이동 + 입구 정차 시간이 섞였어요.
//   그 결과 입구에서 사람을 태운 버스가 오히려 '붐빔'으로 잡히고, 경고도 버스가 입구에 올 때쯤에야 떴어요.
// 90초는 임시값: 서버 GPS 기록(11/23~25, 30초 간격) 기준 단국대학교 방문 163회 중 상위 약 10~15%.
//   1주일 더 모은 뒤 tools/entrance-pass 분석으로 다시 정해요.
export const DWELL_CROWDED_SEC = 90;
export const DWELL_ZONE_M = 50; // 이 안에 들어오면 '정류장에 섰다'로 봐요
export const DWELL_ZONE_EXIT_M = 70; // 머무는 중엔 이보다 멀어져야 떠난 걸로 봐요 (GPS 흔들림에 측정이 끊기지 않게)
export const CROWD_MEMORY_MIN = 40; // 최근 몇 분 동안의 측정을 '요즘 붐빔' 판단에 쓸지

// 정체 감지: 버스 GPS가 25m 안에서 이 시간 이상 안 움직이면 안내.
// 보통 신호 대기는 2분 안쪽, 정류장 정차까지 더해도 3분을 넘기 어려워요.
export const STALL_MOVE_M = 25;
export const STALL_WARN_SEC = 240; // 4분: 길이 막힌 것 같아요
export const STALL_ALERT_SEC = 420; // 7분: 무슨 일이 생긴 것 같아요
