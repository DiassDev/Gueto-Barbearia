# Plano Técnico do Backend — Gueto Barbearia

> **Princípio guia:** Zero overengineering. Stack enxuta, código limpo, Spec Driven Development (SDD) e isolamento total em relação ao `frontend/`.

---

## 1. Stack Enxuta (só o necessário)

| Camada | Escolha | Por quê |
|---|---|---|
| Runtime & Linguagem | **Node.js 24 + TypeScript** | Mesmo ecossistema do frontend, tipagem segura |
| Servidor HTTP | **Express** | Simples, direto e padrão de mercado para webhooks da Stripe |
| Pagamento | **Stripe (`stripe` SDK)** | Checkout seguro (Cartão/Pix), webhooks assinados |
| Banco de Dados | **SQLite (SQL puro + camada `repositories/`)** | Zero instalação agora; isolando o SQL em `repositories/`, a futura migração para PostgreSQL (`pg`) não mexe nas regras de negócio |
| Config & Segurança | **`dotenv` + `cors`** | Variáveis de ambiente seguras e liberação do frontend local |
| Testes | **`node:test` + `node:assert` (nativos do Node 24)** | Zero dependência extra; valida os critérios de aceite de cada Spec |

*Sem ORM pesado, sem framework gigante, sem framework de teste pesado.*

---

## 2. Fluxo Spec Driven Development (SDD) & Organização do Repo

1. **Regra SDD (toda feature segue este ciclo):**
   - **Spec primeiro** → aprova contratos (rotas, JSON, erros, critérios de aceite) em `docs/backend/specs/`.
   - **Código** → implementa exatamente o que está na Spec.
   - **Testes** → valida cada critério de aceite da Spec (`node:test` + SQLite `:memory:` + Stripe CLI).
   - **PR** → abre Pull Request referenciando a Spec para merge na `main`.
2. **Isolamento total:** todo o código novo vive em `backend/` e a documentação técnica em `docs/backend/` (sem conflito com `frontend/`).
3. **Separação de Processo vs. Engenharia:** o guia de gestão e uso do Trello fica em [`docs/workflow/trello.md`](../workflow/trello.md), compartilhável entre backend e frontend.
4. **Higiene antes do código:** criar um `.gitignore` na raiz protegendo `.env`, `node_modules/`, `dist/` e arquivos `*.db` / `*.sqlite`.
5. **Fluxo de branches (colaborador direto):**
   - Nunca commitar direto na `main`.
   - Sempre atualizar `main` (`git pull origin main`) e abrir uma branch por entrega:
     - `feat/backend-setup` — `.gitignore` raiz e `docs/` iniciais (Fase 0 — concluída)
     - `feat/backend-base` — estrutura inicial + Express + SQLite + `/health` + `/services` (Fase 1 — concluída)
     - `feat/payment-gateway` — Spec + Stripe Checkout + Webhook + testes
     - `feat/coupons` — Spec + motor de cupons de influencers + testes
     - `feat/booking-engine` — Spec + horários, disponibilidade, bloqueio de conflito + testes
   - Ao terminar cada fase, abrir **Pull Request** para a `main`.

---

## 3. Estrutura de Pastas (`docs/` e `backend/`)

```text
docs/
├── pendencias.md                 # Radar central de placeholders, pendências e decisões fechadas
├── incubadora.md                 # Estacionamento de ideias e evoluções pós-MVP
├── workflow/
│   └── trello.md                 # Processo do quadro Trello (compartilhado com frontend)
└── backend/
    ├── backend-plan.md           # Este documento (visão geral, stack, fases e decisões)
    ├── deploy-checklist.md       # Checklist de Go-Live / Deploy em Produção (Stripe, .env, HTTPS, smoke test)
    └── specs/
        ├── 00-backend-base.md    # Spec da base do backend (concluída)
        ├── 01-payment-gateway/   # Spec da Gateway Stripe dividida em 8 blocos atômicos (aprovada)
        ├── 02-coupons.md         # Spec do Motor de Cupons
        └── 03-booking-engine.md  # Spec do Motor de Agendamento

backend/
├── .env.example              # Modelo das variáveis (sobe pro Git sem segredos)
├── package.json
├── tsconfig.json
├── src/
│   ├── server.ts             # Composition Root (sobe Express, varredura e shutdown gracioso)
│   ├── app.ts                # Configura middlewares (cors, raw body no webhook, json) e rotas
│   ├── config/
│   │   ├── env.ts            # Função pura loadEnv() (único ponto de leitura do process.env)
│   │   └── database.ts       # Conexão SQLite (PRAGMAs) e criação inicial das tabelas
│   ├── providers/            # Interfaces e adapters externos (PaymentProvider -> StripePaymentProvider)
│   ├── routes/
│   │   ├── health.routes.ts  # GET /health
│   │   ├── service.routes.ts # GET /services (e futuro CRUD Admin)
│   │   └── payment.routes.ts # POST /payments/checkout, /webhook, /:id/refund e GET /payments/:id
│   ├── controllers/          # Recebe HTTP, valida entrada, chama service, devolve resposta
│   ├── services/             # Regras de negócio (PaymentService, depois CouponService e BookingService)
│   └── repositories/         # Único lugar com SQL (fácil de trocar SQLite -> PostgreSQL depois)
└── tests/                    # Testes automatizados (node:test) espelhando os critérios das Specs
```

---

## 4. Fluxo da Gateway de Pagamento (Stripe)

Cobrança do **valor total na hora de agendar** (com desconto opcional de cupom aplicado no backend antes de enviar para a Stripe):

```mermaid
sequenceDiagram
    participant C as Cliente (Frontend)
    participant B as Backend (Express)
    participant DB as SQLite
    participant S as Stripe

    C->>B: POST /payments/checkout (serviços + dados + cupom opcional)
    B->>DB: Busca preços oficiais dos serviços (+ valida cupom se houver)
    B->>DB: Cria registro de pagamento (status: pending)
    B->>S: Cria Checkout Session com valor final
    S-->>B: Retorna checkoutUrl + sessionId
    B-->>C: Devolve checkoutUrl
    C->>S: Cliente realiza o pagamento
    S->>B: POST /payments/webhook (evento assinado checkout.session.completed)
    B->>B: Valida assinatura Stripe + checa idempotência
    B->>DB: Atualiza pagamento para paid (e confirma agendamento)
```

> **Regra de ouro de segurança:** o preço do serviço **nunca** vem do frontend — o backend sempre consulta o valor oficial no banco (`services`) e calcula o desconto do cupom no servidor.

---

## 5. Modelagem Mínima do Banco (SQLite → PostgreSQL)

Tipos SQL padrão compatíveis com PostgreSQL (`TEXT`, `INTEGER` para valores em **centavos**, evitando erros de arredondamento com float):

- **`services`** — `id`, `slug`, `name`, `price_cents`, `duration_minutes`, `active`
  - Catálogo **100% dinâmico via CRUD Admin** (`POST` / `PATCH` / ativar-desativar) para o PH cadastrar e reajustar preços/durações livremente. O seed inicial da Fase 1 serve apenas como dado de exemplo para desenvolvimento/testes locais (e os 18 serviços da reunião são referência de domínio em [`docs/pendencias.md`](../pendencias.md#3-durações-dos-serviços-duration_minutes--referência-de-domínio)).
- **`store_settings`** *(Admin / Fases 3–4; na Fase 2.2 os defaults de pagamento ainda vêm de `loadEnv()`)* — tabela **single-row tipada** (`id INTEGER PRIMARY KEY CHECK (id = 1)`) com validações `CHECK` no banco, defaults seguros no código e endpoint leve `GET /settings/public` para o frontend: `timezone` (`America/Sao_Paulo`), `enable_card`, `enable_pix`, `enable_installments`, `installments_min_amount_cents`, `booking_window_days`, `min_booking_lead_time_minutes`, `slot_step_minutes`, `buffer_minutes`, `cancellation_min_days`, `updated_at`.
- **`payments`** — `id`, `coupon_id` *(nullable)*, `idempotency_key`, `request_hash`, `stripe_session_id`, `stripe_payment_intent_id`, `original_amount_cents`, `discount_cents`, `final_amount_cents`, `refunded_amount_cents`, `currency`, `is_free`, `status`, `failure_reason`, `needs_review`, `review_reason`, `customer_name`, `customer_email`, `customer_phone`, `checkout_url`, `paid_at`, `expires_at`, `created_at`, `updated_at`
- **`payment_items`** — `id`, `payment_id`, `service_id`, `service_name_snapshot`, `unit_price_cents`, `duration_minutes_snapshot`, `created_at` *(normalizado na 3ª FN para múltiplos serviços e métricas)*
- **`webhook_events`** — `stripe_event_id`, `type`, `payment_id`, `outcome`, `created_at` *(idempotência atômica de webhooks Stripe)*
- *(Fases seguintes)* **`coupons`** (somente percentual `%` com função única de arredondamento, restrições por serviço/dia/1ª visita/influencer/indicação, validade, limite de usos com retorno ao estoque em reembolso e estrutura futura de comissão) e **`bookings`** (agendamento orientado a serviços com fatiamento automático de janelas abertas no Admin usando `store_settings.timezone`, `payment_id`, **`cancellation_min_days_snapshot`** preservando a regra vigente no ato da reserva e notificação por e-mail).
- *(Documentação)* **Modelagem ER completa** será consolidada na documentação de arquitetura/specs conforme alinhado na reunião de 09/12/2026.

---

## 6. Estratégia de Testes (Spec-Driven Testing)

Sem TDD rígido e sem acumular dívida técnica pro final: cada fase entrega seus testes antes do PR.

- **Unitários (`node:test`):** regras puras (cálculo de desconto de cupom, validação de valores em centavos, conflito de horários).
- **Integração (`node:test` + SQLite `:memory:` + Stripe mockada):** endpoints HTTP reais, assinatura inválida de webhook, idempotência (evento duplicado) e transições de status no banco.
- **Ponta a ponta manual (Stripe CLI):** antes de abrir o PR da Fase 2, dispara eventos reais do Modo Teste via `stripe listen --forward-to`.

---

## 7. Checklist por Fases (SDD)

- [x] **Fase 0 — Higiene do Repo & Docs Base:** criar `.gitignore` na raiz, abrir branch `feat/backend-setup` e versionar `docs/`.
- [x] **Fase 1 — Base do Backend:** inicializar `backend/` (Node + TS + Express + SQLite + seed dos 6 serviços + `GET /health` + `GET /services` + testes com `node:test`).
- [x] **Fase 2 — Gateway de Pagamento (Stripe):**
  - [x] **2.1 Spec:** escrever e aprovar `docs/backend/specs/01-payment-gateway/` (todos os 8 blocos atômicos fechados e auditados).
    - [x] **Bloco 1 — Modelo de Checkout:** [`bloco-01-checkout-model.md`](./specs/01-payment-gateway/bloco-01-checkout-model.md) *(aprovado — Stripe Checkout hospedado + URLs padrão)*.
    - [x] **Bloco 2 — Meios de Pagamento:** [`bloco-02-payment-methods.md`](./specs/01-payment-gateway/bloco-02-payment-methods.md) *(aprovado — Pix + Cartão configurável, parcelamento via env >= R\$ 100 e 30 min)*.
    - [x] **Bloco 3 — Contrato de Entrada & LGPD:** [`bloco-03-input-lgpd.md`](./specs/01-payment-gateway/bloco-03-input-lgpd.md) *(aprovado — `serviceIds[]`, nome/e-mail/telefone, `Idempotency-Key` e LGPD)*.
    - [x] **Bloco 4 — Ciclo de Vida, Webhooks & Idempotência:** [`bloco-04-lifecycle-webhooks.md`](./specs/01-payment-gateway/bloco-04-lifecycle-webhooks.md) *(aprovado)*.
    - [x] **Bloco 5 — Reembolso & Autenticação Admin:** [`bloco-05-refund-admin.md`](./specs/01-payment-gateway/bloco-05-refund-admin.md) *(aprovado — endpoint admin `POST /payments/:id/refund` + sandbox EyeCode)*.
    - [x] **Bloco 6 — Modelagem de Banco (`payments`, `payment_items` & `webhook_events`):** [`bloco-06-database-model.md`](./specs/01-payment-gateway/bloco-06-database-model.md) *(aprovado v3 — normalizado com `payment_items` + Caminho A cupom 100%)*.
    - [x] **Bloco 7 — Arquitetura & Spec-Driven Testing:** [`bloco-07-architecture-testing.md`](./specs/01-payment-gateway/bloco-07-architecture-testing.md) *(aprovado — `PaymentProvider` tipado, `PaymentRepository` síncrono, 28 casos de teste + Stripe CLI)*.
    - [x] **Bloco 8 — Contratos HTTP Canônicos, Desconto & `.env`:** [`bloco-08-http-contracts-env.md`](./specs/01-payment-gateway/bloco-08-http-contracts-env.md) *(aprovado — payloads JSON exatos, matriz de replay dos 6 status, `line_items[]`, `DiscountResolver` e tabela `.env`)*.
  - [x] **2.2 Implementação:** `POST /payments/checkout`, `POST /payments/webhook` (assinatura `stripe-signature` + `express.raw` + idempotência), `GET /payments/:id` e `POST /payments/:id/refund`.
  - [x] **2.3 Testes:** bateria automatizada (`node:test` — 125/125 testes, 28 critérios do Bloco 7) + validação ponta a ponta real com **Stripe CLI** (checkout, pagamento cartão, webhooks assinados e reembolso).
- [ ] **Fase 3 — Motor de Cupons (Influencers & Indicação):** Spec (`02-coupons.md`) → implementação (somente percentual, restrições por serviço/dia/1ª visita/indicação, retorno ao estoque em reembolso, estrutura futura de comissão) → testes (`node:test`).
- [ ] **Fase 4 — Motor de Agendamento (Orientado a Serviços):** Spec (`03-booking-engine.md`) → implementação (CRUD Admin de `services` + `store_settings`, janelas abertas no Admin fatiadas pela duração dinâmica dos serviços cadastrados, trava temporária no checkout, confirmação via webhook, cancelamento >= 3 dias com snapshot e notificação por e-mail) → testes (`node:test`).

---

## 8. Decisões de Arquitetura (ADRs)

- **ADR-01 — Stack enxuta sem ORM/Zod:** optamos por Express + SQL puro em `repositories/` + validação explícita em TypeScript para evitar overengineering e manter o código leve e transparente.
- **ADR-02 — Recursos nativos do Node 24 (`node:sqlite`, `node:test`, TS nativo):** elimina `tsx`, `esbuild` e compiladores nativos C++ no Windows, mantendo zero vulnerabilidades e build rápido (`tsc` com `rewriteRelativeImportExtensions`).
- **ADR-03 — Repositórios síncronos (`node:sqlite`) na Fase 2 & caminho para PostgreSQL:** na Fase 1, `ServiceRepository` usou `T | Promise<T>` com Composition Root em `server.ts`. Na Fase 2, `PaymentRepository` passa a retornar **`T` síncrono**, pois `node:sqlite` exige transações síncronas (`BEGIN IMMEDIATE` → `COMMIT`) sem `await` no meio e `T | Promise<T>` cria risco de esquecer `await`. Na futura migração para PostgreSQL (`pg`), a interface passa a `Promise<T>`: o TypeScript acusa os usos do retorno e a regra `@typescript-eslint/no-floating-promises` cobre chamadas sem `await`. O miolo transacional de `applyWebhookTransition` será reescrito (`ON CONFLICT` + `UPDATE` condicional), mantendo estável o contrato de resultados `applied | duplicate | ignored | retry`.
- **ADR-04 — Preços oficiais em centavos no backend:** a tabela `services` é a fonte única de verdade de valores (inteiros em centavos, evitando erro de float e manipulação de preço no navegador), com slug ASCII normalizado (`trancas`).
- **ADR-05 — Motor Orientado a Dados (Zero Regras Comerciais Hardcoded):** serviços, preços, durações (`services` via CRUD Admin) e parâmetros comerciais operacionais (`store_settings` single-row tipada com `CHECK`, defaults seguros e `GET /settings/public`: `timezone = 'America/Sao_Paulo'`, janela de 30 dias, antecedência mínima, passo da grade, respiro, prazo de cancelamento, ativação de cartão/parcelamento e valor mínimo de parcelamento) vivem no banco editáveis pelo PH, nunca hardcoded no código. Toda transação congela snapshots das regras vigentes no ato (`payment_items` para preço/duração; `bookings.cancellation_min_days_snapshot` para prazo de estorno), e cálculos de desconto percentual usam uma única função pura de arredondamento. Apenas segredos/infra (`.env`, lidos exclusivamente em `config/env.ts`), limites externos da Stripe (`STRIPE_MIN_AMOUNT_CENTS = 50`, `BRL`), constante nomeada `CHECKOUT_EXPIRATION_MINUTES = 30` *(dentro da faixa Stripe 30 min–24h, fácil de promover a `store_settings` se necessário)* e invariantes de integridade financeira (`CHECK`, máquina de estados, idempotência) permanecem no código.
