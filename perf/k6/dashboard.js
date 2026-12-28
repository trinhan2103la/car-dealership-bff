// k6: p95 của GET /api/admin/analytics/dashboard cho khoảng 366 ngày (task 8.22, Req 20.10).
//
// Chuẩn bị (local, Docker Compose của Core + BFF chạy trỏ vào Core):
//   1. docker compose -f ../car-dealership-core/deploy/docker-compose.yml up -d     (Core_API + PostgreSQL, đã migrate + seed)
//   2. psql "$DATABASE_URL" -f perf/k6/seed-dashboard.sql                            (366 ngày Daily_Aggregate)
//   3. chạy BFF (pnpm start:dev) với CORE_API_URL, EDGE_KEY, SERVICE_JWT_PRIVATE_KEY, ADMIN_JWT_PRIVATE_KEY đúng
// Chạy:
//   k6 run -e BASE_URL=http://localhost:3000 -e ADMIN_EMAIL=... -e ADMIN_PASSWORD=... perf/k6/dashboard.js
// Admin cần Permission Analytics.View (SuperAdmin hoặc Viewer). Mật khẩu chỉ truyền qua biến môi trường, không ghi vào file.
// Tải: 20 request/giây trong 30 giây; ngưỡng: p(95) < 1000 ms (không tính cold start: có một vòng làm nóng trong setup).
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
