/**
 * Discord OAuth2 (認可コードフロー) と管理者判定
 */

export type AdminConfig = {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  guildId: string;
  userIds: string[];
  roleIds: string[];
  sessionSecret: string;
  /** セッションの有効時間(秒) */
  sessionTtl: number;
  /** テスト用に差し替え可能 */
  apiBase: string;
  authorizeUrl: string;
};

const list = (value: string | undefined) =>
  (value || '')
    .split(',')
    .map((v) => v.trim())
    .filter((v) => v !== '');

export const loadAdminConfig = (): AdminConfig => ({
  clientId: process.env.DISCORD_CLIENT_ID || '',
  clientSecret: process.env.DISCORD_CLIENT_SECRET || '',
  redirectUri: process.env.DISCORD_REDIRECT_URI || '',
  guildId: process.env.DISCORD_GUILD_ID || '',
  userIds: list(process.env.ADMIN_USER_IDS),
  roleIds: list(process.env.ADMIN_ROLE_IDS),
  sessionSecret: process.env.SESSION_SECRET || '',
  sessionTtl: Number(process.env.SESSION_TTL || 12 * 60 * 60),
  apiBase: (process.env.DISCORD_API_BASE || 'https://discord.com/api/v10').replace(/\/$/, ''),
  authorizeUrl: process.env.DISCORD_AUTHORIZE_URL || 'https://discord.com/oauth2/authorize',
});

/**
 * 設定の不備を返す。問題なければ空配列
 */
export const configErrors = (config: AdminConfig): string[] => {
  const errors: string[] = [];
  if (!config.clientId) errors.push('DISCORD_CLIENT_ID');
  if (!config.clientSecret) errors.push('DISCORD_CLIENT_SECRET');
  if (!config.redirectUri) errors.push('DISCORD_REDIRECT_URI');
  if (config.sessionSecret.length < 16) errors.push('SESSION_SECRET (16文字以上)');
  if (config.userIds.length === 0 && config.roleIds.length === 0) errors.push('ADMIN_USER_IDS または ADMIN_ROLE_IDS');
  if (config.roleIds.length > 0 && !config.guildId) errors.push('DISCORD_GUILD_ID (ADMIN_ROLE_IDS を使う場合)');
  return errors;
};

export const scopes = (config: AdminConfig) => (config.roleIds.length > 0 ? 'identify guilds.members.read' : 'identify');

export const authorizeUrl = (config: AdminConfig, state: string) => {
  const params = new URLSearchParams({
    response_type: 'code',
    client_id: config.clientId,
    scope: scopes(config),
    redirect_uri: config.redirectUri,
    state,
    prompt: 'none',
  });
  return `${config.authorizeUrl}?${params.toString()}`;
};

type DiscordUser = { id: string; username: string; global_name?: string | null };

const getJson = async (url: string, init: RequestInit) => {
  const res = await fetch(url, init);
  const text = await res.text();
  let json: any = null;
  try {
    json = JSON.parse(text);
  } catch {
    // JSON 以外
  }
  return { ok: res.ok, status: res.status, json };
};

/**
 * 認可コードからユーザーを取得し、管理者かどうかを判定する
 * @returns 管理者ならユーザー情報、そうでなければ null
 * @throws Error Discord との通信に失敗した場合
 */
export const authenticate = async (config: AdminConfig, code: string): Promise<{ user: DiscordUser; allowed: boolean }> => {
  const token = await getJson(`${config.apiBase}/oauth2/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      redirect_uri: config.redirectUri,
      client_id: config.clientId,
      client_secret: config.clientSecret,
    }),
  });
  if (!token.ok || !token.json?.access_token) {
    throw new Error(`Discord のトークン取得に失敗しました (${token.status})`);
  }
  const headers = { Authorization: `Bearer ${token.json.access_token}` };

  const me = await getJson(`${config.apiBase}/users/@me`, { headers });
  if (!me.ok || !me.json?.id) {
    throw new Error(`Discord のユーザー取得に失敗しました (${me.status})`);
  }
  const user: DiscordUser = me.json;

  if (config.userIds.includes(user.id)) {
    return { user, allowed: true };
  }
  if (config.roleIds.length > 0) {
    const member = await getJson(`${config.apiBase}/users/@me/guilds/${config.guildId}/member`, { headers });
    // サーバーに参加していない場合は 404 等になる
    const roles: string[] = member.ok && Array.isArray(member.json?.roles) ? member.json.roles : [];
    if (roles.some((role) => config.roleIds.includes(role))) {
      return { user, allowed: true };
    }
  }
  return { user, allowed: false };
};
