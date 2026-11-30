<?php

class HttpError extends Exception
{
    /** @var int */
    public $status;

    public function __construct($status, $message)
    {
        parent::__construct($message);
        $this->status = $status;
    }
}

class Http
{
    /**
     * レスポンスを返して終了
     * @param int $status
     * @param string $result 'ok' | 'ng'
     * @param mixed $data
     * @param array $extra レスポンスに追加する項目
     */
    public static function send($status, $result, $data, array $extra = [])
    {
        http_response_code($status);
        header('Content-Type: application/json; charset=utf-8');
        header('Cache-Control: no-store');
        echo json_encode(array_merge(['status' => $result, 'data' => $data], $extra), JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
        exit;
    }

    public static function cors($origin)
    {
        header('Access-Control-Allow-Origin: ' . $origin);
        header('Access-Control-Allow-Methods: GET, POST, OPTIONS');
        header('Access-Control-Allow-Headers: Content-Type, x-app-token');
        header('Access-Control-Max-Age: 86400');
    }

    /**
     * リクエストのパスを取得する。
     * 以下のいずれの形式でも動くようにしている(mod_rewrite が使えないサーバ向け)
     *  - /path/to/php/visitor          (.htaccess でリライト)
     *  - /path/to/php/index.php/visitor (PATH_INFO)
     *  - /path/to/php/index.php?route=visitor
     */
    public static function route()
    {
        if (isset($_GET['route']) && $_GET['route'] !== '') {
            return trim($_GET['route'], '/');
        }

        // 実行中のスクリプトが index.php か。
        // PHP 組み込みサーバー(php -S)では、admin/ フォルダがあると /admin/... が admin/index.html 宛てと解釈され、
        // SCRIPT_NAME や PATH_INFO が index.php を基準にしなくなるため区別する
        $index = realpath(__DIR__ . '/../index.php');
        $script = isset($_SERVER['SCRIPT_FILENAME']) ? realpath($_SERVER['SCRIPT_FILENAME']) : false;
        $isIndex = $script !== false && $script === $index;

        if ($isIndex && isset($_SERVER['PATH_INFO']) && $_SERVER['PATH_INFO'] !== '') {
            return trim($_SERVER['PATH_INFO'], '/');
        }

        $uri = (string)parse_url(isset($_SERVER['REQUEST_URI']) ? $_SERVER['REQUEST_URI'] : '/', PHP_URL_PATH);
        if ($isIndex) {
            // index.php のあるディレクトリの URL
            $base = rtrim(str_replace('\\', '/', dirname($_SERVER['SCRIPT_NAME'])), '/');
        } else {
            // ドキュメントルートから index.php のディレクトリまでの相対パス
            $root = isset($_SERVER['DOCUMENT_ROOT']) ? realpath($_SERVER['DOCUMENT_ROOT']) : false;
            $dir = dirname($index);
            $base = ($root !== false && strpos($dir, $root) === 0) ? rtrim(str_replace('\\', '/', substr($dir, strlen($root))), '/') : '';
        }
        $path = ($base !== '' && strpos($uri, $base) === 0) ? substr($uri, strlen($base)) : $uri;
        if (strpos($path, '/index.php') === 0) {
            $path = substr($path, strlen('/index.php'));
        }
        return trim($path, '/');
    }

    public static function token()
    {
        if (isset($_SERVER['HTTP_X_APP_TOKEN'])) {
            return $_SERVER['HTTP_X_APP_TOKEN'];
        }
        if (function_exists('getallheaders')) {
            foreach (getallheaders() as $name => $value) {
                if (strtolower($name) === 'x-app-token') {
                    return $value;
                }
            }
        }
        return '';
    }

    /**
     * JSON ボディを取得
     * @return array
     */
    public static function jsonBody()
    {
        $raw = file_get_contents('php://input');
        $data = json_decode($raw, true);
        if (!is_array($data)) {
            throw new HttpError(400, 'リクエストボディが不正なJSONです');
        }
        return $data;
    }
}
