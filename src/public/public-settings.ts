/** Khóa Website_Setting công khai mà Public_Website được thấy (Req 16.9), khớp `SiteSettingsSchema` của Core; `contactEmail` cố ý không có. */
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

/** Phòng thủ nhiều lớp: chỉ cho qua khóa công khai và bỏ khóa null, kể cả khi Core_API lỡ trả `contactEmail: null`. Hàm thuần, không ném. */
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