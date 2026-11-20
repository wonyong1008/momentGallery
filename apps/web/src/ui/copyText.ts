/**
 * 글자를 클립보드에 복사한다. 복사했으면 true.
 * `navigator.clipboard` 는 보안 컨텍스트(https·localhost)에서만 있다 — 같은 Wi-Fi 의 휴대폰이 http://192.168.x.x 로 열면 없으므로
 * 그때는 주소를 보여 주는 창으로 대신한다 (전에는 없는 객체를 불러 버튼이 아무 반응도 하지 않았다).
 */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // 권한 거절 등은 아래의 창으로
  }
  window.prompt('이 주소를 복사해 공유하세요', text);
  return false;
}
