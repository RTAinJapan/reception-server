# reception-server

RTA in Japan の入場受付ツール [reception-app](https://github.com/RTAinJapan/reception-app) 用のAPIサーバー。

同じAPIを2種類の実装で提供している。用途に合わせてどちらかを使う。

| ディレクトリ | 実装 | DB | 想定環境 |
| --- | --- | --- | --- |
| `server/` | Node.js (Express) / Docker | PostgreSQL (PostgREST 経由) | EC2 等 |
| `php/` | PHP 7.4+ (ライブラリ不要) | SQLite / MySQL / PostgreSQL (PDO) | 無料のPHPレンタルサーバー等 |

## API

リクエストヘッダ `x-app-token` にトークンを指定する。レスポンスは共通で `{ "status": "ok" | "ng", "data": ... }`。

| メソッド | パス | 内容 | 必要な権限 |
| --- | --- | --- | --- |
| GET | `/visitor` | 観客一覧 | read |
| POST | `/visitor` | 観客登録 | write |
| GET | `/badgeholder` | 名札持ち一覧 | read |
| POST | `/badgeholder` | 名札持ち登録 | write |
| GET | `/accepted` | 受付済み一覧 | read |
| POST | `/accepted` | 受付登録。1件(object)または複数件(array)。登録後の全データを返す | read |
| POST | `/mail` | メール送信 (SES)。`code` 指定時はQR画像を添付。**Node版のみ** | write |

### トークン(権限)

| 設定 | 権限 | 用途 |
| --- | --- | --- |
| `READ_TOKEN` | read: 参照系と受付登録(POST /accepted) | reception-app の `config.json` の `api.token` に設定する |
| `WRITE_TOKEN` | write: 全API | 名簿登録・メール送信を行う管理用。受付アプリには渡さない |

- reception-app は1つのトークンで参照と受付登録を行うため、受付登録は read 権限で可能にしている
- 両方未設定の場合は認証なしで全APIにアクセスできる(開発用)
- `READ_TOKEN` のみ未設定の場合、read 権限のAPIは認証なしでアクセスできる
- `WRITE_TOKEN` のみ未設定の場合、write 権限のAPIは使えない
- トークン不一致は 401、権限不足は 403、パラメータ不正は 400 を返す

### 登録データ

```jsonc
// POST /visitor, /badgeholder
{
  "name": "Rちゃん",
  "category": "観客 全日",
  "start_at": "2023/12/26 00:00:00", // コードの有効期限
  "end_at": "2023/12/31 23:59:59",
  "identifier": "人ごとに一意な値",
  "code": "入場コード(QRの値)"
}

// POST /accepted
{ "name": "Rちゃん", "category": "観客 全日", "code": "入場コード" }
```

## Node版 (`server/`)

```bash
docker compose up -d --build
```

`compose.yaml` の環境変数を設定する。

| 環境変数 | 内容 |
| --- | --- |
| `READ_TOKEN` / `WRITE_TOKEN` | 上記トークン |
| `DB_ENDPOINT` | PostgREST のURL |
| `AWS_ACCESS_KEY_ID` / `AWS_SECRET_ACCESS_KEY` | メール送信(SES)用。EC2 の IAM ロールを使う場合は不要 |
| `AWS_REGION` | SES のリージョン (既定: `ap-northeast-1`) |
| `MAIL_FROM` | メール送信元 (既定: `info@rtain.jp`) |
| `PORT` | 待受ポート (既定: 3000) |

DBは `sql/` のSQLで作成する。イメージはリリース時に `ghcr.io/rtainjapan/reception-server` へ公開される。

### 開発

Node.js 26 以上が必要。

```bash
cd server
npm ci
npm run build        # TypeScript 7 でビルド
npm run lint         # oxlint
npm run format       # prettier
DB_ENDPOINT=http://localhost:3000 npm start
```

## PHP版 (`php/`)

1. `php/` の中身をサーバーにアップロードする
2. `config.sample.php` を `config.php` にコピーしてトークン・DBを設定する
   (同名の環境変数 `READ_TOKEN` `WRITE_TOKEN` `DB_DSN` 等があればそちらが優先)
3. `data/` ディレクトリにWebサーバーから書き込めるようにする (SQLite の場合)

テーブルは初回アクセス時に自動作成される(`db_auto_migrate`)。手動で作る場合は `php/sql/<driver>.sql` を使う。

APIのURLは以下のいずれでもアクセスできる。

- `https://example.com/reception/visitor` (`.htaccess` の mod_rewrite が有効な場合)
- `https://example.com/reception/index.php/visitor`
- `https://example.com/reception/index.php?route=visitor`

### 同時書き込みについて

書き込みはすべてトランザクションで行い、ロック競合時はリトライする。

- SQLite: WAL モード + `BEGIN IMMEDIATE` で書き込みロックを先に確保し、他の書き込みが終わるまで最大10秒待つ。
  WAL により書き込み中も読み込みはブロックされない。NFS 等で WAL が使えない場合は `sqlite_wal` を `false` にする
- MySQL / PostgreSQL: DB のトランザクションに任せ、デッドロック等の場合はリトライ

数人が同時に受付する程度の負荷であれば SQLite で問題ない。

### ローカルで試す

```bash
cd php && php -S localhost:8000 index.php
```
