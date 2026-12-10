import { describe, expect, it } from "vitest";
import { envSchema } from "./config.js";

const valid = {
  NODE_ENV: "development",
  PORT: "4000",
  API_URL: "http://localhost:4000",
  WEB_ORIGIN: "http://localhost:3000",
  DATABASE_URL: "postgresql://u:p@localhost:5432/db",
  REDIS_URL: "redis://localhost:6379",
};

describe("ortam değişkeni şeması", () => {
  it("geçerli değerleri kabul eder, PORT'u sayıya çevirir", () => {
    const result = envSchema.safeParse(valid);

    expect(result.success).toBe(true);
    expect(result.data?.PORT).toBe(4000);
  });

  it("eksik değişkeni reddeder", () => {
    const { DATABASE_URL, ...missing } = valid;

    expect(envSchema.safeParse(missing).success).toBe(false);
  });

  it.each([
    ["sonda /", "http://localhost:3000/"],
    ["path", "http://localhost:3000/app"],
    ["http(s) olmayan", "ftp://localhost:3000"],
  ])("WEB_ORIGIN %s içeremez", (_name, value) => {
    expect(envSchema.safeParse({ ...valid, WEB_ORIGIN: value }).success).toBe(
      false,
    );
  });

  it("yanlış protokollü veritabanı ve Redis adreslerini reddeder", () => {
    expect(
      envSchema.safeParse({ ...valid, DATABASE_URL: "mysql://x" }).success,
    ).toBe(false);
    expect(
      envSchema.safeParse({ ...valid, REDIS_URL: "http://x" }).success,
    ).toBe(false);
  });

  it("geçersiz PORT ve NODE_ENV'i reddeder", () => {
    expect(envSchema.safeParse({ ...valid, PORT: "abc" }).success).toBe(false);
    expect(envSchema.safeParse({ ...valid, PORT: "70000" }).success).toBe(
      false,
    );
    expect(envSchema.safeParse({ ...valid, NODE_ENV: "staging" }).success).toBe(
      false,
    );
  });
});
