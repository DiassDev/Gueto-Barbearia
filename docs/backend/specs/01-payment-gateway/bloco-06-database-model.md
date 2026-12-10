# Bloco 6 — Modelagem de Banco (`payments`, `payment_items` & `webhook_events`)

- **Status:** `Aprovado (v3 — normalizado com payment_items + Caminho A confirmado)` *(ver [`docs/pendencias.md` #7 e #9](../../../pendencias.md#9-cupom-de-100--pagamento-gratuito-is_free--1))*

---

## 1. Configuração Obrigatória da Conexão (SQLite)

Todo banco aberto em `backend/src/config/database.ts` deve aplicar:

```sql
PRAGMA foreign_keys = ON;     -- desligado por padrão no SQLite; garante integridade das REFERENCES
PRAGMA journal_mode = WAL;    -- leitura e escrita concorrentes (apenas para banco em arquivo)
PRAGMA busy_timeout = 5000;   -- evita SQLITE_BUSY quando dois webhooks chegam juntos no BEGIN IMMEDIATE
```

> **Padrão de compatibilidade (SQLite → PostgreSQL):** valores monetários sempre em centavos (`INTEGER`), datas em ISO-8601 UTC (`TEXT`), booleanos como `INTEGER` (`0`/`1`), `FOREIGN KEY` explícitas e SQL isolado em `repositories/`.

---

## 2. Tabelas `payments` & `payment_items`

> **Nota de migração SQLite:** o SQLite não suporta adicionar coluna `UNIQUE` via `ALTER TABLE`. Como ainda não estamos em produção, incluir `idempotency_key` e `request_hash` diretamente no `CREATE TABLE` abaixo. Os itens do pedido ficam normalizados em `payment_items` (3ª Forma Normal) com snapshot de nome, preço e duração.

```sql
CREATE TABLE IF NOT EXISTS payments (
  id TEXT PRIMARY KEY,                                  -- UUID gerado pelo backend ANTES de chamar a Stripe
  coupon_id TEXT,                                       -- FK adicionada na Fase 3 (Cupons)

  idempotency_key TEXT UNIQUE,                          -- evita duplicidade em duplo clique no checkout (NULL permitido para múltiplos registros internos)
  request_hash TEXT,                                    -- SHA-256 canônico do payload relevante; mesma chave + hash diferente retorna 422

  stripe_session_id TEXT UNIQUE,                        -- NULL em pagamento gratuito ou antes de criar a session
  stripe_payment_intent_id TEXT UNIQUE,                 -- preenchido no completed/async_succeeded; usado pelo charge.refunded

  original_amount_cents INTEGER NOT NULL CHECK (original_amount_cents > 0),
  discount_cents        INTEGER NOT NULL DEFAULT 0 CHECK (discount_cents >= 0),
  final_amount_cents    INTEGER NOT NULL CHECK (final_amount_cents >= 0),
  refunded_amount_cents INTEGER NOT NULL DEFAULT 0 CHECK (refunded_amount_cents >= 0),
  currency TEXT NOT NULL DEFAULT 'brl' CHECK (currency = 'brl'),

  is_free INTEGER NOT NULL DEFAULT 0 CHECK (is_free IN (0, 1)),

  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'paid', 'partially_refunded', 'refunded', 'expired', 'failed')),

  failure_reason TEXT
    CHECK (failure_reason IS NULL OR failure_reason IN
      ('stripe_session_creation_failed', 'async_payment_failed')),

  needs_review INTEGER NOT NULL DEFAULT 0 CHECK (needs_review IN (0, 1)),
  review_reason TEXT
    CHECK (review_reason IS NULL OR review_reason IN
      ('amount_mismatch',
       'missing_payment_intent',
       'late_payment_after_terminal_state',
       'duplicate_booking_payment',
       'free_payment_received_webhook',
       'refund_exceeds_amount')),

  customer_name  TEXT NOT NULL,
  customer_email TEXT NOT NULL,
  customer_phone TEXT NOT NULL,
  checkout_url   TEXT,                                  -- expira junto com a session; não reutilizar após 'expired'
  paid_at        TEXT,                                  -- ISO-8601 UTC preenchido ao transitar para 'paid'
  expires_at     TEXT,                                  -- ISO-8601 UTC; NULL em pagamento gratuito
  created_at     TEXT NOT NULL,
  updated_at     TEXT NOT NULL,

  -- Coerência dos valores
  CHECK (final_amount_cents = original_amount_cents - discount_cents),
  CHECK (refunded_amount_cents <= final_amount_cents),

  -- Pagamento gratuito (cupom 100%): valor zero, já pago (ou estornado logicamente via Admin), sem vínculo com a Stripe
  CHECK (
    (is_free = 1 AND final_amount_cents = 0 AND refunded_amount_cents = 0
       AND status IN ('paid', 'refunded')
       AND stripe_session_id IS NULL AND stripe_payment_intent_id IS NULL)
    OR
    (is_free = 0 AND final_amount_cents > 0)
  ),

  -- failure_reason só existe em pagamento failed; needs_review exige motivo; idempotency_key e request_hash andam sempre juntos
  CHECK (failure_reason IS NULL OR status = 'failed'),
  CHECK (needs_review = 0 OR review_reason IS NOT NULL),
  CHECK (is_free = 1 OR expires_at IS NOT NULL),
  CHECK (
    (idempotency_key IS NULL AND request_hash IS NULL)
    OR
    (idempotency_key IS NOT NULL AND request_hash IS NOT NULL)
  )
);

CREATE TABLE IF NOT EXISTS payment_items (
  id TEXT PRIMARY KEY,
  payment_id TEXT NOT NULL REFERENCES payments(id) ON DELETE CASCADE,
  service_id TEXT NOT NULL REFERENCES services(id),
  service_name_snapshot TEXT NOT NULL,
  unit_price_cents INTEGER NOT NULL CHECK (unit_price_cents > 0),
  duration_minutes_snapshot INTEGER NOT NULL CHECK (duration_minutes_snapshot > 0),
  created_at TEXT NOT NULL,
  UNIQUE (payment_id, service_id)
);

CREATE INDEX IF NOT EXISTS idx_payments_status ON payments(status);
CREATE INDEX IF NOT EXISTS idx_payments_needs_review ON payments(needs_review) WHERE needs_review = 1;
CREATE INDEX IF NOT EXISTS idx_payments_pending_expires ON payments(status, expires_at) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS idx_payment_items_payment_id ON payment_items(payment_id);
CREATE INDEX IF NOT EXISTS idx_payment_items_service_id ON payment_items(service_id);
```

### Notas de Projeto
- **Snapshot normalizado (`payment_items`):** `payments` e seus registros filhos em `payment_items` são inseridos sempre na mesma transação (`BEGIN IMMEDIATE ... COMMIT`). `unit_price_cents`, `service_name_snapshot` e `duration_minutes_snapshot` ficam congelados no momento da compra, protegendo histórico financeiro e métricas mesmo quando o catálogo mudar.
- **Snapshot de totais:** `original_amount_cents` (= soma dos `unit_price_cents`), `discount_cents` e `final_amount_cents` são gravados na criação e nunca recalculados a partir de `services`.
- **UUID antes da Stripe:** o registro `pending` nasce antes de `stripe.checkout.sessions.create`, enviando `payment.id` como `Idempotency-Key` da SDK, em `metadata.payment_id` da Session e em `payment_intent_data.metadata.payment_id` para reconciliação caso ocorra queda ou `charge.refunded` chegue antes do `completed`.
- **Falha antes da Stripe:** se a chamada à Stripe falhar, o pagamento vai para `failed` com `failure_reason = 'stripe_session_creation_failed'` (transição local, sem webhook).
- **Idempotência de criação:** quando `Idempotency-Key` está ausente, `idempotency_key` e `request_hash` são ambos `NULL`. Quando presente e `INSERT ... ON CONFLICT(idempotency_key) DO NOTHING` retorna `changes === 0` (sem silenciar violações de `CHECK`/`NOT NULL`), relê o registro pela `idempotency_key` e aplica a **matriz completa dos 6 estados** definida em [`bloco-08-http-contracts-env.md`](./bloco-08-http-contracts-env.md#matriz-completa-de-replay-de-idempotency-key-todos-os-6-status--fonte-única) (`422` em `request_hash` divergente, `409` em `pending` sem `checkout_url` ou já `refunded`/`partially_refunded`, `502` em `failed`, `410` em `expired`, `200` em `pending` com `checkout_url` ou `paid`).
- **Limites da Stripe:**
  - `expires_at`: constante nomeada `CHECKOUT_EXPIRATION_MINUTES = 30` (dentro da faixa Stripe 30 min–24 h).
  - Mínimo em `BRL`: constante `STRIPE_MIN_AMOUNT_CENTS = 50` (R\$ 0,50 para Cartão/Pix), validada no `PaymentService` (não como `CHECK` no banco).
- **`paid_at` e `updated_at`:** `updated_at` é atualizado pelo repositório em todo `UPDATE`; `paid_at` é gravado com `nowIso` em `createFreePayment` e via `COALESCE(paid_at, ?)` (usando `nowIso` do relógio do servidor) em toda transição para `paid` no `applyWebhookTransition`.

---

## 3. Tabela `webhook_events`

```sql
CREATE TABLE IF NOT EXISTS webhook_events (
  stripe_event_id TEXT PRIMARY KEY,
  type TEXT NOT NULL,
  payment_id TEXT REFERENCES payments(id),              -- NULL quando nenhum pagamento local foi encontrado
  outcome TEXT NOT NULL CHECK (outcome IN ('applied', 'ignored')),
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_webhook_events_created_at ON webhook_events(created_at);  -- limpeza > 90 dias
CREATE INDEX IF NOT EXISTS idx_webhook_events_payment_id ON webhook_events(payment_id) WHERE payment_id IS NOT NULL;
```

---

## 4. Contrato do Repositório: `applyWebhookTransition(...)`

Executa uma única transação atômica: `BEGIN IMMEDIATE` → `INSERT INTO webhook_events ... ON CONFLICT(stripe_event_id) DO NOTHING` (se `changes === 0`, faz `COMMIT` e retorna `duplicate` imediatamente) → busca/valida pagamento e executa `UPDATE payments ... WHERE id = ? AND status IN (...)` → `COMMIT` (`ROLLBACK` desfaz tudo — inclusive o `INSERT` em `webhook_events` — em `retry` ou qualquer erro). Retorna `{ outcome, paymentId, alert? }`, deixando o log `[ALERT]` desacoplado no `PaymentService`.

| Resultado | Quando acontece | Transação | Resposta HTTP |
|---|---|---|---|
| `applied` | Transição válida aplicada | `COMMIT` | `200` |
| `duplicate` | `changes === 0` no `ON CONFLICT(stripe_event_id) DO NOTHING` (reentrega ou corrida) | `COMMIT` sem alterações | `200` |
| `ignored` | Transição inválida, pagamento não encontrado, mismatch de valor/moeda, evento em pagamento gratuito ou `charge.refunded` em `pending`/`expired`/`failed` com `needs_review = 1` | `COMMIT` (`outcome = 'ignored'`, log/alerta + `needs_review` quando aplicável) | `200` |
| `retry` | `charge.refunded` chegou com `needs_review = 0` e (`status = 'pending'` ou `(status IN ('expired', 'failed') AND stripe_payment_intent_id IS NULL)`) | `ROLLBACK` (não grava evento) | `500` (Stripe retenta) |
| *(erro inesperado)* | Falha de banco ou infraestrutura | `ROLLBACK` | `500` |

---

## 5. Cupom de 100% (Fluxo Gratuito — Caminho A Confirmado)

| Valor final (`final_amount_cents`) | Comportamento |
|---|---|
| `final === 0` | Fluxo gratuito: não chama a Stripe |
| `0 < final < 50` (`STRIPE_MIN_AMOUNT_CENTS`) | Cupom rejeitado (`422`) |
| `final >= 50` | Fluxo normal: `pending` → Checkout Session na Stripe |

### Regras do Fluxo Gratuito (`createFreePayment` privado no `PaymentService`)
- Mantém um único `if (finalAmountCents === 0)` explícito no `PaymentService` delegando para `createFreePayment(...)` (sem abstração artificial de `FreePaymentProvider`).
- Executa em **transação única**:
  1. `INSERT INTO payments` com `is_free = 1`, `status = 'paid'`, `final_amount_cents = 0`, `paid_at = nowIso`, `stripe_* = NULL`, `expires_at = NULL`, `idempotency_key` e `request_hash` (ambos `NULL` se não houver header) + `INSERT INTO payment_items`.
  2. Consumo do cupom (incremento de uso validando limite na Fase 3) na mesma transação.
  3. Em erro → `ROLLBACK` completo.
- A resposta devolve `checkoutUrl: null` e `expiresAt: null` (ver [`bloco-08-http-contracts-env.md`](./bloco-08-http-contracts-env.md#response-body-201-created-em-nova-criação-200-ok-em-replay-válido)).
- Pagamento gratuito nunca recebe webhook da Stripe: se algum evento resolver para ele, resultado é `ignored` (`200`), `needs_review = 1`, `review_reason = 'free_payment_received_webhook'` e `[ALERT]`.
- Pagamento gratuito não possui cobrança na Stripe; o endpoint Admin `POST /payments/:id/refund` aplica estorno lógico (`status = 'refunded'`, `refunded_amount_cents = 0`) para liberar agenda e devolver o uso do cupom ao estoque.
- O desconto aplicado é limitado a `original_amount_cents` antes de calcular `final_amount_cents`.

---

## 6. Varredura de `pending` Órfãos

Função pura exportada no repositório/serviço para ser testável com relógio injetado (`expireStalePayments(nowIso)`), sem depender de timers nos testes; o `setInterval(...).unref()` roda apenas no `server.ts` (limpo no `shutdown`):

```sql
UPDATE payments
SET status = 'expired', updated_at = ?
WHERE status = 'pending' AND is_free = 0 AND expires_at < ?;  -- cutoffIso = now - 5 min (tolerância após expires_at para o webhook da Stripe chegar primeiro)
```

- Se o webhook `checkout.session.expired` já rodou antes, o `UPDATE` condicional afeta `0` linhas (no-op).
- Se um pagamento tardio chegar depois da varredura, vale a regra `expired → paid` com `needs_review = 1` e `[ALERT]`.
