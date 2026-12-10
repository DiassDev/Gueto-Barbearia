import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";

interface ServiceSeed {
  id: string;
  slug: string;
  name: string;
  price_cents: number;
  duration_minutes: number;
}

// Preços vivem no backend em centavos (fonte única de verdade para evitar
// manipulação de valor no frontend e erros de arredondamento com float).
// Massa de exemplo para desenvolvimento local e testes; em produção o catálogo
// é 100% dinâmico via CRUD Admin (ver ADR-05 em docs/backend/backend-plan.md).
const DEFAULT_SERVICES_SEED: ServiceSeed[] = [
  {
    id: "corte",
    slug: "corte",
    name: "Cortes de Cabelo",
    price_cents: 5000,
    duration_minutes: 45,
  },
  {
    id: "manutencao",
    slug: "manutencao",
    name: "Manutenção",
    price_cents: 4000,
    duration_minutes: 30,
  },
  {
    id: "dreads",
    slug: "dreads",
    name: "Dreads",
    price_cents: 12000,
    duration_minutes: 120,
  },
  {
    id: "locs",
    slug: "locs",
    name: "Locs",
    price_cents: 10000,
    duration_minutes: 90,
  },
  {
    // Slug normalizado em ASCII (sem cedilha) para uso seguro em URLs e metadados da Stripe.
    // TODO(fase-2): remover após frontend apagar servicesData.ts ("tranças") e consumir GET /services (ver docs/pendencias.md #1).
    id: "trancas",
    slug: "trancas",
    name: "Tranças",
    price_cents: 11000,
    duration_minutes: 90,
  },
  {
    id: "braids",
    slug: "braids",
    name: "Braids",
    price_cents: 13000,
    duration_minutes: 120,
  },
];

export function initializeSchema(db: DatabaseSync): void {
  // active usa INTEGER (0/1) porque SQLite não tem tipo BOOLEAN nativo;
  // CHECK constraints garantem integridade e mantêm compatibilidade com PostgreSQL.
  db.exec(`
    CREATE TABLE IF NOT EXISTS services (
      id TEXT PRIMARY KEY,
      slug TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      price_cents INTEGER NOT NULL CHECK (price_cents > 0),
      duration_minutes INTEGER NOT NULL CHECK (duration_minutes > 0),
      active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1))
    );

    CREATE TABLE IF NOT EXISTS payments (
      id TEXT PRIMARY KEY,
      coupon_id TEXT,

      idempotency_key TEXT UNIQUE,
      request_hash TEXT,

      stripe_session_id TEXT UNIQUE,
      stripe_payment_intent_id TEXT UNIQUE,

      original_amount_cents INTEGER NOT NULL CHECK (original_amount_cents > 0),
      discount_cents        INTEGER NOT NULL DEFAULT 0 CHECK (discount_cents >= 0),
      final_amount_cents    INTEGER NOT NULL CHECK (final_amount_cents >= 0),
      refunded_amount_cents INTEGER NOT NULL DEFAULT 0 CHECK (refunded_amount_cents >= 0),
      currency TEXT NOT NULL DEFAULT 'brl' CHECK (currency = 'brl'),

      is_free INTEGER NOT NULL DEFAULT 0 CHECK (is_free IN (0, 1)),

      status TEXT NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending', 'paid', 'partially_refunded', 'refunded', 'expired', 'failed')),

      failure_reason TEXT
        CHECK (failure_reason IS NULL OR failure_reason IN
          ('stripe_session_creation_failed', 'async_payment_failed')),

      needs_review INTEGER NOT NULL DEFAULT 0 CHECK (needs_review IN (0, 1)),
      review_reason TEXT
        CHECK (review_reason IS NULL OR review_reason IN
          ('amount_mismatch',
           'missing_payment_intent',
           'late_payment_after_terminal_state',
           'duplicate_booking_payment',
           'free_payment_received_webhook',
           'refund_exceeds_amount')),

      customer_name  TEXT NOT NULL,
      customer_email TEXT NOT NULL,
      customer_phone TEXT NOT NULL,
      checkout_url   TEXT,
      paid_at        TEXT,
      expires_at     TEXT,
      created_at     TEXT NOT NULL,
      updated_at     TEXT NOT NULL,

      CHECK (final_amount_cents = original_amount_cents - discount_cents),
      CHECK (refunded_amount_cents <= final_amount_cents),
      CHECK (
        (is_free = 1 AND final_amount_cents = 0 AND refunded_amount_cents = 0
           AND status IN ('paid', 'refunded')
           AND stripe_session_id IS NULL AND stripe_payment_intent_id IS NULL)
        OR
        (is_free = 0 AND final_amount_cents > 0)
      ),
      CHECK (failure_reason IS NULL OR status = 'failed'),
      CHECK (needs_review = 0 OR review_reason IS NOT NULL),
      CHECK (is_free = 1 OR expires_at IS NOT NULL),
      CHECK (
        (idempotency_key IS NULL AND request_hash IS NULL)
        OR
        (idempotency_key IS NOT NULL AND request_hash IS NOT NULL)
      )
    );

    CREATE TABLE IF NOT EXISTS payment_items (
      id TEXT PRIMARY KEY,
      payment_id TEXT NOT NULL REFERENCES payments(id) ON DELETE CASCADE,
      service_id TEXT NOT NULL REFERENCES services(id),
      service_name_snapshot TEXT NOT NULL,
      unit_price_cents INTEGER NOT NULL CHECK (unit_price_cents > 0),
      duration_minutes_snapshot INTEGER NOT NULL CHECK (duration_minutes_snapshot > 0),
      created_at TEXT NOT NULL,
      UNIQUE (payment_id, service_id)
    );

    CREATE TABLE IF NOT EXISTS webhook_events (
      stripe_event_id TEXT PRIMARY KEY,
      type TEXT NOT NULL,
      payment_id TEXT REFERENCES payments(id),
      outcome TEXT NOT NULL CHECK (outcome IN ('applied', 'ignored')),
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_payments_status ON payments(status);
    CREATE INDEX IF NOT EXISTS idx_payments_needs_review ON payments(needs_review) WHERE needs_review = 1;
    CREATE INDEX IF NOT EXISTS idx_payments_pending_expires ON payments(status, expires_at) WHERE status = 'pending';
    CREATE INDEX IF NOT EXISTS idx_payment_items_payment_id ON payment_items(payment_id);
    CREATE INDEX IF NOT EXISTS idx_payment_items_service_id ON payment_items(service_id);
    CREATE INDEX IF NOT EXISTS idx_webhook_events_created_at ON webhook_events(created_at);
    CREATE INDEX IF NOT EXISTS idx_webhook_events_payment_id ON webhook_events(payment_id) WHERE payment_id IS NOT NULL;
  `);
}

export function seedServices(db: DatabaseSync): void {
  const insert = db.prepare(`
    INSERT OR IGNORE INTO services (id, slug, name, price_cents, duration_minutes, active)
    VALUES (?, ?, ?, ?, ?, 1)
  `);

  for (const service of DEFAULT_SERVICES_SEED) {
    insert.run(
      service.id,
      service.slug,
      service.name,
      service.price_cents,
      service.duration_minutes
    );
  }
}

export function createDatabase(dbPath: string): DatabaseSync {
  const isMemory = dbPath === ":memory:";

  if (!isMemory) {
    mkdirSync(dirname(dbPath), { recursive: true });
  }

  const db = new DatabaseSync(dbPath);
  // SQLite desativa FKs por padrão; ativar garante integridade nas próximas fases.
  db.exec("PRAGMA foreign_keys = ON;");
  // Evita SQLITE_BUSY quando webhooks concorrem em transações BEGIN IMMEDIATE.
  db.exec("PRAGMA busy_timeout = 5000;");
  if (!isMemory) {
    // WAL permite leituras simultâneas durante escritas sem bloquear requisições.
    db.exec("PRAGMA journal_mode = WAL;");
  }

  initializeSchema(db);
  seedServices(db);

  return db;
}

export function checkDatabaseHealth(db: DatabaseSync): boolean {
  try {
    db.prepare("SELECT 1").get();
    return true;
  } catch (err) {
    console.error("[database] Health check failed:", err);
    return false;
  }
}
