import { Router } from "express";
import { z } from "zod";
import {
  loadLabelMembership,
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

// Etiketler (ROADMAP Faz 2). Görmek viewer+, yönetmek member+ (Bölüm 6).
// Görevin etiketleri PATCH /issues/:id içinde `labelIds` ile ayarlanır.

export const labelsRouter = Router();

labelsRouter.use(["/projects", "/labels"], requireAuth);

const labelSelect = {
  id: true,
  projectId: true,
  name: true,
  color: true,
} satisfies Prisma.LabelSelect;

const nameSchema = z.string().trim().min(1).max(50);
// #rrggbb; tek biçimde saklansın diye küçük harfe çevrilir (#FF0000 ile #ff0000 aynı renk).
const colorSchema = z
  .string()
  .regex(/^#[0-9a-fA-F]{6}$/, { error: "#rrggbb biçiminde olmalı" })
  .transform((c) => c.toLowerCase());

const createLabelSchema = z.object({ name: nameSchema, color: colorSchema });

const updateLabelSchema = z
  .object({ name: nameSchema, color: colorSchema })
  .partial()
  .refine((body) => Object.keys(body).length > 0, {
    error: "En az bir alan gönderilmeli",
  });

function nameTaken(): HttpError {
  return new HttpError(409, "CONFLICT", "Bu projede bu adda bir etiket var");
}

labelsRouter.get(
  "/projects/:id/labels",
  loadProjectMembership,
  async (req, res) => {
    const labels = await prisma.label.findMany({
      where: { projectId: req.projectId! },
      select: labelSelect,
      orderBy: { name: "asc" },
    });
    res.json({ labels });
  },
);

labelsRouter.post(
  "/projects/:id/labels",
  loadProjectMembership,
  requireRole("member"),
  async (req, res) => {
    const body = parse(createLabelSchema, req.body);

    try {
      const label = await prisma.label.create({
        data: { ...body, projectId: req.projectId! },
        select: labelSelect,
      });
      res.status(201).json({ label });
    } catch (err) {
      if (isUniqueViolation(err)) throw nameTaken();
      // Üyelik okunduktan sonra proje silinmiş.
      if (isForeignKeyViolation(err)) throw notFound();
      throw err;
    }
  },
);

labelsRouter.patch(
  "/labels/:id",
  loadLabelMembership,
  requireRole("member"),
  async (req, res) => {
    const body = parse(updateLabelSchema, req.body);

    try {
      const label = await prisma.label.update({
        where: { id: req.labelId! },
        data: body,
        select: labelSelect,
      });
      res.json({ label });
    } catch (err) {
      if (isUniqueViolation(err)) throw nameTaken();
      if (isRecordNotFound(err)) throw notFound();
      throw err;
    }
  },
);

// Görevlerdeki bağları (issue_labels) da cascade ile silinir; görevler kalır.
labelsRouter.delete(
  "/labels/:id",
  loadLabelMembership,
  requireRole("member"),
  async (req, res) => {
    try {
      await prisma.label.delete({ where: { id: req.labelId! } });
    } catch (err) {
      if (isRecordNotFound(err)) throw notFound();
      throw err;
    }
    res.status(204).end();
  },
);
