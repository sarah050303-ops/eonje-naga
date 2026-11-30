import { useEffect, useMemo, useState } from 'react';
import { View, FlatList, Pressable, ActivityIndicator, StyleSheet } from 'react-native';
import { Text, TextInput } from './AppText';
import { getRoutes, getStops } from './api';
import { ROUTE_NO } from './config';
import { C } from './theme';

/** 노선(방향)을 고르고, 그 노선에서 내가 탈 정류장을 골라요. */
export default function StopPicker({ onPick, onCancel, fixedRoute, title, hint }) {
  const [routes, setRoutes] = useState(fixedRoute ? [fixedRoute] : null);
  const [route, setRoute] = useState(fixedRoute ?? null);
  const [query, setQuery] = useState('단국');
  const [error, setError] = useState('');

  useEffect(() => {
    if (fixedRoute) return;
    getRoutes(ROUTE_NO)
      .then((r) => {
        setRoutes(r);
        if (r.length) setRoute(r[0]);
        else setError(`${ROUTE_NO}번 노선을 찾지 못했어요`);
      })
      .catch((e) => setError(e.message));
  }, []);

  // 받은 정류장 목록에 노선 id를 붙여 두고, 노선이 바뀌면 렌더에서 예전 목록을 안 써요 (effect 안에서 비우지 않게)
  const [stopsData, setStopsData] = useState(null); // { routeId, list }
  useEffect(() => {
    if (!route) return;
    getStops(route.id)
      .then((list) => setStopsData({ routeId: route.id, list }))
      .catch((e) => setError(e.message));
  }, [route]);
  const stops = route && stopsData?.routeId === route.id ? stopsData.list : null;

  const filtered = useMemo(() => {
    if (!stops) return [];
    const q = query.trim();
    return q ? stops.filter((s) => s.name.includes(q)) : stops;
  }, [stops, query]);

  const nextName = (s) => stops?.find((x) => x.ord === s.ord + 1)?.name;

  return (
    <View style={styles.wrap}>
      <View style={styles.head}>
        <Text style={styles.title}>{title ?? `${ROUTE_NO}번 정류장 선택`}</Text>
        <Pressable onPress={onCancel} hitSlop={10}>
          <Text style={styles.cancel}>닫기</Text>
        </Pressable>
      </View>
      {hint ? <Text style={styles.hint}>{hint}</Text> : null}

      {error ? <Text style={styles.error}>{error}</Text> : null}
      {!routes && !error && <ActivityIndicator style={{ marginTop: 24 }} />}

      {routes && routes.length > 1 && (
        <View style={styles.tabs}>
          <Text style={styles.hint}>방향을 골라주세요. 같은 이름의 정류장도 길 건너편이면 다른 정류장이에요. 두 방향이 함께 서는 정류장(단국대학교·단국대입구)은 어느 쪽에서 골라도 두 방향 버스가 모두 보여요.</Text>
          {routes.map((r) => (
            <Pressable
              key={r.id}
              onPress={() => setRoute(r)}
              style={[styles.tab, route?.id === r.id && styles.tabOn]}
            >
              <Text style={[styles.tabText, route?.id === r.id && styles.tabTextOn]}>{r.label}</Text>
            </Pressable>
          ))}
        </View>
      )}

      {route && (
        <>
          <TextInput
            value={query}
            onChangeText={setQuery}
            placeholder="정류장 이름 검색"
            placeholderTextColor={C.gray}
            style={styles.search}
            clearButtonMode="while-editing"
          />
          {!stops ? (
            <ActivityIndicator style={{ marginTop: 24 }} />
          ) : (
            <FlatList
              data={filtered}
              keyExtractor={(s) => `${s.id}-${s.ord}`}
              keyboardShouldPersistTaps="handled"
              ListEmptyComponent={<Text style={styles.hint}>검색 결과가 없어요</Text>}
              renderItem={({ item }) => (
                <Pressable style={styles.stop} onPress={() => onPick(route, item, stops)}>
                  <Text style={styles.ord}>{item.ord}</Text>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.stopName}>{item.name}</Text>
                    {nextName(item) && <Text style={styles.next}>다음 정류장: {nextName(item)}</Text>}
                  </View>
                </Pressable>
              )}
            />
          )}
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { flex: 1, padding: 16 },
  head: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 },
  title: { fontSize: 20, fontWeight: '700', color: C.text },
  cancel: { fontSize: 16, color: C.blue },
  error: { color: C.red, marginVertical: 8 },
  hint: { color: C.sub, fontSize: 13, marginBottom: 8 },
  tabs: { marginBottom: 8 },
  tab: { padding: 12, borderRadius: 10, backgroundColor: C.card, marginBottom: 6, borderWidth: 1, borderColor: C.line },
  tabOn: { borderColor: C.blue, backgroundColor: C.blueSoft },
  tabText: { color: C.text },
  tabTextOn: { color: C.blue, fontWeight: '700' },
  search: { backgroundColor: C.bg, borderRadius: 10, padding: 12, fontSize: 16, marginBottom: 8, borderWidth: 1, borderColor: C.line, color: C.text },
  stop: { flexDirection: 'row', alignItems: 'center', paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: C.line },
  ord: { width: 36, color: C.gray, fontVariant: ['tabular-nums'] },
  stopName: { fontSize: 16, color: C.text },
  next: { fontSize: 12, color: C.sub, marginTop: 2 },
});
