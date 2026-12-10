# Bloco 7 — Arquitetura & Spec-Driven Testing (Gateway Stripe)

- **Status:** `Aprovado (revisado após auditoria)`
- **Índice:** [`README.md`](./README.md) · **Contratos HTTP:** [`bloco-08-http-contracts-env.md`](./bloco-08-http-contracts-env.md) · **Pendências:** [`docs/pendencias.md`](../../../pendencias.md)

---

## 1. Arquitetura em Camadas (Inversão de Dependência Enxuta)

```text
HTTP (app.ts: webhook com express.raw ANTES do express.json global → routes + controllers)
  └──▶ PaymentService (orquestra catálogo, idempotência, fluxo grátis vs. Stripe, webhooks)
         ├──▶ ServiceRepository (preço oficial em centavos)
         ├──▶ PaymentRepository (SQLite síncrono: payments, payment_items, webhook_events, transações atômicas)
         └──▶ PaymentProvider (interface mínima: apenas comunicação externa)
                └──▶ StripePaymentProvider (único módulo que importa o SDK `stripe`)
```

### Ordem de Middlewares em `src/app.ts`
- A rota `POST /payments/webhook` **deve** ser registrada **antes** do `app.use(express.json({ limit: "100kb" }))` global, usando `express.raw({ type: "application/json", limit: "100kb" })` para preservar o `Buffer` original exigido pelo `stripe-signature`.

### Contrato de `PaymentProvider` (`src/providers/payment.provider.ts`)
- `createCheckoutSession(input)` → recebe `paymentId` (enviado à Stripe como `Idempotency-Key` da SDK, em `metadata.payment_id` da Session e em `payment_intent_data.metadata.payment_id`), `items: Array<{ name: string; unitPriceCents: number }>`, `discountCents`, `finalAmountCents`, `expiresAtUnix`, `successUrl`, `cancelUrl`, `customerEmail`, `enableInstallments`, e retorna `{ sessionId, checkoutUrl }`. Regra de `line_items[]` com desconto e flags `enableCard`/`enablePix` definidas em [`bloco-08-http-contracts-env.md`](./bloco-08-http-contracts-env.md).
- `constructWebhookEvent(rawBody, signature)` → valida `stripe-signature` contra `STRIPE_WEBHOOK_SECRET` e devolve uma **union discriminada** normalizada (`NormalizedWebhookEvent`) sem vazar tipos da SDK da Stripe.
- `refundPayment(paymentIntentId, idempotencyKey)` → solicita reembolso total à Stripe enviando `idempotencyKey` (`refund:${payment.id}`) contra duplo clique (controller responde **`202 Accepted`** para `is_free = 0`); **não** altera `payments.status` localmente — o webhook `charge.refunded` segue como fonte única de verdade. (Para `is_free = 1`, o `PaymentService` executa estorno lógico direto no banco e responde **`200 OK`** sem chamar o provider.)
- **Erros tipados do provider (`PaymentProviderError`):** traduz erros externos da Stripe dentro do `StripePaymentProvider` usando `kind: "unavailable" | "invalid_request" | "invalid_signature" | "already_refunded"`, evitando que o `PaymentService` importe ou faça `instanceof` em classes da SDK da Stripe.

### Tipo Normalizado do Webhook (`NormalizedWebhookEvent`)
Todo evento retorna `eventId`, `livemode` e `created`:

```ts
export type NormalizedWebhookEvent =
  | {
      type: "checkout.session.completed";
      eventId: string;
      livemode: boolean;
      created: number;
      sessionId: string;
      paymentIdFromMetadata: string | null;
      paymentStatus: "paid" | "unpaid" | "no_payment_required";
      amountTotalCents: number | null;
      currency: string | null;
      paymentIntentId: string | null;
    }
  | {
      type: "checkout.session.async_payment_succeeded";
      eventId: string;
      livemode: boolean;
      created: number;
      sessionId: string;
      paymentIdFromMetadata: string | null;
      amountTotalCents: number | null;
      currency: string | null;
      paymentIntentId: string | null;
    }
  | {
      type: "checkout.session.async_payment_failed" | "checkout.session.expired";
      eventId: string;
      livemode: boolean;
      created: number;
      sessionId: string;
      paymentIdFromMetadata: string | null;
    }
  | {
      type: "charge.refunded";
      eventId: string;
      livemode: boolean;
      created: number;
      paymentIntentId: string | null;
      paymentIdFromMetadata: string | null;
      chargeAmountCents: number;
      amountRefundedCents: number;
      refunded: boolean;
    }
  | {
      type: "ignored";
      rawType: string;
      eventId: string;
      livemode: boolean;
      created: number;
    };
```

### Repositório Síncrono (`PaymentRepository`)
- `PaymentRepository` retorna **`T` síncrono** (não `T | Promise<T>`), porque `node:sqlite` exige transações síncronas (`BEGIN IMMEDIATE` → `COMMIT`) sem `await` intermediário.
- Na futura migração para PostgreSQL, os retornos migram para `Promise<T>` com uso obrigatório de `no-floating-promises` (ver `ADR-03` e [`docs/pendencias.md` #13](../../../pendencias.md#13-migração-futura-de-sqlite-nodesqlite-para-postgresql-pg)).

### Fluxo de Criação (`PaymentService`) & Concorrência
1. Valida entrada (`serviceIds`, `customerName`, `customerEmail`, `customerPhone`, `couponCode` e header `Idempotency-Key`). Se `Idempotency-Key` estiver presente, calcula `request_hash`; se ausente, ambos permanecem `null`.
2. Busca os serviços oficiais ativos em `ServiceRepository.findByIds(serviceIds)`, soma `original_amount_cents`, resolve desconto via `DiscountResolver` injetável (default `0` na Fase 2.2) e garante a constante **`STRIPE_MIN_AMOUNT_CENTS`** (`50` centavos em BRL):
   - `0 < final < STRIPE_MIN_AMOUNT_CENTS` → retorna **`422 Unprocessable Entity`**.
3. **Inserção idempotente atômica (evita corrida no `UNIQUE` sem mascarar `CHECK`):**
   - `final === 0` → delega para método privado `createFreePayment(...)` (`INSERT ... ON CONFLICT(idempotency_key) DO NOTHING` com `is_free = 1`, `status = 'paid'`, `paid_at = nowIso` + `payment_items` na mesma transação).
   - `final >= STRIPE_MIN_AMOUNT_CENTS` → tenta `INSERT ... ON CONFLICT(idempotency_key) DO NOTHING` com `status = 'pending'`, `expires_at` = +`CHECKOUT_EXPIRATION_MINUTES`, `idempotency_key` e `request_hash` + `payment_items` na mesma transação.
   - Se `changes === 0` (conflito na `idempotency_key`): relê o registro existente e aplica a **matriz completa dos 6 estados** definida em [`bloco-08-http-contracts-env.md`](./bloco-08-http-contracts-env.md#matriz-completa-de-replay-de-idempotency-key-todos-os-6-status--fonte-única).
4. Quando o registro `pending` é novo: chama `PaymentProvider.createCheckoutSession` passando `payment.id` como `Idempotency-Key` na Stripe → atualiza `stripe_session_id` e `checkout_url`.
5. **Falha na criação da sessão na Stripe:** grava `status = 'failed'` com `failure_reason = 'stripe_session_creation_failed'` e mapeia `PaymentProviderError.kind`:
   - `"unavailable"` → retorna **`502 Bad Gateway`** (cliente pode tentar novamente).
   - `"invalid_request"` (bug de parâmetro interno) → loga **`[ALERT]`** e retorna **`500 Internal Server Error`**.

### Ordem no Webhook (`handleWebhook`)
1. `PaymentProvider.constructWebhookEvent(rawBody, signature)` → se `kind === "invalid_signature"`, retorna **`400 Bad Request`** sem tocar no banco.
2. Verifica `event.livemode === expectedLivemode` → se divergir, emite **`[ALERT]`**, não toca no banco e retorna **`400 Bad Request`**.
3. Chama `PaymentRepository.applyWebhookTransition(...)` (avaliando `is_free = 1` antes das transições de status) e mapeia `applied` / `duplicate` / `ignored` → **`200`**, `retry` → **`500`**.

### Varredura de `pending` Órfãos
- `expireStalePayments(nowIso)` é função pura exportada no repositório/serviço (testada com relógio injetado, sem timers no `node:test`).
- O `setInterval(...).unref()` fica exclusivamente em `server.ts` e é encerrado no `shutdown`.

---

## 2. Critérios de Teste Automatizado (`backend/tests/payments.test.ts`)

Rodados com **`node:test` + SQLite `:memory:` + `FakePaymentProvider`** (sem internet, rápidos e determinísticos):

### Criação, Segurança & Idempotência
1. Preço oficial vem do banco (ignora manipulação externa) e serviço inexistente/inativo retorna `404`.
2. Registro `pending` é gravado **antes** de chamar o provider, e `payment.id` é enviado como `Idempotency-Key`, em `metadata.payment_id` e `payment_intent_data.metadata.payment_id`.
3. Duplo clique idempotente: mesma `idempotency_key` + mesmo payload devolve o mesmo pagamento sem criar segunda sessão.
4. Corrida / conflito na inserção de `idempotency_key`: se `checkout_url === null` retorna **`409`** (`Retry-After: 2`); nunca vaza `SQLITE_CONSTRAINT_UNIQUE` como `500`.
5. Reenvio com mesma `idempotency_key` para pagamento `failed` retorna **`502`** e para `expired` retorna **`410`** (nunca `200` com `checkout_url: null`).
6. Mesma `idempotency_key` com payload diferente (`serviceIds`, `couponCode` ou `customerEmail` divergente) retorna **`422`**; e sem header `Idempotency-Key` grava ambos `NULL` sem violar `CHECK`.
7. Cupom 100% (`final === 0`): `createFreePayment` cria `paid` com `is_free = 1` e `stripe_* = null`, sem chamar `PaymentProvider`.
8. Faixa inválida (`0 < final < STRIPE_MIN_AMOUNT_CENTS`): retorna **`422`** (usando a constante, sem número mágico).
9. Falha do provider na criação: marca `failed` + `failure_reason = 'stripe_session_creation_failed'` (`502` em `"unavailable"`; `500` + log em `"invalid_request"`).

### Webhooks, Transação Atômica & Anomalias
10. Middleware `express.raw` preserva o `Buffer` intacto em `POST /payments/webhook` mesmo com `express.json()` global ativo no `app.ts`.
11. Assinatura inválida ou ausente retorna **`400`** sem tocar em `webhook_events` ou `payments`.
12. `livemode` incompatível com o ambiente configurado emite alerta, não toca no banco e retorna **`400`**.
13. `checkout.session.completed` (`paid`) e `async_payment_succeeded` transitam `pending → paid` salvando `stripe_payment_intent_id`; `completed` (`unpaid`) mantém `pending`; `completed` (`no_payment_required`) em `is_free = 0` marca `amount_mismatch` (`ignored`).
14. `async_payment_failed` e `expired` transitam corretamente a partir de `pending`; `async_payment_failed` seguido de `checkout.session.expired` preserva `failed`.
15. Idempotência de evento: reentrega ou corrida com mesmo `eventId` retorna `200` (`duplicate`) sem reprocessar.
16. **Atomicidade (rollback):** falha injetada no `UPDATE payments` faz rollback e **não** deixa o `eventId` gravado em `webhook_events`.
17. Transição inválida (`expired` depois de `paid`) grava `outcome = 'ignored'` e retorna `200`.
18. Pagamento não encontrado (ex.: `charge.refunded` avulso) grava `outcome = 'ignored'` (`payment_id = null`) e retorna `200`.
19. Evento desconhecido retorna `200` (`outcome = 'ignored'`, `payment_id = null`) sem efeito em `payments`.
20. Evento recebido para pagamento `is_free = 1` grava `ignored`, marca `needs_review = 1` com `review_reason = 'free_payment_received_webhook'` e retorna `200`.
21. `charge.refunded` chegando antes de `paid`:
    - `needs_review === 0` e (`status === 'pending'` ou `status IN ('expired', 'failed') AND stripe_payment_intent_id IS NULL`) → rollback sem gravar evento e retorna **`500`** (`retry`).
    - `needs_review === 1` em `pending`, `expired` ou `failed` → grava `ignored` e retorna **`200`** (sem loop infinito).
22. Reembolso parcial → parcial (fora de ordem) → total: atualiza `refunded_amount_cents` monotonicamente (`MAX`) e transita `paid → partially_refunded → refunded`.
23. `amount_refunded > final_amount_cents` limita ao total e marca `needs_review = 1` (`refund_exceeds_amount`).
24. Mismatch de valor/moeda e pagamento tardio (`expired | failed → paid`, limpando `failure_reason`) marcam `needs_review = 1` preservando o primeiro `review_reason` (`COALESCE`).
25. `expireStalePayments(nowIso)` expira apenas `pending` não gratuitos vencidos, com relógio injetado.

### Múltiplos Serviços, LGPD & Reembolso Admin
26. Múltiplos serviços (`serviceIds: ["corte", "manutencao"]`) salvam snapshots em `payment_items`, somam `original_amount_cents` corretamente e rejeitam array vazio, IDs duplicados ou qualquer serviço inexistente/inativo (`400`/`404`).
27. `GET /payments/:id` devolve resumo + `items` sem expor PII (`customerEmail` e `customerPhone` ausentes na resposta pública).
28. `POST /payments/:id/refund` exige auth Admin (`401` sem/com chave inválida), chama `refundPayment` e retorna **`202`** para `is_free = 0` (`paid`), aplica estorno lógico (`200` → `refunded`) para `is_free = 1` (`paid`) e retorna **`409`** para status não reembolsável.

---

## 3. Checklist Manual com Stripe CLI (antes do PR da Fase 2)

- [x] Conferir no Dashboard da Stripe (conta sandbox) que **Cartão** e **Pix** estão ativados em *Payment Method Settings* (requisito do `allowed_payment_method_types` na API `2026-11-18.endive`).
- [x] Subir servidor local e conectar `stripe listen --all-snapshot --forward-to http://127.0.0.1:<PORT>/payments/webhook` *(nota: o `.env.example` alerta que o `stripe listen` gera um `whsec_` local próprio, diferente do segredo do painel)*.
- [x] Completar pagamento real em Modo Teste (Cartão — `pending → paid` via webhook assinado `checkout.session.completed`).
- [x] Disparar eventos assíncronos (simulando Pix):
  - `stripe trigger checkout.session.async_payment_failed` → `200 OK` *(obs.: fixture `async_payment_succeeded` da Stripe CLI exige `sepa_debit`, indisponível em conta BR/BRL; coberto integralmente em `payments.test.ts` CA-13/CA-24)*.
- [x] Disparar expiração e reembolso (`checkout.session.expired` + `charge.refunded` via `stripe trigger` e reembolso real `POST /payments/:id/refund` → `202 Accepted` → webhook `charge.refunded` → `refunded`).
