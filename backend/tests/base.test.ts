import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, describe, it } from "node:test";
import type { DatabaseSync } from "node:sqlite";
import type { Express } from "express";
import { createApp } from "../src/app.ts";
import {
  checkDatabaseHealth,
  createDatabase,
  initializeSchema,
  seedServices,
} from "../src/config/database.ts";
import { createServiceRepository } from "../src/repositories/service.repository.ts";

async function withTestServer(
  app: Express,
  run: (baseUrl: string) => Promise<void>
): Promise<void> {
  const server = createServer(app);
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve());
  });

  try {
    const addr = server.address() as AddressInfo;
    await run(`http://127.0.0.1:${addr.port}`);
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  }
}

describe("Spec 00 — Base do Backend", () => {
  let db: DatabaseSync;
  let server: Server;
  let baseUrl: string;

  before(async () => {
    db = createDatabase(":memory:");
    const app = createApp({
      corsOrigin: "http://localhost:5173",
      checkDatabase: () => checkDatabaseHealth(db),
      serviceRepository: createServiceRepository(db),
    });

    server = createServer(app);
    await new Promise<void>((resolve) => {
      server.listen(0, "127.0.0.1", () => resolve());
    });

    const address = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${address.port}`;
  });

  after(async () => {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
    db.close();
  });

  it("CA-01: GET /health retorna 200 com status ok, database connected e timestamp ISO", async () => {
    const response = await fetch(`${baseUrl}/health`);
    const body = (await response.json()) as {
      status: string;
      database: string;
      timestamp: string;
    };

    assert.equal(response.status, 200);
    assert.equal(body.status, "ok");
    assert.equal(body.database, "connected");
    assert.ok(!Number.isNaN(Date.parse(body.timestamp)));
  });

  it("CA-02: boot do banco cria tabela services e popula os 6 serviços oficiais com preços em centavos", () => {
    const rows = db
      .prepare("SELECT id, slug, name, price_cents, active FROM services ORDER BY id ASC")
      .all() as Array<{
      id: string;
      slug: string;
      name: string;
      price_cents: number;
      active: number;
    }>;

    assert.equal(rows.length, 6);

    const priceById = Object.fromEntries(rows.map((r) => [r.id, r.price_cents]));
    assert.deepEqual(priceById, {
      braids: 13000,
      corte: 5000,
      dreads: 12000,
      locs: 10000,
      manutencao: 4000,
      trancas: 11000,
    });
  });

  it("CA-03: executar inicialização e seed mais de uma vez é idempotente", () => {
    initializeSchema(db);
    seedServices(db);
    seedServices(db);

    const result = db.prepare("SELECT COUNT(*) as total FROM services").get() as {
      total: number;
    };

    assert.equal(result.total, 6);
  });

  it("CA-04: GET /services retorna 200 com os 6 serviços ativos no formato do contrato", async () => {
    const response = await fetch(`${baseUrl}/services`);
    const body = (await response.json()) as {
      services: Array<{
        id: string;
        slug: string;
        name: string;
        price_cents: number;
        duration_minutes: number;
        active: boolean;
      }>;
    };

    assert.equal(response.status, 200);
    assert.equal(body.services.length, 6);

    for (const service of body.services) {
      assert.equal(typeof service.id, "string");
      assert.equal(typeof service.slug, "string");
      assert.equal(typeof service.name, "string");
      assert.equal(typeof service.price_cents, "number");
      assert.equal(typeof service.duration_minutes, "number");
      assert.strictEqual(service.active, true);
    }

    const names = body.services.map((s) => s.name);
    const sortedNames = [...names].sort((a, b) => a.localeCompare(b));
    assert.deepEqual(names, sortedNames);
  });

  it("CA-05: rota inexistente retorna 404 com JSON padronizado", async () => {
    const response = await fetch(`${baseUrl}/rota-invalida`);
    const body = (await response.json()) as { error: string };

    assert.equal(response.status, 404);
    assert.deepEqual(body, { error: "Not found" });
  });

  it("CA-01 (falha de banco): GET /health retorna 503 quando banco está fechado", async () => {
    const failingDb = createDatabase(":memory:");
    const failApp = createApp({
      corsOrigin: "http://localhost:5173",
      checkDatabase: () => checkDatabaseHealth(failingDb),
      serviceRepository: createServiceRepository(failingDb),
    });
    failingDb.close();

    await withTestServer(failApp, async (url) => {
      const response = await fetch(`${url}/health`);
      const body = (await response.json()) as {
        status: string;
        database: string;
      };

      assert.equal(response.status, 503);
      assert.equal(body.status, "error");
      assert.equal(body.database, "disconnected");
    });
  });

  it("Spec 5.4: erro inesperado em handler async retorna 500 com JSON padronizado", async () => {
    const brokenApp = createApp({
      corsOrigin: "http://localhost:5173",
      checkDatabase: () => true,
      serviceRepository: {
        async findAllActive() {
          throw new Error("Simulated repository failure");
        },
        findById() {
          return null;
        },
        findActiveByIds() {
          return [];
        },
      },
    });

    await withTestServer(brokenApp, async (url) => {
      const response = await fetch(`${url}/services`);
      const body = (await response.json()) as { error: string };

      assert.equal(response.status, 500);
      assert.deepEqual(body, { error: "Internal server error" });
    });
  });

  it("Repositório: findById retorna serviço existente ou null para ID inexistente", () => {
    const repo = createServiceRepository(db);

    const found = repo.findById("trancas");
    assert.ok(found !== null);
    assert.equal(found.id, "trancas");
    assert.equal(found.price_cents, 11000);
    assert.strictEqual(found.active, true);

    assert.strictEqual(repo.findById("nao-existe"), null);
  });

  it("Repositório: findActiveByIds retorna apenas serviços ativos existentes e [] para array vazio", () => {
    const tempDb = createDatabase(":memory:");
    try {
      tempDb.exec("UPDATE services SET active = 0 WHERE id = 'braids'");
      const repo = createServiceRepository(tempDb);

      assert.deepEqual(repo.findActiveByIds([]), []);

      const found = repo.findActiveByIds([
        "manutencao",
        "corte",
        "manutencao",
        "braids",
        "nao-existe",
      ]);
      assert.ok(Array.isArray(found));
      assert.deepEqual(
        found.map((s) => s.id),
        ["manutencao", "corte"]
      );
      assert.ok(found.every((s) => s.active === true));
    } finally {
      tempDb.close();
    }
  });

  it("Caso de borda: banco rejeita price_cents ou duration_minutes <= 0", () => {
    const insert = db.prepare(`
      INSERT INTO services (id, slug, name, price_cents, duration_minutes, active)
      VALUES (?, ?, ?, ?, ?, 1)
    `);

    assert.throws(() => {
      insert.run("invalido-preco", "invalido-preco", "Inválido", -100, 30);
    });

    assert.throws(() => {
      insert.run("invalido-duracao", "invalido-duracao", "Inválido", 5000, 0);
    });
  });

  it("Caso de borda: GET /services retorna lista vazia quando não há serviços ativos", async () => {
    const emptyDb = createDatabase(":memory:");
    emptyDb.exec("UPDATE services SET active = 0");

    const emptyApp = createApp({
      corsOrigin: "http://localhost:5173",
      checkDatabase: () => checkDatabaseHealth(emptyDb),
      serviceRepository: createServiceRepository(emptyDb),
    });

    try {
      await withTestServer(emptyApp, async (url) => {
        const response = await fetch(`${url}/services`);
        const body = (await response.json()) as { services: unknown[] };

        assert.equal(response.status, 200);
        assert.deepEqual(body, { services: [] });
      });
    } finally {
      emptyDb.close();
    }
  });

  it("Segurança: resposta não expõe header X-Powered-By e JSON malformado retorna 400", async () => {
    const healthRes = await fetch(`${baseUrl}/health`);
    assert.strictEqual(healthRes.headers.get("x-powered-by"), null);

    const badJsonRes = await fetch(`${baseUrl}/health`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{json-quebrado",
    });
    const body = (await badJsonRes.json()) as { error: string };

    assert.equal(badJsonRes.status, 400);
    assert.deepEqual(body, { error: "Invalid JSON payload" });
  });
});
