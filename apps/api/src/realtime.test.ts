import { createServer, type Server as HttpServer } from "node:http";
import type { AddressInfo } from "node:net";
import type { Server } from "socket.io";
import { io as connect, type Socket } from "socket.io-client";
import request from "supertest";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from "vitest";
import { signUp, type TestUser } from "../test/helpers.js";
import { createApp } from "./app.js";
import { config } from "./config.js";
import { prisma } from "./db.js";
import { createRealtime, projectRoom, userRoom } from "./realtime.js";

// Supertest port açmadan çalışır ama Socket.IO istemcisi gerçek bir adrese bağlanmalı:
// testler için uygulamayı rastgele boş bir portta (0) dinletiyoruz.
const app = createApp();
let httpServer: HttpServer;
let io: Server;
let url: string;
const clients: Socket[] = [];

beforeAll(async () => {
  httpServer = createServer(app);
  io = createRealtime(httpServer);
  await new Promise<void>((resolve) => httpServer.listen(0, resolve));
  url = `http://localhost:${(httpServer.address() as AddressInfo).port}`;
});

afterEach(() => {
  for (const client of clients.splice(0)) client.disconnect();
});

afterAll(async () => {
  // io.close() HTTP sunucusunu da kapatır.
  await io.close();
});

// Node'daki istemci çerezi tarayıcı gibi kendisi eklemez; başlığı elle veriyoruz.
// Yeniden bağlanma kapalı: reddedilen bağlantı tekrar tekrar denenmesin.
// Origin de elle: tarayıcı onu kendisi yazar, sunucu sadece web uygulamasınınkini kabul eder.
function client(
  cookie?: string,
  origin: string | null = config.WEB_ORIGIN,
): Socket {
  const socket = connect(url, {
    extraHeaders: {
      ...(cookie && { cookie }),
      ...(origin && { origin }),
    },
    reconnection: false,
  });
  clients.push(socket);
  return socket;
}

// Bağlantının sonucu: kabul edildiyse "connected", reddedildiyse hata mesajı.
function outcome(socket: Socket): Promise<string> {
  return new Promise((resolve) => {
    socket.once("connect", () => resolve("connected"));
    socket.once("connect_error", (err) => resolve(err.message));
  });
}

describe("Socket.IO bağlantısı", () => {
  it("oturum çereziyle bağlanır ve kullanıcının kendi odasına girer", async () => {
    const ayse = await signUp(app, "Ayse");
    const socket = client(ayse.cookie);
    expect(await outcome(socket)).toBe("connected");

    // Odaya gerçekten girdiyse sunucunun o odaya gönderdiği olay gelir.
    const received = new Promise((resolve) =>
      socket.once("ping:test", resolve),
    );
    io.to(userRoom(ayse.id)).emit("ping:test", { hello: "ayse" });
    expect(await received).toEqual({ hello: "ayse" });
  });

  it("başka kullanıcının odasına gönderilen olayı almaz", async () => {
    const ayse = await signUp(app, "Ayse");
    const bora = await signUp(app, "Bora");
    const ayseSocket = client(ayse.cookie);
    const boraSocket = client(bora.cookie);
    expect(await outcome(ayseSocket)).toBe("connected");
    expect(await outcome(boraSocket)).toBe("connected");

    let boraGotIt = false;
    boraSocket.on("ping:test", () => (boraGotIt = true));
    const ayseGotIt = new Promise((resolve) =>
      ayseSocket.once("ping:test", resolve),
    );
    io.to(userRoom(ayse.id)).emit("ping:test", {});

    // Ayşe aldıysa olay yola çıkmış demektir; Bora'ya ulaşmadığından emin olmak için
    // kısa bir süre daha bekliyoruz.
    await ayseGotIt;
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(boraGotIt).toBe(false);
  });

  it("çerezsiz bağlantı reddedilir", async () => {
    expect(await outcome(client())).toBe("UNAUTHORIZED");
  });

  it("uydurma oturum çereziyle bağlantı reddedilir", async () => {
    expect(await outcome(client("cp.sid=s%3Auydurma.imza"))).toBe(
      "UNAUTHORIZED",
    );
  });

  it("çıkış yapılmış oturumun çereziyle bağlantı reddedilir", async () => {
    const ayse = await signUp(app, "Ayse");
    await request(app).post("/auth/logout").set("Cookie", ayse.cookie);

    expect(await outcome(client(ayse.cookie))).toBe("UNAUTHORIZED");
  });

  // CSWSH: başka bir site, kullanıcının çereziyle WebSocket açmaya çalışıyor.
  // Geçerli oturum olsa da bağlantı el sıkışmada reddedilir.
  it("yabancı Origin'den gelen bağlantı geçerli çerezle de reddedilir", async () => {
    const ayse = await signUp(app, "Ayse");
    const result = await outcome(client(ayse.cookie, "https://evil.example"));
    expect(result).not.toBe("connected");
  });

  it("Origin başlığı olmayan bağlantı reddedilir", async () => {
    const ayse = await signUp(app, "Ayse");
    expect(await outcome(client(ayse.cookie, null))).not.toBe("connected");
  });
});

// Çalışma alanı ve içinde bir proje oluşturur (API üzerinden); proje ID'sini döner.
async function createProject(owner: TestUser, slug: string): Promise<string> {
  const ws = await request(app)
    .post("/workspaces")
    .set("Cookie", owner.cookie)
    .send({ name: slug, slug });
  const project = await request(app)
    .post(`/workspaces/${ws.body.workspace.id}/projects`)
    .set("Cookie", owner.cookie)
    .send({ name: "Web", key: "WEB" });
  return project.body.project.id as string;
}

// Oturumu açık, bağlantısı kurulmuş bir istemci.
async function connected(user: TestUser): Promise<Socket> {
  const socket = client(user.cookie);
  expect(await outcome(socket)).toBe("connected");
  return socket;
}

function emitWithAck(
  socket: Socket,
  event: string,
  ...args: unknown[]
): Promise<{ ok: boolean }> {
  return socket.emitWithAck(event, ...args) as Promise<{ ok: boolean }>;
}

// Odaya bir olay gönderip istemcinin onu alıp almadığını döner. Almadığını
// kanıtlamak için aynı anda o odada olduğu bilinen bir "tanık" istemci bekleniyor:
// tanık aldıysa olay yola çıkmış demektir.
async function receives(
  socket: Socket,
  witness: Socket,
  room: string,
): Promise<boolean> {
  let got = false;
  const listener = () => (got = true);
  socket.on("ping:test", listener);
  const witnessGot = new Promise((resolve) =>
    witness.once("ping:test", resolve),
  );
  io.to(room).emit("ping:test", {});
  await witnessGot;
  await new Promise((resolve) => setTimeout(resolve, 100));
  socket.off("ping:test", listener);
  return got;
}

describe("project:join / project:leave", () => {
  it("çalışma alanı üyesi projeye katılır ve proje odasının olaylarını alır", async () => {
    const ayse = await signUp(app, "Ayse");
    const projectId = await createProject(ayse, "acme");
    const socket = await connected(ayse);

    expect(await emitWithAck(socket, "project:join", projectId)).toEqual({
      ok: true,
    });
    const received = new Promise((resolve) =>
      socket.once("ping:test", resolve),
    );
    io.to(projectRoom(projectId)).emit("ping:test", { project: projectId });
    expect(await received).toEqual({ project: projectId });
  });

  it("viewer da katılabilir (okuma yetkisi yeter)", async () => {
    const ayse = await signUp(app, "Ayse");
    const vedat = await signUp(app, "Vedat");
    const projectId = await createProject(ayse, "acme");
    const project = await prisma.project.findUniqueOrThrow({
      where: { id: projectId },
    });
    await prisma.membership.create({
      data: {
        workspaceId: project.workspaceId,
        userId: vedat.id,
        role: "viewer",
      },
    });

    const socket = await connected(vedat);
    expect(await emitWithAck(socket, "project:join", projectId)).toEqual({
      ok: true,
    });
  });

  it("başka çalışma alanındaki kullanıcı katılamaz ve o odanın olaylarını almaz", async () => {
    const ayse = await signUp(app, "Ayse");
    const cem = await signUp(app, "Cem");
    const projectId = await createProject(ayse, "acme");
    await createProject(cem, "cem-ws");
    const ayseSocket = await connected(ayse);
    const cemSocket = await connected(cem);
    await emitWithAck(ayseSocket, "project:join", projectId);

    expect(await emitWithAck(cemSocket, "project:join", projectId)).toEqual({
      ok: false,
    });
    expect(await receives(cemSocket, ayseSocket, projectRoom(projectId))).toBe(
      false,
    );
  });

  it("olmayan proje ve geçersiz ID reddedilir", async () => {
    const ayse = await signUp(app, "Ayse");
    const socket = await connected(ayse);

    for (const id of [
      "00000000-0000-4000-8000-000000000000",
      "uuid-degil",
      42,
      null,
      { id: "x" },
    ]) {
      expect(await emitWithAck(socket, "project:join", id)).toEqual({
        ok: false,
      });
    }
  });

  it("ack verilmeden gönderilen join sunucuyu çökertmez", async () => {
    const ayse = await signUp(app, "Ayse");
    const projectId = await createProject(ayse, "acme");
    const socket = await connected(ayse);

    socket.emit("project:join", projectId);
    socket.emit("project:join", "uuid-degil");
    // Bağlantı hâlâ çalışıyor: sonraki istek cevap alıyor.
    expect(await emitWithAck(socket, "project:join", projectId)).toEqual({
      ok: true,
    });
  });

  it("ayrılan kullanıcı artık proje odasının olaylarını almaz", async () => {
    const ayse = await signUp(app, "Ayse");
    const bora = await signUp(app, "Bora");
    const projectId = await createProject(ayse, "acme");
    const project = await prisma.project.findUniqueOrThrow({
      where: { id: projectId },
    });
    await prisma.membership.create({
      data: {
        workspaceId: project.workspaceId,
        userId: bora.id,
        role: "member",
      },
    });
    const ayseSocket = await connected(ayse);
    const boraSocket = await connected(bora);
    await emitWithAck(ayseSocket, "project:join", projectId);
    await emitWithAck(boraSocket, "project:join", projectId);

    expect(await emitWithAck(boraSocket, "project:leave", projectId)).toEqual({
      ok: true,
    });
    expect(await receives(boraSocket, ayseSocket, projectRoom(projectId))).toBe(
      false,
    );
  });

  it("çalışma alanından çıkarılan kullanıcı açık bağlantısında olay almaz ve yeniden katılamaz", async () => {
    const ayse = await signUp(app, "Ayse");
    const bora = await signUp(app, "Bora");
    const projectId = await createProject(ayse, "acme");
    const project = await prisma.project.findUniqueOrThrow({
      where: { id: projectId },
    });
    await prisma.membership.create({
      data: {
        workspaceId: project.workspaceId,
        userId: bora.id,
        role: "member",
      },
    });
    const ayseSocket = await connected(ayse);
    const boraSocket = await connected(bora);
    await emitWithAck(ayseSocket, "project:join", projectId);
    expect(await emitWithAck(boraSocket, "project:join", projectId)).toEqual({
      ok: true,
    });

    // Gerçek uç üzerinden çıkarılıyor: oda temizliği route'ta yapılıyor.
    const res = await request(app)
      .delete(`/workspaces/${project.workspaceId}/members/${bora.id}`)
      .set("Cookie", ayse.cookie);
    expect(res.status).toBe(204);

    expect(boraSocket.connected).toBe(true);
    expect(await receives(boraSocket, ayseSocket, projectRoom(projectId))).toBe(
      false,
    );
    expect(await emitWithAck(boraSocket, "project:join", projectId)).toEqual({
      ok: false,
    });
  });

  it("çıkarılan kullanıcı diğer çalışma alanının odasında kalır", async () => {
    const ayse = await signUp(app, "Ayse");
    const bora = await signUp(app, "Bora");
    const acmeProject = await createProject(ayse, "acme");
    const boraProject = await createProject(bora, "bora-ws");
    const acme = await prisma.project.findUniqueOrThrow({
      where: { id: acmeProject },
    });
    await prisma.membership.create({
      data: { workspaceId: acme.workspaceId, userId: bora.id, role: "member" },
    });
    const boraSocket = await connected(bora);
    await emitWithAck(boraSocket, "project:join", acmeProject);
    await emitWithAck(boraSocket, "project:join", boraProject);

    await request(app)
      .delete(`/workspaces/${acme.workspaceId}/members/${bora.id}`)
      .set("Cookie", ayse.cookie);

    const received = new Promise((resolve) =>
      boraSocket.once("ping:test", resolve),
    );
    io.to(projectRoom(boraProject)).emit("ping:test", { still: "here" });
    expect(await received).toEqual({ still: "here" });
  });
});

describe("yayın", () => {
  // Ayşe (owner) ve Bora (member) aynı projede, odaya katılmış; Cem başka çalışma
  // alanında, kendi projesinin odasında.
  let ayse: TestUser;
  let bora: TestUser;
  let projectId: string;
  let boraSocket: Socket;
  let cemSocket: Socket;

  // Bora'nın bir sonraki `event` olayını bekler.
  function next(socket: Socket, event: string): Promise<unknown> {
    return new Promise((resolve) => socket.once(event, resolve));
  }

  function api(method: "post" | "patch" | "delete", path: string, user = ayse) {
    return request(app)[method](path).set("Cookie", user.cookie);
  }

  async function createIssue(title = "Giriş sayfası") {
    const res = await api("post", `/projects/${projectId}/issues`).send({
      title,
    });
    return res.body.issue as { id: string; projectId: string };
  }

  // Bora "ping" alana kadar hiçbir proje olayı almadıysa Cem de almamış olmalı
  // (Cem'in dinleyicisi tüm testi kapsıyor).
  let cemEvents: string[];

  beforeEach(async () => {
    ayse = await signUp(app, "Ayse");
    bora = await signUp(app, "Bora");
    const cem = await signUp(app, "Cem");
    projectId = await createProject(ayse, "acme");
    const project = await prisma.project.findUniqueOrThrow({
      where: { id: projectId },
    });
    await prisma.membership.create({
      data: {
        workspaceId: project.workspaceId,
        userId: bora.id,
        role: "member",
      },
    });
    const cemProjectId = await createProject(cem, "cem-ws");

    boraSocket = await connected(bora);
    cemSocket = await connected(cem);
    expect(await emitWithAck(boraSocket, "project:join", projectId)).toEqual({
      ok: true,
    });
    expect(await emitWithAck(cemSocket, "project:join", cemProjectId)).toEqual({
      ok: true,
    });
    // Cem'in projeye katılma denemesi reddedilir (ROADMAP testi).
    expect(await emitWithAck(cemSocket, "project:join", projectId)).toEqual({
      ok: false,
    });
    cemEvents = [];
    cemSocket.onAny((event: string) => cemEvents.push(event));
  });

  afterEach(() => {
    expect(cemEvents).toEqual([]);
  });

  it("görev oluşturma: issue:created, payload yanıttaki görevin aynısı", async () => {
    const event = next(boraSocket, "issue:created");
    const res = await api("post", `/projects/${projectId}/issues`).send({
      title: "Giriş sayfası",
    });

    expect(res.status).toBe(201);
    expect(await event).toEqual(res.body.issue);
  });

  it("görev düzenleme: issue:updated, updatedAt dahil", async () => {
    const issue = await createIssue();
    const event = next(boraSocket, "issue:updated");
    const res = await api("patch", `/issues/${issue.id}`).send({
      title: "Yeni başlık",
    });

    expect(res.status).toBe(200);
    const payload = (await event) as { title: string; updatedAt: string };
    expect(payload).toEqual(res.body.issue);
    expect(payload.title).toBe("Yeni başlık");
    expect(typeof payload.updatedAt).toBe("string");
  });

  it("A görevi taşır, aynı projedeki B issue:moved alır, başka çalışma alanındaki C almaz", async () => {
    const issue = await createIssue();
    const event = next(boraSocket, "issue:moved");
    const res = await api("post", `/issues/${issue.id}/move`).send({
      status: "in_progress",
      afterId: null,
      beforeId: null,
    });

    expect(res.status).toBe(200);
    const payload = (await event) as { status: string };
    expect(payload).toEqual(res.body.issue);
    expect(payload.status).toBe("in_progress");
  });

  it("görev silme: issue:deleted, silinen görevin son hâliyle", async () => {
    const issue = await createIssue();
    const event = next(boraSocket, "issue:deleted");
    const res = await api("delete", `/issues/${issue.id}`);

    expect(res.status).toBe(204);
    expect(await event).toMatchObject({ id: issue.id, projectId });
  });

  it("yorum: comment:created, payload yanıttaki yorumun aynısı (proje ID'si eklenmez)", async () => {
    const issue = await createIssue();
    const event = next(boraSocket, "comment:created");
    const res = await api("post", `/issues/${issue.id}/comments`, bora).send({
      body: "Bakıyorum",
    });

    expect(res.status).toBe(201);
    expect(await event).toEqual(res.body.comment);
    expect(res.body.comment).not.toHaveProperty("issue");
  });

  it("başarısız yazma yayın yapmaz", async () => {
    const issue = await createIssue();
    const events: string[] = [];
    boraSocket.onAny((event: string) => events.push(event));

    // Geçersiz gövde (400) ve olmayan görev (404).
    expect(
      (await api("patch", `/issues/${issue.id}`).send({ title: "" })).status,
    ).toBe(400);
    expect(
      (await api("delete", "/issues/00000000-0000-4000-8000-000000000000"))
        .status,
    ).toBe(404);

    // Sonraki başarılı yazmanın olayı ilk gelen olmalı: öncekiler yayın yapmamış.
    const event = next(boraSocket, "issue:updated");
    await api("patch", `/issues/${issue.id}`).send({ title: "Tamam" });
    await event;
    expect(events).toEqual(["issue:updated"]);
  });

  it("odadan ayrılan kullanıcı olayları almaz", async () => {
    const ayseSocket = await connected(ayse);
    await emitWithAck(ayseSocket, "project:join", projectId);
    await emitWithAck(boraSocket, "project:leave", projectId);
    const events: string[] = [];
    boraSocket.onAny((event: string) => events.push(event));

    const ayseGot = next(ayseSocket, "issue:created");
    await createIssue();
    await ayseGot;
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(events).toEqual([]);
  });
});
