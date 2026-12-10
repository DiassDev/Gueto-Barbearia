# Pendências, Placeholders & Pontos de Integração — Gueto Barbearia

> **Documento vivo (temporário):** centraliza tudo o que hoje é **placeholder**, **valor provisório**, **divergência entre frontend e backend** ou **decisão em aberto com o cliente / `DiassDev`**.
>
> **Regra de manutenção:**
> 1. Nada provisório pode ficar escondido só no código ou em histórico de chat.
> 2. No código (`backend/`), todo trecho provisório deve carregar a marcação `// TODO(fase-X): ...` e ter uma entrada correspondente aqui.
> 3. Quando um item for resolvido e validado, atualizar seu status para `Resolvido` (ou movê-lo para o histórico no rodapé) e remover o `TODO` do código.
> 4. Ideias e evoluções **pós-MVP** (fora do lançamento de 15/12/2026) ficam registradas em [`docs/incubadora.md`](./incubadora.md).

---

## Convenção no Código (`TODO`)

Para localizar rapidamente qualquer pendência diretamente no código-fonte, usamos sempre o padrão:

```ts
// TODO(fase-X): descrição curta do que precisa ser confirmado/ajustado
```

Busca rápida no terminal:
```powershell
git grep -n "TODO(" backend/
```

---

## Respostas Recebidas & Decisões Confirmadas (Log Vivo)

> Registra aqui tudo o que já foi respondido pelo cliente / `DiassDev` (`Scooby`) antes mesmo de um item inteiro estar 100% fechado. Assim perguntas e respostas continuam no mesmo documento único, sem dispersão. Quando um item estiver totalmente fechado e especificado, ele passa para o **Histórico de Itens Resolvidos** no final.

### 09/12/2026 — Retorno via `Scooby` (Negócio, Agenda & Arquitetura)
- **Profissional único no MVP (`#16`):** hoje a barbearia conta apenas com o **Peaga** como barbeiro (não há seleção de múltiplos profissionais).
- **Atendimento a domicílio (`#4`, `#7`, `#16`):** informação inicial de atendimento a domicílio *(corrigida pelo PH na reunião geral abaixo: ~90% já ocorre fixo na própria residência dele e ~10% a domicílio via WhatsApp)*.
- **Agenda montada no Admin (`#8`, `#15`, `#16`, `#17`):** por ter uma *side hustle* e horários flexíveis sem padrão fixo, o próprio Peaga declara os horários disponíveis na página Admin, e o site exibe apenas o que foi aberto.
- **Janela futura (`#16`):** confirmada janela de **30 dias** à frente (exemplo: agenda de dezembro já fechada).
- **Intervalo de horários (`#16`):** em discussão com o Peaga hoje para definir grade/deslocamento.
- **Roadmap & arquitetura (`#15`, `#17`, `#18`):** foco em **cursos**, **sistema de cupons** e **pagamento no site**, com arquitetura **simples, modular e ortogonal** no backend e apoio de um **CMS** para partes do site *(disparou os itens #17 e #18 para alinhar fronteiras)*.

### 09/12/2026 — Reunião Geral (201 min — Transcrição Auditada: Pedro Dias/`DiassDev`, Kauê Loreno & Pedro Henrique/`PH`)
> **Papéis alinhados:** **EyeCode** (agência de software: Pedro Dias + Kauê Loreno) desenvolve o sistema; **Gueto Barbearia** (Pedro Henrique/`PH` fundador e barbeiro + Pedro Dias sócio oficial) é o cliente. *(Nota: "Lidiane", citada nos resumos automáticos, é de outro projeto — TCC/Libras — e não faz parte do Gueto.)*

- **Prazos fechados:** entrega do **site completo** (agenda, cupons, painel admin, pagamentos) para **terça-feira, 15/12/2026**; **landing page do curso** assumida por Pedro Dias para **segunda-feira, 14/12/2026** (com folga eventual até 20/12).
- **Domínio & Infra (`#17`, deploy):** `gueto.com.br` estava indisponível; Pedro Dias vai registrar **`guetobarbearia.com.br`** (~R\$ 40/ano). Hospedagem e banco de dados em **contas próprias do cliente** (política da EyeCode: equipe faz deploy e transfere acesso). Pedido de **modelagem mínima de BD (ER)** na documentação.
- **Checkout & Pagamentos (`#1`, `#2`, `#5`, `#6`, `#8`, `#9`):**
  - **Stripe Checkout** (página hospedada) + **URLs padrão** da Spec aprovados por Pedro Dias (`#5`).
  - **Camada abstrata (`PaymentProvider`)** mantida para permitir troca futura de gateway.
  - **Meios:** **Pix + Cartão de Crédito**, com opção configurável para **desabilitar cartão** caso PH considere as taxas altas; **parcelamento** (> R\$ 100 / por produto) em aberto para pesquisa técnica/financeira (`#6`).
  - **Cupom de 100% (`#9`):** confirmado **Caminho A (`is_free = 1`)** pelo PH.
  - **Dados do cliente (`#7`):** `customerName`, `customerEmail` e `customerPhone` (WhatsApp) **obrigatórios** no checkout; minimização LGPD na rota pública `GET /payments/:id`.
  - **Reembolso & Conta Stripe (`#8`):** regra comercial de **reembolso total** para cancelamento com **>= 3 dias de antecedência** (após isso, sem devolução); **endpoint Admin `POST /payments/:id/refund`** confirmado; desenvolvimento/testes com **conta sandbox da EyeCode** (Kauê/Pedro) migrando depois para conta oficial do PH.
- **Catálogo & 18 Durações (`#1`, `#2`, `#3`):**
  - Pedro Dias confirmou apagar `frontend/src/data/` (`servicesData.ts`), consumir tudo de **`GET /services`** e adotar IDs ASCII (`trancas`).
  - **18 serviços e durações reais mapeados** (ver item `#3`); PH já enviou a foto da tabela de preços para Pedro Dias (aguardando repasse dos valores oficiais para Kauê; Sobrancelha e Bigode citados em R\$ 5 cada).
- **Agenda, Atendimento & Notificações (`#4`, `#16`):**
  - **Local:** ~**90% fixo na casa do PH** (transformada em barbearia) e ~**10% domicílio**; decidido **não** dar destaque a domicílio no site (negociado no WhatsApp — **não** exige endereço obrigatório em todo agendamento).
  - **Modelo de agenda:** evoluiu na reunião de horários fechados para **agendamento orientado a serviços** (pega janelas livres cadastradas pelo PH no Admin e fatia automaticamente conforme a duração do serviço selecionado — 1 cliente/dia nos serviços longos de 3h–8h, até 2/dia em corte/manutenção).
  - **Notificações:** **e-mail** no lançamento (notificando PH e cliente); WhatsApp Business (~R\$ 0,35/msg) e Meta/Instagram adiados.
  - **Fora do MVP:** fila de espera / taxa de R\$ 25 para furar fila (cancelou → vaga apenas reabre) e promoções semanais recorrentes (bloqueio manual no Admin).
- **Cupons (`#15`):** **somente percentual** (PH rejeitou valor fixo/misto; na prática usa >= 10%, sem teto rígido); restrições por **serviço**, **dia da semana**, **1ª visita**, **influenciadores** e **cupom de indicação (referral)**; cupons limitados **retornam ao estoque** em caso de estorno; comissões financeiras só no futuro (2–3 anos; hoje permuta), com estrutura preparada no painel.
- **CMS (`#17`):** Pedro Dias ainda não escolheu qual CMS usar, mas deseja centralizar serviços, preços, fotos, depoimentos, agenda e cupons num painel único.
- **Cursos (`#18`):** curso **presencial**; landing page em subpágina/subdomínio de `guetobarbearia.com.br` com formulário simples (**nome, e-mail, idade**) encaminhando para WhatsApp do PH; venda online futura só em plataforma externa.

---

## Grupo A — Catálogo, Dados Provisórios & Integração Frontend ↔ Backend

### 1. Slug de "Tranças" divergente (`trancas` no Backend vs `tranças` no Frontend)
- **Tipo:** Integração / Contrato
- **Status:** `Decidido — aguardando execução no Frontend` (reunião 09/12/2026)
- **Onde está:**
  - Backend: [`backend/src/config/database.ts`](../backend/src/config/database.ts) (`id: "trancas"`, `slug: "trancas"`)
  - Frontend: [`frontend/src/data/servicesData.ts`](../frontend/src/data/servicesData.ts) (`EXTRA_SERVICES.locks.id = "tranças"`)
  - Documentação: [`backend/README.md`](../backend/README.md) e [`docs/backend/specs/00-backend-base.md`](./backend/specs/00-backend-base.md)
- **Decisão fechada:** Pedro Dias (`DiassDev`) confirmou que vai apagar `frontend/src/data/` (`servicesData.ts`), passar a consumir `GET /services` e adotar IDs ASCII limpos (`trancas`). Item fecha definitivamente após a integração Frontend ↔ Backend.

### 2. Duplicidade intencional do catálogo de serviços e preços
- **Tipo:** Arquitetura / Segurança (temporariamente duplicado)
- **Status:** `Resolvido na arquitetura — catálogo 100% dinâmico via CRUD Admin` (09/12/2026)
- **Onde está:**
  - Backend: `DEFAULT_SERVICES_SEED` em [`backend/src/config/database.ts`](../backend/src/config/database.ts) (`// TODO(fase-2)`)
  - Frontend: [`frontend/src/data/servicesData.ts`](../frontend/src/data/servicesData.ts) e opções hardcoded do `<select>` em [`frontend/src/components/Contact.tsx`](../frontend/src/components/Contact.tsx)
- **Decisão fechada (`ADR-05`):** o catálogo **não** será hardcoded em produção nem depende de tabela fixa de preços para desenvolver o backend. O `seed` serve apenas como massa de exemplo local/testes; o PH gerencia serviços, preços (`price_cents`) e durações (`duration_minutes`) livremente via **CRUD Admin** (`services`), enquanto `payment_items` preserva snapshots imutáveis das vendas passadas. Falta apenas o frontend apagar `servicesData.ts` e consumir `GET /services`.

### 3. Durações dos serviços (`duration_minutes`) — Referência de Domínio
- **Tipo:** Referência de Domínio (dinâmico via CRUD Admin — `ADR-05`)
- **Status:** `Resolvido na arquitetura` (09/12/2026 — valores não são hardcoded; servem de referência para o motor orientado a serviços)
- **Onde está:**
  - Backend: `DEFAULT_SERVICES_SEED` em [`backend/src/config/database.ts`](../backend/src/config/database.ts) (`// TODO(fase-4)`)
  - Spec: [`docs/backend/specs/00-backend-base.md`](./backend/specs/00-backend-base.md)
- **Referência real de durações levantada na reunião (18 serviços — de 3 min a 8h, cadastráveis/editáveis pelo PH no Admin):**
  - `Dedoliss`: **180 min** (3h)
  - `Dreadlock`: **300 min** (5h)
  - `Locs`: **180 min** (3h)
  - `Two Strand`: **360 min** (6h)
  - `Twist`: **360 min** (6h)
  - `Twist enraizada`: **120 min** (2h)
  - `Twist 3 mechas`: **300 min** (5h)
  - `Twist 4 mechas`: **300 min** (5h)
  - `Barrel (completo)`: **300 min** (5h)
  - `Barrel (solto)`: **180 min** (3h)
  - `Box braids`: **480 min** (8h)
  - `Boho braids`: **480 min** (8h)
  - `Nagô`: **180 min** (3h)
  - `Meia nagô`: **180 min** (3h)
  - `Nagô lateral`: **60 min** (1h)
  - `Corte`: **25 min**
  - `Sobrancelha`: **3 min**
  - `Bigode / barba / cavanhaque`: **5 min**

### 4. Placeholders observados no Frontend (apenas informativo — área do `DiassDev`)
- **Tipo:** Placeholder de Conteúdo / UX (não alteramos `frontend/` pelo backend)
- **Status:** `Aberto` (alinhar com `DiassDev`)
- **Onde está:**
  - [`frontend/src/components/Contact.tsx`](../frontend/src/components/Contact.tsx): WhatsApp placeholder `+55 (11) 99999-9999`, link do Google Maps apontando para `Rua Augusta 1234, São Paulo` enquanto o texto exibe `Volta Redonda, RJ` (PH atende **~90% na própria residência** como barbearia fixa e ~10% a domicílio via WhatsApp).
  - [`frontend/src/data/servicesData.ts`](../frontend/src/data/servicesData.ts): será removido por `DiassDev` ao integrar `GET /services`.
- **Por que é importante:** atualizar WhatsApp oficial do PH e localização real de Volta Redonda/RJ antes do lançamento de 15/12/2026.

---

## Grupo B — Gateway de Pagamento / Stripe (Fase 2 — Spec `01-payment-gateway`)

Status dos itens que fecham a Spec [`docs/backend/specs/01-payment-gateway/`](./backend/specs/01-payment-gateway/README.md):

### 5. Modelo de Checkout (`Stripe Checkout` vs `PaymentIntent / Elements`) + URLs de retorno
- **Status:** `Decidido — Spec Bloco 1 fechada` (reunião 09/12/2026)
- **Decisão fechada:** **Stripe Checkout** (página hospedada oficial) + URLs padrão da Spec (`/agendamento/sucesso?payment_id={PAYMENT_ID}` e `/agendamento/cancelado?payment_id={PAYMENT_ID}`), aprovados por Pedro Dias (`DiassDev`).

### 6. Meios de Pagamento, Parcelamento e Expiração
- **Status:** `Decidido — Spec Bloco 2 fechada` (09/12/2026)
- **Decisão fechada:**
  - **Pix + Cartão de Crédito** em `BRL` (mínimo R\$ 0,50), começando configuráveis via `.env` na Fase 2.2 (`STRIPE_ENABLE_CARD=true`, `STRIPE_ENABLE_PIX=true`) e evoluindo para edição direta pelo PH em `store_settings` (`ADR-05`).
  - **Parcelamento:** já suportado programaticamente via `STRIPE_ENABLE_INSTALLMENTS=false` + `STRIPE_INSTALLMENTS_MIN_AMOUNT_CENTS=10000` (R\$ 100) usando `payment_method_options.card.installments.enabled` — ligável sem alterar código (e editável via `store_settings` no Admin).
  - Expiração padrão: **30 minutos** (`expires_at`).

### 7. Dados do Cliente, Carrinho (1 vs múltiplos serviços), Idempotência & LGPD
- **Status:** `Decidido — Spec Bloco 3 fechada` (09/12/2026)
- **Decisão fechada:**
  - **Múltiplos serviços normalizados:** `serviceIds: string[]` (1..10 únicos) + tabela filha **`payment_items`** (3ª FN com snapshots de nome, preço e duração).
  - **Dados obrigatórios no checkout:** `customerName`, `customerEmail` e **`customerPhone` (WhatsApp)**.
  - **Idempotência:** header HTTP `Idempotency-Key` (padrão Stripe) + `request_hash` canônico no backend.
  - **LGPD:** `GET /payments/:id` devolve apenas dados mínimos de confirmação + `items` (sem PII); CPF do Pix e cartão ficam exclusivamente na página hospedada da Stripe.
  - **Endereço de domicílio:** fora do fluxo obrigatório do site (~90% fixo na casa do PH; domicílio via WhatsApp).

### 8. Reembolso pelo Sistema (`POST /payments/:id/refund`) & Conta Stripe
- **Status:** `Decidido — Spec Bloco 5 fechada` (09/12/2026)
- **Decisão fechada:**
  - **Endpoint Admin `POST /payments/:id/refund`** protegido por autenticação Admin (criado na Fase 2).
  - **Escopo:** **reembolso total** (regra comercial: cancelamento com >= 3 dias de antecedência gera estorno total; após isso, sem devolução; reembolso parcial fora do escopo).
  - **Conta Stripe:** iniciar testes/desenvolvimento em **conta sandbox da EyeCode** (Kauê/Pedro) e migrar depois para conta oficial do PH com orientação da equipe.

### 9. Cupom de 100% / Pagamento Gratuito (`is_free = 1`)
- **Status:** `Decidido — Caminho A confirmado` (reunião 09/12/2026)
- **Decisão fechada:** PH confirmou uso de **cupons de 100%** no site. Mantido **Caminho A (`is_free = 1`)** no Bloco 6: quando `final_amount_cents === 0`, o backend não chama a Stripe (cujo mínimo em `BRL` é R\$ 0,50) e grava `is_free = 1`, `status = 'paid'` atomicamente no banco com proteção via `idempotency_key` + `request_hash`. Valores entre R\$ 0,01 e R\$ 0,49 são rejeitados (`422`).

---

## Grupo C — Pendências Técnicas Mapeadas para Fases Futuras (Backlog Estrutural)

### 10. Cupons e Agendamento no Registro de Pagamentos (`payments`)
- **Status:** `Planejado` (Fases 3 e 4)
- **O que é:**
  - Na Fase 2, `payments.coupon_id` nasce `NULL` (recebe a FK formal para `coupons` na Fase 3).
  - Na Fase 4 (Agendamento), ligar `bookings.payment_id` e aplicar a regra de **pagamento duplicado por tentativa** (se o cliente abrir duas abas e pagar duas vezes para o mesmo horário, o segundo `paid` marca `needs_review = 1`, `review_reason = 'duplicate_booking_payment'`, gera `[ALERT]` e aciona reembolso).
- **Por que está documentado aqui:** garante que a Fase 2 já nasça compatível sem precisar refatorar a tabela `payments`.

### 11. Política de Retenção / Limpeza de `webhook_events` & Varredura de `pending` Órfãos
- **Status:** `Planejado` (Operação / Pós-MVP)
- **O que é:**
  - `webhook_events` cresce a cada evento recebido da Stripe para garantir idempotência; terá índice em `created_at` para futura limpeza de registros > 90 dias.
  - Varredura de `payments` com `status = 'pending' AND is_free = 0 AND expires_at < agora` como rede de segurança caso um webhook `checkout.session.expired` se perca — exposta como função pura `expireStalePayments(nowIso)` (para testes determinísticos sem timer no `node:test`) com `setInterval(...).unref()` rodando apenas em `server.ts`.
- **Por que é importante:** evita crescimento infinito de `webhook_events` em produção e garante que horários não fiquem travados caso falhe um webhook de expiração.

### 12. Versionamento de Migrações de Banco (`PRAGMA user_version` / `schema_migrations`)
- **Status:** `Planejado` (Antes de alterações de schema em produção)
- **O que é:** na Fase 1 usamos apenas `CREATE TABLE IF NOT EXISTS` em [`backend/src/config/database.ts`](../backend/src/config/database.ts). Quando o projeto for para produção com dados reais e precisarmos alterar colunas existentes (`ALTER TABLE`), precisaremos de migrações versionadas simples em SQL puro.
- **Por que é importante:** evita perda de dados ou erro de schema quando novas colunas (como `coupons` ou `bookings`) entrarem em bancos já existentes.

### 13. Migração futura de SQLite (`node:sqlite`) para PostgreSQL (`pg`)
- **Status:** `Planejado` (Pós-MVP / Produção)
- **Onde está:** [`backend/src/repositories/`](../backend/src/repositories/) e [`backend/src/server.ts`](../backend/src/server.ts)
- **O que é:** hoje usamos `node:sqlite` síncrono (ver `ADR-03` em [`backend-plan.md`](./backend/backend-plan.md)) — na Fase 1 `ServiceRepository` nasceu com `T | Promise<T>`, e a partir da Fase 2 `PaymentRepository` é explicitamente síncrono (`T`) por causa das transações `BEGIN IMMEDIATE`. Na migração para PostgreSQL, a interface dos repositórios passa para `Promise<T>`.
- **Por que é importante (checklist obrigatório no dia da migração):**
  1. Ativar a regra **`no-floating-promises`** (ex.: via `@typescript-eslint/no-floating-promises`) porque o `tsc` acusa usos de valor sem `await`, mas não acusa chamadas fire-and-forget cujo retorno é descartado (como updates ou `expireStalePayments`).
  2. Reescrever o miolo de `applyWebhookTransition` para semântica PostgreSQL (`BEGIN`, `INSERT ... ON CONFLICT DO NOTHING`, `UPDATE ... WHERE status IN (...)` com checagem de `rowCount`), mantendo intacto o contrato de resultados `applied | duplicate | ignored | retry`.
  3. Adaptar sintaxe SQL (`?` → `$1`, `MAX(a, b)` → `GREATEST(a, b)`), sem alterar regras de negócio no `PaymentService`.

### 14. Nota operacional para a Fase 2.2: `STRIPE_WEBHOOK_SECRET` local (`whsec_`)
- **Status:** `Resolvido` (10/12/2026 — aviso incluído em [`backend/.env.example`](../backend/.env.example) e [`backend/README.md`](../backend/README.md))
- **O que é:** documentar explicitamente no `backend/.env.example` que o comando `stripe listen --forward-to ...` da **Stripe CLI** gera um `whsec_` local próprio, diferente do segredo do Dashboard da Stripe (evita erro `400` de assinatura no primeiro teste local).

---

## Grupo D — Descoberta de Negócio para Fases 3 e 4 (Aguardando Cliente / `DiassDev`)

### 15. Regras do Motor de Cupons / Influencers (Fase 3)
- **Status:** `Definido na reunião (09/12/2026) — pronto para Spec 02-coupons.md`
- **Regras acordadas:**
  1. **Tipo:** **somente percentual** (PH rejeitou valor fixo/misto; na prática usa >= 10% até 100%, sem teto rígido em código). Cupom de 100% confirmado (`Caminho A`, item `#9`).
  2. **Elegibilidade & restrições:** restrição opcional por **serviço**, **dia da semana**, **1ª visita**, **influenciadores** e **cupom de indicação (referral)** onde quem indica ganha benefício quando o indicado fecha.
  3. **Cupons limitados & estorno:** se o cliente cancelar e solicitar reembolso, o uso do cupom **retorna ao estoque** (disponível para o próximo cliente).
  4. **Comissionamento:** no lançamento, parceiros recebem benefícios diretos/permuta (comissão financeira só em 2–3 anos); porém o banco/painel já nasce com estrutura preparada para ativar comissões (`%` ou fixo) no futuro.
  5. **Gestão:** gerenciados no painel único do cliente.

### 16. Regras do Motor de Agendamento (Fase 4)
- **Status:** `Definido na arquitetura — pronto para Spec 03-booking-engine.md` (09/12/2026)
- **Já confirmado:**
  1. **Equipe:** profissional único no MVP (**Pedro Henrique / PH**).
  2. **Local de atendimento:** ~**90% fixo na casa do PH** (barbearia) e ~10% domicílio; decidido **não** destacar domicílio no site (negociado via WhatsApp — não exige endereço obrigatório em todo agendamento).
  3. **Modelo de agenda (orientado a serviços & orientado a dados — `ADR-05`):** o PH cadastra serviços/preços/durações dinamicamente no Admin, abre suas janelas de disponibilidade e o motor **fatia automaticamente os horários livres** usando a soma das durações dos serviços escolhidos.
  4. **Parâmetros dinâmicos em `store_settings` (editáveis no Admin, sem hardcode):** janela futura (default `30` dias), antecedência mínima no mesmo dia (`min_booking_lead_time_minutes`), passo da grade (`slot_step_minutes`), respiro (`buffer_minutes`) e prazo mínimo de cancelamento com reembolso total (`cancellation_min_days`, default `3`).
  5. **Fora do MVP (movidos para [`docs/incubadora.md`](./incubadora.md)):** fila de espera / taxa de R\$ 25 (cancelou → vaga apenas reabre) e promoções semanais recorrentes (bloqueio manual de dias no Admin).
  6. **Notificações:** **e-mail** no lançamento (notificando **PH e cliente**); **WhatsApp Business** e Meta/Instagram adiados para fase posterior.
- **Único ajuste inicial para o lançamento:** confirmar com o PH qual valor padrão inicial ele prefere em `min_booking_lead_time_minutes` (sem bloquear desenvolvimento).

### 17. Fronteira de Responsabilidade: Nosso Backend ↔ CMS (`DiassDev` / Pedro Dias)
- **Status:** `Aberto` (reunião 09/12/2026 — Pedro Dias ainda não escolheu qual CMS usar)
- **O que ficou registrado na call:** Pedro Dias ainda não definiu a ferramenta de CMS, mas deseja centralizar no painel único (por UX) **serviços, preços, fotos, depoimentos, conteúdo editorial, agenda e cupons**.
- **O que precisa alinhar antes da integração:**
  1. **Qual CMS será usado?** (ex.: Sanity, Strapi, Directus, Payload, etc.)
  2. **Onde mora o banco transacional:** manter claro que **pagamentos, webhooks, reservas de agenda, estoque de cupons e validação de preços** são responsabilidade do **nosso Backend**, evitando conflito de duas fontes de verdade (ou definindo sincronização *server-to-server* caso o CMS edite preços/serviços).

### 18. Expansão Futura: Venda de Cursos (Impacto em Pagamentos & Cupons)
- **Status:** `Resolvido para o MVP (fora do backend inicial — reunião 09/12/2026)`
- **O que ficou definido:**
  1. **Formato:** curso **presencial**.
  2. **Fluxo:** landing page de inscrição em subpágina/subdomínio de `guetobarbearia.com.br` (entregue separadamente por Pedro Dias até 14/12 ou 20/12) com formulário simples (**nome, e-mail, idade**) encaminhando para o **WhatsApp do PH**; eventual venda online futura apenas em **plataforma externa terceirizada**.
  3. **Impacto no backend:** **zero acoplamento** nas Fases 2, 3 e 4.

---

## Histórico de Itens Resolvidos

| Item | Assunto | Data | Referência |
|---|---|---|---|
| **#2 e #3** | Catálogo dinâmico via CRUD Admin (`services`) e 18 durações como referência de domínio | 09/12/2026 | `ADR-05` em [`backend-plan.md`](./backend/backend-plan.md) |
| **#5** | Stripe Checkout hospedado + URLs padrão de retorno | 09/12/2026 | [`bloco-01-checkout-model.md`](./backend/specs/01-payment-gateway/bloco-01-checkout-model.md) |
| **#6** | Pix + Cartão configurável, parcelamento via env (`>= R$ 100`) e expiração 30 min | 09/12/2026 | [`bloco-02-payment-methods.md`](./backend/specs/01-payment-gateway/bloco-02-payment-methods.md) |
| **#7** | `serviceIds[]` + `payment_items`, nome/e-mail/telefone, `Idempotency-Key` e LGPD | 09/12/2026 | [`bloco-03`](./backend/specs/01-payment-gateway/bloco-03-input-lgpd.md) e [`bloco-08`](./backend/specs/01-payment-gateway/bloco-08-http-contracts-env.md) |
| **#8** | Endpoint Admin `POST /payments/:id/refund` (`202`/`200`) e conta sandbox EyeCode | 09/12/2026 | [`bloco-05-refund-admin.md`](./backend/specs/01-payment-gateway/bloco-05-refund-admin.md) |
| **#9** | Cupom de 100% — Caminho A (`is_free = 1`) confirmado pelo PH | 09/12/2026 | [`bloco-06-database-model.md`](./backend/specs/01-payment-gateway/bloco-06-database-model.md) |
| **#14** | Aviso do `whsec_` local da Stripe CLI documentado no `.env.example` e README | 10/12/2026 | [`backend/.env.example`](../backend/.env.example) |
| **#18** | Cursos presenciais fora do backend do MVP (landing separada → WhatsApp) | 09/12/2026 | [`docs/incubadora.md`](./incubadora.md) |
