/**
 * Các khóa Website_Setting CÔNG KHAI mà Public_Website được thấy (Req 16.9). Khớp `SiteSettingsSchema` của Core_API.
 * `contactEmail` cố ý KHÔNG có ở đây: khóa không công khai.
 */
export const PUBLIC_SETTING_KEYS = [
  'logo',
  'favicon',
  'banners',
  'homeTitle',
  'homeDescription',
  'hotline',
  'companyAddress',
  'socialLinks',
  'seoTitle',
  'seoDescription',
] as const;

/**
 * Phòng thủ nhiều lớp: dù Core_API đã chỉ trả khóa công khai, BFF vẫn chỉ cho qua danh sách trên và bỏ khóa null,
 * nên khóa không công khai vắng mặt HOÀN TOÀN (kể cả khi Core_API lỡ trả `contactEmail: null`).
 * Hàm thuần, không bao giờ ném.
 */
export function projectPublicSettings(body: unknown): Record<string, unknown> {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    return {};
  }
  const source = body as Record<string, unknown>;
  const result: Record<string, unknown> = {};
  for (const key of PUBLIC_SETTING_KEYS) {
    const value = source[key];
    if (value !== undefined && value !== null) {
      result[key] = value;
    }
  }
  return result;
}