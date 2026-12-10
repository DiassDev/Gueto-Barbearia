import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { STRIPE_MIN_AMOUNT_CENTS } from "../src/config/constants.ts";
import { buildStripeReturnUrl, loadEnv } from "../src/config/env.ts";

const MINIMAL_VALID_ENV = {
  STRIPE_SECRET_KEY: "sk_test_123456",
  STRIPE_WEBHOOK_SECRET: "whsec_123456",
};

describe("Configuração — loadEnv() (Bloco 8)", () => {
  it("aplica todos os defaults seguros com apenas as variáveis obrigatórias da Stripe", () => {
    const config = loadEnv(MINIMAL_VALID_ENV);

    assert.equal(config.port, 3333);
    assert.equal(config.dbPath, "./data/gueto.db");
    assert.equal(config.corsOrigin, "http://localhost:5173");
    assert.equal(config.frontendUrl, "http://localhost:5173");
    assert.equal(config.stripeSecretKey, "sk_test_123456");
    assert.equal(config.stripeWebhookSecret, "whsec_123456");
    assert.equal(config.expectedLivemode, false);
    assert.equal(
      config.stripeSuccessUrl,
      "http://localhost:5173/agendamento/sucesso?payment_id={PAYMENT_ID}"
    );
    assert.equal(
      config.stripeCancelUrl,
      "http://localhost:5173/agendamento/cancelado?payment_id={PAYMENT_ID}"
    );
    assert.equal(config.stripeEnableCard, true);
    assert.equal(config.stripeEnablePix, true);
    assert.equal(config.stripeEnableInstallments, false);
    assert.equal(config.stripeInstallmentsMinAmountCents, 10000);
    assert.equal(config.adminApiKey, undefined);
  });

  it("deriva expectedLivemode=true para sk_live_ e remove barra final de FRONTEND_URL", () => {
    const config = loadEnv({
      ...MINIMAL_VALID_ENV,
      STRIPE_SECRET_KEY: "sk_live_prod",
      FRONTEND_URL: "https://guetobarbearia.com.br/",
      STRIPE_ENABLE_CARD: "true",
      STRIPE_ENABLE_PIX: "false",
      STRIPE_ENABLE_INSTALLMENTS: "true",
      STRIPE_INSTALLMENTS_MIN_AMOUNT_CENTS: "15000",
      ADMIN_API_KEY: "  super-secret  ",
    });

    assert.equal(config.expectedLivemode, true);
    assert.equal(config.frontendUrl, "https://guetobarbearia.com.br");
    assert.equal(
      config.stripeSuccessUrl,
      "https://guetobarbearia.com.br/agendamento/sucesso?payment_id={PAYMENT_ID}"
    );
    assert.equal(config.stripeEnablePix, false);
    assert.equal(config.stripeEnableInstallments, true);
    assert.equal(config.stripeInstallmentsMinAmountCents, 15000);
    assert.equal(config.adminApiKey, "super-secret");
  });

  it("FRONTEND_URL herda de um CORS_ORIGIN customizado quando ausente", () => {
    const config = loadEnv({
      ...MINIMAL_VALID_ENV,
      CORS_ORIGIN: "https://guetobarbearia.com.br",
    });

    assert.equal(config.frontendUrl, "https://guetobarbearia.com.br");
    assert.equal(
      config.stripeCancelUrl,
      "https://guetobarbearia.com.br/agendamento/cancelado?payment_id={PAYMENT_ID}"
    );
  });

  it("respeita STRIPE_SUCCESS_URL e STRIPE_CANCEL_URL customizadas", () => {
    const config = loadEnv({
      ...MINIMAL_VALID_ENV,
      STRIPE_SUCCESS_URL: "https://guetobarbearia.com.br/ok",
      STRIPE_CANCEL_URL: "https://guetobarbearia.com.br/voltar",
    });

    assert.equal(config.stripeSuccessUrl, "https://guetobarbearia.com.br/ok");
    assert.equal(config.stripeCancelUrl, "https://guetobarbearia.com.br/voltar");
  });

  it("rejeita URLs inválidas ou com protocolo diferente de http/https", () => {
    assert.throws(
      () => loadEnv({ ...MINIMAL_VALID_ENV, FRONTEND_URL: "not-a-url" }),
      /Invalid FRONTEND_URL/
    );
    assert.throws(
      () => loadEnv({ ...MINIMAL_VALID_ENV, CORS_ORIGIN: "*" }),
      /FRONTEND_URL \(derived from CORS_ORIGIN\)/
    );
    assert.throws(
      () => loadEnv({ ...MINIMAL_VALID_ENV, STRIPE_SUCCESS_URL: "ftp://x.com/ok" }),
      /Invalid STRIPE_SUCCESS_URL/
    );
    assert.throws(
      () => loadEnv({ ...MINIMAL_VALID_ENV, STRIPE_CANCEL_URL: "javascript:alert(1)" }),
      /Invalid STRIPE_CANCEL_URL/
    );
  });

  it("falha quando STRIPE_SECRET_KEY ou STRIPE_WEBHOOK_SECRET estão ausentes ou com prefixo inválido", () => {
    assert.throws(() => loadEnv({}), /STRIPE_SECRET_KEY/);
    assert.throws(
      () =>
        loadEnv({
          STRIPE_SECRET_KEY: "pk_test_wrong",
          STRIPE_WEBHOOK_SECRET: "whsec_ok",
        }),
      /STRIPE_SECRET_KEY/
    );
    assert.throws(
      () =>
        loadEnv({
          STRIPE_SECRET_KEY: "sk_test_ok",
          STRIPE_WEBHOOK_SECRET: "wrong_secret",
        }),
      /STRIPE_WEBHOOK_SECRET/
    );
  });

  it("mensagens de erro nunca vazam o valor dos segredos", () => {
    const leakedKey = "pk_live_SUPER_SECRET_VALUE";
    assert.throws(
      () => loadEnv({ STRIPE_SECRET_KEY: leakedKey, STRIPE_WEBHOOK_SECRET: "whsec_ok" }),
      (err: Error) => !err.message.includes(leakedKey)
    );
  });

  it("falha quando ambos STRIPE_ENABLE_CARD e STRIPE_ENABLE_PIX estão false", () => {
    assert.throws(
      () =>
        loadEnv({
          ...MINIMAL_VALID_ENV,
          STRIPE_ENABLE_CARD: "false",
          STRIPE_ENABLE_PIX: "false",
        }),
      /At least one payment method/
    );
  });

  it("booleanos aceitam maiúsculas e espaços ('TRUE', ' False ') e rejeitam outros valores", () => {
    const config = loadEnv({
      ...MINIMAL_VALID_ENV,
      STRIPE_ENABLE_CARD: "TRUE",
      STRIPE_ENABLE_PIX: " False ",
    });
    assert.equal(config.stripeEnableCard, true);
    assert.equal(config.stripeEnablePix, false);

    assert.throws(
      () => loadEnv({ ...MINIMAL_VALID_ENV, STRIPE_ENABLE_PIX: "yes" }),
      /STRIPE_ENABLE_PIX/
    );
    assert.throws(
      () => loadEnv({ ...MINIMAL_VALID_ENV, STRIPE_ENABLE_INSTALLMENTS: "1" }),
      /STRIPE_ENABLE_INSTALLMENTS/
    );
  });

  it("ADMIN_API_KEY vazia ou só com espaços vira undefined (refund desativado)", () => {
    assert.equal(loadEnv({ ...MINIMAL_VALID_ENV, ADMIN_API_KEY: "" }).adminApiKey, undefined);
    assert.equal(loadEnv({ ...MINIMAL_VALID_ENV, ADMIN_API_KEY: "   " }).adminApiKey, undefined);
  });

  it("PORT aceita apenas inteiros decimais entre 1 e 65535", () => {
    assert.equal(loadEnv({ ...MINIMAL_VALID_ENV, PORT: "8080" }).port, 8080);

    for (const invalid of ["0", "70000", "1e3", "0x10", "-1", "80.5", "abc"]) {
      assert.throws(
        () => loadEnv({ ...MINIMAL_VALID_ENV, PORT: invalid }),
        /PORT/,
        `PORT="${invalid}" deveria ser rejeitado`
      );
    }
  });

  it("STRIPE_INSTALLMENTS_MIN_AMOUNT_CENTS aceita apenas inteiros decimais >= STRIPE_MIN_AMOUNT_CENTS", () => {
    assert.equal(
      loadEnv({
        ...MINIMAL_VALID_ENV,
        STRIPE_INSTALLMENTS_MIN_AMOUNT_CENTS: String(STRIPE_MIN_AMOUNT_CENTS),
      }).stripeInstallmentsMinAmountCents,
      STRIPE_MIN_AMOUNT_CENTS
    );

    for (const invalid of [String(STRIPE_MIN_AMOUNT_CENTS - 1), "1e4", "0x2710", "100.5", "-100"]) {
      assert.throws(
        () => loadEnv({ ...MINIMAL_VALID_ENV, STRIPE_INSTALLMENTS_MIN_AMOUNT_CENTS: invalid }),
        /STRIPE_INSTALLMENTS_MIN_AMOUNT_CENTS/,
        `"${invalid}" deveria ser rejeitado`
      );
    }
  });

  it("buildStripeReturnUrl substitui {PAYMENT_ID} ou anexa payment_id corretamente", () => {
    assert.equal(
      buildStripeReturnUrl(
        "https://guetobarbearia.com.br/sucesso?payment_id={PAYMENT_ID}",
        "pay-123"
      ),
      "https://guetobarbearia.com.br/sucesso?payment_id=pay-123"
    );
    assert.equal(
      buildStripeReturnUrl("https://guetobarbearia.com.br/sucesso", "pay-123"),
      "https://guetobarbearia.com.br/sucesso?payment_id=pay-123"
    );
    assert.equal(
      buildStripeReturnUrl(
        "https://guetobarbearia.com.br/sucesso?source=site",
        "pay-123"
      ),
      "https://guetobarbearia.com.br/sucesso?source=site&payment_id=pay-123"
    );
    assert.equal(
      buildStripeReturnUrl("https://guetobarbearia.com.br/sucesso#topo", "pay-123"),
      "https://guetobarbearia.com.br/sucesso?payment_id=pay-123#topo"
    );
    assert.equal(
      buildStripeReturnUrl("https://x.com/ok?payment_id={PAYMENT_ID}", "a b&c"),
      "https://x.com/ok?payment_id=a%20b%26c"
    );
  });
});
