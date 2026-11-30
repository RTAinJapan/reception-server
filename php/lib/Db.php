<?php

/**
 * PDO によるDBアクセス (SQLite / MySQL / PostgreSQL)
 *
 * 同時書き込み対策:
 *  - 書き込みは必ずトランザクション内で行う
 *  - SQLite は BEGIN IMMEDIATE で書き込みロックを先に取り、busy_timeout の間ロック解放を待つ。
 *    WAL モードにより、書き込み中も読み込みはブロックされない。
 *  - ロック競合/デッドロックで失敗した場合は少し待ってリトライする
 */
class Db
{
    const MAX_RETRY = 5;

    /** @var PDO */
    private $pdo;
    /** @var string */
    private $driver;

    public function __construct($dsn, $user, $password)
    {
        $this->pdo = new PDO($dsn, $user !== '' ? $user : null, $password !== '' ? $password : null, [
            PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
            PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
            PDO::ATTR_EMULATE_PREPARES => false,
            PDO::ATTR_TIMEOUT => 10,
        ]);
        $this->driver = $this->pdo->getAttribute(PDO::ATTR_DRIVER_NAME);

        if ($this->driver === 'sqlite') {
            $this->pdo->exec('PRAGMA busy_timeout = 10000');
            if (Config::get('sqlite_wal', true)) {
                try {
                    $this->pdo->exec('PRAGMA journal_mode = WAL');
                } catch (PDOException $e) {
                    // WAL が使えない環境ではデフォルトのまま
                }
            }
            $this->pdo->exec('PRAGMA synchronous = NORMAL');
        } elseif ($this->driver === 'mysql') {
            $this->pdo->exec("SET NAMES utf8mb4");
        }
    }

    public function driver()
    {
        return $this->driver;
    }

    /** 識別子のクォート */
    public function q($name)
    {
        return $this->driver === 'mysql' ? "`{$name}`" : "\"{$name}\"";
    }

    /**
     * テーブルが無ければ作成する
     */
    public function migrate()
    {
        try {
            $this->pdo->query('SELECT 1 FROM ' . $this->q('accepted') . ' WHERE 1 = 0');
            return;
        } catch (PDOException $e) {
            // テーブルが無い
        }
        $file = __DIR__ . '/../sql/' . $this->driver . '.sql';
        if (!is_file($file)) {
            throw new RuntimeException("unsupported driver: {$this->driver}");
        }
        // CREATE TABLE IF NOT EXISTS なので同時に実行されても問題ない
        // (MySQL は DDL で暗黙コミットされるためトランザクションは使わない)
        $sql = preg_replace('/^\s*--.*$/m', '', file_get_contents($file));
        foreach (array_filter(array_map('trim', explode(';', $sql))) as $statement) {
            $this->pdo->exec($statement);
        }
    }

    /**
     * 全件取得
     * @param string $table
     * @param string[] $datetimeColumns 日時列。PostgREST と同じ 'YYYY-MM-DDTHH:MM:SS' 形式にする
     * @return array
     */
    public function selectAll($table, array $columns, array $datetimeColumns = [])
    {
        $cols = implode(', ', array_map([$this, 'q'], $columns));
        $rows = $this->pdo->query("SELECT {$cols} FROM " . $this->q($table) . ' ORDER BY ' . $this->q('id') . ' ASC')->fetchAll();
        foreach ($rows as &$row) {
            $row['id'] = (int)$row['id'];
            foreach ($datetimeColumns as $col) {
                if (isset($row[$col])) {
                    $row[$col] = preg_replace('/^(\d{4}-\d{2}-\d{2}) /', '$1T', (string)$row[$col]);
                }
            }
        }
        unset($row);
        return $rows;
    }

    /**
     * 指定したカラムのみ全件取得
     * @param string[] $columns
     * @return array
     */
    public function selectColumns($table, array $columns)
    {
        $cols = implode(', ', array_map([$this, 'q'], $columns));
        return $this->pdo->query("SELECT {$cols} FROM " . $this->q($table) . ' ORDER BY ' . $this->q('id') . ' ASC')->fetchAll();
    }

    /**
     * id 指定で削除
     * @param int[] $ids
     * @return int 削除件数
     */
    public function deleteIds($table, array $ids)
    {
        if (count($ids) === 0) {
            return 0;
        }
        $table = $this->q($table);
        $id = $this->q('id');
        return $this->transaction(function (PDO $pdo) use ($table, $id, $ids) {
            $count = 0;
            // SQLite のプレースホルダ数の上限(古い版では 999)を超えないよう分割する
            foreach (array_chunk(array_values(array_map('intval', $ids)), 500) as $chunk) {
                $stmt = $pdo->prepare("DELETE FROM {$table} WHERE {$id} IN (" . implode(', ', array_fill(0, count($chunk), '?')) . ')');
                $stmt->execute($chunk);
                $count += $stmt->rowCount();
            }
            return $count;
        });
    }

    /**
     * 複数行を1トランザクションで登録
     * @param string $table
     * @param array[] $rows カラム名 => 値 の配列
     */
    public function insertRows($table, array $rows)
    {
        if (count($rows) === 0) {
            return;
        }
        $columns = array_keys($rows[0]);
        $sql = 'INSERT INTO ' . $this->q($table)
            . ' (' . implode(', ', array_map([$this, 'q'], $columns)) . ')'
            . ' VALUES (' . implode(', ', array_fill(0, count($columns), '?')) . ')';

        $this->transaction(function (PDO $pdo) use ($sql, $rows, $columns) {
            $stmt = $pdo->prepare($sql);
            foreach ($rows as $row) {
                $values = [];
                foreach ($columns as $col) {
                    $values[] = $row[$col];
                }
                $stmt->execute($values);
            }
        });
    }

    /**
     * トランザクション内で処理する。ロック競合時はリトライ
     * @param callable $fn function(PDO $pdo)
     * @return mixed
     */
    public function transaction(callable $fn)
    {
        for ($attempt = 1; ; $attempt++) {
            $began = false;
            try {
                $this->begin();
                $began = true;
                $result = $fn($this->pdo);
                $this->commit();
                return $result;
            } catch (PDOException $e) {
                if ($began) {
                    $this->rollback();
                }
                if ($attempt < self::MAX_RETRY && $this->isRetryable($e)) {
                    // 50ms, 100ms, 200ms ... + ゆらぎ
                    usleep((int)((50000 << ($attempt - 1)) + mt_rand(0, 50000)));
                    continue;
                }
                throw $e;
            }
        }
    }

    private function begin()
    {
        if ($this->driver === 'sqlite') {
            // 最初から書き込みロックを取る(途中でのロック昇格失敗を防ぐ)
            $this->pdo->exec('BEGIN IMMEDIATE');
        } else {
            $this->pdo->beginTransaction();
        }
    }

    private function commit()
    {
        if ($this->driver === 'sqlite') {
            $this->pdo->exec('COMMIT');
        } else {
            $this->pdo->commit();
        }
    }

    private function rollback()
    {
        try {
            if ($this->driver === 'sqlite') {
                $this->pdo->exec('ROLLBACK');
            } elseif ($this->pdo->inTransaction()) {
                $this->pdo->rollBack();
            }
        } catch (PDOException $e) {
            // 既にロールバック済み
        }
    }

    private function isRetryable(PDOException $e)
    {
        $info = $e->errorInfo;
        $sqlState = is_array($info) && isset($info[0]) ? $info[0] : $e->getCode();
        $code = is_array($info) && isset($info[1]) ? (int)$info[1] : 0;

        switch ($this->driver) {
            case 'sqlite':
                // SQLITE_BUSY / SQLITE_LOCKED
                return $code === 5 || $code === 6 || stripos($e->getMessage(), 'locked') !== false;
            case 'mysql':
                // デッドロック / ロック待ちタイムアウト
                return $code === 1213 || $code === 1205;
            case 'pgsql':
                return $sqlState === '40001' || $sqlState === '40P01';
        }
        return false;
    }
}
