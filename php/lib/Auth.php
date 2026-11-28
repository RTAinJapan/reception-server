<?php

/**
 * 権限
 * - read : 受付アプリ用。参照系 API と受付登録(POST /accepted)
 * - write: 管理用。名簿登録を含む全 API
 */
class Auth
{
    /**
     * @param string $token リクエストのトークン
     * @return string|null 'read' | 'write' | null(不正)
     */
    public static function permission($token)
    {
        $read = (string)Config::get('read_token', '');
        $write = (string)Config::get('write_token', '');
        $token = (string)$token;

        // 両方未設定: 認証なし(開発用)
        if ($read === '' && $write === '') {
            return 'write';
        }
        if ($write !== '' && hash_equals($write, $token)) {
            return 'write';
        }
        if ($read !== '' && hash_equals($read, $token)) {
            return 'read';
        }
        // READ_TOKEN 未設定: 参照系は認証なし
        if ($read === '') {
            return 'read';
        }
        return null;
    }

    /**
     * 権限を要求する。満たさない場合は 401/403
     * @param string $required 'read' | 'write'
     */
    public static function requirePermission($required)
    {
        $permission = self::permission(Http::token());
        if ($permission === 'write' || ($permission === 'read' && $required === 'read')) {
            return;
        }
        throw new HttpError($permission === null ? 401 : 403, 'invalid token');
    }
}
