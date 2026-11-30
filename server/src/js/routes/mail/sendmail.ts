import fs from 'node:fs/promises';
import { SESv2Client, SendEmailCommand } from '@aws-sdk/client-sesv2';
import { createTransport } from 'nodemailer';

// 認証情報は環境変数 AWS_ACCESS_KEY_ID / AWS_SECRET_ACCESS_KEY または EC2 の IAM ロールで指定
const sesClient = new SESv2Client({ region: process.env.AWS_REGION || 'ap-northeast-1' });
const transporter = createTransport({
  SES: { sesClient, SendEmailCommand },
});

/**
 * メール送る
 * @param address
 * @param subject
 * @param text
 * @param filepath
 */
const sendMail = async (address: string, subject: string, text: string, filepath?: string) => {
  const attachments: { filename: string; path: string }[] = [];
  if (filepath) {
    attachments.push({
      filename: 'code.png',
      path: filepath,
    });
  }

  const sendObj = {
    from: process.env.MAIL_FROM || 'info@rtain.jp',
    to: address,
    subject: subject,
    text: text,
    // 添付ファイル
    attachments: attachments,
  };

  await fs.mkdir('data', { recursive: true });
  await fs.appendFile('data/senddump.log', JSON.stringify(sendObj, null, '  ') + ',\n');
  const result = await transporter.sendMail(sendObj);
  console.log(`${address} ${result.messageId}`);
};

export default sendMail;
