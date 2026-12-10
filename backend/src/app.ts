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
import {
  createPaymentRouter,
  createPaymentWebhookRouter,
} from "./routes/payment.routes.ts";
import { createServiceRouter } from "./routes/service.routes.ts";
import { HttpError } from "./services/payment.errors.ts";
import type { PaymentService } from "./services/payment.service.ts";

export interface CreateAppOptions {
  corsOrigin: string;
  checkDatabase: DatabaseHealthCheck;
  serviceRepository: ServiceRepository;
  paymentService?: PaymentService;
  adminApiKey?: string;
}

function isMalformedJsonError(err: unknown): boolean {
  return (
    err instanceof SyntaxError &&
    "status" in err &&
    (err as { status?: number }).status === 400
  );
}

function isPayloadTooLargeError(err: unknown): boolean {
  if (typeof err !== "object" || err === null) return false;
  const candidate = err as { type?: unknown; status?: unknown };
  return candidate.type === "entity.too.large" || candidate.status === 413;
}

export function createApp(options: CreateAppOptions): Express {
  const app = express();
  app.disable("x-powered-by");

  app.use(
    cors({
      origin: options.corsOrigin,
      exposedHeaders: ["Retry-After"],
    })
  );

  // Obrigatório (Bloco 7): webhook usa express.raw ANTES do express.json global.
  if (options.paymentService) {
    app.use(createPaymentWebhookRouter(options.paymentService));
  }

  app.use(express.json({ limit: "100kb" }));

  app.use(createHealthRouter(options.checkDatabase));
  app.use(createServiceRouter(options.serviceRepository));

  if (options.paymentService) {
    app.use(createPaymentRouter(options.paymentService, options.adminApiKey));
  }

  app.use((_req: Request, res: Response) => {
    res.status(404).json({ error: "Not found" });
  });

  app.use(
    (err: unknown, req: Request, res: Response, _next: NextFunction): void => {
      if (err instanceof HttpError) {
        if (err.headers) {
          for (const [key, value] of Object.entries(err.headers)) {
            res.setHeader(key, value);
          }
        }
        res.status(err.status).json({ error: err.message });
        return;
      }

      if (isPayloadTooLargeError(err)) {
        res.status(413).json({ error: "Payload too large" });
        return;
      }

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
