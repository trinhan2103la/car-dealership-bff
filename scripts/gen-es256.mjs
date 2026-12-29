#!/usr/bin/env node
// Sinh cặp khóa ES256 (ECDSA P-256), chỉ in ra stdout, không ghi file. Khóa in dạng một dòng (xuống dòng thay bằng \n).
// Mặc định (Service_Credential BFF → Core_API): khóa riêng vào SERVICE_JWT_PRIVATE_KEY, khóa công khai đồng bộ tay sang SERVICE_JWT_PUBLIC_KEY của core.
// Tham số `admin` (access token Admin_Portal): khóa riêng vào ADMIN_JWT_PRIVATE_KEY, phải khác khóa Service_Credential, không gửi sang Core_API.
import { generateKeyPairSync } from 'node:crypto';

const admin = process.argv[2] === 'admin';
const { privateKey, publicKey } = generateKeyPairSync('ec', {
  namedCurve: 'prime256v1',
});

const privatePem = privateKey
  .export({ type: 'pkcs8', format: 'pem' })
  .toString()
  .trim();
const publicPem = publicKey
  .export({ type: 'spki', format: 'pem' })
  .toString()
  .trim();
const oneLine = (pem) => pem.replace(/\r?\n/g, '\\n');

console.log('# --- BFF secret (GIỮ BÍ MẬT, không commit) ---');
console.log(
  `${admin ? 'ADMIN_JWT_PRIVATE_KEY' : 'SERVICE_JWT_PRIVATE_KEY'}="${oneLine(privatePem)}"`,
);

if (!admin) {
  console.log('');
  console.log('# --- Core_API secret (khóa công khai, đồng bộ thủ công) ---');
  console.log(`SERVICE_JWT_PUBLIC_KEY="${oneLine(publicPem)}"`);
}
