# Bloco 2 — Meios de Pagamento, Parcelamento & Expiração

- **Status:** `Aprovado` *(decidido em 09/12/2026 — pronto para implementação na Fase 2.2)*
- **Pendência vinculada:** [`docs/pendencias.md` #6](../../../pendencias.md#6-meios-de-pagamento-parcelamento-e-expiração)

---

## Regras Fechadas (Verificadas na Documentação Oficial da Stripe)

1. **Moeda & Mínimo:**
   - Moeda única: `BRL` (valores inteiros em centavos).
   - Mínimo por cobrança na Stripe em `BRL`: **R\$ 0,50 (`50` centavos)** para Cartão e Pix (`STRIPE_MIN_AMOUNT_CENTS = 50`).
2. **Meios aceitos (configuráveis via `.env`):**
   - **Pix + Cartão de Crédito** habilitados no lançamento (`STRIPE_ENABLE_CARD=true`, `STRIPE_ENABLE_PIX=true`).
   - Caso o PH considere as taxas de cartão elevadas após o lançamento, basta alternar `STRIPE_ENABLE_CARD=false` sem alterar código.
   - *(Garantia de segurança na inicialização: pelo menos um meio de pagamento deve estar habilitado no `.env`.)*
3. **Parcelamento no Cartão (pronto por configuração, sem travar a Fase 2.2):**
   - A Stripe Checkout Brasil suporta parcelamento programático via `payment_method_options.card.installments.enabled = true`.
   - Controlado por `STRIPE_ENABLE_INSTALLMENTS=false` *(padrão seguro à vista até PH confirmar as taxas)* e `STRIPE_INSTALLMENTS_MIN_AMOUNT_CENTS=10000` (R\$ 100,00, conforme pedido do PH na reunião).
   - Quando `STRIPE_ENABLE_CARD=true` **e** `STRIPE_ENABLE_INSTALLMENTS=true` **e** `finalAmountCents >= STRIPE_INSTALLMENTS_MIN_AMOUNT_CENTS`, o `StripePaymentProvider` habilita parcelamento na sessão automaticamente.
4. **Expiração da Checkout Session (`expires_at`):**
   - **30 minutos** (mínimo permitido pela Stripe, cuja janela vai de 30 min a 24 h), evitando segurar horários na agenda desnecessariamente.
