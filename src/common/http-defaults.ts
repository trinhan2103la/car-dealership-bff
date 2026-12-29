import type { NestExpressApplication } from '@nestjs/platform-express';
import helmet from 'helmet';

/** Giới hạn body JSON của BFF (Req 21.10): đúng 1 MiB; upload ảnh dùng multipart riêng (≤ 5 MB). */
export const JSON_BODY_LIMIT_BYTES = 1024 * 1024;

/** Header bảo mật (helmet) và giới hạn body JSON dùng chung cho main.ts và test; app phải tạo với `bodyParser: false`. */
export function applyHttpDefaults(app: NestExpressApplication): void {
  app.use(helmet());
  app.useBodyParser('json', { limit: JSON_BODY_LIMIT_BYTES });
  app.useBodyParser('urlencoded', {
    extended: false,
    limit: JSON_BODY_LIMIT_BYTES,
  });
}
