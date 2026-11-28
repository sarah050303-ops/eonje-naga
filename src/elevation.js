// Open-Meteo 고도 API (무료, 키 불필요). 약 90m 해상도라 큰 언덕은 잡지만 계단 같은 건 못 잡아요.
export async function getElevations(points) {
  if (!points.length) return [];
  const lat = points.map((p) => p.lat.toFixed(5)).join(',');
  const lng = points.map((p) => p.lng.toFixed(5)).join(',');
  const res = await fetch(`https://api.open-meteo.com/v1/elevation?latitude=${lat}&longitude=${lng}`);
  if (!res.ok) throw new Error('고도 정보를 가져오지 못했어요');
  const json = await res.json();
  return (json.elevation ?? []).map((e) => (Number.isFinite(e) ? e : null));
}
