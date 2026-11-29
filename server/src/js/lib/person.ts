/** 観客 / 名札持ち 共通のカラム定義とバリデーション */

export type PersonTable = 'visitor' | 'badgeholder';
export const PERSON_TABLES: readonly PersonTable[] = ['visitor', 'badgeholder'];

export const PERSON_KEYS = ['name', 'category', 'start_at', 'end_at', 'identifier', 'code'] as const;
export type PersonKey = (typeof PERSON_KEYS)[number];
export type PersonRow = Record<PersonKey, string>;

export const isPersonTable = (table: string): table is PersonTable => (PERSON_TABLES as readonly string[]).includes(table);

/** 1行の中の問題 */
export type FieldIssue = {
  /** 問題のある項目。行全体の問題なら null */
  field: PersonKey | null;
  message: string;
};

/**
 * 1行分を検証する。問題がすべて issues に入る
 */
export const validatePersonRow = (item: any): { row: PersonRow | null; issues: FieldIssue[] } => {
  if (!item || typeof item !== 'object' || Array.isArray(item)) {
    return { row: null, issues: [{ field: null, message: 'オブジェクトではありません' }] };
  }
  const issues: FieldIssue[] = [];
  const row = {} as PersonRow;
  for (const key of PERSON_KEYS) {
    const value = item[key];
    if (value === undefined || value === null || value === '') {
      issues.push({ field: key, message: '値がありません' });
    } else if (typeof value === 'object') {
      issues.push({ field: key, message: '文字列ではありません' });
    } else {
      row[key] = String(value);
    }
  }
  for (const key of ['start_at', 'end_at'] as const) {
    if (row[key] !== undefined && Number.isNaN(Date.parse(row[key]))) {
      issues.push({ field: key, message: `日時の形式が不正です (${row[key]})` });
    }
  }
  return { row: issues.length === 0 ? row : null, issues };
};

/**
 * 1行分を検証して登録用の値に変換する
 * @throws Error 不正な場合(最初の問題)
 */
export const toPersonRow = (item: any): PersonRow => {
  const { row, issues } = validatePersonRow(item);
  if (!row) {
    const issue = issues[0];
    throw new Error(issue.message === '値がありません' ? `パラメータ未指定 ${issue.field}` : `${issue.field ? `${issue.field}: ` : ''}${issue.message}`);
  }
  return row;
};
