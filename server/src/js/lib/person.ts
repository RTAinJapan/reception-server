/** 観客 / 名札持ち 共通のカラム定義とバリデーション */

export type PersonTable = 'visitor' | 'badgeholder';
export const PERSON_TABLES: readonly PersonTable[] = ['visitor', 'badgeholder'];

export const PERSON_KEYS = ['name', 'category', 'start_at', 'end_at', 'identifier', 'code'] as const;
export type PersonRow = Record<(typeof PERSON_KEYS)[number], string>;

export const isPersonTable = (table: string): table is PersonTable => (PERSON_TABLES as readonly string[]).includes(table);

/**
 * 1行分を検証して登録用の値に変換する
 * @throws Error 不正な場合
 */
export const toPersonRow = (item: any): PersonRow => {
  if (!item || typeof item !== 'object' || Array.isArray(item)) {
    throw new Error('オブジェクトではありません');
  }
  const row = {} as PersonRow;
  for (const key of PERSON_KEYS) {
    const value = item[key];
    if (value === undefined || value === null || value === '' || typeof value === 'object') {
      throw new Error(`パラメータ未指定 ${key}`);
    }
    row[key] = String(value);
  }
  for (const key of ['start_at', 'end_at'] as const) {
    if (Number.isNaN(Date.parse(row[key]))) {
      throw new Error(`日時の形式が不正です ${key}`);
    }
  }
  return row;
};
