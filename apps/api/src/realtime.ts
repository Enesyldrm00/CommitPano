import type { Server as HttpServer } from "node:http";
import type { Request } from "express";
import { Server, type Socket } from "socket.io";
import { isUuid } from "./access.js";
import { config } from "./config.js";
import { prisma } from "./db.js";
import { logger } from "./logger.js";
import { sessionMiddleware } from "./session.js";

// Kullanıcıya özel olaylar (ör. bildirimler) bu odaya gönderilir.
export function userRoom(userId: string): string {
  return `user:${userId}`;
}

// Bir projenin panosuna bakanlar bu odada; görev ve yorum olayları buraya gider.
export function projectRoom(projectId: string): string {
  return `project:${projectId}`;
}

type Ack = (response: { ok: boolean }) => void;

// Proje odasına gönderilen olaylar. Payload her zaman nesnenin güncel hâlinin tamamı
// (updatedAt dahil): istemci kendi kopyasını değiştirir, ayrıca istek atmaz.
export type ProjectEvent =
  | "issue:created"
  | "issue:updated"
  | "issue:moved"
  | "issue:deleted"
  | "comment:created";

// createRealtime çağrılınca dolar. Supertest'li testlerde Socket.IO sunucusu
// kurulmuyor; o zaman yayın sessizce atlanır.
let io: Server | undefined;

// Tüm yayınlar buradan: yazma işlemi başarıyla bittikten sonra route çağırır.
export function broadcast(
  projectId: string,
  event: ProjectEvent,
  payload: object,
): void {
  io?.to(projectRoom(projectId)).emit(event, payload);
}

// Çalışma alanından çıkarılan (ya da ayrılan) kullanıcının açık socket'lerini o
// çalışma alanının proje odalarından çıkarır; yoksa bağlantı açık kaldıkça olayları
// almaya devam ederdi. Bağlantı koparılmıyor: diğer çalışma alanları etkilenmesin
// (sunucunun kopardığı istemci kendiliğinden yeniden bağlanmaz).
export async function leaveWorkspaceRooms(
  userId: string,
  workspaceId: string,
): Promise<void> {
  if (!io) return;
  const projects = await prisma.project.findMany({
    where: { workspaceId },
    select: { id: true },
  });
  io.in(userRoom(userId)).socketsLeave(projects.map((p) => projectRoom(p.id)));
}

// Oturumdaki kullanıcı, projenin bağlı olduğu çalışma alanının üyesi mi?
// HTTP'deki loadProjectMembership ile aynı tek sorgu: proje yoksa da başka
// çalışma alanındaysa da sonuç aynı (false). Üyelik her katılımda veritabanından
// okunur, oturumdan değil.
async function isProjectMember(
  userId: string,
  projectId: string,
): Promise<boolean> {
  const membership = await prisma.membership.findFirst({
    where: { userId, workspace: { projects: { some: { id: projectId } } } },
    select: { userId: true },
  });
  return membership !== null;
}

function registerProjectRooms(socket: Socket, userId: string): void {
  // İstemci: socket.emit("project:join", projectId, (res) => ...)
  // Üye değilse odaya alınmaz ve { ok: false } döner. "Yok" ile "üye değilsin"
  // ayırt edilmez (HTTP'deki 404 kuralı).
  socket.on("project:join", async (projectId: unknown, ack: unknown) => {
    // ack istemciden geliyor; fonksiyon değilse çağırmaya çalışıp çökmeyelim.
    const reply: Ack = typeof ack === "function" ? (ack as Ack) : () => {};
    if (!isUuid(projectId)) {
      reply({ ok: false });
      return;
    }
    try {
      if (!(await isProjectMember(userId, projectId))) {
        reply({ ok: false });
        return;
      }
      await socket.join(projectRoom(projectId));
      reply({ ok: true });
    } catch (err) {
      // Veritabanı hatası: Socket.IO olay işleyicisindeki hatayı kendisi yakalamaz,
      // yakalanmayan promise reddi olur. Logla, istemciye sadece "olmadı" de.
      logger.error({ err }, "project:join başarısız");
      reply({ ok: false });
    }
  });

  // Ayrılmak için yetki gerekmez: zaten içinde olmadığı odadan çıkmak etkisiz.
  socket.on("project:leave", async (projectId: unknown, ack: unknown) => {
    const reply: Ack = typeof ack === "function" ? (ack as Ack) : () => {};
    if (!isUuid(projectId)) {
      reply({ ok: false });
      return;
    }
    await socket.leave(projectRoom(projectId));
    reply({ ok: true });
  });
}

// Socket.IO'yu Express'in kullandığı HTTP sunucusuna bağlar: aynı port, aynı çerez.
export function createRealtime(httpServer: HttpServer): Server {
  const server = new Server(httpServer, {
    // Express'teki CORS ile aynı: sadece web uygulaması, çerez gönderebilsin.
    cors: { origin: config.WEB_ORIGIN, credentials: true },
    // cors ayarı sadece HTTP long-polling'e uygulanır; tarayıcı WebSocket el
    // sıkışmasında CORS kontrolü yapmaz. Başka bir sitenin kullanıcının çereziyle
    // WebSocket açmasını (CSWSH) engellemek için Origin'i her bağlantıda kendimiz bakıyoruz.
    allowRequest: (req, callback) => {
      callback(null, req.headers.origin === config.WEB_ORIGIN);
    },
  });

  // Socket.IO'nun alt katmanı (Engine.IO) gelen HTTP isteklerinde Express'in
  // oturum ara katmanını çalıştırır: el sıkışma isteğindeki çerezden Redis'teki
  // oturum okunur, socket.request.session'a yazılır. Ayrı bir giriş mekanizması yok.
  server.engine.use(sessionMiddleware);

  // Bağlantı kabul edilmeden önce: oturumda kullanıcı yoksa reddet.
  // İstemci "connect_error" alır, bağlantı hiç açılmaz.
  server.use((socket, next) => {
    const { session } = socket.request as Request;
    if (!session?.userId) {
      next(new Error("UNAUTHORIZED"));
      return;
    }
    next();
  });

  server.on("connection", (socket) => {
    const userId = (socket.request as Request).session.userId!;
    void socket.join(userRoom(userId));
    registerProjectRooms(socket, userId);
  });

  io = server;
  return server;
}
