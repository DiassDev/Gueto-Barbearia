# Bloco 3 — Contrato de Entrada, Idempotência & LGPD

- **Status:** `Aguardando confirmação com cliente / DiassDev`
- **Pendências vinculadas:** [`docs/pendencias.md` #7 e #9](../../../pendencias.md#7-dados-do-cliente--carrinho-1-serviço-vs-múltiplos)

---

## Regras Já Definidas (dependência técnica do Bloco 6)
- **Origem do preço:** `POST /payments/checkout` **nunca** aceita preço vindo do navegador — recebe `serviceId` e consulta `services.price_cents` no banco.
- **Idempotência na criação (`idempotency_key` + `request_hash`):**
  - Reenvio com a mesma chave + mesmo `request_hash` → retorna o pagamento já existente (mesmo `checkout_url` ou confirmação gratuita).
  - Reenvio com a mesma chave + `request_hash` diferente (`serviceId` ou cupom divergente) → retorna **`422 Unprocessable Entity`**.

## Decisões em Aberto
1. **Dados do cliente:** além de `customerName`, exigir `customerEmail` (recibo Stripe) e/ou WhatsApp/telefone?
2. **Escopo do pedido:** **1 serviço por pagamento** ou carrinho com múltiplos serviços?
3. **Origem da `idempotency_key`:** header HTTP `Idempotency-Key` (recomendado) vs. campo no body JSON.
4. **Retorno de `GET /payments/:id` e pós-pagamento:** quais campos mínimos exibir na tela de retorno respeitando LGPD (sem expor PII desnecessária).
