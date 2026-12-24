import { createHash, createHmac } from 'crypto';

import { hash, verify } from 'argon2';
import { Request } from 'express';
import moment from 'moment';
import { customAlphabet } from 'nanoid';

import {
  DEFAULT_PERMISSION,
  GlCategory,
  GlNormalBalance,
  Resources,
} from '@libs/database';
import {
  DBClient,
  DBTransaction,
  RolePermissions,
} from '@libs/database/drizzle/types';

import { PaginationMeta } from '../types';

/**
 * Hashes data using Argon2
 */
export const hashData = async (data: string) => {
  return await hash(data);
};

/**
 * Verifies plain data against a stored hash
 * @param hash - The hashed string from your source e.g database
 * @param data - The plain text string to verify (e.g., from a login dto)
 * @returns boolean
 */
export const verifyHashData = async (
  hash: string,
  data: string,
): Promise<boolean> => {
  try {
    return await verify(hash, data);
  } catch (error) {
    // returns false if verification fails or data is malformed...
    return false;
  }
};

/**
 * helper to auto-assign the correct default normal balance based on GL category.
 */
export function getDefaultNormalBalance(category: GlCategory): GlNormalBalance {
  switch (category) {
    case GlCategory.Asset:
    case GlCategory.Expense:
      return GlNormalBalance.Debit;
    case GlCategory.Liability:
    case GlCategory.Equity:
    case GlCategory.Income:
      return GlNormalBalance.Credit;
  }
}

/**
 * generates a time-bucketed string based on a minute interval...
 * used for api call caching for flexible time, requestId with minute intervals...
 *
 * @param intervalMinutes The size of the time window in minutes (e.g., 5, 10, 15)
 * @param timeDelimiter the separator used between date-time segments (defaults to '_')
 * @returns A formatted date string suffix (e.g., "DD_MM_YY_HH_mm")
 */
export function getCacheTimeBucket(
  intervalMinutes: number = 5,
  timeDelimiter: '_' | '-' = '_',
): string {
  const currentMoment = moment();

  // convert the interval from minutes to milliseconds...
  const intervalMs = intervalMinutes * 60 * 1000;

  // get the absolute UNIX timestamp in milliseconds...
  const currentMs = currentMoment.valueOf();

  // Math.floor the absolute time into stable, sequential buckets...
  const bucketMs = Math.floor(currentMs / intervalMs) * intervalMs;

  // create a stable moment object from that bucketed timestamp...
  const bucketMoment = moment(bucketMs);

  // format it using standard date-time blocks...
  // result format: 23_06_26_11_50 (This will bridge hour/day boundaries flawlessly)....
  const formatPattern = `DD${timeDelimiter}MM${timeDelimiter}YY${timeDelimiter}HH${timeDelimiter}mm`;
  return bucketMoment.format(formatPattern);
}

export const randomHash = (length: number): string => {
  let result = '';
  const chars =
    'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  const charsLen = chars.length;

  for (let i = 0; i < length; i++) {
    result += chars.charAt(Math.floor(Math.random() * charsLen));
  }

  return result;
};

export const containsSpecialChars = (str) => {
  const re = /[ `!@#$%^&*()+\=\[\]{};':"\\|,.<>\/?~]/;

  return re.test(str);
};

export const randomNumberNano = (length = 11) => {
  const alphabet = '1234567890';
  const nanoid = customAlphabet(alphabet, length);
  return nanoid();
};

export const generateSecretKey = (prefix = 'nsk_') => {
  const entropy = customAlphabet('abcdef0123456789', 32)();

  return `${prefix}${entropy}${randomNumberNano(4)}`;
};

export const getRandomNumberBetween = (min: number, max: number) => {
  return Math.floor(Math.random() * (max - min + 1) + min);
};

export const generate256Hmac = (value: string, secret: string) => {
  return createHmac('sha256', secret).update(value).digest('hex');
};

export const generateSha512 = (value: string) => {
  return createHash('sha512').update(value, 'utf-8').digest('hex');
};

export const isObject = <T = Record<string, any>>(
  variable: any,
): variable is T => {
  if (!variable) return false;

  return Object.prototype.toString.call(variable) === '[object Object]';
};

export const isString = (variable: any): variable is string => {
  if (!variable) return false;

  return Object.prototype.toString.call(variable) === '[object String]';
};

export const isXML = (str) => /^\s*<[\s\S]*>/.test(str);

/**
 * Clean up internal SQL fields and ensure 'id' is consistent
 */
export function transformObject(data: any): any {
  if (!isObject(data) || data instanceof Date) {
    return data;
  }

  const forbiddenKeys = [
    'secretKey',
    'otpKey',
    'password',
    'deletedAt',
    'processor',
  ];

  const cleanData: object = Array.isArray(data) ? [] : {};

  if (Array.isArray(data)) {
    return data.map((item) => transformObject(item));
  }

  for (const key in data) {
    if (forbiddenKeys.includes(key)) continue;

    const value = data[key];

    if (isObject(value) && !(value instanceof Date)) {
      cleanData[key] = transformObject(value);
    } else {
      cleanData[key] = value;
    }
  }

  return cleanData;
}

export const formatReponse = (data: any) => {
  if (!data) return null;
  return transformObject(data);
};

export const isDefined = <T = any>(variable: any): variable is T => {
  if (
    variable !== 'null' &&
    variable !== 'undefined' &&
    variable !== undefined &&
    variable !== null &&
    variable !== false
  ) {
    // variable is defined and its value is not falsy, this will include 0
    return true;
  }

  return false;
};

export const isNumber = (str: any): str is number => {
  if (!isDefined(str)) return false;

  return !isNaN(parseFloat(str)) && !isNaN(str - 0);
};

export const isBoolean = (val) => {
  return (
    val === false ||
    val === 'false' ||
    val === 'true' ||
    val === true ||
    val instanceof Boolean ||
    typeof val === 'boolean'
  );
};

export const sanitizeRequestUrl = (req: Request) => {
  const url = new URL('https://./');
  url.hostname = req.hostname;
  url.pathname =
    req.baseUrl + (req.path === '/' ? '' : req.path) ||
    req.originalUrl ||
    req.url;

  url.protocol = req.protocol;

  url.search = new URLSearchParams(req.query as any) as any;

  return url.href.replace(/(password=).*?(&|$)/gi, '$1<hidden>$2');
};

//depreciated  MD5, SHA1, PKCS
export const generateRequestId = (str: string) =>
  createHash('MD5').update(str).digest('hex');

export const getIp = (req) => {
  // trust proxy sets ip to the remote client (not to the ip of the last reverse proxy server)

  let ip =
    req.headers['x-real-ip'] ||
    req.headers['x-forwarded-for']?.split(',').shift()?.trim() ||
    req.socket?.remoteAddress ||
    req.ip;

  if (ip.substring(0, 7) == '::ffff:') {
    // fix for if you have both ipv4 and ipv6
    ip = ip.substring(7);
  }

  return ip;
};

export const numberWithComma = (amount: number) => {
  return Number(amount).toLocaleString('en-NG', {
    minimumFractionDigits: 2,
  });
};

export const stripPhoneCountryCode = (phone: string): string => {
  if (phone) {
    // +234XXXXXXXXX -> 234XXXXXXXXX
    phone = phone.replace(/\D/g, '');

    if (phone.startsWith('234')) {
      //  234XXXXXXXXX -> 0XXXXXXXXX
      phone = '0' + phone.substring(3);
    }
  }

  return phone;
};

export const rebuildPermission = (
  incoming: Record<string, any>,
  defaultBool = false,
): RolePermissions => {
  // global default...
  const defaults = DEFAULT_PERMISSION;

  const sanitized: Record<string, Record<Resources | string, boolean>> = {};

  /**
   * we iterate over defaults to ensure we don't allow "garbage" resources
   * that aren't defined in our system.
   */

  Object.keys(defaults).forEach((resource) => {
    const defaultActions = defaults[resource];
    const incomingActions = incoming?.[resource] || {};

    sanitized[resource] = {};

    Object.keys(defaultActions).forEach((action) => {
      /**
       * we only accept the value if it's strictly a boolean.
       * otherwise, we default to the system default i.e false.
       * unless we want to create a super admin like permission
       */
      //
      const value = incomingActions[action];
      sanitized[resource][action] =
        typeof value === 'boolean' ? value : defaultBool;
    });
  });

  return sanitized as RolePermissions;
};

export const calculatePaginationMeta = (
  totalRecords: number,
  page: number,
  limit: number,
): PaginationMeta => {
  const totalPages = Math.ceil(totalRecords / limit);
  const previous = page > 1 ? page - 1 : null;
  const next = page < totalPages ? page + 1 : null;

  return {
    totalRecords,
    page,
    limit,
    totalPages,
    previous,
    next,
  };
};

export function emptyPaginatedResponse<T = never>(
  page: number,
  limit: number,
): {
  data: T[];
  meta: ReturnType<typeof calculatePaginationMeta>;
} {
  return {
    data: [],
    meta: calculatePaginationMeta(0, page, limit),
  };
}

export const isEmail = (variable: any): variable is string => {
  if (!isDefined(variable)) return false;

  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(variable);
};

export function updateMetaData<T extends Record<string, unknown>>(
  currentMeta: T | null | undefined,
  updates: Partial<T>,
): T {
  const base = (currentMeta ?? {}) as T;
  const result: Record<string, unknown> = { ...base };

  for (const [key, value] of Object.entries(updates)) {
    if (value === undefined) continue;

    const existingValue = result[key];
    const isPlainObject =
      typeof value === 'object' && value !== null && !Array.isArray(value);
    const isExistingPlainObject =
      typeof existingValue === 'object' &&
      existingValue !== null &&
      !Array.isArray(existingValue);

    if (isPlainObject && isExistingPlainObject) {
      result[key] = {
        ...(existingValue as Record<string, unknown>),
        ...(value as Record<string, unknown>),
      };
    } else {
      result[key] = value;
    }
  }

  return result as T;
}

export function toCamelCase(input: string): string {
  const cleaned = input
    .trim()
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_\s-]+/g, ' ')
    .toLowerCase();

  const [first = '', ...rest] = cleaned.split(' ').filter(Boolean);
  return (
    first +
    rest.map((word) => word.charAt(0).toUpperCase() + word.slice(1)).join('')
  );
}

export async function executeTransaction<T>(
  db: DBClient,
  callBackFn: (tx: DBTransaction) => Promise<T>,
  tx?: DBTransaction,
): Promise<T> {
  if (tx) return callBackFn(tx);
  return 'transaction' in db ? db.transaction(callBackFn) : callBackFn(db);
}
