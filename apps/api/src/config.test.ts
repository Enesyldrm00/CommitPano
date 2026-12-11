import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { envSchema } from "./config.js";

const valid = {
  NODE_ENV: "development",
  PORT: "4000",
  API_URL: "http://localhost:4000",
  WEB_ORIGIN: "http://localhost:3000",
  DATABASE_URL: "postgresql://u:p@localhost:5432/db",
  REDIS_URL: "redis://localhost:6379",
  SESSION_SECRET: "a".repeat(32),
  GITHUB_OAUTH_CLIENT_ID: "client-id",
  GITHUB_OAUTH_CLIENT_SECRET: "client-secret",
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

  it("32 karakterden kısa SESSION_SECRET'ı reddeder", () => {
    expect(
      envSchema.safeParse({ ...valid, SESSION_SECRET: "a".repeat(31) }).success,
    ).toBe(false);
    expect(envSchema.safeParse({ ...valid, SESSION_SECRET: "" }).success).toBe(
      false,
    );
  });

  it("COOKIE_DOMAIN boş ya da yoksa tanımsız, doluysa aynen kalır", () => {
    expect(envSchema.parse(valid).COOKIE_DOMAIN).toBeUndefined();
    expect(
      envSchema.parse({ ...valid, COOKIE_DOMAIN: "" }).COOKIE_DOMAIN,
    ).toBeUndefined();
    expect(
      envSchema.parse({ ...valid, COOKIE_DOMAIN: ".example.com" })
        .COOKIE_DOMAIN,
    ).toBe(".example.com");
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

// Faz 0 sonu: sınır değerler ve boş .env senaryoları.
describe("env schema edge cases", () => {
  it.each(["1", "65535"])("accepts boundary PORT %s", (port) => {
    expect(envSchema.safeParse({ ...valid, PORT: port }).success).toBe(true);
  });

  // Boş string Number("") = 0'a çevrilir; min(1) bunu yakalamalı.
  it.each(["0", "", " ", "-1", "4000.5", "65536"])(
    "rejects PORT %j",
    (port) => {
      expect(envSchema.safeParse({ ...valid, PORT: port }).success).toBe(false);
    },
  );

  // .env'de "DEGISKEN=" diye boş bırakılan değer boş string olarak gelir.
  it.each([
    "API_URL",
    "WEB_ORIGIN",
    "DATABASE_URL",
    "REDIS_URL",
    "NODE_ENV",
    "SESSION_SECRET",
    "GITHUB_OAUTH_CLIENT_ID",
    "GITHUB_OAUTH_CLIENT_SECRET",
  ])("rejects empty string for %s", (key) => {
    expect(envSchema.safeParse({ ...valid, [key]: "" }).success).toBe(false);
  });

  it("rejects a completely empty environment and reports every variable", () => {
    const result = envSchema.safeParse({});

    expect(result.success).toBe(false);
    const paths = result.error!.issues.map((issue) => issue.path.join("."));
    expect(paths.sort()).toEqual(Object.keys(valid).sort());
  });

  it.each([
    ["query string", "http://localhost:3000?x=1"],
    ["user info", "http://u:p@localhost:3000"],
    ["explicit default port", "http://localhost:80"],
    ["uppercase host", "http://LOCALHOST:3000"],
    ["fragment", "http://localhost:3000#a"],
    ["wildcard", "*"],
  ])("WEB_ORIGIN with %s is rejected", (_name, value) => {
    expect(envSchema.safeParse({ ...valid, WEB_ORIGIN: value }).success).toBe(
      false,
    );
  });

  it("accepts an https production-style WEB_ORIGIN", () => {
    expect(
      envSchema.safeParse({ ...valid, WEB_ORIGIN: "https://app.example.com" })
        .success,
    ).toBe(true);
  });

  it.each([
    ["without protocol", "localhost:4000"],
    ["with ftp protocol", "ftp://localhost:4000"],
  ])("rejects API_URL %s", (_name, value) => {
    expect(envSchema.safeParse({ ...valid, API_URL: value }).success).toBe(
      false,
    );
  });

  it("accepts postgres:// and rediss:// (TLS) schemes", () => {
    expect(
      envSchema.safeParse({
        ...valid,
        DATABASE_URL: "postgres://u:p@db:5432/x",
        REDIS_URL: "rediss://cache:6380",
      }).success,
    ).toBe(true);
  });

  it("validation error text does not contain the secret value", () => {
    const result = envSchema.safeParse({
      ...valid,
      DATABASE_URL: "mysql://u:sup3r-gizli@h/db",
    });

    expect(result.success).toBe(false);
    expect(z.prettifyError(result.error!)).not.toContain("sup3r-gizli");
  });
});

describe("startup with invalid env", () => {
  // config.ts'yi gerçek bir alt süreçte yükler; process.exit(1) bu süreci öldürmez.
  it("exits with code 1, names the bad variable and does not print its value", () => {
    const result = spawnSync(
      process.execPath,
      ["--import", "tsx", "src/config.ts"],
      {
        cwd: fileURLToPath(new URL("..", import.meta.url)),
        env: {
          ...process.env,
          ...valid,
          DATABASE_URL: "mysql://u:sup3r-gizli@h/db",
        },
        encoding: "utf8",
        // spawnSync event loop'u bloklar; Vitest'in zaman aşımı onu kesemez.
        timeout: 15_000,
      },
    );

    expect(result.status).toBe(1);
    expect(result.stderr).toContain("DATABASE_URL");
    expect(result.stderr + result.stdout).not.toContain("sup3r-gizli");
  });
});
