# Processo de Gestão & Trello — Gueto Barbearia

Este documento define como o time (**Frontend + Backend**) organiza, prioriza e atualiza o quadro do **Trello** seguindo padrão Kanban integrado ao **Spec Driven Development (SDD)** e ao fluxo de **Git/Pull Requests**.

## Quadro Oficial (Vínculo do Projeto)

- **Board:** Gueto Barbearia — https://trello.com/b/KUogemVL/gueto-barbearia
- **Workspace:** Área de EyeCode Systems (`ari:cloud:trello::workspace/6b15c9a18b780c7edaa65055`)
- **Board ARI:** `ari:cloud:trello::board/workspace/6b15c9a18b780c7edaa65055/6b185c840119fdaeb9558e2c`
- **Colunas (ARIs):**
  - `Backlog`: `ari:cloud:trello::list/workspace/6b15c9a18b780c7edaa65055/6b185c972aaff143dde7b5c5`
  - `Em Spec`: `ari:cloud:trello::list/workspace/6b15c9a18b780c7edaa65055/6b185c98306f6c804239d2dd`
  - `Pronto para Dev`: `ari:cloud:trello::list/workspace/6b15c9a18b780c7edaa65055/6b185c9897f8f33d01096a0a`
  - `Em Desenvolvimento`: `ari:cloud:trello::list/workspace/6b15c9a18b780c7edaa65055/6b185c99c6061055fab5ccfb`
  - `Em Revisão (PR / Testes)`: `ari:cloud:trello::list/workspace/6b15c9a18b780c7edaa65055/6b185c9aac004565a15774f1`
  - `Concluído`: `ari:cloud:trello::list/workspace/6b15c9a18b780c7edaa65055/6b185c9b48f3cb8e15ee36dc`

---

## 1. Estrutura do Quadro (Colunas / Listas)

| Ordem | Coluna | Objetivo | Regra de Entrada |
|---|---|---|---|
| 1 | **Backlog** | Ideias, melhorias futuras e fases planejadas | Qualquer demanda identificada |
| 2 | **Em Spec** | Definição de contrato, regras de negócio e critérios de aceite | Demanda priorizada para a próxima entrega |
| 3 | **Pronto para Dev** | Fila pronta para pegar e codar sem dúvidas | Spec aprovada e revisada (*Definition of Ready*) |
| 4 | **Em Desenvolvimento** | Trabalho ativo em branch dedicada | Desenvolvedor assumiu o card e criou a branch |
| 5 | **Em Revisão (PR / Testes)** | Código finalizado aguardando review e validação | PR aberto + testes automatizados passando |
| 6 | **Concluído** | Entregue na branch principal | PR mergeado na `main` (*Definition of Done*) |

> **Regra de WIP (Work in Progress):** evitar mais de **2 cards simultâneos** por pessoa em **Em Desenvolvimento** para manter foco e entregas limpas.

---

## 2. Etiquetas (Labels)

### Por Área / Motor
- **Frontend** (Azul) — interface, responsividade, integração com API
- **Gateway / Stripe** (Verde) — checkout, webhooks, reembolsos, pagamentos
- **Cupons** (Roxo) — motor de cupons e métricas de influencers
- **Agendamento** (Laranja) — horários, disponibilidade, bloqueio de conflitos
- **Infra / Setup** (Cinza) — repositório, `.gitignore`, ambiente, banco de dados
- **Docs / Spec** (Ciano) — documentação, arquitetura e especificações SDD

### Por Natureza / Prioridade
- **Bug** (Vermelho) — erro em funcionalidade existente
- **Bloqueado** (Amarelo) — aguardando dependência externa (ex.: chave Stripe, decisão de negócio)

---

## 3. Padrão de Card (Template)

Todo card em **Pronto para Dev** ou adiante deve seguir esta estrutura:

```markdown
### Contexto
Breve descrição do objetivo da entrega (1-3 linhas).

### Referências
- **Spec:** `docs/backend/specs/<arquivo>.md` (ou link da doc)
- **Branch:** `feat/<nome-da-branch>`
- **PR:** (adicionar link ao abrir)

### Critérios de Aceite (Checklist)
- [ ] Critério 1 (testável e objetivo)
- [ ] Critério 2
- [ ] Testes automatizados cobrindo os critérios passando
```

---

## 4. Definition of Ready (DoR) & Definition of Done (DoD)

### Definition of Ready (para mover de `Em Spec` → `Pronto para Dev`)
- Escopo claro e sem ambiguidades.
- Para features de backend: arquivo de Spec criado e aprovado em `docs/backend/specs/`.
- Critérios de aceite escritos em checklist no card.

### Definition of Done (para mover de `Em Revisão` → `Concluído`)
- Código implementado seguindo a Spec.
- Testes automatizados (`node:test`) passando sem erros.
- Pull Request revisado e mergeado na `main`.
- Documentação atualizada (se houve mudança de contrato ou decisão técnica).

---

## 5. Rotina de Atualização do Quadro

1. **Ao iniciar uma tarefa:** mover o card para `Em Desenvolvimento`, atribuir seu membro e colocar o nome da branch na descrição.
2. **Ao abrir o PR:** anexar o link do PR no card e mover para `Em Revisão (PR / Testes)`.
3. **Se travar por dependência externa:** adicionar a label `Bloqueado` e comentar o motivo no card.
4. **Ao fazer merge na `main`:** marcar todos os itens do checklist e mover para `Concluído`.

---

## 6. Seed Inicial de Cards — Backend (Referência para Montagem do Quadro)

Estes são os cards iniciais derivados do [backend-plan.md](../backend/backend-plan.md):

1. **[Fase 0] Higiene do repositório & docs base** — Labels: `Infra / Setup`, `Docs / Spec`
   - Criar `.gitignore` na raiz, abrir `feat/backend-setup`, versionar docs base.
2. **[Fase 1] Setup base do Backend (Express + TS + SQLite)** — Labels: `Infra / Setup`
   - Inicializar `backend/`, conexão SQLite, tabela e seed dos 6 serviços, `GET /health` + primeiro teste `node:test`.
3. **[Fase 2.1] Spec da Gateway de Pagamento (Stripe)** — Labels: `Gateway / Stripe`, `Docs / Spec`
   - Escrever e aprovar `docs/backend/specs/01-payment-gateway/` (blocos atômicos 1–8).
4. **[Fase 2.2] Implementar Gateway de Pagamento (Stripe)** — Labels: `Gateway / Stripe`
   - `POST /payments/checkout`, `POST /payments/webhook` (assinatura + idempotência), `GET /payments/:id`, `POST /payments/:id/refund`.
5. **[Fase 2.3] Testes da Gateway (node:test + Stripe CLI)** — Labels: `Gateway / Stripe`
   - Testes unitários/integração em `:memory:` + validação ponta a ponta no Modo Teste via Stripe CLI.
6. **[Fase 3] Motor de Cupons (Influencers)** — Labels: `Cupons`, `Docs / Spec`
   - Spec `02-coupons.md`, CRUD de cupons, validação/desconto no checkout, métricas por influencer + testes.
7. **[Fase 4] Motor de Agendamento** — Labels: `Agendamento`, `Docs / Spec`
   - Spec `03-booking-engine.md`, horários disponíveis, trava temporária no checkout, confirmação via webhook + testes.
