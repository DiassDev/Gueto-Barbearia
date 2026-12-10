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
   - `customerPhone` (WhatsApp/telefone obrigatório, 10–15 dígitos normalizáveis — contato operacional e futura integração WhatsApp)
   - `couponCode` *(opcional — preparado no contrato; validação de cupom entra na Fase 3)*
3. **Cupom de 100% (`is_free = 1`, Caminho A):**
   - Confirmado pelo PH: quando `final_amount_cents === 0`, o backend cria pagamento gratuito (`status = 'paid'`, `is_free = 1`) atomicamente junto com `payment_items`, sem chamar a Stripe.
4. **Idempotência na criação (`Idempotency-Key` + `request_hash`):**
   - Header HTTP **`Idempotency-Key`** (opcional no MVP; fortemente recomendado no frontend como UUID por tentativa — padrão oficial da Stripe).
   - Se o header estiver **ausente**, o backend grava `idempotency_key = NULL` e `request_hash = NULL` (sem checagem de replay). Se presente, calcula `request_hash` (SHA-256 canônico sobre `{ serviceIds: [...serviceIds].sort(), couponCode, customerEmail }`) e segue a matriz completa de 6 estados definida em [`bloco-08-http-contracts-env.md`](./bloco-08-http-contracts-env.md#matriz-completa-de-replay-de-idempotency-key-todos-os-6-status--fonte-única).
5. **LGPD & Minimização de Dados (`GET /payments/:id`):**
   - Como `GET /payments/:id` é acessado pela tela de retorno (`/agendamento/sucesso?payment_id=...`) sem login, **não** expõe PII (`customerName`, `customerEmail`, `customerPhone`).
   - Contrato JSON exato (em `camelCase` na raiz) e validações detalhadas de entrada ficam centralizados em [`bloco-08-http-contracts-env.md`](./bloco-08-http-contracts-env.md).
   - CPF (Pix) e dados de cartão são coletados exclusivamente na página hospedada da Stripe (nunca trafegam nem são persistidos no nosso banco).
