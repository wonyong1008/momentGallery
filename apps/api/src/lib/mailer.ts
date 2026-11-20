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
  // 메일 서버가 응답하지 않을 때 요청이 오래 매달리지 않도록 시간 제한을 둔다 (nodemailer 기본값은 2분).
  const transport = nodemailer.createTransport({ host: options.host, port: options.port, secure: false, connectionTimeout: 5000, greetingTimeout: 5000, socketTimeout: 10_000 });
  return {
    async send(mail) {
      await transport.sendMail({ from: options.from, to: mail.to, subject: mail.subject, text: mail.text });
    },
  };
}

/** 첫 번째로 보내 보고 실패하면 두 번째로 보낸다. 로컬 개발에서 Mailpit 이 꺼져 있어도 콘솔에서 링크를 볼 수 있게 한다. */
export function withFallback(primary: Mailer, fallback: Mailer): Mailer {
  return {
    async send(mail) {
      try {
        await primary.send(mail);
      } catch (err) {
        console.error(`[mailer] 메일 서버로 보내지 못해 콘솔에 출력합니다: ${(err as Error).message}`);
        await fallback.send(mail);
      }
    },
  };
}
