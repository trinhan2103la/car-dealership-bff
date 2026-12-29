# k6: API danh sách xe (task 9.4, Req 2.20)

Ngày chạy: 2026-12-29. Script: `perf/k6/cars-list.js`. Seed: `perf/k6/seed-cars-list.sql`.

## Môi trường

- Docker Compose local (`cdp-it`): PostgreSQL 18, Core_API (image build từ nhánh `feat/analytics-p7` + thay đổi P8), s3mock.
- Seed catalog `dev` rồi nhân bản tới **200 CarModel Published** (có variant và ảnh) bằng `seed-cars-list.sql`.
- BFF chạy `node dist/main.js` (`NODE_ENV=production`, `PUBLIC_RATE_LIMIT=100000` để rate limit theo IP không chặn tải từ một máy).
- k6 v2.4.0 trong container `grafana/k6`, gọi BFF qua `host.docker.internal`.
- Máy dev Windows, mọi thứ cùng một máy: số đo là của môi trường local, không phải demo Render (Render free có cold start ~1 phút).

## Tải

`constant-arrival-rate` 10 request/giây trong 60 giây, sau 30 request làm nóng ở `setup`. Mỗi request đổi
`page`, `pageSize` (12/24/48), `sort` (4 kiểu) và `bodyType` để không chỉ đo cache.

## Kết quả

| Chỉ số | Giá trị | Ngưỡng |
|---|---|---|
| Request | 632 (10,3/s) | — |
| p95 `http_req_duration` | 43,8 ms | < 500 ms |
| p90 | 39,2 ms | — |
| Trung vị | 19,2 ms | — |
| Lớn nhất | 225,6 ms | — |
| 5xx | 0 | 0 |
| `http_req_failed` | 0,00 % | — |
| `checks` | 100 % (1203/1203) | > 99 % |

k6 exit code 0, mọi threshold đạt. Không cần `EXPLAIN ANALYZE` vì p95 thấp hơn ngưỡng hơn 10 lần.

## Cách chạy lại

```
node scripts/gen-integration-env.mjs
docker compose -p cdp-it -f ../car-dealership-core/deploy/docker-compose.yml --env-file .integration/compose.env up -d --build
docker exec -i cdp-postgres psql -U cdp -d cdp < perf/k6/seed-cars-list.sql
# BFF: CORE_API_URL, EDGE_KEY, SERVICE_JWT_PRIVATE_KEY lấy từ .integration/stack.json; PUBLIC_RATE_LIMIT lớn; PORT=3300
docker run --rm -v "$PWD/perf/k6:/scripts" -e BASE_URL=http://host.docker.internal:3300 grafana/k6 run /scripts/cars-list.js
```

Lưu ý: shell đang có biến `EDGE_KEY`/`ConnectionStrings__Default` sẽ GHI ĐÈ `--env-file` của compose; xóa trước khi `up`.