import axios from 'axios';

/**
 * PostgREST 経由でDBにアクセスする
 */
const endpoint = () => {
  const dbEndpoint = process.env.DB_ENDPOINT;
  if (!dbEndpoint) {
    throw new Error('invalid environment = DB_ENDPOINT');
  }
  return dbEndpoint.replace(/\/$/, '');
};

export type Table = 'visitor' | 'badgeholder' | 'accepted';

/** 全件取得 */
export const selectAll = async (table: Table): Promise<any[]> => {
  const res = await axios.get(`${endpoint()}/${table}`, { params: { order: 'id.asc' } });
  return res.data;
};

/** 登録(1件 or 複数件) */
export const insert = async (table: Table, data: object | object[]): Promise<void> => {
  await axios.post(`${endpoint()}/${table}`, data);
};

/** 指定したカラムのみ全件取得 */
export const selectColumns = async <T = Record<string, any>>(table: Table, columns: string[]): Promise<T[]> => {
  const res = await axios.get(`${endpoint()}/${table}`, { params: { select: columns.join(','), order: 'id.asc' } });
  return res.data;
};

/** id 指定で削除。削除件数を返す */
export const deleteByIds = async (table: Table, ids: number[]): Promise<number> => {
  let count = 0;
  // URL が長くなりすぎないよう分割する
  for (let i = 0; i < ids.length; i += 500) {
    const res = await axios.delete(`${endpoint()}/${table}`, {
      params: { id: `in.(${ids.slice(i, i + 500).join(',')})` },
      headers: { Prefer: 'return=representation' },
    });
    count += Array.isArray(res.data) ? res.data.length : 0;
  }
  return count;
};

/** axios のエラーからメッセージを取り出す */
export const errorMessage = (e: any): string => {
  if (e?.response?.data) {
    const data = e.response.data;
    return typeof data === 'string' ? data : data.message || JSON.stringify(data);
  }
  return e?.message || String(e);
};
