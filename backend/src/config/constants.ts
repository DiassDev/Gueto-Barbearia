// Constantes de domínio/infra que NÃO são variáveis de ambiente (ADR-05):
// limites externos da Stripe e invariantes do checkout ficam no código.

/** Valor mínimo por cobrança aceito pela Stripe em BRL (R$ 0,50) para Cartão e Pix. */
export const STRIPE_MIN_AMOUNT_CENTS = 50;

/** Expiração da Checkout Session (faixa permitida pela Stripe: 30 min a 24 h). */
export const CHECKOUT_EXPIRATION_MINUTES = 30;
