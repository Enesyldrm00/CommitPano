import cors from "cors";
import express from "express";
import helmet from "helmet";
import { pinoHttp } from "pino-http";
import { authRouter } from "./auth.js";
import { config } from "./config.js";
import { errorHandler, notFoundHandler } from "./errors.js";
import { githubAuthRouter } from "./github-auth.js";
import { healthRouter } from "./health.js";
import { invitesRouter } from "./invites.js";
import { logger } from "./logger.js";
import { meRouter } from "./me.js";
import { membersRouter } from "./members.js";
import { sessionMiddleware } from "./session.js";
import { workspacesRouter } from "./workspaces.js";

// Uygulamayı kurar ama dinlemeye başlamaz: testler (Supertest) bu fonksiyonu
// çağırıp port açmadan istek atar. Dinleme server.ts'de.
export function createApp() {
  const app = express();

  // Güvenlik başlıkları (X-Content-Type-Options, CSP vb.); X-Powered-By'ı da kaldırır.
  app.use(helmet());
  // Sadece web uygulamasının origin'i; credentials: true → tarayıcı çerezi gönderebilsin.
  app.use(cors({ origin: config.WEB_ORIGIN, credentials: true }));
  // Her isteği (method, url, status, süre) logla; handler'larda req.log kullanılabilir.
  app.use(pinoHttp({ logger }));
  app.use(express.json());

  // /healthz oturumdan önce: sağlık kontrolü çerez okumasın, oturum deposuna bağlı olmasın.
  app.use(healthRouter);

  // Bundan sonraki her route'ta req.session var (çerez → Redis'teki oturum).
  app.use(sessionMiddleware);

  app.use(authRouter);
  app.use(githubAuthRouter);
  app.use(meRouter);
  app.use(workspacesRouter);
  app.use(membersRouter);
  app.use(invitesRouter);

  // Sıra önemli: 404 tüm route'lardan sonra, hata işleyici en sonda.
  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
