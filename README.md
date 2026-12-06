# reception-server

RTA in Japan の入場受付ツール [reception-app](https://github.com/RTAinJapan/reception-app) 用のAPIサーバー。

同じAPIを2種類の実装で提供している。用途に合わせてどちらかを使う。

| ディレクトリ | 実装 | DB | 想定環境 |
| --- | --- | --- | --- |
| `server/` | Node.js (Express) / Docker | PostgreSQL (PostgREST 経由) | EC2 等 |
| `php/` | PHP 7.4 以上 (8.5 で動作確認済み、ライブラリ不要) | SQLite / MySQL / PostgreSQL (PDO) | 無料のPHPレンタルサーバー等 |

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

## 管理画面 (`/admin/`)

観客・名札持ちのデータを閲覧・登録（1件ずつの入力、または JSON インポート）・削除できるWeb画面。Node版・PHP版の両方で `/admin/` に表示される。

- 観客・名札持ちの一覧に受付状況（受付済み・最後の受付時刻・受付回数 / 未受付）を表示し、受付状況で絞り込める
- 「受付履歴」タブで、いつ誰が受付されたかを受付時刻の新しい順・古い順で確認できる。登録データ（観客/名札持ちのどれか、未登録のコードか）も表示する
- 受付履歴は削除できる。ボランティア向けのテスト期間などの受付を消すときは、受付時刻で期間を絞り込み、表示中をすべて選択して削除する
- 選択したデータをエクスポートできる。JSON（観客・名札持ちはインポートと同じ形式で、そのまま再インポートできる）または CSV（受付状況や登録データの列付き。Excel で開ける）

画面のファイルは `server/admin/index.html` と `php/admin/index.html` の2か所に同じものを置いている（それぞれのフォルダだけでデプロイできるようにするため）。編集したら `cd server && npm run sync:admin` で PHP 側にコピーすること。内容が異なると CI が失敗する。

- Discord アカウントでログインし、`ADMIN_USER_IDS` に含まれるユーザー、または `ADMIN_ROLE_IDS` のロールを持つユーザーのみ利用できる
- ロールはログイン時に判定する。ロールを外しても、ログイン済みのセッションは有効期限（既定12時間）まで使える
- インポートする JSON は、各カラムをキーに持つオブジェクトの配列

  ```json
  [
    {
      "name": "Rちゃん",
      "category": "観客 全日",
      "start_at": "2026/12/26 00:00:00",
      "end_at": "2026/12/31 23:59:59",
      "identifier": "user-0001",
      "code": "10abcdef0123456789"
    }
  ]
  ```

- 1件でも不正なデータがあれば何も登録しない。`code` が観客・名札持ちを通して重複する場合（登録済み・ファイル内）も不正として扱う（受付アプリは両方を合わせて `code` で照合するため）
- ファイルを選ぶと登録前に検証し、問題のある行・項目・内容（重複の場合は相手のデータ）を一覧表示する。一覧は CSV で保存できる
- API で使う場合は `POST /admin/api/{visitor|badgeholder}/import?dry_run=1` で検証のみ行える。不正な場合は `errors` に問題の一覧が入る

  ```jsonc
  {
    "status": "ng",
    "data": "9 件中 2 件に問題があるため登録できません",
    "errors": [
      // index は 0 始まりの行番号。field は行全体の問題なら null
      { "index": 1, "name": "観客2", "code": "C001", "field": "code", "message": "登録済みの名札持ちと重複しています", "conflict": { "table": "badgeholder", "id": 1, "name": "既存" } },
      { "index": 4, "name": "観客5", "code": "C005", "field": "start_at", "message": "日時の形式が不正です (12月26日)" }
    ],
    "truncated": 0 // 1000 件を超えた分の件数
  }
  ```

### 設定

1. [Discord Developer Portal](https://discord.com/developers/applications) でアプリケーションを作成し、OAuth2 の Redirects に `https://<サーバー>/admin/callback` を登録する
2. 以下を設定する（Node版は環境変数、PHP版は `config.php` の小文字のキー、または同名の環境変数）

| 環境変数 | 内容 |
| --- | --- |
| `DISCORD_CLIENT_ID` / `DISCORD_CLIENT_SECRET` | Discord アプリケーションの Client ID / Client Secret |
| `DISCORD_REDIRECT_URI` | 1 で登録したリダイレクト先。`https://` の場合は Cookie に Secure 属性を付ける |
| `ADMIN_USER_IDS` | 管理画面を使える Discord ユーザーID（カンマ区切り） |
| `ADMIN_ROLE_IDS` | 管理画面を使える Discord ロールID（カンマ区切り） |
| `DISCORD_GUILD_ID` | ロールを判定する Discord サーバーID。`ADMIN_ROLE_IDS` を使う場合は必須 |
| `SESSION_SECRET` | セッション Cookie の署名用の秘密鍵（16文字以上のランダムな文字列） |
| `SESSION_TTL` | ログインの有効時間（秒、既定 43200） |

`ADMIN_USER_IDS` と `ADMIN_ROLE_IDS` はどちらか一方だけでもよい。未設定の項目がある場合、管理画面のみ無効になる（受付用のAPIは動く）。

`SESSION_SECRET` は例えば次のコマンドで作れる。

```bash
openssl rand -base64 32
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
| `DISCORD_CLIENT_ID` 他 | 管理画面の設定。[管理画面](#管理画面-admin) を参照 |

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
4. `admin/` ディレクトリ（管理画面）も含めて `php/` の中身をすべてアップロードする

   ```
   (アップロード先)/
   ├── admin/
   │   └── index.html
   ├── data/
   ├── lib/
   ├── sql/
   ├── config.php
   ├── index.php
   └── .htaccess
   ```

   例えば `https://example.com/util/reception-server/index.php` に置いた場合、管理画面は `https://example.com/util/reception-server/index.php/admin/`、
   Discord のリダイレクト先(`discord_redirect_uri`)は `https://example.com/util/reception-server/index.php/admin/callback` になる。

テーブルは初回アクセス時に自動作成される(`db_auto_migrate`)。手動で作る場合は `php/sql/<driver>.sql` を使う。

APIのURLは以下のいずれでもアクセスできる。

- `https://example.com/reception/visitor` (`.htaccess` の mod_rewrite が有効な場合)
- `https://example.com/reception/index.php/visitor`
- `https://example.com/reception/index.php?route=visitor`

管理画面は `https://example.com/reception/admin/` または `https://example.com/reception/index.php/admin/` で開く（`?route=` 形式には対応しない）。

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
