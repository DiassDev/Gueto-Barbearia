# Spec 01 — Gateway de Pagamento (Stripe)

- **Fase:** Fase 2 (`feat/payment-gateway`)
- **Status:** `Em Spec` *(Blocos 4, 6 e 7 aprovados; Blocos 1, 2, 3 e 5 aguardando cliente/`DiassDev`)*
- **Referências:**
  - Plano Técnico: [`docs/backend/backend-plan.md`](../../backend-plan.md)
  - Pendências & Decisões Abertas: [`docs/pendencias.md`](../../../pendencias.md)

---

## Índice Atômico de Blocos

| Bloco | Arquivo | Status | Escopo |
|---|---|---|---|
| **Bloco 1** | [`bloco-01-checkout-model.md`](./bloco-01-checkout-model.md) | `Aguardando cliente` | Stripe Checkout vs. Elements e URLs de retorno |
| **Bloco 2** | [`bloco-02-payment-methods.md`](./bloco-02-payment-methods.md) | `Aguardando cliente` | Moeda (`BRL`), Cartão/Pix, parcelamento e expiração |
| **Bloco 3** | [`bloco-03-input-lgpd.md`](./bloco-03-input-lgpd.md) | `Aguardando cliente` | Contrato de entrada, `idempotency_key`, LGPD e pós-pagamento |
| **Bloco 4** | [`bloco-04-lifecycle-webhooks.md`](./bloco-04-lifecycle-webhooks.md) | `Aprovado` | Máquina de estados, eventos Stripe, assinatura e idempotência |
| **Bloco 5** | [`bloco-05-refund-admin.md`](./bloco-05-refund-admin.md) | `Aguardando cliente` | Reembolso pelo sistema vs. manual e conta Stripe |
| **Bloco 6** | [`bloco-06-database-model.md`](./bloco-06-database-model.md) | `Aprovado` | SQLite PRAGMAs, DDL (`payments` + `webhook_events`), cupom 100%, `applyWebhookTransition` e varredura |
| **Bloco 7** | [`bloco-07-architecture-testing.md`](./bloco-07-architecture-testing.md) | `Aprovado` | Arquitetura (`PaymentProvider`), concorrência, `PaymentRepository` síncrono e Spec-Driven Testing |
