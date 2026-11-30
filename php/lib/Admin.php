<?php

/**
 * 管理画面 (Discord ログイン)
 *
 * GET  admin/                   画面
 * GET  admin/login              Discord ログイン
 * GET  admin/callback           Discord からのリダイレクト先
 * POST admin/api/logout         ログアウト
 * GET  admin/api/me             ログイン中のユーザー
 * GET  admin/api/{table}        一覧 (visitor | badgeholder | accepted)
 * POST admin/api/{table}/import JSON インポート(配列)。?dry_run=1 で検証のみ
 * POST admin/api/{table}/delete 削除 { ids: number[] } (visitor | badgeholder | accepted)
 *
 * セッションは署名付き Cookie (HMAC-SHA256) で、サーバー側に状態を持たない。
 */
class Admin
{
    const SESSION_COOKIE = 'rs_admin';
    const STATE_COOKIE = 'rs_admin_state';
    /** 書き込み API で要求するヘッダ(CSRF 対策) */
    const CSRF_VALUE = 'reception-admin';
    const MAX_IMPORT_ROWS = 10000;
    /** レスポンスに含める問題の最大件数 */
    const MAX_ERRORS = 1000;
    const TABLE_LABELS = ['visitor' => '観客', 'badgeholder' => '名札持ち'];
    const TABLES = ['visitor', 'badgeholder'];

    // ---------- 設定 ----------

    private static function listConfig($key)
    {
        $value = Config::get($key, '');
        $items = is_array($value) ? $value : explode(',', (string)$value);
        return array_values(array_filter(array_map('trim', array_map('strval', $items)), 'strlen'));
    }

    private static function config()
    {
        return [
            'client_id' => (string)Config::get('discord_client_id', ''),
            'client_secret' => (string)Config::get('discord_client_secret', ''),
            'redirect_uri' => (string)Config::get('discord_redirect_uri', ''),
            'guild_id' => (string)Config::get('discord_guild_id', ''),
            'user_ids' => self::listConfig('admin_user_ids'),
            'role_ids' => self::listConfig('admin_role_ids'),
            'session_secret' => (string)Config::get('session_secret', ''),
            'session_ttl' => (int)Config::get('session_ttl', 12 * 60 * 60),
            'api_base' => rtrim((string)Config::get('discord_api_base', 'https://discord.com/api/v10'), '/'),
            'authorize_url' => (string)Config::get('discord_authorize_url', 'https://discord.com/oauth2/authorize'),
        ];
    }

    /** 設定の不備。問題なければ空配列 */
    private static function configErrors(array $c)
    {
        $errors = [];
        if ($c['client_id'] === '') $errors[] = 'discord_client_id';
        if ($c['client_secret'] === '') $errors[] = 'discord_client_secret';
        if ($c['redirect_uri'] === '') $errors[] = 'discord_redirect_uri';
        if (strlen($c['session_secret']) < 16) $errors[] = 'session_secret (16文字以上)';
        if (count($c['user_ids']) === 0 && count($c['role_ids']) === 0) $errors[] = 'admin_user_ids または admin_role_ids';
        if (count($c['role_ids']) > 0 && $c['guild_id'] === '') $errors[] = 'discord_guild_id (admin_role_ids を使う場合)';
        return $errors;
    }

    // ---------- ルーティング ----------

    /**
     * @param string $sub 'admin/' 以降のパス
     */
    public static function handle($sub, $method)
    {
        header('Cache-Control: no-store');
        $c = self::config();
        $errors = self::configErrors($c);

        if ($sub === '') {
            self::page();
        }
        if ($sub === 'login' && $method === 'GET') {
            if ($errors) self::message(503, '管理画面が設定されていません: ' . implode(', ', $errors));
            self::login($c);
        }
        if ($sub === 'callback' && $method === 'GET') {
            if ($errors) self::message(503, '管理画面が設定されていません: ' . implode(', ', $errors));
            self::callback($c);
        }
        if (strpos($sub, 'api/') === 0) {
            if ($errors) throw new HttpError(503, '管理画面が設定されていません: ' . implode(', ', $errors));
            self::api(substr($sub, 4), $method, $c);
        }
        throw new HttpError(404, 'not found');
    }

    // ---------- 画面 ----------

    private static function page()
    {
        // 相対パスで API を呼ぶため、末尾スラッシュを付ける(?route= 形式は除く)
        $uri = isset($_SERVER['REQUEST_URI']) ? $_SERVER['REQUEST_URI'] : '';
        $path = (string)parse_url($uri, PHP_URL_PATH);
        if (!isset($_GET['route']) && substr($path, -1) !== '/') {
            header('Location: ' . $path . '/', true, 301);
            exit;
        }
        foreach ([__DIR__ . '/../admin/index.html'] as $file) {
            if (is_file($file)) {
                header('Content-Type: text/html; charset=utf-8');
                readfile($file);
                exit;
            }
        }
        self::message(500, '管理画面のファイルが見つかりません。php/admin/index.html を、index.php と同じ階層の admin フォルダに置いてください');
    }

    private static function message($status, $text)
    {
        http_response_code($status);
        header('Content-Type: text/html; charset=utf-8');
        echo '<!doctype html><meta charset="utf-8"><title>受付データ管理</title><p>'
            . htmlspecialchars($text, ENT_QUOTES, 'UTF-8') . '</p><p><a href="./">戻る</a></p>';
        exit;
    }

    // ---------- ログイン ----------

    private static function login(array $c)
    {
        $state = self::randomToken();
        self::setCookie(self::STATE_COOKIE, $state, 600, $c);
        $params = [
            'response_type' => 'code',
            'client_id' => $c['client_id'],
            'scope' => count($c['role_ids']) > 0 ? 'identify guilds.members.read' : 'identify',
            'redirect_uri' => $c['redirect_uri'],
            'state' => $state,
            'prompt' => 'none',
        ];
        header('Location: ' . $c['authorize_url'] . '?' . http_build_query($params, '', '&', PHP_QUERY_RFC3986), true, 302);
        exit;
    }

    private static function callback(array $c)
    {
        $state = isset($_GET['state']) ? (string)$_GET['state'] : '';
        $expected = isset($_COOKIE[self::STATE_COOKIE]) ? (string)$_COOKIE[self::STATE_COOKIE] : '';
        self::setCookie(self::STATE_COOKIE, '', 0, $c);

        if (isset($_GET['error'])) {
            self::message(400, 'Discord ログインがキャンセルされました');
        }
        if ($state === '' || $expected === '' || !hash_equals($expected, $state)) {
            self::message(400, 'ログイン要求が不正です。もう一度ログインしてください');
        }

        try {
            $token = self::request('POST', $c['api_base'] . '/oauth2/token', [], http_build_query([
                'grant_type' => 'authorization_code',
                'code' => isset($_GET['code']) ? (string)$_GET['code'] : '',
                'redirect_uri' => $c['redirect_uri'],
                'client_id' => $c['client_id'],
                'client_secret' => $c['client_secret'],
            ]));
            if ($token['status'] !== 200 || empty($token['json']['access_token'])) {
                throw new RuntimeException("Discord のトークン取得に失敗しました ({$token['status']})");
            }
            $auth = ['Authorization: Bearer ' . $token['json']['access_token']];

            $me = self::request('GET', $c['api_base'] . '/users/@me', $auth);
            if ($me['status'] !== 200 || empty($me['json']['id'])) {
                throw new RuntimeException("Discord のユーザー取得に失敗しました ({$me['status']})");
            }
            $user = $me['json'];
            $userId = (string)$user['id'];

            $allowed = in_array($userId, $c['user_ids'], true);
            if (!$allowed && count($c['role_ids']) > 0) {
                $member = self::request('GET', $c['api_base'] . '/users/@me/guilds/' . rawurlencode($c['guild_id']) . '/member', $auth);
                // サーバーに参加していない場合は 404 等になる
                $roles = ($member['status'] === 200 && isset($member['json']['roles']) && is_array($member['json']['roles'])) ? $member['json']['roles'] : [];
                $allowed = count(array_intersect(array_map('strval', $roles), $c['role_ids'])) > 0;
            }
        } catch (RuntimeException $e) {
            error_log('[reception-server admin] ' . $e->getMessage());
            self::message(502, $e->getMessage());
        }

        $username = isset($user['username']) ? (string)$user['username'] : $userId;
        if (!$allowed) {
            error_log("[reception-server admin] denied: {$userId} {$username}");
            self::message(403, "このアカウント({$username})には管理画面の権限がありません");
        }

        $session = [
            'id' => $userId,
            'name' => !empty($user['global_name']) ? (string)$user['global_name'] : $username,
            'exp' => time() + $c['session_ttl'],
        ];
        self::setCookie(self::SESSION_COOKIE, self::sign($c['session_secret'], $session), $c['session_ttl'], $c);
        error_log("[reception-server admin] login: {$userId} {$username}");
        header('Location: ./', true, 302);
        exit;
    }

    // ---------- API ----------

    private static function api($path, $method, array $c)
    {
        $session = self::verify($c['session_secret'], isset($_COOKIE[self::SESSION_COOKIE]) ? (string)$_COOKIE[self::SESSION_COOKIE] : '');
        if ($session === null) {
            throw new HttpError(401, 'ログインしてください');
        }
        $csrf = isset($_SERVER['HTTP_X_REQUESTED_WITH']) ? $_SERVER['HTTP_X_REQUESTED_WITH'] : '';
        if ($method !== 'GET' && $csrf !== self::CSRF_VALUE) {
            throw new HttpError(403, 'invalid request');
        }

        if ($path === 'logout' && $method === 'POST') {
            self::setCookie(self::SESSION_COOKIE, '', 0, $c);
            Http::send(200, 'ok', null);
        }
        if ($path === 'me' && $method === 'GET') {
            Http::send(200, 'ok', ['id' => $session['id'], 'name' => $session['name']]);
        }

        $parts = explode('/', $path);
        $table = $parts[0];
        $action = isset($parts[1]) ? $parts[1] : '';
        // 受付履歴(accepted)は一覧と削除のみ
        $isPerson = in_array($table, self::TABLES, true);
        if ((!$isPerson && $table !== 'accepted') || count($parts) > 2) {
            throw new HttpError(404, 'not found');
        }

        if ($action === '' && $method === 'GET') {
            if ($isPerson) {
                Http::send(200, 'ok', db()->selectAll($table, PERSON_COLUMNS, ['start_at', 'end_at']));
            }
            Http::send(200, 'ok', db()->selectAll('accepted', ACCEPTED_COLUMNS, ['timestamp']));
        }
        if ($action === 'import' && $method === 'POST' && $isPerson) {
            self::import($table, $session);
        }
        if ($action === 'delete' && $method === 'POST') {
            $body = Http::jsonBody();
            $ids = isset($body['ids']) ? $body['ids'] : null;
            if (!is_array($ids) || count($ids) === 0) {
                throw new HttpError(400, 'ids を指定してください');
            }
            foreach ($ids as $id) {
                if (!is_int($id) || $id <= 0) {
                    throw new HttpError(400, 'ids を指定してください');
                }
            }
            $count = db()->deleteIds($table, $ids);
            error_log("[reception-server admin] delete {$table} {$count} rows by {$session['id']}");
            Http::send(200, 'ok', ['count' => $count]);
        }
        throw new HttpError(404, 'not found');
    }

    /**
     * インポート。?dry_run=1 の場合は検証のみ行い登録しない
     * 不正な場合は { status: 'ng', data: メッセージ, errors: [...] } を返す
     *   errors[]: index(0始まり), name, code, field(行全体なら null), message,
     *             conflict(重複の相手: {table, id, name} または {index})
     */
    private static function import($table, array $session)
    {
        $dryRun = isset($_GET['dry_run']) && $_GET['dry_run'] === '1';
        $items = Http::jsonBody();
        if (count($items) === 0 || array_keys($items) !== range(0, count($items) - 1)) {
            Http::send(400, 'ng', 'JSON は1件以上のオブジェクトの配列にしてください', ['errors' => []]);
        }
        if (count($items) > self::MAX_IMPORT_ROWS) {
            Http::send(400, 'ng', '一度にインポートできるのは ' . self::MAX_IMPORT_ROWS . ' 件までです', ['errors' => []]);
        }

        // 登録済みの code (観客・名札持ちの両方。受付アプリは両方を合わせて code で照合するため)
        $existing = [];
        foreach (self::TABLES as $t) {
            foreach (db()->selectColumns($t, ['id', 'name', 'code']) as $r) {
                if (!isset($existing[(string)$r['code']])) {
                    $existing[(string)$r['code']] = ['table' => $t, 'id' => (int)$r['id'], 'name' => (string)$r['name']];
                }
            }
        }

        $rows = [];
        $problems = [];
        $seen = [];
        foreach ($items as $index => $item) {
            $result = validatePersonRow($item);
            $name = self::text($item, 'name');
            $code = self::text($item, 'code');
            foreach ($result['issues'] as $issue) {
                $problems[] = ['index' => $index, 'name' => $name, 'code' => $code, 'field' => $issue['field'], 'message' => $issue['message']];
            }
            if ($code !== null && $code !== '') {
                if (isset($existing[$code])) {
                    $found = $existing[$code];
                    $problems[] = ['index' => $index, 'name' => $name, 'code' => $code, 'field' => 'code',
                        'message' => '登録済みの' . self::TABLE_LABELS[$found['table']] . 'と重複しています', 'conflict' => $found];
                } elseif (isset($seen[$code])) {
                    $first = $seen[$code];
                    $problems[] = ['index' => $index, 'name' => $name, 'code' => $code, 'field' => 'code',
                        'message' => 'ファイル内の ' . ($first + 1) . ' 行目と重複しています', 'conflict' => ['index' => $first]];
                } else {
                    $seen[$code] = $index;
                }
            }
            if ($result['row'] !== null) {
                $rows[] = $result['row'];
            }
        }

        if ($problems) {
            $rowCount = count(array_unique(array_column($problems, 'index')));
            Http::send(400, 'ng', count($items) . " 件中 {$rowCount} 件に問題があるため登録できません", [
                'errors' => array_slice($problems, 0, self::MAX_ERRORS),
                'truncated' => max(0, count($problems) - self::MAX_ERRORS),
            ]);
        }
        if ($dryRun) {
            Http::send(200, 'ok', ['count' => count($rows), 'dryRun' => true]);
        }

        // 1トランザクションで登録するため、全件登録か全件失敗のどちらか
        db()->insertRows($table, $rows);
        error_log("[reception-server admin] import {$table} " . count($rows) . " rows by {$session['id']}");
        Http::send(201, 'ok', ['count' => count($rows)]);
    }

    /** 行の値を文字列で取り出す(無ければ null) */
    private static function text($item, $key)
    {
        if (!is_array($item) || !isset($item[$key]) || is_array($item[$key])) {
            return null;
        }
        return (string)$item[$key];
    }

    // ---------- セッション ----------

    private static function b64url($data)
    {
        return rtrim(strtr(base64_encode($data), '+/', '-_'), '=');
    }

    private static function b64urlDecode($data)
    {
        return base64_decode(strtr($data, '-_', '+/'), true);
    }

    private static function sign($secret, array $payload)
    {
        $body = self::b64url(json_encode($payload, JSON_UNESCAPED_UNICODE));
        return $body . '.' . self::b64url(hash_hmac('sha256', $body, $secret, true));
    }

    /** @return array|null */
    private static function verify($secret, $token)
    {
        $parts = explode('.', $token);
        if (count($parts) !== 2) {
            return null;
        }
        list($body, $sig) = $parts;
        if (!hash_equals(self::b64url(hash_hmac('sha256', $body, $secret, true)), $sig)) {
            return null;
        }
        $json = self::b64urlDecode($body);
        $payload = $json === false ? null : json_decode($json, true);
        if (!is_array($payload) || !isset($payload['exp']) || !is_int($payload['exp']) || $payload['exp'] < time()) {
            return null;
        }
        return $payload;
    }

    private static function randomToken()
    {
        return self::b64url(random_bytes(24));
    }

    private static function setCookie($name, $value, $maxAge, array $c)
    {
        setcookie($name, $value, [
            'expires' => $maxAge > 0 ? time() + $maxAge : time() - 3600,
            'path' => '/',
            'secure' => strpos($c['redirect_uri'], 'https://') === 0,
            'httponly' => true,
            'samesite' => 'Lax',
        ]);
    }

    // ---------- HTTP クライアント ----------

    /**
     * @return array ['status' => int, 'json' => array|null]
     */
    private static function request($method, $url, array $headers = [], $body = null)
    {
        if ($body !== null) {
            $headers[] = 'Content-Type: application/x-www-form-urlencoded';
        }
        $headers[] = 'User-Agent: reception-server';

        if (function_exists('curl_init')) {
            $ch = curl_init($url);
            curl_setopt_array($ch, [
                CURLOPT_CUSTOMREQUEST => $method,
                CURLOPT_HTTPHEADER => $headers,
                CURLOPT_RETURNTRANSFER => true,
                CURLOPT_TIMEOUT => 15,
            ]);
            if ($body !== null) {
                curl_setopt($ch, CURLOPT_POSTFIELDS, $body);
            }
            $text = curl_exec($ch);
            if ($text === false) {
                $error = curl_error($ch);
                throw new RuntimeException('Discord との通信に失敗しました: ' . $error);
            }
            $status = (int)curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
        } else {
            $context = stream_context_create(['http' => [
                'method' => $method,
                'header' => implode("\r\n", $headers),
                'content' => $body !== null ? $body : '',
                'timeout' => 15,
                'ignore_errors' => true,
            ]]);
            // $http_response_header は PHP 8.5 で非推奨のため、ストリームのメタデータからヘッダを取る
            $fp = @fopen($url, 'r', false, $context);
            if ($fp === false) {
                throw new RuntimeException('Discord との通信に失敗しました');
            }
            $text = stream_get_contents($fp);
            $meta = stream_get_meta_data($fp);
            fclose($fp);
            if ($text === false) {
                throw new RuntimeException('Discord との通信に失敗しました');
            }
            $status = 0;
            $responseHeaders = isset($meta['wrapper_data']) && is_array($meta['wrapper_data']) ? $meta['wrapper_data'] : [];
            foreach ($responseHeaders as $line) {
                // リダイレクトがあると複数のステータス行が入るため、最後のものを使う
                if (preg_match('#^HTTP/\S+\s+(\d{3})#', (string)$line, $m)) {
                    $status = (int)$m[1];
                }
            }
        }
        $json = json_decode($text, true);
        return ['status' => $status, 'json' => is_array($json) ? $json : null];
    }
}
