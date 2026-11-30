-- 観客データ
CREATE TABLE IF NOT EXISTS "visitor" (
  "id" INTEGER PRIMARY KEY AUTOINCREMENT,
  "name" TEXT NOT NULL,
  "category" TEXT NOT NULL,
  "start_at" TEXT NOT NULL,
  "end_at" TEXT NOT NULL,
  "identifier" TEXT NOT NULL,
  "code" TEXT NOT NULL
);

-- 名札持ち
CREATE TABLE IF NOT EXISTS "badgeholder" (
  "id" INTEGER PRIMARY KEY AUTOINCREMENT,
  "name" TEXT NOT NULL,
  "category" TEXT NOT NULL,
  "start_at" TEXT NOT NULL,
  "end_at" TEXT NOT NULL,
  "identifier" TEXT NOT NULL,
  "code" TEXT NOT NULL
);

-- 受付済みユーザー
CREATE TABLE IF NOT EXISTS "accepted" (
  "id" INTEGER PRIMARY KEY AUTOINCREMENT,
  "name" TEXT NOT NULL,
  "category" TEXT NOT NULL,
  "code" TEXT NOT NULL,
  "timestamp" TEXT NOT NULL
);
