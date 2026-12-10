import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, it } from "node:test";
import type { DatabaseSync } from "node:sqlite";
import { createApp } from "../src/app.ts";
import {
  CHECKOUT_EXPIRATION_MINUTES,
  STRIPE_EXPIRES_AT_BUFFER_SECONDS,
  STRIPE_MIN_AMOUNT_CENTS,
} from "../src/config/constants.ts";
import { checkDatabaseHealth, createDatabase } from "../src/config/database.ts";
import {
  PaymentProviderError,
  type CreateCheckoutSessionInput,
  type CreateCheckoutSessionResult,
  type NormalizedWebhookEvent,
  type PaymentProvider,
} from "../src/providers/payment.provider.ts";
import {
  createPaymentRepository,
  type PaymentRepository,
} from "../src/repositories/payment.repository.ts";
import { createServiceRepository } from "../src/repositories/service.repository.ts";
import {
  createPaymentService,
  type CheckoutResponseBody,
  type PaymentService,
  type PaymentServiceConfig,
  type PublicPaymentResponseBody,
} from "../src/services/payment.service.ts";
import type { DiscountResolver } from "../src/services/payment.validation.ts";

const DEFAULT_ADMIN_API_KEY = "test-admin-secret-key-0123456789";

const DEFAULT_PAYMENT_CONFIG: PaymentServiceConfig = {
  expectedLivemode: false,
  stripeSuccessUrl: "http://localhost:5173/pagamento/sucesso",
  stripeCancelUrl: "http://localhost:5173/pagamento/cancelado",
  stripeEnableCard: true,
  stripeEnableInstallments: true,
  stripeInstallmentsMinAmountCents: 10000,
};

interface FakeProviderBehavior {
  onCreateCheckoutSession?: (
    input: CreateCheckoutSessionInput
  ) => Promise<CreateCheckoutSessionResult>;
  onConstructWebhookEvent?: (
    rawBody: Buffer,
    signature: string
  ) => NormalizedWebhookEvent;
  onRefundPayment?: (
    paymentIntentId: string,
    idempotencyKey: string
  ) => Promise<void>;
}

interface FakePaymentProviderHandle {
  provider: PaymentProvider;
  createSessionCalls: CreateCheckoutSessionInput[];
  webhookCalls: Array<{ rawBody: Buffer; signature: string }>;
  refundCalls: Array<{ paymentIntentId: string; idempotencyKey: string }>;
  setBehavior(next: Partial<FakeProviderBehavior>): void;
}

function createFakePaymentProvider(
  initial: FakeProviderBehavior = {}
): FakePaymentProviderHandle {
  const behavior: FakeProviderBehavior = { ...initial };
  const createSessionCalls: CreateCheckoutSessionInput[] = [];
  const webhookCalls: Array<{ rawBody: Buffer; signature: string }> = [];
  const refundCalls: Array<{ paymentIntentId: string; idempotencyKey: string }> =
    [];
  let sessionSeq = 0;

  const provider: PaymentProvider = {
    async createCheckoutSession(
      input: CreateCheckoutSessionInput
    ): Promise<CreateCheckoutSessionResult> {
      createSessionCalls.push(input);
      if (behavior.onCreateCheckoutSession) {
        return behavior.onCreateCheckoutSession(input);
      }
      sessionSeq += 1;
      return {
        sessionId: `cs_test_${sessionSeq}`,
        checkoutUrl: `https://checkout.stripe.com/c/pay/cs_test_${sessionSeq}`,
      };
    },

    constructWebhookEvent(
      rawBody: Buffer,
      signature: string
    ): NormalizedWebhookEvent {
      webhookCalls.push({ rawBody, signature });
      if (behavior.onConstructWebhookEvent) {
        return behavior.onConstructWebhookEvent(rawBody, signature);
      }
      const parsed = JSON.parse(
        rawBody.toString("utf8")
      ) as NormalizedWebhookEvent;
      return parsed;
    },

    async refundPayment(
      paymentIntentId: string,
      idempotencyKey: string
    ): Promise<void> {
      refundCalls.push({ paymentIntentId, idempotencyKey });
      if (behavior.onRefundPayment) {
        return behavior.onRefundPayment(paymentIntentId, idempotencyKey);
      }
    },
  };

  return {
    provider,
    createSessionCalls,
    webhookCalls,
    refundCalls,
    setBehavior(next) {
      Object.assign(behavior, next);
    },
  };
}

interface PaymentTestHarnessOptions {
  providerBehavior?: FakeProviderBehavior;
  discountResolver?: DiscountResolver;
  config?: Partial<PaymentServiceConfig>;
  adminApiKey?: string;
  initialNow?: string;
}

interface PaymentTestHarness {
  db: DatabaseSync;
  baseUrl: string;
  paymentRepository: PaymentRepository;
  paymentService: PaymentService;
  fakeProvider: FakePaymentProviderHandle;
  setNow(iso: string): void;
  close(): Promise<void>;
}

async function createPaymentTestHarness(
  options: PaymentTestHarnessOptions = {}
): Promise<PaymentTestHarness> {
  const db = createDatabase(":memory:");
  const serviceRepository = createServiceRepository(db);
  const paymentRepository = createPaymentRepository(db);
  const fakeProvider = createFakePaymentProvider(options.providerBehavior);

  let currentNow = new Date(options.initialNow ?? "2026-06-15T12:00:00.000Z");

  const paymentService = createPaymentService({
    serviceRepository,
    paymentRepository,
    paymentProvider: fakeProvider.provider,
    config: {
      ...DEFAULT_PAYMENT_CONFIG,
      ...options.config,
    },
    discountResolver: options.discountResolver,
    now: () => new Date(currentNow.getTime()),
  });

  const app = createApp({
    corsOrigin: "http://localhost:5173",
    checkDatabase: () => checkDatabaseHealth(db),
    serviceRepository,
    paymentService,
    adminApiKey:
      "adminApiKey" in options ? options.adminApiKey : DEFAULT_ADMIN_API_KEY,
  });

  const server: Server = createServer(app);
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const addr = server.address() as AddressInfo;

  return {
    db,
    baseUrl: `http://127.0.0.1:${addr.port}`,
    paymentRepository,
    paymentService,
    fakeProvider,
    setNow(iso: string) {
      currentNow = new Date(iso);
    },
    async close() {
      server.closeIdleConnections();
      await new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      });
      db.close();
    },
  };
}

function makeCheckoutBody(overrides: Record<string, unknown> = {}) {
  return {
    serviceIds: ["corte"],
    customerName: "João da Silva",
    customerEmail: "joao@example.com",
    customerPhone: "(24) 99999-1234",
    ...overrides,
  };
}

async function postCheckout(
  baseUrl: string,
  body: Record<string, unknown>,
  idempotencyKey?: string
): Promise<{ status: number; headers: Headers; body: unknown }> {
  const headers: Record<string, string> = {
    "content-type": "application/json",
  };
  if (idempotencyKey !== undefined) {
    headers["Idempotency-Key"] = idempotencyKey;
  }

  const res = await fetch(`${baseUrl}/payments/checkout`, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });

  return {
    status: res.status,
    headers: res.headers,
    body: await res.json(),
  };
}

async function postWebhook(
  baseUrl: string,
  payload: NormalizedWebhookEvent | string,
  signature?: string
): Promise<{ status: number; headers: Headers; body: unknown }> {
  const headers: Record<string, string> = {
    "content-type": "application/json",
  };
  if (signature !== undefined) {
    headers["stripe-signature"] = signature;
  }

  const rawBody =
    typeof payload === "string" ? payload : JSON.stringify(payload);

  const res = await fetch(`${baseUrl}/payments/webhook`, {
    method: "POST",
    headers,
    body: rawBody,
  });

  return {
    status: res.status,
    headers: res.headers,
    body: await res.json(),
  };
}

function getWebhookEventRow(db: DatabaseSync, eventId: string) {
  const row = db
    .prepare(
      "SELECT stripe_event_id, type, payment_id, outcome FROM webhook_events WHERE stripe_event_id = ?"
    )
    .get(eventId) as
    | {
        stripe_event_id: string;
        type: string;
        payment_id: string | null;
        outcome: string;
      }
    | undefined;
  return row ? { ...row } : null;
}

async function captureConsoleErrors<T>(
  fn: () => Promise<T>
): Promise<{ result: T; errors: string[] }> {
  const errors: string[] = [];
  const original = console.error;
  console.error = (...args: unknown[]) => {
    errors.push(args.map(String).join(" "));
  };
  try {
    const result = await fn();
    return { result, errors };
  } finally {
    console.error = original;
  }
}

describe("Spec 01 — Gateway de Pagamento (Integração HTTP)", () => {
  describe("Criação, Segurança & Idempotência (Bloco 7 #1–#9)", () => {
    it("CA-01: usa preço oficial do banco (ignora manipulação externa) e retorna 404 para serviço inexistente ou inativo", async () => {
      const h = await createPaymentTestHarness();
      try {
        // Cliente tenta manipular preço/desconto/total no payload: backend ignora e usa R$ 50,00 (5000) do banco.
        const ok = await postCheckout(
          h.baseUrl,
          makeCheckoutBody({
            serviceIds: ["corte"],
            price_cents: 1,
            originalAmountCents: 1,
            finalAmountCents: 1,
            discountCents: 4999,
          }),
          "ca01-price-check"
        );

        assert.equal(ok.status, 201);
        const body = ok.body as CheckoutResponseBody;
        assert.equal(body.originalAmountCents, 5000);
        assert.equal(body.discountCents, 0);
        assert.equal(body.finalAmountCents, 5000);
        assert.equal(body.currency, "brl");
        assert.equal(body.isFree, false);
        assert.equal(body.status, "pending");
        assert.equal(body.paidAt, null);
        assert.ok(
          body.expiresAt !== null && !Number.isNaN(Date.parse(body.expiresAt))
        );
        assert.deepEqual(body.items, [
          {
            serviceId: "corte",
            serviceName: "Cortes de Cabelo",
            unitPriceCents: 5000,
            durationMinutes: 45,
          },
        ]);
        assert.equal(h.fakeProvider.createSessionCalls.length, 1);
        assert.equal(h.fakeProvider.createSessionCalls[0]?.finalAmountCents, 5000);
        assert.equal(
          h.fakeProvider.createSessionCalls[0]?.enableInstallments,
          false
        );

        // Serviço inexistente -> 404 sem chamar provider.
        const notFound = await postCheckout(
          h.baseUrl,
          makeCheckoutBody({ serviceIds: ["servico-que-nao-existe"] }),
          "ca01-not-found"
        );
        assert.equal(notFound.status, 404);
        assert.equal(h.fakeProvider.createSessionCalls.length, 1);

        // Serviço inativo -> 404 sem chamar provider.
        h.db.exec("UPDATE services SET active = 0 WHERE id = 'braids'");
        const inactive = await postCheckout(
          h.baseUrl,
          makeCheckoutBody({ serviceIds: ["braids"] }),
          "ca01-inactive"
        );
        assert.equal(inactive.status, 404);
        assert.equal(h.fakeProvider.createSessionCalls.length, 1);
      } finally {
        await h.close();
      }
    });

    it("CA-02: grava registro pending no banco ANTES de chamar o provider e repassa paymentId + returnUrls + expiresAtUnix", async () => {
      let persistedBeforeProviderCall: ReturnType<
        PaymentRepository["findById"]
      > = null;

      const h = await createPaymentTestHarness({
        initialNow: "2026-06-15T12:00:00.000Z",
        providerBehavior: {
          async onCreateCheckoutSession(input) {
            persistedBeforeProviderCall = h.paymentRepository.findById(
              input.paymentId
            );
            return {
              sessionId: "cs_test_before_order",
              checkoutUrl:
                "https://checkout.stripe.com/c/pay/cs_test_before_order",
            };
          },
        },
      });

      try {
        const res = await postCheckout(
          h.baseUrl,
          makeCheckoutBody({ serviceIds: ["trancas"] }),
          "ca02-persist-before-provider"
        );

        assert.equal(res.status, 201);
        const body = res.body as CheckoutResponseBody;

        // No momento da chamada ao provider, o registro já existia como pending sem sessionId/checkoutUrl.
        assert.ok(persistedBeforeProviderCall !== null);
        assert.equal(persistedBeforeProviderCall.id, body.paymentId);
        assert.equal(persistedBeforeProviderCall.status, "pending");
        assert.equal(persistedBeforeProviderCall.stripeSessionId, null);
        assert.equal(persistedBeforeProviderCall.checkoutUrl, null);
        assert.equal(persistedBeforeProviderCall.items.length, 1);

        // Depois da resposta, sessionId e checkoutUrl estão anexados.
        const persistedAfter = h.paymentRepository.findById(body.paymentId);
        assert.equal(persistedAfter?.stripeSessionId, "cs_test_before_order");
        assert.equal(
          persistedAfter?.checkoutUrl,
          "https://checkout.stripe.com/c/pay/cs_test_before_order"
        );

        const call = h.fakeProvider.createSessionCalls[0];
        assert.ok(call);
        assert.equal(call.paymentId, body.paymentId);
        assert.equal(
          call.successUrl,
          `http://localhost:5173/pagamento/sucesso?payment_id=${body.paymentId}`
        );
        assert.equal(
          call.cancelUrl,
          `http://localhost:5173/pagamento/cancelado?payment_id=${body.paymentId}`
        );
        assert.equal(call.enableInstallments, true); // R$ 110 >= R$ 100

        const expectedBaseUnix =
          Date.parse("2026-06-15T12:00:00.000Z") / 1000 +
          CHECKOUT_EXPIRATION_MINUTES * 60;
        assert.equal(
          call.expiresAtUnix,
          expectedBaseUnix + STRIPE_EXPIRES_AT_BUFFER_SECONDS
        );
      } finally {
        await h.close();
      }
    });

    it("CA-03: duplo clique idempotente devolve 200 com mesmo pagamento sem criar segunda sessão (pending e paid)", async () => {
      const h = await createPaymentTestHarness();
      try {
        const first = await postCheckout(
          h.baseUrl,
          makeCheckoutBody(),
          "ca03-double-click"
        );
        assert.equal(first.status, 201);
        const firstBody = first.body as CheckoutResponseBody;

        // Replay enquanto pending com checkoutUrl -> 200 idêntico, sem chamar provider.
        const replayPending = await postCheckout(
          h.baseUrl,
          makeCheckoutBody(),
          "ca03-double-click"
        );
        assert.equal(replayPending.status, 200);
        assert.deepEqual(replayPending.body, firstBody);
        assert.equal(h.fakeProvider.createSessionCalls.length, 1);

        // Simula pagamento confirmado (paid): replay retorna 200 com checkoutUrl: null e paidAt preenchido.
        h.db
          .prepare(
            "UPDATE payments SET status = 'paid', paid_at = ? WHERE id = ?"
          )
          .run("2026-06-15T12:05:00.000Z", firstBody.paymentId);

        const replayPaid = await postCheckout(
          h.baseUrl,
          makeCheckoutBody(),
          "ca03-double-click"
        );
        assert.equal(replayPaid.status, 200);
        const paidBody = replayPaid.body as CheckoutResponseBody;
        assert.equal(paidBody.paymentId, firstBody.paymentId);
        assert.equal(paidBody.status, "paid");
        assert.equal(paidBody.checkoutUrl, null);
        assert.equal(paidBody.paidAt, "2026-06-15T12:05:00.000Z");
        assert.equal(h.fakeProvider.createSessionCalls.length, 1);
      } finally {
        await h.close();
      }
    });

    it("CA-04: corrida na inserção de idempotency_key com checkout_url NULL retorna 409 + Retry-After: 2 (nunca 500 UNIQUE)", async () => {
      let releaseFirstCall!: () => void;
      let resolveStarted!: () => void;
      const providerStarted = new Promise<void>((resolve) => {
        resolveStarted = resolve;
      });

      const h = await createPaymentTestHarness({
        providerBehavior: {
          async onCreateCheckoutSession() {
            resolveStarted();
            await new Promise<void>((resolve) => {
              releaseFirstCall = resolve;
            });
            return {
              sessionId: "cs_test_race_winner",
              checkoutUrl:
                "https://checkout.stripe.com/c/pay/cs_test_race_winner",
            };
          },
        },
      });

      let firstPromise: Promise<{
        status: number;
        headers: Headers;
        body: unknown;
      }> | null = null;

      try {
        firstPromise = postCheckout(
          h.baseUrl,
          makeCheckoutBody(),
          "ca04-race-key"
        );
        await providerStarted;

        // Segunda requisição chega enquanto a primeira ainda não recebeu checkoutUrl da Stripe.
        const second = await postCheckout(
          h.baseUrl,
          makeCheckoutBody(),
          "ca04-race-key"
        );
        assert.equal(second.status, 409);
        assert.equal(second.headers.get("retry-after"), "2");
        assert.deepEqual(second.body, {
          error: "Payment creation in progress",
        });

        // Libera a primeira requisição e confirma sucesso normal.
        releaseFirstCall();
        const first = await firstPromise;
        firstPromise = null;
        assert.equal(first.status, 201);
        assert.equal(h.fakeProvider.createSessionCalls.length, 1);
      } finally {
        releaseFirstCall?.();
        if (firstPromise) {
          await firstPromise.catch(() => {});
        }
        await h.close();
      }
    });

    it("CA-05: replay de idempotency_key para failed (502), expired (410), partially_refunded (409) e refunded (409)", async () => {
      const h = await createPaymentTestHarness();
      try {
        const scenarios: Array<{
          key: string;
          status: "failed" | "expired" | "partially_refunded" | "refunded";
          expectedHttp: number;
        }> = [
          { key: "ca05-failed", status: "failed", expectedHttp: 502 },
          { key: "ca05-expired", status: "expired", expectedHttp: 410 },
          {
            key: "ca05-partial",
            status: "partially_refunded",
            expectedHttp: 409,
          },
          { key: "ca05-refunded", status: "refunded", expectedHttp: 409 },
        ];

        for (const s of scenarios) {
          const created = await postCheckout(
            h.baseUrl,
            makeCheckoutBody(),
            s.key
          );
          assert.equal(created.status, 201);
          const paymentId = (created.body as CheckoutResponseBody).paymentId;

          if (s.status === "failed") {
            h.db
              .prepare(
                "UPDATE payments SET status = 'failed', failure_reason = 'async_payment_failed' WHERE id = ?"
              )
              .run(paymentId);
          } else if (s.status === "expired") {
            h.db
              .prepare("UPDATE payments SET status = 'expired' WHERE id = ?")
              .run(paymentId);
          } else if (s.status === "partially_refunded") {
            h.db
              .prepare(
                "UPDATE payments SET status = 'partially_refunded', paid_at = ?, refunded_amount_cents = 1000 WHERE id = ?"
              )
              .run("2026-06-15T12:05:00.000Z", paymentId);
          } else {
            h.db
              .prepare(
                "UPDATE payments SET status = 'refunded', paid_at = ?, refunded_amount_cents = 5000 WHERE id = ?"
              )
              .run("2026-06-15T12:05:00.000Z", paymentId);
          }

          const replay = await postCheckout(
            h.baseUrl,
            makeCheckoutBody(),
            s.key
          );
          assert.equal(
            replay.status,
            s.expectedHttp,
            `Expected ${s.expectedHttp} for status=${s.status}`
          );
          const errBody = replay.body as Record<string, unknown>;
          assert.equal(typeof errBody.error, "string");
          assert.equal("checkoutUrl" in errBody, false);
        }

        // Nenhum replay criou nova sessão na Stripe.
        assert.equal(h.fakeProvider.createSessionCalls.length, scenarios.length);
      } finally {
        await h.close();
      }
    });

    it("CA-06: mesma idempotency_key com payload divergente retorna 422; sem Idempotency-Key grava ambos NULL sem violar CHECK", async () => {
      const h = await createPaymentTestHarness();
      try {
        const first = await postCheckout(
          h.baseUrl,
          makeCheckoutBody({
            serviceIds: ["corte"],
            couponCode: "PROMO10",
            customerEmail: "joao@example.com",
          }),
          "ca06-hash-key"
        );
        assert.equal(first.status, 201);

        // Divergência em serviceIds -> 422
        const diffService = await postCheckout(
          h.baseUrl,
          makeCheckoutBody({
            serviceIds: ["manutencao"],
            couponCode: "PROMO10",
            customerEmail: "joao@example.com",
          }),
          "ca06-hash-key"
        );
        assert.equal(diffService.status, 422);

        // Divergência em couponCode -> 422
        const diffCoupon = await postCheckout(
          h.baseUrl,
          makeCheckoutBody({
            serviceIds: ["corte"],
            couponCode: "OUTRO",
            customerEmail: "joao@example.com",
          }),
          "ca06-hash-key"
        );
        assert.equal(diffCoupon.status, 422);

        // Divergência em customerEmail -> 422
        const diffEmail = await postCheckout(
          h.baseUrl,
          makeCheckoutBody({
            serviceIds: ["corte"],
            couponCode: "PROMO10",
            customerEmail: "outro@example.com",
          }),
          "ca06-hash-key"
        );
        assert.equal(diffEmail.status, 422);

        // Alterações cosméticas (customerName/customerPhone) e ordem de serviceIds preservam o hash canônico -> replay 200.
        const multiFirst = await postCheckout(
          h.baseUrl,
          makeCheckoutBody({
            serviceIds: ["corte", "manutencao"],
            customerName: "João Silva",
            customerPhone: "24999991234",
          }),
          "ca06-canonical-hash"
        );
        assert.equal(multiFirst.status, 201);
        const multiReplay = await postCheckout(
          h.baseUrl,
          makeCheckoutBody({
            serviceIds: ["manutencao", "corte"],
            customerName: "João da Silva Jr",
            customerPhone: "(24) 98888-7777",
          }),
          "ca06-canonical-hash"
        );
        assert.equal(multiReplay.status, 200);
        assert.equal(
          (multiReplay.body as CheckoutResponseBody).paymentId,
          (multiFirst.body as CheckoutResponseBody).paymentId
        );

        // Idempotency-Key inválida (vazia ou > 255 chars) -> 400
        const emptyKey = await postCheckout(
          h.baseUrl,
          makeCheckoutBody(),
          "   "
        );
        assert.equal(emptyKey.status, 400);

        const longKey = await postCheckout(
          h.baseUrl,
          makeCheckoutBody(),
          "k".repeat(256)
        );
        assert.equal(longKey.status, 400);

        // Sem header Idempotency-Key: grava idempotency_key=NULL e request_hash=NULL em duas requisições distintas.
        const noKey1 = await postCheckout(h.baseUrl, makeCheckoutBody());
        const noKey2 = await postCheckout(h.baseUrl, makeCheckoutBody());
        assert.equal(noKey1.status, 201);
        assert.equal(noKey2.status, 201);

        const id1 = (noKey1.body as CheckoutResponseBody).paymentId;
        const id2 = (noKey2.body as CheckoutResponseBody).paymentId;
        assert.notEqual(id1, id2);

        const p1 = h.paymentRepository.findById(id1);
        const p2 = h.paymentRepository.findById(id2);
        assert.equal(p1?.idempotencyKey, null);
        assert.equal(p1?.requestHash, null);
        assert.equal(p2?.idempotencyKey, null);
        assert.equal(p2?.requestHash, null);
      } finally {
        await h.close();
      }
    });

    it("CA-07: cupom 100% (final === 0) cria pagamento gratuito (is_free=1, status=paid, stripe_*=null) sem chamar provider", async () => {
      const h = await createPaymentTestHarness({
        initialNow: "2026-06-15T14:00:00.000Z",
        discountResolver: ({ couponCode, originalAmountCents }) =>
          couponCode === "FREE100"
            ? { couponId: null, discountCents: originalAmountCents }
            : { couponId: null, discountCents: 0 },
      });

      try {
        const res = await postCheckout(
          h.baseUrl,
          makeCheckoutBody({ serviceIds: ["corte"], couponCode: "FREE100" }),
          "ca07-free-100"
        );

        assert.equal(res.status, 201);
        const body = res.body as CheckoutResponseBody;
        assert.equal(body.status, "paid");
        assert.equal(body.isFree, true);
        assert.equal(body.originalAmountCents, 5000);
        assert.equal(body.discountCents, 5000);
        assert.equal(body.finalAmountCents, 0);
        assert.equal(body.checkoutUrl, null);
        assert.equal(body.expiresAt, null);
        assert.equal(body.paidAt, "2026-06-15T14:00:00.000Z");
        assert.equal(h.fakeProvider.createSessionCalls.length, 0);

        const saved = h.paymentRepository.findById(body.paymentId);
        assert.equal(saved?.isFree, true);
        assert.equal(saved?.stripeSessionId, null);
        assert.equal(saved?.stripePaymentIntentId, null);
        assert.equal(saved?.checkoutUrl, null);

        // Replay idempotente do pagamento gratuito retorna 200 sem duplicar.
        const replay = await postCheckout(
          h.baseUrl,
          makeCheckoutBody({ serviceIds: ["corte"], couponCode: "FREE100" }),
          "ca07-free-100"
        );
        assert.equal(replay.status, 200);
        assert.deepEqual(replay.body, body);

        // Mesmo Idempotency-Key de pagamento gratuito com payload divergente -> 422.
        const replayMismatch = await postCheckout(
          h.baseUrl,
          makeCheckoutBody({
            serviceIds: ["manutencao"],
            couponCode: "FREE100",
          }),
          "ca07-free-100"
        );
        assert.equal(replayMismatch.status, 422);
      } finally {
        await h.close();
      }
    });

    it("CA-08: valor final na faixa inválida (0 < final < STRIPE_MIN_AMOUNT_CENTS) retorna 422; limite exato aceita 201", async () => {
      const h = await createPaymentTestHarness({
        discountResolver: ({ couponCode, originalAmountCents }) => {
          if (couponCode === "BELOW_UPPER") {
            return {
              couponId: null,
              discountCents: originalAmountCents - (STRIPE_MIN_AMOUNT_CENTS - 1),
            };
          }
          if (couponCode === "BELOW_LOWER") {
            return {
              couponId: null,
              discountCents: originalAmountCents - 1,
            };
          }
          if (couponCode === "EXACT_MIN") {
            return {
              couponId: null,
              discountCents: originalAmountCents - STRIPE_MIN_AMOUNT_CENTS,
            };
          }
          return { couponId: null, discountCents: 0 };
        },
      });

      try {
        const res49 = await postCheckout(
          h.baseUrl,
          makeCheckoutBody({ serviceIds: ["corte"], couponCode: "BELOW_UPPER" }),
          "ca08-below-upper"
        );
        assert.equal(res49.status, 422);

        const res1 = await postCheckout(
          h.baseUrl,
          makeCheckoutBody({ serviceIds: ["corte"], couponCode: "BELOW_LOWER" }),
          "ca08-below-lower"
        );
        assert.equal(res1.status, 422);
        assert.equal(h.fakeProvider.createSessionCalls.length, 0);

        const countBeforeValid = h.db
          .prepare("SELECT COUNT(*) AS total FROM payments")
          .get() as { total: number };
        assert.equal(countBeforeValid.total, 0);

        // Limite exato STRIPE_MIN_AMOUNT_CENTS (50 centavos) é aceito -> 201.
        const res50 = await postCheckout(
          h.baseUrl,
          makeCheckoutBody({ serviceIds: ["corte"], couponCode: "EXACT_MIN" }),
          "ca08-exact-min"
        );
        assert.equal(res50.status, 201);
        assert.equal(
          (res50.body as CheckoutResponseBody).finalAmountCents,
          STRIPE_MIN_AMOUNT_CENTS
        );
        assert.equal(h.fakeProvider.createSessionCalls.length, 1);
      } finally {
        await h.close();
      }
    });

    it("CA-09: falha do provider marca failed + stripe_session_creation_failed (502 em unavailable; 500 + [ALERT] em invalid_request)", async () => {
      const h = await createPaymentTestHarness();
      try {
        // 1) unavailable -> 502
        h.fakeProvider.setBehavior({
          async onCreateCheckoutSession() {
            throw new PaymentProviderError("unavailable", "Stripe timeout");
          },
        });

        const res502 = await postCheckout(
          h.baseUrl,
          makeCheckoutBody(),
          "ca09-unavailable"
        );
        assert.equal(res502.status, 502);

        const failed502 = h.db
          .prepare(
            "SELECT status, failure_reason FROM payments WHERE idempotency_key = ?"
          )
          .get("ca09-unavailable") as {
          status: string;
          failure_reason: string | null;
        };
        assert.equal(failed502.status, "failed");
        assert.equal(
          failed502.failure_reason,
          "stripe_session_creation_failed"
        );

        // 2) invalid_request -> 500 + log [ALERT]
        h.fakeProvider.setBehavior({
          async onCreateCheckoutSession() {
            throw new PaymentProviderError(
              "invalid_request",
              "Invalid expires_at parameter"
            );
          },
        });

        const { result: res500, errors } = await captureConsoleErrors(() =>
          postCheckout(h.baseUrl, makeCheckoutBody(), "ca09-invalid-request")
        );
        assert.equal(res500.status, 500);
        assert.ok(
          errors.some((line) => line.includes("[ALERT]")),
          "Expected [ALERT] log on invalid_request"
        );

        const failed500 = h.db
          .prepare(
            "SELECT status, failure_reason FROM payments WHERE idempotency_key = ?"
          )
          .get("ca09-invalid-request") as {
          status: string;
          failure_reason: string | null;
        };
        assert.equal(failed500.status, "failed");
        assert.equal(
          failed500.failure_reason,
          "stripe_session_creation_failed"
        );
      } finally {
        await h.close();
      }
    });
  });

  describe("Webhooks, Transação Atômica & Anomalias (Bloco 7 #10–#25)", () => {
    it("CA-10: middleware express.raw preserva Buffer intacto em POST /payments/webhook mesmo com express.json global ativo", async () => {
      const h = await createPaymentTestHarness();
      try {
        // Payload com espaçamento não-canônico para provar que os bytes originais chegam intactos ao provider.
        const rawPayload =
          '{  "type": "ignored", "rawType": "ping.custom", "eventId": "evt_raw_10", "livemode": false, "created": 1750000000  }';

        const res = await postWebhook(
          h.baseUrl,
          rawPayload,
          "t=1750000000,v1=valid_sig"
        );
        assert.equal(res.status, 200);
        assert.deepEqual(res.body, { received: true });

        assert.equal(h.fakeProvider.webhookCalls.length, 1);
        const captured = h.fakeProvider.webhookCalls[0];
        assert.ok(captured);
        assert.ok(Buffer.isBuffer(captured.rawBody));
        assert.equal(captured.rawBody.toString("utf8"), rawPayload);
        assert.equal(captured.signature, "t=1750000000,v1=valid_sig");

        // Confirma que express.json global continua funcionando nas rotas JSON normais.
        const checkoutRes = await postCheckout(
          h.baseUrl,
          makeCheckoutBody(),
          "ca10-json-ok"
        );
        assert.equal(checkoutRes.status, 201);
      } finally {
        await h.close();
      }
    });

    it("CA-11: assinatura inválida ou ausente retorna 400 sem tocar em webhook_events ou payments", async () => {
      const h = await createPaymentTestHarness({
        providerBehavior: {
          onConstructWebhookEvent() {
            throw new PaymentProviderError(
              "invalid_signature",
              "Signature verification failed"
            );
          },
        },
      });
      try {
        const created = await postCheckout(
          h.baseUrl,
          makeCheckoutBody(),
          "ca11-payment"
        );
        const paymentId = (created.body as CheckoutResponseBody).paymentId;

        // 1) Sem header stripe-signature -> 400 (nem chega a chamar provider)
        const missingSig = await postWebhook(h.baseUrl, {
          type: "checkout.session.completed",
          eventId: "evt_ca11_missing",
          livemode: false,
          created: 1750000000,
          sessionId: "cs_test_1",
          paymentIdFromMetadata: paymentId,
          paymentStatus: "paid",
          amountTotalCents: 5000,
          currency: "brl",
          paymentIntentId: "pi_ca11_1",
        });
        assert.equal(missingSig.status, 400);
        assert.equal(h.fakeProvider.webhookCalls.length, 0);

        // 2) Com assinatura inválida -> 400
        const invalidSig = await postWebhook(
          h.baseUrl,
          {
            type: "checkout.session.completed",
            eventId: "evt_ca11_invalid",
            livemode: false,
            created: 1750000000,
            sessionId: "cs_test_1",
            paymentIdFromMetadata: paymentId,
            paymentStatus: "paid",
            amountTotalCents: 5000,
            currency: "brl",
            paymentIntentId: "pi_ca11_1",
          },
          "t=1,v1=bad_signature"
        );
        assert.equal(invalidSig.status, 400);
        assert.equal(h.fakeProvider.webhookCalls.length, 1);

        // Banco intocado: 0 eventos e pagamento continua pending.
        const eventCount = h.db
          .prepare("SELECT COUNT(*) AS total FROM webhook_events")
          .get() as { total: number };
        assert.equal(eventCount.total, 0);
        assert.equal(h.paymentRepository.findById(paymentId)?.status, "pending");
      } finally {
        await h.close();
      }
    });

    it("CA-12: livemode incompatível emite [ALERT], não toca no banco e retorna 400", async () => {
      const h = await createPaymentTestHarness({
        config: { expectedLivemode: false },
      });
      try {
        const created = await postCheckout(
          h.baseUrl,
          makeCheckoutBody(),
          "ca12-payment"
        );
        const paymentId = (created.body as CheckoutResponseBody).paymentId;

        const { result: res, errors } = await captureConsoleErrors(() =>
          postWebhook(
            h.baseUrl,
            {
              type: "checkout.session.completed",
              eventId: "evt_ca12_live_in_test",
              livemode: true,
              created: 1750000000,
              sessionId: "cs_test_1",
              paymentIdFromMetadata: paymentId,
              paymentStatus: "paid",
              amountTotalCents: 5000,
              currency: "brl",
              paymentIntentId: "pi_ca12_1",
            },
            "sig_ok"
          )
        );

        assert.equal(res.status, 400);
        assert.ok(
          errors.some((line) => line.includes("[ALERT]")),
          "Expected [ALERT] log on livemode mismatch"
        );

        const eventCount = h.db
          .prepare("SELECT COUNT(*) AS total FROM webhook_events")
          .get() as { total: number };
        assert.equal(eventCount.total, 0);
        assert.equal(h.paymentRepository.findById(paymentId)?.status, "pending");
      } finally {
        await h.close();
      }
    });

    it("CA-13: completed (paid) e async_payment_succeeded -> paid; completed (unpaid) mantém pending; completed (no_payment_required) em is_free=0 marca amount_mismatch", async () => {
      const h = await createPaymentTestHarness();
      try {
        // 1) completed (paid) -> pending -> paid + stripePaymentIntentId
        const p1 = (
          await postCheckout(h.baseUrl, makeCheckoutBody(), "ca13-paid")
        ).body as CheckoutResponseBody;
        const r1 = await postWebhook(
          h.baseUrl,
          {
            type: "checkout.session.completed",
            eventId: "evt_ca13_paid",
            livemode: false,
            created: 1750000100,
            sessionId: "cs_test_1",
            paymentIdFromMetadata: p1.paymentId,
            paymentStatus: "paid",
            amountTotalCents: 5000,
            currency: "brl",
            paymentIntentId: "pi_ca13_1",
          },
          "sig_ok"
        );
        assert.equal(r1.status, 200);
        const saved1 = h.paymentRepository.findById(p1.paymentId);
        assert.equal(saved1?.status, "paid");
        assert.equal(saved1?.stripePaymentIntentId, "pi_ca13_1");
        assert.ok(saved1?.paidAt !== null);
        assert.equal(
          getWebhookEventRow(h.db, "evt_ca13_paid")?.outcome,
          "applied"
        );

        // 2) completed (unpaid) mantém pending; depois async_payment_succeeded -> paid
        const p2 = (
          await postCheckout(h.baseUrl, makeCheckoutBody(), "ca13-async")
        ).body as CheckoutResponseBody;
        const r2Unpaid = await postWebhook(
          h.baseUrl,
          {
            type: "checkout.session.completed",
            eventId: "evt_ca13_unpaid",
            livemode: false,
            created: 1750000200,
            sessionId: "cs_test_2",
            paymentIdFromMetadata: p2.paymentId,
            paymentStatus: "unpaid",
            amountTotalCents: 5000,
            currency: "brl",
            paymentIntentId: "pi_ca13_2",
          },
          "sig_ok"
        );
        assert.equal(r2Unpaid.status, 200);
        assert.equal(
          h.paymentRepository.findById(p2.paymentId)?.status,
          "pending"
        );
        assert.equal(
          getWebhookEventRow(h.db, "evt_ca13_unpaid")?.outcome,
          "ignored"
        );

        const r2Succeeded = await postWebhook(
          h.baseUrl,
          {
            type: "checkout.session.async_payment_succeeded",
            eventId: "evt_ca13_async_ok",
            livemode: false,
            created: 1750000300,
            sessionId: "cs_test_2",
            paymentIdFromMetadata: p2.paymentId,
            amountTotalCents: 5000,
            currency: "brl",
            paymentIntentId: "pi_ca13_2",
          },
          "sig_ok"
        );
        assert.equal(r2Succeeded.status, 200);
        const saved2 = h.paymentRepository.findById(p2.paymentId);
        assert.equal(saved2?.status, "paid");
        assert.equal(saved2?.stripePaymentIntentId, "pi_ca13_2");
        assert.equal(
          getWebhookEventRow(h.db, "evt_ca13_async_ok")?.outcome,
          "applied"
        );

        // 3) completed (no_payment_required) em is_free=0 -> ignored + needs_review=1 (amount_mismatch)
        const p3 = (
          await postCheckout(h.baseUrl, makeCheckoutBody(), "ca13-npr")
        ).body as CheckoutResponseBody;
        const { result: r3, errors } = await captureConsoleErrors(() =>
          postWebhook(
            h.baseUrl,
            {
              type: "checkout.session.completed",
              eventId: "evt_ca13_npr",
              livemode: false,
              created: 1750000400,
              sessionId: "cs_test_3",
              paymentIdFromMetadata: p3.paymentId,
              paymentStatus: "no_payment_required",
              amountTotalCents: 0,
              currency: "brl",
              paymentIntentId: null,
            },
            "sig_ok"
          )
        );
        assert.equal(r3.status, 200);
        assert.ok(errors.some((l) => l.includes("[ALERT]")));
        const saved3 = h.paymentRepository.findById(p3.paymentId);
        assert.equal(saved3?.status, "pending");
        assert.equal(saved3?.needsReview, true);
        assert.equal(saved3?.reviewReason, "amount_mismatch");
        assert.equal(
          getWebhookEventRow(h.db, "evt_ca13_npr")?.outcome,
          "ignored"
        );
      } finally {
        await h.close();
      }
    });

    it("CA-14: async_payment_failed e expired transitam a partir de pending; expired após async_payment_failed preserva failed", async () => {
      const h = await createPaymentTestHarness();
      try {
        // 1) pending -> expired
        const pExp = (
          await postCheckout(h.baseUrl, makeCheckoutBody(), "ca14-exp")
        ).body as CheckoutResponseBody;
        const rExp = await postWebhook(
          h.baseUrl,
          {
            type: "checkout.session.expired",
            eventId: "evt_ca14_exp",
            livemode: false,
            created: 1750000100,
            sessionId: "cs_test_1",
            paymentIdFromMetadata: pExp.paymentId,
          },
          "sig_ok"
        );
        assert.equal(rExp.status, 200);
        assert.equal(
          h.paymentRepository.findById(pExp.paymentId)?.status,
          "expired"
        );
        assert.equal(
          getWebhookEventRow(h.db, "evt_ca14_exp")?.outcome,
          "applied"
        );

        // 2) pending -> async_payment_failed -> expired (deve preservar failed)
        const pFail = (
          await postCheckout(h.baseUrl, makeCheckoutBody(), "ca14-fail")
        ).body as CheckoutResponseBody;
        const rFail = await postWebhook(
          h.baseUrl,
          {
            type: "checkout.session.async_payment_failed",
            eventId: "evt_ca14_fail",
            livemode: false,
            created: 1750000200,
            sessionId: "cs_test_2",
            paymentIdFromMetadata: pFail.paymentId,
          },
          "sig_ok"
        );
        assert.equal(rFail.status, 200);
        const afterFail = h.paymentRepository.findById(pFail.paymentId);
        assert.equal(afterFail?.status, "failed");
        assert.equal(afterFail?.failureReason, "async_payment_failed");

        const rExpAfterFail = await postWebhook(
          h.baseUrl,
          {
            type: "checkout.session.expired",
            eventId: "evt_ca14_exp_after_fail",
            livemode: false,
            created: 1750000300,
            sessionId: "cs_test_2",
            paymentIdFromMetadata: pFail.paymentId,
          },
          "sig_ok"
        );
        assert.equal(rExpAfterFail.status, 200);
        assert.equal(
          h.paymentRepository.findById(pFail.paymentId)?.status,
          "failed"
        );
        assert.equal(
          getWebhookEventRow(h.db, "evt_ca14_exp_after_fail")?.outcome,
          "ignored"
        );
      } finally {
        await h.close();
      }
    });

    it("CA-15: reentrega com mesmo eventId retorna 200 (duplicate) sem reprocessar", async () => {
      const h = await createPaymentTestHarness({
        initialNow: "2026-06-15T12:00:00.000Z",
      });
      try {
        const p = (
          await postCheckout(h.baseUrl, makeCheckoutBody(), "ca15-dedup")
        ).body as CheckoutResponseBody;

        const event: NormalizedWebhookEvent = {
          type: "checkout.session.completed",
          eventId: "evt_ca15_dup",
          livemode: false,
          created: 1750000100,
          sessionId: "cs_test_1",
          paymentIdFromMetadata: p.paymentId,
          paymentStatus: "paid",
          amountTotalCents: 5000,
          currency: "brl",
          paymentIntentId: "pi_ca15_1",
        };

        const first = await postWebhook(h.baseUrl, event, "sig_ok");
        assert.equal(first.status, 200);
        const paidAtFirst = h.paymentRepository.findById(p.paymentId)?.paidAt;

        // Avança o relógio e reenvia o mesmo eventId: não deve alterar paid_at nem duplicar webhook_events.
        h.setNow("2026-06-15T12:10:00.000Z");
        const second = await postWebhook(h.baseUrl, event, "sig_ok");
        assert.equal(second.status, 200);
        assert.deepEqual(second.body, { received: true });
        assert.equal(
          h.paymentRepository.findById(p.paymentId)?.paidAt,
          paidAtFirst
        );

        const count = h.db
          .prepare(
            "SELECT COUNT(*) AS total FROM webhook_events WHERE stripe_event_id = ?"
          )
          .get("evt_ca15_dup") as { total: number };
        assert.equal(count.total, 1);
      } finally {
        await h.close();
      }
    });

    it("CA-16: atomicidade (rollback) — falha no UPDATE payments retorna 500 e não grava eventId em webhook_events", async () => {
      const h = await createPaymentTestHarness();
      try {
        const p = (
          await postCheckout(h.baseUrl, makeCheckoutBody(), "ca16-rollback")
        ).body as CheckoutResponseBody;

        // Injeta falha determinística em qualquer UPDATE na tabela payments.
        h.db.exec(`
          CREATE TRIGGER fail_payments_update
          BEFORE UPDATE ON payments
          BEGIN
            SELECT RAISE(ABORT, 'injected_update_failure');
          END;
        `);

        const event: NormalizedWebhookEvent = {
          type: "checkout.session.completed",
          eventId: "evt_ca16_atomic",
          livemode: false,
          created: 1750000100,
          sessionId: "cs_test_1",
          paymentIdFromMetadata: p.paymentId,
          paymentStatus: "paid",
          amountTotalCents: 5000,
          currency: "brl",
          paymentIntentId: "pi_ca16_1",
        };

        const { result: failedRes } = await captureConsoleErrors(() =>
          postWebhook(h.baseUrl, event, "sig_ok")
        );
        assert.equal(failedRes.status, 500);
        assert.equal(getWebhookEventRow(h.db, "evt_ca16_atomic"), null);
        assert.equal(
          h.paymentRepository.findById(p.paymentId)?.status,
          "pending"
        );

        // Remove o trigger: reentrega da Stripe agora aplica com sucesso.
        h.db.exec("DROP TRIGGER fail_payments_update;");
        const retried = await postWebhook(h.baseUrl, event, "sig_ok");
        assert.equal(retried.status, 200);
        assert.equal(h.paymentRepository.findById(p.paymentId)?.status, "paid");
        assert.equal(
          getWebhookEventRow(h.db, "evt_ca16_atomic")?.outcome,
          "applied"
        );
      } finally {
        await h.close();
      }
    });

    it("CA-17: transição inválida (expired após paid) grava outcome=ignored e retorna 200 preservando paid", async () => {
      const h = await createPaymentTestHarness();
      try {
        const p = (
          await postCheckout(h.baseUrl, makeCheckoutBody(), "ca17-invalid-tr")
        ).body as CheckoutResponseBody;

        await postWebhook(
          h.baseUrl,
          {
            type: "checkout.session.completed",
            eventId: "evt_ca17_paid",
            livemode: false,
            created: 1750000100,
            sessionId: "cs_test_1",
            paymentIdFromMetadata: p.paymentId,
            paymentStatus: "paid",
            amountTotalCents: 5000,
            currency: "brl",
            paymentIntentId: "pi_ca17_1",
          },
          "sig_ok"
        );

        const resExp = await postWebhook(
          h.baseUrl,
          {
            type: "checkout.session.expired",
            eventId: "evt_ca17_exp_late",
            livemode: false,
            created: 1750000200,
            sessionId: "cs_test_1",
            paymentIdFromMetadata: p.paymentId,
          },
          "sig_ok"
        );

        assert.equal(resExp.status, 200);
        assert.equal(h.paymentRepository.findById(p.paymentId)?.status, "paid");
        const ev = getWebhookEventRow(h.db, "evt_ca17_exp_late");
        assert.equal(ev?.outcome, "ignored");
        assert.equal(ev?.payment_id, p.paymentId);
      } finally {
        await h.close();
      }
    });

    it("CA-18: pagamento não encontrado (charge.refunded avulso) grava outcome=ignored (payment_id=null) e retorna 200", async () => {
      const h = await createPaymentTestHarness();
      try {
        const res = await postWebhook(
          h.baseUrl,
          {
            type: "charge.refunded",
            eventId: "evt_ca18_orphan",
            livemode: false,
            created: 1750000100,
            paymentIntentId: "pi_inexistente",
            paymentIdFromMetadata: null,
            chargeAmountCents: 5000,
            amountRefundedCents: 5000,
            refunded: true,
          },
          "sig_ok"
        );

        assert.equal(res.status, 200);
        const ev = getWebhookEventRow(h.db, "evt_ca18_orphan");
        assert.equal(ev?.outcome, "ignored");
        assert.equal(ev?.payment_id, null);
      } finally {
        await h.close();
      }
    });

    it("CA-19: evento desconhecido retorna 200 (outcome=ignored, payment_id=null) sem efeito em payments", async () => {
      const h = await createPaymentTestHarness();
      try {
        const p = (
          await postCheckout(h.baseUrl, makeCheckoutBody(), "ca19-unknown")
        ).body as CheckoutResponseBody;

        const res = await postWebhook(
          h.baseUrl,
          {
            type: "ignored",
            rawType: "customer.updated",
            eventId: "evt_ca19_unknown",
            livemode: false,
            created: 1750000100,
          },
          "sig_ok"
        );

        assert.equal(res.status, 200);
        const ev = getWebhookEventRow(h.db, "evt_ca19_unknown");
        assert.equal(ev?.outcome, "ignored");
        assert.equal(ev?.type, "customer.updated");
        assert.equal(ev?.payment_id, null);
        assert.equal(
          h.paymentRepository.findById(p.paymentId)?.status,
          "pending"
        );
      } finally {
        await h.close();
      }
    });

    it("CA-20: webhook para pagamento is_free=1 grava ignored, marca needs_review=1 (free_payment_received_webhook) e retorna 200", async () => {
      const h = await createPaymentTestHarness({
        discountResolver: ({ originalAmountCents }) => ({
          couponId: null,
          discountCents: originalAmountCents,
        }),
      });
      try {
        const free = (
          await postCheckout(
            h.baseUrl,
            makeCheckoutBody({ couponCode: "FREE100" }),
            "ca20-free"
          )
        ).body as CheckoutResponseBody;

        const { result: res, errors } = await captureConsoleErrors(() =>
          postWebhook(
            h.baseUrl,
            {
              type: "checkout.session.completed",
              eventId: "evt_ca20_free_webhook",
              livemode: false,
              created: 1750000100,
              sessionId: "cs_unexpected",
              paymentIdFromMetadata: free.paymentId,
              paymentStatus: "paid",
              amountTotalCents: 0,
              currency: "brl",
              paymentIntentId: null,
            },
            "sig_ok"
          )
        );

        assert.equal(res.status, 200);
        assert.ok(errors.some((l) => l.includes("[ALERT]")));

        const saved = h.paymentRepository.findById(free.paymentId);
        assert.equal(saved?.status, "paid");
        assert.equal(saved?.isFree, true);
        assert.equal(saved?.needsReview, true);
        assert.equal(saved?.reviewReason, "free_payment_received_webhook");
        assert.equal(
          getWebhookEventRow(h.db, "evt_ca20_free_webhook")?.outcome,
          "ignored"
        );
      } finally {
        await h.close();
      }
    });

    it("CA-21: charge.refunded antes de paid retorna 500 (retry sem gravar evento) quando needs_review=0 e 200 (ignored) quando needs_review=1", async () => {
      const h = await createPaymentTestHarness();
      try {
        // 1) pending com needs_review=0 -> 500 retry sem gravar evento
        const pPending = (
          await postCheckout(h.baseUrl, makeCheckoutBody(), "ca21-pending")
        ).body as CheckoutResponseBody;

        const resRetryPending = await postWebhook(
          h.baseUrl,
          {
            type: "charge.refunded",
            eventId: "evt_ca21_retry_pending",
            livemode: false,
            created: 1750000100,
            paymentIntentId: "pi_ca21_1",
            paymentIdFromMetadata: pPending.paymentId,
            chargeAmountCents: 5000,
            amountRefundedCents: 5000,
            refunded: true,
          },
          "sig_ok"
        );
        assert.equal(resRetryPending.status, 500);
        assert.equal(getWebhookEventRow(h.db, "evt_ca21_retry_pending"), null);

        // 2) expired com needs_review=0 e stripe_payment_intent_id=NULL -> 500 retry sem gravar evento
        const pExpired = (
          await postCheckout(h.baseUrl, makeCheckoutBody(), "ca21-expired")
        ).body as CheckoutResponseBody;
        h.db
          .prepare("UPDATE payments SET status = 'expired' WHERE id = ?")
          .run(pExpired.paymentId);

        const resRetryExpired = await postWebhook(
          h.baseUrl,
          {
            type: "charge.refunded",
            eventId: "evt_ca21_retry_expired",
            livemode: false,
            created: 1750000150,
            paymentIntentId: "pi_ca21_2",
            paymentIdFromMetadata: pExpired.paymentId,
            chargeAmountCents: 5000,
            amountRefundedCents: 5000,
            refunded: true,
          },
          "sig_ok"
        );
        assert.equal(resRetryExpired.status, 500);
        assert.equal(getWebhookEventRow(h.db, "evt_ca21_retry_expired"), null);

        // 3) needs_review=1 em pending, expired e failed -> 200 ignored (sem loop infinito)
        for (const status of ["pending", "expired", "failed"] as const) {
          const p = (
            await postCheckout(
              h.baseUrl,
              makeCheckoutBody(),
              `ca21-review-${status}`
            )
          ).body as CheckoutResponseBody;
          h.db
            .prepare(
              "UPDATE payments SET status = ?, needs_review = 1, review_reason = 'amount_mismatch' WHERE id = ?"
            )
            .run(status, p.paymentId);

          const evtId = `evt_ca21_ignored_${status}`;
          const { result: res, errors } = await captureConsoleErrors(() =>
            postWebhook(
              h.baseUrl,
              {
                type: "charge.refunded",
                eventId: evtId,
                livemode: false,
                created: 1750000200,
                paymentIntentId: `pi_${status}`,
                paymentIdFromMetadata: p.paymentId,
                chargeAmountCents: 5000,
                amountRefundedCents: 5000,
                refunded: true,
              },
              "sig_ok"
            )
          );
          assert.equal(res.status, 200);
          assert.ok(errors.some((l) => l.includes("[ALERT]")));
          assert.equal(getWebhookEventRow(h.db, evtId)?.outcome, "ignored");
        }
      } finally {
        await h.close();
      }
    });

    it("CA-22: reembolso parcial -> parcial fora de ordem (MAX) -> total transita paid -> partially_refunded -> refunded", async () => {
      const h = await createPaymentTestHarness();
      try {
        const p = (
          await postCheckout(h.baseUrl, makeCheckoutBody(), "ca22-refunds")
        ).body as CheckoutResponseBody;

        await postWebhook(
          h.baseUrl,
          {
            type: "checkout.session.completed",
            eventId: "evt_ca22_paid",
            livemode: false,
            created: 1750000100,
            sessionId: "cs_test_1",
            paymentIdFromMetadata: p.paymentId,
            paymentStatus: "paid",
            amountTotalCents: 5000,
            currency: "brl",
            paymentIntentId: "pi_ca22_1",
          },
          "sig_ok"
        );

        // Parcial 1: R$ 20,00 (2000) -> partially_refunded
        const r1 = await postWebhook(
          h.baseUrl,
          {
            type: "charge.refunded",
            eventId: "evt_ca22_ref_2000",
            livemode: false,
            created: 1750000200,
            paymentIntentId: "pi_ca22_1",
            paymentIdFromMetadata: p.paymentId,
            chargeAmountCents: 5000,
            amountRefundedCents: 2000,
            refunded: false,
          },
          "sig_ok"
        );
        assert.equal(r1.status, 200);
        let saved = h.paymentRepository.findById(p.paymentId);
        assert.equal(saved?.status, "partially_refunded");
        assert.equal(saved?.refundedAmountCents, 2000);

        // Parcial 2 fora de ordem (valor menor: R$ 10,00) -> mantém MAX = 2000
        const r2 = await postWebhook(
          h.baseUrl,
          {
            type: "charge.refunded",
            eventId: "evt_ca22_ref_1000_ooo",
            livemode: false,
            created: 1750000150,
            paymentIntentId: "pi_ca22_1",
            paymentIdFromMetadata: p.paymentId,
            chargeAmountCents: 5000,
            amountRefundedCents: 1000,
            refunded: false,
          },
          "sig_ok"
        );
        assert.equal(r2.status, 200);
        saved = h.paymentRepository.findById(p.paymentId);
        assert.equal(saved?.status, "partially_refunded");
        assert.equal(saved?.refundedAmountCents, 2000);

        // Total: R$ 50,00 (5000) -> refunded
        const r3 = await postWebhook(
          h.baseUrl,
          {
            type: "charge.refunded",
            eventId: "evt_ca22_ref_5000",
            livemode: false,
            created: 1750000300,
            paymentIntentId: "pi_ca22_1",
            paymentIdFromMetadata: p.paymentId,
            chargeAmountCents: 5000,
            amountRefundedCents: 5000,
            refunded: true,
          },
          "sig_ok"
        );
        assert.equal(r3.status, 200);
        saved = h.paymentRepository.findById(p.paymentId);
        assert.equal(saved?.status, "refunded");
        assert.equal(saved?.refundedAmountCents, 5000);
      } finally {
        await h.close();
      }
    });

    it("CA-23: amount_refunded > final_amount_cents limita ao total e marca needs_review=1 (refund_exceeds_amount)", async () => {
      const h = await createPaymentTestHarness();
      try {
        const p = (
          await postCheckout(h.baseUrl, makeCheckoutBody(), "ca23-overflow")
        ).body as CheckoutResponseBody;

        await postWebhook(
          h.baseUrl,
          {
            type: "checkout.session.completed",
            eventId: "evt_ca23_paid",
            livemode: false,
            created: 1750000100,
            sessionId: "cs_test_1",
            paymentIdFromMetadata: p.paymentId,
            paymentStatus: "paid",
            amountTotalCents: 5000,
            currency: "brl",
            paymentIntentId: "pi_ca23_1",
          },
          "sig_ok"
        );

        const { result: res, errors } = await captureConsoleErrors(() =>
          postWebhook(
            h.baseUrl,
            {
              type: "charge.refunded",
              eventId: "evt_ca23_ref_overflow",
              livemode: false,
              created: 1750000200,
              paymentIntentId: "pi_ca23_1",
              paymentIdFromMetadata: p.paymentId,
              chargeAmountCents: 5000,
              amountRefundedCents: 7500,
              refunded: true,
            },
            "sig_ok"
          )
        );
        assert.equal(res.status, 200);
        assert.ok(errors.some((l) => l.includes("[ALERT]")));

        const saved = h.paymentRepository.findById(p.paymentId);
        assert.equal(saved?.status, "refunded");
        assert.equal(saved?.refundedAmountCents, 5000);
        assert.equal(saved?.needsReview, true);
        assert.equal(saved?.reviewReason, "refund_exceeds_amount");
      } finally {
        await h.close();
      }
    });

    it("CA-24: mismatch de valor/moeda e pagamento tardio (expired/failed -> paid, limpando failure_reason) marcam needs_review preservando primeiro review_reason (COALESCE)", async () => {
      const h = await createPaymentTestHarness();
      try {
        // 1) Mismatch de valor em pending -> NÃO libera paid, marca needs_review=1 (amount_mismatch) e outcome=ignored
        const pAmountMismatch = (
          await postCheckout(h.baseUrl, makeCheckoutBody(), "ca24-amount-mis")
        ).body as CheckoutResponseBody;

        const { result: rAmountMis, errors: errAmount } =
          await captureConsoleErrors(() =>
            postWebhook(
              h.baseUrl,
              {
                type: "checkout.session.completed",
                eventId: "evt_ca24_amount_mismatch",
                livemode: false,
                created: 1750000100,
                sessionId: "cs_test_1",
                paymentIdFromMetadata: pAmountMismatch.paymentId,
                paymentStatus: "paid",
                amountTotalCents: 4900,
                currency: "brl",
                paymentIntentId: "pi_ca24_1",
              },
              "sig_ok"
            )
          );
        assert.equal(rAmountMis.status, 200);
        assert.ok(errAmount.some((l) => l.includes("[ALERT]")));
        const savedAmountMis = h.paymentRepository.findById(
          pAmountMismatch.paymentId
        );
        assert.equal(savedAmountMis?.status, "pending");
        assert.equal(savedAmountMis?.needsReview, true);
        assert.equal(savedAmountMis?.reviewReason, "amount_mismatch");
        assert.equal(
          getWebhookEventRow(h.db, "evt_ca24_amount_mismatch")?.outcome,
          "ignored"
        );

        // 2) Mismatch de moeda em pending -> NÃO libera paid, marca needs_review=1 (amount_mismatch)
        const pCurrencyMismatch = (
          await postCheckout(h.baseUrl, makeCheckoutBody(), "ca24-curr-mis")
        ).body as CheckoutResponseBody;

        const { result: rCurrMis } = await captureConsoleErrors(() =>
          postWebhook(
            h.baseUrl,
            {
              type: "checkout.session.completed",
              eventId: "evt_ca24_currency_mismatch",
              livemode: false,
              created: 1750000150,
              sessionId: "cs_test_2",
              paymentIdFromMetadata: pCurrencyMismatch.paymentId,
              paymentStatus: "paid",
              amountTotalCents: 5000,
              currency: "usd",
              paymentIntentId: "pi_ca24_2",
            },
            "sig_ok"
          )
        );
        assert.equal(rCurrMis.status, 200);
        const savedCurrMis = h.paymentRepository.findById(
          pCurrencyMismatch.paymentId
        );
        assert.equal(savedCurrMis?.status, "pending");
        assert.equal(savedCurrMis?.needsReview, true);
        assert.equal(savedCurrMis?.reviewReason, "amount_mismatch");

        // 3) Pagamento tardio: failed (com failure_reason) -> paid limpa failure_reason e marca late_payment_after_terminal_state
        const pLateFailed = (
          await postCheckout(h.baseUrl, makeCheckoutBody(), "ca24-late-fail")
        ).body as CheckoutResponseBody;
        await postWebhook(
          h.baseUrl,
          {
            type: "checkout.session.async_payment_failed",
            eventId: "evt_ca24_fail_first",
            livemode: false,
            created: 1750000100,
            sessionId: "cs_test_3",
            paymentIdFromMetadata: pLateFailed.paymentId,
          },
          "sig_ok"
        );
        assert.equal(
          h.paymentRepository.findById(pLateFailed.paymentId)?.failureReason,
          "async_payment_failed"
        );

        const { result: rLateFail } = await captureConsoleErrors(() =>
          postWebhook(
            h.baseUrl,
            {
              type: "checkout.session.async_payment_succeeded",
              eventId: "evt_ca24_late_after_fail",
              livemode: false,
              created: 1750000300,
              sessionId: "cs_test_3",
              paymentIdFromMetadata: pLateFailed.paymentId,
              amountTotalCents: 5000,
              currency: "brl",
              paymentIntentId: "pi_ca24_3",
            },
            "sig_ok"
          )
        );
        assert.equal(rLateFail.status, 200);
        const savedLateFail = h.paymentRepository.findById(
          pLateFailed.paymentId
        );
        assert.equal(savedLateFail?.status, "paid");
        assert.equal(savedLateFail?.failureReason, null);
        assert.equal(savedLateFail?.needsReview, true);
        assert.equal(
          savedLateFail?.reviewReason,
          "late_payment_after_terminal_state"
        );

        // 4) Pagamento tardio após expired -> paid (late_payment_after_terminal_state);
        //    refund overflow subsequente preserva o primeiro review_reason (COALESCE).
        const pLateExp = (
          await postCheckout(h.baseUrl, makeCheckoutBody(), "ca24-late-exp")
        ).body as CheckoutResponseBody;
        await postWebhook(
          h.baseUrl,
          {
            type: "checkout.session.expired",
            eventId: "evt_ca24_exp_first",
            livemode: false,
            created: 1750000100,
            sessionId: "cs_test_4",
            paymentIdFromMetadata: pLateExp.paymentId,
          },
          "sig_ok"
        );

        const { result: rLateExp } = await captureConsoleErrors(() =>
          postWebhook(
            h.baseUrl,
            {
              type: "checkout.session.completed",
              eventId: "evt_ca24_late_after_exp",
              livemode: false,
              created: 1750000400,
              sessionId: "cs_test_4",
              paymentIdFromMetadata: pLateExp.paymentId,
              paymentStatus: "paid",
              amountTotalCents: 5000,
              currency: "brl",
              paymentIntentId: "pi_ca24_4",
            },
            "sig_ok"
          )
        );
        assert.equal(rLateExp.status, 200);
        let savedLateExp = h.paymentRepository.findById(pLateExp.paymentId);
        assert.equal(savedLateExp?.status, "paid");
        assert.equal(savedLateExp?.needsReview, true);
        assert.equal(
          savedLateExp?.reviewReason,
          "late_payment_after_terminal_state"
        );

        await captureConsoleErrors(() =>
          postWebhook(
            h.baseUrl,
            {
              type: "charge.refunded",
              eventId: "evt_ca24_overflow_after_late",
              livemode: false,
              created: 1750000500,
              paymentIntentId: "pi_ca24_4",
              paymentIdFromMetadata: pLateExp.paymentId,
              chargeAmountCents: 5000,
              amountRefundedCents: 9999,
              refunded: true,
            },
            "sig_ok"
          )
        );
        savedLateExp = h.paymentRepository.findById(pLateExp.paymentId);
        assert.equal(savedLateExp?.status, "refunded");
        assert.equal(
          savedLateExp?.reviewReason,
          "late_payment_after_terminal_state"
        );
      } finally {
        await h.close();
      }
    });

    it("CA-25: expireStalePayments(nowIso) expira apenas pending não gratuitos vencidos (após margem de 5 min), com relógio injetado", async () => {
      const h = await createPaymentTestHarness({
        initialNow: "2026-06-15T12:00:00.000Z",
        discountResolver: ({ couponCode, originalAmountCents }) =>
          couponCode === "FREE100"
            ? { couponId: null, discountCents: originalAmountCents }
            : { couponId: null, discountCents: 0 },
      });
      try {
        // 1) pending criado às 12:00 -> expires_at = 12:30 (elegível após 12:35)
        const stale = (
          await postCheckout(h.baseUrl, makeCheckoutBody(), "ca25-stale")
        ).body as CheckoutResponseBody;

        // 2) paid criado às 12:00 -> nunca deve expirar
        const paid = (
          await postCheckout(h.baseUrl, makeCheckoutBody(), "ca25-paid")
        ).body as CheckoutResponseBody;
        await postWebhook(
          h.baseUrl,
          {
            type: "checkout.session.completed",
            eventId: "evt_ca25_paid",
            livemode: false,
            created: 1750000100,
            sessionId: "cs_test_2",
            paymentIdFromMetadata: paid.paymentId,
            paymentStatus: "paid",
            amountTotalCents: 5000,
            currency: "brl",
            paymentIntentId: "pi_ca25_2",
          },
          "sig_ok"
        );

        // 3) gratuito (is_free=1, paid) -> nunca deve expirar
        const free = (
          await postCheckout(
            h.baseUrl,
            makeCheckoutBody({ couponCode: "FREE100" }),
            "ca25-free"
          )
        ).body as CheckoutResponseBody;

        // 4) pending criado às 12:20 -> expires_at = 12:50 (ainda ativo às 12:36)
        h.setNow("2026-06-15T12:20:00.000Z");
        const fresh = (
          await postCheckout(h.baseUrl, makeCheckoutBody(), "ca25-fresh")
        ).body as CheckoutResponseBody;

        // Às 12:34 (dentro da margem de 5 min após 12:30): nenhum expira.
        assert.equal(
          h.paymentService.expireStalePayments("2026-06-15T12:34:59.000Z"),
          0
        );
        assert.equal(
          h.paymentRepository.findById(stale.paymentId)?.status,
          "pending"
        );

        // Às 12:36 (passada a margem de 5 min): apenas `stale` expira.
        assert.equal(
          h.paymentService.expireStalePayments("2026-06-15T12:36:00.000Z"),
          1
        );
        assert.equal(
          h.paymentRepository.findById(stale.paymentId)?.status,
          "expired"
        );
        assert.equal(
          h.paymentRepository.findById(fresh.paymentId)?.status,
          "pending"
        );
        assert.equal(
          h.paymentRepository.findById(paid.paymentId)?.status,
          "paid"
        );
        assert.equal(
          h.paymentRepository.findById(free.paymentId)?.status,
          "paid"
        );
      } finally {
        await h.close();
      }
    });
  });

  describe("Múltiplos Serviços, LGPD & Reembolso Admin (Bloco 7 #26–#28 + Regressões HTTP)", () => {
    it("CA-26: múltiplos serviços salvam snapshots imutáveis em payment_items, somam originalAmountCents e rejeitam array vazio, duplicados ou inexistente/inativo", async () => {
      const h = await createPaymentTestHarness();
      try {
        // 1) Sucesso com 2 serviços: corte (5000, 45min) + manutencao (4000, 30min) = 9000
        const ok = await postCheckout(
          h.baseUrl,
          makeCheckoutBody({ serviceIds: ["corte", "manutencao"] }),
          "ca26-multi-ok"
        );
        assert.equal(ok.status, 201);
        const body = ok.body as CheckoutResponseBody;
        assert.equal(body.originalAmountCents, 9000);
        assert.equal(body.finalAmountCents, 9000);
        assert.deepEqual(body.items, [
          {
            serviceId: "corte",
            serviceName: "Cortes de Cabelo",
            unitPriceCents: 5000,
            durationMinutes: 45,
          },
          {
            serviceId: "manutencao",
            serviceName: "Manutenção",
            unitPriceCents: 4000,
            durationMinutes: 30,
          },
        ]);

        // Alterar preço no catálogo depois não muta os snapshots gravados em payment_items.
        h.db.exec("UPDATE services SET price_cents = 9999 WHERE id = 'corte'");
        const saved = h.paymentRepository.findById(body.paymentId);
        assert.equal(saved?.items.length, 2);
        assert.equal(saved?.items[0]?.unitPriceCents, 5000);
        assert.equal(saved?.items[1]?.unitPriceCents, 4000);

        // 2) Array vazio -> 400
        const empty = await postCheckout(
          h.baseUrl,
          makeCheckoutBody({ serviceIds: [] }),
          "ca26-empty"
        );
        assert.equal(empty.status, 400);

        // 3) IDs duplicados -> 400
        const dup = await postCheckout(
          h.baseUrl,
          makeCheckoutBody({ serviceIds: ["corte", "corte"] }),
          "ca26-dup"
        );
        assert.equal(dup.status, 400);

        // 3b) Mais de 10 serviços -> 400
        const tooMany = await postCheckout(
          h.baseUrl,
          makeCheckoutBody({
            serviceIds: Array.from({ length: 11 }, (_, i) => `svc-${i}`),
          }),
          "ca26-too-many"
        );
        assert.equal(tooMany.status, 400);

        // 4) Um serviço inexistente na lista -> 404
        const missingOne = await postCheckout(
          h.baseUrl,
          makeCheckoutBody({ serviceIds: ["corte", "nao-existe"] }),
          "ca26-missing"
        );
        assert.equal(missingOne.status, 404);

        // 5) Um serviço inativo na lista -> 404
        h.db.exec("UPDATE services SET active = 0 WHERE id = 'braids'");
        const inactiveOne = await postCheckout(
          h.baseUrl,
          makeCheckoutBody({ serviceIds: ["corte", "braids"] }),
          "ca26-inactive"
        );
        assert.equal(inactiveOne.status, 404);
      } finally {
        await h.close();
      }
    });

    it("CA-27: GET /payments/:id devolve resumo + items sem expor PII (LGPD) e retorna 404 para ID inexistente", async () => {
      const h = await createPaymentTestHarness();
      try {
        const created = (
          await postCheckout(
            h.baseUrl,
            makeCheckoutBody({
              serviceIds: ["corte", "manutencao"],
              customerName: "Maria Confidencial",
              customerEmail: "maria.sigilo@example.com",
              customerPhone: "(24) 98765-4321",
            }),
            "ca27-lgpd"
          )
        ).body as CheckoutResponseBody;

        const res = await fetch(`${h.baseUrl}/payments/${created.paymentId}`);
        assert.equal(res.status, 200);
        const body = (await res.json()) as PublicPaymentResponseBody &
          Record<string, unknown>;

        assert.equal(body.id, created.paymentId);
        assert.equal(body.status, "pending");
        assert.equal(body.isFree, false);
        assert.equal(body.currency, "brl");
        assert.equal(body.originalAmountCents, 9000);
        assert.equal(body.discountCents, 0);
        assert.equal(body.finalAmountCents, 9000);
        assert.equal(body.refundedAmountCents, 0);
        assert.equal(body.paidAt, null);
        assert.ok(body.expiresAt !== null);
        assert.ok(!Number.isNaN(Date.parse(body.createdAt)));
        assert.equal(body.items.length, 2);

        // Zero PII nem metadados internos na resposta pública.
        const forbiddenFields = [
          "customerName",
          "customerEmail",
          "customerPhone",
          "stripeSessionId",
          "stripePaymentIntentId",
          "idempotencyKey",
          "requestHash",
          "needsReview",
          "reviewReason",
          "failureReason",
        ];
        for (const field of forbiddenFields) {
          assert.equal(
            field in body,
            false,
            `Public GET /payments/:id must not expose "${field}"`
          );
        }
        const serialized = JSON.stringify(body);
        assert.equal(serialized.includes("Maria Confidencial"), false);
        assert.equal(serialized.includes("maria.sigilo@example.com"), false);
        assert.equal(serialized.includes("987654321"), false);

        // ID inexistente -> 404
        const notFound = await fetch(
          `${h.baseUrl}/payments/00000000-0000-0000-0000-000000000000`
        );
        assert.equal(notFound.status, 404);
        assert.deepEqual(await notFound.json(), { error: "Payment not found" });
      } finally {
        await h.close();
      }
    });

    it("CA-28: POST /payments/:id/refund exige auth Admin (503/401), retorna 202 para pago Stripe, 200 para pago gratuito, 409 para não reembolsável e traduz erros do provider", async () => {
      // 1) Servidor sem ADMIN_API_KEY -> 503
      const hNoAdmin = await createPaymentTestHarness({
        adminApiKey: undefined,
      });
      try {
        const res503 = await fetch(
          `${hNoAdmin.baseUrl}/payments/any-id/refund`,
          { method: "POST" }
        );
        assert.equal(res503.status, 503);
        assert.deepEqual(await res503.json(), {
          error: "Admin API is not configured",
        });
      } finally {
        await hNoAdmin.close();
      }

      // 2) Servidor com ADMIN_API_KEY configurada
      const h = await createPaymentTestHarness({
        discountResolver: ({ couponCode, originalAmountCents }) =>
          couponCode === "FREE100"
            ? { couponId: null, discountCents: originalAmountCents }
            : { couponId: null, discountCents: 0 },
      });
      try {
        // Cria pagamento pago via Stripe
        const paidStripe = (
          await postCheckout(h.baseUrl, makeCheckoutBody(), "ca28-stripe")
        ).body as CheckoutResponseBody;
        await postWebhook(
          h.baseUrl,
          {
            type: "checkout.session.completed",
            eventId: "evt_ca28_paid",
            livemode: false,
            created: 1750000100,
            sessionId: "cs_test_1",
            paymentIdFromMetadata: paidStripe.paymentId,
            paymentStatus: "paid",
            amountTotalCents: 5000,
            currency: "brl",
            paymentIntentId: "pi_ca28_1",
          },
          "sig_ok"
        );

        // Auth ausente -> 401
        const noAuth = await fetch(
          `${h.baseUrl}/payments/${paidStripe.paymentId}/refund`,
          { method: "POST" }
        );
        assert.equal(noAuth.status, 401);

        // Auth errada (tamanho diferente) -> 401
        const wrongAuth = await fetch(
          `${h.baseUrl}/payments/${paidStripe.paymentId}/refund`,
          {
            method: "POST",
            headers: { authorization: "Bearer short" },
          }
        );
        assert.equal(wrongAuth.status, 401);

        // Precedência: Bearer errado + x-admin-api-key certo -> 401
        const bearerWins = await fetch(
          `${h.baseUrl}/payments/${paidStripe.paymentId}/refund`,
          {
            method: "POST",
            headers: {
              authorization: "Bearer wrong-token",
              "x-admin-api-key": DEFAULT_ADMIN_API_KEY,
            },
          }
        );
        assert.equal(bearerWins.status, 401);

        // Pagamento inexistente com auth válida -> 404
        const notFound = await fetch(
          `${h.baseUrl}/payments/00000000-0000-0000-0000-000000000000/refund`,
          {
            method: "POST",
            headers: { authorization: `Bearer ${DEFAULT_ADMIN_API_KEY}` },
          }
        );
        assert.equal(notFound.status, 404);

        // Sucesso pago Stripe (is_free=0) via Bearer -> 202 e NÃO altera status localmente
        const ok202 = await fetch(
          `${h.baseUrl}/payments/${paidStripe.paymentId}/refund`,
          {
            method: "POST",
            headers: { authorization: `Bearer ${DEFAULT_ADMIN_API_KEY}` },
          }
        );
        assert.equal(ok202.status, 202);
        assert.deepEqual(await ok202.json(), {
          paymentId: paidStripe.paymentId,
          status: "paid",
          refundRequested: true,
        });
        assert.equal(h.fakeProvider.refundCalls.length, 1);
        assert.deepEqual(h.fakeProvider.refundCalls[0], {
          paymentIntentId: "pi_ca28_1",
          idempotencyKey: `refund:${paidStripe.paymentId}`,
        });
        assert.equal(
          h.paymentRepository.findById(paidStripe.paymentId)?.status,
          "paid"
        );

        // Erros do provider em refundPayment: already_refunded (409), unavailable (502), invalid_request (500 + [ALERT])
        h.fakeProvider.setBehavior({
          async onRefundPayment() {
            throw new PaymentProviderError(
              "already_refunded",
              "Charge already refunded"
            );
          },
        });
        const errAlready = await fetch(
          `${h.baseUrl}/payments/${paidStripe.paymentId}/refund`,
          {
            method: "POST",
            headers: { "x-admin-api-key": DEFAULT_ADMIN_API_KEY },
          }
        );
        assert.equal(errAlready.status, 409);

        h.fakeProvider.setBehavior({
          async onRefundPayment() {
            throw new PaymentProviderError("unavailable", "Stripe down");
          },
        });
        const err502 = await fetch(
          `${h.baseUrl}/payments/${paidStripe.paymentId}/refund`,
          {
            method: "POST",
            headers: { "x-admin-api-key": DEFAULT_ADMIN_API_KEY },
          }
        );
        assert.equal(err502.status, 502);

        h.fakeProvider.setBehavior({
          async onRefundPayment() {
            throw new PaymentProviderError("invalid_request", "Bad PI");
          },
        });
        const { result: err500, errors: refundAlerts } =
          await captureConsoleErrors(() =>
            fetch(`${h.baseUrl}/payments/${paidStripe.paymentId}/refund`, {
              method: "POST",
              headers: { "x-admin-api-key": DEFAULT_ADMIN_API_KEY },
            })
          );
        assert.equal(err500.status, 500);
        assert.ok(refundAlerts.some((l) => l.includes("[ALERT]")));

        // Pago gratuito (is_free=1) via x-admin-api-key -> 200 + status=refunded sem chamar provider
        const refundCallsBeforeFree = h.fakeProvider.refundCalls.length;
        const free = (
          await postCheckout(
            h.baseUrl,
            makeCheckoutBody({ couponCode: "FREE100" }),
            "ca28-free"
          )
        ).body as CheckoutResponseBody;

        const ok200 = await fetch(
          `${h.baseUrl}/payments/${free.paymentId}/refund`,
          {
            method: "POST",
            headers: { "x-admin-api-key": DEFAULT_ADMIN_API_KEY },
          }
        );
        assert.equal(ok200.status, 200);
        assert.deepEqual(await ok200.json(), {
          paymentId: free.paymentId,
          status: "refunded",
          refundRequested: true,
        });
        assert.equal(h.fakeProvider.refundCalls.length, refundCallsBeforeFree);
        const savedFree = h.paymentRepository.findById(free.paymentId);
        assert.equal(savedFree?.status, "refunded");
        assert.equal(savedFree?.refundedAmountCents, 0);

        // Status não reembolsável (pending e já refunded) -> 409
        const pending = (
          await postCheckout(h.baseUrl, makeCheckoutBody(), "ca28-pending")
        ).body as CheckoutResponseBody;
        const pendingRefund = await fetch(
          `${h.baseUrl}/payments/${pending.paymentId}/refund`,
          {
            method: "POST",
            headers: { authorization: `Bearer ${DEFAULT_ADMIN_API_KEY}` },
          }
        );
        assert.equal(pendingRefund.status, 409);

        const alreadyFreeRefund = await fetch(
          `${h.baseUrl}/payments/${free.paymentId}/refund`,
          {
            method: "POST",
            headers: { authorization: `Bearer ${DEFAULT_ADMIN_API_KEY}` },
          }
        );
        assert.equal(alreadyFreeRefund.status, 409);

        // Pago não-gratuito sem stripe_payment_intent_id -> 409 + [ALERT]
        h.db
          .prepare(
            "UPDATE payments SET stripe_payment_intent_id = NULL WHERE id = ?"
          )
          .run(paidStripe.paymentId);
        const { result: noPiRes, errors: noPiAlerts } =
          await captureConsoleErrors(() =>
            fetch(`${h.baseUrl}/payments/${paidStripe.paymentId}/refund`, {
              method: "POST",
              headers: { authorization: `Bearer ${DEFAULT_ADMIN_API_KEY}` },
            })
          );
        assert.equal(noPiRes.status, 409);
        assert.ok(noPiAlerts.some((l) => l.includes("[ALERT]")));
      } finally {
        await h.close();
      }
    });

    it("Regressão HTTP (Etapa 3): payloads > 100kb retornam 413 e CORS expõe Retry-After", async () => {
      const h = await createPaymentTestHarness();
      try {
        const oversized = JSON.stringify({
          serviceIds: ["corte"],
          customerName: "A".repeat(120 * 1024),
          customerEmail: "a@example.com",
          customerPhone: "24999991234",
        });

        const checkout413 = await fetch(`${h.baseUrl}/payments/checkout`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: oversized,
        });
        assert.equal(checkout413.status, 413);
        assert.deepEqual(await checkout413.json(), {
          error: "Payload too large",
        });

        const webhook413 = await fetch(`${h.baseUrl}/payments/webhook`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "stripe-signature": "sig_ok",
          },
          body: oversized,
        });
        assert.equal(webhook413.status, 413);
        assert.deepEqual(await webhook413.json(), {
          error: "Payload too large",
        });

        const corsRes = await fetch(`${h.baseUrl}/health`, {
          headers: { origin: "http://localhost:5173" },
        });
        assert.equal(
          corsRes.headers.get("access-control-expose-headers"),
          "Retry-After"
        );
      } finally {
        await h.close();
      }
    });
  });
});
