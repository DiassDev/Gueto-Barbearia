# Bloco 1 — Modelo de Checkout & URLs de Retorno

- **Status:** `Aprovado` *(decidido na reunião de 09/12/2026 com Pedro Dias / `DiassDev`)*
- **Pendência vinculada:** [`docs/pendencias.md` #5](../../../pendencias.md#5-modelo-de-checkout-stripe-checkout-vs-paymentintent--elements--urls-de-retorno)

---

## Decisões Fechadas

1. **Fluxo de checkout — Stripe Checkout (página hospedada oficial da Stripe):**
   - `POST /payments/checkout` cria uma Checkout Session via `PaymentProvider` e devolve `checkoutUrl` + `paymentId` para o frontend redirecionar o cliente.
   - A página hospedada da Stripe cuida de coleta de CPF (Pix), autenticação 3DS e conformidade PCI-DSS sem trafegar dados de cartão pelo nosso backend.
   - A camada abstrata `PaymentProvider` (Bloco 7) mantém o domínio desacoplado da Stripe para futura troca de gateway caso necessário.

2. **URLs de retorno (configuráveis via `.env`):**
   - `STRIPE_SUCCESS_URL`: padrão `${FRONTEND_URL}/agendamento/sucesso?payment_id={PAYMENT_ID}` (o backend injeta o `payment.id` interno na URL enviada à Stripe).
   - `STRIPE_CANCEL_URL`: padrão `${FRONTEND_URL}/agendamento/cancelado?payment_id={PAYMENT_ID}`.
   - A tela de sucesso consulta `GET /payments/:id` (sempre respeitando o estado real confirmado via webhook no banco, nunca confiando apenas no redirecionamento do navegador).
