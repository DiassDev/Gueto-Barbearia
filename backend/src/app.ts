import cors from "cors";
import express, {
  type Express,
  type NextFunction,
  type Request,
  type Response,
} from "express";
import type { DatabaseHealthCheck } from "./controllers/health.controller.ts";
import type { ServiceRepository } from "./repositories/service.repository.ts";
import { createHealthRouter } from "./routes/health.routes.ts";
import { createServiceRouter } from "./routes/service.routes.ts";

export interface CreateAppOptions {
  corsOrigin: string;
  checkDatabase: DatabaseHealthCheck;
  serviceRepository: ServiceRepository;
}

function isMalformedJsonError(err: unknown): boolean {
  return (
    err instanceof SyntaxError &&
    "status" in err &&
    (err as { status?: number }).status === 400
  );
}

export function createApp(options: CreateAppOptions): Express {
  const app = express();
  app.disable("x-powered-by");

  app.use(cors({ origin: options.corsOrigin }));
  app.use(express.json({ limit: "100kb" }));

  app.use(createHealthRouter(options.checkDatabase));
  app.use(createServiceRouter(options.serviceRepository));

  app.use((_req: Request, res: Response) => {
    res.status(404).json({ error: "Not found" });
  });

  app.use(
    (err: unknown, req: Request, res: Response, _next: NextFunction): void => {
      if (isMalformedJsonError(err)) {
        res.status(400).json({ error: "Invalid JSON payload" });
        return;
      }

      console.error(
        `[backend] Unhandled error on ${req.method} ${req.originalUrl}:`,
        err
      );
      res.status(500).json({ error: "Internal server error" });
    }
  );

  return app;
}
