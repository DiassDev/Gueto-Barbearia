import Stripe from "stripe";
import {
  PIX_EXPIRES_AFTER_SECONDS,
  STRIPE_MIN_AMOUNT_CENTS,
} from "../config/constants.ts";
import {
  PaymentProviderError,
  type CreateCheckoutSessionInput,
  type CreateCheckoutSessionResult,
  type NormalizedWebhookEvent,
  type PaymentProvider,
} from "./payment.provider.ts";

export interface StripeClientLike {
  checkout: {
    sessions: {
      create(
        params: Stripe.Checkout.SessionCreateParams,
        options?: Stripe.RequestOptions
      ): Promise<Pick<Stripe.Checkout.Session, "id" | "url">>;
    };
  };
  webhooks: {
    constructEvent(
      payload: string | Buffer,
      header: string | string[],
      secret: string
    ): Stripe.Event;
  };
  refunds: {
    create(
      params: Stripe.RefundCreateParams,
      options?: Stripe.RequestOptions
    ): Promise<unknown>;
  };
}

export interface StripePaymentProviderOptions {
  stripeSecretKey: string;
  stripeWebhookSecret: string;
  enableCard: boolean;
  enablePix: boolean;
  /** Injeção opcional para testes unitários sem rede. */
  client?: StripeClientLike;
}

function extractId(
  value: string | { id: string } | null | undefined
): string | null {
  if (!value) return null;
  if (typeof value === "string") return value;
  return typeof value.id === "string" && value.id.length > 0 ? value.id : null;
}

function extractPaymentIdFromMetadata(
  metadata: Stripe.Metadata | null | undefined
): string | null {
  const raw = metadata?.payment_id?.trim();
  return raw ? raw : null;
}

const MAX_STRIPE_PRODUCT_NAME_LENGTH = 250;

function buildDiscountedLineItemName(
  items: CreateCheckoutSessionInput["items"]
): string {
  const prefix = "Gueto Barbearia — ";
  const suffix = " (com desconto)";
  const joined = items.map((item) => item.name).join(" + ");
  const full = `${prefix}${joined}${suffix}`;

  if (full.length <= MAX_STRIPE_PRODUCT_NAME_LENGTH) {
    return full;
  }

  const maxBodyLength =
    MAX_STRIPE_PRODUCT_NAME_LENGTH - prefix.length - suffix.length - 1;
  const truncated = joined.slice(0, Math.max(1, maxBodyLength)).trimEnd();
  return `${prefix}${truncated}…${suffix}`;
}

function isAlreadyRefundedError(err: unknown): boolean {
  return (
    typeof err === "object" &&
    err !== null &&
    "code" in err &&
    (err as { code?: unknown }).code === "charge_already_refunded"
  );
}

function isInvalidRequestError(err: unknown): boolean {
  if (
    err instanceof Stripe.errors.StripeInvalidRequestError ||
    err instanceof Stripe.errors.StripeAuthenticationError ||
    err instanceof Stripe.errors.StripePermissionError ||
    err instanceof Stripe.errors.StripeIdempotencyError
  ) {
    return true;
  }
  const type =
    typeof err === "object" && err !== null && "type" in err
      ? (err as { type?: unknown }).type
      : undefined;
  return (
    type === "StripeInvalidRequestError" ||
    type === "StripeAuthenticationError" ||
    type === "StripePermissionError" ||
    type === "StripeIdempotencyError"
  );
}

function translateStripeError(err: unknown, context: string): PaymentProviderError {
  if (err instanceof PaymentProviderError) {
    return err;
  }

  const message =
    err instanceof Error ? `${context}: ${err.message}` : `${context}: unknown error`;

  if (isAlreadyRefundedError(err)) {
    return new PaymentProviderError("already_refunded", message, { cause: err });
  }

  if (isInvalidRequestError(err)) {
    return new PaymentProviderError("invalid_request", message, { cause: err });
  }

  return new PaymentProviderError("unavailable", message, { cause: err });
}

function normalizePaymentStatus(
  status: Stripe.Checkout.Session.PaymentStatus
): "paid" | "unpaid" | "no_payment_required" {
  switch (status) {
    case "paid":
      return "paid";
    case "no_payment_required":
      return "no_payment_required";
    default:
      return "unpaid";
  }
}

function normalizeEvent(event: Stripe.Event): NormalizedWebhookEvent {
  switch (event.type) {
    case "checkout.session.completed": {
      const session = event.data.object as Stripe.Checkout.Session;
      return {
        type: "checkout.session.completed",
        eventId: event.id,
        livemode: event.livemode,
        created: event.created,
        sessionId: session.id,
        paymentIdFromMetadata: extractPaymentIdFromMetadata(session.metadata),
        paymentStatus: normalizePaymentStatus(session.payment_status),
        amountTotalCents:
          typeof session.amount_total === "number" ? session.amount_total : null,
        currency: session.currency ? session.currency.toLowerCase() : null,
        paymentIntentId: extractId(session.payment_intent),
      };
    }

    case "checkout.session.async_payment_succeeded": {
      const session = event.data.object as Stripe.Checkout.Session;
      return {
        type: "checkout.session.async_payment_succeeded",
        eventId: event.id,
        livemode: event.livemode,
        created: event.created,
        sessionId: session.id,
        paymentIdFromMetadata: extractPaymentIdFromMetadata(session.metadata),
        amountTotalCents:
          typeof session.amount_total === "number" ? session.amount_total : null,
        currency: session.currency ? session.currency.toLowerCase() : null,
        paymentIntentId: extractId(session.payment_intent),
      };
    }

    case "checkout.session.async_payment_failed":
    case "checkout.session.expired": {
      const session = event.data.object as Stripe.Checkout.Session;
      return {
        type: event.type,
        eventId: event.id,
        livemode: event.livemode,
        created: event.created,
        sessionId: session.id,
        paymentIdFromMetadata: extractPaymentIdFromMetadata(session.metadata),
      };
    }

    case "charge.refunded": {
      const charge = event.data.object as Stripe.Charge;
      return {
        type: "charge.refunded",
        eventId: event.id,
        livemode: event.livemode,
        created: event.created,
        paymentIntentId: extractId(charge.payment_intent),
        paymentIdFromMetadata: extractPaymentIdFromMetadata(charge.metadata),
        chargeAmountCents: charge.amount,
        amountRefundedCents: charge.amount_refunded,
        refunded: Boolean(charge.refunded),
      };
    }

    default:
      return {
        type: "ignored",
        rawType: event.type,
        eventId: event.id,
        livemode: event.livemode,
        created: event.created,
      };
  }
}

export function createStripePaymentProvider(
  options: StripePaymentProviderOptions
): PaymentProvider {
  const allowedPaymentMethodTypes: Stripe.Checkout.SessionCreateParams.AllowedPaymentMethodType[] =
    [];
  if (options.enableCard) allowedPaymentMethodTypes.push("card");
  if (options.enablePix) allowedPaymentMethodTypes.push("pix");

  if (allowedPaymentMethodTypes.length === 0) {
    throw new Error(
      "StripePaymentProvider requires at least one enabled payment method (card or pix)"
    );
  }

  const stripe: StripeClientLike =
    options.client ?? new Stripe(options.stripeSecretKey);

  return {
    async createCheckoutSession(
      input: CreateCheckoutSessionInput
    ): Promise<CreateCheckoutSessionResult> {
      if (input.items.length === 0) {
        throw new PaymentProviderError(
          "invalid_request",
          "Cannot create Stripe Checkout Session with empty items"
        );
      }

      const itemsTotalCents = input.items.reduce(
        (sum, item) => sum + item.unitPriceCents,
        0
      );
      if (
        input.discountCents < 0 ||
        itemsTotalCents - input.discountCents !== input.finalAmountCents ||
        input.finalAmountCents < STRIPE_MIN_AMOUNT_CENTS
      ) {
        throw new PaymentProviderError(
          "invalid_request",
          `Inconsistent checkout amounts: items=${itemsTotalCents}, discount=${input.discountCents}, final=${input.finalAmountCents}`
        );
      }

      const lineItems: Stripe.Checkout.SessionCreateParams.LineItem[] =
        input.discountCents > 0
          ? [
              {
                quantity: 1,
                price_data: {
                  currency: "brl",
                  unit_amount: input.finalAmountCents,
                  product_data: {
                    name: buildDiscountedLineItemName(input.items),
                  },
                },
              },
            ]
          : input.items.map((item) => ({
              quantity: 1,
              price_data: {
                currency: "brl",
                unit_amount: item.unitPriceCents,
                product_data: {
                  name: item.name,
                },
              },
            }));

      const params: Stripe.Checkout.SessionCreateParams = {
        mode: "payment",
        allowed_payment_method_types: allowedPaymentMethodTypes,
        line_items: lineItems,
        customer_email: input.customerEmail,
        success_url: input.successUrl,
        cancel_url: input.cancelUrl,
        expires_at: input.expiresAtUnix,
        metadata: {
          payment_id: input.paymentId,
        },
        payment_intent_data: {
          metadata: {
            payment_id: input.paymentId,
          },
        },
      };

      const paymentMethodOptions: Stripe.Checkout.SessionCreateParams.PaymentMethodOptions =
        {};
      if (options.enableCard && input.enableInstallments) {
        paymentMethodOptions.card = {
          installments: {
            enabled: true,
          },
        };
      }
      if (options.enablePix) {
        paymentMethodOptions.pix = {
          expires_after_seconds: PIX_EXPIRES_AFTER_SECONDS,
        };
      }
      if (Object.keys(paymentMethodOptions).length > 0) {
        params.payment_method_options = paymentMethodOptions;
      }

      try {
        const session = await stripe.checkout.sessions.create(params, {
          idempotencyKey: input.paymentId,
        });

        if (!session.url) {
          throw new PaymentProviderError(
            "unavailable",
            "Stripe Checkout Session created without checkout URL"
          );
        }

        return {
          sessionId: session.id,
          checkoutUrl: session.url,
        };
      } catch (err) {
        throw translateStripeError(err, "Stripe createCheckoutSession failed");
      }
    },

    constructWebhookEvent(
      rawBody: Buffer,
      signature: string
    ): NormalizedWebhookEvent {
      const trimmedSignature = signature.trim();
      if (!trimmedSignature) {
        throw new PaymentProviderError(
          "invalid_signature",
          "Missing Stripe signature header"
        );
      }

      try {
        const event = stripe.webhooks.constructEvent(
          rawBody,
          trimmedSignature,
          options.stripeWebhookSecret
        );
        return normalizeEvent(event);
      } catch (err) {
        throw new PaymentProviderError(
          "invalid_signature",
          err instanceof Error
            ? `Invalid Stripe webhook signature: ${err.message}`
            : "Invalid Stripe webhook signature",
          { cause: err }
        );
      }
    },

    async refundPayment(
      paymentIntentId: string,
      idempotencyKey: string
    ): Promise<void> {
      try {
        await stripe.refunds.create(
          { payment_intent: paymentIntentId },
          { idempotencyKey }
        );
      } catch (err) {
        throw translateStripeError(err, "Stripe refundPayment failed");
      }
    },
  };
}
