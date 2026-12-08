# Bloco 2 — Meios de Pagamento, Parcelamento & Expiração

- **Status:** `Aguardando confirmação com cliente / DiassDev`
- **Pendência vinculada:** [`docs/pendencias.md` #6](../../../pendencias.md#6-meios-de-pagamento-parcelamento-e-expiração)

---

## Regras Técnicas Já Verificadas (Stripe Oficial)
- **Moeda:** `BRL` (valores inteiros em centavos).
- **Mínimo por cobrança em `BRL`:** **R\$ 0,50 (`50` centavos)** para Cartão e Pix (`STRIPE_MIN_AMOUNT_CENTS = 50`).
- **Expiração da Checkout Session (`expires_at`):** janela permitida pela Stripe vai de **30 minutos** (mínimo) a **24 horas**. Padrão técnico adotado: **30 minutos** (para não prender horário na agenda à toa).

## Decisões em Aberto
1. **Meios aceitos:** apenas **Cartão de Crédito**, ou **Cartão + Pix**?
2. **Parcelamento:** somente à vista ou parcelado no cartão?
