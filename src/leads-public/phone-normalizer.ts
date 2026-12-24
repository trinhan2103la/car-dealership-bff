/**
 * Chuẩn hóa số điện thoại VN (Normalized_Phone), cùng luật với `PhoneNumber.TryNormalize` của Core_API: bỏ dấu cách, dấu
 * chấm, dấu gạch nối; phần còn lại phải là `0` | `84` | `+84` rồi đúng 9 chữ số ASCII. Kết quả `+84` + 9 chữ số.
 * Mọi ký tự khác (tab, xuống dòng, ngoặc, chữ, chữ số không phải ASCII) → `null`.
 * Bộ test dùng bản sao `phone.json` (gốc ở car-dealership-web/packages/contracts/test-vectors/phone.json).
 */
export function normalizePhone(input: unknown): string | null {
  if (typeof input !== 'string') return null;
  const compact = input.replace(/[ .-]/g, '');
  const match = /^(?:\+84|84|0)([0-9]{9})$/.exec(compact);
  return match ? `+84${match[1]}` : null;
}
