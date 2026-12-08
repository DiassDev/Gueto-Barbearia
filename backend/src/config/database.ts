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
// TODO(fase-2): confirmar com o cliente se os 6 preços iniciais são os oficiais (ver docs/pendencias.md #2).
// TODO(fase-4): confirmar duration_minutes reais de cada serviço com a barbearia (ver docs/pendencias.md #3).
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
    // TODO(integracao): alinhar com frontend/src/data/servicesData.ts que usa id "tranças" (ver docs/pendencias.md #1).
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
