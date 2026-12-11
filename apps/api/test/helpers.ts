import type { Express } from "express";
import request from "supertest";
import { SESSION_COOKIE } from "../src/session.js";

export type TestUser = { id: string; cookie: string };

// Kayıt olup oturumu açık bir kullanıcı döner. Kayıt uç noktası üzerinden gidiyor:
// testler gerçek oturum çerezini kullansın. Kayıt hız sınırı (15 dakikada 10) yüzünden
// bir testte en fazla 10 kullanıcı; Redis her testten önce temizleniyor.
export async function signUp(app: Express, name: string): Promise<TestUser> {
  const res = await request(app)
    .post("/auth/register")
    .send({
      email: `${name.toLowerCase()}@example.com`,
      password: "dogru-at-pil-zimba",
      name,
    });
  if (res.status !== 201) {
    throw new Error(
      `Kayıt başarısız: ${res.status} ${JSON.stringify(res.body)}`,
    );
  }
  const cookie = res
    .get("Set-Cookie")!
    .find((c) => c.startsWith(`${SESSION_COOKIE}=`))!
    .split(";")[0]!;
  return { id: (res.body as { user: { id: string } }).user.id, cookie };
}
