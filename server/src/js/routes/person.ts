import * as Express from 'express';
import { requirePermission } from '../lib/auth';
import { errorMessage, insert, selectAll } from '../lib/db';
import { PersonRow, PersonTable, toPersonRow } from '../lib/person';

/**
 * 観客(visitor) / 名札持ち(badgeholder) 共通のルーター
 * - GET  / : 一覧取得 (read)
 * - POST / : 登録 (write)
 */
const createPersonRouter = (table: PersonTable) => {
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
    let data: PersonRow;
    try {
      data = toPersonRow(req.body || {});
    } catch (e) {
      return res.status(400).send({ status: 'ng', data: e.message });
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
