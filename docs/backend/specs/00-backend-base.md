# Spec 00 — Base do Backend (Express + TypeScript + SQLite)

- **Fase:** Fase 1 (`feat/backend-base`)
- **Status:** Concluída (todos os critérios validados)
- **Referência:** [`docs/backend/backend-plan.md`](../backend-plan.md)

---

## 1. Objetivo

Estabelecer o alicerce mínimo, limpo e testável da API do **Gueto Barbearia** dentro de `backend/`, provando de ponta a ponta a comunicação entre **Express → Controller → Repository → SQLite (`node:sqlite`)** sem introduzir código da Stripe, cupons ou agendamento ainda.

---

## 2. Escopo

### Dentro do escopo (Fase 1)
- Inicialização do projeto Node.js 24 + TypeScript em `backend/`.
- Configuração de variáveis de ambiente via `.env` (com `.env.example` versionado).
- Servidor HTTP Express com `cors`, parser JSON e tratamento padrão de erro (`404` e `500`).
- Conexão SQLite usando `node:sqlite` (`DatabaseSync`, nativo do Node 24) com suporte a arquivo local (`DB_PATH`) e memória (`:memory:`) para testes.
- Criação automática da tabela `services` no boot e **seed idempotente** com os 6 serviços oficiais.
- Endpoints `GET /health` e `GET /services`.
- Bateria de testes automatizados (`node:test` + `node:assert`) validando todos os critérios de aceite abaixo.

### Fora do escopo (fases futuras)
- Integração com Stripe (Fase 2 — [`01-payment-gateway/`](./01-payment-gateway/README.md)).
- Motor de Cupons / Influencers (Fase 3 — `02-coupons.md`).
- Motor de Agendamento (Fase 4 — `03-booking-engine.md`).
- Autenticação / painel administrativo.

---

## 3. Variáveis de Ambiente (`backend/.env.example`)

| Variável | Obrigatória | Padrão | Descrição |
|---|---|---|---|
| `PORT` | Não | `3333` | Porta HTTP do servidor Express |
| `DB_PATH` | Não | `./data/gueto.db` | Caminho do arquivo SQLite (ou `:memory:` nos testes) |
| `CORS_ORIGIN` | Não | `http://localhost:5173` | Origem permitida para o frontend |

---

## 4. Modelagem Inicial do Banco (`services`)

Tabela SQL padrão (compatível com futura migração para PostgreSQL):

```sql
CREATE TABLE IF NOT EXISTS services (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  price_cents INTEGER NOT NULL,
  duration_minutes INTEGER NOT NULL,
  active INTEGER NOT NULL DEFAULT 1
);
```

### Seed Oficial (idempotente via `INSERT OR IGNORE`)

| `id` / `slug` | `name` | `price_cents` | Valor exibido | `duration_minutes` |
|---|---|---:|---|---:|
| `corte` | Cortes de Cabelo | `5000` | R\$ 50,00 | `45` |
| `manutencao` | Manutenção | `4000` | R\$ 40,00 | `30` |
| `dreads` | Dreads | `12000` | R\$ 120,00 | `120` |
| `locs` | Locs | `10000` | R\$ 100,00 | `90` |
| `trancas` | Tranças | `11000` | R\$ 110,00 | `90` |
| `braids` | Braids | `13000` | R\$ 130,00 | `120` |

> **Notas de integração com o Frontend:**
> - **Segurança (fonte única de verdade):** os 6 serviços também existem no backend de forma intencional e obrigatória — no checkout (Stripe), o servidor nunca confia no preço vindo do navegador e sempre consulta `services.price_cents` no banco. Futuramente o frontend poderá consumir `GET /services` e remover os valores hardcoded de `frontend/src/data/servicesData.ts`.
> - **Slug normalizado:** o serviço "Tranças" usa `id`/`slug` = `trancas` (sem cedilha, padrão ASCII seguro para URLs e Stripe), diferente do `id: "tranças"` hoje hardcoded no frontend.
> - **`duration_minutes`:** usa valores iniciais razoáveis para o catálogo e poderá ser ajustado na Fase 4 (Motor de Agendamento) sem quebrar o contrato.

---

## 5. Contratos HTTP

### 5.1 `GET /health`
Verifica se a API está no ar e se o banco SQLite responde (`SELECT 1`).

- **Resposta `200 OK`:**
```json
{
  "status": "ok",
  "database": "connected",
  "timestamp": "2026-12-08T17:30:00.000Z"
}
```
- **Resposta `503 Service Unavailable`** (caso o banco falhe):
```json
{
  "status": "error",
  "database": "disconnected",
  "timestamp": "2026-12-08T17:30:00.000Z"
}
```

### 5.2 `GET /services`
Lista todos os serviços ativos ordenados por nome.

- **Resposta `200 OK`:**
```json
{
  "services": [
    {
      "id": "braids",
      "slug": "braids",
      "name": "Braids",
      "price_cents": 13000,
      "duration_minutes": 120,
      "active": true
    }
  ]
}
```

### 5.3 Rota inexistente (`404 Not Found`)
Qualquer rota não mapeada retorna JSON consistente (sem HTML padrão do Express):

- **Resposta `404 Not Found`:**
```json
{
  "error": "Not found"
}
```

### 5.4 Erro interno inesperado (`500 Internal Server Error`)
- **Resposta `500 Internal Server Error`:**
```json
{
  "error": "Internal server error"
}
```

---

## 6. Estrutura de Arquivos Prevista (`backend/`)

```text
backend/
├── .env.example
├── package.json
├── tsconfig.json
├── src/
│   ├── server.ts
│   ├── app.ts
│   ├── config/
│   │   ├── env.ts
│   │   └── database.ts
│   ├── repositories/
│   │   └── service.repository.ts
│   ├── controllers/
│   │   ├── health.controller.ts
│   │   └── service.controller.ts
│   └── routes/
│       ├── health.routes.ts
│       └── service.routes.ts
└── tests/
    └── base.test.ts
```

---

## 7. Critérios de Aceite (Spec-Driven Testing)

Todos os critérios abaixo serão validados por testes automatizados com `node:test` + `node:assert` rodando contra SQLite `:memory:`:

- [x] **CA-01:** `GET /health` retorna status `200` com `status: "ok"`, `database: "connected"` e `timestamp` em formato ISO válido.
- [x] **CA-02:** O boot do banco cria a tabela `services` e popula exatamente os **6 serviços oficiais** com os preços em centavos corretos.
- [x] **CA-03:** Executar a inicialização/seed mais de uma vez é **idempotente** (mantém exatamente 6 registros, sem duplicar nem lançar erro).
- [x] **CA-04:** `GET /services` retorna status `200` com a lista dos 6 serviços ativos no formato do contrato (`active` como booleano).
- [x] **CA-05:** Uma requisição para uma rota inexistente (ex.: `GET /rota-invalida`) retorna status `404` com `{ "error": "Not found" }`.
- [x] **CA-06:** O projeto compila sem erros de TypeScript (`npm run build` / `tsc --noEmit`).
