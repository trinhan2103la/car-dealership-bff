// k6: GET /api/public/cars (Req 2.20). Tải 10 rps trong 60 s sau làm nóng; ngưỡng p(95) < 500 ms và 0% 5xx.
// Mỗi request đổi trang/sắp xếp/bộ lọc để không chỉ đo cache.
// Chuẩn bị: node scripts/gen-integration-env.mjs, dựng stack docker compose của core, nạp perf/k6/seed-cars-list.sql (200 CarModel Published),
// chạy BFF với CORE_API_URL trỏ vào stack và PUBLIC_RATE_LIMIT đủ lớn cho 10 rps từ một IP.
// Chạy: k6 run -e BASE_URL=http://localhost:3000 perf/k6/cars-list.js
import http from 'k6/http';
import { check } from 'k6';
import { Counter } from 'k6/metrics';

const BASE_URL = __ENV.BASE_URL || 'http://localhost:3000';
const SORTS = ['newest', 'price_asc', 'price_desc', 'name_asc'];
const PAGE_SIZES = [12, 24, 48];
const BODY_TYPES = ['', 'Sedan', 'SUV'];
const server5xx = new Counter('server_5xx');

export const options = {
  scenarios: {
    cars_list: {
      executor: 'constant-arrival-rate',
      rate: 10,
      timeUnit: '1s',
      duration: '60s',
      preAllocatedVUs: 10,
      maxVUs: 40,
    },
  },
  thresholds: {
    http_req_duration: ['p(95)<500'],
    server_5xx: ['count==0'],
    checks: ['rate>0.99'],
  },
};

function url(i) {
  const sort = SORTS[i % SORTS.length];
  const pageSize = PAGE_SIZES[i % PAGE_SIZES.length];
  const page = 1 + (i % Math.ceil(200 / pageSize));
  const body = BODY_TYPES[i % BODY_TYPES.length];
  return `${BASE_URL}/api/public/cars?page=${page}&pageSize=${pageSize}&sort=${sort}${body ? `&bodyType=${body}` : ''}`;
}

export function setup() {
  // Làm nóng: JIT .NET, pool kết nối DB, cache BFF; không tính vào kết quả.
  for (let i = 0; i < 30; i++) {
    http.get(url(i), { tags: { phase: 'warmup' } });
  }
  const first = http.get(url(0));
  check(first, { 'làm nóng: 200 và có đủ 200 xe': (r) => r.status === 200 && r.json('totalItems') >= 200 });
}

export default function () {
  const res = http.get(url(__ITER));
  if (res.status >= 500) server5xx.add(1);
  check(res, {
    '200': (r) => r.status === 200,
    'có items': (r) => Array.isArray(r.json('items')),
  });
}
