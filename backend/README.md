# Gueto Barbearia — Backend API

API responsável pelo catálogo oficial de serviços, gateway de pagamento (Stripe), motor de cupons e motor de agendamento do **Gueto Barbearia**.

- **Plano Técnico & Fases:** [`docs/backend/backend-plan.md`](../docs/backend/backend-plan.md)
- **Especificações (SDD):** [`docs/backend/specs/`](../docs/backend/specs/)
- **Processo do Trello & Git:** [`docs/workflow/trello.md`](../docs/workflow/trello.md)

---

## Pré-requisitos
- **Node.js 24+** (usa TypeScript nativo, `node:sqlite` e `node:test` nativos — sem ORM nem compiladores externos).

---

## Como rodar localmente

```bash
cd backend
npm install
cp .env.example .env   # obrigatório a partir da Fase 2
npm run dev
```

O servidor sobe em `http://localhost:3333` (configurável via `PORT` no `.env`).

### Variáveis de ambiente
- **Obrigatórias no boot:** `STRIPE_SECRET_KEY` (`sk_test_...` / `sk_live_...`) e `STRIPE_WEBHOOK_SECRET` (`whsec_...`). Sem elas, o servidor **não sobe** (`loadEnv()` em `src/config/env.ts` falha com mensagem clara).
- **Stripe CLI local:** `stripe listen --forward-to http://localhost:3333/payments/webhook` gera um `whsec_` **próprio**, diferente do segredo do Dashboard.
- **`ADMIN_API_KEY`:** opcional; vazia mantém `POST /payments/:id/refund` desativado (`503`).
- Tabela completa e validações: seção 5 de [`bloco-08-http-contracts-env.md`](../docs/backend/specs/01-payment-gateway/bloco-08-http-contracts-env.md) e comentários em [`.env.example`](./.env.example).

### Scripts úteis
- `npm run dev` — inicia o servidor com reload automático (`node --watch`).
- `npm run test` — executa a bateria de testes automatizados (`node:test` com SQLite `:memory:`).
- `npm run typecheck` — valida tipos TypeScript sem gerar arquivos.
- `npm run build` — compila para `dist/`.

---

## Endpoints Disponíveis (Fase 1)

| Método | Rota | Descrição |
|---|---|---|
| `GET` | `/health` | Verifica se a API e o banco SQLite estão saudáveis (`200` ou `503`) |
| `GET` | `/services` | Retorna a lista dos serviços ativos com preços oficiais em centavos (`price_cents`) |

---

## Nota de Integração para o Frontend

1. **Fonte única de verdade para preços (Segurança & Catálogo Dinâmico):**
   - O seed inicial do backend popula dados de exemplo para desenvolvimento local; em produção, o catálogo de serviços, preços e durações é gerenciado dinamicamente pelo painel Admin (`ADR-05`).
   - Por segurança, na hora do pagamento (Stripe), o backend **nunca** confia no preço enviado pelo navegador — ele recebe apenas o array `serviceIds` (`POST /payments/checkout`) e consulta os preços oficiais no banco (`payment_items` grava o snapshot de cada item).
   - Na integração, o frontend passará a consumir `GET /services` diretamente e removerá a lista estática em `frontend/src/data/servicesData.ts`.
2. **Normalização do ID de "Tranças":**
   - Na API, o identificador/slug de **Tranças** foi normalizado para **`trancas`** (sem cedilha, padrão ASCII seguro para URLs, JSON e metadados da Stripe), em vez de `tranças`.
3. **Valores em centavos:**
   - Todos os preços trafegam como inteiro em centavos (`price_cents`, ex.: `5000` = `R$ 50,00`) para evitar erros de arredondamento de ponto flutuante.
