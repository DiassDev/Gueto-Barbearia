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
cp .env.example .env   # opcional: todos os valores já têm padrão seguro para dev local
npm run dev
```

O servidor sobe em `http://localhost:3333` (configurável via `PORT` no `.env`).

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

1. **Fonte única de verdade para preços (Segurança):**
   - Os 6 serviços atualmente presentes em `frontend/src/data/servicesData.ts` também são populados no banco do backend.
   - Isso é **intencional e obrigatório por segurança**: na hora do pagamento (Stripe), o backend **nunca** confia no preço enviado pelo navegador — ele recebe apenas o `serviceId` e consulta o preço oficial no banco.
   - Nada quebra no frontend agora. Quando começarmos a integrar, o frontend poderá consumir `GET /services` diretamente e remover os preços hardcoded.
2. **Normalização do ID de "Tranças":**
   - Na API, o identificador/slug de **Tranças** foi normalizado para **`trancas`** (sem cedilha, padrão ASCII seguro para URLs, JSON e metadados da Stripe), em vez de `tranças`.
3. **Valores em centavos:**
   - Todos os preços trafegam como inteiro em centavos (`price_cents`, ex.: `5000` = `R$ 50,00`) para evitar erros de arredondamento de ponto flutuante.
