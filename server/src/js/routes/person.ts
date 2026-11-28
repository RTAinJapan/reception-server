import * as Express from 'express';
import { requirePermission } from '../lib/auth';
import { errorMessage, insert, selectAll } from '../lib/db';

const REQUIRED_KEYS = ['name', 'category', 'start_at', 'end_at', 'identifier', 'code'] as const;

/**
 * 観客(visitor) / 名札持ち(badgeholder) 共通のルーター
 * - GET  / : 一覧取得 (read)
 * - POST / : 登録 (write)
 */
const createPersonRouter = (table: 'visitor' | 'badgeholder') => {
  const router = Express.Router();

  router.get('/', requirePermission('read'), async (req, res) => {
    try {
      const data = await selectAll(table);
      return res.status(200).send({ status: 'ok', data });
    } catch (e) {
      console.warn(errorMessage(e));
      return res.status(500).send({ status: 'ng', data: errorMessage(e) });
    }
  });

  router.post('/', requirePermission('write'), async (req, res) => {
    const body = req.body || {};
    // validation
    for (const key of REQUIRED_KEYS) {
      if (!body[key]) {
        return res.status(400).send({ status: 'ng', data: `パラメータ未指定 ${key}` });
      }
    }

    const data: Record<string, string> = {};
    for (const key of REQUIRED_KEYS) {
      data[key] = String(body[key]);
    }

    try {
      await insert(table, data);
      return res.status(201).send({ status: 'ok', data });
    } catch (e) {
      console.warn(errorMessage(e));
      return res.status(500).send({ status: 'ng', data: errorMessage(e) });
    }
  });

  return router;
};

export default createPersonRouter;
