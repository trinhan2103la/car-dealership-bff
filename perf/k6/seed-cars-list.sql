-- Seed 200 CarModel Published cho k6 danh sách xe (task 9.4). CHỈ dùng trên DB local/dev, không chạy trên demo/prod.
-- Nhân bản các CarModel Published sẵn có (seed catalog dev) kèm variant và ảnh, đặt slug "<slug>-k6-<n>", is_demo = true,
-- cho tới khi đủ 200 CarModel Published. Chạy lại không tạo thêm (dừng khi đã đủ 200).
DO $$
DECLARE
  need int;
  src record;
  n int := 0;
  new_model uuid;
  v record;
  new_variant uuid;
BEGIN
  SELECT 200 - count(*) INTO need FROM cat_car_models WHERE status = 'Published';
  IF need <= 0 THEN
    RETURN;
  END IF;
  WHILE n < need LOOP
    FOR src IN SELECT * FROM cat_car_models WHERE status = 'Published' AND slug NOT LIKE '%-k6-%' ORDER BY slug LOOP
      EXIT WHEN n >= need;
      n := n + 1;
      new_model := gen_random_uuid();
      INSERT INTO cat_car_models (id, brand_id, name, slug, description, status, search_text, min_published_price,
                                  max_published_price, published_at, is_featured, display_order, is_demo, extra_properties,
                                  concurrency_stamp, creation_time)
      VALUES (new_model, src.brand_id, src.name || ' K6 ' || n, src.slug || '-k6-' || n, src.description, src.status,
              src.search_text || ' k6 ' || n, src.min_published_price, src.max_published_price,
              src.published_at - make_interval(mins => n), false, src.display_order, true, src.extra_properties,
              replace(gen_random_uuid()::text, '-', ''), now());
      FOR v IN SELECT * FROM cat_car_variants WHERE car_model_id = src.id LOOP
        new_variant := gen_random_uuid();
        INSERT INTO cat_car_variants (id, car_model_id, name, status, reference_price, contact_for_price, body_type, fuel,
                                      transmission, seats, engine, power, extra_specs, is_demo, concurrency_stamp)
        VALUES (new_variant, new_model, v.name, v.status, v.reference_price, v.contact_for_price, v.body_type, v.fuel,
                v.transmission, v.seats, v.engine, v.power, v.extra_specs, true, replace(gen_random_uuid()::text, '-', ''));
      END LOOP;
      INSERT INTO cat_vehicle_images (id, car_model_id, car_variant_id, storage_key, alt, display_order, is_cover)
      SELECT gen_random_uuid(), new_model, NULL, storage_key, alt, display_order, is_cover
      FROM cat_vehicle_images WHERE car_model_id = src.id AND car_variant_id IS NULL;
    END LOOP;
  END LOOP;
END $$;

SELECT count(*) AS published_car_models FROM cat_car_models WHERE status = 'Published';
