import * as Express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { AdminConfig, authenticate, authorizeUrl, configErrors, loadAdminConfig } from '../lib/discord';
import { AdminSession, SESSION_COOKIE, STATE_COOKIE, parseCookies, randomToken, setCookie, sign, verify } from '../lib/session';
import { deleteByIds, errorMessage, insert, selectAll, selectColumns } from '../lib/db';
import { PERSON_TABLES, PersonRow, PersonTable, isPersonTable, validatePersonRow } from '../lib/person';

/**
 * 管理画面
 * - GET  /admin/                   画面
 * - GET  /admin/login              Discord ログイン
 * - GET  /admin/callback           Discord からのリダイレクト先
 * - POST /admin/api/logout         ログアウト
 * - GET  /admin/api/me             ログイン中のユーザー
 * - GET  /admin/api/:table         一覧 (visitor | badgeholder | accepted)
 * - POST /admin/api/:table/import  JSON インポート(配列)。?dry_run=1 で検証のみ (visitor | badgeholder)
 * - POST /admin/api/:table/delete  削除 { ids: number[] } (visitor | badgeholder | accepted)
 */

/** 書き込み API で要求するヘッダ(CSRF 対策。クロスオリジンからは preflight で弾かれる) */
const CSRF_HEADER = 'x-requested-with';
const CSRF_VALUE = 'reception-admin';

/** 1回のインポートで扱う最大件数 */
const MAX_IMPORT_ROWS = 10000;

const TABLE_LABELS: Record<PersonTable, string> = { visitor: '観客', badgeholder: '名札持ち' };

const config: AdminConfig = loadAdminConfig();
const errors = configErrors(config);
const secure = config.redirectUri.startsWith('https://');

/**
 * 画面の HTML。server/admin/index.html (Docker では /app/admin/index.html)
 * php/admin/index.html と同じ内容にすること(CI でチェックしている)
 */
const findAdminHtml = () => {
  const candidates = [process.env.ADMIN_HTML, path.resolve('admin/index.html')];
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
  if (!html) return message(res, 500, '管理画面のファイル(server/admin/index.html)が見つかりません');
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

/** 一覧・削除ができるテーブル(受付履歴を含む) */
const isListTable = (table: string): table is PersonTable | 'accepted' => isPersonTable(table) || table === 'accepted';

api.get('/:table', async (req, res) => {
  const table = req.params.table;
  if (!isListTable(table)) return res.status(404).send({ status: 'ng', data: 'not found' });
  try {
    return res.send({ status: 'ok', data: await selectAll(table) });
  } catch (e) {
    return res.status(500).send({ status: 'ng', data: errorMessage(e) });
  }
});

/** インポートの問題1件 */
type ImportError = {
  /** 0 始まりの行番号 */
  index: number;
  name: string | null;
  code: string | null;
  /** 問題のある項目。行全体の問題なら null */
  field: string | null;
  message: string;
  /** 重複の相手(登録済みデータ、またはファイル内の行) */
  conflict?: { table: PersonTable; id: number; name: string } | { index: number };
};

/** レスポンスに含める問題の最大件数 */
const MAX_ERRORS = 1000;

const text = (value: any) => (value === undefined || value === null || typeof value === 'object' ? null : String(value));

/**
 * インポート。?dry_run=1 の場合は検証のみ行い登録しない
 * 不正な場合は { status: 'ng', data: メッセージ, errors: ImportError[] } を返す
 */
api.post('/:table/import', async (req, res) => {
  const table = req.params.table;
  if (!isPersonTable(table)) return res.status(404).send({ status: 'ng', data: 'not found' });
  const dryRun = req.query.dry_run === '1';

  const items = req.body;
  if (!Array.isArray(items) || items.length === 0) {
    return res.status(400).send({ status: 'ng', data: 'JSON は1件以上のオブジェクトの配列にしてください', errors: [] });
  }
  if (items.length > MAX_IMPORT_ROWS) {
    return res.status(400).send({ status: 'ng', data: `一度にインポートできるのは ${MAX_IMPORT_ROWS} 件までです`, errors: [] });
  }

  try {
    // 登録済みの code (観客・名札持ちの両方。受付アプリは両方を合わせて code で照合するため)
    const existing = new Map<string, { table: PersonTable; id: number; name: string }>();
    for (const t of PERSON_TABLES) {
      for (const row of await selectColumns<{ id: number; name: string; code: string }>(t, ['id', 'name', 'code'])) {
        if (!existing.has(row.code)) existing.set(row.code, { table: t, id: row.id, name: row.name });
      }
    }

    const rows: PersonRow[] = [];
    const problems: ImportError[] = [];
    const seen = new Map<string, number>();
    items.forEach((item, index) => {
      const { row, issues } = validatePersonRow(item);
      const isObject = item && typeof item === 'object' && !Array.isArray(item);
      const name = isObject ? text(item.name) : null;
      const code = isObject ? text(item.code) : null;
      for (const issue of issues) {
        problems.push({ index, name, code, field: issue.field, message: issue.message });
      }
      if (code !== null && code !== '') {
        const found = existing.get(code);
        if (found) {
          problems.push({ index, name, code, field: 'code', message: `登録済みの${TABLE_LABELS[found.table]}と重複しています`, conflict: found });
        } else if (seen.has(code)) {
          const first = seen.get(code)!;
          problems.push({ index, name, code, field: 'code', message: `ファイル内の ${first + 1} 行目と重複しています`, conflict: { index: first } });
        } else {
          seen.set(code, index);
        }
      }
      if (row) rows.push(row);
    });

    if (problems.length > 0) {
      const rowCount = new Set(problems.map((e) => e.index)).size;
      return res.status(400).send({
        status: 'ng',
        data: `${items.length} 件中 ${rowCount} 件に問題があるため登録できません`,
        errors: problems.slice(0, MAX_ERRORS),
        truncated: Math.max(0, problems.length - MAX_ERRORS),
      });
    }
    if (dryRun) {
      return res.send({ status: 'ok', data: { count: rows.length, dryRun: true } });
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
  if (!isListTable(table)) return res.status(404).send({ status: 'ng', data: 'not found' });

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
