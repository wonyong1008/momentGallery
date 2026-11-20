// 댓글·방명록의 시각을 "3분 전" 처럼 보여 준다. 순수 함수 (지금 시각을 받는다).

/** 일주일이 넘으면 날짜(YYYY.MM.DD), 그 안에서는 지난 시간 */
export function timeAgo(iso: string, now: number = Date.now()): string {
  const at = Date.parse(iso);
  if (Number.isNaN(at)) return '';
  const sec = Math.max(0, Math.floor((now - at) / 1000));
  if (sec < 60) return '방금';
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}분 전`;
  const hour = Math.floor(min / 60);
  if (hour < 24) return `${hour}시간 전`;
  const day = Math.floor(hour / 24);
  if (day < 7) return `${day}일 전`;
  const d = new Date(at);
  const two = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}.${two(d.getMonth() + 1)}.${two(d.getDate())}`;
}

/** 수를 짧게: 1,234 → 1,234 · 12,345 → 1.2만 */
export function shortCount(n: number): string {
  if (n < 10_000) return n.toLocaleString('ko-KR');
  const man = n / 10_000;
  return `${man >= 100 ? Math.floor(man) : Math.floor(man * 10) / 10}만`;
}
