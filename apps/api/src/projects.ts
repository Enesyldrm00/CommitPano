import { Router } from "express";
import { z } from "zod";
import {
  loadMembership,
  loadProjectMembership,
  notFound,
  requireRole,
} from "./access.js";
import {
  isForeignKeyViolation,
  isRecordNotFound,
  isUniqueViolation,
  prisma,
} from "./db.js";
import { HttpError } from "./errors.js";
import type { Prisma } from "./generated/prisma/client.js";
import { requireAuth } from "./session.js";
import { parse } from "./validate.js";

// Projeler (ROADMAP Faz 2). Görmek viewer+, oluşturma/düzenleme/silme admin+ (Bölüm 6).

export const projectsRouter = Router();

projectsRouter.use(["/workspaces", "/projects"], requireAuth);

// issueCounter dışarı verilmiyor: istemcinin işine yaramaz, sunucunun iç sayacı.
const projectSelect = {
  id: true,
  workspaceId: true,
  name: true,
  key: true,
  createdAt: true,
} satisfies Prisma.ProjectSelect;

const nameSchema = z.string().trim().min(1).max(100);
// Görev anahtarının öneki (WEB → WEB-12): büyük harfle başlar, 2–5 karakter.
const keySchema = z.string().regex(/^[A-Z][A-Z0-9]{1,4}$/, {
  error: "Büyük harfle başlayan 2–5 büyük harf ya da rakam olmalı",
});

const createProjectSchema = z.object({ name: nameSchema, key: keySchema });

// Sadece ad değişebilir. strictObject: `key` gönderilirse sessizce yok sayılmasın, 400 dönsün;
// istemci önekin değiştiğini sanmasın. Önek sabit, çünkü eski commit mesajları onu kullanıyor.
const updateProjectSchema = z.strictObject({ name: nameSchema });

projectsRouter.get(
  "/workspaces/:id/projects",
  loadMembership,
  async (req, res) => {
    const projects = await prisma.project.findMany({
      where: { workspaceId: req.membership!.workspaceId },
      select: projectSelect,
      orderBy: { name: "asc" },
    });
    res.json({ projects });
  },
);

projectsRouter.post(
  "/workspaces/:id/projects",
  loadMembership,
  requireRole("admin"),
  async (req, res) => {
    const body = parse(createProjectSchema, req.body);

    try {
      const project = await prisma.project.create({
        data: { ...body, workspaceId: req.membership!.workspaceId },
        select: projectSelect,
      });
      res.status(201).json({ project });
    } catch (err) {
      // Önceden "var mı?" diye sormak yarışa açık; UNIQUE(workspace_id, key) tek doğru kaynak.
      if (isUniqueViolation(err)) {
        throw new HttpError(
          409,
          "CONFLICT",
          "Bu önek bu çalışma alanında kullanılıyor",
        );
      }
      // Üyelik okunduktan sonra çalışma alanı silinmiş.
      if (isForeignKeyViolation(err)) throw notFound();
      throw err;
    }
  },
);

projectsRouter.get("/projects/:id", loadProjectMembership, async (req, res) => {
  const project = await prisma.project.findUnique({
    where: { id: req.projectId! },
    select: projectSelect,
  });
  // Üyelik okunduktan hemen sonra proje silinmiş olabilir.
  if (!project) throw notFound();
  res.json({ project });
});

projectsRouter.patch(
  "/projects/:id",
  loadProjectMembership,
  requireRole("admin"),
  async (req, res) => {
    const body = parse(updateProjectSchema, req.body);

    try {
      const project = await prisma.project.update({
        where: { id: req.projectId! },
        data: body,
        select: projectSelect,
      });
      res.json({ project });
    } catch (err) {
      if (isRecordNotFound(err)) throw notFound();
      throw err;
    }
  },
);

// Geri alınamaz: görevler, etiketler, yorumlar, bağlı repolar cascade ile silinir.
projectsRouter.delete(
  "/projects/:id",
  loadProjectMembership,
  requireRole("admin"),
  async (req, res) => {
    try {
      await prisma.project.delete({ where: { id: req.projectId! } });
    } catch (err) {
      if (isRecordNotFound(err)) throw notFound();
      throw err;
    }
    res.status(204).end();
  },
);
