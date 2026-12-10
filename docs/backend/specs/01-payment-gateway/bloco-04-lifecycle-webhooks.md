# Bloco 4 — Ciclo de Vida, Webhooks & Idempotência

- **Status:** `Aprovado (revisado após auditoria)`
- **Índice:** [`README.md`](./README.md) · **Contratos HTTP:** [`bloco-08-http-contracts-env.md`](./bloco-08-http-contracts-env.md)

---

## 1. Máquina de Estados (Fonte Única de Verdade)

Todo pagamento pago (`is_free = 0`) nasce com `status = 'pending'` antes do redirecionamento para a Stripe (1 nova Checkout Session e 1 novo registro `payments` por tentativa):

```text
pending ──▶ paid ──▶ partially_refunded ──▶ refunded
   │          └──────────────────────────▶ refunded
   ├──▶ expired  ──(exceção: pagamento tardio)──▶ paid
   └──▶ failed   ──(exceção: pagamento tardio)──▶ paid
```

### Regras de Transição
- **`refunded`** é o único estado estritamente terminal.
- **`paid`** nunca regride para `pending`, `expired` ou `failed`.
- **`failed` não vira `expired`:** se `async_payment_failed` marcou `failed`, a chegada posterior de `checkout.session.expired` é ignorada (`ignored`) para preservar o motivo real da falha.
- **Exceção deliberada (`expired | failed → paid`):** se o dinheiro de fato entrou (webhook fora de ordem ou pagamento no limite), a transição para `paid` é aceita, limpando `failure_reason` (exigido pelo `CHECK`), gravando `needs_review = 1`, `review_reason = COALESCE(review_reason, 'late_payment_after_terminal_state')` e emitindo log **`[ALERT]`**.
- **Transição inválida** (ex.: `expired` chegando depois de `paid`): *no-op* com `outcome = 'ignored'` em `webhook_events`, log de aviso e resposta **`200 OK`** (nunca `500`, evitando retries infinitos).
- **Pagamento duplicado por tentativa (regra para a Fase 4):** se um segundo `paid` chegar para o mesmo agendamento já confirmado/pago, marca `needs_review = 1`, `review_reason = COALESCE(review_reason, 'duplicate_booking_payment')`, emite **`[ALERT]`** e aciona reembolso.

---

## 2. Eventos da Stripe (`POST /payments/webhook`)

> **Requisito na criação da Checkout Session:** enviar `metadata.payment_id = payment.id` tanto na `Session` quanto em `payment_intent_data.metadata.payment_id` para que eventos `charge.refunded` também carreguem o fallback caso cheguem antes do `completed`.

| Evento Stripe | Busca do Pagamento | Regra de Processamento |
|---|---|---|
| `checkout.session.completed` | `stripe_session_id` (fallback: `metadata.payment_id`) | Se `payment_status === "paid"`, valida moeda/valor e marca `paid` preenchendo `stripe_payment_intent_id` e `paid_at = COALESCE(paid_at, nowIso)` (se `paymentIntentId === null` em `is_free = 0`, marca `paid` com `needs_review = 1`, `review_reason = COALESCE(review_reason, 'missing_payment_intent')` + `[ALERT]` — ou se valor/moeda divergir, `ignored`). Se `payment_status === "unpaid"` (Pix/assíncrono aguardando), mantém `pending`, grava `webhook_events` com `outcome = 'ignored'` (sem preencher `paid_at`) e aguarda `async_payment_*`. Se `payment_status === "no_payment_required"` em `is_free = 0`, trata como `amount_mismatch` (`ignored` + `needs_review = 1` + `[ALERT]`). |
| `checkout.session.async_payment_succeeded` | `stripe_session_id` (fallback: `metadata.payment_id`) | Valida moeda/valor e marca `paid`, preenchendo `stripe_payment_intent_id` e `paid_at = COALESCE(paid_at, nowIso)` (se `paymentIntentId === null` em `is_free = 0`, marca `paid` com `needs_review = 1`, `review_reason = COALESCE(review_reason, 'missing_payment_intent')` + `[ALERT]`). |
| `checkout.session.async_payment_failed` | `stripe_session_id` (fallback: `metadata.payment_id`) | Marca `failed` com `failure_reason = 'async_payment_failed'` (apenas se `pending`). |
| `checkout.session.expired` | `stripe_session_id` (fallback: `metadata.payment_id`) | Marca `expired` (apenas se `pending`). |
| `charge.refunded` | `stripe_payment_intent_id` (fallback: `metadata.payment_id` do Charge) | Se `needs_review === 0` e (`status === 'pending'` ou `status IN ('expired', 'failed') AND stripe_payment_intent_id IS NULL`): **não** grava `webhook_events` e retorna **`500`** (`retry`) para a Stripe reenviar após o `paid`. Se já pago (`paid` / `partially_refunded`): atualiza `refunded_amount_cents` monotonicamente (`MAX(atual, novo)`) limitado a `final_amount_cents`, marcando `refunded` se `charge.refunded === true` ou `charge.amount_refunded >= charge.amount`, senão `partially_refunded`. Se `needs_review === 1` em `pending`, `expired` ou `failed` (ex.: `amount_mismatch` prévio), grava `ignored` (`200`) + `[ALERT]` para não gerar loop infinito de retry. |
| *Qualquer outro evento* | — | Grava `webhook_events` (`outcome = 'ignored'`, `payment_id = NULL`) e responde **`200 OK`**. |

---

## 3. Segurança, Validações & Atomicidade

- **Middleware `raw`:** `POST /payments/webhook` usa `express.raw({ type: "application/json" })` **antes** do `express.json()` global e valida o header `stripe-signature` contra `STRIPE_WEBHOOK_SECRET`. Assinatura ausente ou inválida → **`400 Bad Request`** sem tocar no banco.
- **Coerência de ambiente (`livemode`):** verifica se `event.livemode` corresponde ao ambiente da chave configurada (`sk_live_` vs. `sk_test_`). Em divergência → emite **`[ALERT]`**, não toca no banco e responde **`400 Bad Request`**.
- **Evento em pagamento gratuito (`is_free = 1`):** pagamento gratuito nunca deve receber evento da Stripe; se ocorrer, mantém `payments.status = 'paid'`, grava `webhook_events` com `outcome = 'ignored'`, marca `needs_review = 1` com `review_reason = COALESCE(review_reason, 'free_payment_received_webhook')`, emite **`[ALERT]`** e responde **`200 OK`**.
- **Validação de valor e moeda:** antes de marcar `paid` (apenas para `is_free = 0`), compara `session.currency === "brl"` e `session.amount_total === payment.final_amount_cents`. Se divergir: **não** marca `paid`, mantém o status atual, grava `webhook_events` com `outcome = 'ignored'`, marca `needs_review = 1` com `review_reason = COALESCE(review_reason, 'amount_mismatch')`, emite **`[ALERT]`** e responde **`200 OK`**.
- **Divergência de reembolso:** se `charge.amount_refunded > payment.final_amount_cents`, limita o valor gravado a `final_amount_cents`, marca `needs_review = 1` com `review_reason = COALESCE(review_reason, 'refund_exceeds_amount')` e emite **`[ALERT]`** (nunca estoura o `CHECK` nem cai em `500` infinito).
- **Pagamento não encontrado no webhook:** grava o evento em `webhook_events` (`payment_id = NULL`, `outcome = 'ignored'`), loga aviso e responde **`200 OK`**.
- **Preservação do primeiro motivo (`COALESCE`):** sempre que um evento marcar `needs_review = 1`, preserva o `review_reason` existente via `COALESCE(review_reason, ?)` e registra o novo motivo em log `[ALERT]`.
- **Transação Atômica & Idempotência:** `INSERT OR IGNORE INTO webhook_events` + `UPDATE payments ... WHERE id = ? AND status IN (...)` executam sempre dentro da mesma transação SQLite (`BEGIN IMMEDIATE` ... `COMMIT`), com `ROLLBACK` em falhas inesperadas (respondendo `500` para retry seguro).
- **Performance:** responder `200 OK` imediatamente após o `COMMIT` da transação.
