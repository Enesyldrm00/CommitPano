import { HttpResponse, http } from "msw";
import { setupServer } from "msw/node";
import request from "supertest";
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { createApp } from "./app.js";
import { prisma } from "./db.js";
import { redis } from "./redis.js";
import { SESSION_COOKIE } from "./session.js";

const app = createApp();

const GITHUB_USER = {
  id: 583231,
  login: "Octo-Cat",
  name: "The Octocat",
  avatar_url: "https://avatars.githubusercontent.com/u/583231",
};
const PRIMARY_EMAIL = {
  email: "Octo@Example.com",
  primary: true,
  verified: true,
};

// GitHub'ın üç ucu taklit ediliyor. Her test gerektiğinde server.use ile değiştirir.
const defaultHandlers = [
  http.post("https://github.com/login/oauth/access_token", () =>
    HttpResponse.json({
      access_token: "gho_test",
      token_type: "bearer",
      scope: "user:email",
    }),
  ),
  http.get("https://api.github.com/user", () => HttpResponse.json(GITHUB_USER)),
  http.get("https://api.github.com/user/emails", () =>
    HttpResponse.json([
      { email: "secondary@example.com", primary: false, verified: true },
      PRIMARY_EMAIL,
    ]),
  ),
  // Taklit edilmemiş bir GitHub isteği gerçek ağa çıkmasın, hata versin.
  http.all("https://github.com/*", () => HttpResponse.error()),
  http.all("https://api.github.com/*", () => HttpResponse.error()),
];

const server = setupServer(...defaultHandlers);
// Supertest'in uygulamaya attığı yerel istekler taklit edilmeden geçsin.
beforeAll(() => server.listen({ onUnhandledFrame: "bypass" }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

function cookieOf(res: request.Response): string | undefined {
  return res
    .get("Set-Cookie")
    ?.find((c) => c.startsWith(`${SESSION_COOKIE}=`))
    ?.split(";")[0];
}

// /auth/github'a gider; GitHub'a yönlendirme adresini ve oturum çerezini döner.
async function startFlow(path = "/auth/github", cookie?: string) {
  const req = request(app).get(path);
  if (cookie) void req.set("Cookie", cookie);
  const res = await req;
  const location = new URL(res.get("Location")!);
  return {
    res,
    location,
    state: location.searchParams.get("state")!,
    cookie: cookieOf(res) ?? cookie!,
  };
}

// GitHub'ın kullanıcıyı geri gönderdiği callback'i taklit eder.
function callback(cookie: string, query: Record<string, string>) {
  return request(app)
    .get("/auth/github/callback")
    .query(query)
    .set("Cookie", cookie);
}

// Tam akış: başlat → (GitHub'da izin) → callback.
async function githubLogin() {
  const flow = await startFlow();
  const res = await callback(flow.cookie, {
    code: "code-123",
    state: flow.state,
  });
  return { res, cookie: cookieOf(res) };
}

describe("GET /auth/github", () => {
  it("GitHub'ın yetki sayfasına doğru parametrelerle yönlendirir", async () => {
    const { res, location } = await startFlow();

    expect(res.status).toBe(302);
    expect(location.origin + location.pathname).toBe(
      "https://github.com/login/oauth/authorize",
    );
    expect(Object.fromEntries(location.searchParams)).toEqual({
      client_id: "test-client-id",
      redirect_uri: `${process.env.API_URL}/auth/github/callback`,
      scope: "user:email",
      state: expect.stringMatching(/^[\w-]{43}$/),
      code_challenge: expect.stringMatching(/^[\w-]{43}$/),
      code_challenge_method: "S256",
    });
  });

  it("her istekte farklı state üretir", async () => {
    const a = await startFlow();
    const b = await startFlow();

    expect(a.state).not.toBe(b.state);
  });

  it("yönlendirmede client secret yok", async () => {
    const { res } = await startFlow();

    expect(res.get("Location")).not.toContain("test-client-secret");
  });
});

describe("GET /auth/github/callback", () => {
  it("yeni GitHub kullanıcısı için şifresiz hesap açar, oturum açıp web'e yönlendirir", async () => {
    const { res, cookie } = await githubLogin();

    expect(res.status).toBe(302);
    expect(res.get("Location")).toBe(`${process.env.WEB_ORIGIN}/`);
    const user = await prisma.user.findUniqueOrThrow({
      where: { githubId: BigInt(GITHUB_USER.id) },
    });
    expect(user).toMatchObject({
      email: "octo@example.com", // birincil + doğrulanmış, küçük harf
      name: "The Octocat",
      username: "octo-cat",
      avatarUrl: GITHUB_USER.avatar_url,
      passwordHash: null,
    });
    const me = await request(app).get("/me").set("Cookie", cookie!);
    expect(me.body.user.id).toBe(user.id);
  });

  it.each(["javascript:alert(1)", "http://example.com/a.png", "avatar"])(
    "https olmayan avatar adresi (%s) saklanmaz, giriş yine çalışır",
    async (avatar_url) => {
      server.use(
        http.get("https://api.github.com/user", () =>
          HttpResponse.json({ ...GITHUB_USER, avatar_url }),
        ),
      );

      const { res } = await githubLogin();

      expect(res.status).toBe(302);
      const user = await prisma.user.findFirstOrThrow();
      expect(user.avatarUrl).toBeNull();
    },
  );

  it("GitHub'da ad yoksa login'i ad olarak kullanır", async () => {
    server.use(
      http.get("https://api.github.com/user", () =>
        HttpResponse.json({ ...GITHUB_USER, name: null }),
      ),
    );

    await githubLogin();

    const user = await prisma.user.findFirstOrThrow();
    expect(user.name).toBe("Octo-Cat");
  });

  it("kullanıcı adı alınmışsa sayı eki verir", async () => {
    await prisma.user.create({
      data: { email: "x@example.com", name: "X", username: "octo-cat" },
    });

    await githubLogin();

    const user = await prisma.user.findUniqueOrThrow({
      where: { githubId: BigInt(GITHUB_USER.id) },
    });
    expect(user.username).toBe("octo-cat2");
  });

  it("aynı github_id ile ikinci girişte yeni hesap açmaz, aynı kullanıcıyla giriş yapar", async () => {
    await githubLogin();
    const { res, cookie } = await githubLogin();

    expect(res.get("Location")).toBe(`${process.env.WEB_ORIGIN}/`);
    expect(await prisma.user.count()).toBe(1);
    const me = await request(app).get("/me").set("Cookie", cookie!);
    expect(me.status).toBe(200);
  });

  it("e-postası mevcut bir hesapla eşleşirse birleştirmez, giriş yapmaz, girişe yönlendirir", async () => {
    const existing = await prisma.user.create({
      data: {
        email: "octo@example.com",
        name: "Ayşe",
        username: "ayse",
        passwordHash: "$argon2id$x",
      },
    });

    const { res, cookie } = await githubLogin();

    expect(res.status).toBe(302);
    expect(res.get("Location")).toBe(
      `${process.env.WEB_ORIGIN}/login?error=github_email_exists`,
    );
    expect(await prisma.user.count()).toBe(1);
    const after = await prisma.user.findUniqueOrThrow({
      where: { id: existing.id },
    });
    expect(after.githubId).toBeNull(); // hesaba GitHub bağlanmadı
    if (cookie) {
      expect((await request(app).get("/me").set("Cookie", cookie)).status).toBe(
        401,
      );
    }
  });

  it("doğrulanmış birincil e-posta yoksa hesap açmaz", async () => {
    server.use(
      http.get("https://api.github.com/user/emails", () =>
        HttpResponse.json([{ ...PRIMARY_EMAIL, verified: false }]),
      ),
    );

    const { res } = await githubLogin();

    expect(res.get("Location")).toBe(
      `${process.env.WEB_ORIGIN}/login?error=github_no_email`,
    );
    expect(await prisma.user.count()).toBe(0);
  });

  it("state uyuşmazsa 400 döner, GitHub'a hiç istek atmaz", async () => {
    let tokenCalls = 0;
    server.use(
      http.post("https://github.com/login/oauth/access_token", () => {
        tokenCalls++;
        return HttpResponse.json({ access_token: "x" });
      }),
    );
    const flow = await startFlow();

    const res = await callback(flow.cookie, {
      code: "code-123",
      state: "saldirganin-state-i",
    });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("VALIDATION_ERROR");
    expect(tokenCalls).toBe(0);
    expect(await prisma.user.count()).toBe(0);
  });

  it("akış başlatılmamış oturumla (state yok) callback 400", async () => {
    const res = await request(app)
      .get("/auth/github/callback")
      .query({ code: "c", state: "s" });

    expect(res.status).toBe(400);
  });

  it("state parametresi eksikse 400", async () => {
    const flow = await startFlow();

    const res = await callback(flow.cookie, { code: "code-123" });

    expect(res.status).toBe(400);
  });

  it("state tek kullanımlık: aynı callback ikinci kez 400", async () => {
    const flow = await startFlow();
    await callback(flow.cookie, { code: "code-123", state: flow.state });

    const again = await callback(flow.cookie, {
      code: "code-123",
      state: flow.state,
    });

    expect(again.status).toBe(400);
  });

  it("token isteğinde code ve PKCE verifier'ı gönderir; verifier challenge ile eşleşir", async () => {
    let body: URLSearchParams | undefined;
    server.use(
      http.post(
        "https://github.com/login/oauth/access_token",
        async ({ request: req }) => {
          body = new URLSearchParams(await req.text());
          return HttpResponse.json({ access_token: "gho_test" });
        },
      ),
    );
    const flow = await startFlow();

    await callback(flow.cookie, { code: "code-123", state: flow.state });

    expect(body?.get("code")).toBe("code-123");
    expect(body?.get("client_secret")).toBe("test-client-secret");
    expect(body?.get("redirect_uri")).toBe(
      `${process.env.API_URL}/auth/github/callback`,
    );
    const { createHash } = await import("node:crypto");
    const challenge = createHash("sha256")
      .update(body!.get("code_verifier")!)
      .digest("base64url");
    expect(challenge).toBe(flow.location.searchParams.get("code_challenge"));
  });

  it("kullanıcı izni reddederse girişe github_denied ile döner", async () => {
    const flow = await startFlow();

    const res = await callback(flow.cookie, {
      error: "access_denied",
      state: flow.state,
    });

    expect(res.get("Location")).toBe(
      `${process.env.WEB_ORIGIN}/login?error=github_denied`,
    );
  });

  it.each([
    [
      "geçersiz code (200 + error gövdesi)",
      http.post("https://github.com/login/oauth/access_token", () =>
        HttpResponse.json({ error: "bad_verification_code" }),
      ),
    ],
    [
      "token ucu 500",
      http.post("https://github.com/login/oauth/access_token", () =>
        HttpResponse.text("oops", { status: 500 }),
      ),
    ],
    [
      "/user 401",
      http.get("https://api.github.com/user", () =>
        HttpResponse.json({ message: "Bad credentials" }, { status: 401 }),
      ),
    ],
    [
      "/user/emails 403 (izin verilmemiş)",
      http.get("https://api.github.com/user/emails", () =>
        HttpResponse.json({}, { status: 403 }),
      ),
    ],
    [
      "ağ hatası",
      http.get("https://api.github.com/user", () => HttpResponse.error()),
    ],
    [
      "beklenmeyen yanıt şekli",
      http.get("https://api.github.com/user", () =>
        HttpResponse.json({ id: "abc" }),
      ),
    ],
  ])(
    "GitHub tarafı hata verirse (%s) girişe github_failed ile döner",
    async (_case, handler) => {
      server.use(handler);

      const { res } = await githubLogin();

      expect(res.status).toBe(302);
      expect(res.get("Location")).toBe(
        `${process.env.WEB_ORIGIN}/login?error=github_failed`,
      );
      expect(await prisma.user.count()).toBe(0);
    },
  );

  it("GitHub token'ı veritabanına ve oturuma yazılmaz", async () => {
    await githubLogin();

    const user = await prisma.user.findFirstOrThrow();
    expect(
      JSON.stringify(user, (_k, v: unknown) =>
        typeof v === "bigint" ? v.toString() : v,
      ),
    ).not.toContain("gho_test");
    const { redis } = await import("./redis.js");
    for (const key of await redis.keys("sess:*")) {
      expect(await redis.get(key)).not.toContain("gho_test");
    }
  });

  it("aynı GitHub kullanıcısı paralel iki callback'te tek hesap açar", async () => {
    const [a, b] = await Promise.all([githubLogin(), githubLogin()]);

    expect(a.res.get("Location")).toBe(`${process.env.WEB_ORIGIN}/`);
    expect(b.res.get("Location")).toBe(`${process.env.WEB_ORIGIN}/`);
    expect(await prisma.user.count()).toBe(1);
  });
});

// Şifreyle kayıt olmuş, oturumu açık bir kullanıcı.
async function registeredUser(email = "ayse@example.com") {
  const res = await request(app).post("/auth/register").send({
    email,
    password: "dogru-at-pil-zimba",
    name: "Ayşe",
  });
  return { id: res.body.user.id as string, cookie: cookieOf(res)! };
}

// Oturum açık kullanıcı için bağlama akışı: başlat → callback.
async function githubLink(cookie: string) {
  const flow = await startFlow("/auth/github/link", cookie);
  const res = await callback(flow.cookie, {
    code: "code-123",
    state: flow.state,
  });
  return res;
}

describe("GET /auth/github/link", () => {
  it("oturumsuz 401", async () => {
    const res = await request(app).get("/auth/github/link");

    expect(res.status).toBe(401);
  });

  it("GitHub'a aynı parametrelerle yönlendirir", async () => {
    const { cookie } = await registeredUser();

    const { res, location } = await startFlow("/auth/github/link", cookie);

    expect(res.status).toBe(302);
    expect(location.searchParams.get("client_id")).toBe("test-client-id");
    expect(location.searchParams.get("state")).toBeTruthy();
  });

  it("GitHub hesabını mevcut kullanıcıya bağlar, ayarlara döner", async () => {
    const { id, cookie } = await registeredUser();

    const res = await githubLink(cookie);

    expect(res.status).toBe(302);
    expect(res.get("Location")).toBe(
      `${process.env.WEB_ORIGIN}/settings?github=linked`,
    );
    const user = await prisma.user.findUniqueOrThrow({ where: { id } });
    expect(user.githubId).toBe(BigInt(GITHUB_USER.id));
    expect(await prisma.user.count()).toBe(1); // yeni hesap açılmadı
    // Oturum hâlâ aynı kullanıcıda.
    const me = await request(app).get("/me").set("Cookie", cookie);
    expect(me.body.user).toMatchObject({ id, githubLinked: true });
    expect(me.body.user).not.toHaveProperty("githubId");
  });

  it("bağladıktan sonra GitHub ile giriş aynı hesaba girer", async () => {
    const { id, cookie } = await registeredUser();
    await githubLink(cookie);

    const { cookie: githubCookie } = await githubLogin();

    const me = await request(app).get("/me").set("Cookie", githubCookie!);
    expect(me.body.user.id).toBe(id);
  });

  it("e-postası GitHub'dakiyle aynı olmasa da bağlar (sahiplik iki girişle kanıtlandı)", async () => {
    const { id, cookie } = await registeredUser("baska@example.com");

    await githubLink(cookie);

    const user = await prisma.user.findUniqueOrThrow({ where: { id } });
    expect(user.githubId).toBe(BigInt(GITHUB_USER.id));
    expect(user.email).toBe("baska@example.com");
  });

  it("GitHub hesabı başka kullanıcıya bağlıysa çakışma: bağlamaz, github_already_linked ile döner", async () => {
    // Önce GitHub ile giriş yapan biri o GitHub hesabını aldı.
    await githubLogin();
    const { id, cookie } = await registeredUser();

    const res = await githubLink(cookie);

    expect(res.get("Location")).toBe(
      `${process.env.WEB_ORIGIN}/settings?error=github_already_linked`,
    );
    const user = await prisma.user.findUniqueOrThrow({ where: { id } });
    expect(user.githubId).toBeNull();
  });

  it("zaten kendisine bağlı hesabı tekrar bağlamak başarılı (değişiklik yok)", async () => {
    const { cookie } = await registeredUser();
    await githubLink(cookie);

    const res = await githubLink(cookie);

    expect(res.get("Location")).toBe(
      `${process.env.WEB_ORIGIN}/settings?github=linked`,
    );
  });

  it("akış sırasında çıkış yapıldıysa bağlamaz", async () => {
    const { id, cookie } = await registeredUser();
    const flow = await startFlow("/auth/github/link", cookie);
    // Aynı oturumda başka sekmeden çıkış: userId silinir ama state'i taşıyan
    // oturum da yok olur → callback state bulamaz.
    await request(app).post("/auth/logout").set("Cookie", cookie);

    const res = await callback(flow.cookie, {
      code: "code-123",
      state: flow.state,
    });

    expect(res.status).toBe(400);
    const user = await prisma.user.findUniqueOrThrow({ where: { id } });
    expect(user.githubId).toBeNull();
  });

  it("başkasının bağlama akışındaki state ile kendi oturumunda callback 400", async () => {
    const victim = await registeredUser();
    const attacker = await registeredUser("saldirgan@example.com");
    const victimFlow = await startFlow("/auth/github/link", victim.cookie);

    const res = await callback(attacker.cookie, {
      code: "code-123",
      state: victimFlow.state,
    });

    expect(res.status).toBe(400);
    const user = await prisma.user.findUniqueOrThrow({
      where: { id: attacker.id },
    });
    expect(user.githubId).toBeNull();
  });
});

// Çerezin bitişine kalan süre (ms).
function cookieLifetime(res: request.Response): number {
  const raw = res
    .get("Set-Cookie")!
    .find((c) => c.startsWith(`${SESSION_COOKIE}=`))!;
  return new Date(/Expires=([^;]+)/.exec(raw)![1]!).getTime() - Date.now();
}

const MINUTE = 60 * 1000;

describe("GitHub akışı: oturum ömrü ve hız sınırı", () => {
  it("oturumsuz başlatılan akışın oturumu 10 dakika yaşar (Redis'te de)", async () => {
    const { res } = await startFlow();

    expect(cookieLifetime(res)).toBeLessThanOrEqual(10 * MINUTE);
    expect(cookieLifetime(res)).toBeGreaterThan(9 * MINUTE);
    const [key] = await redis.keys("sess:*");
    expect(await redis.ttl(key!)).toBeLessThanOrEqual(600);
  });

  it("GitHub ile giriş sonrası oturum normal süresine (7 gün) döner", async () => {
    const flow = await startFlow();

    const res = await callback(flow.cookie, {
      code: "code-123",
      state: flow.state,
    });

    expect(cookieLifetime(res)).toBeGreaterThan(7 * 24 * 60 * MINUTE - MINUTE);
  });

  it("oturumu açık kullanıcının bağlama akışı oturum süresini kısaltmaz", async () => {
    const { cookie } = await registeredUser();

    const { res } = await startFlow("/auth/github/link", cookie);

    // Oturum değiştiği için çerez yeniden yazıldıysa da 7 gün olmalı.
    if (res.get("Set-Cookie")) {
      expect(cookieLifetime(res)).toBeGreaterThan(24 * 60 * MINUTE);
    }
    const [key] = await redis.keys("sess:*");
    expect(await redis.ttl(key!)).toBeGreaterThan(24 * 60 * 60);
  });

  it("21. akış başlatma 429", async () => {
    for (let i = 0; i < 20; i++) {
      expect((await request(app).get("/auth/github")).status).toBe(302);
    }

    const res = await request(app).get("/auth/github");

    expect(res.status).toBe(429);
  });
});

describe("GitHub akışı: hata yönlendirmeleri", () => {
  it("bağlama akışında GitHub hatası ayarlara github_failed ile döner", async () => {
    server.use(
      http.get("https://api.github.com/user", () => HttpResponse.error()),
    );
    const { cookie } = await registeredUser();

    const res = await githubLink(cookie);

    expect(res.get("Location")).toBe(
      `${process.env.WEB_ORIGIN}/settings?error=github_failed`,
    );
  });

  it("bağlama akışında izin reddi ayarlara github_denied ile döner", async () => {
    const { cookie } = await registeredUser();
    const flow = await startFlow("/auth/github/link", cookie);

    const res = await callback(flow.cookie, {
      error: "access_denied",
      state: flow.state,
    });

    expect(res.get("Location")).toBe(
      `${process.env.WEB_ORIGIN}/settings?error=github_denied`,
    );
  });

  it("veritabanı hatasında JSON 500 değil, girişe github_failed yönlendirmesi", async () => {
    vi.spyOn(prisma.user, "create").mockRejectedValueOnce(
      new Error("veritabanı kapalı"),
    );

    const { res } = await githubLogin();

    expect(res.status).toBe(302);
    expect(res.get("Location")).toBe(
      `${process.env.WEB_ORIGIN}/login?error=github_failed`,
    );
  });

  it("başka bir GitHub hesabı bağlanırsa eskisinin yerine geçer", async () => {
    const { id, cookie } = await registeredUser();
    await githubLink(cookie);
    server.use(
      http.get("https://api.github.com/user", () =>
        HttpResponse.json({ ...GITHUB_USER, id: 999, login: "ikinci" }),
      ),
    );

    const res = await githubLink(cookie);

    expect(res.get("Location")).toBe(
      `${process.env.WEB_ORIGIN}/settings?github=linked`,
    );
    const user = await prisma.user.findUniqueOrThrow({ where: { id } });
    expect(user.githubId).toBe(999n);
  });
});

// Faz 1 sonu uç durumları: state doğrulaması.
describe("GitHub OAuth state edge cases", () => {
  it("starting the flow again invalidates the previous state", async () => {
    const first = await startFlow();
    const second = await startFlow("/auth/github", first.cookie);

    const res = await callback(second.cookie, {
      code: "code-123",
      state: first.state,
    });

    expect(res.status).toBe(400);
    expect(await prisma.user.count()).toBe(0);
  });

  it("the latest state still works after restarting the flow", async () => {
    const first = await startFlow();
    const second = await startFlow("/auth/github", first.cookie);

    const res = await callback(second.cookie, {
      code: "code-123",
      state: second.state,
    });

    expect(res.status).toBe(302);
    expect(await prisma.user.count()).toBe(1);
  });

  it("a duplicated state query parameter is 400, not 500", async () => {
    const flow = await startFlow();

    const res = await request(app)
      .get(
        `/auth/github/callback?code=code-123&state=${flow.state}&state=${flow.state}`,
      )
      .set("Cookie", flow.cookie);

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("VALIDATION_ERROR");
    expect(await prisma.user.count()).toBe(0);
  });

  it("an empty state is 400", async () => {
    const flow = await startFlow();

    const res = await callback(flow.cookie, { code: "code-123", state: "" });

    expect(res.status).toBe(400);
  });

  it("state differing only in case is rejected", async () => {
    const flow = await startFlow();
    const flipped = flow.state.replace(/[a-z]/, (c) => c.toUpperCase());
    // Rastgele state'te en az bir küçük harf olmalı; yoksa test anlamsız.
    expect(flipped).not.toBe(flow.state);

    const res = await callback(flow.cookie, {
      code: "code-123",
      state: flipped,
    });

    expect(res.status).toBe(400);
  });

  it("a denied callback consumes the state: replaying it with a code is 400", async () => {
    const flow = await startFlow();
    const denied = await callback(flow.cookie, {
      state: flow.state,
      error: "access_denied",
    });
    expect(denied.status).toBe(302);

    const replay = await callback(flow.cookie, {
      code: "code-123",
      state: flow.state,
    });

    expect(replay.status).toBe(400);
    expect(await prisma.user.count()).toBe(0);
  });

  it("a mode query parameter cannot turn a login flow into a link flow", async () => {
    const flow = await startFlow();

    const res = await callback(flow.cookie, {
      code: "code-123",
      state: flow.state,
      mode: "link",
    });

    // Giriş akışı gibi davranır: yeni hesap açılır, ana sayfaya döner.
    expect(res.status).toBe(302);
    expect(new URL(res.get("Location")!).pathname).toBe("/");
    expect(await prisma.user.count()).toBe(1);
  });

  it("the state from a failed GitHub token exchange cannot be reused", async () => {
    server.use(
      http.post("https://github.com/login/oauth/access_token", () =>
        HttpResponse.json({ error: "bad_verification_code" }),
      ),
    );
    const flow = await startFlow();
    await callback(flow.cookie, { code: "kotu", state: flow.state });
    server.resetHandlers();

    const replay = await callback(flow.cookie, {
      code: "code-123",
      state: flow.state,
    });

    expect(replay.status).toBe(400);
  });
});
