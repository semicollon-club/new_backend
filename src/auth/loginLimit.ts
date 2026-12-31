import type { Request } from "express";
import { createCounter, type Limit, visitorIp } from "../http/rateLimit.js";
import { DEVICE_COOKIE } from "./device.js";
import { AuthError, type AuthService } from "./service.js";

const WINDOW_MS = 15 * 60 * 1000;

// 15분 동안 허용하는 로그인 실패 횟수
const MAX = {
  /** 이 계정으로 로그인한 적이 있는 브라우저 하나. 아래 세 가지는 보지 않으므로, 남이 계정을 노려도 주인은 로그인할 수 있다. */
  device: 10,
  /** 처음 보는 브라우저들이 한 계정에 한 시도를 모두 더해서. IP 를 바꿔 가며 노려도 하루에 960번을 넘지 못한다. */
  account: 10,
  /** 한 IP 에서 여러 계정을 노리는 경우. 모임 때는 학교 IP 하나로 여럿이 로그인하므로 넉넉하게 둔다. */
  visitor: 50,
  /** 방문자 IP 헤더를 꾸며 서버에 직접 접속하는 경우. 평소에는 Vercel 서버 하나에 방문자가 모이므로 더 넉넉하게 둔다. */
  peer: 300,
};

export class TooManyFailures extends Error {
  constructor(readonly waitMs: number) {
    super("too many failed logins");
  }
}

/** 비밀번호 대입을 막는다. 실패가 너무 많으면 비밀번호를 확인하지 않고 TooManyFailures 를 던진다. */
export function createLoginLimit(auth: AuthService) {
  const failures = createCounter(WINDOW_MS);

  return async <T>(req: Request, input: string, login: () => Promise<T>): Promise<T> => {
    const username = input.toLowerCase();
    const cookie = (req.cookies as Record<string, unknown> | undefined)?.[DEVICE_COOKIE];
    const device = typeof cookie === "string" ? await auth.knownDevice(username, cookie) : null;
    const limits: Limit[] = device
      ? [{ key: `device ${device}`, max: MAX.device }]
      : [
          // 없는 아이디도 똑같이 센다. 다르게 세면 막히는지를 보고 아이디가 있는지 알 수 있다.
          { key: `account ${username}`, max: MAX.account },
          { key: `visitor ${visitorIp(req)}`, max: MAX.visitor },
          { key: `peer ${req.ip}`, max: MAX.peer },
        ];

    // 확인하기 전에 먼저 세고, 틀린 비밀번호가 아니었으면 되돌린다. 나중에 세면 한꺼번에 보낸 요청이 모두 통과한다.
    const wait = failures.take(limits);
    if (wait > 0) throw new TooManyFailures(wait);
    try {
      const result = await login();
      failures.giveBack(limits);
      return result;
    } catch (e) {
      if (!(e instanceof AuthError)) failures.giveBack(limits); // DB 장애처럼 비밀번호와 상관없는 실패
      throw e;
    }
  };
}
