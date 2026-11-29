import * as Express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { AdminConfig, authenticate, authorizeUrl, configErrors, loadAdminConfig } from '../lib/discord';
import { AdminSession, SESSION_COOKIE, STATE_COOKIE, parseCookies, randomToken, setCookie, sign, verify } from '../lib/session';
import { deleteByIds, errorMessage, insert, selectAll, selectColumn } from '../lib/db';
import { PERSON_TABLES, PersonRow, isPersonTable, toPersonRow } from '../lib/person';

/**
 * 管理画面
 * - GET  /admin/                   画面
 * - GET  /admin/login              Discord ログイン
 * - GET  /admin/callback           Discord からのリダイレクト先
 * - POST /admin/api/logout         ログアウト
 * - GET  /admin/api/me             ログイン中のユーザー
 * - GET  /admin/api/:table         一覧 (visitor | badgeholder)
 * - POST /admin/api/:table/import  JSON インポート(配列)
 * - POST /admin/api/:table/delete  削除 { ids: number[] }
 */

/** 書き込み API で要求するヘッダ(CSRF 対策。クロスオリジンからは preflight で弾かれる) */
const CSRF_HEADER = 'x-requested-with';
const CSRF_VALUE = 'reception-admin';

/** 1回のインポートで扱う最大件数 */
const MAX_IMPORT_ROWS = 10000;

const config: AdminConfig = loadAdminConfig();
const errors = configErrors(config);
const secure = config.redirectUri.startsWith('https://');

/** 画面の HTML。リポジトリ直下の admin/index.html (Docker では /app/admin/index.html) */
const findAdminHtml = () => {
  const candidates = [process.env.ADMIN_HTML, path.resolve('admin/index.html'), path.resolve('../admin/index.html')];
  return candidates.find((p) => p && fs.existsSync(p));
};

const message = (res: Express.Response, status: number, text: string) => {
  res.status(status).type('html').send(`<!doctype html><meta charset="utf-8"><title>受付データ管理</title><p>${text}</p><p><a href="./">戻る</a></p>`);
};

const router = Express.Router();

// 管理画面はキャッシュさせない
router.use((req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});

router.get('/', (req, res) => {
  // 相対パスで API を呼ぶため、末尾スラッシュを付ける
  if (!req.originalUrl.split('?')[0].endsWith('/')) {
    return res.redirect(301, `${req.baseUrl}/`);
  }
  const html = findAdminHtml();
  if (!html) return message(res, 500, '管理画面のファイル(admin/index.html)が見つかりません');
  return res.sendFile(html);
});

router.get('/login', (req, res) => {
  if (errors.length > 0) {
    return message(res, 503, `管理画面が設定されていません: ${errors.join(', ')}`);
  }
  const state = randomToken();
  setCookie(res, STATE_COOKIE, state, 600, secure, '/');
  return res.redirect(authorizeUrl(config, state));
});

router.get('/callback', async (req, res) => {
  if (errors.length > 0) {
    return message(res, 503, `管理画面が設定されていません: ${errors.join(', ')}`);
  }
  const cookies = parseCookies(req);
  const state = String(req.query.state || '');
  setCookie(res, STATE_COOKIE, '', 0, secure, '/');

  if (req.query.error) {
    return message(res, 400, 'Discord ログインがキャンセルされました');
  }
  if (!state || state !== cookies[STATE_COOKIE]) {
    return message(res, 400, 'ログイン要求が不正です。もう一度ログインしてください');
  }
  try {
    const { user, allowed } = await authenticate(config, String(req.query.code || ''));
    if (!allowed) {
      console.warn(`[admin] denied: ${user.id} ${user.username}`);
      return message(res, 403, `このアカウント(${user.username})には管理画面の権限がありません`);
    }
    const session: AdminSession = {
      id: user.id,
      name: user.global_name || user.username,
      exp: Math.floor(Date.now() / 1000) + config.sessionTtl,
    };
    setCookie(res, SESSION_COOKIE, sign(config.sessionSecret, session), config.sessionTtl, secure, '/');
    console.log(`[admin] login: ${user.id} ${user.username}`);
    return res.redirect('./');
  } catch (e) {
    console.warn(e.message);
    return message(res, 502, e.message);
  }
});

const api = Express.Router();

// 認証
api.use((req, res, next) => {
  if (errors.length > 0) {
    return res.status(503).send({ status: 'ng', data: `管理画面が設定されていません: ${errors.join(', ')}` });
  }
  const session = verify<AdminSession>(config.sessionSecret, parseCookies(req)[SESSION_COOKIE]);
  if (!session) {
    return res.status(401).send({ status: 'ng', data: 'ログインしてください' });
  }
  if (req.method !== 'GET' && req.headers[CSRF_HEADER] !== CSRF_VALUE) {
    return res.status(403).send({ status: 'ng', data: 'invalid request' });
  }
  res.locals.session = session;
  return next();
});

api.post('/logout', (req, res) => {
  setCookie(res, SESSION_COOKIE, '', 0, secure, '/');
  return res.send({ status: 'ok', data: null });
});

api.get('/me', (req, res) => {
  const session: AdminSession = res.locals.session;
  return res.send({ status: 'ok', data: { id: session.id, name: session.name } });
});

api.get('/:table', async (req, res) => {
  const table = req.params.table;
  if (!isPersonTable(table)) return res.status(404).send({ status: 'ng', data: 'not found' });
  try {
    return res.send({ status: 'ok', data: await selectAll(table) });
  } catch (e) {
    return res.status(500).send({ status: 'ng', data: errorMessage(e) });
  }
});

api.post('/:table/import', async (req, res) => {
  const table = req.params.table;
  if (!isPersonTable(table)) return res.status(404).send({ status: 'ng', data: 'not found' });

  const items = req.body;
  if (!Array.isArray(items) || items.length === 0) {
    return res.status(400).send({ status: 'ng', data: 'JSON は1件以上のオブジェクトの配列にしてください' });
  }
  if (items.length > MAX_IMPORT_ROWS) {
    return res.status(400).send({ status: 'ng', data: `一度にインポートできるのは ${MAX_IMPORT_ROWS} 件までです` });
  }

  try {
    // 登録済みの code (観客・名札持ちの両方。受付アプリは両方を合わせて code で照合するため)
    const existing = new Set<string>();
    for (const t of PERSON_TABLES) {
      for (const code of await selectColumn(t, 'code')) existing.add(code);
    }

    const rows: PersonRow[] = [];
    const problems: string[] = [];
    const seen = new Set<string>();
    items.forEach((item, index) => {
      try {
        const row = toPersonRow(item);
        if (existing.has(row.code)) throw new Error(`code が登録済みです (${row.code})`);
        if (seen.has(row.code)) throw new Error(`code がファイル内で重複しています (${row.code})`);
        seen.add(row.code);
        rows.push(row);
      } catch (e) {
        problems.push(`${index + 1}件目: ${e.message}`);
      }
    });
    if (problems.length > 0) {
      const head = problems.slice(0, 20);
      if (problems.length > head.length) head.push(`ほか ${problems.length - head.length} 件`);
      return res.status(400).send({ status: 'ng', data: `不正なデータがあるため登録しませんでした\n${head.join('\n')}` });
    }

    // PostgREST は1リクエストを1トランザクションで処理するため、全件登録か全件失敗のどちらか
    await insert(table, rows);
    console.log(`[admin] import ${table} ${rows.length} rows by ${res.locals.session.id}`);
    return res.status(201).send({ status: 'ok', data: { count: rows.length } });
  } catch (e) {
    return res.status(500).send({ status: 'ng', data: errorMessage(e) });
  }
});

api.post('/:table/delete', async (req, res) => {
  const table = req.params.table;
  if (!isPersonTable(table)) return res.status(404).send({ status: 'ng', data: 'not found' });

  const ids = req.body?.ids;
  if (!Array.isArray(ids) || ids.length === 0 || !ids.every((id) => Number.isSafeInteger(id) && id > 0)) {
    return res.status(400).send({ status: 'ng', data: 'ids を指定してください' });
  }
  try {
    const count = await deleteByIds(table, ids);
    console.log(`[admin] delete ${table} ${count} rows by ${res.locals.session.id}`);
    return res.send({ status: 'ok', data: { count } });
  } catch (e) {
    return res.status(500).send({ status: 'ng', data: errorMessage(e) });
  }
});

router.use('/api', api);

export const adminConfigErrors = errors;
export default router;
