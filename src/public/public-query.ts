import { BadRequestException } from '@nestjs/common';

/**
 * Tham số danh sách xe công khai (Req 2). BFF chỉ kiểm ĐỊNH DẠNG (số nguyên, độ dài, số phần tử) và chỉ cho qua các
 * khóa đã biết; quy tắc nghiệp vụ (page ≥ 1, pageSize 1–48, sort hỗ trợ, min ≤ max, brand tồn tại) do Core_API quyết định
 * và trả 400 cùng định dạng lỗi theo tham số (Req 2.17).
 */
export interface CarListQuery {
  Q?: string;
  Brand?: string[];
  BodyType?: string[];
  Fuel?: string[];
  Transmission?: string[];
  Seats?: number[];
  MinPrice?: number;
  MaxPrice?: number;
  Sort?: string;
  Page?: number;
  PageSize?: number;
}

const MAX_TEXT = 200;
const MAX_ITEMS = 20;
const INTEGER = /^-?\d{1,15}$/;

type Raw = Record<string, unknown>;
type FieldError = { message: string; members: string[] };

function texts(value: unknown): string[] | undefined {
  if (value === undefined) return undefined;
  const list = (Array.isArray(value) ? value : [value]).filter(
    (v): v is string => typeof v === 'string',
  );
  return list;
}

/** Hợp lệ khi toàn bộ phần tử là chuỗi không quá dài; số phần tử bị chặn để không tạo URL khổng lồ tới Core_API. */
function textList(raw: Raw, key: string, errors: FieldError[]): string[] | undefined {
  const list = texts(raw[key]);
  if (list === undefined) return undefined;
  if (list.length > MAX_ITEMS || list.some((v) => v.length > MAX_TEXT)) {
    errors.push({ message: 'Giá trị không hợp lệ.', members: [key] });
    return undefined;
  }
  return list.length > 0 ? list : undefined;
}

function integer(raw: Raw, key: string, errors: FieldError[]): number | undefined {
  const value = raw[key];
  if (value === undefined || value === '') return undefined;
  if (typeof value !== 'string' || !INTEGER.test(value)) {
    errors.push({ message: 'Phải là số nguyên.', members: [key] });
    return undefined;
  }
  return Number(value);
}

export function parseCarListQuery(raw: Raw): CarListQuery {
  const errors: FieldError[] = [];

  const q = typeof raw.q === 'string' ? raw.q : undefined;
  if (raw.q !== undefined && (q === undefined || q.length > MAX_TEXT)) {
    errors.push({ message: 'Giá trị không hợp lệ.', members: ['q'] });
  }
  const sort = typeof raw.sort === 'string' ? raw.sort : undefined;
  if (raw.sort !== undefined && (sort === undefined || sort.length > 50)) {
    errors.push({ message: 'Giá trị không hợp lệ.', members: ['sort'] });
  }

  const seatsRaw = texts(raw.seats);
  let seats: number[] | undefined;
  if (seatsRaw !== undefined) {
    if (seatsRaw.length > MAX_ITEMS || seatsRaw.some((s) => !INTEGER.test(s))) {
      errors.push({ message: 'Phải là số nguyên.', members: ['seats'] });
    } else if (seatsRaw.length > 0) {
      seats = seatsRaw.map(Number);
    }
  }

  const query: CarListQuery = {
    Q: q,
    Brand: textList(raw, 'brand', errors),
    BodyType: textList(raw, 'bodyType', errors),
    Fuel: textList(raw, 'fuel', errors),
    Transmission: textList(raw, 'transmission', errors),
    Seats: seats,
    MinPrice: integer(raw, 'minPrice', errors),
    MaxPrice: integer(raw, 'maxPrice', errors),
    Sort: sort,
    Page: integer(raw, 'page', errors),
    PageSize: integer(raw, 'pageSize', errors),
  };

  if (errors.length > 0) {
    throw new BadRequestException({ code: 'Validation', validationErrors: errors });
  }
  // Bỏ khóa không có giá trị để không gửi `Q=undefined` tới Core_API.
  return Object.fromEntries(Object.entries(query).filter(([, v]) => v !== undefined)) as CarListQuery;
}

/** Slug dài tối đa 100, chỉ chữ thường/số/gạch nối: sai thì Core_API cũng trả 404, BFF chặn sớm để khỏi gọi. */
export const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;