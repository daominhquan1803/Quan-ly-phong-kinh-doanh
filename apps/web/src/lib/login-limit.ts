const WINDOW_MS = 15 * 60_000;
/** Cùng email + cùng địa chỉ mạng. */
const MAX_PER_IP = 5;
/** Cùng email, mọi địa chỉ: chặn kiểu đổi địa chỉ để đoán tiếp. */
const MAX_PER_EMAIL = 30;

// ponytail: đếm trong bộ nhớ của một tiến trình web; khởi động lại là xoá. Chạy nhiều bản web thì chuyển sang DB.
const counts = new Map<string, { n: number; resetAt: number }>();

function hit(key: string, now: number): number {
  let c = counts.get(key);
  if (!c || c.resetAt <= now) {
    if (counts.size > 1000) counts.forEach((v, k) => v.resetAt <= now && counts.delete(k));
    counts.set(key, (c = { n: 0, resetAt: now + WINDOW_MS }));
  }
  return ++c.n;
}

/** Đếm một lần thử TRƯỚC khi so mật khẩu (gửi song song cũng không lọt). false = đang bị khoá tạm. */
export function takeLoginAttempt(email: string, ip: string, now = Date.now()): boolean {
  const e = email.toLowerCase();
  // Đã quá ngưỡng theo địa chỉ thì không cộng vào ngưỡng theo email, tránh một máy khoá được cả tài khoản.
  return hit(`${e}|${ip}`, now) <= MAX_PER_IP && hit(e, now) <= MAX_PER_EMAIL;
}

export function clearLoginAttempts(email: string, ip: string): void {
  const e = email.toLowerCase();
  counts.delete(`${e}|${ip}`);
  counts.delete(e);
}
