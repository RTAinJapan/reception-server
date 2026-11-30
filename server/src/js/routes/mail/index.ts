import * as Express from 'express';
import QRCode from 'qrcode';
import fs from 'node:fs/promises';
import path from 'node:path';
import sendMail from './sendmail';
import { requirePermission } from '../../lib/auth';

const router = Express.Router();

/**
 * メール送信。code を指定した場合は QR 画像を添付する
 */
router.post('/', requirePermission('write'), async (req, res) => {
  const body: {
    /** 入場コード。指定した場合はコードのQR画像を送信する */
    code?: string;
    /** メールアドレス */
    address: string;
    /** メールタイトル */
    subject: string;
    /** メール本文 */
    text: string;
  } = req.body || {};

  for (const key of ['address', 'subject', 'text'] as const) {
    if (!body[key]) {
      return res.status(400).send({ status: 'ng', data: `${key}が指定されていません` });
    }
  }
  if (body.code && !/^[A-Za-z0-9_-]+$/.test(body.code)) {
    return res.status(400).send({ status: 'ng', data: 'codeの形式が不正です' });
  }

  try {
    // QR画像作る
    let filepath = '';
    if (body.code) {
      filepath = `data/${body.code}.png`;
      await createQr(filepath, body.code);
    }
    // メール
    await sendMail(body.address, body.subject, body.text, filepath);

    return res.status(201).send({ status: 'ok', data: body });
  } catch (e) {
    console.warn(e.message);
    return res.status(500).send({ status: 'ng', data: e.message });
  }
});

/**
 * QR画像ファイルを作成
 * @param qrpath ファイルパス
 * @param code コード
 */
const createQr = async (qrpath: string, code: string): Promise<void> => {
  await fs.mkdir(path.dirname(qrpath), { recursive: true });
  await QRCode.toFile(qrpath, code, { type: 'png', errorCorrectionLevel: 'H' });
};

export default router;
