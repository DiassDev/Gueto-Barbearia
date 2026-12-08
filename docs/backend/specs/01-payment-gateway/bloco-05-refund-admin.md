# Bloco 5 — Reembolso pelo Sistema & Conta Stripe

- **Status:** `Aguardando confirmação com cliente / DiassDev`
- **Pendência vinculada:** [`docs/pendencias.md` #8](../../../pendencias.md#8-reembolso-pelo-sistema-post-paymentsidrefund--conta-stripe)

---

## Decisões em Aberto
1. **Fluxo de reembolso:** haverá endpoint administrativo (`POST /payments/:id/refund`) protegido por API Key / autenticação, ou cancelamentos/reembolsos serão operados manualmente direto no painel da Stripe (sincronizados via webhook `charge.refunded`)?
2. **Escopo do reembolso (se houver rota):** somente reembolso total ou também parcial?
3. **Conta Stripe para testes:** conta oficial do dono da barbearia em Modo Teste ou conta sandbox provisória de desenvolvimento?
