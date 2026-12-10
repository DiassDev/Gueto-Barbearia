import express, { Router } from "express";
import { createPaymentController } from "../controllers/payment.controller.ts";
import type { PaymentService } from "../services/payment.service.ts";

/**
 * Rota de webhook da Stripe: deve ser montada ANTES do `express.json()` global
 * para preservar o Buffer cru exigido pela verificação do `stripe-signature`.
 */
export function createPaymentWebhookRouter(
  paymentService: PaymentService
): Router {
  const router = Router();
  const controller = createPaymentController(paymentService);

  router.post(
    "/payments/webhook",
    express.raw({ type: "application/json", limit: "100kb" }),
    controller.webhook
  );

  return router;
}

export function createPaymentRouter(
  paymentService: PaymentService,
  adminApiKey?: string
): Router {
  const router = Router();
  const controller = createPaymentController(paymentService, adminApiKey);

  router.post("/payments/checkout", controller.checkout);
  router.get("/payments/:id", controller.getById);
  router.post("/payments/:id/refund", controller.refund);

  return router;
}
