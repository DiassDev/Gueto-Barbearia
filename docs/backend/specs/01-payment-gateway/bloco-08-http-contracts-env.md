# Bloco 8 — Contratos HTTP Canônicos, Regras de Desconto & Variáveis `.env`

- **Status:** `Aprovado` *(consolidado após auditoria técnica de pré-implementação — fecha C1–C7 e M1–M3)*
- **Índice:** [`README.md`](./README.md) · **Pendências:** [`docs/pendencias.md`](../../../pendencias.md)

> **Regra de precedência:** este bloco é a **fonte única da verdade** para payloads JSON, status HTTP, matriz de replay da `Idempotency-Key`, formatação de `line_items[]` com desconto e tabela de variáveis `.env` da Fase 2.2.
>
> **Convenções globais da API de Pagamentos:**
> - Todo corpo JSON de `payments` usa **`camelCase`** (enquanto `GET /services` da Fase 1 mantém `snake_case` conforme Spec 00 para não quebrar contrato existente).
> - Toda resposta de erro usa exclusivamente **`{ "error": "mensagem clara" }`** (mesmo padrão da Spec 00 e `src/app.ts`).

---

## 1. `POST /payments/checkout`

### Headers
- `Content-Type: application/json`
- `Idempotency-Key` *(opcional)*:
  - Se **ausente**: grava `idempotency_key = NULL` **e** `request_hash = NULL` no banco (obedecendo ao `CHECK` do Bloco 6) e cria um novo pagamento sem checagem de replay.
  - Se **presente**: faz `trim()`; se resultar em string vazia ou `length > 255` → **`400 Bad Request`**. Quando válida, calcula `request_hash` (SHA-256 canônico) e aplica a matriz de replay abaixo.

### Request Body
```json
{
  "serviceIds": ["corte", "sobrancelha"],
  "customerName": "João Silva",
  "customerEmail": "joao@email.com",
  "customerPhone": "(24) 99999-8888",
  "couponCode": "GUETO10"
}
```

### Validações Exatas de Entrada
| Campo | Regra | Status em falha |
|---|---|---|
| `serviceIds` | Array de strings não vazias, `length` entre `1` e `10`, sem duplicados (após `trim()`) | `400` |
| `serviceIds` (catálogo) | Todos os IDs devem existir na tabela `services` com `active = 1` | `404` |
| `customerName` | String após `trim()` com `length` entre `2` e `120` | `400` |
| `customerEmail` | String após `trim().toLowerCase()`, formato de e-mail válido (`/^[^\s@]+@[^\s@]+\.[^\s@]+$/`), `length <= 254` | `400` |
| `customerPhone` | String após remover `[\s().-]` (prefixo `+` opcional) contendo apenas dígitos, com `10` a `15` dígitos; persistida normalizada (ex.: `+5524999998888` ou `24999998888`) | `400` |
| `couponCode` | Opcional; se presente e não-string ou `trim().length > 64` → `400`. Normalizado como `trim().toUpperCase() || null` | `400` |

### Cálculo Canônico do `request_hash` (somente quando `Idempotency-Key` presente)
- `SHA-256` em hex do JSON determinístico:
  ```ts
  JSON.stringify({
    serviceIds: [...serviceIds].sort(),
    couponCode: normalizedCouponCode, // string uppercase ou null
    customerEmail: normalizedEmail,
  })
  ```
- *(Intencionalmente omite `customerName` e `customerPhone` para que correções cosméticas de digitação não invalidem a mesma tentativa; mudança de serviços, cupom ou e-mail com a mesma chave retorna `422`.)*

### Matriz Completa de Replay de `Idempotency-Key` (todos os 6 status — fonte única)
Quando `INSERT OR IGNORE` retorna `changes === 0` e relê o registro existente pela `idempotency_key`:

| Condição do registro existente | Status HTTP | Resposta / Comportamento |
|---|---|---|
| `request_hash !== computedHash` | **`422`** | `{ "error": "Idempotency-Key reused with different payload" }` |
| `status === 'pending'` e `checkout_url === null` | **`409`** | Header `Retry-After: 2` + `{ "error": "Payment creation in progress" }` |
| `status === 'pending'` e `checkout_url !== null` | **`200`** | Devolve o pagamento existente (`checkoutUrl` incluída), sem criar nova sessão |
| `status === 'paid'` (`is_free = 1` **ou** `is_free = 0`) | **`200`** | Devolve o pagamento já confirmado (`checkoutUrl: null`), sem cobrar novamente |
| `status === 'partially_refunded'` ou `'refunded'` | **`409`** | `{ "error": "Payment for this Idempotency-Key was already refunded; start a new checkout" }` |
| `status === 'expired'` | **`410`** | `{ "error": "Checkout session expired; start a new checkout with a new Idempotency-Key" }` |
| `status === 'failed'` | **`502`** | `{ "error": "Previous checkout attempt failed; start a new checkout with a new Idempotency-Key" }` |

### Response Body (`201 Created` em nova criação; `200 OK` em replay válido)
```json
{
  "paymentId": "550e8400-e29b-41d4-a716-446655440000",
  "status": "pending",
  "isFree": false,
  "currency": "brl",
  "originalAmountCents": 5500,
  "discountCents": 0,
  "finalAmountCents": 5500,
  "checkoutUrl": "https://checkout.stripe.com/c/pay/cs_test_...",
  "paidAt": null,
  "expiresAt": "2026-12-10T01:00:00.000Z",
  "items": [
    {
      "serviceId": "corte",
      "serviceName": "Cortes de Cabelo",
      "unitPriceCents": 5000,
      "durationMinutes": 45
    }
  ]
}
```
- Quando `isFree === true` (cupom 100%): `status: "paid"`, `finalAmountCents: 0`, `checkoutUrl: null`, `expiresAt: null`, `paidAt: "<ISO-UTC>"`.

### Regras de `discount_cents` nos `line_items[]` da Stripe & Gancho para Fase 3 (`DiscountResolver`)
1. **Envio de `line_items[]` para a Stripe (sem valores negativos):**
   - Se `discountCents === 0`: envia **1 `line_item` por serviço** (`name: item.serviceNameSnapshot`, `unit_amount: item.unitPriceCents`, `quantity: 1`).
   - Se `discountCents > 0`: envia **1 `line_item` consolidado** (`name: "Gueto Barbearia — " + nomes + " (com desconto)"`, `unit_amount: finalAmountCents`, `quantity: 1`), garantindo sempre `session.amount_total === payment.final_amount_cents`.
2. **Ponto de extensão (`DiscountResolver`) na Fase 2.2:**
   - `PaymentService` aceita um `discountResolver?: DiscountResolver` opcional:
     ```ts
     export interface DiscountResolution {
       couponId: string | null;
       discountCents: number;
     }
     export type DiscountResolver = (input: {
       couponCode: string | null;
       originalAmountCents: number;
       serviceIds: string[];
       customerEmail: string;
     }) => DiscountResolution;
     ```
   - **Default na Fase 2.2:** retorna `{ couponId: null, discountCents: 0 }` (se `couponCode` for enviado antes da Fase 3, é ignorado com segurança sem quebrar o checkout).
   - **Nos testes da Fase 2.3 (#7 e #8):** injeta um stub de `DiscountResolver` para validar cupom 100% (`final === 0`) e faixa inválida (`0 < final < 50` → `422`). Na Fase 3, o `CouponService` pluga diretamente nessa interface sem refatoração.

---

## 2. `GET /payments/:id` (Público — Minimização LGPD)

- **Sucesso (`200 OK`):** JSON na raiz (sem `customerName`, `customerEmail` ou `customerPhone`):
```json
{
  "id": "550e8400-e29b-41d4-a716-446655440000",
  "status": "paid",
  "isFree": false,
  "currency": "brl",
  "originalAmountCents": 5500,
  "discountCents": 0,
  "finalAmountCents": 5500,
  "refundedAmountCents": 0,
  "paidAt": "2026-12-10T00:35:12.000Z",
  "expiresAt": "2026-12-10T01:00:00.000Z",
  "createdAt": "2026-12-10T00:30:00.000Z",
  "items": [
    {
      "serviceId": "corte",
      "serviceName": "Cortes de Cabelo",
      "unitPriceCents": 5000,
      "durationMinutes": 45
    }
  ]
}
```
- **Inexistente:** **`404 Not Found`** `{ "error": "Payment not found" }`.

---

## 3. `POST /payments/:id/refund` (Admin)

### Autenticação Admin (tempo constante segura)
- Se `ADMIN_API_KEY` não estiver configurada no servidor → **`503 Service Unavailable`** `{ "error": "Admin API is not configured" }`.
- Precedência de headers: primeiro `Authorization: Bearer <token>`; se ausente, usa `x-admin-api-key`.
- Comparação segura contra timing attack **sem risco de `RangeError`**: aplica `SHA-256` em ambos os valores antes de chamar `crypto.timingSafeEqual(hashA, hashB)`.
- Ausente ou divergente → **`401 Unauthorized`** `{ "error": "Unauthorized" }`.

### Request & Respostas
- **Request Body:** vazio (ignorado; reembolso é sempre total conforme Bloco 5).
- **Pagamento não encontrado:** **`404 Not Found`** `{ "error": "Payment not found" }`.
- **Status diferente de `'paid'`:** **`409 Conflict`** `{ "error": "Only paid payments can be refunded" }`.
- **Caso `is_free = 1` (`paid`):** transita atomicamente para `status = 'refunded'` (`refunded_amount_cents = 0`) no banco e responde **`200 OK`**:
  ```json
  { "paymentId": "...", "status": "refunded", "refundRequested": true }
  ```
- **Caso `is_free = 0` (`paid`):**
  - Se `stripe_payment_intent_id === null`: emite **`[ALERT]`** e responde **`409 Conflict`** `{ "error": "Payment cannot be refunded automatically without Stripe payment intent" }`.
  - Chama `PaymentProvider.refundPayment(stripePaymentIntentId, "refund:" + payment.id)` (passando `Idempotency-Key` à Stripe para blindar contra duplo clique do Admin).
  - Em sucesso → **`202 Accepted`**:
    ```json
    { "paymentId": "...", "status": "paid", "refundRequested": true }
    ```
    *(Status definitivo muda para `refunded` apenas via webhook `charge.refunded`.)*
  - Em `PaymentProviderError`: `"already_refunded"` → **`409 Conflict`**; `"unavailable"` → **`502 Bad Gateway`**; `"invalid_request"` → loga **`[ALERT]`** e **`500 Internal Server Error`**.

---

## 4. `POST /payments/webhook`

- **Middleware:** `express.raw({ type: "application/json", limit: "100kb" })` registrado **antes** do `express.json()` global.
- **Respostas:**
  - `applied`, `duplicate`, `ignored` → **`200 OK`** `{ "received": true }`.
  - Assinatura ausente/inválida ou divergência de `livemode` → **`400 Bad Request`** `{ "error": "..." }` (sem tocar no banco).
  - `retry` (ex.: `charge.refunded` antes do `paid`) ou erro inesperado de banco → **`500 Internal Server Error`** `{ "error": "..." }` (com `ROLLBACK`).

---

## 5. Tabela Canônica de Variáveis `.env` (Fase 2.2)

> Toda leitura de `process.env` permanece isolada na função pura `loadEnv(source = process.env)` em `backend/src/config/env.ts` (chamada no boot em `server.ts`, facilitando testes unitários).

| Variável | Obrigatória no Boot | Padrão | Validação / Observação |
|---|---|---|---|
| `PORT` | Não | `3333` | Inteiro `1..65535` |
| `DB_PATH` | Não | `./data/gueto.db` | Caminho SQLite ou `:memory:` |
| `CORS_ORIGIN` | Não | `http://localhost:5173` | Origem permitida no CORS |
| `FRONTEND_URL` | Não | valor de `CORS_ORIGIN` | Base das URLs de retorno da Stripe |
| `STRIPE_SECRET_KEY` | **Sim** | — | Deve iniciar com `sk_test_` ou `sk_live_` (define `expectedLivemode`) |
| `STRIPE_WEBHOOK_SECRET` | **Sim** | — | Deve iniciar com `whsec_`. *(Aviso no `.env.example`: `stripe listen` gera um `whsec_` local próprio, diferente do Dashboard.)* |
| `STRIPE_SUCCESS_URL` | Não | `${FRONTEND_URL}/agendamento/sucesso?payment_id={PAYMENT_ID}` | Se customizada sem `{PAYMENT_ID}`, anexa `?payment_id=...` (ou `&payment_id=...`) |
| `STRIPE_CANCEL_URL` | Não | `${FRONTEND_URL}/agendamento/cancelado?payment_id={PAYMENT_ID}` | Mesma regra de substituição de `{PAYMENT_ID}` |
| `STRIPE_ENABLE_CARD` | Não | `true` | Booleano (`true`/`false`); ao menos 1 entre Card e Pix deve ser `true` |
| `STRIPE_ENABLE_PIX` | Não | `true` | Booleano (`true`/`false`); ao menos 1 entre Card e Pix deve ser `true` |
| `STRIPE_ENABLE_INSTALLMENTS` | Não | `false` | Booleano (`true`/`false`); só efetivo se `STRIPE_ENABLE_CARD=true` |
| `STRIPE_INSTALLMENTS_MIN_AMOUNT_CENTS` | Não | `10000` | Inteiro `>= 50` (R\$ 100,00 padrão) |
| `ADMIN_API_KEY` | Não *(obrigatória p/ usar `/refund`)* | `undefined` | Se ausente no boot, servidor sobe normalmente, mas `/payments/:id/refund` retorna `503` |
