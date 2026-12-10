# Bloco 5 — Reembolso pelo Sistema & Conta Stripe

- **Status:** `Aprovado` *(decidido em 09/12/2026)*
- **Pendência vinculada:** [`docs/pendencias.md` #8](../../../pendencias.md#8-reembolso-pelo-sistema-post-paymentsidrefund--conta-stripe)

---

## Decisões Fechadas

1. **Endpoint Administrativo de Reembolso (`POST /payments/:id/refund`):**
   - Protegido por autenticação administrativa simples (header `Authorization: Bearer <ADMIN_API_KEY>` ou `x-admin-api-key` validado com comparação em tempo constante `crypto.timingSafeEqual`). Retorna `401 Unauthorized` se ausente/inválida (e `503` se `ADMIN_API_KEY` não estiver configurada).
   - Aceita reembolso apenas para pagamentos com `status = 'paid'` (retorna `404` se inexistente e `409 Conflict` para outros status como `pending`, `expired`, `failed` ou já `refunded`).
   - **Caso pago na Stripe (`is_free = 0`):** chama `PaymentProvider.refundPayment(stripePaymentIntentId)` (reembolso **total**) e retorna **`202 Accepted`**. **Não** altera `payments.status` localmente — o webhook `charge.refunded` segue como fonte única de verdade (alinhado ao Bloco 7).
   - **Caso gratuito com cupom de 100% (`is_free = 1`):** não existe transação nem webhook na Stripe; marca atomicamente `status = 'refunded'` (`refunded_amount_cents = 0`) no banco e retorna **`200 OK`**, liberando a vaga na agenda (Fase 4) e devolvendo o uso do cupom ao estoque (Fase 3).
   - **Reembolso parcial:** fora do escopo do endpoint (regra comercial é binária: cancelamento com **>= 3 dias de antecedência** gera reembolso total; após esse prazo, sem devolução — a validação temporal da data do agendamento entra na Fase 4; o webhook `charge.refunded` continua suportando reembolso parcial caso disparado manualmente no Dashboard da Stripe).

2. **Conta Stripe para Desenvolvimento & Testes:**
   - Desenvolvimento, testes automatizados e testes manuais com **Stripe CLI** iniciam em **conta sandbox de desenvolvimento da EyeCode** (Kauê/Pedro Dias).
   - Após validação e entrega, o ambiente de produção migra para a **conta oficial da Stripe do PH** (via troca apenas das variáveis `.env`: `STRIPE_SECRET_KEY` e `STRIPE_WEBHOOK_SECRET`).
