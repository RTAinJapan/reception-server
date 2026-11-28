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

/** axios のエラーからメッセージを取り出す */
export const errorMessage = (e: any): string => {
  if (e?.response?.data) {
    const data = e.response.data;
    return typeof data === 'string' ? data : data.message || JSON.stringify(data);
  }
  return e?.message || String(e);
};
