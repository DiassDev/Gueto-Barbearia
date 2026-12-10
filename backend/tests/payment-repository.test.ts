import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import type { DatabaseSync } from "node:sqlite";
import { createDatabase } from "../src/config/database.ts";
import {
  createPaymentRepository,
  type PaymentRepository,
} from "../src/repositories/payment.repository.ts";

const NOW = "2026-12-10T15:00:00.000Z";
const EXPIRES = "2026-12-10T15:30:00.000Z";

describe("PaymentRepository — Parte A (Criação, Leitura & Varredura)", () => {
  let db: DatabaseSync;
  let repo: PaymentRepository;

  beforeEach(() => {
    db = createDatabase(":memory:");
    repo = createPaymentRepository(db);
  });

  afterEach(() => {
    db.close();
  });

  it("createPendingPayment cria pagamento + payment_items atomicamente e devolve created=false em conflito de idempotency_key", () => {
    const first = repo.createPendingPayment({
      id: "pay-1",
      couponId: null,
      idempotencyKey: "idem-1",
      requestHash: "hash-1",
      originalAmountCents: 9000,
      discountCents: 0,
      finalAmountCents: 9000,
      customerName: "João Silva",
      customerEmail: "joao@email.com",
      customerPhone: "24999998888",
      expiresAt: EXPIRES,
      nowIso: NOW,
      items: [
        {
          id: "item-1",
          serviceId: "corte",
          serviceNameSnapshot: "Cortes de Cabelo",
          unitPriceCents: 5000,
          durationMinutesSnapshot: 45,
        },
        {
          id: "item-2",
          serviceId: "manutencao",
          serviceNameSnapshot: "Manutenção",
          unitPriceCents: 4000,
          durationMinutesSnapshot: 30,
        },
      ],
    });

    assert.equal(first.created, true);
    assert.equal(first.payment.id, "pay-1");
    assert.equal(first.payment.status, "pending");
    assert.equal(first.payment.isFree, false);
    assert.equal(first.payment.items.length, 2);
    assert.equal(first.payment.items[0]?.serviceId, "corte");
    assert.equal(first.payment.items[1]?.serviceId, "manutencao");

    // Replay com mesma idempotency_key não duplica e retorna o pagamento original
    const second = repo.createPendingPayment({
      id: "pay-2",
      couponId: null,
      idempotencyKey: "idem-1",
      requestHash: "hash-1",
      originalAmountCents: 9000,
      discountCents: 0,
      finalAmountCents: 9000,
      customerName: "João Silva",
      customerEmail: "joao@email.com",
      customerPhone: "24999998888",
      expiresAt: EXPIRES,
      nowIso: NOW,
      items: [
        {
          id: "item-3",
          serviceId: "corte",
          serviceNameSnapshot: "Cortes de Cabelo",
          unitPriceCents: 5000,
          durationMinutesSnapshot: 45,
        },
      ],
    });

    assert.equal(second.created, false);
    assert.equal(second.payment.id, "pay-1");
    assert.equal(second.payment.items.length, 2);
    assert.equal(repo.findById("pay-2"), null);
  });

  it("createPendingPayment faz rollback total se um item falhar (ex.: FK inválida)", () => {
    assert.throws(
      () =>
        repo.createPendingPayment({
          id: "pay-rollback",
          couponId: null,
          idempotencyKey: "idem-rb",
          requestHash: "hash-rb",
          originalAmountCents: 5000,
          discountCents: 0,
          finalAmountCents: 5000,
          customerName: "João",
          customerEmail: "joao@email.com",
          customerPhone: "24999998888",
          expiresAt: EXPIRES,
          nowIso: NOW,
          items: [
            {
              id: "item-bad",
              serviceId: "nao-existe",
              serviceNameSnapshot: "X",
              unitPriceCents: 5000,
              durationMinutesSnapshot: 30,
            },
          ],
        }),
      /FOREIGN KEY constraint failed/
    );

    assert.equal(repo.findById("pay-rollback"), null);
  });

  it("createFreePayment cria pagamento gratuito já paid e markFreePaymentRefunded estorna logicamente", () => {
    const res = repo.createFreePayment({
      id: "pay-free-1",
      couponId: null,
      idempotencyKey: null,
      requestHash: null,
      originalAmountCents: 5000,
      discountCents: 5000,
      customerName: "Maria",
      customerEmail: "maria@email.com",
      customerPhone: "24988887777",
      nowIso: NOW,
      items: [
        {
          id: "item-free-1",
          serviceId: "corte",
          serviceNameSnapshot: "Cortes de Cabelo",
          unitPriceCents: 5000,
          durationMinutesSnapshot: 45,
        },
      ],
    });

    assert.equal(res.created, true);
    assert.equal(res.payment.isFree, true);
    assert.equal(res.payment.status, "paid");
    assert.equal(res.payment.finalAmountCents, 0);
    assert.equal(res.payment.paidAt, NOW);
    assert.equal(res.payment.expiresAt, null);

    const refunded = repo.markFreePaymentRefunded(
      "pay-free-1",
      "2026-12-10T15:05:00.000Z"
    );
    assert.ok(refunded);
    assert.equal(refunded.status, "refunded");
    assert.equal(refunded.refundedAmountCents, 0);

    // Segundo estorno é no-op (retorna null)
    assert.equal(
      repo.markFreePaymentRefunded("pay-free-1", "2026-12-10T15:06:00.000Z"),
      null
    );
  });

  it("attachStripeSession e markSessionCreationFailed atualizam apenas pagamentos pending não gratuitos", () => {
    repo.createPendingPayment({
      id: "pay-s1",
      couponId: null,
      idempotencyKey: null,
      requestHash: null,
      originalAmountCents: 5000,
      discountCents: 0,
      finalAmountCents: 5000,
      customerName: "João",
      customerEmail: "joao@email.com",
      customerPhone: "24999998888",
      expiresAt: EXPIRES,
      nowIso: NOW,
      items: [
        {
          id: "item-s1",
          serviceId: "corte",
          serviceNameSnapshot: "Cortes de Cabelo",
          unitPriceCents: 5000,
          durationMinutesSnapshot: 45,
        },
      ],
    });

    assert.equal(
      repo.attachStripeSession(
        "pay-s1",
        "cs_test_1",
        "https://checkout.stripe.com/pay/cs_test_1",
        "2026-12-10T15:00:01.000Z"
      ),
      true
    );
    // B7: segunda tentativa não sobrescreve sessão já anexada
    assert.equal(
      repo.attachStripeSession(
        "pay-s1",
        "cs_test_overwrite",
        "https://checkout.stripe.com/pay/cs_test_overwrite",
        "2026-12-10T15:00:01.500Z"
      ),
      false
    );
    const attached = repo.findById("pay-s1");
    assert.equal(attached?.stripeSessionId, "cs_test_1");
    assert.equal(
      attached?.checkoutUrl,
      "https://checkout.stripe.com/pay/cs_test_1"
    );

    assert.equal(
      repo.markSessionCreationFailed("pay-s1", "2026-12-10T15:00:02.000Z"),
      true
    );
    const failed = repo.findById("pay-s1");
    assert.equal(failed?.status, "failed");
    assert.equal(failed?.failureReason, "stripe_session_creation_failed");

    // Após failed, attachStripeSession não altera mais
    assert.equal(
      repo.attachStripeSession(
        "pay-s1",
        "cs_test_2",
        "https://checkout.stripe.com/pay/cs_test_2",
        "2026-12-10T15:00:03.000Z"
      ),
      false
    );
  });

  it("expireStalePayments expira apenas pending não gratuitos vencidos há mais de 5 minutos", () => {
    // Vence em 15:30
    repo.createPendingPayment({
      id: "pay-old",
      couponId: null,
      idempotencyKey: null,
      requestHash: null,
      originalAmountCents: 5000,
      discountCents: 0,
      finalAmountCents: 5000,
      customerName: "A",
      customerEmail: "a@email.com",
      customerPhone: "24999998888",
      expiresAt: "2026-12-10T15:30:00.000Z",
      nowIso: NOW,
      items: [
        {
          id: "i-old",
          serviceId: "corte",
          serviceNameSnapshot: "Cortes de Cabelo",
          unitPriceCents: 5000,
          durationMinutesSnapshot: 45,
        },
      ],
    });

    // Vence em 15:40
    repo.createPendingPayment({
      id: "pay-fresh",
      couponId: null,
      idempotencyKey: null,
      requestHash: null,
      originalAmountCents: 5000,
      discountCents: 0,
      finalAmountCents: 5000,
      customerName: "B",
      customerEmail: "b@email.com",
      customerPhone: "24999998888",
      expiresAt: "2026-12-10T15:40:00.000Z",
      nowIso: NOW,
      items: [
        {
          id: "i-fresh",
          serviceId: "corte",
          serviceNameSnapshot: "Cortes de Cabelo",
          unitPriceCents: 5000,
          durationMinutesSnapshot: 45,
        },
      ],
    });

    // Gratuito (is_free=1) nunca deve ser afetado
    repo.createFreePayment({
      id: "pay-free",
      couponId: null,
      idempotencyKey: null,
      requestHash: null,
      originalAmountCents: 5000,
      discountCents: 5000,
      customerName: "C",
      customerEmail: "c@email.com",
      customerPhone: "24999998888",
      nowIso: NOW,
      items: [
        {
          id: "i-free",
          serviceId: "corte",
          serviceNameSnapshot: "Cortes de Cabelo",
          unitPriceCents: 5000,
          durationMinutesSnapshot: 45,
        },
      ],
    });

    // 15:34 (4 min após 15:30) — ainda dentro da tolerância de 5 min
    assert.equal(repo.expireStalePayments("2026-12-10T15:34:00.000Z"), 0);
    assert.equal(repo.findById("pay-old")?.status, "pending");

    // 15:35:01 (> 5 min após 15:30) — expira apenas pay-old
    assert.equal(repo.expireStalePayments("2026-12-10T15:35:01.000Z"), 1);
    assert.equal(repo.findById("pay-old")?.status, "expired");
    assert.equal(repo.findById("pay-fresh")?.status, "pending");
    assert.equal(repo.findById("pay-free")?.status, "paid");
  });

  it("B5 e B6: rejeita items: [], suporta markFreePaymentRefunded desestruturado e ignora pagamento não gratuito", () => {
    assert.throws(
      () =>
        repo.createPendingPayment({
          id: "pay-empty",
          couponId: null,
          idempotencyKey: null,
          requestHash: null,
          originalAmountCents: 5000,
          discountCents: 0,
          finalAmountCents: 5000,
          customerName: "A",
          customerEmail: "a@b.com",
          customerPhone: "24999998888",
          expiresAt: EXPIRES,
          nowIso: NOW,
          items: [],
        }),
      /at least one item/i
    );

    repo.createPendingPayment({
      id: "pay-nonfree",
      couponId: null,
      idempotencyKey: null,
      requestHash: null,
      originalAmountCents: 5000,
      discountCents: 0,
      finalAmountCents: 5000,
      customerName: "A",
      customerEmail: "a@b.com",
      customerPhone: "24999998888",
      expiresAt: EXPIRES,
      nowIso: NOW,
      items: [
        {
          id: "i-nonfree",
          serviceId: "corte",
          serviceNameSnapshot: "Cortes de Cabelo",
          unitPriceCents: 5000,
          durationMinutesSnapshot: 45,
        },
      ],
    });

    repo.createFreePayment({
      id: "pay-free-destr",
      couponId: null,
      idempotencyKey: null,
      requestHash: null,
      originalAmountCents: 5000,
      discountCents: 5000,
      customerName: "B",
      customerEmail: "b@b.com",
      customerPhone: "24999998888",
      nowIso: NOW,
      items: [
        {
          id: "i-free-destr",
          serviceId: "corte",
          serviceNameSnapshot: "Cortes de Cabelo",
          unitPriceCents: 5000,
          durationMinutesSnapshot: 45,
        },
      ],
    });

    const { markFreePaymentRefunded } = repo;
    assert.equal(markFreePaymentRefunded("pay-nonfree", NOW), null);
    assert.equal(markFreePaymentRefunded("pay-free-destr", NOW)?.status, "refunded");
  });
});

describe("PaymentRepository — Parte B (applyWebhookTransition)", () => {
  let db: DatabaseSync;
  let repo: PaymentRepository;

  function seedPending(id = "pay-1", sessionId = "cs_1", amount = 5000): void {
    repo.createPendingPayment({
      id,
      couponId: null,
      idempotencyKey: null,
      requestHash: null,
      originalAmountCents: amount,
      discountCents: 0,
      finalAmountCents: amount,
      customerName: "João Silva",
      customerEmail: "joao@email.com",
      customerPhone: "24999998888",
      expiresAt: EXPIRES,
      nowIso: NOW,
      items: [
        {
          id: `item-${id}`,
          serviceId: "corte",
          serviceNameSnapshot: "Cortes de Cabelo",
          unitPriceCents: amount,
          durationMinutesSnapshot: 45,
        },
      ],
    });
    repo.attachStripeSession(id, sessionId, `https://checkout.stripe.com/${sessionId}`, NOW);
  }

  function webhookEventsCount(eventId?: string): number {
    if (eventId) {
      const row = db
        .prepare("SELECT COUNT(*) AS n FROM webhook_events WHERE stripe_event_id = ?")
        .get(eventId) as { n: number };
      return row.n;
    }
    const row = db.prepare("SELECT COUNT(*) AS n FROM webhook_events").get() as { n: number };
    return row.n;
  }

  function getWebhookEvent(eventId: string):
    | { type: string; payment_id: string | null; outcome: string }
    | undefined {
    const row = db
      .prepare(
        "SELECT type, payment_id, outcome FROM webhook_events WHERE stripe_event_id = ?"
      )
      .get(eventId) as
      | { type: string; payment_id: string | null; outcome: string }
      | undefined;
    return row ? { ...row } : undefined;
  }

  beforeEach(() => {
    db = createDatabase(":memory:");
    repo = createPaymentRepository(db);
  });

  afterEach(() => {
    db.close();
  });

  it("checkout.session.completed (paid) transita pending -> paid e reentrega retorna duplicate", () => {
    seedPending();
    const paidTime = "2026-12-10T15:05:00.000Z";

    const first = repo.applyWebhookTransition(
      {
        type: "checkout.session.completed",
        eventId: "evt_1",
        livemode: false,
        created: 1000,
        sessionId: "cs_1",
        paymentIdFromMetadata: "pay-1",
        paymentStatus: "paid",
        amountTotalCents: 5000,
        currency: "brl",
        paymentIntentId: "pi_1",
      },
      paidTime
    );

    assert.equal(first.outcome, "applied");
    assert.equal(first.alert, undefined);
    assert.deepEqual(getWebhookEvent("evt_1"), {
      type: "checkout.session.completed",
      payment_id: "pay-1",
      outcome: "applied",
    });

    const p = repo.findById("pay-1");
    assert.equal(p?.status, "paid");
    assert.equal(p?.stripePaymentIntentId, "pi_1");
    assert.equal(p?.paidAt, paidTime);
    assert.equal(p?.needsReview, false);

    // Reentrega idêntica -> duplicate
    const second = repo.applyWebhookTransition(
      {
        type: "checkout.session.completed",
        eventId: "evt_1",
        livemode: false,
        created: 1000,
        sessionId: "cs_1",
        paymentIdFromMetadata: "pay-1",
        paymentStatus: "paid",
        amountTotalCents: 5000,
        currency: "brl",
        paymentIntentId: "pi_1",
      },
      "2026-12-10T15:06:00.000Z"
    );
    assert.equal(second.outcome, "duplicate");
  });

  it("completed (unpaid) mantém pending; completed (no_payment_required) em is_free=0 marca amount_mismatch", () => {
    seedPending("pay-unpaid", "cs_unpaid");
    const r1 = repo.applyWebhookTransition(
      {
        type: "checkout.session.completed",
        eventId: "evt_unpaid",
        livemode: false,
        created: 1000,
        sessionId: "cs_unpaid",
        paymentIdFromMetadata: "pay-unpaid",
        paymentStatus: "unpaid",
        amountTotalCents: 5000,
        currency: "brl",
        paymentIntentId: null,
      },
      NOW
    );
    assert.equal(r1.outcome, "ignored");
    assert.equal(repo.findById("pay-unpaid")?.status, "pending");
    assert.equal(repo.findById("pay-unpaid")?.paidAt, null);

    seedPending("pay-npr", "cs_npr");
    const r2 = repo.applyWebhookTransition(
      {
        type: "checkout.session.completed",
        eventId: "evt_npr",
        livemode: false,
        created: 1001,
        sessionId: "cs_npr",
        paymentIdFromMetadata: "pay-npr",
        paymentStatus: "no_payment_required",
        amountTotalCents: 0,
        currency: "brl",
        paymentIntentId: null,
      },
      NOW
    );
    assert.equal(r2.outcome, "ignored");
    assert.ok(r2.alert);
    const p2 = repo.findById("pay-npr");
    assert.equal(p2?.status, "pending");
    assert.equal(p2?.needsReview, true);
    assert.equal(p2?.reviewReason, "amount_mismatch");
  });

  it("async_payment_succeeded sem payment_intent marca paid com missing_payment_intent", () => {
    seedPending();
    const res = repo.applyWebhookTransition(
      {
        type: "checkout.session.async_payment_succeeded",
        eventId: "evt_async_no_pi",
        livemode: false,
        created: 1000,
        sessionId: "cs_1",
        paymentIdFromMetadata: "pay-1",
        amountTotalCents: 5000,
        currency: "brl",
        paymentIntentId: null,
      },
      NOW
    );

    assert.equal(res.outcome, "applied");
    assert.ok(res.alert);
    const p = repo.findById("pay-1");
    assert.equal(p?.status, "paid");
    assert.equal(p?.needsReview, true);
    assert.equal(p?.reviewReason, "missing_payment_intent");
  });

  it("async_payment_failed seguido de expired preserva failed; pagamento tardio limpa failure_reason e marca needs_review", () => {
    seedPending();

    const failed = repo.applyWebhookTransition(
      {
        type: "checkout.session.async_payment_failed",
        eventId: "evt_fail",
        livemode: false,
        created: 1000,
        sessionId: "cs_1",
        paymentIdFromMetadata: "pay-1",
      },
      NOW
    );
    assert.equal(failed.outcome, "applied");
    assert.equal(repo.findById("pay-1")?.status, "failed");
    assert.equal(repo.findById("pay-1")?.failureReason, "async_payment_failed");

    const expired = repo.applyWebhookTransition(
      {
        type: "checkout.session.expired",
        eventId: "evt_exp",
        livemode: false,
        created: 1001,
        sessionId: "cs_1",
        paymentIdFromMetadata: "pay-1",
      },
      NOW
    );
    assert.equal(expired.outcome, "ignored");
    assert.equal(repo.findById("pay-1")?.status, "failed");

    // Pagamento tardio: failed -> paid
    const late = repo.applyWebhookTransition(
      {
        type: "checkout.session.async_payment_succeeded",
        eventId: "evt_late",
        livemode: false,
        created: 1002,
        sessionId: "cs_1",
        paymentIdFromMetadata: "pay-1",
        amountTotalCents: 5000,
        currency: "brl",
        paymentIntentId: "pi_late",
      },
      NOW
    );
    assert.equal(late.outcome, "applied");
    assert.ok(late.alert);
    const p = repo.findById("pay-1");
    assert.equal(p?.status, "paid");
    assert.equal(p?.failureReason, null);
    assert.equal(p?.needsReview, true);
    assert.equal(p?.reviewReason, "late_payment_after_terminal_state");
  });

  it("mismatch de valor/moeda mantém pending e evento em is_free=1 marca free_payment_received_webhook", () => {
    seedPending();
    const mismatch = repo.applyWebhookTransition(
      {
        type: "checkout.session.completed",
        eventId: "evt_mismatch",
        livemode: false,
        created: 1000,
        sessionId: "cs_1",
        paymentIdFromMetadata: "pay-1",
        paymentStatus: "paid",
        amountTotalCents: 4999,
        currency: "brl",
        paymentIntentId: "pi_1",
      },
      NOW
    );
    assert.equal(mismatch.outcome, "ignored");
    assert.ok(mismatch.alert);
    assert.equal(repo.findById("pay-1")?.status, "pending");
    assert.equal(repo.findById("pay-1")?.reviewReason, "amount_mismatch");

    repo.createFreePayment({
      id: "pay-free-wh",
      couponId: null,
      idempotencyKey: null,
      requestHash: null,
      originalAmountCents: 5000,
      discountCents: 5000,
      customerName: "Maria",
      customerEmail: "maria@email.com",
      customerPhone: "24988887777",
      nowIso: NOW,
      items: [
        {
          id: "item-free-wh",
          serviceId: "corte",
          serviceNameSnapshot: "Cortes de Cabelo",
          unitPriceCents: 5000,
          durationMinutesSnapshot: 45,
        },
      ],
    });

    const freeWh = repo.applyWebhookTransition(
      {
        type: "checkout.session.expired",
        eventId: "evt_free_wh",
        livemode: false,
        created: 1001,
        sessionId: "cs_unknown",
        paymentIdFromMetadata: "pay-free-wh",
      },
      NOW
    );
    assert.equal(freeWh.outcome, "ignored");
    assert.ok(freeWh.alert);
    assert.equal(repo.findById("pay-free-wh")?.status, "paid");
    assert.equal(
      repo.findById("pay-free-wh")?.reviewReason,
      "free_payment_received_webhook"
    );
  });

  it("charge.refunded fora de ordem faz retry (ROLLBACK) em pending/expired sem PI e ignored em pending com needs_review=1", () => {
    seedPending("pay-p", "cs_p");

    const retryPending = repo.applyWebhookTransition(
      {
        type: "charge.refunded",
        eventId: "evt_ref_early",
        livemode: false,
        created: 1000,
        paymentIntentId: "pi_not_yet",
        paymentIdFromMetadata: "pay-p",
        chargeAmountCents: 5000,
        amountRefundedCents: 5000,
        refunded: true,
      },
      NOW
    );
    assert.equal(retryPending.outcome, "retry");
    // ROLLBACK garantiu que evt_ref_early NÃO ficou gravado
    assert.equal(webhookEventsCount("evt_ref_early"), 0);

    // Marca needs_review=1 via mismatch -> agora charge.refunded vira ignored (sem loop infinito)
    repo.applyWebhookTransition(
      {
        type: "checkout.session.completed",
        eventId: "evt_mis",
        livemode: false,
        created: 1001,
        sessionId: "cs_p",
        paymentIdFromMetadata: "pay-p",
        paymentStatus: "paid",
        amountTotalCents: 1000,
        currency: "brl",
        paymentIntentId: "pi_x",
      },
      NOW
    );

    const ignoredAfterReview = repo.applyWebhookTransition(
      {
        type: "charge.refunded",
        eventId: "evt_ref_early",
        livemode: false,
        created: 1002,
        paymentIntentId: "pi_not_yet",
        paymentIdFromMetadata: "pay-p",
        chargeAmountCents: 5000,
        amountRefundedCents: 5000,
        refunded: true,
      },
      NOW
    );
    assert.equal(ignoredAfterReview.outcome, "ignored");
    assert.equal(webhookEventsCount("evt_ref_early"), 1);
  });

  it("reembolso parcial fora de ordem usa MAX monotônico e overflow limita ao total com refund_exceeds_amount", () => {
    seedPending("pay-ref", "cs_ref", 10000);
    repo.applyWebhookTransition(
      {
        type: "checkout.session.completed",
        eventId: "evt_paid_ref",
        livemode: false,
        created: 1000,
        sessionId: "cs_ref",
        paymentIdFromMetadata: "pay-ref",
        paymentStatus: "paid",
        amountTotalCents: 10000,
        currency: "brl",
        paymentIntentId: "pi_ref",
      },
      NOW
    );

    // Parcial 6000
    repo.applyWebhookTransition(
      {
        type: "charge.refunded",
        eventId: "evt_part_6000",
        livemode: false,
        created: 1001,
        paymentIntentId: "pi_ref",
        paymentIdFromMetadata: null,
        chargeAmountCents: 10000,
        amountRefundedCents: 6000,
        refunded: false,
      },
      NOW
    );
    assert.equal(repo.findById("pay-ref")?.status, "partially_refunded");
    assert.equal(repo.findById("pay-ref")?.refundedAmountCents, 6000);

    // Parcial fora de ordem 3000 -> mantém 6000 (monotônico)
    repo.applyWebhookTransition(
      {
        type: "charge.refunded",
        eventId: "evt_part_3000",
        livemode: false,
        created: 1002,
        paymentIntentId: "pi_ref",
        paymentIdFromMetadata: null,
        chargeAmountCents: 10000,
        amountRefundedCents: 3000,
        refunded: false,
      },
      NOW
    );
    assert.equal(repo.findById("pay-ref")?.refundedAmountCents, 6000);

    // Overflow 12000 -> limita a 10000, marca refunded + refund_exceeds_amount
    const overflow = repo.applyWebhookTransition(
      {
        type: "charge.refunded",
        eventId: "evt_overflow",
        livemode: false,
        created: 1003,
        paymentIntentId: "pi_ref",
        paymentIdFromMetadata: null,
        chargeAmountCents: 12000,
        amountRefundedCents: 12000,
        refunded: true,
      },
      NOW
    );
    assert.equal(overflow.outcome, "applied");
    assert.ok(overflow.alert);
    const p = repo.findById("pay-ref");
    assert.equal(p?.status, "refunded");
    assert.equal(p?.refundedAmountCents, 10000);
    assert.equal(p?.needsReview, true);
    assert.equal(p?.reviewReason, "refund_exceeds_amount");
  });

  it("rollback atômico: erro no UPDATE payments desfaz o INSERT em webhook_events", () => {
    seedPending("pay-boom", "cs_boom");
    db.exec(`
      CREATE TRIGGER fail_payments_update
      BEFORE UPDATE ON payments
      BEGIN
        SELECT RAISE(ABORT, 'simulated_db_failure');
      END;
    `);

    assert.throws(
      () =>
        repo.applyWebhookTransition(
          {
            type: "checkout.session.expired",
            eventId: "evt_boom",
            livemode: false,
            created: 1000,
            sessionId: "cs_boom",
            paymentIdFromMetadata: "pay-boom",
          },
          NOW
        ),
      /simulated_db_failure/
    );

    assert.equal(webhookEventsCount("evt_boom"), 0);
    assert.equal(repo.findById("pay-boom")?.status, "pending");
  });

  it("A1: ON CONFLICT(idempotency_key) DO NOTHING deixa violação de CHECK estourar mesmo com chave existente", () => {
    repo.createPendingPayment({
      id: "pay-a1-orig",
      couponId: null,
      idempotencyKey: "k-a1",
      requestHash: "h-a1",
      originalAmountCents: 5000,
      discountCents: 0,
      finalAmountCents: 5000,
      customerName: "João",
      customerEmail: "joao@email.com",
      customerPhone: "24999998888",
      expiresAt: EXPIRES,
      nowIso: NOW,
      items: [
        {
          id: "item-a1-orig",
          serviceId: "corte",
          serviceNameSnapshot: "Cortes de Cabelo",
          unitPriceCents: 5000,
          durationMinutesSnapshot: 45,
        },
      ],
    });

    assert.throws(
      () =>
        repo.createPendingPayment({
          id: "pay-a1-bad",
          couponId: null,
          idempotencyKey: "k-a1",
          requestHash: "h-a1",
          originalAmountCents: 5000,
          discountCents: 0,
          finalAmountCents: 4000, // viola CHECK (final = original - discount)
          customerName: "João",
          customerEmail: "joao@email.com",
          customerPhone: "24999998888",
          expiresAt: EXPIRES,
          nowIso: NOW,
          items: [
            {
              id: "item-a1-bad",
              serviceId: "corte",
              serviceNameSnapshot: "Cortes de Cabelo",
              unitPriceCents: 5000,
              durationMinutesSnapshot: 45,
            },
          ],
        }),
      /CHECK constraint failed/
    );
  });

  it("A2: charge.refunded em expired/failed com needs_review=1 e PI NULL retorna ignored (sem loop de retry)", () => {
    seedPending("pay-a2", "cs_a2");
    repo.expireStalePayments("2026-12-10T16:00:00.000Z");
    assert.equal(repo.findById("pay-a2")?.status, "expired");

    // Mismatch marca needs_review=1 em expired (sem gravar PI)
    repo.applyWebhookTransition(
      {
        type: "checkout.session.completed",
        eventId: "evt_a2_mis",
        livemode: false,
        created: 1000,
        sessionId: "cs_a2",
        paymentIdFromMetadata: "pay-a2",
        paymentStatus: "paid",
        amountTotalCents: 1,
        currency: "brl",
        paymentIntentId: "pi_a2",
      },
      NOW
    );

    const res = repo.applyWebhookTransition(
      {
        type: "charge.refunded",
        eventId: "evt_a2_ref",
        livemode: false,
        created: 1001,
        paymentIntentId: "pi_a2",
        paymentIdFromMetadata: "pay-a2",
        chargeAmountCents: 5000,
        amountRefundedCents: 5000,
        refunded: true,
      },
      NOW
    );

    assert.equal(res.outcome, "ignored");
    assert.ok(res.alert);
    assert.equal(webhookEventsCount("evt_a2_ref"), 1);
  });

  it("A3: datas com offset ou sem milissegundos são normalizadas para UTC canônico na varredura", () => {
    repo.createPendingPayment({
      id: "pay-offset",
      couponId: null,
      idempotencyKey: null,
      requestHash: null,
      originalAmountCents: 5000,
      discountCents: 0,
      finalAmountCents: 5000,
      customerName: "A",
      customerEmail: "a@email.com",
      customerPhone: "24999998888",
      expiresAt: "2026-12-10T12:30:00-03:00", // = 15:30:00.000Z
      nowIso: "2026-12-10T13:00:00Z",
      items: [
        {
          id: "i-offset",
          serviceId: "corte",
          serviceNameSnapshot: "Cortes de Cabelo",
          unitPriceCents: 5000,
          durationMinutesSnapshot: 45,
        },
      ],
    });

    repo.createPendingPayment({
      id: "pay-noms",
      couponId: null,
      idempotencyKey: null,
      requestHash: null,
      originalAmountCents: 5000,
      discountCents: 0,
      finalAmountCents: 5000,
      customerName: "B",
      customerEmail: "b@email.com",
      customerPhone: "24999998888",
      expiresAt: "2026-12-10T15:30:00Z", // sem ms
      nowIso: "2026-12-10T13:00:00Z",
      items: [
        {
          id: "i-noms",
          serviceId: "corte",
          serviceNameSnapshot: "Cortes de Cabelo",
          unitPriceCents: 5000,
          durationMinutesSnapshot: 45,
        },
      ],
    });

    // 14:00Z -> ambos ainda válidos (faltam 90 min)
    assert.equal(repo.expireStalePayments("2026-12-10T14:00:00.000Z"), 0);
    assert.equal(repo.findById("pay-offset")?.status, "pending");

    // 15:35:00.500Z -> cutoff 15:30:00.500Z > 15:30:00.000Z -> expira ambos
    assert.equal(repo.expireStalePayments("2026-12-10T15:35:00.500Z"), 2);
    assert.equal(repo.findById("pay-offset")?.status, "expired");
    assert.equal(repo.findById("pay-noms")?.status, "expired");
  });

  it("A4: evento inesperado lança erro, faz ROLLBACK e não deixa transação aberta", () => {
    seedPending("pay-a4", "cs_a4");

    assert.throws(
      () =>
        repo.applyWebhookTransition(
          {
            type: "checkout.session.weird",
            eventId: "evt_a4",
            livemode: false,
            created: 1000,
            sessionId: "cs_a4",
            paymentIdFromMetadata: "pay-a4",
          } as never,
          NOW
        ),
      /Unexpected webhook event/
    );

    assert.equal(webhookEventsCount("evt_a4"), 0);
    // Próxima escrita na mesma conexão funciona normalmente (sem transação presa)
    assert.equal(
      repo.applyWebhookTransition(
        {
          type: "checkout.session.expired",
          eventId: "evt_a4_ok",
          livemode: false,
          created: 1001,
          sessionId: "cs_a4",
          paymentIdFromMetadata: "pay-a4",
        },
        NOW
      ).outcome,
      "applied"
    );
  });

  it("B8 (#17, #18, #19): expired após paid, pagamento não encontrado e evento desconhecido gravam ignored correto", () => {
    seedPending("pay-b8", "cs_b8");
    repo.applyWebhookTransition(
      {
        type: "checkout.session.completed",
        eventId: "evt_b8_paid",
        livemode: false,
        created: 1000,
        sessionId: "cs_b8",
        paymentIdFromMetadata: "pay-b8",
        paymentStatus: "paid",
        amountTotalCents: 5000,
        currency: "brl",
        paymentIntentId: "pi_b8",
      },
      NOW
    );

    // #17: expired após paid -> ignored, mantém paid
    const expAfterPaid = repo.applyWebhookTransition(
      {
        type: "checkout.session.expired",
        eventId: "evt_b8_exp_late",
        livemode: false,
        created: 1001,
        sessionId: "cs_b8",
        paymentIdFromMetadata: "pay-b8",
      },
      NOW
    );
    assert.equal(expAfterPaid.outcome, "ignored");
    assert.equal(repo.findById("pay-b8")?.status, "paid");
    assert.deepEqual(getWebhookEvent("evt_b8_exp_late"), {
      type: "checkout.session.expired",
      payment_id: "pay-b8",
      outcome: "ignored",
    });

    // #18: pagamento não encontrado -> ignored com payment_id NULL
    const notFound = repo.applyWebhookTransition(
      {
        type: "charge.refunded",
        eventId: "evt_b8_orphan",
        livemode: false,
        created: 1002,
        paymentIntentId: "pi_inexistente",
        paymentIdFromMetadata: null,
        chargeAmountCents: 5000,
        amountRefundedCents: 5000,
        refunded: true,
      },
      NOW
    );
    assert.equal(notFound.outcome, "ignored");
    assert.equal(notFound.paymentId, null);
    assert.deepEqual(getWebhookEvent("evt_b8_orphan"), {
      type: "charge.refunded",
      payment_id: null,
      outcome: "ignored",
    });

    // #19: evento desconhecido -> ignored gravando rawType
    const unknown = repo.applyWebhookTransition(
      {
        type: "ignored",
        rawType: "customer.created",
        eventId: "evt_b8_unknown",
        livemode: false,
        created: 1003,
      },
      NOW
    );
    assert.equal(unknown.outcome, "ignored");
    assert.deepEqual(getWebhookEvent("evt_b8_unknown"), {
      type: "customer.created",
      payment_id: null,
      outcome: "ignored",
    });
  });

  it("B8 (#21 e #24): retry em expired/failed sem PI, fallback por metadata.payment_id e COALESCE preservando 1º review_reason", () => {
    seedPending("pay-exp-retry", "cs_exp_retry");
    repo.expireStalePayments("2026-12-10T16:00:00.000Z");

    // #21: charge.refunded em expired com needs_review=0 e PI NULL -> retry (ROLLBACK)
    const retryExp = repo.applyWebhookTransition(
      {
        type: "charge.refunded",
        eventId: "evt_retry_exp",
        livemode: false,
        created: 1000,
        paymentIntentId: "pi_late_exp",
        paymentIdFromMetadata: "pay-exp-retry",
        chargeAmountCents: 5000,
        amountRefundedCents: 5000,
        refunded: true,
      },
      NOW
    );
    assert.equal(retryExp.outcome, "retry");
    assert.equal(webhookEventsCount("evt_retry_exp"), 0);

    // Pagamento tardio a partir de expired via fallback metadata.payment_id (sessionId diferente)
    const lateExp = repo.applyWebhookTransition(
      {
        type: "checkout.session.completed",
        eventId: "evt_late_exp",
        livemode: false,
        created: 1001,
        sessionId: "cs_unmatched",
        paymentIdFromMetadata: "pay-exp-retry",
        paymentStatus: "paid",
        amountTotalCents: 5000,
        currency: "brl",
        paymentIntentId: "pi_late_exp",
      },
      NOW
    );
    assert.equal(lateExp.outcome, "applied");
    assert.equal(
      repo.findById("pay-exp-retry")?.reviewReason,
      "late_payment_after_terminal_state"
    );

    // #24: reembolso com overflow preserva o 1º review_reason via COALESCE
    const overflow = repo.applyWebhookTransition(
      {
        type: "charge.refunded",
        eventId: "evt_retry_exp",
        livemode: false,
        created: 1002,
        paymentIntentId: "pi_late_exp",
        paymentIdFromMetadata: "pay-exp-retry",
        chargeAmountCents: 9999,
        amountRefundedCents: 9999,
        refunded: true,
      },
      NOW
    );
    assert.equal(overflow.outcome, "applied");
    assert.equal(
      repo.findById("pay-exp-retry")?.reviewReason,
      "late_payment_after_terminal_state"
    );
  });
});
