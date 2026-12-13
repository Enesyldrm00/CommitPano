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
import { commentsRouter } from "./comments.js";
import { issuesRouter } from "./issues.js";
import { labelsRouter } from "./labels.js";
import { logger, redactUrl } from "./logger.js";
import { meRouter } from "./me.js";
import { membersRouter } from "./members.js";
import { projectsRouter } from "./projects.js";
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
  // İstek logunda sadece bu alanlar var: query ve params yazılmaz (OAuth code/state,
  // davet token'ı orada da duruyor), URL maskelenir (redactUrl).
  app.use(
    pinoHttp({
      logger,
      serializers: {
        req: (req: {
          id: unknown;
          method: string;
          url: string;
          headers: unknown;
        }) => ({
          id: req.id,
          method: req.method,
          url: redactUrl(req.url),
          headers: req.headers,
        }),
      },
    }),
  );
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
  app.use(projectsRouter);
  app.use(labelsRouter);
  app.use(issuesRouter);
  app.use(commentsRouter);

  // Sıra önemli: 404 tüm route'lardan sonra, hata işleyici en sonda.
  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
