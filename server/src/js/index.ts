import express from 'express';
import cors from 'cors';
import createPersonRouter from './routes/person';
import accepted from './routes/accepted';
import mail from './routes/mail';
import admin, { adminConfigErrors } from './routes/admin';

const app = express();
app.use(express.json({ limit: '10mb' }));

// 受付アプリ等から呼ぶ API (別オリジンから呼ばれるため CORS を許可)
app.use('/visitor', cors(), createPersonRouter('visitor'));
app.use('/badgeholder', cors(), createPersonRouter('badgeholder'));
app.use('/accepted', cors(), accepted);
app.use('/mail', cors(), mail);

// 管理画面 (同一オリジンのみ。CORS は許可しない)
app.use('/admin', admin);

// 未定義のパス
app.use((req, res) => {
  return res.status(404).send({ status: 'ng', data: 'not found' });
});

// JSON パースエラー等
app.use((err: any, req: express.Request, res: express.Response, _next: express.NextFunction) => {
  console.warn(err.message);
  return res.status(err.status || 500).send({ status: 'ng', data: err.message });
});

// 変数チェック
if (!process.env.DB_ENDPOINT) {
  throw new Error('invalid environment = DB_ENDPOINT');
}
if (!process.env.WRITE_TOKEN && !process.env.READ_TOKEN) {
  console.warn('[WARN] READ_TOKEN / WRITE_TOKEN が未設定のため、認証なしで全APIにアクセスできます');
} else if (!process.env.WRITE_TOKEN) {
  console.warn('[WARN] WRITE_TOKEN が未設定のため、名簿登録・メール送信は利用できません');
} else if (!process.env.READ_TOKEN) {
  console.warn('[WARN] READ_TOKEN が未設定のため、参照・受付登録は認証なしでアクセスできます');
}
if (adminConfigErrors.length > 0) {
  console.warn(`[WARN] 管理画面は無効です。未設定: ${adminConfigErrors.join(', ')}`);
}

const port = Number(process.env.PORT || 3000);
app.listen(port, () => {
  console.log(`Listen started at port ${port}.`);
  console.log(
    [
      'GET  /visitor      (read)',
      'POST /visitor      (write)',
      'GET  /badgeholder  (read)',
      'POST /badgeholder  (write)',
      'GET  /accepted     (read)',
      'POST /accepted     (read)',
      'POST /mail         (write)',
      'GET  /admin/       (管理画面: Discord ログイン)',
    ].join('\n'),
  );
});

export default app;
