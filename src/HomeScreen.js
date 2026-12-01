import { useCallback, useEffect, useRef, useState } from 'react';
import { View, ScrollView, Pressable, RefreshControl, AppState, StyleSheet, ActivityIndicator, Modal, Animated, Platform, PanResponder, useWindowDimensions } from 'react-native';
import { Text } from './AppText';
import MiniSwitch from './MiniSwitch';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { getRoutes, getStops, getBusLocations, getStopArrivals, isDemo } from './api';
import { DEMO_ROUTE, DEMO_TARGET_ORD, DEMO_ALT_ORD, stops as demoStops, demoCrowdSeed } from './demo';
import { REFRESH_SEC, ROUTE_NO, SHOW_ESTIMATED, SEC_PER_FLOOR } from './config';
import { PHONE_MAX_W } from './PhoneFrame';
import { loadState, saveState } from './storage';
import { buildUpcomingAll, planFor, clockAfter, mmss, minLabel, estimateRangeLabel, runSecsFor } from './time';
import DepartureProgressBar, { RUN_RED, BAR_INSET } from './DepartureProgressBar';
import { getDepartureState } from './departureState';
import { walkEstimate, walkLabel, stairSecs, distanceM } from './walk';
import { currentClass, fmtHM, effEnd } from './timetable';
import { syncClassEndAlerts, updateClassEndAlert, cancelLeave, scheduleBusAlarm, cancelBusAlarm, ensurePermission, supported as notifySupported } from './notify';
import { permHelp } from './notice';
import { SCENES as REPLAY_SCENES, replayToken, startReplay, stopReplay, onReplayChange, replayScene, replayNow, replayWarmup, replayOffsetMs } from './replay';
import Svg, { Circle, Path } from 'react-native-svg';
import { getWalkSpeedKmh } from './walkSpeed';
import { useAutoWalkSpeed } from './useAutoWalkSpeed';
import { getElevations } from './elevation';
import { createTracker, updateTracker, crowdedInfo, dwellingNow, summary } from './crowd';
import { crowdForecast, forecastMessage, forecastSummary } from './crowdForecast';
import { createStallTracker, updateStall, stallInfo, stallMessage } from './stall';
import * as Haptics from 'expo-haptics';
import RouteStrip from './RouteStrip';
import CampusMap from './CampusMap';
import { CAMPUS_BUILDINGS, CAMPUS_STOPS } from './campus';
import Confetti from './Confetti';
import SettingsModal from './SettingsModal';
import BusTrackModal, { BusTrackIcon } from './BusTrackModal';
import { C } from './theme';

const STOP_KEYS = ['stop', 'altStop'];

export default function HomeScreen() {
  const insets = useSafeAreaInsets();
  const [state, setState] = useState(null);
  const [variants, setVariants] = useState([]); // 같은 번호의 노선들: [{ id, no, dest, label, stops, len }]
  // { upcoming, guesses, altUpcoming, locations, fetchedAt, goodAt, crowdTr, stallTr, key }
  //   key: 어느 노선·정류장·재생 장면의 정보인지. 정류장을 바꾸면 렌더에서 예전 정보를 안 써요 (liveKeyOf)
  const [liveData, setLive] = useState(null);
  const [error, setError] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const [ignoredClass, setIgnoredClass] = useState(null); // 수업 모드를 잠깐 끈 수업 id
  const [endedNow, setEndedNow] = useState(null); // 오늘 예정보다 일찍 끝난 수업 id
  const [celebrate, setCelebrate] = useState(null); // 꽃가루 효과 key
  const [stopSheet, setStopSheet] = useState(null); // 지도에서 누른 정류장 → 방향 고르기 창
  const [trackOpen, setTrackOpen] = useState(false); // '버스 보기' 지도

  // ── 시트: 반(지도 아래) ↔ 전체(화면 위까지) — 손잡이를 끌거나, 내용을 스크롤하면 올라와요 ──
  const win = useWindowDimensions();
  const [mapH, setMapH] = useState(0);
  const [sheetExpanded, setSheetExpanded] = useState(false);
  const sheetTop = insets.top + 6; // 다 올렸을 때 시트 위 끝
  const sheetH = win.height - sheetTop;
  // 반만 올렸을 때: 지도 아래 끝과 22px 겹치는 자리 (지도 높이를 재기 전엔 화면 60%)
  const sheetRange = Math.max(0, (mapH || win.height * 0.6) - 22 - sheetTop);
  const [sheetY] = useState(() => new Animated.Value(win.height));
  const sheetScroll = useRef(null);
  const sheetCtl = useRef({ range: 0, expanded: false, start: 0, dragging: false, snap: null });
  // 손잡이 끌기: 처음 한 번 만들고, 최신 값은 sheetCtl로 읽어요 (그리는 중엔 안 읽음 → 이 줄만 lint 예외)
  // eslint-disable-next-line react-hooks/refs
  const [sheetPan] = useState(() => {
    const ctl = sheetCtl;
    const snap = (expand) => {
      ctl.current.expanded = expand;
      setSheetExpanded(expand);
      if (!expand) sheetScroll.current?.scrollTo({ y: 0, animated: false });
      Animated.spring(sheetY, { toValue: expand ? 0 : ctl.current.range, useNativeDriver: true, damping: 26, stiffness: 240, mass: 0.9 }).start();
    };
    ctl.current.snap = snap;
    const drag = {
      onPanResponderGrant: () => {
        ctl.current.dragging = true;
        ctl.current.start = ctl.current.expanded ? 0 : ctl.current.range;
      },
      onPanResponderMove: (_, g) => {
        sheetY.setValue(Math.max(0, Math.min(ctl.current.range, ctl.current.start + g.dy)));
      },
      onPanResponderRelease: (_, g) => {
        ctl.current.dragging = false;
        if (Math.abs(g.dy) < 4 && Math.abs(g.vy) < 0.1) return snap(!ctl.current.expanded); // 손잡이 톡 = 올리기/내리기
        const pos = ctl.current.start + g.dy;
        snap(g.vy < -0.4 ? true : g.vy > 0.4 ? false : pos < ctl.current.range / 2); // 빠르게 밀면 그 방향, 아니면 가까운 쪽
      },
      onPanResponderTerminate: () => {
        ctl.current.dragging = false;
        snap(ctl.current.expanded);
      },
    };
    return {
      // 손잡이: 톡 누르거나 끌기
      grab: PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: (_, g) => Math.abs(g.dy) > 3,
        ...drag,
      }),
      // 11/28 웹: 마우스로는 내용을 끌어도 스크롤이 안 돼서, 손가락처럼 '끄는 대로' 움직이게 해요 (사용자: 올리면 올라가고 내리면 내려가게)
      //   반: 끄는 대로 시트가 오르내려요
      //   전체: 끄는 대로 내용이 스크롤되고, 맨 위를 지나 더 내리면 시트가 내려가요
      //   누르기·휠 스크롤은 그대로 (조금 움직인 뒤에만 잡아요)
      body: PanResponder.create({
        onMoveShouldSetPanResponderCapture: (_, g) =>
          Platform.OS === 'web' && Math.abs(g.dy) >= 8 && Math.abs(g.dy) >= Math.abs(g.dx) * 1.5,
        onPanResponderGrant: () => {
          ctl.current.dragging = true;
          ctl.current.start = ctl.current.expanded ? 0 : ctl.current.range;
          ctl.current.scrollStart = ctl.current.expanded ? ctl.current.scrollY ?? 0 : 0;
          ctl.current.pull = 0; // 전체일 때 맨 위를 지나 더 끌어내린 만큼
        },
        onPanResponderMove: (_, g) => {
          if (!ctl.current.expanded) {
            sheetY.setValue(Math.max(0, Math.min(ctl.current.range, ctl.current.start + g.dy)));
            return;
          }
          const y = ctl.current.scrollStart - g.dy;
          if (y >= 0) {
            ctl.current.pull = 0;
            sheetY.setValue(0);
            sheetScroll.current?.scrollTo({ y, animated: false });
          } else {
            ctl.current.pull = -y;
            sheetScroll.current?.scrollTo({ y: 0, animated: false });
            sheetY.setValue(Math.min(ctl.current.range, -y));
          }
        },
        onPanResponderRelease: (_, g) => {
          ctl.current.dragging = false;
          if (!ctl.current.expanded) {
            const pos = ctl.current.start + g.dy;
            return snap(g.vy < -0.4 ? true : g.vy > 0.4 ? false : pos < ctl.current.range / 2);
          }
          // 전체: 맨 위를 지나 끌어내렸을 때만 시트를 접을지 정해요 (내용만 스크롤했으면 그대로)
          if (ctl.current.pull > 0) snap(!(g.vy > 0.4 || ctl.current.pull > ctl.current.range / 3));
        },
        onPanResponderTerminate: () => {
          ctl.current.dragging = false;
          snap(ctl.current.expanded);
        },
      }),
    };
  });
  // 지도 높이·화면 크기가 정해지면 시트를 제자리에
  useEffect(() => {
    sheetCtl.current.range = sheetRange;
    if (!sheetCtl.current.dragging) sheetY.setValue(sheetCtl.current.expanded ? 0 : sheetRange);
  }, [sheetRange, sheetY]);
  // 반일 때 내용을 위로 스크롤하면 시트가 올라오고, 전체일 때 맨 위에서 아래로 당기면 내려가요
  // 11/28 웹: 마우스 휠로도 시트가 오르내려요 (사용자: 클릭도 되고 휠도 되게)
  //   반: 휠을 아래로 굴리면 펼쳐요 / 전체: 내용이 맨 위인데 휠을 위로 더 굴리면 접어요
  //   스크롤하다 맨 위에 닿은 그 휠로는 안 접혀요 (마지막 스크롤 뒤 0.3초 쉬고 다시 굴려야)
  const sheetBox = useRef(null);
  const stateReady = !!state; // 저장된 설정을 불러오기 전엔 로딩 화면이라 시트가 없어요 → 불러온 뒤에 붙여요
  useEffect(() => {
    const el = sheetBox.current;
    if (Platform.OS !== 'web' || !el?.addEventListener) return undefined;
    let lockUntil = 0;
    const onWheel = (e) => {
      const ctl = sheetCtl.current;
      if (!ctl.expanded) e.preventDefault(); // 반일 땐 내용 대신 시트가 움직여요
      if (Date.now() < lockUntil || ctl.dragging) return;
      if (!ctl.expanded && e.deltaY > 4) {
        lockUntil = Date.now() + 500;
        ctl.snap?.(true);
      } else if (ctl.expanded && e.deltaY < -4 && (ctl.scrollY ?? 0) <= 0 && Date.now() - (ctl.scrollAt ?? 0) > 300) {
        lockUntil = Date.now() + 500;
        ctl.snap?.(false);
      }
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [stateReady]);
  const onSheetScroll = (e) => {
    sheetCtl.current.scrollY = e.nativeEvent.contentOffset.y; // 웹 마우스 끌기·휠: 맨 위인지 알려고
    sheetCtl.current.scrollAt = Date.now();
    if (!sheetCtl.current.expanded && e.nativeEvent.contentOffset.y > 24) sheetCtl.current.snap?.(true);
  };
  const onSheetDragEnd = (e) => {
    if (sheetCtl.current.expanded && e.nativeEvent.contentOffset.y < -60) sheetCtl.current.snap?.(false);
  };
  const [variantsTry, setVariantsTry] = useState(0); // 노선/정류장 목록 다시 받기
  // 12/1: 처음 열 때 인터넷이 끊겨 노선 목록부터 못 받으면, 불러오는 중만 돌지 않고 끊겼다고 알려요
  const [routesFailed, setRoutesFailed] = useState(false);
  const [pick, setPick] = useState(null); // '다가오는 버스'에서 직접 고른 버스 { key, until }
  const [follow, setFollow] = useState(null); // 메인 카드에 떠 있던(탈 수 있던) 버스 key → 놓침이 돼도 도착할 때까지 유지
  const [toast, setToast] = useState(null); // 잠깐 떴다 사라지는 안내 { text, id }
  const [floorOpen, setFloorOpen] = useState(false); // 지도 칩을 눌러 층 선택 펼침 (화면 전용)
  const [warnOpen, setWarnOpen] = useState({}); // 경고 상자 펼침 { stall, crowd } (화면 전용)
  const lastLocs = useRef({}); // 노선별 마지막으로 받은 버스 위치 (한쪽만 실패할 때 대신 써요)
  const lastArr = useRef({}); // 정류장별 마지막으로 받은 도착 정보 (TAGO가 잠깐 실패하거나 빈 값을 줄 때 대신 써요)
  const lastGood = useRef(0); // 모든 요청이 실제로 성공한 마지막 시각 (직전 값으로 메운 건 빼고)
  const busy = useRef(false);
  const tracker = useRef(createTracker());
  const stallTracker = useRef(createStallTracker());
  const anchors = useRef(new Map()); // 버스별 도착 시간 값이 마지막으로 바뀐 시각

  // 예전 자동 '지금 나가세요' 알림(설정 스위치)은 없앴어요. 이전 버전이 예약해 둔 게 남아 있으면 지워요.
  useEffect(() => {
    cancelLeave().catch(() => {});
  }, []);

  // ── 시간표 → 수업이 끝나는 시각마다 '수업 끝' 알림 (앞으로 2주치, 앱을 열 때마다 다시 채워요)
  //    시간표 스위치나 알림 스위치를 끄면 예약된 알림도 모두 취소 ──
  useEffect(() => {
    if (!state) return;
    const on = state.useTimetable !== false && state.notify.classReminder;
    syncClassEndAlerts(state.classes, on).catch(() => {});
  }, [JSON.stringify(state?.classes), state?.useTimetable, state?.notify?.classReminder]);

  // ── 저장된 설정 불러오기 ──
  useEffect(() => {
    loadState().then((s) => {
      // 웹 주소에 ?replay=crowd 처럼 붙이면 바로 그 장면을 틀어요 (링크 하나로 장면을 바로 보여주려고)
      const urlScene = Platform.OS === 'web' ? REPLAY_SCENES.find((x) => x.id === new URLSearchParams(window.location.search).get('replay')) : null;
      if (urlScene && !isDemo) {
        s = { ...s, ...replayStopPatch(s, [], urlScene) };
        startReplay(urlScene.id);
      }
      if (isDemo) {
        const keepElev = (saved, demoStop) => ({ ...demoStop, elev: saved?.id === demoStop.id ? saved.elev : undefined });
        const stop = demoStops.find((x) => x.id === s.stop?.id) ?? demoStops[DEMO_TARGET_ORD - 1];
        let altStop = null;
        if (s.altStop !== null) {
          altStop = demoStops.find((x) => x.id === s.altStop?.id) ?? demoStops[DEMO_ALT_ORD - 1];
        }
        s = {
          ...s,
          route: DEMO_ROUTE,
          stop: keepElev(s.stop, stop),
          altStop: altStop && keepElev(s.altStop, altStop),
        };
      }
      // 위치를 저장 안 한 건물이라도 지도에 있는 건물이면 지도 좌표를 넣어요.
      // (좌표가 없으면 두 정류장 모두 '직접 입력한 도보 시간' 하나로 계산돼서 거리 차이가 반영 안 돼요)
      const missing = s.buildings.filter((b) => !Number.isFinite(b.lat) && CAMPUS_BUILDINGS.some((c) => c.name === b.name));
      if (missing.length) {
        s = {
          ...s,
          buildings: s.buildings.map((b) => {
            const c = !Number.isFinite(b.lat) && CAMPUS_BUILDINGS.find((x) => x.name === b.name);
            return c ? { ...b, lat: c.lat, lng: c.lng, elev: undefined } : b;
          }),
        };
        saveState(s);
        const ids = missing.map((b) => b.id);
        getElevations(s.buildings.filter((b) => ids.includes(b.id)))
          .then((elevs) =>
            setState((prev) => {
              const next = { ...prev, buildings: prev.buildings.map((b) => (ids.includes(b.id) ? { ...b, elev: elevs[ids.indexOf(b.id)] } : b)) };
              saveState(next);
              return next;
            })
          )
          .catch(() => {}); // 실패하면 평지로 계산
      }
      setState(s);
      // 처음 온 사람(정류장 없음)도 설정을 자동으로 열지 않아요 — 홈 화면이 '지도에서 정류장을 눌러 주세요'로 안내해요
      // (11/23: QR로 들어온 체험자가 모두 설정 화면부터 보던 문제)
    });
  }, []);

  // patch는 객체, 또는 최신 상태를 받아 객체를 돌려주는 함수 (비동기로 늦게 채우는 값이 예전 상태로 덮어쓰지 않게)
  const update = useCallback((patch) => {
    setState((prev) => {
      const next = { ...prev, ...(typeof patch === 'function' ? patch(prev) : patch) };
      saveState(next);
      return next;
    });
  }, []);

  // ── 평소 걸음으로 걸음 속도 자동 맞추기 (iPhone) ──
  const commit = useCallback((fn) => {
    setState((prev) => {
      const next = fn(prev);
      if (next !== prev) saveState(next);
      return next;
    });
  }, []);
  useAutoWalkSpeed(state, commit);

  // ── 같은 번호의 노선들(11번: 두정우남행 / 두정한성행)과 각 정류장 목록 ──
  // 처음 쓰는 사람은 저장된 노선(route)이 없어요. 그래도 기본 번호(ROUTE_NO)로 목록을 받아와야
  // 지도에서 정류장 → 방향을 고를 수 있어요 (route는 그 방향 선택에서 variants[0]으로 정해져요).
  const loaded = !!state;
  useEffect(() => {
    if (!loaded) return;
    let alive = true;
    let retry;
    (async () => {
      let routes;
      let failed = false;
      try {
        routes = await getRoutes(state.route?.no ?? ROUTE_NO);
        if (!routes.length) failed = true;
      } catch {
        routes = [];
        failed = true;
      }
      if (state.route && !routes.some((r) => r.id === state.route.id)) routes = [state.route, ...routes];
      const list = await Promise.all(
        routes.map(async (r) => {
          const stops = await getStops(r.id).catch(() => []);
          return { ...r, dest: r.dest ?? r.label, stops, len: stops.length ? Math.max(...stops.map((s) => s.ord)) : 0 };
        })
      );
      if (!alive) return;
      if (list.some((v) => !v.stops.length)) failed = true;
      // 이번에 정류장 목록이 비어 온 노선은 예전에 받아 둔 걸 그대로 써요
      setVariants((prev) => {
        const ids = new Set(list.map((v) => v.id));
        const merged = list.map((v) => (v.stops.length ? v : prev.find((p) => p.id === v.id))).filter(Boolean);
        const kept = prev.filter((p) => !ids.has(p.id) && failed); // 노선 목록 자체가 실패했을 때
        const next = [...merged, ...kept];
        const same =
          next.length === prev.length && next.every((v, i) => v.id === prev[i].id && v.stops.length === prev[i].stops.length);
        return same ? prev : next;
      });
      // 예전에 저장한 정류장에 좌표가 없으면 받은 정류장 목록에서 채워 넣기
      const allStops = list.flatMap((v) => v.stops);
      commit((prev) => {
        let next = prev;
        for (const key of STOP_KEYS) {
          const st = prev[key];
          if (!st || Number.isFinite(st.lat)) continue;
          const found = allStops.find((x) => x.id === st.id);
          if (found && Number.isFinite(found.lat)) next = { ...next, [key]: { ...st, lat: found.lat, lng: found.lng } };
        }
        return next;
      });
      // 응답이 비어 왔으면 잠시 뒤 다시 받아와요 (예전엔 앱을 다시 열 때까지 그 방향이 사라졌어요)
      setRoutesFailed(failed && !list.some((v) => v.stops.length));
      if (failed) retry = setTimeout(() => setVariantsTry((n) => n + 1), REFRESH_SEC * 1000);
    })();
    return () => {
      alive = false;
      clearTimeout(retry);
    };
  }, [loaded, state?.route?.id, state?.route?.no, variantsTry]);


  // ── 정류장 고도 (언덕 계산용) ──
  useEffect(() => {
    if (!state) return;
    for (const key of STOP_KEYS) {
      const s = state[key];
      if (!s || !Number.isFinite(s.lat) || s.elev !== undefined) continue;
      getElevations([s])
        .then(([elev]) =>
          setState((prev) => {
            if (prev[key]?.id !== s.id) return prev;
            const next = { ...prev, [key]: { ...prev[key], elev } };
            saveState(next);
            return next;
          })
        )
        .catch(() => {}); // 실패하면 평지로 계산하고 다음 실행 때 다시 시도
    }
  }, [state?.stop?.id, state?.stop?.lat, state?.stop?.elev, state?.altStop?.id, state?.altStop?.lat, state?.altStop?.elev]);

  // ── 정류장이 바뀌면 혼잡 측정 초기화 ──
  useEffect(() => {
    tracker.current = createTracker(isDemo ? demoCrowdSeed() : []);
  }, [state?.route?.id, state?.altStop?.id]);
  useEffect(() => {
    stallTracker.current = createStallTracker();
  }, [state?.route?.id]);

  // ── 실시간 정보 ──
  // 버스 위치에 '어느 방향인지, 그 노선에서 내 정류장·비교 정류장이 몇 번째인지'를 붙여요 (실시간·기록 재생 같이 써요)
  const tagBus = (v, b) => {
    const ordIn = (id) => (id ? v.stops.find((s) => s.id === id)?.ord ?? null : null);
    return { ...b, routeId: v.id, dest: v.dest, lastOrd: v.len, myOrd: ordIn(state?.stop?.id), altOrd: ordIn(state?.altStop?.id) };
  };
  const refresh = useCallback(async () => {
    if (!state?.route || !state?.stop || !variants.length || busy.current) return;
    busy.current = true;
    const alt = state.altStop;
    // 12/1: 요청이 실패해서 직전 값으로 메운 경우를 따로 세요. 전에는 메운 값에도 '방금 갱신'으로 찍혀서
    //   인터넷이 끊겨도 2분 동안 "3초 전"으로 보였어요 → 진짜로 받은 시각(goodAt)으로 갱신 시각·끊김 경고를 보여요
    let failed = false;
    // 도착 정보: TAGO는 접속이 몰리면 가끔 "가용한 세션이 존재하지 않습니다"로 거절하거나 빈 값을 줘요
    // (11/23~26 서버 기록: 조회의 약 3~6%, 보통 25~50초 뒤 같은 값으로 돌아옴).
    // 그때 '버스 없음'으로 깜빡이지 않게 직전 값을 최대 ARR_HOLD_MS까지 그대로 써요 — 같은 값이라 카운트다운은 이어져요
    const arrivalsWithHold = (stopId) =>
      getStopArrivals(stopId)
        .then((list) => {
          if (list.length) {
            lastArr.current[stopId] = { list, at: Date.now() };
            return list;
          }
          const prev = lastArr.current[stopId];
          return prev && Date.now() - prev.at < ARR_HOLD_MS ? prev.list : list;
        })
        .catch(() => {
          failed = true;
          const prev = lastArr.current[stopId];
          return prev && Date.now() - prev.at < ARR_HOLD_MS ? prev.list : [];
        });
    try {
      const [locLists, arrivals, altArrivals] = await Promise.all([
        // 한 방향만 실패하면 그 방향은 직전 위치(2분 이내)를 쓰고, 다른 방향은 그대로 보여줘요
        Promise.all(
          variants.map((v) =>
            getBusLocations(v.id)
              .then((list) => {
                lastLocs.current[v.id] = { list, at: Date.now() };
                return list;
              })
              .catch((e) => {
                failed = true;
                const prev = lastLocs.current[v.id];
                if (prev && Date.now() - prev.at < 120000) return prev.list;
                if (variants.length === 1) throw e;
                return null;
              })
          )
        ).then((lists) => {
          if (lists.every((l) => l === null)) throw new Error('버스 위치를 불러오지 못했어요');
          return lists.map((l) => l ?? []);
        }),
        arrivalsWithHold(state.stop.id),
        alt ? arrivalsWithHold(alt.id) : Promise.resolve([]),
      ]);
      const fetchedAt = Date.now();
      // 버스마다 어느 방향인지, 그 노선에서 내 정류장·비교 정류장이 몇 번째인지 붙여 둬요
      const locations = variants.flatMap((v, i) => locLists[i].map((b) => tagBus(v, b)));
      if (alt) updateTracker(tracker.current, locations, alt, (b) => b.altOrd, fetchedAt);
      updateStall(stallTracker.current, locations, fetchedAt);
      // 도착 시간 API는 버스가 정류장을 지날 때만 값이 바뀌고 그 사이엔 같은 값이 계속 와요.
      // 그래서 '값이 처음 이렇게 바뀐 시각'(at)부터 세야 카운트다운이 갱신 때마다 되감기지 않아요.
      // 새 값이 실제로 생긴 건 받기 전이에요: 중계 서버 캐시에서 묵은 시간(ageSec) + 지난 조회 이후 평균(갱신 간격의 절반)만큼
      // 앞당겨 세요. 안 그러면 남은 시간이 실제보다 길게 보여요(앱이 '느린' 느낌)
      const anchor = (list, side) =>
        list.map((b) => {
          const k = `${side}|${b.routeId}|${b.vehicle || `t${b.stopsAway}`}`;
          const prev = anchors.current.get(k);
          const fresh = fetchedAt - ((b.ageSec ?? 0) + REFRESH_SEC / 2) * 1000;
          const at = prev && prev.secs === b.secs ? prev.at : fresh;
          nextAnchors.set(k, { secs: b.secs, at });
          return { ...b, at };
        });
      const nextAnchors = new Map();
      // 출발 계획·알림은 도착정보로 받은 버스(real)만. 추정 버스(guesses)는 화면에 흐리게 따로 보여줘요
      const real = (list) => list.filter((b) => !b.estimated);
      // 11/28: 이미 지나간 버스 빼기. TAGO 도착 정보는 버스가 지나간 뒤에도 잠깐 남아 있고,
      //   위의 '직전 값 유지'(arrivalsWithHold)도 버스가 지나가서 생긴 빈 목록을 메꾸느라 지나간 버스를 붙잡고 있었어요
      //   (사용자: "버스가 이미 지나갔는데 1분 뒤 도착, 2정거장 남았다고 떴어").
      //   위치 순번이 그 정류장 이상이면 지나간 버스예요 (TAGO 순번은 한 정거장 늦게 바뀌어서 '내 정류장' = 이미 지나감, arrived()와 같은 기준)
      const notPassed = (list, ordKey) =>
        list.filter((a) => {
          const loc = a.vehicle ? locations.find((l) => l.vehicle === a.vehicle && l.routeId === a.routeId) : null;
          const ref = loc?.[ordKey];
          return !(loc && ref != null && loc.ord >= ref);
        });
      const mine = buildUpcomingAll(variants, state.stop.id, notPassed(arrivals, 'myOrd'), locations);
      const upcomingList = anchor(real(mine), 'my');
      const altList = alt ? anchor(real(buildUpcomingAll(variants, alt.id, notPassed(altArrivals, 'altOrd'), locations)), 'alt') : [];
      anchors.current = nextAnchors;
      if (!failed || !lastGood.current) lastGood.current = fetchedAt;
      setLive({
        upcoming: upcomingList,
        guesses: SHOW_ESTIMATED ? mine.filter((b) => b.estimated) : [],
        altUpcoming: altList,
        locations,
        fetchedAt,
        goodAt: lastGood.current,
        // 정차·정체 측정은 ref에 쌓고, 화면엔 이번 갱신 시점의 사본을 넘겨요
        crowdTr: { seen: { ...tracker.current.seen }, history: [...tracker.current.history] },
        stallTr: { ...stallTracker.current },
        key: liveKeyOf(state),
      });
      setError('');
    } catch (e) {
      setError(e.message || '정보를 불러오지 못했어요');
    } finally {
      busy.current = false;
    }
  }, [state?.route?.id, state?.stop?.id, state?.altStop?.id, variants]);

  // ── 기록 재생 (replay.js): 실제로 기록한 장면을 다시 틀기 ──
  // 재생을 켜거나 끄면 측정·직전 값을 비우고, 재생 시작 전 기록을 정차·정체 측정에 미리 넣은 뒤 바로 다시 불러와요
  const [replayTick, setReplayTick] = useState(0);
  useEffect(() => onReplayChange(() => setReplayTick((n) => n + 1)), []);
  const variantsReady = variants.length > 0;
  useEffect(() => {
    // 주소로 시작한 재생은 노선 목록이 오기 전에 켜져요 → 목록이 온 뒤에 측정을 미리 채워요
    if (!replayTick || !variantsReady) return;
    tracker.current = createTracker([]);
    stallTracker.current = createStallTracker();
    lastArr.current = {};
    lastLocs.current = {};
    lastGood.current = 0;
    anchors.current = new Map();
    const alt = state?.altStop;
    const now = Date.now();
    for (const { ago, lists } of replayWarmup()) {
      const at = now - ago * 1000;
      const locations = variants.flatMap((v) => (lists[v.id] ?? []).map((b) => tagBus(v, b)));
      if (alt) updateTracker(tracker.current, locations, alt, (b) => b.altOrd, at);
      updateStall(stallTracker.current, locations, at);
    }
    refresh();
  }, [replayTick, variantsReady]);

  useEffect(() => {
    refresh();
    const id = setInterval(refresh, REFRESH_SEC * 1000);
    const sub = AppState.addEventListener('change', (s) => s === 'active' && refresh());
    return () => {
      clearInterval(id);
      sub.remove();
    };
  }, [refresh]);

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  const onPull = async () => {
    setRefreshing(true);
    await refresh();
    setRefreshing(false);
  };

  if (!state) return <View style={[styles.screen, styles.center]}><ActivityIndicator /></View>;
  const live = liveData?.key === liveKeyOf(state) ? liveData : null;

  // ── 걷는 시간 ──
  const speedKmh = getWalkSpeedKmh(state);
  const estimateFor = (b, stop = state.stop) => walkEstimate(b, stop, speedKmh);
  // 시간표 반영 스위치를 끄면 수업 중이어도 지도에서 고른 건물 기준으로 남은 시간만 보여줘요
  let ctx = state.useTimetable !== false ? currentClass(state.classes, now) : null;
  if (ctx && ctx.cls.id === ignoredClass) ctx = null;
  if (ctx && ctx.cls.id === endedNow && ctx.phase === 'ongoing') ctx = { ...ctx, phase: 'ended', secsToEnd: 0, early: true };
  const ctxBuilding = ctx && state.buildings.find((b) => b.id === ctx.cls.buildingId);
  if (ctx && !ctxBuilding) ctx = null;

  const building = ctx ? ctxBuilding : state.buildings.find((b) => b.id === state.buildingId) ?? state.buildings[0];
  const floor = ctx ? ctx.cls.floor : state.floor ?? 1;
  const stairs = stairSecs(building, floor);
  const alt = state.altStop;
  const walkSecs = building ? estimateFor(building).secs + stairs : 0;
  const altWalkSecs = building && alt ? estimateFor(building, alt).secs + stairs : 0;
  const bufferSecs = state.bufferMin * 60;
  const earliest = ctx?.phase === 'ongoing' ? ctx.secsToEnd : 0; // 수업 중이면 끝난 뒤에만 출발

  // ── 방향(두정우남행/두정한성행) ──
  const multi = variants.length > 1;
  // 두 방향은 캠퍼스를 지나면 반대쪽으로 가서 '둘 다'는 없어요. 아직 안 골랐으면 먼저 고르게 해요.
  const dir = multi && variants.some((v) => v.id === state.dir) ? state.dir : null;
  const needDir = multi && !dir;
  const dirOk = (b) => !dir || b.routeId === dir;
  const destTag = (b) => (multi && b?.dest ? `${b.dest}행` : '');
  const shownLocations = (live?.locations ?? []).filter(dirOk);

  // ── 버스별 출발 계획 ──
  const elapsed = live ? (now - live.fetchedAt) / 1000 : 0;
  const withPlan = (list, walk) =>
    (list ?? []).filter(dirOk).map((b) => {
      const eta = Math.max(0, b.secs - (b.at ? (now - b.at) / 1000 : elapsed));
      return { ...b, eta, plan: planFor(eta, walk, bufferSecs, earliest) };
    });
  const upcoming = withPlan(live?.upcoming, walkSecs);
  const altUpcoming = withPlan(live?.altUpcoming, altWalkSecs);
  // 두정한성행은 노선 이어 타기 비율(route-switch.csv)을 확인하기 전까진 2개만
  const listMax = variants.find((v) => v.id === dir)?.dest === '두정한성' ? 2 : 3;
  // 목록이 덜 찼으면 실제 버스들 뒤에 '추정' 버스 1대를 흐리게 (출발 계획·알림에는 안 써요)
  const lastRealEta = upcoming.reduce((m, b) => Math.max(m, b.eta), 0);
  const guess =
    upcoming.length < listMax
      ? (live?.guesses ?? [])
          .filter(dirOk)
          .map((b) => ({ ...b, eta: Math.max(0, b.secs - elapsed) }))
          .find((b) => b.eta > lastRealEta) ?? null
      : null;
  // '버스 보기' 지도에서 고를 수 있는 버스: 목록에 보이는 것 그대로 (+ 추정 1대)
  const trackBuses = [...upcoming.slice(0, listMax), ...(guess ? [guess] : [])].map((b) => ({ ...b, key: busKey(b) }));
  const guessFrom = (b) =>
    b.turn ? `${variants.find((v) => v.id !== b.routeId)?.dest ?? '반대'}행 종점에서 돌아올 버스` : `${b.stopsAway}정거장 전`;
  // 걸어서 탈 수 있는 버스만 '추천'. 뛰어야 하는 버스(run)는 메인 카드에서 따로 보여줘요.
  const walkable = (b) => b.plan.status === 'wait' || b.plan.status === 'go';
  const catchable = upcoming.filter(walkable);
  const target = catchable[0];
  const altTarget = altUpcoming.find(walkable);

  // ── 수업 중이면: 끝나고 탈 버스 + 몇 분 뒤 나가면 되는지 → '수업 끝' 알림 문구 (수업 끝 시각에 울려요) ──
  // target은 이미 '수업 끝난 뒤에 출발'(earliest)을 반영해서 고른 버스예요
  const classAlert =
    ctx?.phase === 'ongoing' && state.notify.classReminder && target
      ? (() => {
          const after = Math.max(0, target.plan.leaveSecs - ctx.secsToEnd); // 수업 끝나고 몇 초 뒤 나가면 되는지
          const bus = `${clockAfter(target.eta, now)} 버스`;
          const where = state.stop?.name ? `${state.stop.name}에서 ` : '';
          return {
            cls: ctx.cls,
            title: `${ctx.cls.name} 끝 · ${bus}`,
            body:
              after < 60
                ? `끝나자마자 바로 나가면 ${where}${bus}를 탈 수 있어요`
                : `끝나고 ${Math.round(after / 60)}분 뒤(${clockAfter(target.plan.leaveSecs, now)})에 나가면 ${where}${bus}를 탈 수 있어요`,
          };
        })()
      : null;

  // ── 혼잡 판단 ──
  const tr = live?.crowdTr ?? EMPTY_TRACKER;
  const crowd = summary(tr);
  const gapFor = (routeId) => {
    const v = variants.find((x) => x.id === routeId);
    const my = v?.stops.find((s) => s.id === state.stop?.id)?.ord;
    const a = v?.stops.find((s) => s.id === alt?.id)?.ord;
    return my != null && a != null ? my - a : null;
  };
  let risk = null;
  if (alt && target) {
    const c = crowdedInfo(tr, target.vehicle, now);
    const gap = gapFor(target.routeId);
    if (c) risk = { kind: 'confirmed', ...c };
    else if (crowd.recentlyCrowded && gap != null && target.stopsAway > gap) risk = { kind: 'predicted' };
  }
  const useAlt = risk?.kind === 'predicted' && !!altTarget;

  let hero = { stopName: state.stop?.name, target, walkSecs, warning: null, isAlt: false };
  if (useAlt) {
    hero = {
      stopName: alt.name,
      target: altTarget,
      walkSecs: altWalkSecs,
      isAlt: true,
      warning: `최근 ${alt.name}에서 사람이 많이 타서 ${state.stop.name}에서는 못 탈 수 있어요.`,
    };
  } else if (risk?.kind === 'confirmed') {
    const next = catchable[1];
    hero.warning =
      `이 버스는 ${alt.name}에서 ${mmss(risk.dwellSecs)}${risk.ongoing ? '째' : ''} 정차했어요. 자리가 없을 수 있어요.` +
      (next ? ` 못 타면 다음 버스는 ${clockAfter(next.eta, now)} 도착.` : '');
  }

  const dwellFor = (vehicle) => dwellingNow(tr, vehicle, now);

  // ── 캠퍼스 지도 ──
  const hasPt = (p) => p && Number.isFinite(p.lat) && Number.isFinite(p.lng);
  const mapPlaces = [
    ...CAMPUS_BUILDINGS.map((b) => ({ ...b, key: `c:${b.name}` })),
    // 내가 위치를 저장한 건물 중 지도 목록에 없는 것도 보여줘요
    ...state.buildings
      .filter((b) => hasPt(b) && !CAMPUS_BUILDINGS.some((c) => c.name === b.name))
      .map((b) => ({ name: b.name, lat: b.lat, lng: b.lng, key: `u:${b.id}` })),
  ];
  // 지도에서 정류장 고르기: 내 정류장으로 정하고, 비교 정류장도 그에 맞게 바꿔요
  const stopFrom = (s) => {
    if (!s) return null;
    const v = variants.find((x) => x.id === state.route?.id) ?? variants[0];
    const ord = v?.stops.find((x) => x.id === s.id)?.ord;
    return { id: s.id, name: s.name, lat: s.lat, lng: s.lng, ...(ord != null && { ord }) };
  };
  // 정류장마다 각 방향의 '이후 주요 정류장' (어느 쪽 버스를 탈지 고르기 쉽게)
  const viaFor = (v, stopId) => {
    const my = v.stops.find((x) => x.id === stopId)?.ord;
    if (my == null) return null;
    const after = v.stops.filter((x) => x.ord > my);
    const names = [];
    for (const x of after) {
      // '천안역 동부광장' → 천안역, '종합터미널' → 종합터미널. '역말오거리'·'힐스테이트두정역' 같은 건 빼요
      const station = x.name.match(/^([가-힣]{1,3}역)(\s|$)/)?.[1];
      const n = station ?? (x.name.includes('터미널') ? x.name.replace(/\(.*\)/, '').trim() : null);
      if (n && !names.includes(n)) names.push(n);
    }
    return [...names.slice(0, 3), `${v.dest}(종점)`].join(' → ');
  };
  const pickStopOnMap = (s, dir) => {
    setStopSheet(null);
    update({
      dir,
      stop: stopFrom(s),
      altStop: stopFrom(CAMPUS_STOPS.find((x) => x.id === s.altId)),
      // 노선을 아직 안 골랐으면 11번 첫 노선으로 (두 방향 모두 같은 정류장이라 상관없어요)
      ...(!state.route && variants[0] && { route: { id: variants[0].id, no: variants[0].no, label: variants[0].label } }),
    });
  };
  // 기록 재생 시작. 장면은 모두 단국대입구(내 정류장) 기준이에요 — 앞 정류장 단국대학교에서의 정차를 재야 해서
  const playScene = (scene) => {
    setSettingsOpen(false);
    setPick(null);
    if (state.stop?.id !== ENTRANCE_ID || state.dir !== scene.dir) update(replayStopPatch(state, variants, scene));
    startReplay(scene.id);
  };
  const pickOnMap = (p) => {
    if (ctx) setIgnoredClass(ctx.cls.id); // 지도에서 고르면 수업 장소 대신 그 건물 기준
    const existing = state.buildings.find((b) => b.name === p.name);
    if (existing) {
      // 위치를 아직 저장 안 한 건물이면 지도 좌표를 넣어 줘요
      const filled = hasPt(existing) ? existing : { ...existing, lat: p.lat, lng: p.lng, elev: undefined };
      update({
        buildings: state.buildings.map((b) => (b.id === existing.id ? filled : b)),
        buildingId: existing.id,
        floor: 1,
      });
      if (!hasPt(existing)) fillElevation(existing.id, p);
    } else {
      const id = `map-${p.name}`; // 같은 이름 건물이 없을 때만 추가하니까 겹치지 않아요
      update({ buildings: [...state.buildings, { id, name: p.name, lat: p.lat, lng: p.lng }], buildingId: id, floor: 1 });
      fillElevation(id, p);
    }
  };
  const fillElevation = (id, p) =>
    getElevations([p])
      .then(([elev]) =>
        setState((prev) => {
          const next = { ...prev, buildings: prev.buildings.map((b) => (b.id === id ? { ...b, elev } : b)) };
          saveState(next);
          return next;
        })
      )
      .catch(() => {}); // 실패하면 평지로 계산

  // ── 정체 감지 ──
  const busAt = (vehicle) => (vehicle ? live?.locations.find((b) => b.vehicle === vehicle) : null);
  const stallFor = (vehicle) => stallInfo(live?.stallTr ?? {}, busAt(vehicle), now);
  const heroStall = stallFor(hero.target?.vehicle);

  // ── '지금 끝났어!' ──
  const finishClass = () => {
    setEndedNow(ctx.cls.id);
    setCelebrate(Date.now());
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
    refresh(); // 가장 최신 버스 정보로 안내
  };
  const heroSide = hero.isAlt ? altUpcoming : upcoming;
  const beforeTarget = (b) => !hero.target || b.eta < hero.target.eta;
  hero.runBus = heroSide.find((b) => b.plan.status === 'run' && beforeTarget(b));
  const missedBus = hero.runBus ?? heroSide.find((b) => b.plan.status === 'miss' && beforeTarget(b));

  // ── 버스가 내 정류장에 도착했는지 (놓친 버스를 언제까지 보여줄지) ──
  // 카운트다운이 0이 되거나, 버스가 내 정류장에 왔거나 지나갔으면 도착으로 봐요.
  // TAGO 정류장 순번은 한 정거장 늦게 바뀌어요(내 정류장 앞에 있어도 아직 '앞 정류장', 지나간 뒤에야 '내 정류장').
  // 순번만 보면 30초~1분 늦게 넘어가니까 ① 순번이 내 정류장 이상이면 이미 지나간 것
  // ② 순번이 앞 정류장이어도 GPS가 내 정류장 ARRIVE_NEAR_M 안이면 지금 도착한 것으로 봐요.
  const myStop = hero.isAlt ? alt : state.stop;
  // 11/26: 남은 시간을 안전 쪽으로 당겨서(config.js ETA_SAFE_SEC) 0이 돼도 버스는 아직 오는 중일 수 있어요.
  //   위치를 알면 위치로만 판단하고, 위치를 모를 때만 0초를 도착으로 봐요.
  const arrived = (b) => {
    const loc = busAt(b.vehicle);
    const my = loc ? (hero.isAlt ? loc.altOrd : loc.myOrd) : null;
    if (my == null) return b.eta <= 0;
    if (loc.ord >= my) return true;
    return loc.ord === my - 1 && hasPt(loc) && hasPt(myStop) && distanceM(loc, myStop) <= ARRIVE_NEAR_M;
  };

  // ── 보고 있던 버스는 '놓침'이 돼도 도착할 때까지 메인에 남겨요 ──
  // 이미 정류장으로 가는 중일 수 있으니까요. 앱을 막 열었을 때 이미 못 탈 버스는 붙잡지 않아요(그땐 follow가 그 버스가 아님).
  const followed = follow && !hero.isAlt ? upcoming.find((b) => busKey(b) === follow) : null;
  hero.lateBus = followed && followed.plan.status === 'miss' && !arrived(followed) ? followed : null;
  const catchMain = hero.isAlt ? null : hero.runBus ?? hero.target; // 지금 탈 수 있는 메인 버스
  const catchKey = catchMain ? busKey(catchMain) : null;
  // 렌더 중 상태 맞추기(React 권장 패턴): 붙잡은 버스가 없을 때만 지금 메인 버스를 따라가요
  if (!hero.lateBus && catchKey && catchKey !== follow) setFollow(catchKey);

  // ── '다가오는 버스'에서 고른 버스가 있으면 메인 카드를 그 버스 기준으로 ──
  // 놓칠 버스도 고를 수 있어요(도착까지 남은 시간 보기). 고른 버스가 도착하거나 목록에서 사라지거나
  // 고를 때 예상 도착 + 10분이 지나면 자동으로 가장 빠른 버스로 돌아가요
  const autoMain = hero.isAlt ? null : hero.lateBus ?? catchMain;
  const pickedAny = pick && now < pick.until ? upcoming.find((b) => busKey(b) === pick.key) : null;
  const picked = pickedAny && !(pickedAny.plan.status === 'miss' && arrived(pickedAny)) ? pickedAny : null;
  if (picked && !needDir) {
    const isRun = picked.plan.status === 'run';
    const isLate = picked.plan.status === 'miss';
    hero = {
      stopName: state.stop?.name,
      walkSecs,
      isAlt: false,
      warning: null,
      picked: true,
      runBus: isRun ? picked : null,
      lateBus: isLate ? picked : null,
      target: isRun || isLate ? upcoming.find((b) => walkable(b) && b.eta > picked.eta) : picked,
    };
  }
  const mainKey = picked ? busKey(picked) : autoMain ? busKey(autoMain) : null;

  // ── 시간대 혼잡 예보 (교통카드 통계) ──
  // 메인 카드가 기준으로 삼는 버스(뛰어야 하는 버스 포함)의 도착 시각으로 봐요.
  // 실시간 측정으로 이미 경고가 떴으면 그걸 우선하고, 없을 때만 '이 시간대엔 보통 이래요'를 보여줘요
  const mainBus = hero.lateBus ?? hero.runBus ?? hero.target;
  const forecast =
    alt && !hero.isAlt && !hero.warning && mainBus && !mainBus.estimated
      ? crowdForecast(now + mainBus.eta * 1000, mainBus.routeId, state.stop?.id)
      : null;
  const forecastText = forecast
    ? forecastMessage(
        forecast,
        alt.name,
        altTarget ? `꼭 타야 하면 ${alt.name}에서 타세요.` : ''
      )
    : null;
  const onPickBus = (b) => {
    // 놓칠 버스도 눌러서 도착까지 남은 시간을 볼 수 있어요
    const k = busKey(b);
    // 이미 고른 버스나 원래 추천 버스를 누르면 자동 모드로
    if (k === mainKey || (autoMain && k === busKey(autoMain))) setPick(null);
    else setPick({ key: k, until: now + (b.eta + 600) * 1000 }); // 늦어지는 경우를 생각해 10분 더
  };
  const justPassed = shownLocations.some((b) => {
    const ref = hero.isAlt ? b.altOrd : b.myOrd; // 노선마다 정류장 순번이 달라요
    // TAGO 순번은 한 정거장 늦게 바뀌어서 '내 정류장' 순번이면 이미 지나간 버스예요 (arrived()와 같은 기준)
    return ref != null && b.ord >= ref && b.ord <= ref + 2;
  });

  // ── 버스별 알림 (다가오는 버스의 시계 아이콘) ──
  const alarms = state.busAlarms ?? {};
  const busLine = (b, stopName, walk) =>
    `${ROUTE_NO}번${destTag(b) ? ` ${destTag(b)}` : ''} ${clockAfter(b.eta, now)} ${stopName} 도착 · 걸어서 ${walkLabel(walk)}`;
  const alarmItems = Object.keys(alarms).map((k) => {
    const b = upcoming.find((x) => busKey(x) === k);
    // 알림은 한 번만: 예약한 시각이 지나면(이미 울렸으면) 끝. 버스가 늦어져 나갈 시각이 다시 뒤로 밀려도 또 예약하지 않아요
    const fired = alarms[k].at != null && now >= alarms[k].at + 2000;
    const expired = fired || now > alarms[k].until || (b && (b.plan.status === 'miss' || b.plan.status === 'run'));
    if (__DEV__ && expired)
      console.log('[알림] 정리:', k, fired ? '이미 울림' : now > alarms[k].until ? '기한 지남' : `버스 상태 ${b.plan.status}`);
    const leaveAt = b && b.plan.leaveSecs > 0 ? Math.round((now + b.plan.leaveSecs * 1000) / 1000) * 1000 : null;
    return { key: k, leaveAt, expired, body: b ? busLine(b, state.stop?.name, walkSecs) : '' };
  });
  const removeAlarm = (k) =>
    setState((prev) => {
      if (!prev.busAlarms?.[k]) return prev;
      const { [k]: _gone, ...rest } = prev.busAlarms;
      const next = { ...prev, busAlarms: rest };
      saveState(next);
      return next;
    });
  // 실제로 예약한 시각을 저장해 둬요 (앱을 닫았다 열어도 '이미 울렸는지' 알 수 있게)
  const markAlarmAt = (k, at) =>
    setState((prev) => {
      if (!prev.busAlarms?.[k]) return prev;
      const next = { ...prev, busAlarms: { ...prev.busAlarms, [k]: { ...prev.busAlarms[k], at } } };
      saveState(next);
      return next;
    });
  const toggleAlarm = async (b) => {
    const k = busKey(b);
    if (alarms[k]) {
      cancelBusAlarm(k).catch(() => {});
      removeAlarm(k);
      setToast({ text: `${clockAfter(b.eta, now)} 도착 버스 알림을 껐어요`, id: nextToastId() });
      return;
    }
    if (!(b.plan.leaveSecs > 0)) return; // 이미 나갈 시간이 지난 버스
    // 12/1: 알림 권한을 거부했는데도 "알림을 보낼게요"라고 하던 것 → 권한이 없으면 켜지 않고 어디서 허용하는지 알려요
    if (notifySupported) {
      const ok = await ensurePermission().catch(() => false);
      if (!ok) {
        setToast({ text: `알림이 꺼져 있어서 보낼 수 없어요 🔕\n${permHelp('알림')}`, id: nextToastId() });
        return;
      }
    }
    setToast({
      text:
        `${clockAfter(b.plan.leaveSecs, now)}에 '지금 나가세요' 알림을 보낼게요 🔔\n${clockAfter(b.eta, now)} 도착 ${destTag(b) || '버스'}` +
        (notifySupported ? '' : '\n(알림은 아이폰 Expo Go에서만 와요)'),
      id: nextToastId(),
    });
    update({ busAlarms: { ...alarms, [k]: { until: now + (b.eta + 600) * 1000 } } }); // 늦어지는 경우를 생각해 10분 더
  };

  const floorText = floor > 0 ? `${floor}층` : `B${1 - floor}`;
  const dirDest = multi && dir ? variants.find((v) => v.id === dir)?.dest : null;
  const timetableOn = state.useTimetable !== false;

  return (
    <View style={styles.screen}>
        {/* ── 지도 영역 (화면 폭 꽉 채움, 고정) — 시트가 그 위로 올라와요 ── */}
        <View style={styles.mapArea} onLayout={(e) => setMapH(e.nativeEvent.layout.height)}>
          {/* 지도 위 여백(padTop): 떠 있는 헤더(정류장 상자·시간표 알약)가 지도 윗부분(치과대학 쪽)을 가리지 않게
              지도 아래 여백(padBottom): 장소 칩과 시트가 남쪽 끝 정류장(단국대입구)을 가리지 않게
              여백에도 캠퍼스 밖 도로가 이어져 그려지고, 위·아래 끝은 부드럽게 흐려져요 (fadeTo = 시트 색) */}
          <CampusMap
            places={mapPlaces}
            selectedName={building?.name}
            onPick={pickOnMap}
            busStops={CAMPUS_STOPS}
            selectedStopId={state.stop?.id}
            onPickStop={setStopSheet}
            padTop={insets.top + HEADER_SPACE}
            padBottom={MAP_PAD_BOTTOM}
            fadeTo={C.bg}
          />

          {/* 지도 위에 뜬 헤더 */}
          <View style={[styles.mapHeader, { top: insets.top + 8 }]} pointerEvents="box-none">
            <View style={styles.headerRow} pointerEvents="box-none">
              <View style={styles.stopBox}>
                <PinIcon />
                <View style={{ flexShrink: 1 }}>
                  <Text style={styles.route}>
                    {ROUTE_NO}번 버스{isDemo ? ' · 데모' : ''}
                  </Text>
                  <Text style={styles.stopName} numberOfLines={1}>
                    {!state.stop ? (
                      <Text style={styles.stopNameEmpty}>지도에서 정류장을 눌러 주세요</Text>
                    ) : (
                      <>
                        {state.stop.name}
                        {needDir ? (
                          <Text style={styles.stopDir}> · 방향을 골라 주세요</Text>
                        ) : dirDest ? (
                          <Text style={styles.stopDir}> · {dirDest}행</Text>
                        ) : null}
                      </>
                    )}
                  </Text>
                </View>
              </View>
              <Pressable onPress={() => setSettingsOpen(true)} hitSlop={8} style={styles.gear}>
                <Text style={styles.gearText}>⚙︎</Text>
              </Pressable>
            </View>
            {/* 시간표 반영: 켜면 수업 중·막 끝났을 때 수업 줄 + 강의실 기준, 끄면 지도에서 고른 건물 기준 */}
            <View style={styles.headerSub} pointerEvents="box-none">
              <Pressable onPress={() => update({ useTimetable: !timetableOn })} hitSlop={6} style={styles.ttToggle}>
                <Text style={[styles.ttText, timetableOn && styles.ttTextOn]}>시간표 {timetableOn ? '켬' : '끔'}</Text>
                <MiniSwitch on={timetableOn} />
              </Pressable>
              {timetableOn && !(state.classes?.length > 0) && (
                <Pressable onPress={() => setSettingsOpen(true)} hitSlop={6} style={styles.ttHintBox}>
                  <Text style={styles.ttHint}>
                    시간표 없음 · <Text style={styles.ttHintLink}>등록하기</Text>
                  </Text>
                </Pressable>
              )}
            </View>
          </View>

          {/* 지도 왼쪽 아래: 지금 있는 곳 (누르면 층 선택) */}
          {building && (
            <Pressable
              onPress={() => !ctx && setFloorOpen((o) => !o)}
              disabled={!!ctx}
              hitSlop={6}
              style={[styles.placeChip, floorOpen && !ctx && styles.placeChipOn]}
            >
              <Text style={styles.placeChipText} numberOfLines={1}>
                📍 {building.name} {floorText}
              </Text>
            </Pressable>
          )}
          {/* 지도 오른쪽 아래: 버스가 어디쯤 왔는지 지도로 */}
          {state.stop && !needDir && (
            <Pressable onPress={() => setTrackOpen(true)} hitSlop={6} style={({ pressed }) => [styles.trackBtn, pressed && { opacity: 0.8 }]}>
              <BusTrackIcon size={16} />
              <Text style={styles.trackBtnText}>버스 보기</Text>
            </Pressable>
          )}
        </View>

        {/* ── 시트: 손잡이를 밀어 올리면 지도 위로 올라와요 (반 / 전체 두 단계, 아이폰 지도 앱처럼) ── */}
        <Animated.View
          style={[styles.sheetArea, { top: sheetTop, height: sheetH, transform: [{ translateY: sheetY }] }]}
          {...sheetPan.body.panHandlers}
        >
          <View ref={sheetBox} style={{ flex: 1 }}>
          <View style={styles.grabZone} {...sheetPan.grab.panHandlers}>
            <View style={styles.grabber} />
          </View>
          <ScrollView
            ref={sheetScroll}
            scrollEventThrottle={16}
            onScroll={onSheetScroll}
            onScrollEndDrag={onSheetDragEnd}
            contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: insets.bottom + 24 + (sheetExpanded ? 0 : sheetRange) }}
            refreshControl={
              sheetExpanded ? undefined : <RefreshControl refreshing={refreshing} onRefresh={onPull} tintColor={C.sub} />
            }
          >

          {/* 층 선택: 지도 칩을 누르면 펼쳐져요 (수업 중엔 강의실 층을 써서 숨겨요) */}
          {!ctx && floorOpen && (
            <View style={styles.floorRow}>
              <View style={{ flex: 1 }}>
                <Text style={styles.floorLabel} numberOfLines={1}>
                  {building ? `${building.name} 몇 층?` : '몇 층에 있어요?'}
                </Text>
                <Text style={styles.floorHint}>층마다 {SEC_PER_FLOOR}초(계단)를 더해요.</Text>
              </View>
              <View style={styles.floorStep}>
                <Pressable onPress={() => update({ floor: Math.max(-2, floor - 1) })} hitSlop={8} style={styles.floorBtn}>
                  <Text style={styles.floorBtnText}>−</Text>
                </Pressable>
                <Text style={styles.floorVal}>{floorText}</Text>
                <Pressable onPress={() => update({ floor: Math.min(20, floor + 1) })} hitSlop={8} style={styles.floorBtn}>
                  <Text style={styles.floorBtnText}>+</Text>
                </Pressable>
              </View>
            </View>
          )}

          {/* 수업 줄 */}
          {ctx && (
            <View style={styles.classRow}>
              <View style={styles.classLine}>
                <Text style={styles.className} numberOfLines={1}>
                  📚 {ctx.cls.name}
                  <Text style={styles.classEnd}>
                    {' · '}
                    {ctx.early
                      ? '오늘은 일찍 끝났어요'
                      : `${fmtHM(effEnd(ctx.cls))}${ctx.phase === 'ongoing' ? ' 끝' : '에 끝났어요'}`}
                  </Text>
                </Text>
                {ctx.phase === 'ongoing' && (
                  <Pressable onPress={finishClass} hitSlop={6} style={({ pressed }) => [styles.endNowBtn, pressed && { opacity: 0.8 }]}>
                    <Text style={styles.endNowText}>🎉 끝났어!</Text>
                  </Pressable>
                )}
              </View>
              <Text style={styles.classSub}>
                {ctxBuilding.name} {ctx.cls.floor}층
                {ctx.phase === 'ongoing' && !ctx.early ? ` · ${mmss(ctx.secsToEnd)} 남음` : ''}
                {' · '}
                <Text style={styles.classIgnore} onPress={() => setIgnoredClass(ctx.cls.id)}>
                  다른 곳에 있어요
                </Text>
              </Text>
            </View>
          )}

          {/* 일찍 끝난 날 안내 */}
          {ctx?.early && live && !needDir && (
            <EndedCard
              target={hero.target}
              next={heroSide[0]}
              guess={hero.isAlt ? null : guess}
              destTag={destTag}
              stopName={hero.stopName}
              missed={missedBus}
              passed={justPassed}
              now={now}
            />
          )}

          {/* 메인 영역 */}
          {state.stop && needDir ? (
            <View style={styles.main}>
              <Text style={styles.mainMsg}>어느 방향 버스를 타세요?</Text>
              <Text style={styles.mainSub}>{state.stop.name}에서 두 방향은 서로 반대쪽으로 가요. 한 번 고르면 기억해 둘게요.</Text>
              {variants.map((v) => {
                const via = viaFor(v, state.stop.id);
                if (!via) return null;
                return (
                  <Pressable key={v.id} onPress={() => update({ dir: v.id })} style={[styles.dirOpt, { marginTop: 10 }]}>
                    <Text style={styles.sheetOptTitle}>{ROUTE_NO}번 {v.dest}행</Text>
                    <Text style={styles.sheetOptSub}>{via}</Text>
                  </Pressable>
                );
              })}
            </View>
          ) : state.stop ? (
            <>
              {replayScene() && (
                <View style={styles.replayBanner}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.replayTitle}>
                      ▶ 기록 재생 · {replayClockLabel(replayNow(now))}
                    </Text>
                    <Text style={styles.replaySub}>{replayScene().desc} 실제로 기록된 버스 위치와 도착 정보예요.</Text>
                  </View>
                  <Pressable onPress={stopReplay} hitSlop={8} style={styles.replayStop}>
                    <Text style={styles.replayStopText}>끄기</Text>
                  </Pressable>
                </View>
              )}
              {/* 12/1: 1분 넘게 새 정보를 못 받으면 큰 숫자 위에 바로 경고 (전엔 아래 시트 제목 옆 작은 빨간 글씨뿐이었어요) */}
              {live?.goodAt && now - live.goodAt > STALE_MS && (
                <View style={styles.staleBanner}>
                  <Text style={styles.staleText}>
                    ⚠ {Math.floor((now - live.goodAt) / 60000)}분째 새 버스 정보를 못 받고 있어요.{' '}
                    {error || '인터넷 연결을 확인해 주세요.'}
                    {'\n'}아래 시간은 마지막으로 받은 정보로 계산한 거라 틀릴 수 있어요.
                  </Text>
                </View>
              )}
              <HeroCard live={live} error={error || (routesFailed && !variants.length ? '버스 노선 정보를 받지 못했어요. 인터넷 연결을 확인해 주세요.' : '')} hero={hero} next={heroSide[0]} guess={hero.isAlt ? null : guess} destTag={destTag} now={now} inClass={earliest > 0} fromName={building?.name} passed={justPassed} />
              {hero.picked && (
                <Pressable onPress={() => setPick(null)} hitSlop={6}>
                  <Text style={styles.pickNote}>
                    <Text style={styles.pickReset}>가장 빠른 버스로 돌아가기</Text>
                  </Text>
                </Pressable>
              )}
            </>
          ) : (
            <View style={styles.main}>
              <Text style={[styles.mainMsg, { color: C.sub }]}>정류장을 먼저 골라주세요</Text>
              <Text style={styles.mainSub}>위 지도에서 {ROUTE_NO}번 버스를 탈 정류장 아이콘을 눌러요.</Text>
            </View>
          )}

          {/* 경고: 한 줄로 접혀 있고, 누르면 전체 문장 */}
          {heroStall && live && !needDir && (
            <WarnBox
              emoji="🚧"
              summary={heroStall.level === 'alert' ? '버스가 오래 멈춰 있어요' : '길이 막히는 것 같아요'}
              full={stallMessage(heroStall, busAt(hero.target?.vehicle)?.stopName)}
              alert={heroStall.level === 'alert'}
              open={!!warnOpen.stall}
              onToggle={() => setWarnOpen((o) => ({ ...o, stall: !o.stall }))}
            />
          )}
          {hero.warning && live && !needDir && (
            <WarnBox
              emoji="⚠️"
              summary={hero.isAlt ? `${hero.stopName}에서 타는 게 좋아요` : '자리가 없을 수 있어요'}
              full={hero.warning}
              open={!!warnOpen.crowd}
              onToggle={() => setWarnOpen((o) => ({ ...o, crowd: !o.crowd }))}
            />
          )}
          {forecastText && live && !needDir && (
            <WarnBox
              emoji="📊"
              summary={forecastSummary(forecast)}
              full={forecastText}
              open={!!warnOpen.forecast}
              onToggle={() => setWarnOpen((o) => ({ ...o, forecast: !o.forecast }))}
            />
          )}

          {/* ── 다가오는 버스 ── */}
          {multi && (
            <View style={styles.segment}>
              {variants.map((v) => {
                const on = v.id === dir;
                return (
                  <Pressable key={v.id} onPress={() => update({ dir: v.id })} style={[styles.segItem, on && styles.segItemOn]}>
                    <Text style={[styles.segText, on && styles.segTextOn]} numberOfLines={1}>
                      {v.dest}행
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          )}
          <View style={styles.titleRow}>
            <Text style={styles.sectionTitle}>다가오는 버스</Text>
            {live?.goodAt ? (
              <Text style={[styles.updated, now - live.goodAt > STALE_MS && { color: C.red }]}>
                ↻{' '}
                {now - live.goodAt > STALE_MS
                  ? `${Math.floor((now - live.goodAt) / 60000)}분째 갱신 안 됨`
                  : `${Math.max(0, Math.round((now - live.goodAt) / 1000))}초 전`}
              </Text>
            ) : null}
          </View>
          {!state.stop ? (
            // 정류장이 없으면 버스 정보를 부르지 않아요 (refresh가 바로 돌아가요). 로딩만 돌면 고장처럼 보여서 안내해요
            // (11/25: QR로 노트북에서 처음 들어온 사람이 로딩만 보던 문제)
            <View style={styles.card}>
              <Text style={styles.muted}>정류장을 고르면 여기에 다가오는 버스가 떠요.{'\n'}위 지도에서 정류장 아이콘을 눌러 주세요.</Text>
            </View>
          ) : !live ? (
            <View style={styles.card}>
              <ActivityIndicator style={{ padding: 16 }} color={C.sub} />
            </View>
          ) : upcoming.length === 0 ? (
            <>
              <View style={styles.card}>
                <Text style={styles.muted}>
                  {isServiceOver(now)
                    ? `오늘 운행이 끝났어요.\n${FIRST_BUS_TEXT}`
                    : guess
                      ? justPassed
                        ? '방금 버스가 지나갔어요. 다음 버스는 아직 도착 정보에 없어서, 아래는 버스 위치로 어림한 시간이에요.'
                        : '도착 정보에 잡힌 버스는 아직 없어요. 아래는 버스 위치로 어림한 시간이에요.'
                      : `${dirDest ? `${dirDest}행으로 ` : ''}오는 버스가 지금은 없어요. 버스가 출발하면 바로 보여줄게요.`}
                </Text>
              </View>
              {guess && !isServiceOver(now) && <GuessCard bus={guess} from={guessFrom(guess)} standalone />}
            </>
          ) : (
            <View style={styles.timeline}>
              <DashedRail />
              {upcoming.slice(0, listMax).map((b, i) => {
                const c = alt ? crowdedInfo(tr, b.vehicle, now) : null;
                const st = stallFor(b.vehicle);
                const isMain = busKey(b) === mainKey; // 지금 메인 영역이 기준으로 삼는 버스
                const missed = b.plan.status === 'miss';
                const on = !!alarms[busKey(b)];
                const can = on || b.plan.leaveSecs > 0;
                return (
                  <View key={`${b.vehicle}-${i}`} style={styles.tlItem}>
                    <View style={styles.tlGutter}>
                      <View style={[styles.tlDot, isMain && styles.tlDotMain, missed && styles.tlDotMissed]} />
                    </View>
                    <Pressable
                      onPress={() => onPickBus(b)}
                      style={[styles.busCard, styles.busInRow, hero.picked && isMain && styles.busCardOn, missed && { opacity: 0.6 }]}
                    >
                      <View style={{ flex: 1 }}>
                        <Text style={styles.eta}>{minLabel(b.eta)}</Text>
                        <Text style={styles.busMeta}>
                          {b.stopsAway}정거장 전{b.estimated ? ' · 추정' : b.fromGps ? ' · 위치 기준' : ''}
                          {c && <Text style={styles.crowdTag}> · ⚠️ 붐빔 의심 ({mmss(c.dwellSecs)} 정차)</Text>}
                          {st && (
                            <Text style={styles.crowdTag}>
                              {' · '}🚧 {Math.floor(st.secs / 60)}분째 멈춰 있음{st.level === 'alert' ? ' · 이상 상황?' : ' · 정체'}
                            </Text>
                          )}
                        </Text>
                      </View>
                      <StatusPill plan={b.plan} now={now} />
                      <Pressable
                        onPress={() => toggleAlarm(b)}
                        disabled={!can}
                        hitSlop={8}
                        style={[styles.alarmBtn, on && styles.alarmBtnOn, !can && { opacity: 0.35 }]}
                        accessibilityLabel={on ? '이 버스 알림 끄기' : '이 버스 나갈 시간에 알림 받기'}
                      >
                        <ClockIcon color={on ? C.onAccent : C.sub} />
                      </Pressable>
                    </Pressable>
                  </View>
                );
              })}
              {guess && (
                <View style={styles.tlItem}>
                  <View style={styles.tlGutter}>
                    <View style={[styles.tlDot, styles.tlDotMissed]} />
                  </View>
                  <GuessCard bus={guess} from={guessFrom(guess)} />
                </View>
              )}
            </View>
          )}

          {/* ── 실시간 위치 ── */}
          <Text style={[styles.sectionTitle, styles.sectionGap]}>실시간 위치</Text>
          {state.stop &&
            variants
              .filter((v) => dirOk({ routeId: v.id }))
              .map((v) => {
                const myOrd = v.stops.find((s) => s.id === state.stop.id)?.ord;
                if (myOrd == null) return null;
                return (
                  <View key={v.id} style={[styles.stripCard, { marginBottom: 8 }]}>
                    {multi && <Text style={styles.stripTitle}>{v.dest}행</Text>}
                    <RouteStrip
                      stops={v.stops}
                      stopOrd={myOrd}
                      altOrd={alt ? v.stops.find((s) => s.id === alt.id)?.ord : undefined}
                      locations={(live?.locations ?? []).filter((b) => b.routeId === v.id)}
                      dwellFor={dwellFor}
                      stallFor={stallFor}
                    />
                  </View>
                );
              })}
          {state.stop && !variants.length && (
            <View style={styles.card}>
              <Text style={styles.muted}>정류장 정보를 불러오는 중…</Text>
            </View>
          )}

          {!state.stop ? (
            <View style={styles.card}>
              <Text style={styles.muted}>정류장을 고르면 그 정류장까지 오는 버스 위치를 보여줘요.</Text>
            </View>
          ) : (
            <Text style={styles.footer}>{live ? `${REFRESH_SEC}초마다 자동 갱신` : '불러오는 중…'}</Text>
          )}
          </ScrollView>
          </View>
        </Animated.View>

      {classAlert && <ClassEndNotifier cls={classAlert.cls} title={classAlert.title} body={classAlert.body} />}

      {alarmItems.map((a) => (
        <BusAlarmNotifier
          key={a.key}
          alarmKey={a.key}
          leaveAtMs={a.leaveAt}
          title="지금 나가세요 🏃"
          body={a.body}
          expired={a.expired}
          onExpire={removeAlarm}
          onScheduled={markAlarmAt}
        />
      ))}

      {celebrate && <Confetti key={celebrate} onDone={() => setCelebrate(null)} />}

      {toast && <Toast key={toast.id} text={toast.text} bottom={insets.bottom + 24} onDone={() => setToast(null)} />}

      {/* 지도에서 정류장을 누르면: 어느 방향 버스를 탈지 고르기 */}
      <BusTrackModal
        visible={trackOpen}
        onClose={() => setTrackOpen(false)}
        buses={trackBuses}
        initialKey={trackBuses.some((b) => b.key === mainKey) ? mainKey : trackBuses[0]?.key}
        variants={variants}
        stopId={state.stop?.id}
        stopName={state.stop?.name}
        locations={live?.locations ?? []}
        fetchedAt={live?.fetchedAt}
        now={now}
        destTag={destTag}
      />

      <Modal visible={!!stopSheet} transparent animationType="fade" onRequestClose={() => setStopSheet(null)}>
        <Pressable style={styles.sheetBack} onPress={() => setStopSheet(null)}>
          {/* 웹(노트북)에선 시트도 가운데 휴대폰 폭으로 (PhoneFrame과 같은 폭) */}
          <Pressable
            style={[styles.sheet, { paddingBottom: insets.bottom + 16 }, Platform.OS === 'web' && { width: '100%', maxWidth: PHONE_MAX_W, alignSelf: 'center' }]}
            onPress={() => {}}
          >
            <Text style={styles.sheetTitle}>{stopSheet?.name}에서 탈 버스</Text>
            <Text style={styles.sheetSub}>같은 11번이라도 방향에 따라 가는 곳이 달라요</Text>
            {stopSheet &&
              variants.map((v) => {
                const via = viaFor(v, stopSheet.id);
                if (!via) return null;
                const on = stopSheet.id === state.stop?.id && dir === v.id;
                return (
                  <Pressable key={v.id} onPress={() => pickStopOnMap(stopSheet, v.id)} style={[styles.sheetOpt, on && styles.sheetOptOn]}>
                    <Text style={styles.sheetOptTitle}>{ROUTE_NO}번 {v.dest}행</Text>
                    <Text style={styles.sheetOptSub}>{via}</Text>
                  </Pressable>
                );
              })}
            {stopSheet && !variants.length && <Text style={styles.sheetSub}>노선 정보를 불러오는 중이에요…</Text>}
          </Pressable>
        </Pressable>
      </Modal>

      <SettingsModal
        visible={settingsOpen}
        state={state}
        update={update}
        onClose={() => setSettingsOpen(false)}
        estimateFor={estimateFor}
        onReplay={playScene}
      />
    </View>
  );
}

const HEADER_SPACE = 92; // 지도 위에 뜬 헤더 높이(상단 안전 영역 제외): 위 여백 8 + 정류장 상자 ~48 + 간격 6 + 알약 ~28
const MAP_PAD_BOTTOM = 72; // 지도 아래 여백 (장소 칩·시트가 단국대입구 정류장을 가리지 않게)
const ARR_HOLD_MS = 120000; // 도착 정보를 못 받으면 직전 값을 이만큼(2분)까지 대신 써요
const ARRIVE_NEAR_M = 40; // 버스 GPS가 내 정류장 이 안에 들어오면 '도착'으로 봐요 (TAGO 순번이 늦게 바뀌는 걸 보완)

/** 버스 구분용 키 (노선 + 차량번호) */
const STALE_MS = 60000; // 이보다 오래 새 정보를 못 받으면 빨간 글씨로 알려요

const ENTRANCE_ID = 'CAB285071397'; // 단국대입구
const EMPTY_TRACKER = createTracker([]);
let toastSeq = 0;
const nextToastId = () => ++toastSeq;
/** live 정보가 어느 노선·정류장·재생 장면 것인지 (바뀌면 예전 정보를 화면에 안 써요) */
const liveKeyOf = (s) => `${s?.route?.id}|${s?.stop?.id}|${s?.altStop?.id}|${replayToken()}`;
/** 기록 재생 장면용 정류장: 내 정류장 단국대입구, 비교 정류장 단국대학교, 방향은 장면 속 버스 방향 */
function replayStopPatch(state, variants, scene) {
  const v = variants.find((x) => x.id === state.route?.id) ?? variants[0];
  const toStop = (st) => {
    const ord = v?.stops.find((x) => x.id === st.id)?.ord;
    return { id: st.id, name: st.name, lat: st.lat, lng: st.lng, ...(ord != null && { ord }) };
  };
  const entrance = CAMPUS_STOPS.find((x) => x.id === ENTRANCE_ID);
  const alt = CAMPUS_STOPS.find((x) => x.id === entrance.altId);
  return {
    dir: scene.dir,
    stop: toStop(entrance),
    altStop: toStop(alt),
    // 처음 들어온 사람은 노선이 아직 없어요 → 장면 속 버스 노선으로 (없으면 실시간 갱신이 시작되지 않아요)
    ...(!state.route && { route: { id: scene.dir, no: ROUTE_NO } }),
  };
}

/** 기록 재생 중인 시각: '11/24(월) 17:45:12' */
function replayClockLabel(ms) {
  const d = new Date(ms);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getMonth() + 1}/${d.getDate()}(${'일월화수목금토'[d.getDay()]}) ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

function busKey(b) {
  return `${b.routeId ?? ''}|${b.vehicle || `t${Math.round(b.secs / 60)}`}`;
}

/** 위치로 어림한 '추정' 버스: 흐리게, 5분 단위 범위로만. 누르거나 알림을 걸 수 없어요 */
function GuessCard({ bus, from, standalone }) {
  return (
    <View style={[styles.busCard, styles.guessCard, standalone ? styles.guessAlone : styles.busInRow]}>
      <View style={{ flex: 1 }}>
        <Text style={[styles.eta, styles.guessEta]}>{estimateRangeLabel(bus.eta)}</Text>
        <Text style={styles.busMeta}>{from} · 추정</Text>
        <Text style={styles.guessNote}>도착 정보에 잡히면 정확한 시간과 출발 알림으로 바뀌어요</Text>
      </View>
    </View>
  );
}

/** 수업이 일찍 끝났을 때: 지금 탈 수 있는 버스를 한 문장으로 */
function EndedCard({ target, next, guess, destTag, stopName, missed, passed, now }) {
  let msg;
  let tone = C.green;
  const bus = (b) => (destTag(b) ? `${destTag(b)} 버스` : '버스');
  if (missed?.plan.status === 'run') {
    msg =
      `${clockAfter(missed.eta, now)}에 오는 ${bus(missed)}는 서두르면 탈 수 있어요 (내리막·찻길에선 뛰지 마세요). 버스 도착까지 ${minLabel(missed.eta)}.` +
      (target ? ` 못 타면 다음 ${bus(target)}는 ${clockAfter(target.eta, now)} 도착.` : '');
    tone = C.coral;
  } else if (!target) {
    msg = next
      ? `다음 ${bus(next)} 도착까지 약 ${aboutMin(next.eta)} 남았어요 (${clockAfter(next.eta, now)} 도착).`
      : isServiceOver(now)
        ? `오늘 운행이 끝났어요.\n${FIRST_BUS_TEXT}`
        : guess
          ? `${passed ? '방금 버스가 지나갔어요' : '지금 다가오는 버스가 없어요'}. 다음 버스는 ${estimateRangeLabel(guess.eta)} 올 것 같아요 (추정).`
          : `${passed ? '방금 버스가 지나갔어요' : '지금 다가오는 버스가 없어요'}. 버스가 출발하면 바로 알려줄게요.`;
    tone = C.sub;
  } else {
    const arrive = clockAfter(target.eta, now);
    const leave = target.plan.leaveSecs;
    if (target.plan.status === 'go') {
      msg = `지금 바로 나가면 ${arrive}에 오는 ${bus(target)}를 탈 수 있어요! 버스 도착까지 ${minLabel(target.eta)}.`;
      tone = C.orange;
    } else if (missed || passed) {
      const why = missed ? `${minLabel(missed.eta)} 뒤 오는 ${bus(missed)}는 걸어서는 못 타요` : '방금 버스가 지나갔어요';
      msg = `${why}. 다음 ${bus(target)}는 ${arrive} 도착이라 ${walkLabel(leave)} 여유가 있어요. 여유 있게 가세요 ☕`;
    } else {
      msg = `${arrive}에 오는 ${bus(target)}까지 ${minLabel(target.eta)} 남았어요. ${clockAfter(leave, now)}에 나가면 돼요.`;
    }
  }
  return (
    <View style={[styles.endedCard, { borderColor: tone }]}>
      <Text style={styles.endedTitle}>🎉 수업 끝! 수고했어요</Text>
      <Text style={styles.endedMsg}>{msg}</Text>
      {target && <Text style={styles.endedStop}>📍 {stopName}</Text>}
    </View>
  );
}

/**
 * 시계로 고른 버스 하나의 '지금 나가세요' 알림. 앱이 열려 있는 동안 버스 위치가 바뀌면 다시 예약해요.
 * 나갈 시각이 지나면 그대로 두고(이미 울렸거나 곧 울림), 버스를 놓치거나 기한이 지나면 정리해요.
 */
function BusAlarmNotifier({ alarmKey, leaveAtMs, title, body, expired, onExpire, onScheduled }) {
  const last = useRef(null);
  const expireRef = useRef(onExpire);
  const scheduledRef = useRef(onScheduled);
  useEffect(() => {
    expireRef.current = onExpire;
    scheduledRef.current = onScheduled;
  });
  useEffect(() => {
    if (expired) expireRef.current(alarmKey);
  }, [expired, alarmKey]);
  useEffect(() => {
    if (!leaveAtMs || expired) return;
    if (last.current && Math.abs(last.current - leaveAtMs) < 20000) return; // 20초 이내 변화는 무시
    // 예약한 시각이 이미 지났으면(울렸으면) 다시 예약하지 않아요 — 버스가 늦어질 때 같은 알림이 여러 번 오던 것
    if (last.current && Date.now() >= last.current) return;
    last.current = leaveAtMs;
    scheduleBusAlarm(alarmKey, (leaveAtMs - Date.now()) / 1000, title, body).catch(() => {});
    scheduledRef.current(alarmKey, leaveAtMs);
  }, [alarmKey, leaveAtMs, title, body, expired]);
  // 시계를 다시 눌러 끄거나 정리되면 예약도 취소 (앱을 닫는 건 해당 없음 — 예약은 폰에 남아요)
  useEffect(() => () => cancelBusAlarm(alarmKey).catch(() => {}), [alarmKey]);
  return null;
}

/**
 * 수업 중 앱이 열려 있으면, 오늘 이 수업의 '수업 끝' 알림을 실시간 계산 결과로 덮어써요.
 * 문구가 바뀔 때만 다시 예약해요 (매초 다시 그려져도 예약은 그대로).
 */
function ClassEndNotifier({ cls, title, body }) {
  useEffect(() => {
    if (cls && title && body) updateClassEndAlert(cls, title, body).catch(() => {});
  }, [cls, title, body]);
  return null;
}

/** 화면 아래에 잠깐 떴다가(약 2.4초) 사라지는 안내 */
function Toast({ text, bottom, onDone }) {
  const [a] = useState(() => new Animated.Value(0));
  const doneRef = useRef(onDone);
  useEffect(() => {
    doneRef.current = onDone;
  });
  useEffect(() => {
    const native = Platform.OS !== 'web';
    const anim = Animated.sequence([
      Animated.timing(a, { toValue: 1, duration: 180, useNativeDriver: native }),
      Animated.delay(2200),
      Animated.timing(a, { toValue: 0, duration: 250, useNativeDriver: native }),
    ]);
    anim.start(({ finished }) => finished && doneRef.current());
    return () => anim.stop();
  }, [a]);
  const ty = a.interpolate({ inputRange: [0, 1], outputRange: [12, 0] });
  return (
    <Animated.View pointerEvents="none" style={[styles.toast, { bottom, opacity: a, transform: [{ translateY: ty }] }]}>
      <Text style={styles.toastText}>{text}</Text>
    </Animated.View>
  );
}

/** 시계 아이콘 (둥근 알림 버튼 안에 들어가요). 켜짐/꺼짐 색은 버튼이 정해요 */
function ClockIcon({ color }) {
  return (
    <Svg width={18} height={18} viewBox="0 0 24 24">
      <Circle cx={12} cy={12} r={9.5} fill="none" stroke={color} strokeWidth={2} />
      <Path d="M12 7v5.2l3.2 2" stroke={color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" fill="none" />
    </Svg>
  );
}

/** 헤더의 주황 위치 핀 */
function PinIcon() {
  return (
    <Svg width={16} height={20} viewBox="0 0 24 30">
      <Path d="M12 0C5.4 0 0 5.2 0 11.7 0 20.3 12 30 12 30s12-9.7 12-18.3C24 5.2 18.6 0 12 0z" fill={C.blue} />
      <Circle cx={12} cy={11.5} r={4.5} fill={C.onAccent} />
    </Svg>
  );
}

/** 한 줄로 접힌 경고. 누르면 전체 문장이 펼쳐져요 */
function WarnBox({ emoji, summary, full, alert, open, onToggle }) {
  return (
    <Pressable onPress={onToggle} style={[styles.warn, alert && styles.alert]}>
      <Text style={[styles.warnText, alert && styles.alertText, { flex: 1 }]} numberOfLines={open ? undefined : 1}>
        {emoji} {open ? full : summary}
      </Text>
      <Text style={[styles.warnArrow, alert && styles.alertText, open && { transform: [{ rotate: '90deg' }] }]}>›</Text>
    </Pressable>
  );
}

/** 다가오는 버스 타임라인 왼쪽의 세로 점선 (iOS는 한쪽 테두리 점선이 안 돼서 짧은 막대를 이어 그려요) */
function DashedRail() {
  return (
    <View style={styles.rail} pointerEvents="none">
      {Array.from({ length: 40 }, (_, i) => (
        <View key={i} style={styles.dash} />
      ))}
    </View>
  );
}

/** 메인 아래 작은 정보 칸 3개 */
function Stats({ bus, walkSecs }) {
  const items = [
    ['버스 도착', leftText(bus.eta)],
    ['걷는 시간', walkLabel(walkSecs)],
    ['남은 정거장', `${bus.stopsAway}정거장`],
  ];
  return (
    <View style={styles.stats}>
      {items.map(([label, value]) => (
        <View key={label} style={styles.statBox}>
          <Text style={styles.statLabel}>{label}</Text>
          <Text style={styles.statValue} numberOfLines={1} adjustsFontSizeToFit>
            {value}
          </Text>
        </View>
      ))}
    </View>
  );
}

// 운행 시간 (국토부 노선 정보 + 11/21 실측). 막차는 단국대학교를 23:03(두정우남행)에 지나갔고, 첫차는 출발지 기준.
const FIRST_BUS_TEXT = '내일 첫차 (출발지 기준)\n두정우남행 06:05 · 두정한성행 06:10';
/** 다가오는 버스가 하나도 없을 때, 막차가 끝난 시간대(22:50~06:00)면 '운행 종료'로 봐요 */
function isServiceOver(now) {
  const d = new Date(now + replayOffsetMs(now)); // 기록 재생 중엔 기록 속 시각 기준
  const m = d.getHours() * 60 + d.getMinutes();
  return m >= 22 * 60 + 50 || m < 6 * 60;
}

/** 남은 시간: 10분 이상이면 '23분'(시각 '23:36'과 헷갈리지 않게), 10분 미만이면 '3:48'처럼 초까지 */
function leftText(secs) {
  return secs >= 600 ? `${Math.floor(secs / 60)}분` : mmss(secs);
}

/** 'n분' (1분 미만이면 '1분') — 앞에 '약'을 붙여 쓰는 용도 */
function aboutMin(secs) {
  return `${Math.max(1, Math.round(secs / 60))}분`;
}

function HeroCard({ live, error, hero, next, guess, destTag, now, inClass, fromName, passed }) {
  const { target, stopName, isAlt, runBus, lateBus } = hero;
  const walkText = walkLabel(hero.walkSecs);
  const busName = (b) => (destTag(b) ? `${destTag(b)} ` : '버스 ');
  // 큰 숫자 아래 걷기/뛰기 진행 바 (버스 도착 시간으로 자동)
  const depState = (b) => getDepartureState(b.eta, hero.walkSecs).state;
  const progressBar = (b) => (
    <DepartureProgressBar
      etaSec={b.eta}
      walkSec={hero.walkSecs}
      runSec={runSecsFor(hero.walkSecs)}
      fromName={fromName}
      toName={stopName}
    />
  );

  if (error && !live) {
    return (
      <View style={styles.main}>
        <Text style={[styles.mainMsg, { color: C.red }]}>정보를 불러오지 못했어요</Text>
        <Text style={styles.mainSub}>{error}</Text>
        <Text style={styles.mainSub}>{REFRESH_SEC}초마다 자동으로 다시 시도해요.</Text>
      </View>
    );
  }
  if (!live) {
    return (
      <View style={[styles.main, styles.mainLoading]}>
        <ActivityIndicator color={C.sub} />
      </View>
    );
  }
  // 색 박스 없이 큰 숫자 하나 + 문장 한 줄 + 작은 정보 칸 3개
  const altNote = isAlt ? `📍 ${stopName}에서 타세요 · ` : '';
  const leaveText = (b) => (b.plan.leaveSecs > 0 ? `${clockAfter(b.plan.leaveSecs, now)} 나가기` : '지금 나가기');

  // 출발 시각이 지났거나(지금 나가야 함) 뛰어야 탈 수 있으면: 다홍색으로 버스 도착까지 남은 시간
  // 보고 있던 버스가 놓침이 됐거나 놓칠 버스를 직접 골랐으면(lateBus): 도착할 때까지 남은 시간만 계속 보여줘요
  const urgent = lateBus ?? runBus ?? (target && target.plan.leaveSecs <= 0 ? target : null);
  if (urgent) {
    const running = urgent === runBus;
    const info = urgent === lateBus
      ? `${altNote}지금 출발하면 늦어요`
      : running
      ? `${altNote}걸어서는 늦어요, 서두르면 탈 수 있어요 · 내리막·찻길에선 뛰지 마세요 · ${busName(urgent)}${clockAfter(urgent.eta, now)} 도착` +
        (target ? ` · 못 타면 다음 버스 ${clockAfter(target.eta, now)} 도착 (${leaveText(target)})` : '')
      : `${altNote}지금 나가면 걸어서 탈 수 있어요 · ${busName(urgent)}${clockAfter(urgent.eta, now)} 도착 · 걸어서 ${walkText}`;
    return (
      <>
        <View style={styles.main}>
          {/* 급할 땐 '버스 도착까지 m:ss'를 크게 (해야 할 행동 — 지금 나가기/뛰기 — 은 아래 문장에) */}
          <View style={styles.bigRow}>
            {/* 시간은 늘 왼쪽 ('N분 뒤에 나가세요'와 같은 자리), 설명은 오른쪽 */}
            <Text style={[styles.big, { color: depState(urgent) === 'run' ? RUN_RED : C.coral }]}>{leftText(urgent.eta)}</Text>
            <Text style={styles.bigSuffix}>버스 도착까지</Text>
          </View>
          {progressBar(urgent)}
          <Text style={[styles.sentence, styles.sentenceAfterBar]}>
            {info}
            {urgent.estimated ? ' (추정)' : ''}
          </Text>
        </View>
        <Stats bus={urgent} walkSecs={hero.walkSecs} />
      </>
    );
  }
  // 11/28: 걸어서 탈 버스가 없고 다가오는 버스만 있을 때(대개 걸어서는 놓치는 버스)도
  //   작은 줄글 대신 '1:00 버스 도착까지' 큰 숫자 형식으로 (사용자 요청)
  if (!target && next) {
    const missed = next.plan.status === 'miss';
    return (
      <>
        <View style={styles.main}>
          <View style={styles.bigRow}>
            <Text style={[styles.big, { color: missed ? C.sub : C.coral }]}>{leftText(next.eta)}</Text>
            <Text style={styles.bigSuffix}>버스 도착까지</Text>
          </View>
          {progressBar(next)}
          <Text style={[styles.sentence, styles.sentenceAfterBar]}>
            {altNote}
            {missed ? (inClass ? '수업 끝나고 가면 이 버스는 못 타요 · ' : `걸어서 ${walkText}라 이 버스는 못 타요 · `) : ''}
            {busName(next)}
            {clockAfter(next.eta, now)} 도착{next.estimated ? ' (추정)' : ''}
            {missed ? '' : ` · 걸어서 ${walkText}`}
          </Text>
        </View>
        <Stats bus={next} walkSecs={hero.walkSecs} />
      </>
    );
  }
  if (!target) {
    return (
      <View style={styles.main}>
        {isServiceOver(now) ? (
          <>
            <Text style={styles.mainMsg}>오늘 운행이 끝났어요</Text>
            <Text style={styles.mainSub}>{FIRST_BUS_TEXT}</Text>
          </>
        ) : (
          <>
            <Text style={styles.mainMsg}>{passed ? '방금 버스가 지나갔어요' : '지금 다가오는 버스가 없어요'}</Text>
            <Text style={styles.mainSub}>
              {guess
                ? `다음 버스는 ${estimateRangeLabel(guess.eta)} 올 것 같아요 (추정). 도착 정보에 잡히면 정확한 시간을 보여줄게요.`
                : '버스가 출발하면 도착까지 남은 시간을 바로 보여줄게요.'}
            </Text>
          </>
        )}
      </View>
    );
  }

  // 아직 여유 있음: 나가기까지 남은 시간
  const leave = target.plan.leaveSecs;
  const afterClass = inClass && target.plan.status === 'go'; // 수업 끝나자마자 바로 나가야 하는 경우
  return (
    <>
      <View style={styles.main}>
        <View style={styles.bigRow}>
          <Text style={[styles.big, { color: depState(target) === 'run' ? RUN_RED : isAlt ? C.purple : C.blue }]}>{leftText(leave)}</Text>
          <Text style={styles.bigSuffix}>뒤에 나가세요</Text>
        </View>
        {progressBar(target)}
        <Text style={[styles.sentence, styles.sentenceAfterBar]}>
          {altNote}
          {afterClass ? '수업 끝나자마자 ' : ''}
          <Text style={styles.sentenceStrong}>{clockAfter(leave, now)}</Text>에 나가면{' '}
          <Text style={styles.sentenceStrong}>{clockAfter(target.eta, now)}</Text> 버스를 탈 수 있어요
          {target.estimated ? ' (추정)' : ''}
        </Text>
      </View>
      <Stats bus={target} walkSecs={hero.walkSecs} />
    </>
  );
}

function StatusPill({ plan, now }) {
  if (plan.status === 'miss') return <Text style={[styles.pill, { backgroundColor: C.cardHigh, color: C.sub }]}>놓쳐요</Text>;
  if (plan.status === 'run') return <Text style={[styles.pill, { backgroundColor: C.coralSoft, color: C.coral }]}>서두르면 가능</Text>;
  if (plan.status === 'go') {
    const label = plan.leaveSecs > 0 ? `${clockAfter(plan.leaveSecs, now)} 바로 나가기` : '지금 나가기';
    return <Text style={[styles.pill, { backgroundColor: C.orangeSoft, color: C.orange }]}>{label}</Text>;
  }
  return <Text style={[styles.pill, { backgroundColor: C.greenSoft, color: C.green }]}>{clockAfter(plan.leaveSecs, now)} 나가기</Text>;
}

// 다크 테마: 그림자 없이 바탕(C.bg)과 카드(C.card)의 밝기 차이로 구분해요
const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: C.bg },
  center: { alignItems: 'center', justifyContent: 'center' },

  // ── 지도 영역 ──
  mapArea: { position: 'relative', backgroundColor: C.bg },
  mapHeader: { position: 'absolute', left: 12, right: 12 },
  headerRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
  stopBox: {
    flexShrink: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: C.overlay,
    borderWidth: 1,
    borderColor: C.line,
    borderRadius: 16,
    paddingVertical: 8,
    paddingHorizontal: 12,
  },
  route: { fontSize: 10, color: C.sub },
  stopName: { fontSize: 15, fontWeight: '700', color: C.text, marginTop: 1 },
  stopNameEmpty: { fontSize: 14, fontWeight: '600', color: C.text },
  stopDir: { fontSize: 12, fontWeight: '600', color: C.blue },
  gear: {
    marginLeft: 'auto',
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: C.overlay,
    borderWidth: 1,
    borderColor: C.line,
    alignItems: 'center',
    justifyContent: 'center',
  },
  gearText: { fontSize: 27, lineHeight: 30, color: C.text }, // 톱니 글자를 버튼 안에서 크게 (20 → 27)
  headerSub: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 6, marginTop: 6 },
  ttToggle: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingLeft: 10,
    paddingRight: 4,
    paddingVertical: 3,
    borderRadius: 999,
    backgroundColor: C.overlay,
    borderWidth: 1,
    borderColor: C.line,
  },
  ttText: { fontSize: 11, fontWeight: '700', color: C.sub },
  ttTextOn: { color: C.blue },
  ttHintBox: {
    borderRadius: 999,
    backgroundColor: C.overlay,
    borderWidth: 1,
    borderColor: C.line,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  ttHint: { fontSize: 11, color: C.sub },
  ttHintLink: { color: C.blue, fontWeight: '600' },
  placeChip: {
    position: 'absolute',
    left: 12,
    bottom: 34,
    maxWidth: '58%', // 오른쪽 '버스 보기' 버튼과 안 겹치게
    backgroundColor: C.overlay,
    borderWidth: 1,
    borderColor: C.line,
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 5, // 글자 줄 높이가 늘어난 만큼(1.35배) 줄여서 칩 높이는 그대로
  },
  placeChipOn: { borderColor: C.blue },
  placeChipText: { fontSize: 12, fontWeight: '600', color: C.text },
  trackBtn: {
    position: 'absolute',
    right: 12,
    bottom: 34, // 장소 칩과 같은 줄
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: C.overlay,
    borderWidth: 1,
    borderColor: C.blue,
    borderRadius: 999,
    paddingLeft: 6,
    paddingRight: 12,
    paddingVertical: 4,
  },
  trackBtnText: { fontSize: 12, fontWeight: '700', color: C.blue },

  // ── 시트 ──
  // 지도 위에 떠 있는 시트 (top·height·위치는 화면에서 계산). 위 테두리 얇은 선으로 지도와 구분
  sheetArea: {
    position: 'absolute',
    left: 0,
    right: 0,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    backgroundColor: C.bg,
    borderTopWidth: 1, // 위쪽 가로선만 (양옆 세로선은 없음)
    borderTopColor: '#2C2C2E',
    overflow: 'hidden',
  },
  grabZone: { paddingTop: 8, paddingBottom: 10, alignItems: 'center' }, // 손잡이: 위아래로 끌 수 있는 영역
  grabber: { width: 36, height: 5, borderRadius: 3, backgroundColor: '#48484A' },

  // 층 선택
  floorRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: C.card,
    borderRadius: 14,
    paddingVertical: 8,
    paddingHorizontal: 12,
    marginBottom: 8,
  },
  floorLabel: { fontSize: 13, color: C.sub },
  floorHint: { fontSize: 11, color: C.gray, marginTop: 2 },
  floorStep: { flexDirection: 'row', alignItems: 'center' },
  floorBtn: { width: 28, height: 28, borderRadius: 14, backgroundColor: C.cardHigh, alignItems: 'center', justifyContent: 'center' },
  floorBtnText: { fontSize: 16, color: C.blue, fontWeight: '600' },
  floorVal: { minWidth: 44, textAlign: 'center', fontSize: 14, fontWeight: '600', color: C.text },

  // 수업 줄
  classRow: { backgroundColor: C.card, borderRadius: 14, paddingVertical: 8, paddingHorizontal: 10, marginBottom: 4 },
  classLine: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  className: { flex: 1, fontSize: 14, fontWeight: '700', color: C.text },
  classEnd: { fontWeight: '400', color: C.sub },
  endNowBtn: { backgroundColor: C.text, borderRadius: 10, paddingVertical: 4, paddingHorizontal: 10 },
  endNowText: { color: C.bg, fontSize: 12, fontWeight: '800' },
  classSub: { fontSize: 11, color: C.sub, marginTop: 3 },
  classIgnore: { fontSize: 11, color: C.blue },
  endedCard: {
    marginTop: 8,
    backgroundColor: C.card,
    borderRadius: 14,
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderWidth: 1.5,
  },
  endedTitle: { fontSize: 15, fontWeight: '800', color: C.text },
  endedMsg: { fontSize: 13, color: C.text, marginTop: 4, lineHeight: 19 },
  endedStop: { fontSize: 12, color: C.sub, marginTop: 4 },

  // 메인 (박스 없이 큰 숫자)
  main: { marginTop: 8 }, // 아래 정보 칸 3개가 첫 화면에서 잘리지 않게 위로 (18 → 8)
  mainLoading: { minHeight: 80, justifyContent: 'center' },
  mainMsg: { fontSize: 20, fontWeight: '700', color: C.text },
  mainSub: { fontSize: 13, color: C.sub, marginTop: 6, lineHeight: 19 },
  // 옆 글씨가 다음 줄로 넘어가지 않게. 진행 바·문장과 시작 위치를 맞춰요
  bigRow: { flexDirection: 'row', alignItems: 'baseline', marginHorizontal: BAR_INSET },
  big: { fontSize: 64, fontWeight: '800', fontVariant: ['tabular-nums'], lineHeight: 66 }, // 위아래 빈 줄 간격 줄임 (74 → 66)
  bigSuffix: { flexShrink: 1, fontSize: 15, fontWeight: '600', color: '#BDBDBD', marginLeft: 8 },
  sentence: { fontSize: 13, color: '#BDBDBD', lineHeight: 19, marginTop: 2 },
  sentenceAfterBar: { marginTop: 10, marginHorizontal: BAR_INSET }, // 진행 바(라벨) 아래 문장 — 바와 시작 위치를 맞춰요
  sentenceStrong: { color: C.text, fontWeight: '700' },
  dirOpt: { backgroundColor: C.card, borderWidth: 1.5, borderColor: C.line, borderRadius: 14, padding: 14 },
  pickNote: { fontSize: 12, color: C.sub, marginTop: 8 },
  replayBanner: { flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: 'rgba(247,147,30,0.14)', borderRadius: 12, paddingHorizontal: 12, paddingVertical: 9, marginBottom: 10 },
  replayTitle: { fontSize: 13, fontWeight: '700', color: C.blue },
  replaySub: { fontSize: 12, lineHeight: 17, color: C.sub, marginTop: 2 },
  replayStop: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: 999, backgroundColor: C.cardHigh },
  replayStopText: { fontSize: 13, fontWeight: '600', color: C.text },
  staleBanner: { backgroundColor: 'rgba(255,69,58,0.14)', borderRadius: 12, paddingHorizontal: 12, paddingVertical: 9, marginBottom: 10 },
  staleText: { fontSize: 12.5, lineHeight: 18, color: C.red },
  pickReset: { color: C.blue, fontWeight: '600' },

  // 작은 정보 칸 3개
  stats: { flexDirection: 'row', gap: 6, marginTop: 16 },
  statBox: { flex: 1, backgroundColor: C.card, borderRadius: 14, padding: 10 },
  statLabel: { fontSize: 11, color: C.sub },
  statValue: { fontSize: 18, fontWeight: '700', color: C.text, fontVariant: ['tabular-nums'], marginTop: 2 },

  // 경고 (접힘/펼침)
  warn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 10,
    backgroundColor: C.orangeSoft,
    borderRadius: 12,
    paddingVertical: 8,
    paddingHorizontal: 10,
  },
  warnText: { color: C.orange, fontSize: 12, lineHeight: 17 },
  warnArrow: { color: C.orange, fontSize: 16, fontWeight: '700' },
  alert: { backgroundColor: '#3B1717' },
  alertText: { color: '#FCA5A5', fontWeight: '700' },

  // 다가오는 버스
  segment: { flexDirection: 'row', backgroundColor: C.card, borderRadius: 14, padding: 4, marginTop: 22 },
  segItem: { flex: 1, alignItems: 'center', paddingVertical: 8, borderRadius: 10 },
  segItemOn: { backgroundColor: C.blue },
  segText: { fontSize: 13, fontWeight: '600', color: C.sub },
  segTextOn: { color: C.onAccent, fontWeight: '800' },
  titleRow: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', marginTop: 16, marginBottom: 10 },
  sectionTitle: { fontSize: 16, fontWeight: '700', color: C.text },
  sectionGap: { marginTop: 22, marginBottom: 10 },
  updated: { fontSize: 11, color: C.gray },
  card: { backgroundColor: C.card, borderRadius: 16, paddingHorizontal: 14, paddingVertical: 6 },
  muted: { color: C.sub, paddingVertical: 14 },
  timeline: { position: 'relative' },
  rail: { position: 'absolute', left: 9, top: 0, bottom: 8, width: 2, overflow: 'hidden' },
  dash: { width: 2, height: 4, marginBottom: 4, backgroundColor: '#5A3A12' },
  tlItem: { flexDirection: 'row', alignItems: 'center', marginBottom: 8 },
  tlGutter: { width: 20, alignItems: 'center' },
  tlDot: { width: 10, height: 10, borderRadius: 5, backgroundColor: C.bg, borderWidth: 2, borderColor: C.blue },
  tlDotMain: { width: 12, height: 12, borderRadius: 6, backgroundColor: C.blue, borderWidth: 0 },
  tlDotMissed: { width: 10, height: 10, borderRadius: 5, backgroundColor: C.bg, borderWidth: 2, borderColor: C.gray },
  busCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginLeft: 8,
    backgroundColor: C.card,
    borderRadius: 16,
    padding: 12,
    borderWidth: 1.5,
    borderColor: 'transparent',
  },
  busInRow: { flex: 1 }, // 타임라인 줄 안에서 남은 너비를 채워요
  busCardOn: { borderColor: C.blue },
  eta: { fontSize: 22, fontWeight: '700', color: C.text, fontVariant: ['tabular-nums'] },
  busMeta: { fontSize: 11, color: C.sub, marginTop: 2 },
  guessCard: { opacity: 0.65, borderStyle: 'dashed', borderWidth: 1, borderColor: C.gray },
  // 혼자 있을 땐 flex를 주지 않아요. 웹에서 flex: 0은 높이를 0으로 줄여서 글자가 카드 밖으로 넘쳐 겹쳐 보였어요 (11/25)
  guessAlone: { marginLeft: 0, marginTop: 8 },
  guessEta: { fontSize: 17, color: C.sub },
  guessNote: { fontSize: 10, color: C.sub, marginTop: 4 },
  crowdTag: { color: C.orange, fontWeight: '600' },
  pill: { fontSize: 12, fontWeight: '700', paddingHorizontal: 10, paddingVertical: 5, borderRadius: 10, overflow: 'hidden' },
  alarmBtn: { width: 32, height: 32, borderRadius: 16, backgroundColor: C.cardHigh, alignItems: 'center', justifyContent: 'center' },
  alarmBtnOn: { backgroundColor: C.blue },

  // 실시간 위치
  stripCard: { backgroundColor: C.card, borderRadius: 16, padding: 14 },
  stripTitle: { fontSize: 13, fontWeight: '700', color: C.blue, marginBottom: 10 },
  footer: { textAlign: 'center', color: C.gray, fontSize: 11, marginTop: 16 },

  // 방향 고르기 시트
  sheetBack: { flex: 1, backgroundColor: 'rgba(0,0,0,0.6)', justifyContent: 'flex-end' },
  sheet: { backgroundColor: C.card, borderTopLeftRadius: 24, borderTopRightRadius: 24, padding: 20, gap: 10 },
  sheetTitle: { fontSize: 18, fontWeight: '800', color: C.text },
  sheetSub: { fontSize: 13, color: C.sub, marginBottom: 4 },
  sheetOpt: { backgroundColor: C.bg, borderWidth: 1.5, borderColor: C.line, borderRadius: 14, padding: 14 },
  sheetOptOn: { borderColor: C.blue, backgroundColor: C.blueSoft },
  sheetOptTitle: { fontSize: 16, fontWeight: '700', color: C.text },
  sheetOptSub: { fontSize: 12, color: C.sub, marginTop: 3 },

  // 토스트
  toast: {
    position: 'absolute',
    left: 24,
    right: 24,
    alignItems: 'center',
    backgroundColor: 'rgba(60,60,60,0.95)',
    borderRadius: 14,
    paddingVertical: 12,
    paddingHorizontal: 16,
  },
  toastText: { color: '#fff', fontSize: 14, fontWeight: '600', textAlign: 'center', lineHeight: 20 },
});
