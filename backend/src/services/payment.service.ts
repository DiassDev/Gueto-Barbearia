import { randomUUID } from "node:crypto";
import {
  CHECKOUT_EXPIRATION_MINUTES,
  STRIPE_EXPIRES_AT_BUFFER_SECONDS,
  STRIPE_MIN_AMOUNT_CENTS,
} from "../config/constants.ts";
import { buildStripeReturnUrl } from "../config/env.ts";
import {
  PaymentProviderError,
  type PaymentProvider,
} from "../providers/payment.provider.ts";
import type {
  PaymentRepository,
  PaymentStatus,
  PaymentWithItems,
} from "../repositories/payment.repository.ts";
import type { ServiceRepository } from "../repositories/service.repository.ts";
import { HttpError } from "./payment.errors.ts";
import {
  computeCheckoutRequestHash,
  defaultDiscountResolver,
  validateCheckoutInput,
  validateIdempotencyKeyHeader,
  type DiscountResolver,
} from "./payment.validation.ts";

export interface PaymentServiceConfig {
  expectedLivemode: boolean;
  stripeSuccessUrl: string;
  stripeCancelUrl: string;
  stripeEnableCard: boolean;
  stripeEnableInstallments: boolean;
  stripeInstallmentsMinAmountCents: number;
}

export interface CreatePaymentServiceOptions {
  serviceRepository: ServiceRepository;
  paymentRepository: PaymentRepository;
  paymentProvider: PaymentProvider;
  config: PaymentServiceConfig;
  discountResolver?: DiscountResolver;
  now?: () => Date;
}

export interface PaymentItemResponse {
  serviceId: string;
  serviceName: string;
  unitPriceCents: number;
  durationMinutes: number;
}

export interface CheckoutResponseBody {
  paymentId: string;
  status: PaymentStatus;
  isFree: boolean;
  currency: "brl";
  originalAmountCents: number;
  discountCents: number;
  finalAmountCents: number;
  checkoutUrl: string | null;
  paidAt: string | null;
  expiresAt: string | null;
  items: PaymentItemResponse[];
}

export interface CreateCheckoutResponse {
  httpStatus: 200 | 201;
  body: CheckoutResponseBody;
}

export interface PublicPaymentResponseBody {
  id: string;
  status: PaymentStatus;
  isFree: boolean;
  currency: "brl";
  originalAmountCents: number;
  discountCents: number;
  finalAmountCents: number;
  refundedAmountCents: number;
  paidAt: string | null;
  expiresAt: string | null;
  createdAt: string;
  items: PaymentItemResponse[];
}

export interface RefundPaymentResponse {
  httpStatus: 200 | 202;
  body: {
    paymentId: string;
    status: PaymentStatus;
    refundRequested: true;
  };
}

export interface PaymentService {
  createCheckout(
    rawBody: unknown,
    rawIdempotencyKey: string | string[] | undefined
  ): Promise<CreateCheckoutResponse>;
  getPublicPayment(paymentId: string): PublicPaymentResponseBody;
  handleWebhook(
    rawBody: Buffer,
    signature: string | string[] | undefined
  ): { received: true };
  refundPayment(paymentId: string): Promise<RefundPaymentResponse>;
  expireStalePayments(nowIso?: string): number;
}

function formatErrorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function mapItemsToResponse(
  items: PaymentWithItems["items"]
): PaymentItemResponse[] {
  return items.map((item) => ({
    serviceId: item.serviceId,
    serviceName: item.serviceNameSnapshot,
    unitPriceCents: item.unitPriceCents,
    durationMinutes: item.durationMinutesSnapshot,
  }));
}

function formatCheckoutResponse(
  payment: PaymentWithItems,
  overrideCheckoutUrl?: string | null
): CheckoutResponseBody {
  return {
    paymentId: payment.id,
    status: payment.status,
    isFree: payment.isFree,
    currency: payment.currency,
    originalAmountCents: payment.originalAmountCents,
    discountCents: payment.discountCents,
    finalAmountCents: payment.finalAmountCents,
    checkoutUrl:
      overrideCheckoutUrl !== undefined
        ? overrideCheckoutUrl
        : payment.checkoutUrl,
    paidAt: payment.paidAt,
    expiresAt: payment.expiresAt,
    items: mapItemsToResponse(payment.items),
  };
}

function resolveIdempotencyReplay(
  existing: PaymentWithItems,
  expectedRequestHash: string
): CreateCheckoutResponse {
  if (existing.requestHash !== expectedRequestHash) {
    throw new HttpError(422, "Idempotency-Key reused with different payload");
  }

  switch (existing.status) {
    case "pending":
      if (existing.checkoutUrl === null) {
        throw new HttpError(409, "Payment creation in progress", {
          "Retry-After": "2",
        });
      }
      return {
        httpStatus: 200,
        body: formatCheckoutResponse(existing),
      };

    case "paid":
      return {
        httpStatus: 200,
        body: formatCheckoutResponse(existing, null),
      };

    case "partially_refunded":
    case "refunded":
      throw new HttpError(
        409,
        "Payment for this Idempotency-Key was already refunded; start a new checkout"
      );

    case "expired":
      throw new HttpError(
        410,
        "Checkout session expired; start a new checkout with a new Idempotency-Key"
      );

    case "failed":
      throw new HttpError(
        502,
        "Previous checkout attempt failed; start a new checkout with a new Idempotency-Key"
      );
  }
}

export function createPaymentService(
  options: CreatePaymentServiceOptions
): PaymentService {
  const { serviceRepository, paymentRepository, paymentProvider, config } =
    options;
  const discountResolver = options.discountResolver ?? defaultDiscountResolver;
  const now = options.now ?? (() => new Date());

  return {
    async createCheckout(
      rawBody: unknown,
      rawIdempotencyKey: string | string[] | undefined
    ): Promise<CreateCheckoutResponse> {
      const input = validateCheckoutInput(rawBody);
      const idempotencyKey = validateIdempotencyKeyHeader(rawIdempotencyKey);
      const requestHash =
        idempotencyKey !== null
          ? computeCheckoutRequestHash({
              serviceIds: input.serviceIds,
              couponCode: input.couponCode,
              customerEmail: input.customerEmail,
            })
          : null;

      const services = await serviceRepository.findActiveByIds(input.serviceIds);
      if (services.length !== input.serviceIds.length) {
        throw new HttpError(
          404,
          "One or more requested services were not found or are inactive"
        );
      }

      const originalAmountCents = services.reduce(
        (sum, service) => sum + service.price_cents,
        0
      );

      const resolution = discountResolver({
        couponCode: input.couponCode,
        originalAmountCents,
        serviceIds: input.serviceIds,
        customerEmail: input.customerEmail,
      });

      const rawDiscount = Number.isFinite(resolution.discountCents)
        ? Math.trunc(resolution.discountCents)
        : 0;
      const discountCents = Math.min(
        Math.max(rawDiscount, 0),
        originalAmountCents
      );
      const finalAmountCents = originalAmountCents - discountCents;

      if (finalAmountCents > 0 && finalAmountCents < STRIPE_MIN_AMOUNT_CENTS) {
        throw new HttpError(
          422,
          `Final amount (${finalAmountCents} cents) is below minimum charge of ${STRIPE_MIN_AMOUNT_CENTS} cents`
        );
      }

      const nowDate = now();
      const nowIso = nowDate.toISOString();
      const paymentId = randomUUID();
      const items = services.map((service) => ({
        id: randomUUID(),
        serviceId: service.id,
        serviceNameSnapshot: service.name,
        unitPriceCents: service.price_cents,
        durationMinutesSnapshot: service.duration_minutes,
      }));

      // Caminho A confirmado (Bloco 6): cupom 100% -> pagamento gratuito sem chamar a Stripe.
      if (finalAmountCents === 0) {
        const result = paymentRepository.createFreePayment({
          id: paymentId,
          couponId: resolution.couponId,
          idempotencyKey,
          requestHash,
          originalAmountCents,
          discountCents,
          customerName: input.customerName,
          customerEmail: input.customerEmail,
          customerPhone: input.customerPhone,
          nowIso,
          items,
        });

        if (!result.created) {
          if (requestHash === null) {
            throw new Error("Unexpected idempotency conflict without requestHash");
          }
          return resolveIdempotencyReplay(result.payment, requestHash);
        }

        return {
          httpStatus: 201,
          body: formatCheckoutResponse(result.payment),
        };
      }

      const expiresAtMs =
        nowDate.getTime() + CHECKOUT_EXPIRATION_MINUTES * 60 * 1000;
      const expiresAtIso = new Date(expiresAtMs).toISOString();
      const stripeExpiresAtUnix =
        Math.ceil(expiresAtMs / 1000) + STRIPE_EXPIRES_AT_BUFFER_SECONDS;

      const createdResult = paymentRepository.createPendingPayment({
        id: paymentId,
        couponId: resolution.couponId,
        idempotencyKey,
        requestHash,
        originalAmountCents,
        discountCents,
        finalAmountCents,
        customerName: input.customerName,
        customerEmail: input.customerEmail,
        customerPhone: input.customerPhone,
        expiresAt: expiresAtIso,
        nowIso,
        items,
      });

      if (!createdResult.created) {
        if (requestHash === null) {
          throw new Error("Unexpected idempotency conflict without requestHash");
        }
        return resolveIdempotencyReplay(createdResult.payment, requestHash);
      }

      const successUrl = buildStripeReturnUrl(
        config.stripeSuccessUrl,
        paymentId
      );
      const cancelUrl = buildStripeReturnUrl(config.stripeCancelUrl, paymentId);
      const enableInstallments =
        config.stripeEnableCard &&
        config.stripeEnableInstallments &&
        finalAmountCents >= config.stripeInstallmentsMinAmountCents;

      let session;
      try {
        session = await paymentProvider.createCheckoutSession({
          paymentId,
          items: services.map((service) => ({
            name: service.name,
            unitPriceCents: service.price_cents,
          })),
          discountCents,
          finalAmountCents,
          expiresAtUnix: stripeExpiresAtUnix,
          successUrl,
          cancelUrl,
          customerEmail: input.customerEmail,
          enableInstallments,
        });
      } catch (err) {
        paymentRepository.markSessionCreationFailed(
          paymentId,
          now().toISOString()
        );

        if (err instanceof PaymentProviderError) {
          if (err.kind === "unavailable") {
            throw new HttpError(
              502,
              "Payment provider is temporarily unavailable; please try again"
            );
          }

          console.error(
            `[ALERT] PaymentProvider createCheckoutSession (${err.kind}) for payment "${paymentId}": ${err.message}`
          );
          throw new HttpError(500, "Failed to initialize payment checkout");
        }

        console.error(
          `[ALERT] Unexpected error in createCheckoutSession for payment "${paymentId}": ${formatErrorMessage(err)}`
        );
        throw new HttpError(500, "Failed to initialize payment checkout");
      }

      const attached = paymentRepository.attachStripeSession(
        paymentId,
        session.sessionId,
        session.checkoutUrl,
        now().toISOString()
      );
      if (!attached) {
        console.error(
          `[ALERT] Created Stripe session "${session.sessionId}" for payment "${paymentId}", but attachStripeSession affected 0 rows`
        );
      }

      return {
        httpStatus: 201,
        body: formatCheckoutResponse({
          ...createdResult.payment,
          stripeSessionId: session.sessionId,
          checkoutUrl: session.checkoutUrl,
        }),
      };
    },

    getPublicPayment(paymentId: string): PublicPaymentResponseBody {
      const payment = paymentRepository.findById(paymentId);
      if (!payment) {
        throw new HttpError(404, "Payment not found");
      }

      return {
        id: payment.id,
        status: payment.status,
        isFree: payment.isFree,
        currency: payment.currency,
        originalAmountCents: payment.originalAmountCents,
        discountCents: payment.discountCents,
        finalAmountCents: payment.finalAmountCents,
        refundedAmountCents: payment.refundedAmountCents,
        paidAt: payment.paidAt,
        expiresAt: payment.expiresAt,
        createdAt: payment.createdAt,
        items: mapItemsToResponse(payment.items),
      };
    },

    handleWebhook(
      rawBody: Buffer,
      signature: string | string[] | undefined
    ): { received: true } {
      if (!Buffer.isBuffer(rawBody)) {
        throw new HttpError(400, "Raw webhook payload is required");
      }
      if (typeof signature !== "string" || !signature.trim()) {
        throw new HttpError(400, "Missing stripe-signature header");
      }

      let event;
      try {
        event = paymentProvider.constructWebhookEvent(rawBody, signature);
      } catch (err) {
        if (
          err instanceof PaymentProviderError &&
          err.kind === "invalid_signature"
        ) {
          throw new HttpError(400, "Invalid Stripe webhook signature");
        }
        throw err;
      }

      if (event.livemode !== config.expectedLivemode) {
        console.error(
          `[ALERT] Webhook livemode mismatch: event "${event.eventId}" has livemode=${event.livemode}, expected=${config.expectedLivemode}`
        );
        throw new HttpError(400, "Webhook environment mismatch");
      }

      const transition = paymentRepository.applyWebhookTransition(
        event,
        now().toISOString()
      );

      if (transition.alert) {
        console.error(`[ALERT] ${transition.alert}`);
      }

      if (transition.outcome === "retry") {
        throw new HttpError(500, "Event cannot be applied yet; retry requested");
      }

      return { received: true };
    },

    async refundPayment(paymentId: string): Promise<RefundPaymentResponse> {
      const payment = paymentRepository.findById(paymentId);
      if (!payment) {
        throw new HttpError(404, "Payment not found");
      }

      if (payment.status !== "paid") {
        throw new HttpError(409, "Only paid payments can be refunded");
      }

      if (payment.isFree) {
        const refunded = paymentRepository.markFreePaymentRefunded(
          payment.id,
          now().toISOString()
        );
        if (!refunded) {
          throw new HttpError(409, "Only paid payments can be refunded");
        }

        return {
          httpStatus: 200,
          body: {
            paymentId: refunded.id,
            status: refunded.status,
            refundRequested: true,
          },
        };
      }

      if (!payment.stripePaymentIntentId) {
        console.error(
          `[ALERT] Paid non-free payment "${payment.id}" has no stripe_payment_intent_id; cannot refund automatically`
        );
        throw new HttpError(
          409,
          "Payment cannot be refunded automatically without Stripe payment intent"
        );
      }

      try {
        await paymentProvider.refundPayment(
          payment.stripePaymentIntentId,
          `refund:${payment.id}`
        );

        return {
          httpStatus: 202,
          body: {
            paymentId: payment.id,
            status: "paid",
            refundRequested: true,
          },
        };
      } catch (err) {
        if (err instanceof PaymentProviderError) {
          if (err.kind === "already_refunded") {
            throw new HttpError(409, "Payment was already refunded in Stripe");
          }
          if (err.kind === "unavailable") {
            throw new HttpError(
              502,
              "Payment provider is temporarily unavailable; please try again"
            );
          }

          console.error(
            `[ALERT] PaymentProvider refundPayment (${err.kind}) for payment "${payment.id}": ${err.message}`
          );
          throw new HttpError(500, "Failed to request refund");
        }

        console.error(
          `[ALERT] Unexpected error in refundPayment for payment "${payment.id}": ${formatErrorMessage(err)}`
        );
        throw new HttpError(500, "Failed to request refund");
      }
    },

    expireStalePayments(nowIso?: string): number {
      return paymentRepository.expireStalePayments(
        nowIso ?? now().toISOString()
      );
    },
  };
}
