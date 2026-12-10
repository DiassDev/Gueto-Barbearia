import assert from "node:assert/strict";
import { describe, it } from "node:test";
import Stripe from "stripe";
import { PIX_EXPIRES_AFTER_SECONDS } from "../src/config/constants.ts";
import {
  PaymentProviderError,
  type CreateCheckoutSessionInput,
} from "../src/providers/payment.provider.ts";
import {
  createStripePaymentProvider,
  type StripeClientLike,
} from "../src/providers/stripe.payment-provider.ts";

function makeBaseCheckoutInput(
  overrides: Partial<CreateCheckoutSessionInput> = {}
): CreateCheckoutSessionInput {
  return {
    paymentId: "pay-uuid-1",
    items: [
      { name: "Cortes de Cabelo", unitPriceCents: 5000 },
      { name: "Manutenção", unitPriceCents: 4000 },
    ],
    discountCents: 0,
    finalAmountCents: 9000,
    expiresAtUnix: 1796916600,
    successUrl: "http://localhost:5173/agendamento/sucesso?payment_id=pay-uuid-1",
    cancelUrl: "http://localhost:5173/agendamento/cancelado?payment_id=pay-uuid-1",
    customerEmail: "joao@email.com",
    enableInstallments: false,
    ...overrides,
  };
}

function makeFakeClient(overrides: Partial<StripeClientLike> = {}): StripeClientLike {
  return {
    checkout: {
      sessions: {
        async create() {
          return {
            id: "cs_test_123",
            url: "https://checkout.stripe.com/c/pay/cs_test_123",
          };
        },
      },
    },
    webhooks: {
      constructEvent() {
        throw new Error("not mocked");
      },
    },
    refunds: {
      async create() {
        return { id: "re_test_123" };
      },
    },
    ...overrides,
  };
}

describe("StripePaymentProvider (Blocos 2, 4, 5, 7 e 8)", () => {
  it("rejeita inicialização sem nenhum meio de pagamento habilitado", () => {
    assert.throws(
      () =>
        createStripePaymentProvider({
          stripeSecretKey: "sk_test_123",
          stripeWebhookSecret: "whsec_123",
          enableCard: false,
          enablePix: false,
          client: makeFakeClient(),
        }),
      /at least one enabled payment method/i
    );
  });

  it("createCheckoutSession envia 1 line_item por serviço sem desconto, pix.expires_after_seconds=1800, metadata duplicada e idempotencyKey", async () => {
    let capturedParams: Stripe.Checkout.SessionCreateParams | undefined;
    let capturedOptions: Stripe.RequestOptions | undefined;

    const provider = createStripePaymentProvider({
      stripeSecretKey: "sk_test_123",
      stripeWebhookSecret: "whsec_123",
      enableCard: true,
      enablePix: true,
      client: makeFakeClient({
        checkout: {
          sessions: {
            async create(params, options) {
              capturedParams = params;
              capturedOptions = options;
              return { id: "cs_test_ok", url: "https://checkout.stripe.com/pay/cs_test_ok" };
            },
          },
        },
      }),
    });

    const result = await provider.createCheckoutSession(makeBaseCheckoutInput());

    assert.deepEqual(result, {
      sessionId: "cs_test_ok",
      checkoutUrl: "https://checkout.stripe.com/pay/cs_test_ok",
    });
    assert.ok(capturedParams);
    assert.deepEqual(capturedParams.allowed_payment_method_types, ["card", "pix"]);
    assert.equal(capturedParams.mode, "payment");
    assert.deepEqual(capturedParams.metadata, { payment_id: "pay-uuid-1" });
    assert.deepEqual(capturedParams.payment_intent_data, {
      metadata: { payment_id: "pay-uuid-1" },
    });
    assert.deepEqual(capturedParams.payment_method_options, {
      pix: { expires_after_seconds: PIX_EXPIRES_AFTER_SECONDS },
    });
    assert.equal(capturedParams.line_items?.length, 2);
    assert.equal(capturedParams.line_items?.[0]?.price_data?.unit_amount, 5000);
    assert.equal(capturedParams.line_items?.[1]?.price_data?.unit_amount, 4000);
    assert.deepEqual(capturedOptions, { idempotencyKey: "pay-uuid-1" });
  });

  it("createCheckoutSession consolida em 1 line_item quando discountCents > 0 e habilita parcelamento com card ativo (sem pix)", async () => {
    let capturedParams: Stripe.Checkout.SessionCreateParams | undefined;

    const provider = createStripePaymentProvider({
      stripeSecretKey: "sk_test_123",
      stripeWebhookSecret: "whsec_123",
      enableCard: true,
      enablePix: false,
      client: makeFakeClient({
        checkout: {
          sessions: {
            async create(params) {
              capturedParams = params;
              return { id: "cs_disc", url: "https://checkout.stripe.com/pay/cs_disc" };
            },
          },
        },
      }),
    });

    await provider.createCheckoutSession(
      makeBaseCheckoutInput({
        discountCents: 1000,
        finalAmountCents: 8000,
        enableInstallments: true,
      })
    );

    assert.ok(capturedParams);
    assert.deepEqual(capturedParams.allowed_payment_method_types, ["card"]);
    assert.equal(capturedParams.line_items?.length, 1);
    assert.equal(capturedParams.line_items?.[0]?.price_data?.unit_amount, 8000);
    assert.match(
      capturedParams.line_items?.[0]?.price_data?.product_data?.name ?? "",
      /Cortes de Cabelo \+ Manutenção \(com desconto\)/
    );
    assert.deepEqual(capturedParams.payment_method_options, {
      card: { installments: { enabled: true } },
    });
  });

  it("C3: trunca nome consolidado do item com desconto em <= 250 caracteres com reticências", async () => {
    let capturedName = "";
    const longItems = Array.from({ length: 10 }, (_, i) => ({
      name: `Twist enraizada 4 mechas premium ${i}`,
      unitPriceCents: 10000,
    }));

    const provider = createStripePaymentProvider({
      stripeSecretKey: "sk_test_123",
      stripeWebhookSecret: "whsec_123",
      enableCard: true,
      enablePix: true,
      client: makeFakeClient({
        checkout: {
          sessions: {
            async create(params) {
              capturedName =
                params.line_items?.[0]?.price_data?.product_data?.name ?? "";
              return { id: "cs_long", url: "https://checkout.stripe.com/pay/cs_long" };
            },
          },
        },
      }),
    });

    await provider.createCheckoutSession(
      makeBaseCheckoutInput({
        items: longItems,
        discountCents: 1000,
        finalAmountCents: 99000,
      })
    );

    assert.ok(capturedName.length <= 250);
    assert.ok(capturedName.startsWith("Gueto Barbearia — "));
    assert.ok(capturedName.endsWith("… (com desconto)"));
  });

  it("não envia card.installments quando enableCard=false, mas envia pix.expires_after_seconds", async () => {
    let capturedParams: Stripe.Checkout.SessionCreateParams | undefined;

    const provider = createStripePaymentProvider({
      stripeSecretKey: "sk_test_123",
      stripeWebhookSecret: "whsec_123",
      enableCard: false,
      enablePix: true,
      client: makeFakeClient({
        checkout: {
          sessions: {
            async create(params) {
              capturedParams = params;
              return { id: "cs_pix", url: "https://checkout.stripe.com/pay/cs_pix" };
            },
          },
        },
      }),
    });

    await provider.createCheckoutSession(
      makeBaseCheckoutInput({ enableInstallments: true })
    );

    assert.deepEqual(capturedParams?.allowed_payment_method_types, ["pix"]);
    assert.deepEqual(capturedParams?.payment_method_options, {
      pix: { expires_after_seconds: PIX_EXPIRES_AFTER_SECONDS },
    });
  });

  it("B2: rejeita soma inconsistente ou lista vazia antes de chamar a Stripe", async () => {
    let called = false;
    const provider = createStripePaymentProvider({
      stripeSecretKey: "sk_test_123",
      stripeWebhookSecret: "whsec_123",
      enableCard: true,
      enablePix: true,
      client: makeFakeClient({
        checkout: {
          sessions: {
            async create() {
              called = true;
              return { id: "cs", url: "https://x" };
            },
          },
        },
      }),
    });

    await assert.rejects(
      () =>
        provider.createCheckoutSession(
          makeBaseCheckoutInput({ finalAmountCents: 9999 })
        ),
      (err: unknown) =>
        err instanceof PaymentProviderError && err.kind === "invalid_request"
    );

    await assert.rejects(
      () =>
        provider.createCheckoutSession(
          makeBaseCheckoutInput({ items: [], finalAmountCents: 0 })
        ),
      (err: unknown) =>
        err instanceof PaymentProviderError && err.kind === "invalid_request"
    );

    assert.equal(called, false);
  });

  it("rejeita sessão criada pela Stripe sem URL (session.url === null) como unavailable", async () => {
    const provider = createStripePaymentProvider({
      stripeSecretKey: "sk_test_123",
      stripeWebhookSecret: "whsec_123",
      enableCard: true,
      enablePix: true,
      client: makeFakeClient({
        checkout: {
          sessions: {
            async create() {
              return { id: "cs_no_url", url: null };
            },
          },
        },
      }),
    });

    await assert.rejects(
      () => provider.createCheckoutSession(makeBaseCheckoutInput()),
      (err: unknown) =>
        err instanceof PaymentProviderError && err.kind === "unavailable"
    );
  });

  it("B1: traduz instâncias reais das classes de erro da SDK Stripe corretamente", async () => {
    const invalidRequestErrors: unknown[] = [
      new Stripe.errors.StripeInvalidRequestError({
        message: "bad param",
        type: "invalid_request_error",
      } as never),
      new Stripe.errors.StripeAuthenticationError({
        message: "Invalid API key",
        type: "authentication_error",
      } as never),
      new Stripe.errors.StripePermissionError({
        message: "no permission",
        type: "invalid_request_error",
      } as never),
      new Stripe.errors.StripeIdempotencyError({
        message: "idempotency mismatch",
        type: "idempotency_error",
      } as never),
    ];

    for (const sdkErr of invalidRequestErrors) {
      const provider = createStripePaymentProvider({
        stripeSecretKey: "sk_test_123",
        stripeWebhookSecret: "whsec_123",
        enableCard: true,
        enablePix: true,
        client: makeFakeClient({
          checkout: {
            sessions: {
              async create() {
                throw sdkErr;
              },
            },
          },
        }),
      });

      await assert.rejects(
        () => provider.createCheckoutSession(makeBaseCheckoutInput()),
        (err: unknown) =>
          err instanceof PaymentProviderError && err.kind === "invalid_request"
      );
    }

    const unavailableErrors: unknown[] = [
      new Stripe.errors.StripeRateLimitError({
        message: "rate limited",
        type: "invalid_request_error",
      } as never),
      new Stripe.errors.StripeConnectionError({
        message: "ECONNRESET",
        type: "api_error",
      } as never),
      new Error("ETIMEDOUT"),
    ];

    for (const sdkErr of unavailableErrors) {
      const provider = createStripePaymentProvider({
        stripeSecretKey: "sk_test_123",
        stripeWebhookSecret: "whsec_123",
        enableCard: true,
        enablePix: true,
        client: makeFakeClient({
          checkout: {
            sessions: {
              async create() {
                throw sdkErr;
              },
            },
          },
        }),
      });

      await assert.rejects(
        () => provider.createCheckoutSession(makeBaseCheckoutInput()),
        (err: unknown) =>
          err instanceof PaymentProviderError && err.kind === "unavailable"
      );
    }
  });

  it("constructWebhookEvent repassa Buffer cru, assinatura aparada e segredo; rejeita assinatura vazia/inválida", () => {
    let capturedArgs:
      | { payload: string | Buffer; header: string | string[]; secret: string }
      | undefined;

    const provider = createStripePaymentProvider({
      stripeSecretKey: "sk_test_123",
      stripeWebhookSecret: "whsec_secret_xyz",
      enableCard: true,
      enablePix: true,
      client: makeFakeClient({
        webhooks: {
          constructEvent(payload, header, secret) {
            capturedArgs = { payload, header, secret };
            if (header === "t=1,v1=bad") {
              throw new Error("Invalid signature");
            }
            return {
              id: "evt_ok",
              type: "checkout.session.async_payment_failed",
              livemode: false,
              created: 2000,
              data: {
                object: {
                  id: "cs_fail",
                  metadata: { payment_id: "pay-fail" },
                },
              },
            } as unknown as Stripe.Event;
          },
        },
      }),
    });

    const raw = Buffer.from('{"test":true}');
    const parsed = provider.constructWebhookEvent(raw, "  t=1,v1=good  ");
    assert.deepEqual(parsed, {
      type: "checkout.session.async_payment_failed",
      eventId: "evt_ok",
      livemode: false,
      created: 2000,
      sessionId: "cs_fail",
      paymentIdFromMetadata: "pay-fail",
    });
    assert.strictEqual(capturedArgs?.payload, raw);
    assert.equal(capturedArgs?.header, "t=1,v1=good");
    assert.equal(capturedArgs?.secret, "whsec_secret_xyz");

    assert.throws(
      () => provider.constructWebhookEvent(raw, "   "),
      (err: unknown) =>
        err instanceof PaymentProviderError && err.kind === "invalid_signature"
    );

    assert.throws(
      () => provider.constructWebhookEvent(raw, "t=1,v1=bad"),
      (err: unknown) =>
        err instanceof PaymentProviderError && err.kind === "invalid_signature"
    );
  });

  it("constructWebhookEvent normaliza todos os eventos suportados e marca demais como ignored", () => {
    const events: Stripe.Event[] = [
      {
        id: "evt_completed",
        type: "checkout.session.completed",
        livemode: false,
        created: 1000,
        data: {
          object: {
            id: "cs_1",
            metadata: { payment_id: "pay-1" },
            payment_status: "paid",
            amount_total: 5000,
            currency: "BRL",
            payment_intent: "pi_1",
          },
        },
      } as unknown as Stripe.Event,
      {
        id: "evt_async_ok",
        type: "checkout.session.async_payment_succeeded",
        livemode: false,
        created: 1001,
        data: {
          object: {
            id: "cs_2",
            metadata: { payment_id: "pay-2" },
            amount_total: 4000,
            currency: "brl",
            payment_intent: { id: "pi_2" },
          },
        },
      } as unknown as Stripe.Event,
      {
        id: "evt_expired",
        type: "checkout.session.expired",
        livemode: false,
        created: 1002,
        data: {
          object: {
            id: "cs_3",
            metadata: {},
          },
        },
      } as unknown as Stripe.Event,
      {
        id: "evt_refund",
        type: "charge.refunded",
        livemode: false,
        created: 1003,
        data: {
          object: {
            payment_intent: "pi_1",
            metadata: { payment_id: "pay-1" },
            amount: 5000,
            amount_refunded: 5000,
            refunded: true,
          },
        },
      } as unknown as Stripe.Event,
      {
        id: "evt_other",
        type: "payment_intent.created",
        livemode: false,
        created: 1004,
        data: { object: {} },
      } as unknown as Stripe.Event,
    ];

    let cursor = 0;
    const provider = createStripePaymentProvider({
      stripeSecretKey: "sk_test_123",
      stripeWebhookSecret: "whsec_123",
      enableCard: true,
      enablePix: true,
      client: makeFakeClient({
        webhooks: {
          constructEvent() {
            return events[cursor++]!;
          },
        },
      }),
    });

    assert.deepEqual(provider.constructWebhookEvent(Buffer.from("{}"), "sig"), {
      type: "checkout.session.completed",
      eventId: "evt_completed",
      livemode: false,
      created: 1000,
      sessionId: "cs_1",
      paymentIdFromMetadata: "pay-1",
      paymentStatus: "paid",
      amountTotalCents: 5000,
      currency: "brl",
      paymentIntentId: "pi_1",
    });

    assert.deepEqual(provider.constructWebhookEvent(Buffer.from("{}"), "sig"), {
      type: "checkout.session.async_payment_succeeded",
      eventId: "evt_async_ok",
      livemode: false,
      created: 1001,
      sessionId: "cs_2",
      paymentIdFromMetadata: "pay-2",
      amountTotalCents: 4000,
      currency: "brl",
      paymentIntentId: "pi_2",
    });

    assert.deepEqual(provider.constructWebhookEvent(Buffer.from("{}"), "sig"), {
      type: "checkout.session.expired",
      eventId: "evt_expired",
      livemode: false,
      created: 1002,
      sessionId: "cs_3",
      paymentIdFromMetadata: null,
    });

    assert.deepEqual(provider.constructWebhookEvent(Buffer.from("{}"), "sig"), {
      type: "charge.refunded",
      eventId: "evt_refund",
      livemode: false,
      created: 1003,
      paymentIntentId: "pi_1",
      paymentIdFromMetadata: "pay-1",
      chargeAmountCents: 5000,
      amountRefundedCents: 5000,
      refunded: true,
    });

    assert.deepEqual(provider.constructWebhookEvent(Buffer.from("{}"), "sig"), {
      type: "ignored",
      rawType: "payment_intent.created",
      eventId: "evt_other",
      livemode: false,
      created: 1004,
    });
  });

  it("refundPayment envia payment_intent e idempotencyKey e traduz erros invalid_request e unavailable", async () => {
    let capturedParams: Stripe.RefundCreateParams | undefined;
    let capturedOptions: Stripe.RequestOptions | undefined;

    const providerOk = createStripePaymentProvider({
      stripeSecretKey: "sk_test_123",
      stripeWebhookSecret: "whsec_123",
      enableCard: true,
      enablePix: true,
      client: makeFakeClient({
        refunds: {
          async create(params, options) {
            capturedParams = params;
            capturedOptions = options;
            return { id: "re_1" };
          },
        },
      }),
    });

    await providerOk.refundPayment("pi_123", "refund:pay-1");
    assert.deepEqual(capturedParams, { payment_intent: "pi_123" });
    assert.deepEqual(capturedOptions, { idempotencyKey: "refund:pay-1" });

    const providerAlreadyRefunded = createStripePaymentProvider({
      stripeSecretKey: "sk_test_123",
      stripeWebhookSecret: "whsec_123",
      enableCard: true,
      enablePix: true,
      client: makeFakeClient({
        refunds: {
          async create() {
            throw new Stripe.errors.StripeInvalidRequestError({
              message: "Charge ch_123 has already been refunded.",
              code: "charge_already_refunded",
              type: "invalid_request_error",
            } as never);
          },
        },
      }),
    });

    await assert.rejects(
      () => providerAlreadyRefunded.refundPayment("pi_123", "refund:pay-1"),
      (err: unknown) =>
        err instanceof PaymentProviderError && err.kind === "already_refunded"
    );

    const providerInvalid = createStripePaymentProvider({
      stripeSecretKey: "sk_test_123",
      stripeWebhookSecret: "whsec_123",
      enableCard: true,
      enablePix: true,
      client: makeFakeClient({
        refunds: {
          async create() {
            throw new Stripe.errors.StripeInvalidRequestError({
              message: "No such payment_intent",
              type: "invalid_request_error",
            } as never);
          },
        },
      }),
    });

    await assert.rejects(
      () => providerInvalid.refundPayment("pi_123", "refund:pay-1"),
      (err: unknown) =>
        err instanceof PaymentProviderError && err.kind === "invalid_request"
    );

    const providerDown = createStripePaymentProvider({
      stripeSecretKey: "sk_test_123",
      stripeWebhookSecret: "whsec_123",
      enableCard: true,
      enablePix: true,
      client: makeFakeClient({
        refunds: {
          async create() {
            throw new Stripe.errors.StripeConnectionError({
              message: "timeout",
              type: "api_error",
            } as never);
          },
        },
      }),
    });

    await assert.rejects(
      () => providerDown.refundPayment("pi_123", "refund:pay-1"),
      (err: unknown) =>
        err instanceof PaymentProviderError && err.kind === "unavailable"
    );
  });
});
