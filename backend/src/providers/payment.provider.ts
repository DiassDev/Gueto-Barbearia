export type PaymentProviderErrorKind =
  | "unavailable"
  | "invalid_request"
  | "invalid_signature"
  | "already_refunded";

export class PaymentProviderError extends Error {
  readonly kind: PaymentProviderErrorKind;

  constructor(
    kind: PaymentProviderErrorKind,
    message: string,
    options?: ErrorOptions
  ) {
    super(message, options);
    this.name = "PaymentProviderError";
    this.kind = kind;
  }
}

export interface CheckoutLineItemInput {
  name: string;
  unitPriceCents: number;
}

export interface CreateCheckoutSessionInput {
  paymentId: string;
  items: CheckoutLineItemInput[];
  discountCents: number;
  finalAmountCents: number;
  expiresAtUnix: number;
  successUrl: string;
  cancelUrl: string;
  customerEmail: string;
  enableInstallments: boolean;
}

export interface CreateCheckoutSessionResult {
  sessionId: string;
  checkoutUrl: string;
}

export type NormalizedWebhookEvent =
  | {
      type: "checkout.session.completed";
      eventId: string;
      livemode: boolean;
      created: number;
      sessionId: string;
      paymentIdFromMetadata: string | null;
      paymentStatus: "paid" | "unpaid" | "no_payment_required";
      amountTotalCents: number | null;
      currency: string | null;
      paymentIntentId: string | null;
    }
  | {
      type: "checkout.session.async_payment_succeeded";
      eventId: string;
      livemode: boolean;
      created: number;
      sessionId: string;
      paymentIdFromMetadata: string | null;
      amountTotalCents: number | null;
      currency: string | null;
      paymentIntentId: string | null;
    }
  | {
      type: "checkout.session.async_payment_failed" | "checkout.session.expired";
      eventId: string;
      livemode: boolean;
      created: number;
      sessionId: string;
      paymentIdFromMetadata: string | null;
    }
  | {
      type: "charge.refunded";
      eventId: string;
      livemode: boolean;
      created: number;
      paymentIntentId: string | null;
      paymentIdFromMetadata: string | null;
      chargeAmountCents: number;
      amountRefundedCents: number;
      refunded: boolean;
    }
  | {
      type: "ignored";
      rawType: string;
      eventId: string;
      livemode: boolean;
      created: number;
    };

export interface PaymentProvider {
  createCheckoutSession(
    input: CreateCheckoutSessionInput
  ): Promise<CreateCheckoutSessionResult>;
  constructWebhookEvent(
    rawBody: Buffer,
    signature: string
  ): NormalizedWebhookEvent;
  refundPayment(paymentIntentId: string, idempotencyKey: string): Promise<void>;
}
