import type { DatabaseSync } from "node:sqlite";
import type { NormalizedWebhookEvent } from "../providers/payment.provider.ts";

export type PaymentStatus =
  | "pending"
  | "paid"
  | "partially_refunded"
  | "refunded"
  | "expired"
  | "failed";

export type FailureReason =
  | "stripe_session_creation_failed"
  | "async_payment_failed";

export type ReviewReason =
  | "amount_mismatch"
  | "missing_payment_intent"
  | "late_payment_after_terminal_state"
  | "duplicate_booking_payment"
  | "free_payment_received_webhook"
  | "refund_exceeds_amount";

export interface PaymentItem {
  id: string;
  paymentId: string;
  serviceId: string;
  serviceNameSnapshot: string;
  unitPriceCents: number;
  durationMinutesSnapshot: number;
  createdAt: string;
}

export interface Payment {
  id: string;
  couponId: string | null;
  idempotencyKey: string | null;
  requestHash: string | null;
  stripeSessionId: string | null;
  stripePaymentIntentId: string | null;
  originalAmountCents: number;
  discountCents: number;
  finalAmountCents: number;
  refundedAmountCents: number;
  currency: "brl";
  isFree: boolean;
  status: PaymentStatus;
  failureReason: FailureReason | null;
  needsReview: boolean;
  reviewReason: ReviewReason | null;
  customerName: string;
  customerEmail: string;
  customerPhone: string;
  checkoutUrl: string | null;
  paidAt: string | null;
  expiresAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface PaymentWithItems extends Payment {
  items: PaymentItem[];
}

export interface CreatePaymentItemInput {
  id: string;
  serviceId: string;
  serviceNameSnapshot: string;
  unitPriceCents: number;
  durationMinutesSnapshot: number;
}

export interface CreatePendingPaymentInput {
  id: string;
  couponId: string | null;
  idempotencyKey: string | null;
  requestHash: string | null;
  originalAmountCents: number;
  discountCents: number;
  finalAmountCents: number;
  customerName: string;
  customerEmail: string;
  customerPhone: string;
  expiresAt: string;
  nowIso: string;
  items: CreatePaymentItemInput[];
}

export interface CreateFreePaymentInput {
  id: string;
  couponId: string | null;
  idempotencyKey: string | null;
  requestHash: string | null;
  originalAmountCents: number;
  discountCents: number;
  customerName: string;
  customerEmail: string;
  customerPhone: string;
  nowIso: string;
  items: CreatePaymentItemInput[];
}

export interface CreatePaymentResult {
  created: boolean;
  payment: PaymentWithItems;
}

export type WebhookTransitionOutcome =
  | "applied"
  | "duplicate"
  | "ignored"
  | "retry";

export interface WebhookTransitionResult {
  outcome: WebhookTransitionOutcome;
  paymentId: string | null;
  alert?: string;
}

export interface PaymentRepository {
  createPendingPayment(input: CreatePendingPaymentInput): CreatePaymentResult;
  createFreePayment(input: CreateFreePaymentInput): CreatePaymentResult;
  attachStripeSession(
    paymentId: string,
    stripeSessionId: string,
    checkoutUrl: string,
    nowIso: string
  ): boolean;
  markSessionCreationFailed(paymentId: string, nowIso: string): boolean;
  markFreePaymentRefunded(
    paymentId: string,
    nowIso: string
  ): PaymentWithItems | null;
  findById(paymentId: string): PaymentWithItems | null;
  expireStalePayments(nowIso: string): number;
  applyWebhookTransition(
    event: NormalizedWebhookEvent,
    nowIso: string
  ): WebhookTransitionResult;
}

interface PaymentRow {
  id: string;
  coupon_id: string | null;
  idempotency_key: string | null;
  request_hash: string | null;
  stripe_session_id: string | null;
  stripe_payment_intent_id: string | null;
  original_amount_cents: number;
  discount_cents: number;
  final_amount_cents: number;
  refunded_amount_cents: number;
  currency: "brl";
  is_free: number;
  status: PaymentStatus;
  failure_reason: FailureReason | null;
  needs_review: number;
  review_reason: ReviewReason | null;
  customer_name: string;
  customer_email: string;
  customer_phone: string;
  checkout_url: string | null;
  paid_at: string | null;
  expires_at: string | null;
  created_at: string;
  updated_at: string;
}

interface PaymentItemRow {
  id: string;
  payment_id: string;
  service_id: string;
  service_name_snapshot: string;
  unit_price_cents: number;
  duration_minutes_snapshot: number;
  created_at: string;
}

const STALE_PENDING_GRACE_MS = 5 * 60 * 1000;

function normalizeUtcIso(value: string, fieldName: string): string {
  const ms = Date.parse(value);
  if (Number.isNaN(ms)) {
    throw new Error(`Invalid ISO timestamp for ${fieldName}: "${value}"`);
  }
  return new Date(ms).toISOString();
}

function assertNever(value: never): never {
  throw new Error(`Unexpected webhook event: ${JSON.stringify(value)}`);
}

function safeRollback(db: DatabaseSync): void {
  try {
    db.exec("ROLLBACK");
  } catch {
    // Evita mascarar o erro original caso nenhuma transação esteja ativa.
  }
}

function mapRowToPayment(row: PaymentRow): Payment {
  return {
    id: row.id,
    couponId: row.coupon_id,
    idempotencyKey: row.idempotency_key,
    requestHash: row.request_hash,
    stripeSessionId: row.stripe_session_id,
    stripePaymentIntentId: row.stripe_payment_intent_id,
    originalAmountCents: row.original_amount_cents,
    discountCents: row.discount_cents,
    finalAmountCents: row.final_amount_cents,
    refundedAmountCents: row.refunded_amount_cents,
    currency: row.currency,
    isFree: row.is_free === 1,
    status: row.status,
    failureReason: row.failure_reason,
    needsReview: row.needs_review === 1,
    reviewReason: row.review_reason,
    customerName: row.customer_name,
    customerEmail: row.customer_email,
    customerPhone: row.customer_phone,
    checkoutUrl: row.checkout_url,
    paidAt: row.paid_at,
    expiresAt: row.expires_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapRowToPaymentItem(row: PaymentItemRow): PaymentItem {
  return {
    id: row.id,
    paymentId: row.payment_id,
    serviceId: row.service_id,
    serviceNameSnapshot: row.service_name_snapshot,
    unitPriceCents: row.unit_price_cents,
    durationMinutesSnapshot: row.duration_minutes_snapshot,
    createdAt: row.created_at,
  };
}

export function createPaymentRepository(db: DatabaseSync): PaymentRepository {
  const selectByIdStmt = db.prepare(`
    SELECT * FROM payments WHERE id = ?
  `);

  const selectByIdempotencyKeyStmt = db.prepare(`
    SELECT * FROM payments WHERE idempotency_key = ?
  `);

  const selectBySessionIdStmt = db.prepare(`
    SELECT * FROM payments WHERE stripe_session_id = ?
  `);

  const selectByPaymentIntentIdStmt = db.prepare(`
    SELECT * FROM payments WHERE stripe_payment_intent_id = ?
  `);

  const insertWebhookEventStmt = db.prepare(`
    INSERT INTO webhook_events (
      stripe_event_id, type, payment_id, outcome, created_at
    ) VALUES (?, ?, NULL, 'ignored', ?)
    ON CONFLICT(stripe_event_id) DO NOTHING
  `);

  const updateWebhookEventStmt = db.prepare(`
    UPDATE webhook_events
    SET payment_id = ?, outcome = ?
    WHERE stripe_event_id = ?
  `);

  const markNeedsReviewStmt = db.prepare(`
    UPDATE payments
    SET needs_review = 1,
        review_reason = COALESCE(review_reason, ?),
        updated_at = ?
    WHERE id = ?
  `);

  const markPaidFromWebhookStmt = db.prepare(`
    UPDATE payments
    SET status = 'paid',
        stripe_session_id = COALESCE(stripe_session_id, ?),
        stripe_payment_intent_id = COALESCE(stripe_payment_intent_id, ?),
        paid_at = COALESCE(paid_at, ?),
        failure_reason = NULL,
        needs_review = CASE WHEN ? = 1 THEN 1 ELSE needs_review END,
        review_reason = CASE WHEN ? IS NOT NULL THEN COALESCE(review_reason, ?) ELSE review_reason END,
        updated_at = ?
    WHERE id = ? AND status IN ('pending', 'expired', 'failed')
  `);

  const markAsyncFailedStmt = db.prepare(`
    UPDATE payments
    SET status = 'failed',
        failure_reason = 'async_payment_failed',
        updated_at = ?
    WHERE id = ? AND status = 'pending'
  `);

  const markExpiredFromWebhookStmt = db.prepare(`
    UPDATE payments
    SET status = 'expired',
        updated_at = ?
    WHERE id = ? AND status = 'pending'
  `);

  const applyRefundStmt = db.prepare(`
    UPDATE payments
    SET status = ?,
        refunded_amount_cents = MAX(refunded_amount_cents, ?),
        needs_review = CASE WHEN ? = 1 THEN 1 ELSE needs_review END,
        review_reason = CASE WHEN ? = 1 THEN COALESCE(review_reason, 'refund_exceeds_amount') ELSE review_reason END,
        updated_at = ?
    WHERE id = ? AND status IN ('paid', 'partially_refunded')
  `);

  const selectItemsByPaymentIdStmt = db.prepare(`
    SELECT * FROM payment_items WHERE payment_id = ? ORDER BY rowid ASC
  `);

  const insertPendingPaymentStmt = db.prepare(`
    INSERT INTO payments (
      id, coupon_id, idempotency_key, request_hash,
      original_amount_cents, discount_cents, final_amount_cents,
      currency, is_free, status,
      customer_name, customer_email, customer_phone,
      expires_at, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, 'brl', 0, 'pending', ?, ?, ?, ?, ?, ?)
    ON CONFLICT(idempotency_key) DO NOTHING
  `);

  const insertFreePaymentStmt = db.prepare(`
    INSERT INTO payments (
      id, coupon_id, idempotency_key, request_hash,
      original_amount_cents, discount_cents, final_amount_cents,
      currency, is_free, status,
      customer_name, customer_email, customer_phone,
      paid_at, expires_at, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, 0, 'brl', 1, 'paid', ?, ?, ?, ?, NULL, ?, ?)
    ON CONFLICT(idempotency_key) DO NOTHING
  `);

  const insertItemStmt = db.prepare(`
    INSERT INTO payment_items (
      id, payment_id, service_id, service_name_snapshot,
      unit_price_cents, duration_minutes_snapshot, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?)
  `);

  const attachStripeSessionStmt = db.prepare(`
    UPDATE payments
    SET stripe_session_id = ?, checkout_url = ?, updated_at = ?
    WHERE id = ? AND status = 'pending' AND is_free = 0 AND stripe_session_id IS NULL
  `);

  const markSessionCreationFailedStmt = db.prepare(`
    UPDATE payments
    SET status = 'failed', failure_reason = 'stripe_session_creation_failed', updated_at = ?
    WHERE id = ? AND status = 'pending' AND is_free = 0
  `);

  const markFreePaymentRefundedStmt = db.prepare(`
    UPDATE payments
    SET status = 'refunded', refunded_amount_cents = 0, updated_at = ?
    WHERE id = ? AND is_free = 1 AND status = 'paid'
  `);

  const expireStalePaymentsStmt = db.prepare(`
    UPDATE payments
    SET status = 'expired', updated_at = ?
    WHERE status = 'pending' AND is_free = 0 AND expires_at < ?
  `);

  function hydrateWithItems(row: PaymentRow): PaymentWithItems {
    const itemRows = selectItemsByPaymentIdStmt.all(
      row.id
    ) as unknown as PaymentItemRow[];
    return {
      ...mapRowToPayment(row),
      items: itemRows.map(mapRowToPaymentItem),
    };
  }

  function findByIdInternal(paymentId: string): PaymentWithItems | null {
    const row = selectByIdStmt.get(paymentId) as unknown as
      | PaymentRow
      | undefined;
    return row ? hydrateWithItems(row) : null;
  }

  function runInImmediateTransaction<T>(fn: () => T): T {
    db.exec("BEGIN IMMEDIATE");
    let committed = false;
    try {
      const result = fn();
      db.exec("COMMIT");
      committed = true;
      return result;
    } catch (err) {
      if (!committed) {
        safeRollback(db);
      }
      throw err;
    }
  }

  function insertPaymentWithItems(
    kind: "pending" | "free",
    id: string,
    idempotencyKey: string | null,
    items: CreatePaymentItemInput[],
    normalizedNow: string,
    insertPayment: () => { changes: number | bigint }
  ): CreatePaymentResult {
    return runInImmediateTransaction(() => {
      const result = insertPayment();

      if (Number(result.changes) === 0) {
        if (!idempotencyKey) {
          throw new Error(
            `Failed to insert ${kind} payment "${id}" without idempotency key`
          );
        }
        const existing = selectByIdempotencyKeyStmt.get(
          idempotencyKey
        ) as unknown as PaymentRow | undefined;
        if (!existing) {
          throw new Error(
            `Idempotency conflict reported for key "${idempotencyKey}", but record not found`
          );
        }
        return { created: false, payment: hydrateWithItems(existing) };
      }

      for (const item of items) {
        insertItemStmt.run(
          item.id,
          id,
          item.serviceId,
          item.serviceNameSnapshot,
          item.unitPriceCents,
          item.durationMinutesSnapshot,
          normalizedNow
        );
      }

      const created = selectByIdStmt.get(id) as unknown as PaymentRow;
      return { created: true, payment: hydrateWithItems(created) };
    });
  }

  return {
    createPendingPayment(input: CreatePendingPaymentInput): CreatePaymentResult {
      if (input.items.length === 0) {
        throw new Error("Payment must contain at least one item");
      }
      const normalizedNow = normalizeUtcIso(input.nowIso, "nowIso");
      const normalizedExpiresAt = normalizeUtcIso(input.expiresAt, "expiresAt");

      return insertPaymentWithItems(
        "pending",
        input.id,
        input.idempotencyKey,
        input.items,
        normalizedNow,
        () =>
          insertPendingPaymentStmt.run(
            input.id,
            input.couponId,
            input.idempotencyKey,
            input.requestHash,
            input.originalAmountCents,
            input.discountCents,
            input.finalAmountCents,
            input.customerName,
            input.customerEmail,
            input.customerPhone,
            normalizedExpiresAt,
            normalizedNow,
            normalizedNow
          )
      );
    },

    createFreePayment(input: CreateFreePaymentInput): CreatePaymentResult {
      if (input.items.length === 0) {
        throw new Error("Payment must contain at least one item");
      }
      const normalizedNow = normalizeUtcIso(input.nowIso, "nowIso");

      return insertPaymentWithItems(
        "free",
        input.id,
        input.idempotencyKey,
        input.items,
        normalizedNow,
        () =>
          insertFreePaymentStmt.run(
            input.id,
            input.couponId,
            input.idempotencyKey,
            input.requestHash,
            input.originalAmountCents,
            input.discountCents,
            input.customerName,
            input.customerEmail,
            input.customerPhone,
            normalizedNow,
            normalizedNow,
            normalizedNow
          )
      );
    },

    attachStripeSession(
      paymentId: string,
      stripeSessionId: string,
      checkoutUrl: string,
      nowIso: string
    ): boolean {
      const normalizedNow = normalizeUtcIso(nowIso, "nowIso");
      const result = attachStripeSessionStmt.run(
        stripeSessionId,
        checkoutUrl,
        normalizedNow,
        paymentId
      );
      return Number(result.changes) > 0;
    },

    markSessionCreationFailed(paymentId: string, nowIso: string): boolean {
      const normalizedNow = normalizeUtcIso(nowIso, "nowIso");
      const result = markSessionCreationFailedStmt.run(normalizedNow, paymentId);
      return Number(result.changes) > 0;
    },

    markFreePaymentRefunded(
      paymentId: string,
      nowIso: string
    ): PaymentWithItems | null {
      const normalizedNow = normalizeUtcIso(nowIso, "nowIso");
      const result = markFreePaymentRefundedStmt.run(normalizedNow, paymentId);
      if (Number(result.changes) === 0) return null;
      return findByIdInternal(paymentId);
    },

    findById(paymentId: string): PaymentWithItems | null {
      return findByIdInternal(paymentId);
    },

    expireStalePayments(nowIso: string): number {
      const normalizedNow = normalizeUtcIso(nowIso, "nowIso");
      const cutoffIso = new Date(
        Date.parse(normalizedNow) - STALE_PENDING_GRACE_MS
      ).toISOString();
      const result = expireStalePaymentsStmt.run(normalizedNow, cutoffIso);
      return Number(result.changes);
    },

    applyWebhookTransition(
      event: NormalizedWebhookEvent,
      nowIso: string
    ): WebhookTransitionResult {
      const normalizedNow = normalizeUtcIso(nowIso, "nowIso");
      const eventType = event.type === "ignored" ? event.rawType : event.type;

      db.exec("BEGIN IMMEDIATE");
      let settled = false;
      const commit = (): void => {
        db.exec("COMMIT");
        settled = true;
      };
      const rollback = (): void => {
        db.exec("ROLLBACK");
        settled = true;
      };

      try {
        const inserted = insertWebhookEventStmt.run(
          event.eventId,
          eventType,
          normalizedNow
        );
        if (Number(inserted.changes) === 0) {
          commit();
          return { outcome: "duplicate", paymentId: null };
        }

        if (event.type === "ignored") {
          commit();
          return { outcome: "ignored", paymentId: null };
        }

        const findTargetPayment = (): PaymentRow | undefined => {
          if (event.type === "charge.refunded") {
            if (event.paymentIntentId) {
              const byPi = selectByPaymentIntentIdStmt.get(
                event.paymentIntentId
              ) as unknown as PaymentRow | undefined;
              if (byPi) return byPi;
            }
            if (event.paymentIdFromMetadata) {
              return selectByIdStmt.get(event.paymentIdFromMetadata) as unknown as
                | PaymentRow
                | undefined;
            }
            return undefined;
          }

          const bySession = selectBySessionIdStmt.get(
            event.sessionId
          ) as unknown as PaymentRow | undefined;
          if (bySession) return bySession;

          if (event.paymentIdFromMetadata) {
            return selectByIdStmt.get(event.paymentIdFromMetadata) as unknown as
              | PaymentRow
              | undefined;
          }
          return undefined;
        };

        const payment = findTargetPayment();
        if (!payment) {
          commit();
          return { outcome: "ignored", paymentId: null };
        }

        // Pagamento gratuito nunca deve receber webhook da Stripe (Bloco 4 & 6).
        if (payment.is_free === 1) {
          markNeedsReviewStmt.run(
            "free_payment_received_webhook",
            normalizedNow,
            payment.id
          );
          updateWebhookEventStmt.run(payment.id, "ignored", event.eventId);
          commit();
          return {
            outcome: "ignored",
            paymentId: payment.id,
            alert: `Free payment "${payment.id}" received Stripe webhook "${eventType}" (${event.eventId})`,
          };
        }

        const applyPaidTransition = (
          paidEvent: Extract<
            NormalizedWebhookEvent,
            {
              type:
                | "checkout.session.completed"
                | "checkout.session.async_payment_succeeded";
            }
          >
        ): WebhookTransitionResult => {
          if (
            paidEvent.currency !== "brl" ||
            paidEvent.amountTotalCents !== payment.final_amount_cents
          ) {
            markNeedsReviewStmt.run("amount_mismatch", normalizedNow, payment.id);
            updateWebhookEventStmt.run(payment.id, "ignored", event.eventId);
            commit();
            return {
              outcome: "ignored",
              paymentId: payment.id,
              alert: `Amount/currency mismatch on payment "${payment.id}": expected brl/${payment.final_amount_cents}, got ${paidEvent.currency}/${paidEvent.amountTotalCents}`,
            };
          }

          const isLatePayment =
            payment.status === "expired" || payment.status === "failed";
          const isMissingPi = paidEvent.paymentIntentId === null;
          const reviewReason: ReviewReason | null = isLatePayment
            ? "late_payment_after_terminal_state"
            : isMissingPi
              ? "missing_payment_intent"
              : null;
          const flagNeedsReview = reviewReason !== null ? 1 : 0;

          const updated = markPaidFromWebhookStmt.run(
            paidEvent.sessionId,
            paidEvent.paymentIntentId,
            normalizedNow,
            flagNeedsReview,
            reviewReason,
            reviewReason,
            normalizedNow,
            payment.id
          );

          if (Number(updated.changes) === 0) {
            updateWebhookEventStmt.run(payment.id, "ignored", event.eventId);
            commit();
            return { outcome: "ignored", paymentId: payment.id };
          }

          updateWebhookEventStmt.run(payment.id, "applied", event.eventId);
          commit();

          const alerts: string[] = [];
          if (isLatePayment) {
            alerts.push(
              `Late payment accepted for "${payment.id}" from status "${payment.status}"`
            );
          }
          if (isMissingPi) {
            alerts.push(
              `Paid webhook (${event.eventId}) missing payment_intent for payment "${payment.id}"`
            );
          }

          return {
            outcome: "applied",
            paymentId: payment.id,
            ...(alerts.length > 0 ? { alert: alerts.join("; ") } : {}),
          };
        };

        switch (event.type) {
          case "checkout.session.completed": {
            if (event.paymentStatus === "unpaid") {
              updateWebhookEventStmt.run(payment.id, "ignored", event.eventId);
              commit();
              return { outcome: "ignored", paymentId: payment.id };
            }
            if (event.paymentStatus === "no_payment_required") {
              markNeedsReviewStmt.run("amount_mismatch", normalizedNow, payment.id);
              updateWebhookEventStmt.run(payment.id, "ignored", event.eventId);
              commit();
              return {
                outcome: "ignored",
                paymentId: payment.id,
                alert: `Paid checkout received no_payment_required for non-free payment "${payment.id}"`,
              };
            }
            return applyPaidTransition(event);
          }

          case "checkout.session.async_payment_succeeded":
            return applyPaidTransition(event);

          case "checkout.session.async_payment_failed": {
            const updated = markAsyncFailedStmt.run(normalizedNow, payment.id);
            const outcome: WebhookTransitionOutcome =
              Number(updated.changes) > 0 ? "applied" : "ignored";
            updateWebhookEventStmt.run(payment.id, outcome, event.eventId);
            commit();
            return { outcome, paymentId: payment.id };
          }

          case "checkout.session.expired": {
            const updated = markExpiredFromWebhookStmt.run(
              normalizedNow,
              payment.id
            );
            const outcome: WebhookTransitionOutcome =
              Number(updated.changes) > 0 ? "applied" : "ignored";
            updateWebhookEventStmt.run(payment.id, outcome, event.eventId);
            commit();
            return { outcome, paymentId: payment.id };
          }

          case "charge.refunded": {
            const isPrePaidState =
              payment.status === "pending" ||
              payment.status === "expired" ||
              payment.status === "failed";

            if (isPrePaidState && payment.needs_review === 1) {
              updateWebhookEventStmt.run(payment.id, "ignored", event.eventId);
              commit();
              return {
                outcome: "ignored",
                paymentId: payment.id,
                alert: `charge.refunded (${event.eventId}) ignored for ${payment.status} payment "${payment.id}" already flagged needs_review`,
              };
            }

            const shouldRetry =
              payment.needs_review === 0 &&
              (payment.status === "pending" ||
                ((payment.status === "expired" || payment.status === "failed") &&
                  payment.stripe_payment_intent_id === null));

            if (shouldRetry) {
              rollback();
              return { outcome: "retry", paymentId: payment.id };
            }

            if (
              payment.status !== "paid" &&
              payment.status !== "partially_refunded"
            ) {
              updateWebhookEventStmt.run(payment.id, "ignored", event.eventId);
              commit();
              return { outcome: "ignored", paymentId: payment.id };
            }

            const exceedsAmount =
              event.amountRefundedCents > payment.final_amount_cents;
            const clampedRefunded = Math.min(
              Math.max(event.amountRefundedCents, 0),
              payment.final_amount_cents
            );
            const effectiveRefunded = Math.max(
              payment.refunded_amount_cents,
              clampedRefunded
            );
            const isFullyRefunded =
              event.refunded ||
              event.amountRefundedCents >= event.chargeAmountCents ||
              effectiveRefunded >= payment.final_amount_cents;
            const nextStatus: PaymentStatus = isFullyRefunded
              ? "refunded"
              : "partially_refunded";

            applyRefundStmt.run(
              nextStatus,
              clampedRefunded,
              exceedsAmount ? 1 : 0,
              exceedsAmount ? 1 : 0,
              normalizedNow,
              payment.id
            );

            updateWebhookEventStmt.run(payment.id, "applied", event.eventId);
            commit();

            return {
              outcome: "applied",
              paymentId: payment.id,
              ...(exceedsAmount
                ? {
                    alert: `Refund amount ${event.amountRefundedCents} exceeds payment "${payment.id}" final amount ${payment.final_amount_cents}`,
                  }
                : {}),
            };
          }

          default:
            assertNever(event);
        }
      } catch (err) {
        if (!settled) {
          safeRollback(db);
        }
        throw err;
      }
    },
  };
}
