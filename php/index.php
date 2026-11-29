<?php
/**
 * RTA in Japan 受付サーバー (PHP版)
 *
 * GET  /visitor      観客一覧            (read)
 * POST /visitor      観客登録            (write)
 * GET  /badgeholder  名札持ち一覧        (read)
 * POST /badgeholder  名札持ち登録        (write)
 * GET  /accepted     受付済み一覧        (read)
 * POST /accepted     受付登録(1件/複数件) (read)  登録後の全データを返す
 *
 * /admin/            管理画面 (Discord ログイン)。lib/Admin.php
 */

require __DIR__ . '/lib/Config.php';
require __DIR__ . '/lib/Http.php';
require __DIR__ . '/lib/Auth.php';
require __DIR__ . '/lib/Db.php';
require __DIR__ . '/lib/Admin.php';

Config::load(__DIR__);
date_default_timezone_set((string)Config::get('timezone', 'Asia/Tokyo'));

$method = isset($_SERVER['REQUEST_METHOD']) ? strtoupper($_SERVER['REQUEST_METHOD']) : 'GET';

const PERSON_COLUMNS = ['id', 'name', 'category', 'start_at', 'end_at', 'identifier', 'code'];
const PERSON_REQUIRED = ['name', 'category', 'start_at', 'end_at', 'identifier', 'code'];
const ACCEPTED_COLUMNS = ['id', 'name', 'category', 'code', 'timestamp'];

/** @return Db */
function db()
{
    static $db = null;
    if ($db === null) {
        $db = new Db((string)Config::get('db_dsn'), (string)Config::get('db_user', ''), (string)Config::get('db_password', ''));
        if (Config::get('db_auto_migrate', true)) {
            $db->migrate();
        }
    }
    return $db;
}

/**
 * 日時文字列を 'Y-m-d H:i:s' に正規化する
 */
function normalizeDatetime($value, $key)
{
    // 'YYYY/MM/DD hh:mm:ss' や ISO 8601 など、年から始まる形式のみ受け付ける
    if (!preg_match('/^\d{4}[-\/]\d{1,2}[-\/]\d{1,2}/', (string)$value)) {
        throw new HttpError(400, "日時の形式が不正です {$key}");
    }
    try {
        $dt = new DateTime((string)$value);
    } catch (Exception $e) {
        throw new HttpError(400, "日時の形式が不正です {$key}");
    }
    return $dt->format('Y-m-d H:i:s');
}

/**
 * 必須項目チェック
 */
function requireKeys($item, array $keys)
{
    foreach ($keys as $key) {
        if (!is_array($item) || !isset($item[$key]) || $item[$key] === '' || is_array($item[$key])) {
            throw new HttpError(400, "パラメータ未指定 {$key}");
        }
    }
}

/**
 * 観客 / 名札持ち 1行分を検証する。問題がすべて issues に入る
 * @return array ['row' => array|null, 'issues' => [['field' => string|null, 'message' => string], ...]]
 */
function validatePersonRow($item)
{
    if (!is_array($item) || (count($item) > 0 && array_keys($item) === range(0, count($item) - 1))) {
        return ['row' => null, 'issues' => [['field' => null, 'message' => 'オブジェクトではありません']]];
    }
    $issues = [];
    $row = [];
    foreach (PERSON_REQUIRED as $key) {
        if (!isset($item[$key]) || $item[$key] === '') {
            $issues[] = ['field' => $key, 'message' => '値がありません'];
        } elseif (is_array($item[$key])) {
            $issues[] = ['field' => $key, 'message' => '文字列ではありません'];
        } else {
            $row[$key] = is_bool($item[$key]) ? ($item[$key] ? 'true' : 'false') : (string)$item[$key];
        }
    }
    foreach (['start_at', 'end_at'] as $key) {
        if (isset($row[$key])) {
            try {
                $row[$key] = normalizeDatetime($row[$key], $key);
            } catch (HttpError $e) {
                $issues[] = ['field' => $key, 'message' => "日時の形式が不正です ({$row[$key]})"];
            }
        }
    }
    return ['row' => count($issues) === 0 ? $row : null, 'issues' => $issues];
}

/**
 * 観客 / 名札持ち 1行分を検証して登録用の値に変換する
 * @return array
 * @throws HttpError 不正な場合(最初の問題)
 */
function toPersonRow($item)
{
    $result = validatePersonRow($item);
    if ($result['row'] === null) {
        $issue = $result['issues'][0];
        if ($issue['message'] === '値がありません') {
            throw new HttpError(400, "パラメータ未指定 {$issue['field']}");
        }
        throw new HttpError(400, ($issue['field'] !== null ? "{$issue['field']}: " : '') . $issue['message']);
    }
    return $result['row'];
}

function handlePerson($table, $method)
{
    if ($method === 'GET') {
        Auth::requirePermission('read');
        Http::send(200, 'ok', db()->selectAll($table, PERSON_COLUMNS, ['start_at', 'end_at']));
    }
    if ($method === 'POST') {
        Auth::requirePermission('write');
        $body = Http::jsonBody();
        $row = toPersonRow($body);
        $data = [];
        foreach (PERSON_REQUIRED as $key) {
            $data[$key] = (string)$body[$key];
        }
        db()->insertRows($table, [$row]);
        Http::send(201, 'ok', $data);
    }
    throw new HttpError(405, 'method not allowed');
}

function handleAccepted($method)
{
    if ($method === 'GET') {
        Auth::requirePermission('read');
        Http::send(200, 'ok', db()->selectAll('accepted', ACCEPTED_COLUMNS, ['timestamp']));
    }
    if ($method === 'POST') {
        Auth::requirePermission('read');
        $body = Http::jsonBody();
        // 1件(object) または複数件(array)
        $items = (count($body) > 0 && array_keys($body) === range(0, count($body) - 1)) ? $body : [$body];
        if (count($items) === 0) {
            throw new HttpError(400, 'データがありません');
        }
        $now = (new DateTime())->format('Y-m-d H:i:s.u');
        $rows = [];
        foreach ($items as $item) {
            requireKeys($item, ['name', 'category', 'code']);
            $rows[] = [
                'name' => (string)$item['name'],
                'category' => (string)$item['category'],
                'code' => (string)$item['code'],
                'timestamp' => $now,
            ];
        }
        db()->insertRows('accepted', $rows);
        // 現在の全データを返す
        Http::send(201, 'ok', db()->selectAll('accepted', ACCEPTED_COLUMNS, ['timestamp']));
    }
    throw new HttpError(405, 'method not allowed');
}

try {
    $route = Http::route();

    // 管理画面 (同一オリジンのみ。CORS は許可しない)
    if ($route === 'admin' || strpos($route, 'admin/') === 0) {
        Admin::handle(substr($route, strlen('admin/')) ?: '', $method);
    }

    // 受付アプリ等から呼ぶ API (別オリジンから呼ばれるため CORS を許可)
    Http::cors((string)Config::get('cors_origin', '*'));
    if ($method === 'OPTIONS') {
        http_response_code(204);
        exit;
    }

    switch ($route) {
        case 'visitor':
        case 'badgeholder':
            handlePerson($route, $method);
            break;
        case 'accepted':
            handleAccepted($method);
            break;
        case '':
            Http::send(200, 'ok', 'reception-server');
            break;
        default:
            throw new HttpError(404, 'not found');
    }
} catch (HttpError $e) {
    Http::send($e->status, 'ng', $e->getMessage());
} catch (Throwable $e) {
    error_log('[reception-server] ' . $e->getMessage());
    Http::send(500, 'ng', $e->getMessage());
}
