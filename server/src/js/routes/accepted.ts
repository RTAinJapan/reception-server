import * as Express from 'express';
import { requirePermission } from '../lib/auth';
import { errorMessage, insert, selectAll } from '../lib/db';

const router = Express.Router();

/** 受付済み一覧取得 */
router.get('/', requirePermission('read'), async (req, res) => {
  try {
    const data = await selectAll('accepted');
    return res.status(200).send({ status: 'ok', data });
  } catch (e) {
    console.warn(errorMessage(e));
    return res.status(500).send({ status: 'ng', data: errorMessage(e) });
  }
});

/**
 * 受付登録。受付アプリから使うため read 権限で可。
 * 1件(object) または複数件(array) を受け付け、登録後の全データを返す。
 */
router.post('/', requirePermission('read'), async (req, res) => {
  const body = req.body;
  const items: any[] = Array.isArray(body) ? body : [body];

  if (items.length === 0) {
    return res.status(400).send({ status: 'ng', data: 'データがありません' });
  }
  const rows: { name: string; category: string; code: string }[] = [];
  for (const item of items) {
    for (const key of ['name', 'category', 'code']) {
      if (!item || !item[key]) {
        return res.status(400).send({ status: 'ng', data: `パラメータ未指定 ${key}` });
      }
    }
    rows.push({ name: String(item.name), category: String(item.category), code: String(item.code) });
  }

  try {
    await insert('accepted', rows);
    // 現在の全データを返す
    const data = await selectAll('accepted');
    return res.status(201).send({ status: 'ok', data });
  } catch (e) {
    console.warn(errorMessage(e));
    return res.status(500).send({ status: 'ng', data: errorMessage(e) });
  }
});

export default router;
