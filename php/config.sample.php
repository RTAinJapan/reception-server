<?php
/**
 * 設定ファイルのサンプル。
 * config.php にコピーして値を設定すること。
 * 各値は同名の環境変数(大文字)が設定されていればそちらが優先される。
 *   例: read_token → READ_TOKEN, db_dsn → DB_DSN
 */
return [
    /**
     * 受付アプリ用トークン。
     * 参照系API(GET /visitor /badgeholder /accepted) と 受付登録(POST /accepted) が可能。
     * 空の場合、これらは認証なしでアクセスできる。
     */
    'read_token' => '',

    /**
     * 管理用トークン。全API(名簿登録 POST /visitor /badgeholder を含む)が可能。
     * read_token / write_token が両方空の場合は認証なしで全APIにアクセスできる(開発用)。
     * read_token のみ設定し write_token が空の場合、名簿登録は誰もできない。
     */
    'write_token' => '',

    /**
     * DB接続先 (PDO の DSN)
     *  SQLite    : 'sqlite:' . __DIR__ . '/data/reception.sqlite'
     *  MySQL     : 'mysql:host=localhost;dbname=receptiondb;charset=utf8mb4'
     *  PostgreSQL: 'pgsql:host=localhost;dbname=receptiondb'
     */
    'db_dsn' => 'sqlite:' . __DIR__ . '/data/reception.sqlite',
    'db_user' => '',
    'db_password' => '',

    /**
     * テーブルが無ければ自動作成する
     */
    'db_auto_migrate' => true,

    /**
     * SQLite で WAL モードを使う(同時アクセスに強くなる)。
     * NFS 等で WAL が使えないサーバでは false にする。
     */
    'sqlite_wal' => true,

    /**
     * 受付時刻(accepted.timestamp)のタイムゾーン
     */
    'timezone' => 'Asia/Tokyo',

    /**
     * CORS の Access-Control-Allow-Origin
     */
    'cors_origin' => '*',

    // ---------- 管理画面 (/admin/) ----------
    // 以下が未設定の場合、管理画面は使えない

    /** Discord アプリケーションの Client ID / Client Secret */
    'discord_client_id' => '',
    'discord_client_secret' => '',

    /**
     * Discord のリダイレクト先。Discord Developer Portal の OAuth2 Redirects にも同じ値を登録する
     * 例: 'https://example.com/reception/admin/callback'
     *     (mod_rewrite が使えない場合 'https://example.com/reception/index.php/admin/callback')
     */
    'discord_redirect_uri' => '',

    /** 管理画面を使える Discord ユーザーID (カンマ区切り) */
    'admin_user_ids' => '',

    /** 管理画面を使える Discord ロールID (カンマ区切り)。使う場合は discord_guild_id も設定する */
    'admin_role_ids' => '',

    /** ロールを判定する Discord サーバー(ギルド)ID */
    'discord_guild_id' => '',

    /** セッション Cookie の署名用の秘密鍵 (16文字以上のランダムな文字列) */
    'session_secret' => '',

    /** ログインの有効時間(秒) */
    'session_ttl' => 43200,
];
