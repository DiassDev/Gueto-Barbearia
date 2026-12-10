# Bloco 2 — Meios de Pagamento, Parcelamento & Expiração

- **Status:** `Quase fechado — aguardando definição de parcelamento para o lançamento`
- **Pendência vinculada:** [`docs/pendencias.md` #6](../../../pendencias.md#6-meios-de-pagamento-parcelamento-e-expiração)

---

## Regras Técnicas e Decisões Fechadas (Reunião 09/12/2026)

- **Moeda:** `BRL` (valores inteiros em centavos).
- **Mínimo por cobrança em `BRL`:** **R\$ 0,50 (`50` centavos)** para Cartão e Pix (`STRIPE_MIN_AMOUNT_CENTS = 50`).
- **Meios aceitos no lançamento:** **Pix + Cartão de Crédito**, com suporte a **desabilitar Cartão de Crédito via configuração** (ex.: variável de ambiente `STRIPE_ENABLE_CARD=true|false`) caso o PH considere as taxas de cartão elevadas.
- **Expiração da Checkout Session (`expires_at`):** janela permitida pela Stripe vai de **30 minutos** (mínimo) a **24 horas**. Padrão técnico adotado: **30 minutos** (para não prender horário na agenda à toa).

## Único Ponto em Aberto
1. **Parcelamento no cartão:** PH quer avaliar parcelamento **acima de R\$ 100** (com taxa) e liberação por produto — confirmar se o lançamento de 15/12/2026 sai **somente à vista** enquanto as taxas da Stripe Brasil são avaliadas.
