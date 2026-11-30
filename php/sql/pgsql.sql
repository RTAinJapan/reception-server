-- 観客データ
CREATE TABLE IF NOT EXISTS "visitor" (
  "id" BIGSERIAL NOT NULL,
  "name" varchar(255) NOT NULL,
  "category" text NOT NULL,
  "start_at" timestamp NOT NULL,
  "end_at" timestamp NOT NULL,
  "identifier" text NOT NULL,
  "code" text NOT NULL,
  PRIMARY KEY ("id")
);

-- 名札持ち
CREATE TABLE IF NOT EXISTS "badgeholder" (
  "id" BIGSERIAL NOT NULL,
  "name" varchar(255) NOT NULL,
  "category" text NOT NULL,
  "start_at" timestamp NOT NULL,
  "end_at" timestamp NOT NULL,
  "identifier" text NOT NULL,
  "code" text NOT NULL,
  PRIMARY KEY ("id")
);

-- 受付済みユーザー
CREATE TABLE IF NOT EXISTS "accepted" (
  "id" BIGSERIAL NOT NULL,
  "name" varchar(64) NOT NULL,
  "category" varchar(64) NOT NULL,
  "code" varchar(64) NOT NULL,
  "timestamp" timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY ("id")
);
