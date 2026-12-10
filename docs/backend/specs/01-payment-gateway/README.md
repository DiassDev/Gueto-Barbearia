# Spec 01 — Gateway de Pagamento (Stripe)

- **Fase:** Fase 2 (`feat/payment-gateway`)
- **Status:** `Aprovada — Pronta para Implementação (Fase 2.2)` *(todos os 8 blocos fechados e auditados)*
- **Referências:**
  - Plano Técnico: [`docs/backend/backend-plan.md`](../../backend-plan.md)
  - Pendências & Decisões Abertas: [`docs/pendencias.md`](../../../pendencias.md)

---

## Índice Atômico de Blocos

| Bloco | Arquivo | Status | Escopo |
|---|---|---|---|
| **Bloco 1** | [`bloco-01-checkout-model.md`](./bloco-01-checkout-model.md) | `Aprovado` | Stripe Checkout (hospedado) e URLs padrão de retorno |
| **Bloco 2** | [`bloco-02-payment-methods.md`](./bloco-02-payment-methods.md) | `Aprovado` | Moeda (`BRL`), Pix + Cartão configurável, parcelamento via env (`>= R$ 100`) e expiração 30 min |
| **Bloco 3** | [`bloco-03-input-lgpd.md`](./bloco-03-input-lgpd.md) | `Aprovado` | `serviceIds: string[]`, `customerName/Email/Phone`, `Idempotency-Key` e LGPD em `GET /payments/:id` |
| **Bloco 4** | [`bloco-04-lifecycle-webhooks.md`](./bloco-04-lifecycle-webhooks.md) | `Aprovado` | Máquina de estados, eventos Stripe, assinatura, `paid_at` e idempotência |
| **Bloco 5** | [`bloco-05-refund-admin.md`](./bloco-05-refund-admin.md) | `Aprovado` | Endpoint admin `POST /payments/:id/refund` (`202` Stripe / `200` gratuito) e conta sandbox EyeCode |
| **Bloco 6** | [`bloco-06-database-model.md`](./bloco-06-database-model.md) | `Aprovado` | SQLite PRAGMAs, DDL v3 (`payments`, `payment_items`, `webhook_events`), cupom 100%, `applyWebhookTransition` e varredura |
| **Bloco 7** | [`bloco-07-architecture-testing.md`](./bloco-07-architecture-testing.md) | `Aprovado` | Arquitetura (`PaymentProvider`), concorrência, `PaymentRepository` síncrono e 28 critérios de teste + Stripe CLI |
| **Bloco 8** | [`bloco-08-http-contracts-env.md`](./bloco-08-http-contracts-env.md) | `Aprovado` | Contratos HTTP JSON canônicos, matriz de replay (6 status), `line_items[]` com desconto, `DiscountResolver` e tabela `.env` |
