// Sinh cấu hình dùng-một-lần cho integration test xuyên tầng (BFF + Core_API + PostgreSQL), task 8.10.
// Ghi vào .integration/ (đã gitignore):
//   compose.env  -> docker compose --env-file (khởi động postgres + migrator + core-api của repo core)
//   stack.json   -> test/analytics-integration.e2e-spec.ts đọc (URL, edge key, khóa riêng, chuỗi kết nối DB)
// Mọi bí mật sinh ngẫu nhiên mỗi lần chạy, không có giá trị cố định nào trong repo.
// Dùng: node scripts/gen-integration-env.mjs
import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dir = resolve(root, '.integration');
mkdirSync(dir, { recursive: true });

// Cổng khác mặc định để không va chạm với Postgres/Core cục bộ đang chạy.
const POSTGRES_PORT = process.env.IT_POSTGRES_PORT ?? '55432';
const CORE_API_PORT = process.env.IT_CORE_API_PORT ?? '58080';
const OBJECT_STORAGE_PORT = process.env.IT_OBJECT_STORAGE_PORT ?? '59090';

const hex = (bytes) => randomBytes(bytes).toString('hex');
const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
const privateKeyPem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
const publicKeySpkiBase64 = publicKey.export({ type: 'spki', format: 'der' }).toString('base64');

const dbPassword = hex(12);
const dbAppPassword = hex(12);
const edgeKey = hex(24);

const compose = {
  POSTGRES_USER: 'cdp',
  POSTGRES_PASSWORD: dbPassword,
  POSTGRES_DB: 'cdp',
  POSTGRES_PORT,
  DB_APP_USER: 'cdp_app',
  DB_APP_PASSWORD: dbAppPassword,
  ASPNETCORE_ENVIRONMENT: 'Production',
  CORE_API_PORT,
  CORE_API_SELF_URL: `http://127.0.0.1:${CORE_API_PORT}`,
  SEED_SUPERADMIN_EMAIL: 'integration-admin@example.com',
  SEED_SUPERADMIN_PASSWORD: `Aa1!${hex(12)}`,
  SEED_ENVIRONMENT: 'dev',
  EDGE_KEY: edgeKey,
  SERVICE_JWT_PUBLIC_KEY: publicKeySpkiBase64,
  STRING_ENCRYPTION_PASSPHRASE: hex(16),
  OBJECT_STORAGE_PORT,
};
writeFileSync(
  resolve(dir, 'compose.env'),
  Object.entries(compose).map(([k, v]) => `${k}=${v}`).join('\n') + '\n',
);

writeFileSync(
  resolve(dir, 'stack.json'),
  JSON.stringify(
    {
      coreUrl: `http://127.0.0.1:${CORE_API_PORT}`,
      edgeKey,
      serviceJwtPrivateKeyPem: privateKeyPem,
      databaseUrl: `postgres://cdp:${dbPassword}@127.0.0.1:${POSTGRES_PORT}/cdp`,
    },
    null,
    2,
  ),
);

console.log(`Đã ghi ${dir}\\compose.env và stack.json (cổng core ${CORE_API_PORT}, postgres ${POSTGRES_PORT}).`);
