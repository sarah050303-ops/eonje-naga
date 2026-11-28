// 시간표 도우미. day: 0=월 … 6=일
export const DAYS = ['월', '화', '수', '목', '금', '토', '일'];

export function parseHM(text) {
  const t = String(text).trim();
  const digits = t.replace(/\D/g, '');
  let h;
  let m;
  const colon = t.match(/^(\d{1,2}):(\d{2})$/);
  if (colon) [h, m] = [Number(colon[1]), Number(colon[2])];
  else if (/^\d{3,4}$/.test(digits) && digits === t) [h, m] = [Number(digits.slice(0, -2)), Number(digits.slice(-2))];
  else return null;
  if (h > 23 || m > 59) return null;
  return h * 60 + m; // 자정부터 분
}

export const fmtHM = (mins) => `${String(Math.floor(mins / 60)).padStart(2, '0')}:${String(mins % 60).padStart(2, '0')}`;

/** 실제로 끝나는 시각: 시간표보다 일찍 끝나는 수업은 earlyMin만큼 당겨요 */
export const effEnd = (c) => c.end - (c.earlyMin ?? 0);

const todayIndex = (d) => (d.getDay() + 6) % 7; // JS 일=0 → 월=0
const minutesOf = (d) => d.getHours() * 60 + d.getMinutes() + d.getSeconds() / 60;

/** 이 시각 기준 '진행 중'이거나 '방금 끝난(15분 이내)' 수업 */
export function currentClass(classes, now = Date.now()) {
  const d = new Date(now);
  const day = todayIndex(d);
  const m = minutesOf(d);
  const today = (classes ?? []).filter((c) => c.day === day);
  const ongoing = today.find((c) => c.start <= m && m < effEnd(c));
  if (ongoing) return { cls: ongoing, phase: 'ongoing', secsToEnd: (effEnd(ongoing) - m) * 60 };
  const ended = today.filter((c) => effEnd(c) <= m && m - effEnd(c) < 15).sort((a, b) => effEnd(b) - effEnd(a))[0];
  if (ended) return { cls: ended, phase: 'ended', secsToEnd: 0 };
  return null;
}

/** 오늘 남은 다음 수업 (표시용) */
export function nextClassToday(classes, now = Date.now()) {
  const d = new Date(now);
  const day = todayIndex(d);
  const m = minutesOf(d);
  return (classes ?? []).filter((c) => c.day === day && c.start > m).sort((a, b) => a.start - b.start)[0] ?? null;
}

/** Expo 주간 알림용 요일 (1=일요일 … 7=토요일) */
export const expoWeekday = (day) => ((day + 1) % 7) + 1;
