# Bloco 1 — Modelo de Checkout & URLs de Retorno

- **Status:** `Aguardando confirmação com cliente / DiassDev`
- **Pendência vinculada:** [`docs/pendencias.md` #5](../../../pendencias.md#5-modelo-de-checkout-stripe-checkout-vs-paymentintent--elements--urls-de-retorno)

---

## Decisões em Aberto
1. **Fluxo de checkout:**
   - **Opção A (Recomendada):** **Stripe Checkout** (página hospedada oficial da Stripe; já coleta CPF para Pix, lida com 3DS e reduz esforço no frontend).
   - **Opção B:** **Stripe Elements / PaymentIntent** (formulário embutido dentro do site).
2. **URLs de retorno (se Stripe Checkout):** definir `SUCCESS_URL` e `CANCEL_URL` no frontend (ex.: `/agendamento/sucesso?payment_id=...` e `/agendamento/cancelado`).
