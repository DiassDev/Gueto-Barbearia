import { STRIPE_MIN_AMOUNT_CENTS } from "./constants.ts";

const DIGITS_ONLY = /^\d+$/;

export interface EnvConfig {
  port: number;
  dbPath: string;
  corsOrigin: string;
  frontendUrl: string;
  stripeSecretKey: string;
  stripeWebhookSecret: string;
  expectedLivemode: boolean;
  stripeSuccessUrl: string;
  stripeCancelUrl: string;
  stripeEnableCard: boolean;
  stripeEnablePix: boolean;
  stripeEnableInstallments: boolean;
  stripeInstallmentsMinAmountCents: number;
  adminApiKey: string | undefined;
}

function parsePort(raw: string | undefined): number {
  const value = raw?.trim() || "3333";
  const parsed = DIGITS_ONLY.test(value) ? Number(value) : NaN;

  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 65535) {
    throw new Error(`Invalid PORT environment variable: "${value}"`);
  }

  return parsed;
}

function parseBoolean(
  name: string,
  raw: string | undefined,
  defaultValue: boolean
): boolean {
  const trimmed = raw?.trim();
  if (!trimmed) return defaultValue;

  const normalized = trimmed.toLowerCase();
  if (normalized === "true") return true;
  if (normalized === "false") return false;

  throw new Error(
    `Invalid ${name} environment variable: "${trimmed}" (expected "true" or "false")`
  );
}

function parseInstallmentsMinAmountCents(raw: string | undefined): number {
  const trimmed = raw?.trim();
  if (!trimmed) return 10000;

  const parsed = DIGITS_ONLY.test(trimmed) ? Number(trimmed) : NaN;
  if (!Number.isSafeInteger(parsed) || parsed < STRIPE_MIN_AMOUNT_CENTS) {
    throw new Error(
      `Invalid STRIPE_INSTALLMENTS_MIN_AMOUNT_CENTS environment variable: "${trimmed}" (expected integer >= ${STRIPE_MIN_AMOUNT_CENTS})`
    );
  }

  return parsed;
}

function assertHttpUrl(name: string, value: string): string {
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new Error(`Invalid ${name} environment variable: "${value}"`);
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(
      `Invalid ${name} environment variable: "${value}" (expected http or https URL)`
    );
  }

  return value;
}

export function buildStripeReturnUrl(template: string, paymentId: string): string {
  if (template.includes("{PAYMENT_ID}")) {
    return template.replaceAll("{PAYMENT_ID}", encodeURIComponent(paymentId));
  }

  // Usa a URL API para inserir o parâmetro antes de um eventual #fragment.
  const url = new URL(template);
  url.searchParams.set("payment_id", paymentId);
  return url.toString();
}

export function loadEnv(
  source: Record<string, string | undefined> = process.env
): EnvConfig {
  const port = parsePort(source.PORT);
  const dbPath = source.DB_PATH?.trim() || "./data/gueto.db";
  const corsOrigin = source.CORS_ORIGIN?.trim() || "http://localhost:5173";

  const explicitFrontendUrl = source.FRONTEND_URL?.trim();
  const frontendUrl = assertHttpUrl(
    explicitFrontendUrl ? "FRONTEND_URL" : "FRONTEND_URL (derived from CORS_ORIGIN)",
    explicitFrontendUrl || corsOrigin
  ).replace(/\/+$/, "");

  const stripeSecretKey = source.STRIPE_SECRET_KEY?.trim() ?? "";
  if (
    !stripeSecretKey.startsWith("sk_test_") &&
    !stripeSecretKey.startsWith("sk_live_")
  ) {
    throw new Error(
      'Invalid or missing STRIPE_SECRET_KEY (must start with "sk_test_" or "sk_live_")'
    );
  }
  const expectedLivemode = stripeSecretKey.startsWith("sk_live_");

  const stripeWebhookSecret = source.STRIPE_WEBHOOK_SECRET?.trim() ?? "";
  if (!stripeWebhookSecret.startsWith("whsec_")) {
    throw new Error(
      'Invalid or missing STRIPE_WEBHOOK_SECRET (must start with "whsec_")'
    );
  }

  const stripeSuccessUrl = assertHttpUrl(
    "STRIPE_SUCCESS_URL",
    source.STRIPE_SUCCESS_URL?.trim() ||
      `${frontendUrl}/agendamento/sucesso?payment_id={PAYMENT_ID}`
  );
  const stripeCancelUrl = assertHttpUrl(
    "STRIPE_CANCEL_URL",
    source.STRIPE_CANCEL_URL?.trim() ||
      `${frontendUrl}/agendamento/cancelado?payment_id={PAYMENT_ID}`
  );

  const stripeEnableCard = parseBoolean(
    "STRIPE_ENABLE_CARD",
    source.STRIPE_ENABLE_CARD,
    true
  );
  const stripeEnablePix = parseBoolean(
    "STRIPE_ENABLE_PIX",
    source.STRIPE_ENABLE_PIX,
    true
  );

  if (!stripeEnableCard && !stripeEnablePix) {
    throw new Error(
      "At least one payment method must be enabled (STRIPE_ENABLE_CARD or STRIPE_ENABLE_PIX)"
    );
  }

  const stripeEnableInstallments = parseBoolean(
    "STRIPE_ENABLE_INSTALLMENTS",
    source.STRIPE_ENABLE_INSTALLMENTS,
    false
  );
  const stripeInstallmentsMinAmountCents = parseInstallmentsMinAmountCents(
    source.STRIPE_INSTALLMENTS_MIN_AMOUNT_CENTS
  );

  const rawAdminApiKey = source.ADMIN_API_KEY?.trim();
  const adminApiKey = rawAdminApiKey ? rawAdminApiKey : undefined;

  return {
    port,
    dbPath,
    corsOrigin,
    frontendUrl,
    stripeSecretKey,
    stripeWebhookSecret,
    expectedLivemode,
    stripeSuccessUrl,
    stripeCancelUrl,
    stripeEnableCard,
    stripeEnablePix,
    stripeEnableInstallments,
    stripeInstallmentsMinAmountCents,
    adminApiKey,
  };
}
