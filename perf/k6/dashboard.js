// k6: p95 của GET /api/admin/analytics/dashboard cho khoảng 366 ngày (Req 20.10).
// Chuẩn bị: Core_API + PostgreSQL đã migrate và seed, nạp perf/k6/seed-dashboard.sql, chạy BFF với CORE_API_URL, EDGE_KEY và các khóa JWT.
// Chạy: k6 run -e BASE_URL=http://localhost:3000 -e ADMIN_EMAIL=... -e ADMIN_PASSWORD=... perf/k6/dashboard.js
// Admin cần Analytics.View; mật khẩu chỉ truyền qua biến môi trường. Tải 20 rps trong 30 s, p(95) < 1000 ms (có vòng làm nóng ở setup).
import http from 'k6/http';
import { check, fail } from 'k6';

const BASE_URL = __ENV.BASE_URL || 'http://localhost:3000';
const GRANULARITIES = ['Day', 'Week', 'Month'];

export const options = {
  scenarios: {
    dashboard_366_days: {
      executor: 'constant-arrival-rate',
      rate: 20,
      timeUnit: '1s',
      duration: '30s',
      preAllocatedVUs: 20,
      maxVUs: 60,
    },
  },
  thresholds: {
    http_req_duration: ['p(95)<1000'],
    http_req_failed: ['rate<0.01'],
    checks: ['rate>0.99'],
  },
};

/** Ngày lịch Asia/Ho_Chi_Minh (UTC+7 cố định) dạng yyyy-MM-dd, lùi `back` ngày. */
function vnDay(back) {
  const ms = Date.now() + 7 * 3600 * 1000 - back * 86400 * 1000;
  return new Date(ms).toISOString().slice(0, 10);
}

function dashboardUrl(granularity) {
  // 366 ngày gồm hai biên: hôm nay - 365 .. hôm nay.
  return `${BASE_URL}/api/admin/analytics/dashboard?from=${vnDay(365)}&to=${vnDay(0)}&granularity=${granularity}`;
}

export function setup() {
  const email = __ENV.ADMIN_EMAIL;
  const password = __ENV.ADMIN_PASSWORD;
  if (!email || !password) {
    fail('Thiếu ADMIN_EMAIL hoặc ADMIN_PASSWORD (biến môi trường k6 -e).');
  }
  const login = http.post(`${BASE_URL}/api/admin/auth/login`, JSON.stringify({ email, password }), {
    headers: { 'Content-Type': 'application/json' },
  });
  if (login.status !== 200) {
    fail(`Đăng nhập thất bại (HTTP ${login.status}).`);
  }
  const token = login.json('accessToken');
  const headers = { Authorization: `Bearer ${token}` };
  // Làm nóng (JIT, kết nối DB, plan cache) để số đo không tính cold start.
  for (const g of GRANULARITIES) {
    for (let i = 0; i < 3; i++) {
      http.get(dashboardUrl(g), { headers });
    }
  }
  return { token };
}

export default function (data) {
  // Chủ yếu độ chi tiết Day (366 kỳ, nặng nhất cho payload), xen kẽ Week và Month.
  const granularity = GRANULARITIES[__ITER % 4 === 0 ? 1 : __ITER % 4 === 1 ? 2 : 0];
  const res = http.get(dashboardUrl(granularity), {
    headers: { Authorization: `Bearer ${data.token}` },
    tags: { granularity },
  });
  check(res, {
    'status 200': (r) => r.status === 200,
    'có Series': (r) => Array.isArray(r.json('series')) && r.json('series').length > 0,
  });
}
