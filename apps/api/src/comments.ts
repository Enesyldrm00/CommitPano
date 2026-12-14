import { hasRole } from "@commitpano/shared";
import { Router } from "express";
import { z } from "zod";
import {
  forbidden,
  loadCommentMembership,
  loadIssueMembership,
  notFound,
  requireRole,
} from "./access.js";
import { isForeignKeyViolation, isRecordNotFound, prisma } from "./db.js";
import type { Prisma } from "./generated/prisma/client.js";
import { broadcast } from "./realtime.js";
import { requireAuth } from "./session.js";
import { parse } from "./validate.js";

// Yorumlar (ROADMAP Faz 2, Bölüm 6). Görmek viewer+, yazmak member+.
// Düzenlemeyi sadece yazan yapar; silmeyi yazan ya da admin+ yapar.

export const commentsRouter = Router();

commentsRouter.use(["/issues", "/comments"], requireAuth);

const commentSelect = {
  id: true,
  issueId: true,
  body: true,
  createdAt: true,
  editedAt: true,
  // Yazarın sadece herkese görünen alanları: e-posta ve hash asla dönmez.
  author: {
    select: { id: true, name: true, username: true, avatarUrl: true },
  },
} satisfies Prisma.CommentSelect;

// Markdown; boş yorum anlamsız. Metin kırpılmadan saklanır: baştaki girinti Markdown'da
// anlamlı (4 boşluk = kod bloğu), sadece "tamamı boşluk mu" kontrol edilir.
const commentBodySchema = z.object({
  body: z
    .string()
    .max(10_000)
    .refine((b) => b.trim() !== "", { error: "Yorum boş olamaz" }),
});

// Eskiden yeniye. Aynı milisaniyede yazılanlar için id ile sabit (ama rastgele UUID
// olduğu için yazılma sırasını garanti etmeyen) bir sıra: her istekte aynı sonuç.
commentsRouter.get(
  "/issues/:id/comments",
  loadIssueMembership,
  async (req, res) => {
    const comments = await prisma.comment.findMany({
      where: { issueId: req.issueId! },
      select: commentSelect,
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    });
    res.json({ comments });
  },
);

commentsRouter.post(
  "/issues/:id/comments",
  loadIssueMembership,
  requireRole("member"),
  async (req, res) => {
    const { body } = parse(commentBodySchema, req.body);

    let created;
    try {
      created = await prisma.comment.create({
        data: { body, issueId: req.issueId!, authorId: req.session.userId! },
        // Görevin projesi sadece yayının odası için; yanıtta dönmez.
        select: { ...commentSelect, issue: { select: { projectId: true } } },
      });
    } catch (err) {
      // Üyelik okunduktan sonra görev silinmiş.
      if (isForeignKeyViolation(err)) throw notFound();
      throw err;
    }
    // Yanıt ve yayın try dışında (bkz. issues.ts).
    const { issue, ...comment } = created;
    res.status(201).json({ comment });
    broadcast(issue.projectId, "comment:created", comment);
  },
);

// Yorumun yazarını okur; yorum bu arada silinmişse 404.
async function findAuthorId(commentId: string): Promise<string> {
  const comment = await prisma.comment.findUnique({
    where: { id: commentId },
    select: { authorId: true },
  });
  if (!comment) throw notFound();
  return comment.authorId;
}

// requireRole("member"): viewer'a düşürülen yazar da artık kendi yorumunu düzenleyemez.
commentsRouter.patch(
  "/comments/:id",
  loadCommentMembership,
  requireRole("member"),
  async (req, res) => {
    const { body } = parse(commentBodySchema, req.body);
    if ((await findAuthorId(req.commentId!)) !== req.session.userId) {
      throw forbidden();
    }

    try {
      const comment = await prisma.comment.update({
        where: { id: req.commentId! },
        data: { body, editedAt: new Date() },
        select: commentSelect,
      });
      res.json({ comment });
    } catch (err) {
      if (isRecordNotFound(err)) throw notFound();
      throw err;
    }
  },
);

commentsRouter.delete(
  "/comments/:id",
  loadCommentMembership,
  requireRole("member"),
  async (req, res) => {
    const isAuthor =
      (await findAuthorId(req.commentId!)) === req.session.userId;
    if (!isAuthor && !hasRole(req.membership!.role, "admin")) {
      throw forbidden();
    }

    try {
      await prisma.comment.delete({ where: { id: req.commentId! } });
    } catch (err) {
      if (isRecordNotFound(err)) throw notFound();
      throw err;
    }
    res.status(204).end();
  },
);
