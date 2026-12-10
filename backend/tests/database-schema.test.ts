import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import type { DatabaseSync, SQLInputValue } from "node:sqlite";
import { createDatabase, initializeSchema } from "../src/config/database.ts";

const NOW = "2026-12-10T15:00:00.000Z";

// Sempre exigir a mensagem exata do SQLite: sem regex, qualquer erro (ex.: coluna
// digitada errada) faria o teste passar sem validar a constraint (falso positivo).
const CHECK_FAILED = /CHECK constraint failed/;
const FK_FAILED = /FOREIGN KEY constraint failed/;
const UNIQUE_FAILED = /UNIQUE constraint failed/;

type Row = Record<string, SQLInputValue>;

/** Pagamento `pending` não gratuito válido; cada teste sobrescreve só o que quer violar. */
function validPayment(overrides: Row = {}): Row {
  return {
    id: "pay-1",
    original_amount_cents: 5000,
    discount_cents: 0,
    final_amount_cents: 5000,
    customer_name: "João Silva",
    customer_email: "joao@email.com",
    customer_phone: "24999998888",
    expires_at: "2026-12-10T15:30:00.000Z",
    created_at: NOW,
    updated_at: NOW,
    ...overrides,
  };
}

/** Pagamento gratuito (cupom 100% — Caminho A) válido. */
function validFreePayment(overrides: Row = {}): Row {
  return validPayment({
    id: "pay-free",
    discount_cents: 5000,
    final_amount_cents: 0,
    is_free: 1,
    status: "paid",
    paid_at: NOW,
    expires_at: null,
    ...overrides,
  });
}

function validItem(overrides: Row = {}): Row {
  return {
    id: "item-1",
    payment_id: "pay-1",
    service_id: "corte",
    service_name_snapshot: "Cortes de Cabelo",
    unit_price_cents: 5000,
    duration_minutes_snapshot: 45,
    created_at: NOW,
    ...overrides,
  };
}

function insert(db: DatabaseSync, table: string, row: Row): void {
  const columns = Object.keys(row);
  const placeholders = columns.map(() => "?").join(", ");
  db.prepare(
    `INSERT INTO ${table} (${columns.join(", ")}) VALUES (${placeholders})`
  ).run(...columns.map((c) => row[c]));
}

describe("Schema SQLite — Fase 2 (Bloco 6)", () => {
  let db: DatabaseSync;

  beforeEach(() => {
    db = createDatabase(":memory:");
  });

  afterEach(() => {
    db.close();
  });

  describe("Estrutura & PRAGMAs", () => {
    it("aplica PRAGMA foreign_keys=ON e busy_timeout=5000", () => {
      const fk = db.prepare("PRAGMA foreign_keys").get() as { foreign_keys: number };
      const busy = db.prepare("PRAGMA busy_timeout").get() as { timeout: number };
      assert.equal(fk.foreign_keys, 1);
      assert.equal(busy.timeout, 5000);
    });

    it("cria as 4 tabelas e é idempotente ao reexecutar initializeSchema", () => {
      initializeSchema(db);
      initializeSchema(db);

      const tables = db
        .prepare(
          "SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('services', 'payments', 'payment_items', 'webhook_events') ORDER BY name"
        )
        .all() as Array<{ name: string }>;

      assert.deepEqual(
        tables.map((t) => t.name),
        ["payment_items", "payments", "services", "webhook_events"]
      );
    });

    it("cria os 7 índices do Bloco 6", () => {
      const indexes = db
        .prepare(
          "SELECT name FROM sqlite_master WHERE type = 'index' AND name LIKE 'idx_%' ORDER BY name"
        )
        .all() as Array<{ name: string }>;

      assert.deepEqual(
        indexes.map((i) => i.name),
        [
          "idx_payment_items_payment_id",
          "idx_payment_items_service_id",
          "idx_payments_needs_review",
          "idx_payments_pending_expires",
          "idx_payments_status",
          "idx_webhook_events_created_at",
          "idx_webhook_events_payment_id",
        ]
      );
    });
  });

  describe("Inserções válidas", () => {
    it("aceita pagamento pending com idempotency_key + request_hash, item e webhook_event", () => {
      insert(db, "payments", validPayment({ idempotency_key: "idem-1", request_hash: "hash-1" }));
      insert(db, "payment_items", validItem());
      insert(db, "webhook_events", {
        stripe_event_id: "evt_1",
        type: "checkout.session.completed",
        payment_id: "pay-1",
        outcome: "applied",
        created_at: NOW,
      });

      const row = db
        .prepare("SELECT status, is_free, currency, refunded_amount_cents, needs_review FROM payments WHERE id = 'pay-1'")
        .get();
      assert.deepEqual({ ...row }, {
        status: "pending",
        is_free: 0,
        currency: "brl",
        refunded_amount_cents: 0,
        needs_review: 0,
      });
    });

    it("aceita múltiplos pagamentos sem idempotency_key (NULLs não colidem no UNIQUE)", () => {
      insert(db, "payments", validPayment({ id: "pay-a" }));
      insert(db, "payments", validPayment({ id: "pay-b" }));

      const count = db.prepare("SELECT COUNT(*) AS n FROM payments").get() as { n: number };
      assert.equal(count.n, 2);
    });

    it("aceita pagamento gratuito (is_free=1, paid) e seu estorno lógico (refunded)", () => {
      insert(db, "payments", validFreePayment());
      db.prepare("UPDATE payments SET status = 'refunded' WHERE id = 'pay-free'").run();

      const row = db.prepare("SELECT status FROM payments WHERE id = 'pay-free'").get();
      assert.deepEqual({ ...row }, { status: "refunded" });
    });

    it("aceita review_reason 'missing_payment_intent' com needs_review=1", () => {
      insert(db, "payments", validPayment());
      db.prepare(
        `UPDATE payments
         SET status = 'paid', needs_review = 1, review_reason = 'missing_payment_intent', paid_at = ?
         WHERE id = 'pay-1'`
      ).run(NOW);

      const row = db
        .prepare("SELECT status, needs_review, review_reason FROM payments WHERE id = 'pay-1'")
        .get();
      assert.deepEqual({ ...row }, {
        status: "paid",
        needs_review: 1,
        review_reason: "missing_payment_intent",
      });
    });

    it("aceita failure_reason quando status = 'failed'", () => {
      insert(db, "payments", validPayment({ status: "failed", failure_reason: "stripe_session_creation_failed" }));
    });
  });

  describe("CHECK constraints em payments", () => {
    const violations: Array<[string, Row]> = [
      ["idempotency_key sem request_hash", { idempotency_key: "only-key" }],
      ["request_hash sem idempotency_key", { request_hash: "only-hash" }],
      ["status fora da lista", { status: "canceled" }],
      ["currency diferente de brl", { currency: "usd" }],
      ["final_amount_cents ≠ original − discount", { discount_cents: 100 }],
      ["final_amount_cents negativo", { discount_cents: 6000, final_amount_cents: -1000 }],
      ["original_amount_cents = 0", { original_amount_cents: 0, final_amount_cents: 0 }],
      ["refunded_amount_cents > final_amount_cents", { refunded_amount_cents: 5001 }],
      ["failure_reason com status pending", { failure_reason: "async_payment_failed" }],
      ["failure_reason fora da lista", { status: "failed", failure_reason: "card_declined" }],
      ["needs_review = 1 sem review_reason", { needs_review: 1 }],
      ["review_reason fora da lista", { needs_review: 1, review_reason: "whatever" }],
      ["needs_review fora de 0/1", { needs_review: 2, review_reason: "amount_mismatch" }],
      ["is_free = 0 com final_amount_cents = 0", { discount_cents: 5000, final_amount_cents: 0 }],
      ["is_free = 0 sem expires_at", { expires_at: null }],
    ];

    for (const [label, overrides] of violations) {
      it(`rejeita ${label}`, () => {
        assert.throws(() => insert(db, "payments", validPayment(overrides)), CHECK_FAILED);
      });
    }
  });

  describe("CHECK constraints do pagamento gratuito (is_free = 1)", () => {
    const violations: Array<[string, Row]> = [
      ["status pending", { status: "pending" }],
      ["final_amount_cents > 0", { discount_cents: 0, final_amount_cents: 5000 }],
      ["stripe_session_id preenchido", { stripe_session_id: "cs_test_1" }],
      ["stripe_payment_intent_id preenchido", { stripe_payment_intent_id: "pi_test_1" }],
    ];

    for (const [label, overrides] of violations) {
      it(`rejeita ${label}`, () => {
        assert.throws(() => insert(db, "payments", validFreePayment(overrides)), CHECK_FAILED);
      });
    }
  });

  describe("UNIQUE, FKs e CASCADE", () => {
    it("rejeita idempotency_key duplicada", () => {
      insert(db, "payments", validPayment({ id: "pay-a", idempotency_key: "k", request_hash: "h" }));
      assert.throws(
        () => insert(db, "payments", validPayment({ id: "pay-b", idempotency_key: "k", request_hash: "h" })),
        UNIQUE_FAILED
      );
    });

    it("rejeita stripe_session_id e stripe_payment_intent_id duplicados", () => {
      insert(db, "payments", validPayment({ id: "pay-a", stripe_session_id: "cs_1", stripe_payment_intent_id: "pi_1" }));
      assert.throws(
        () => insert(db, "payments", validPayment({ id: "pay-b", stripe_session_id: "cs_1" })),
        UNIQUE_FAILED
      );
      assert.throws(
        () => insert(db, "payments", validPayment({ id: "pay-c", stripe_payment_intent_id: "pi_1" })),
        UNIQUE_FAILED
      );
    });

    it("rejeita o mesmo serviço duas vezes no mesmo pagamento (payment_id, service_id)", () => {
      insert(db, "payments", validPayment());
      insert(db, "payment_items", validItem());
      assert.throws(() => insert(db, "payment_items", validItem({ id: "item-2" })), UNIQUE_FAILED);
    });

    it("rejeita payment_items com unit_price_cents ou duration_minutes_snapshot <= 0", () => {
      insert(db, "payments", validPayment());
      assert.throws(() => insert(db, "payment_items", validItem({ unit_price_cents: 0 })), CHECK_FAILED);
      assert.throws(
        () => insert(db, "payment_items", validItem({ duration_minutes_snapshot: 0 })),
        CHECK_FAILED
      );
    });

    it("rejeita payment_items com service_id ou payment_id inexistentes", () => {
      insert(db, "payments", validPayment());
      assert.throws(
        () => insert(db, "payment_items", validItem({ service_id: "servico-inexistente" })),
        FK_FAILED
      );
      assert.throws(
        () => insert(db, "payment_items", validItem({ payment_id: "pay-inexistente" })),
        FK_FAILED
      );
    });

    it("ON DELETE CASCADE remove payment_items junto com o pagamento", () => {
      insert(db, "payments", validPayment());
      insert(db, "payment_items", validItem());
      insert(db, "payment_items", validItem({ id: "item-2", service_id: "manutencao" }));

      db.prepare("DELETE FROM payments WHERE id = 'pay-1'").run();

      const count = db.prepare("SELECT COUNT(*) AS n FROM payment_items").get() as { n: number };
      assert.equal(count.n, 0);
    });

    it("webhook_events rejeita outcome inválido, evento duplicado e payment_id inexistente; aceita payment_id NULL", () => {
      const event = {
        stripe_event_id: "evt_1",
        type: "charge.refunded",
        payment_id: null,
        outcome: "ignored",
        created_at: NOW,
      };
      insert(db, "webhook_events", event);

      assert.throws(() => insert(db, "webhook_events", event), UNIQUE_FAILED);
      assert.throws(
        () => insert(db, "webhook_events", { ...event, stripe_event_id: "evt_2", outcome: "duplicate" }),
        CHECK_FAILED
      );
      assert.throws(
        () => insert(db, "webhook_events", { ...event, stripe_event_id: "evt_3", payment_id: "pay-inexistente" }),
        FK_FAILED
      );
    });
  });
});
