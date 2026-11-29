import express from 'express';
import cors from 'cors';
import createPersonRouter from './routes/person';
import accepted from './routes/accepted';
import mail from './routes/mail';

const app = express();
app.use(express.json({ limit: '10mb' }));
app.use(cors());

app.use('/visitor', createPersonRouter('visitor'));
app.use('/badgeholder', createPersonRouter('badgeholder'));
app.use('/accepted', accepted);
app.use('/mail', mail);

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
    ].join('\n'),
  );
});

export default app;
