# Spec 01 — Gateway de Pagamento (Stripe)

- **Fase:** Fase 2 (`feat/payment-gateway`)
- **Status:** `Em Spec` *(Blocos 1, 4, 5, 6 e 7 aprovados; faltam apenas parcelamento no Bloco 2 e confirmação de `serviceIds[]` no Bloco 3)*
- **Referências:**
  - Plano Técnico: [`docs/backend/backend-plan.md`](../../backend-plan.md)
  - Pendências & Decisões Abertas: [`docs/pendencias.md`](../../../pendencias.md)

---

## Índice Atômico de Blocos

| Bloco | Arquivo | Status | Escopo |
|---|---|---|---|
| **Bloco 1** | [`bloco-01-checkout-model.md`](./bloco-01-checkout-model.md) | `Aprovado` | Stripe Checkout (hospedado) e URLs padrão de retorno |
| **Bloco 2** | [`bloco-02-payment-methods.md`](./bloco-02-payment-methods.md) | `Quase fechado` | Moeda (`BRL`), Pix + Cartão configurável, expiração 30 min *(falta parcelamento)* |
| **Bloco 3** | [`bloco-03-input-lgpd.md`](./bloco-03-input-lgpd.md) | `Quase fechado` | `customerName/Email/Phone`, `Idempotency-Key`, LGPD *(falta `serviceIds[]` vs. `serviceId`)* |
| **Bloco 4** | [`bloco-04-lifecycle-webhooks.md`](./bloco-04-lifecycle-webhooks.md) | `Aprovado` | Máquina de estados, eventos Stripe, assinatura e idempotência |
| **Bloco 5** | [`bloco-05-refund-admin.md`](./bloco-05-refund-admin.md) | `Aprovado` | Endpoint admin `POST /payments/:id/refund` (total, >= 3 dias) e conta sandbox EyeCode |
| **Bloco 6** | [`bloco-06-database-model.md`](./bloco-06-database-model.md) | `Aprovado` | SQLite PRAGMAs, DDL (`payments` + `webhook_events`), cupom 100% (Caminho A confirmado), `applyWebhookTransition` e varredura |
| **Bloco 7** | [`bloco-07-architecture-testing.md`](./bloco-07-architecture-testing.md) | `Aprovado` | Arquitetura (`PaymentProvider`), concorrência, `PaymentRepository` síncrono e Spec-Driven Testing |
