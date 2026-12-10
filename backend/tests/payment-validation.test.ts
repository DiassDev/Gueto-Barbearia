import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { HttpError } from "../src/services/payment.errors.ts";
import {
  computeCheckoutRequestHash,
  defaultDiscountResolver,
  validateCheckoutInput,
  validateIdempotencyKeyHeader,
} from "../src/services/payment.validation.ts";

const VALID_BODY = {
  serviceIds: [" corte ", "manutencao"],
  customerName: "  João Silva  ",
  customerEmail: "  Joao@Email.COM ",
  customerPhone: "(24) 99999-8888",
  couponCode: "  gueto10 ",
};

function expectBadRequest(fn: () => unknown): void {
  assert.throws(
    fn,
    (err: unknown) => err instanceof HttpError && err.status === 400
  );
}

describe("Validação de Checkout & Idempotency-Key (Bloco 8)", () => {
  it("normaliza e aceita payload válido completo e sem couponCode", () => {
    assert.deepEqual(validateCheckoutInput(VALID_BODY), {
      serviceIds: ["corte", "manutencao"],
      customerName: "João Silva",
      customerEmail: "joao@email.com",
      customerPhone: "24999998888",
      couponCode: "GUETO10",
    });

    assert.deepEqual(
      validateCheckoutInput({
        ...VALID_BODY,
        customerPhone: "+55 (24) 99999-8888",
        couponCode: "   ",
      }),
      {
        serviceIds: ["corte", "manutencao"],
        customerName: "João Silva",
        customerEmail: "joao@email.com",
        customerPhone: "+5524999998888",
        couponCode: null,
      }
    );

    assert.equal(
      validateCheckoutInput({
        serviceIds: ["corte"],
        customerName: "Ana",
        customerEmail: "ana@email.com",
        customerPhone: "24999998888",
      }).couponCode,
      null
    );
  });

  it("rejeita serviceIds vazio, > 10 itens, não-string ou duplicado", () => {
    expectBadRequest(() => validateCheckoutInput(null));
    expectBadRequest(() => validateCheckoutInput([]));
    expectBadRequest(() =>
      validateCheckoutInput({ ...VALID_BODY, serviceIds: [] })
    );
    expectBadRequest(() =>
      validateCheckoutInput({
        ...VALID_BODY,
        serviceIds: Array.from({ length: 11 }, (_, i) => `s-${i}`),
      })
    );
    expectBadRequest(() =>
      validateCheckoutInput({ ...VALID_BODY, serviceIds: ["corte", " corte "] })
    );
    expectBadRequest(() =>
      validateCheckoutInput({ ...VALID_BODY, serviceIds: ["   "] })
    );
    expectBadRequest(() =>
      validateCheckoutInput({ ...VALID_BODY, serviceIds: [123] })
    );
  });

  it("rejeita customerName, customerEmail, customerPhone e couponCode inválidos", () => {
    expectBadRequest(() =>
      validateCheckoutInput({ ...VALID_BODY, customerName: "A" })
    );
    expectBadRequest(() =>
      validateCheckoutInput({ ...VALID_BODY, customerName: "a".repeat(121) })
    );
    expectBadRequest(() =>
      validateCheckoutInput({ ...VALID_BODY, customerEmail: "sem-arroba" })
    );
    expectBadRequest(() =>
      validateCheckoutInput({
        ...VALID_BODY,
        customerEmail: `${"a".repeat(250)}@b.com`,
      })
    );
    expectBadRequest(() =>
      validateCheckoutInput({ ...VALID_BODY, customerPhone: "123456789" })
    );
    expectBadRequest(() =>
      validateCheckoutInput({ ...VALID_BODY, customerPhone: "1234567890123456" })
    );
    expectBadRequest(() =>
      validateCheckoutInput({ ...VALID_BODY, customerPhone: "24abc999988" })
    );
    expectBadRequest(() =>
      validateCheckoutInput({ ...VALID_BODY, couponCode: 123 })
    );
    expectBadRequest(() =>
      validateCheckoutInput({ ...VALID_BODY, couponCode: "X".repeat(65) })
    );
  });

  it("valida header Idempotency-Key (ausente -> null, vazio ou > 255 -> 400)", () => {
    assert.equal(validateIdempotencyKeyHeader(undefined), null);
    assert.equal(validateIdempotencyKeyHeader("  uuid-123  "), "uuid-123");
    expectBadRequest(() => validateIdempotencyKeyHeader("   "));
    expectBadRequest(() => validateIdempotencyKeyHeader("a".repeat(256)));
    expectBadRequest(() => validateIdempotencyKeyHeader(["a", "b"]));
  });

  it("computeCheckoutRequestHash é determinístico independente da ordem de serviceIds e sensível a cupom/email", () => {
    const h1 = computeCheckoutRequestHash({
      serviceIds: ["corte", "manutencao"],
      couponCode: "GUETO10",
      customerEmail: "joao@email.com",
    });
    const h2 = computeCheckoutRequestHash({
      serviceIds: ["manutencao", "corte"],
      couponCode: "GUETO10",
      customerEmail: "joao@email.com",
    });
    const h3 = computeCheckoutRequestHash({
      serviceIds: ["corte", "manutencao"],
      couponCode: null,
      customerEmail: "joao@email.com",
    });

    assert.equal(h1, h2);
    assert.equal(h1.length, 64);
    assert.notEqual(h1, h3);
  });

  it("defaultDiscountResolver retorna 0 sem cupom", () => {
    assert.deepEqual(
      defaultDiscountResolver({
        couponCode: "QUALQUER",
        originalAmountCents: 5000,
        serviceIds: ["corte"],
        customerEmail: "joao@email.com",
      }),
      { couponId: null, discountCents: 0 }
    );
  });
});
