import type { Request, Response } from "express";
import { Router } from "express";
import { z } from "zod";
import { publicUserSelect, toPublicUser } from "./auth.js";
import { isUniqueViolation, prisma } from "./db.js";
import { HttpError } from "./errors.js";
import { logOut, requireAuth } from "./session.js";
import { parse } from "./validate.js";

export const meRouter = Router();

const updateMeSchema = z
  .object({
    name: z.string().trim().min(1).max(100),
    username: z.string().regex(/^[a-z0-9_-]{3,30}$/),
  })
  .partial()
  // Boş gövdeyle PATCH anlamsız; hata olarak dön.
  .refine((body) => Object.keys(body).length > 0, {
    error: "En az bir alan gönderilmeli",
  });

// Oturumdaki kullanıcı silinmişse oturum da geçersizdir: sil ve 401.
async function sessionUserOrLogout(req: Request, res: Response) {
  const user = await prisma.user.findUnique({
    where: { id: req.session.userId },
    select: publicUserSelect,
  });
  if (!user) {
    await logOut(req, res);
    throw new HttpError(401, "UNAUTHORIZED", "Oturum açmanız gerekiyor");
  }
  return user;
}

meRouter.get("/me", requireAuth, async (req, res) => {
  const user = await sessionUserOrLogout(req, res);
  res.json({ user: toPublicUser(user) });
});

meRouter.patch("/me", requireAuth, async (req, res) => {
  const body = parse(updateMeSchema, req.body);
  const current = await sessionUserOrLogout(req, res);

  try {
    const user = await prisma.user.update({
      where: { id: current.id },
      data: body,
      select: publicUserSelect,
    });
    res.json({ user: toPublicUser(user) });
  } catch (err) {
    // Kullanıcı adı başkasında: unique kısıtı (kontrol + yazma arasında yarış da yok).
    if (isUniqueViolation(err)) {
      throw new HttpError(409, "CONFLICT", "Bu kullanıcı adı alınmış");
    }
    throw err;
  }
});
