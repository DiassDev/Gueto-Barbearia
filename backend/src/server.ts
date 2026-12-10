import "dotenv/config";
import { createApp } from "./app.ts";
import { checkDatabaseHealth, createDatabase } from "./config/database.ts";
import { loadEnv } from "./config/env.ts";
import { createServiceRepository } from "./repositories/service.repository.ts";

// Composition Root: única camada que conecta infraestrutura (SQLite) às rotas HTTP.
const env = loadEnv();
const db = createDatabase(env.dbPath);
const serviceRepository = createServiceRepository(db);

const app = createApp({
  corsOrigin: env.corsOrigin,
  checkDatabase: () => checkDatabaseHealth(db),
  serviceRepository,
});

const server = app.listen(env.port, () => {
  console.log(`[backend] Gueto Barbearia API rodando em http://localhost:${env.port}`);
});

let isShuttingDown = false;

function shutdown(signal: NodeJS.Signals): void {
  if (isShuttingDown) return;
  isShuttingDown = true;

  console.log(`[backend] Recebido ${signal}. Encerrando servidor e banco...`);
  server.close(() => {
    db.close();
    process.exit(0);
  });
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));
