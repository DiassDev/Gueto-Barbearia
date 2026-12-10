# Bloco 5 — Reembolso pelo Sistema & Conta Stripe

- **Status:** `Aprovado` *(decidido em 09/12/2026)*
- **Pendência vinculada:** [`docs/pendencias.md` #8](../../../pendencias.md#8-reembolso-pelo-sistema-post-paymentsidrefund--conta-stripe)

---

## Decisões Fechadas

1. **Endpoint Administrativo de Reembolso (`POST /payments/:id/refund`):**
   - Protegido por autenticação administrativa simples (header `Authorization: Bearer <ADMIN_API_KEY>` ou `x-admin-api-key` validado com comparação em tempo constante `crypto.timingSafeEqual`).
   - Aceita reembolso apenas para pagamentos com `status = 'paid'`.
   - **Caso pago na Stripe (`is_free = 0`):** chama `PaymentProvider.refundPayment(stripePaymentIntentId)` (reembolso **total**). A atualização definitiva do status para `refunded` é garantida de forma idempotente (pelo retorno da Stripe e/ou webhook `charge.refunded`).
   - **Caso gratuito com cupom de 100% (`is_free = 1`):** não chama a Stripe; marca diretamente `status = 'refunded'` (estorno lógico) para liberar a vaga na agenda (Fase 4) e devolver o uso do cupom ao estoque (Fase 3).
   - **Reembolso parcial:** fora do escopo (regra comercial é binária: cancelamento com **>= 3 dias de antecedência** gera reembolso total; após esse prazo, sem devolução — a validação temporal da data do agendamento entra na Fase 4).

2. **Conta Stripe para Desenvolvimento & Testes:**
   - Desenvolvimento, testes automatizados e testes manuais com **Stripe CLI** iniciam em **conta sandbox de desenvolvimento da EyeCode** (Kauê/Pedro Dias).
   - Após validação e entrega, o ambiente de produção migra para a **conta oficial da Stripe do PH** (via troca apenas das variáveis `.env`: `STRIPE_SECRET_KEY` e `STRIPE_WEBHOOK_SECRET`).
