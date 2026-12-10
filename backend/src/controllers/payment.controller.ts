import { createHash, timingSafeEqual } from "node:crypto";
import type { Request, Response } from "express";
import { HttpError } from "../services/payment.errors.ts";
import type { PaymentService } from "../services/payment.service.ts";

function extractAdminToken(req: Request): string | null {
  const authHeader = req.headers.authorization;
  if (typeof authHeader === "string") {
    const match = /^Bearer\s+(.+)$/i.exec(authHeader.trim());
    if (match?.[1]) {
      return match[1].trim();
    }
    // Se o header Authorization foi enviado em formato inválido, não faz fallback.
    if (authHeader.trim().length > 0) {
      return null;
    }
  }

  const fallbackHeader = req.headers["x-admin-api-key"];
  if (typeof fallbackHeader === "string") {
    const trimmed = fallbackHeader.trim();
    return trimmed ? trimmed : null;
  }

  return null;
}

export function assertAdminAuthorized(
  req: Request,
  adminApiKey: string | undefined
): void {
  if (!adminApiKey) {
    throw new HttpError(503, "Admin API is not configured");
  }

  const provided = extractAdminToken(req);
  if (!provided) {
    throw new HttpError(401, "Unauthorized");
  }

  const hashProvided = createHash("sha256").update(provided).digest();
  const hashExpected = createHash("sha256").update(adminApiKey).digest();

  if (!timingSafeEqual(hashProvided, hashExpected)) {
    throw new HttpError(401, "Unauthorized");
  }
}

function getRequiredIdParam(req: Request): string {
  const raw = req.params.id;
  if (typeof raw !== "string" || !raw.trim()) {
    throw new HttpError(400, "Invalid payment id");
  }
  return raw;
}

export interface PaymentController {
  checkout(req: Request, res: Response): Promise<void>;
  getById(req: Request, res: Response): void;
  refund(req: Request, res: Response): Promise<void>;
  webhook(req: Request, res: Response): void;
}

export function createPaymentController(
  paymentService: PaymentService,
  adminApiKey?: string
): PaymentController {
  return {
    async checkout(req: Request, res: Response): Promise<void> {
      const result = await paymentService.createCheckout(
        req.body,
        req.headers["idempotency-key"]
      );
      res.status(result.httpStatus).json(result.body);
    },

    getById(req: Request, res: Response): void {
      const paymentId = getRequiredIdParam(req);
      const result = paymentService.getPublicPayment(paymentId);
      res.status(200).json(result);
    },

    async refund(req: Request, res: Response): Promise<void> {
      assertAdminAuthorized(req, adminApiKey);
      const paymentId = getRequiredIdParam(req);
      const result = await paymentService.refundPayment(paymentId);
      res.status(result.httpStatus).json(result.body);
    },

    webhook(req: Request, res: Response): void {
      const result = paymentService.handleWebhook(
        req.body as Buffer,
        req.headers["stripe-signature"]
      );
      res.status(200).json(result);
    },
  };
}
