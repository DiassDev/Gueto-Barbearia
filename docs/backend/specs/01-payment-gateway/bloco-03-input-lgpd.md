# Bloco 3 — Contrato de Entrada, Idempotência & LGPD

- **Status:** `Aprovado` *(decidido em 09/12/2026 — pronto para implementação na Fase 2.2)*
- **Pendências vinculadas:** [`docs/pendencias.md` #7 e #9](../../../pendencias.md#7-dados-do-cliente-carrinho-1-vs-múltiplos-serviços-idempotência--lgpd)

---

## Regras Fechadas

1. **Escopo do pedido (`serviceIds: string[]` + tabela normalizada `payment_items`):**
   - `POST /payments/checkout` recebe **`serviceIds: string[]`** (mínimo 1 e máximo 10 IDs distintos de serviços ativos; rejeita array vazio, IDs duplicados ou qualquer serviço inexistente/inativo com `400`/`404`).
   - Funciona de forma uniforme para 1 serviço (`["corte"]`) ou combinações (`["dreads", "corte", "sobrancelha"]`), mantendo o catálogo de 18 serviços normalizado sem explosão combinatória de combos e preservando métricas limpas por serviço em `payment_items`.
   - **Origem do preço:** o backend **nunca** aceita preço vindo do navegador — consulta `services.price_cents` e `services.duration_minutes` no banco, soma `original_amount_cents`, salva o snapshot de cada item em `payment_items` e envia `line_items[]` correspondentes à Stripe.
2. **Dados obrigatórios do cliente no checkout (`POST /payments/checkout`):**
   - `customerName` (string não vazia, trim, 2–120 chars)
   - `customerEmail` (e-mail válido — recibo Stripe e notificações de lançamento)
   - `customerPhone` (WhatsApp/telefone obrigatório, 10–20 chars normalizáveis — contato operacional e futura integração WhatsApp)
   - `couponCode` *(opcional — preparado no contrato; validação de cupom entra na Fase 3)*
3. **Cupom de 100% (`is_free = 1`, Caminho A):**
   - Confirmado pelo PH: quando `final_amount_cents === 0`, o backend cria pagamento gratuito (`status = 'paid'`, `is_free = 1`) atomicamente junto com `payment_items`, sem chamar a Stripe.
4. **Idempotência na criação (`Idempotency-Key` + `request_hash`):**
   - Header HTTP **`Idempotency-Key`** (opcional no MVP se ausente, obrigatório/recomendado no frontend como UUID por tentativa de pagamento — mesmo padrão oficial da Stripe).
   - `request_hash` = SHA-256 canônico sobre `{ serviceIds: [...serviceIds].sort(), couponCode, customerEmail }` (normalizado em lowercase/trim).
   - Reenvio com a mesma chave + mesmo `request_hash` → retorna o pagamento já existente (`200`/`201`, ou `409`/`410`/`502` conforme estado no Bloco 6).
   - Reenvio com a mesma chave + `request_hash` diferente → retorna **`422 Unprocessable Entity`**.
5. **LGPD & Minimização de Dados (`GET /payments/:id`):**
   - Como `GET /payments/:id` é acessado pela tela de retorno (`/agendamento/sucesso?payment_id=...`) sem login, **não** expõe PII (`customerEmail`, `customerPhone` ou dados pessoais completos).
   - Retorna apenas o mínimo para confirmação visual:
     - `id`, `status`, `isFree`, `currency`, `originalAmountCents`, `discountCents`, `finalAmountCents`, `refundedAmountCents`, `paidAt`, `expiresAt`, `createdAt`
     - `items`: `Array<{ serviceId, serviceName, unitPriceCents, durationMinutes }>`
   - CPF (Pix) e dados de cartão são coletados exclusivamente na página hospedada da Stripe (nunca trafegam nem são persistidos no nosso banco).
