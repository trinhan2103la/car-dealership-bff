import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { projectPublicSettings, PUBLIC_SETTING_KEYS } from './public-settings.js';

describe('projectPublicSettings (Req 16.9)', () => {
  it('bỏ contactEmail kể cả khi Core_API lỡ trả (giá trị hoặc null)', () => {
    expect(projectPublicSettings({ homeTitle: 'T', contactEmail: 'x@example.com' })).toEqual({ homeTitle: 'T' });
    expect(projectPublicSettings({ homeTitle: 'T', contactEmail: null })).toEqual({ homeTitle: 'T' });
    expect('contactEmail' in projectPublicSettings({ contactEmail: null })).toBe(false);
  });

  it('bỏ khóa null/undefined của khóa công khai, giữ mảng rỗng', () => {
    expect(projectPublicSettings({ logo: null, favicon: undefined, banners: [], socialLinks: [] })).toEqual({
      banners: [],
      socialLinks: [],
    });
  });

  it('đầu vào không phải object → {}', () => {
    for (const v of [null, undefined, 'x', 1, [], [{ homeTitle: 'T' }]]) {
      expect(projectPublicSettings(v)).toEqual({});
    }
  });

  it('property: kết quả chỉ chứa khóa công khai và không bao giờ có null, với đầu vào bất kỳ', () => {
    fc.assert(
      fc.property(fc.dictionary(fc.string(), fc.anything()), (input) => {
        const out = projectPublicSettings(input);
        return Object.keys(out).every((k) => (PUBLIC_SETTING_KEYS as readonly string[]).includes(k)) &&
          Object.values(out).every((v) => v !== null && v !== undefined);
      }),
      { numRuns: 500 },
    );
  });

  it('property: khóa công khai có giá trị thật thì được giữ nguyên', () => {
    fc.assert(
      fc.property(fc.constantFrom(...PUBLIC_SETTING_KEYS), fc.string({ minLength: 1 }), (key, value) => {
        return projectPublicSettings({ [key]: value, contactEmail: 'private@example.com' })[key] === value;
      }),
      { numRuns: 200 },
    );
  });
});