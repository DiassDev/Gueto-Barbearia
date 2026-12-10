import "dotenv/config";
import { createApp } from "./app.ts";
import { checkDatabaseHealth, createDatabase } from "./config/database.ts";
import { loadEnv } from "./config/env.ts";
import { createStripePaymentProvider } from "./providers/stripe.payment-provider.ts";
import { createPaymentRepository } from "./repositories/payment.repository.ts";
import { createServiceRepository } from "./repositories/service.repository.ts";
import { createPaymentService } from "./services/payment.service.ts";

const STALE_SWEEP_INTERVAL_MS = 60 * 1000;

// Composition Root: única camada que conecta infraestrutura (SQLite, Stripe) às rotas HTTP.
const env = loadEnv();
const db = createDatabase(env.dbPath);
const serviceRepository = createServiceRepository(db);
const paymentRepository = createPaymentRepository(db);
const paymentProvider = createStripePaymentProvider({
  stripeSecretKey: env.stripeSecretKey,
  stripeWebhookSecret: env.stripeWebhookSecret,
  enableCard: env.stripeEnableCard,
  enablePix: env.stripeEnablePix,
});
const paymentService = createPaymentService({
  serviceRepository,
  paymentRepository,
  paymentProvider,
  config: {
    expectedLivemode: env.expectedLivemode,
    stripeSuccessUrl: env.stripeSuccessUrl,
    stripeCancelUrl: env.stripeCancelUrl,
    stripeEnableCard: env.stripeEnableCard,
    stripeEnableInstallments: env.stripeEnableInstallments,
    stripeInstallmentsMinAmountCents: env.stripeInstallmentsMinAmountCents,
  },
});

const app = createApp({
  corsOrigin: env.corsOrigin,
  checkDatabase: () => checkDatabaseHealth(db),
  serviceRepository,
  paymentService,
  adminApiKey: env.adminApiKey,
});

const sweepTimer = setInterval(() => {
  try {
    const expiredCount = paymentService.expireStalePayments();
    if (expiredCount > 0) {
      console.log(
        `[backend] Varredura expirou ${expiredCount} pagamento(s) pendente(s).`
      );
    }
  } catch (err) {
    console.error("[backend] Erro na varredura de pagamentos pendentes:", err);
  }
}, STALE_SWEEP_INTERVAL_MS);
sweepTimer.unref();

const server = app.listen(env.port, () => {
  console.log(
    `[backend] Gueto Barbearia API rodando em http://localhost:${env.port}`
  );
});

let isShuttingDown = false;

function shutdown(signal: NodeJS.Signals): void {
  if (isShuttingDown) return;
  isShuttingDown = true;

  console.log(`[backend] Recebido ${signal}. Encerrando servidor e banco...`);
  clearInterval(sweepTimer);

  const forceExitTimer = setTimeout(() => {
    console.error("[backend] Timeout no shutdown gracioso; fechando banco.");
    try {
      db.close();
    } catch {
      // ignora se já fechado
    }
    process.exit(1);
  }, 10_000);
  forceExitTimer.unref();

  server.close(() => {
    clearTimeout(forceExitTimer);
    db.close();
    process.exit(0);
  });
  server.closeIdleConnections();
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));
