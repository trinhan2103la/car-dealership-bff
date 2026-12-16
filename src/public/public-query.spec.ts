import { BadRequestException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { parseCarListQuery, SLUG } from './public-query.js';

const fieldsOf = (fn: () => unknown): string[] => {
  try {
    fn();
  } catch (error) {
    const body = (error as BadRequestException).getResponse() as {
      validationErrors: { members: string[] }[];
    };
    return body.validationErrors.flatMap((e) => e.members);
  }
  return [];
};

describe('parseCarListQuery', () => {
  it('chỉ cho qua khóa đã biết, đổi sang tên tham số của Core_API', () => {
    expect(
      parseCarListQuery({
        q: 'vios',
        brand: ['toyota', 'honda'],
        bodyType: 'SUV',
        seats: ['5', '7'],
        minPrice: '500000000',
        page: '2',
        pageSize: '24',
        sort: 'price_asc',
        evil: '1',
      }),
    ).toEqual({
      Q: 'vios',
      Brand: ['toyota', 'honda'],
      BodyType: ['SUV'],
      Seats: [5, 7],
      MinPrice: 500000000,
      Sort: 'price_asc',
      Page: 2,
      PageSize: 24,
    });
  });

  it('không có tham số thì trả đối tượng rỗng', () => {
    expect(parseCarListQuery({})).toEqual({});
  });

  it('báo TẤT CẢ tham số sai định dạng cùng lúc, theo tên tham số', () => {
    const fields = fieldsOf(() =>
      parseCarListQuery({ page: 'abc', pageSize: '1.5', seats: ['x'], minPrice: '1e9', q: 'a'.repeat(201) }),
    );
    expect(fields.sort()).toEqual(['minPrice', 'page', 'pageSize', 'q', 'seats']);
  });

  it('chặn mảng quá dài và chuỗi lọc quá dài', () => {
    expect(fieldsOf(() => parseCarListQuery({ brand: Array.from({ length: 21 }, () => 'a') }))).toEqual(['brand']);
    expect(fieldsOf(() => parseCarListQuery({ fuel: 'x'.repeat(201) }))).toEqual(['fuel']);
  });

  it('giá trị số khác (âm, lớn) vẫn là số nguyên hợp lệ về định dạng: nghiệp vụ do Core_API quyết định', () => {
    expect(parseCarListQuery({ page: '0', pageSize: '49', minPrice: '-1' })).toEqual({ Page: 0, PageSize: 49, MinPrice: -1 });
  });
});

describe('SLUG', () => {
  it.each(['vios', 'cr-v', 'a1-b2'])('nhận %s', (s) => expect(SLUG.test(s)).toBe(true));
  it.each(['Vios', 'a--b', '-a', 'a b', '../x', ''])('từ chối %j', (s) => expect(SLUG.test(s)).toBe(false));
});