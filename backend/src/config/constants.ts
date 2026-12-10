// Constantes de domínio/infra que NÃO são variáveis de ambiente (ADR-05):
// limites externos da Stripe e invariantes do checkout ficam no código.

/** Valor mínimo por cobrança aceito pela Stripe em BRL (R$ 0,50) para Cartão e Pix. */
export const STRIPE_MIN_AMOUNT_CENTS = 50;

/** Expiração da Checkout Session (faixa permitida pela Stripe: 30 min a 24 h). */
export const CHECKOUT_EXPIRATION_MINUTES = 30;

/**
 * Margem adicionada ao `expires_at` enviado à Stripe (em segundos) para absorver
 * latência de rede e clock skew sem cair abaixo do mínimo estrito de 30 min (1800 s).
 */
export const STRIPE_EXPIRES_AT_BUFFER_SECONDS = 60;

/**
 * Expiração do QR Code Pix na Stripe alinhada à janela de 30 min da sessão
 * (evita que um Pix pago horas depois gere pagamento tardio após a vaga reabrir).
 */
export const PIX_EXPIRES_AFTER_SECONDS = CHECKOUT_EXPIRATION_MINUTES * 60;
