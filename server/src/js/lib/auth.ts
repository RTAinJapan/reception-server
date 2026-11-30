import * as Express from 'express';
import crypto from 'node:crypto';

/**
 * 権限レベル
 * - read : 受付アプリ用。参照系 API と受付記録(POST /accepted)
 * - write: 管理用。名簿登録・メール送信を含む全 API
 */
export type Permission = 'read' | 'write';

const safeEqual = (a: string, b: string): boolean => {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ab.length !== bb.length) return false;
  return crypto.timingSafeEqual(ab, bb);
};

/**
 * リクエストのトークンが持つ権限を判定する
 * @returns 権限。トークン不一致なら null
 */
export const resolvePermission = (reqToken: string | undefined): Permission | null => {
  const readToken = process.env.READ_TOKEN || '';
  const writeToken = process.env.WRITE_TOKEN || '';
  const token = reqToken || '';

  // 両方未設定: 認証なし(開発用)
  if (!writeToken && !readToken) return 'write';

  if (writeToken && safeEqual(token, writeToken)) return 'write';
  if (readToken && safeEqual(token, readToken)) return 'read';

  // READ_TOKEN 未設定: 参照系は認証なし
  // (WRITE_TOKEN 未設定で READ_TOKEN のみ設定した場合、書き込みは誰もできない)
  if (!readToken) return 'read';
  return null;
};

/**
 * 指定した権限を要求するミドルウェア
 */
export const requirePermission = (required: Permission) => (req: Express.Request, res: Express.Response, next: Express.NextFunction) => {
  const header = req.headers['x-app-token'];
  const reqToken = Array.isArray(header) ? header[0] : header;
  const permission = resolvePermission(reqToken);

  if (permission === 'write' || (permission === 'read' && required === 'read')) {
    return next();
  }
  return res.status(permission ? 403 : 401).send({
    status: 'ng',
    data: 'invalid token',
  });
};
