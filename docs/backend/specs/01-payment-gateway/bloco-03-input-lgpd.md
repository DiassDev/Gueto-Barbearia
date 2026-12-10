# Bloco 3 — Contrato de Entrada, Idempotência & LGPD

- **Status:** `Quase fechado — aguardando confirmação de serviceIds[] vs. serviceId único`
- **Pendências vinculadas:** [`docs/pendencias.md` #7 e #9](../../../pendencias.md#7-dados-do-cliente-carrinho-1-vs-múltiplos-serviços-idempotência--lgpd)

---

## Regras Fechadas (Reunião 09/12/2026 + Validação Técnica)

1. **Origem do preço:** `POST /payments/checkout` **nunca** aceita preço vindo do navegador — consulta `services.price_cents` no banco (`GET /services` como fonte única; slug ASCII `trancas`).
2. **Dados obrigatórios do cliente no checkout:**
   - `customerName` (string não vazia)
   - `customerEmail` (e-mail válido — usado para recibo Stripe e notificações de lançamento)
   - `customerPhone` (WhatsApp/telefone obrigatório — usado para contato operacional e futura integração WhatsApp)
3. **Cupom de 100% (`is_free = 1`, Caminho A):** confirmado pelo PH (sem chamada à Stripe quando `final_amount_cents === 0`).
4. **Idempotência na criação (`Idempotency-Key` + `request_hash`):**
   - Header HTTP **`Idempotency-Key`** (UUID gerado pelo frontend por tentativa de pagamento — mesmo padrão oficial da Stripe).
   - Reenvio com a mesma chave + mesmo `request_hash` → retorna o pagamento já existente (mesmo `checkoutUrl` ou confirmação gratuita).
   - Reenvio com a mesma chave + `request_hash` diferente → retorna **`422 Unprocessable Entity`**.
5. **LGPD & Minimização de Dados (`GET /payments/:id`):**
   - Como `GET /payments/:id` é acessado pela tela de retorno sem login, **não** expõe PII (`customerEmail`, `customerPhone` ou dados pessoais completos).
   - Retorna apenas o mínimo para confirmação visual: `id`, `status`, `originalAmountCents`, `discountCents`, `finalAmountCents`, `isFree`, lista/resumo do(s) serviço(s) e `paidAt`.
   - CPF (Pix) e dados de cartão são coletados exclusivamente na página hospedada da Stripe (nunca persistidos no banco).

## Único Ponto em Aberto
1. **Escopo do pedido (`serviceIds: string[]` vs. `serviceId` único):** com o catálogo oficial de 18 serviços (15 longos + `Corte`, `Sobrancelha` e `Bigode/barba` frequentemente combinados), confirmar adoção de **`serviceIds: string[]` + tabela normalizada `payment_items`** *(recomendação técnica; exige ajuste leve no DDL do Bloco 6)* vs. `serviceId` único.
