-- Seed 366 ngày Daily_Aggregate cho phép đo p95 của dashboard (task 8.22, Req 20.10).
-- Chạy trên DB của Core_API (dev/demo, KHÔNG chạy trên prod):
--   psql "$DATABASE_URL" -f perf/k6/seed-dashboard.sql
-- Dùng CarModel và Showroom đang có (tối đa 30 xe, 5 showroom); cần ít nhất 1 CarModel (seed demo của Core đã có).
-- Idempotent: ON CONFLICT DO NOTHING, chạy lại không nhân đôi. Dữ liệu is_demo = false.
BEGIN;

CREATE TEMP TABLE _days AS
SELECT d::date AS day
FROM generate_series(((now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date - 365), (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date, interval '1 day') AS d;

INSERT INTO ana_daily_traffic (day, is_demo, visits, unique_visitors, page_views)
SELECT day, false, 300 + (extract(doy FROM day)::int % 50), 200 + (extract(doy FROM day)::int % 30), 900 + (extract(doy FROM day)::int % 80)
FROM _days
ON CONFLICT DO NOTHING;

INSERT INTO ana_daily_car_views (day, car_model_id, is_demo, views, unique_viewers)
SELECT d.day, m.id, false, 5 + ((extract(doy FROM d.day)::int + m.rn) % 40), 3 + ((extract(doy FROM d.day)::int + m.rn) % 25)
FROM _days d
CROSS JOIN (SELECT id, row_number() OVER (ORDER BY id) AS rn FROM cat_car_models LIMIT 30) m
ON CONFLICT DO NOTHING;

INSERT INTO ana_daily_leads (day, lead_type, showroom_id, car_model_id, is_demo, count)
SELECT d.day, t.lead_type, s.id, m.id, false, 1 + ((extract(doy FROM d.day)::int + s.rn + m.rn) % 6)
FROM _days d
CROSS JOIN (VALUES ('Consultation'), ('TestDrive'), ('ShowroomContact')) AS t(lead_type)
CROSS JOIN (SELECT id, row_number() OVER (ORDER BY id) AS rn FROM shr_showrooms LIMIT 5) s
CROSS JOIN (SELECT id, row_number() OVER (ORDER BY id) AS rn FROM cat_car_models LIMIT 6) m
ON CONFLICT DO NOTHING;

INSERT INTO ana_daily_test_drives (day, status, showroom_id, car_model_id, is_demo, count)
SELECT d.day, t.status, s.id, m.id, false, 1 + ((extract(doy FROM d.day)::int + s.rn + m.rn) % 4)
FROM _days d
CROSS JOIN (VALUES ('Registered'), ('Confirmed'), ('Completed'), ('Cancelled')) AS t(status)
CROSS JOIN (SELECT id, row_number() OVER (ORDER BY id) AS rn FROM shr_showrooms LIMIT 5) s
CROSS JOIN (SELECT id, row_number() OVER (ORDER BY id) AS rn FROM cat_car_models LIMIT 6) m
ON CONFLICT DO NOTHING;

INSERT INTO ana_aggregation_runs (day, status, computed_at, error)
SELECT day, 'Succeeded', now(), NULL FROM _days
ON CONFLICT DO NOTHING;

COMMIT;
