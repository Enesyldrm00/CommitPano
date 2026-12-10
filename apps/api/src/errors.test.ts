import express, { type Request, type Response } from "express";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { createApp } from "./app.js";
import { config } from "./config.js";
import { errorHandler, HttpError } from "./errors.js";
import { logger } from "./logger.js";
import { parse } from "./validate.js";

const app = createApp();

// Henüz gerçek bir route yok; hata işleyiciyi küçük bir test uygulamasıyla sınıyoruz.
function createTestApp() {
  const testApp = express();
  testApp.use(express.json());
  testApp.post("/items", (req, res) => {
    const body = parse(
      z.object({
        name: z.string().min(1),
        owner: z.object({ email: z.email() }),
      }),
      req.body,
    );
    res.status(201).json(body);
  });
  testApp.get("/conflict", () => {
    throw new HttpError(409, "CONFLICT", "Zaten var");
  });
  testApp.get("/boom", async () => {
    await Promise.resolve();
    throw new Error("veritabanı şifresi: hunter2");
  });
  testApp.use(errorHandler);
  return testApp;
}

describe("hata formatı", () => {
  it("bilinmeyen route → 404 NOT_FOUND", async () => {
    const res = await request(app).get("/yok-boyle-bir-yer");

    expect(res.status).toBe(404);
    expect(res.body).toEqual({
      error: { code: "NOT_FOUND", message: expect.any(String) },
    });
  });

  it("bozuk JSON → 400 VALIDATION_ERROR, ayrıntı sızmaz", async () => {
    const res = await request(app)
      .post("/herhangi")
      .set("Content-Type", "application/json")
      .send("{bozuk");

    expect(res.status).toBe(400);
    expect(res.body).toEqual({
      error: { code: "VALIDATION_ERROR", message: expect.any(String) },
    });
    expect(res.text).not.toMatch(/at |SyntaxError/);
  });

  it("geçersiz body → 400 ve hangi alanın hatalı olduğu details'te", async () => {
    const res = await request(createTestApp())
      .post("/items")
      .send({ name: "", owner: { email: "eposta-degil" } });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("VALIDATION_ERROR");
    expect(res.body.error.details).toEqual(
      expect.arrayContaining([
        { path: "name", message: expect.any(String) },
        { path: "owner.email", message: expect.any(String) },
      ]),
    );
  });

  it("geçerli body → doğrulanmış veri route'a ulaşır", async () => {
    const res = await request(createTestApp())
      .post("/items")
      .send({ name: "a", owner: { email: "a@b.co" }, fazla: "alan" });

    expect(res.status).toBe(201);
    // Şemada olmayan alanlar atılır.
    expect(res.body).toEqual({ name: "a", owner: { email: "a@b.co" } });
  });

  it("HttpError kendi status ve kodunu döner; details yoksa alan da yok", async () => {
    const res = await request(createTestApp()).get("/conflict");

    expect(res.status).toBe(409);
    expect(res.body).toEqual({
      error: { code: "CONFLICT", message: "Zaten var" },
    });
  });

  it("beklenmeyen hata (async handler) → 500, mesajı ve yığın izi sızmaz", async () => {
    const res = await request(createTestApp()).get("/boom");

    expect(res.status).toBe(500);
    expect(res.body).toEqual({
      error: { code: "INTERNAL_ERROR", message: expect.any(String) },
    });
    expect(res.text).not.toContain("hunter2");
  });
});

describe("CORS", () => {
  it("WEB_ORIGIN'e izin verir ve çerezlere (credentials) izin verir", async () => {
    const res = await request(app)
      .get("/healthz")
      .set("Origin", config.WEB_ORIGIN);

    expect(res.headers["access-control-allow-origin"]).toBe(config.WEB_ORIGIN);
    expect(res.headers["access-control-allow-credentials"]).toBe("true");
  });

  it("başka bir origin'e izin vermez", async () => {
    const res = await request(app)
      .get("/healthz")
      .set("Origin", "https://kotu-site.example");

    // cors sabit origin'de başlığı her zaman WEB_ORIGIN olarak yazar; tarayıcı bunu
    // isteği yapan origin'le karşılaştırır, eşleşmezse yanıtı sayfaya vermez.
    // Önemli olan: gelen origin'i yansıtmaması (reflect etmemesi).
    expect(res.headers["access-control-allow-origin"]).not.toBe(
      "https://kotu-site.example",
    );
    expect(res.headers["access-control-allow-origin"]).toBe(config.WEB_ORIGIN);
  });
});

describe("güvenlik başlıkları", () => {
  it("helmet başlıkları var, X-Powered-By yok", async () => {
    const res = await request(app).get("/healthz");

    expect(res.headers["x-content-type-options"]).toBe("nosniff");
    expect(res.headers["x-powered-by"]).toBeUndefined();
  });
});

// Faz 0 sonu: body-parser, 404 ve beklenmeyen hata uç durumları.
describe("request body edge cases", () => {
  it.each([
    ["a bare string", '"metin"'],
    ["a bare number", "123"],
    ["a trailing comma", '{"a":1,}'],
  ])(
    "JSON body with %s → 400 VALIDATION_ERROR (strict JSON)",
    async (_name, raw) => {
      const res = await request(app)
        .post("/herhangi")
        .set("Content-Type", "application/json")
        .send(raw);

      expect(res.status).toBe(400);
      expect(res.body).toEqual({
        error: { code: "VALIDATION_ERROR", message: expect.any(String) },
      });
    },
  );

  it("body over the 100kb limit → 400 VALIDATION_ERROR without leaking parser details", async () => {
    const res = await request(app)
      .post("/herhangi")
      .set("Content-Type", "application/json")
      .send(JSON.stringify({ data: "x".repeat(200 * 1024) }));

    expect(res.status).toBe(400);
    expect(res.body).toEqual({
      error: { code: "VALIDATION_ERROR", message: expect.any(String) },
    });
    expect(res.text).not.toMatch(/too large|PayloadTooLarge|at /);
  });

  it("body just under the limit is parsed and reaches routing (→ 404, not 400)", async () => {
    const res = await request(app)
      .post("/herhangi")
      .set("Content-Type", "application/json")
      .send(JSON.stringify({ data: "x".repeat(90 * 1024) }));

    expect(res.status).toBe(404);
  });

  it("non-JSON content type → body is not parsed and schema check gives 400 with root path", async () => {
    const res = await request(createTestApp())
      .post("/items")
      .set("Content-Type", "text/plain")
      .send('{"name":"a","owner":{"email":"a@b.co"}}');

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("VALIDATION_ERROR");
    // Gövde hiç okunmadı (undefined); hata kök yolda raporlanır.
    expect(res.body.error.details).toEqual([
      { path: "", message: expect.any(String) },
    ]);
  });

  // Aşağıdaki üçü body-parser'ın "entity." ile başlamayan istemci hataları.
  // İstemcinin bozuk isteği 500 dönmemeli ve "beklenmeyen hata" diye loglanmamalı.
  it("unsupported charset → 4xx client error, not 500", async () => {
    const res = await request(app)
      .post("/herhangi")
      .set("Content-Type", "application/json; charset=iso-8859-1")
      .send('{"a":1}');

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("VALIDATION_ERROR");
  });

  it("unsupported Content-Encoding → 4xx client error, not 500", async () => {
    const res = await request(app)
      .post("/herhangi")
      .set("Content-Type", "application/json")
      .set("Content-Encoding", "bilinmeyen")
      .send('{"a":1}');

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("VALIDATION_ERROR");
  });

  it("corrupt gzip body → 4xx client error, not 500", async () => {
    const res = await request(app)
      .post("/herhangi")
      .set("Content-Type", "application/json")
      .set("Content-Encoding", "gzip")
      .send("bu gzip degil");

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("VALIDATION_ERROR");
  });
});

describe("not found handling", () => {
  it.each(["post", "put", "patch", "delete"] as const)(
    "unknown route with %s → 404 NOT_FOUND in JSON format",
    async (method) => {
      const res = await request(app)[method]("/yok-boyle-bir-yer");

      expect(res.status).toBe(404);
      expect(res.headers["content-type"]).toMatch(/application\/json/);
      expect(res.body).toEqual({
        error: { code: "NOT_FOUND", message: expect.any(String) },
      });
    },
  );

  it("existing path with wrong method (POST /healthz) → 404 NOT_FOUND", async () => {
    const res = await request(app).post("/healthz");

    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe("NOT_FOUND");
  });

  it("error responses also carry security headers", async () => {
    const res = await request(app).get("/yok-boyle-bir-yer");

    expect(res.headers["x-content-type-options"]).toBe("nosniff");
    expect(res.headers["x-powered-by"]).toBeUndefined();
  });
});

describe("unexpected errors", () => {
  function createThrowingApp() {
    const testApp = express();
    testApp.get("/sync", () => {
      throw new Error("gizli-sync-ayrinti");
    });
    testApp.get("/string", () => {
      // Error olmayan bir değer fırlatılırsa da format bozulmamalı.
      // eslint-disable-next-line @typescript-eslint/only-throw-error
      throw "gizli-string-ayrinti";
    });
    testApp.get("/conflict", () => {
      throw new HttpError(409, "CONFLICT", "Zaten var");
    });
    testApp.get("/fake-parser-5xx", () => {
      // body-parser'a benzeyen ama 5xx taşıyan hata 400'e çevrilmemeli.
      throw Object.assign(new Error("gizli"), {
        type: "entity.x",
        status: 500,
      });
    });
    testApp.get("/exposed-4xx", () => {
      // body-parser dışından gelen http-errors tarzı 4xx: bilinçli olarak 400'e çevriliyor
      // (errors.ts'deki isClientRequestError yorumuna bak).
      throw Object.assign(new Error("gizli"), { status: 401, expose: true });
    });
    testApp.use(errorHandler);
    return testApp;
  }

  it("exposed 4xx error from any source → 400 VALIDATION_ERROR without its message", async () => {
    const res = await request(createThrowingApp()).get("/exposed-4xx");

    expect(res.status).toBe(400);
    expect(res.body).toEqual({
      error: { code: "VALIDATION_ERROR", message: "İstek gövdesi okunamadı" },
    });
    expect(res.text).not.toContain("gizli");
  });

  it.each(["/sync", "/string", "/fake-parser-5xx"])(
    "%s → 500 INTERNAL_ERROR, no message or stack trace leaks",
    async (path) => {
      const res = await request(createThrowingApp()).get(path);

      expect(res.status).toBe(500);
      expect(res.body).toEqual({
        error: { code: "INTERNAL_ERROR", message: expect.any(String) },
      });
      expect(res.text).not.toMatch(/gizli|stack|at /);
    },
  );

  it("unexpected error is logged with the original error object", async () => {
    const logSpy = vi.spyOn(logger, "error").mockImplementation(() => {});

    await request(createThrowingApp()).get("/sync");

    expect(logSpy).toHaveBeenCalledTimes(1);
    expect(logSpy).toHaveBeenCalledWith(
      { err: expect.objectContaining({ message: "gizli-sync-ayrinti" }) },
      expect.any(String),
    );
  });

  it("expected HttpError is not logged as an unexpected error", async () => {
    const logSpy = vi.spyOn(logger, "error").mockImplementation(() => {});

    await request(createThrowingApp()).get("/conflict");

    expect(logSpy).not.toHaveBeenCalled();
  });

  it("delegates to Express when headers were already sent (no second response)", () => {
    const err = new Error("yarida kaldi");
    const status = vi.fn();
    const next = vi.fn();

    errorHandler(
      err,
      {} as Request,
      { headersSent: true, status } as unknown as Response,
      next,
    );

    expect(next).toHaveBeenCalledWith(err);
    expect(status).not.toHaveBeenCalled();
  });
});

describe("CORS preflight", () => {
  it("OPTIONS from WEB_ORIGIN → 204 with credentials, methods and requested headers allowed", async () => {
    const res = await request(app)
      .options("/healthz")
      .set("Origin", config.WEB_ORIGIN)
      .set("Access-Control-Request-Method", "POST")
      .set("Access-Control-Request-Headers", "content-type");

    expect(res.status).toBe(204);
    expect(res.headers["access-control-allow-origin"]).toBe(config.WEB_ORIGIN);
    expect(res.headers["access-control-allow-credentials"]).toBe("true");
    expect(res.headers["access-control-allow-methods"]).toMatch(/POST/);
    expect(res.headers["access-control-allow-headers"]).toMatch(
      /content-type/i,
    );
  });

  it("OPTIONS from a foreign origin does not reflect that origin", async () => {
    const res = await request(app)
      .options("/healthz")
      .set("Origin", "https://kotu-site.example")
      .set("Access-Control-Request-Method", "DELETE");

    expect(res.headers["access-control-allow-origin"]).not.toBe(
      "https://kotu-site.example",
    );
  });

  it("preflight on an unknown route does not fall through to the 404 handler", async () => {
    const res = await request(app)
      .options("/yok-boyle-bir-yer")
      .set("Origin", config.WEB_ORIGIN)
      .set("Access-Control-Request-Method", "POST");

    expect(res.status).toBe(204);
  });
});
