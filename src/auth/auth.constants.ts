/** Đăng nhập tối đa 10 lần / 60 s / IP (api-overview); refresh tối đa 30 lần / 60 s / IP. */
export const LOGIN_THROTTLER = 'login';
export const REFRESH_THROTTLER = 'refresh';
export const LOGIN_RATE_LIMIT_DEFAULT = 10;
export const REFRESH_RATE_LIMIT_DEFAULT = 30;
export const RATE_WINDOW_MS_DEFAULT = 60_000;

/**
 * Endpoint công khai `/api/public/*`: mỗi endpoint tối đa N lần / 60 s / IP (mặc định 600; @nestjs/throttler đếm riêng
 * theo route). Lưu ý: lượt gọi từ Server Component và
 * từ rewrite `/api/*` của Public_Website đều tới từ IP của Vercel, nên giới hạn này gần như là trần chung cho toàn site.
 * Đặt rộng tay; tăng `PUBLIC_RATE_LIMIT` nếu thấy 429 trong log.
 */
export const PUBLIC_THROTTLER = 'public';
export const PUBLIC_RATE_LIMIT_DEFAULT = 600;
