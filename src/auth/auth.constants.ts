/** Đăng nhập tối đa 10 lần / 60 s / IP (api-overview); refresh tối đa 30 lần / 60 s / IP. */
export const LOGIN_THROTTLER = 'login';
export const REFRESH_THROTTLER = 'refresh';
export const LOGIN_RATE_LIMIT_DEFAULT = 10;
export const REFRESH_RATE_LIMIT_DEFAULT = 30;
export const RATE_WINDOW_MS_DEFAULT = 60_000;

/**
 * Endpoint `/api/public/*`: mặc định 600 lần / 60 s / IP mỗi route. Lượt gọi từ Server Component và rewrite của Public_Website đều đến từ IP Vercel
 * nên đây gần như trần chung của site; tăng `PUBLIC_RATE_LIMIT` nếu thấy 429.
 */
export const PUBLIC_THROTTLER = 'public';
export const PUBLIC_RATE_LIMIT_DEFAULT = 600;
