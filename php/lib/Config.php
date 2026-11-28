<?php

class Config
{
    /** @var array */
    private static $values = null;

    public static function load($dir)
    {
        $file = $dir . '/config.php';
        if (!is_file($file)) {
            $file = $dir . '/config.sample.php';
        }
        $values = require $file;
        foreach ($values as $key => $value) {
            $env = getenv(strtoupper($key));
            if ($env !== false) {
                if (is_bool($value)) {
                    $env = in_array(strtolower($env), ['1', 'true', 'yes', 'on'], true);
                }
                $values[$key] = $env;
            }
        }
        self::$values = $values;
    }

    public static function get($key, $default = null)
    {
        return array_key_exists($key, self::$values) ? self::$values[$key] : $default;
    }
}
