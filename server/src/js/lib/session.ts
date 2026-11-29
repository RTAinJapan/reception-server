import crypto from 'node:crypto';
import * as Express from 'express';

/**
 * 署名付き Cookie による管理画面のセッション。
 * サーバー側に状態を持たない(HMAC-SHA256 で改ざんを検知する)。
 */

export type AdminSession = {
  /** Discord ユーザーID */
  id: string;
  /** 表示名 */
  name: string;
  /** 有効期限(UNIX秒) */
  exp: number;
};

export const SESSION_COOKIE = 'rs_admin';
export const STATE_COOKIE = 'rs_admin_state';

const b64url = (buf: Buffer | string) => Buffer.from(buf).toString('base64url');

const hmac = (secret: string, data: string) => crypto.createHmac('sha256', secret).update(data).digest('base64url');

export const sign = (secret: string, payload: object): string => {
  const body = b64url(JSON.stringify(payload));
  return `${body}.${hmac(secret, body)}`;
};

export const verify = <T extends { exp: number }>(secret: string, token: string | undefined): T | null => {
  if (!token) return null;
  const [body, sig] = token.split('.');
  if (!body || !sig) return null;
  const expected = Buffer.from(hmac(secret, body));
  const actual = Buffer.from(sig);
  if (expected.length !== actual.length || !crypto.timingSafeEqual(expected, actual)) return null;
  try {
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as T;
    if (typeof payload.exp !== 'number' || payload.exp < Date.now() / 1000) return null;
    return payload;
  } catch {
    return null;
  }
};

export const randomToken = () => crypto.randomBytes(24).toString('base64url');

export const parseCookies = (req: Express.Request): Record<string, string> => {
  const result: Record<string, string> = {};
  const header = req.headers.cookie;
  if (!header) return result;
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index < 0) continue;
    const key = part.slice(0, index).trim();
    const value = part.slice(index + 1).trim();
    try {
      result[key] = decodeURIComponent(value);
    } catch {
      result[key] = value;
    }
  }
  return result;
};

/**
 * Cookie をセットする
 * @param maxAge 秒。0 で削除
 */
export const setCookie = (res: Express.Response, name: string, value: string, maxAge: number, secure: boolean, path: string) => {
  const attrs = [`${name}=${encodeURIComponent(value)}`, `Path=${path}`, `Max-Age=${maxAge}`, 'HttpOnly', 'SameSite=Lax'];
  if (secure) attrs.push('Secure');
  res.append('Set-Cookie', attrs.join('; '));
};
