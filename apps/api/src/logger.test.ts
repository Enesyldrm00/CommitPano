import express from "express";
import { pino } from "pino";
import { pinoHttp } from "pino-http";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "./app.js";
import { logger, redactUrl } from "./logger.js";

// Testlerde logger "silent"; redact'ı sınamak için seviyeyi geçici olarak açıp
// pino'nun yazdığı hedefi (stream) dinliyoruz. Hiçbir şey terminale basılmaz.
type Stream = { write: (line: string) => boolean };
const stream = (logger as unknown as Record<symbol, Stream>)[
  pino.symbols.streamSym
]!;

let lines: string[];

beforeEach(() => {
  lines = [];
  vi.spyOn(stream, "write").mockImplementation((line: string) => {
    lines.push(line);
    return true;
  });
  logger.level = "info";
});

afterEach(() => {
  logger.level = "silent";
});

function output() {
  return lines.join("");
}

describe("log redaction", () => {
  it("request log hides cookie and authorization headers", async () => {
    await request(createApp())
      .get("/healthz")
      .set("Cookie", "sid=gizli-oturum")
      .set("Authorization", "Bearer gizli-token");

    // pino-http yanıt bitince loglar; satırın yazılmasını bekle (sabit sleep yok).
    await vi.waitFor(() => expect(lines.length).toBeGreaterThan(0));
    const entry = JSON.parse(lines.find((l) => l.includes('"req"'))!);

    expect(entry.req.headers.cookie).toBe("[Redacted]");
    expect(entry.req.headers.authorization).toBe("[Redacted]");
    expect(output()).not.toMatch(/gizli-oturum|gizli-token/);
  });

  it("response log hides set-cookie header", async () => {
    const testApp = express();
    testApp.use(pinoHttp({ logger }));
    testApp.get("/login", (_req, res) => {
      res.cookie("sid", "gizli-yeni-oturum").json({ ok: true });
    });

    await request(testApp).get("/login");

    await vi.waitFor(() => expect(lines.length).toBeGreaterThan(0));
    const entry = JSON.parse(lines.find((l) => l.includes('"res"'))!);
    expect(entry.res.headers["set-cookie"]).toBe("[Redacted]");
    expect(output()).not.toContain("gizli-yeni-oturum");
  });

  it("hides top-level and one-level-nested password fields", () => {
    logger.info({ password: "gizli-1" }, "a");
    logger.info(
      { user: { password: "gizli-2", passwordHash: "gizli-3" } },
      "b",
    );

    expect(lines).toHaveLength(2);
    expect(output()).not.toMatch(/gizli-1|gizli-2|gizli-3/);
    expect(output()).toContain("[Redacted]");
  });
});

describe("URL redaction", () => {
  it.each([
    ["/invites/abc_DEF-123/accept", "/invites/[Redacted]/accept"],
    [
      "/auth/github/callback?code=gizli-kod&state=gizli-state",
      "/auth/github/callback?code=[Redacted]&state=[Redacted]",
    ],
    [
      "/auth/github/callback?state=s#x",
      "/auth/github/callback?state=[Redacted]#x",
    ],
    ["/workspaces?decode=1", "/workspaces?decode=1"],
    ["/workspaces/42/members", "/workspaces/42/members"],
    ["/INVITES/abc/accept", "/invites/[Redacted]/accept"],
  ])("%s", (url, expected) => {
    expect(redactUrl(url)).toBe(expected);
  });

  it("request log does not contain the invite token", async () => {
    const token = "gizli-davet-tokeni-1234567890abcdefghijklmno";
    await request(createApp()).post(`/invites/${token}/accept`);

    await vi.waitFor(() => expect(lines.length).toBeGreaterThan(0));
    const entry = JSON.parse(lines.find((l) => l.includes('"req"'))!);

    expect(entry.req.url).toBe("/invites/[Redacted]/accept");
    expect(output()).not.toContain(token);
  });

  it("request log does not contain OAuth code or state (url, query or params)", async () => {
    await request(createApp()).get(
      "/auth/github/callback?code=gizli-kod-123&state=gizli-state-456",
    );

    await vi.waitFor(() => expect(lines.length).toBeGreaterThan(0));
    const entry = JSON.parse(lines.find((l) => l.includes('"req"'))!);

    expect(entry.req.query).toBeUndefined();
    expect(output()).not.toMatch(/gizli-kod-123|gizli-state-456/);
  });
});
