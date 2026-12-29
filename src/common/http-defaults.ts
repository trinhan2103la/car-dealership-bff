import type { NestExpressApplication } from '@nestjs/platform-express';
import helmet from 'helmet';

/** Giới hạn body JSON của BFF (Req 21.10): đúng 1 MiB; upload ảnh dùng multipart riêng (≤ 5 MB). */
export const JSON_BODY_LIMIT_BYTES = 1024 * 1024;

/**
 * Cấu hình HTTP dùng chung cho main.ts và test: header bảo mật (helmet) và giới hạn body JSON.
 * App phải tạo với `bodyParser: false` để body-parser JSON/urlencoded do hàm này đăng ký.
 */
export function applyHttpDefaults(app: NestExpressApplication): void {
  app.use(helmet());
  app.useBodyParser('json', { limit: JSON_BODY_LIMIT_BYTES });
  app.useBodyParser('urlencoded', {
    extended: false,
    limit: JSON_BODY_LIMIT_BYTES,
  });
}
