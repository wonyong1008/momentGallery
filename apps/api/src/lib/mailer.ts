import nodemailer from 'nodemailer';

export interface Mail {
  to: string;
  subject: string;
  text: string;
}

export interface Mailer {
  send(mail: Mail): Promise<void>;
}

/** 메일을 보내지 않고 서버 콘솔에 내용을 출력한다. 로컬 개발 전용. */
export function createConsoleMailer(): Mailer {
  return {
    async send(mail) {
      console.log(`\n[메일 — 실제로 보내지 않음]\n받는 사람: ${mail.to}\n제목: ${mail.subject}\n\n${mail.text}\n`);
    },
  };
}

/** SMTP 로 보낸다. 로컬에서는 Mailpit(127.0.0.1:1025)이 받는다. 인증·TLS 설정은 운영 메일 서비스를 정할 때 추가한다. */
export function createSmtpMailer(options: { host: string; port: number; from: string }): Mailer {
  const transport = nodemailer.createTransport({ host: options.host, port: options.port, secure: false });
  return {
    async send(mail) {
      await transport.sendMail({ from: options.from, to: mail.to, subject: mail.subject, text: mail.text });
    },
  };
}
