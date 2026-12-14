import {
  ISSUE_PRIORITIES,
  ISSUE_STATUSES,
  keyBetween,
} from "@commitpano/shared";
import { Router } from "express";
import { z } from "zod";
import {
  loadIssueMembership,
  loadProjectMembership,
  notFound,
  requireRole,
} from "./access.js";
import { isForeignKeyViolation, isRecordNotFound, prisma } from "./db.js";
import { HttpError } from "./errors.js";
import type { Prisma } from "./generated/prisma/client.js";
import { broadcast } from "./realtime.js";
import { requireAuth } from "./session.js";
import { parse } from "./validate.js";

// Görevler (ROADMAP Faz 2). Görmek viewer+, oluşturma/düzenleme/silme member+ (Bölüm 6).
// Durum ve sıra değişikliği burada değil POST /issues/:id/move'da (rank'ı sunucu hesaplar).

export const issuesRouter = Router();

issuesRouter.use(["/projects", "/issues"], requireAuth);

const issueSelect = {
  id: true,
  projectId: true,
  number: true,
  title: true,
  description: true,
  status: true,
  priority: true,
  assigneeId: true,
  rank: true,
  createdById: true,
  createdAt: true,
  updatedAt: true,
  closedAt: true,
  labels: { select: { labelId: true } },
} satisfies Prisma.IssueSelect;

type IssueRow = Prisma.IssueGetPayload<{ select: typeof issueSelect }>;

// Ara tablo satırları yerine düz ID listesi: istemci etiketleri zaten proje listesinden biliyor.
function toIssue({ labels, ...issue }: IssueRow) {
  return { ...issue, labelIds: labels.map((l) => l.labelId) };
}

const titleSchema = z.string().trim().min(1).max(200);
// Markdown; boş metin "açıklama yok" demek, null'a çevrilir.
const descriptionSchema = z
  .string()
  .max(20_000)
  .transform((d) => (d.trim() === "" ? null : d))
  .nullable();
const assigneeSchema = z.uuid().nullable();

const createIssueSchema = z.object({
  title: titleSchema,
  description: descriptionSchema.optional(),
  // Hızlı ekleme hangi sütundaysa o; verilmezse backlog.
  status: z.enum(ISSUE_STATUSES).default("backlog"),
  priority: z.enum(ISSUE_PRIORITIES).default("none"),
  assigneeId: assigneeSchema.optional(),
});

// strictObject: status/rank gönderilirse sessizce yok sayılmasın, 400 dönsün (onlar move'un işi).
const updateIssueSchema = z
  .strictObject({
    title: titleSchema,
    description: descriptionSchema,
    priority: z.enum(ISSUE_PRIORITIES),
    assigneeId: assigneeSchema,
    // Görevin etiketlerinin tamamı (fark değil): gönderilen liste eskisinin yerine geçer.
    labelIds: z
      .array(z.uuid())
      .max(20)
      .refine((ids) => new Set(ids).size === ids.length, {
        error: "Aynı etiket iki kez verilmiş",
      }),
  })
  .partial()
  .refine((body) => Object.keys(body).length > 0, {
    error: "En az bir alan gönderilmeli",
  });

// Taşıma: hedef sütun ve oradaki komşular (afterId üstte, beforeId altta kalacak kart).
// null = sütunun ucu. rank'ı istemci değil sunucu hesaplar.
const moveIssueSchema = z.object({
  status: z.enum(ISSUE_STATUSES),
  afterId: z.uuid().nullable(),
  beforeId: z.uuid().nullable(),
});

function invalidField(path: string, message: string): HttpError {
  return new HttpError(400, "VALIDATION_ERROR", "Geçersiz istek", [
    { path, message },
  ]);
}

// Atanan kişi bu çalışma alanının üyesi olmalı (ROADMAP: değilse 400).
async function assertAssignable(
  workspaceId: string,
  userId: string | null | undefined,
): Promise<void> {
  if (!userId) return;
  const membership = await prisma.membership.findUnique({
    where: { userId_workspaceId: { userId, workspaceId } },
    select: { userId: true },
  });
  if (!membership) {
    throw invalidField("assigneeId", "Çalışma alanının üyesi değil");
  }
}

issuesRouter.get(
  "/projects/:id/issues",
  loadProjectMembership,
  async (req, res) => {
    // Pano sırası: sütun (enum'un tanım sırası: backlog → done), sonra sütun içi rank.
    // (project_id, status, rank) index'i tam bu sorgu için.
    const issues = await prisma.issue.findMany({
      where: { projectId: req.projectId! },
      select: issueSelect,
      orderBy: [{ status: "asc" }, { rank: "asc" }],
    });
    res.json({ issues: issues.map(toIssue) });
  },
);

issuesRouter.post(
  "/projects/:id/issues",
  loadProjectMembership,
  requireRole("member"),
  async (req, res) => {
    const body = parse(createIssueSchema, req.body);
    const projectId = req.projectId!;
    await assertAssignable(req.membership!.workspaceId, body.assigneeId);

    let issue: IssueRow;
    try {
      issue = await prisma.$transaction(async (tx) => {
        // Numara: sayaç atomik artırılır. UPDATE proje satırını transaction sonuna kadar
        // kilitler; aynı projede paralel oluşturmalar burada sıraya girer, numara çakışmaz.
        const counter = await tx.$queryRaw<{ issue_counter: number }[]>`
          UPDATE projects SET issue_counter = issue_counter + 1
          WHERE id = ${projectId}::uuid
          RETURNING issue_counter`;
        // Üyelik okunduktan sonra proje silinmiş.
        if (counter.length === 0) throw notFound();

        // Sütunun son kartı. Kilit altında okunuyor: paralel bir oluşturma araya giremez,
        // iki görev aynı rank'ı alamaz.
        const last = await tx.issue.findFirst({
          where: { projectId, status: body.status },
          orderBy: { rank: "desc" },
          select: { rank: true },
        });

        return tx.issue.create({
          data: {
            ...body,
            projectId,
            number: counter[0]!.issue_counter,
            rank: keyBetween(last?.rank ?? null, null),
            closedAt: body.status === "done" ? new Date() : null,
            createdById: req.session.userId!,
          },
          select: issueSelect,
        });
      });
    } catch (err) {
      // Atanan kişinin kullanıcı satırı arada silinmiş (kullanıcı silme kapsam dışı, savunma).
      if (isForeignKeyViolation(err)) {
        throw invalidField("assigneeId", "Kullanıcı bulunamadı");
      }
      throw err;
    }
    // Yanıt ve yayın try dışında: yayın hata verirse catch'e düşüp gönderilmiş
    // yanıtın üstüne ikinci bir yanıt yazmaya çalışmasın.
    res.status(201).json({ issue: toIssue(issue) });
    broadcast(projectId, "issue:created", toIssue(issue));
  },
);

issuesRouter.get("/issues/:id", loadIssueMembership, async (req, res) => {
  const issue = await prisma.issue.findUnique({
    where: { id: req.issueId! },
    select: issueSelect,
  });
  // Üyelik okunduktan hemen sonra görev silinmiş olabilir.
  if (!issue) throw notFound();
  res.json({ issue: toIssue(issue) });
});

issuesRouter.patch(
  "/issues/:id",
  loadIssueMembership,
  requireRole("member"),
  async (req, res) => {
    const { labelIds, ...fields } = parse(updateIssueSchema, req.body);
    const issueId = req.issueId!;
    await assertAssignable(req.membership!.workspaceId, fields.assigneeId);

    if (labelIds && labelIds.length > 0) {
      // Etiketlerin hepsi görevin projesine ait olmalı; başka projenin (ya da başka
      // çalışma alanının) etiketi bağlanamaz.
      const matching = await prisma.label.count({
        where: {
          id: { in: labelIds },
          project: { issues: { some: { id: issueId } } },
        },
      });
      if (matching !== labelIds.length) {
        throw invalidField("labelIds", "Etiketler bu projeye ait değil");
      }
    }

    let issue: IssueRow;
    try {
      issue = await prisma.issue.update({
        where: { id: issueId },
        data: {
          ...fields,
          // @updatedAt sadece görevin kendi kolonları değişince yazılıyor; sadece etiketler
          // değişse de güncellensin (Faz 3'te istemciler eski olayları buna göre eler).
          updatedAt: new Date(),
          // İç içe yazma tek transaction: eski bağlar silinir, yenileri eklenir. Prisma önce
          // görev satırını (updatedAt) güncelleyip kilitliyor; aynı göreve paralel PATCH bu
          // kilitte bekliyor, bu yüzden bağlar karışmıyor ve unique ihlali çıkmıyor (testli).
          ...(labelIds && {
            labels: {
              deleteMany: {},
              create: labelIds.map((labelId) => ({ labelId })),
            },
          }),
        },
        select: issueSelect,
      });
    } catch (err) {
      if (isRecordNotFound(err)) throw notFound();
      // Kontrolden sonra etiket ya da atanan kullanıcı silinmiş; hangisi olduğu belli değil.
      if (isForeignKeyViolation(err)) {
        throw new HttpError(
          400,
          "VALIDATION_ERROR",
          "Bağlanan etiket ya da kullanıcı bulunamadı",
        );
      }
      throw err;
    }
    res.json({ issue: toIssue(issue) });
    broadcast(issue.projectId, "issue:updated", toIssue(issue));
  },
);

issuesRouter.post(
  "/issues/:id/move",
  loadIssueMembership,
  requireRole("member"),
  async (req, res) => {
    const { status, afterId, beforeId } = parse(moveIssueSchema, req.body);
    const issueId = req.issueId!;
    if (afterId === issueId || beforeId === issueId) {
      throw invalidField(
        afterId === issueId ? "afterId" : "beforeId",
        "Görev kendi komşusu olamaz",
      );
    }

    let issue: IssueRow;
    try {
      issue = await prisma.$transaction(async (tx) => {
        // Görevin projesi değişmez; kilitlemek için önce onu öğren.
        const target = await tx.issue.findUnique({
          where: { id: issueId },
          select: { projectId: true },
        });
        if (!target) throw notFound();
        const { projectId } = target;

        // Görev oluşturmadaki sayaç UPDATE'iyle aynı satır kilidi: aynı projedeki taşıma
        // ve oluşturmalar sıraya girer, kimse kimsenin okuduğu rank'ları arada değiştiremez.
        // FOR NO KEY UPDATE: projeye FK ile bağlanan eklemeleri (etiket vb.) bekletmez.
        await tx.$queryRaw`
          SELECT id FROM projects WHERE id = ${projectId}::uuid FOR NO KEY UPDATE`;

        // Kilitten sonra güncel hâli: arada başka bir taşıma sütununu değiştirmiş olabilir.
        const current = await tx.issue.findUnique({
          where: { id: issueId },
          select: { status: true, closedAt: true },
        });
        if (!current) throw notFound();

        // Komşu aynı projede ve hedef sütunda olmalı. Yoksa, başka projedeyse ya da başka
        // çalışma alanındaysa aynı 400: başka çalışma alanındaki görevin varlığı sızmaz.
        async function neighborRank(id: string | null, field: string) {
          if (id === null) return null;
          const neighbor = await tx.issue.findUnique({
            where: { id },
            select: { projectId: true, status: true, rank: true },
          });
          if (neighbor?.projectId !== projectId || neighbor.status !== status) {
            throw invalidField(field, "Komşu görev hedef sütunda değil");
          }
          return neighbor.rank;
        }
        const after = await neighborRank(afterId, "afterId");
        const before = await neighborRank(beforeId, "beforeId");
        if (after !== null && before !== null && after >= before) {
          throw invalidField(
            "beforeId",
            "afterId'deki görev beforeId'dekinin üstünde olmalı",
          );
        }

        // Komşular bitişik olmalı: aralarında (taşınan görev hariç) başka kart varsa istemcinin
        // panosu eski (biri araya kart koymuş). Devam etsek yeni rank o kartla çakışabilirdi.
        const between = await tx.issue.count({
          where: {
            projectId,
            status,
            id: { not: issueId },
            rank: {
              ...(after !== null && { gt: after }),
              ...(before !== null && { lt: before }),
            },
          },
        });
        if (between > 0) {
          throw new HttpError(
            409,
            "CONFLICT",
            "Pano güncel değil; yenileyip tekrar deneyin",
          );
        }

        return tx.issue.update({
          where: { id: issueId },
          data: {
            status,
            rank: keyBetween(after, before),
            // done'a girerken yazılır, done içinde yer değiştirirken korunur, çıkınca temizlenir.
            closedAt:
              status !== "done"
                ? null
                : current.status === "done"
                  ? current.closedAt
                  : new Date(),
          },
          select: issueSelect,
        });
      });
    } catch (err) {
      // Kilitten sonra okunup güncellenene kadar görev silinmiş (silme proje kilidini almıyor).
      if (isRecordNotFound(err)) throw notFound();
      throw err;
    }
    res.json({ issue: toIssue(issue) });
    broadcast(issue.projectId, "issue:moved", toIssue(issue));
  },
);

// Yorumlar, aktiviteler, etiket bağları ve bildirimler cascade ile silinir.
// Numara geri verilmez: sayaç azalmaz, WEB-12 silinse de sıradaki WEB-13 olur.
issuesRouter.delete(
  "/issues/:id",
  loadIssueMembership,
  requireRole("member"),
  async (req, res) => {
    let issue: IssueRow;
    try {
      // Silinen satır döner: hangi projenin odasına yayınlanacağı ve istemcinin
      // önbellekten çıkaracağı kart buradan.
      issue = await prisma.issue.delete({
        where: { id: req.issueId! },
        select: issueSelect,
      });
    } catch (err) {
      if (isRecordNotFound(err)) throw notFound();
      throw err;
    }
    res.status(204).end();
    broadcast(issue.projectId, "issue:deleted", toIssue(issue));
  },
);
