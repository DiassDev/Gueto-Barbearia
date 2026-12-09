# Pendências, Placeholders & Pontos de Integração — Gueto Barbearia

> **Documento vivo (temporário):** centraliza tudo o que hoje é **placeholder**, **valor provisório**, **divergência entre frontend e backend** ou **decisão em aberto com o cliente / `DiassDev`**.
>
> **Regra de manutenção:**
> 1. Nada provisório pode ficar escondido só no código ou em histórico de chat.
> 2. No código (`backend/`), todo trecho provisório deve carregar a marcação `// TODO(fase-X): ...` e ter uma entrada correspondente aqui.
> 3. Quando um item for resolvido e validado, atualizar seu status para `Resolvido` (ou movê-lo para o histórico no rodapé) e remover o `TODO` do código.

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
- **Atendimento a domicílio (`#4`, `#7`, `#16`):** Peaga não possui espaço físico fixo ainda; atende a domicílio enquanto junta capital para abrir um local próprio.
- **Agenda montada no Admin (`#8`, `#15`, `#16`, `#17`):** por ter uma *side hustle* e horários flexíveis sem padrão fixo, o próprio Peaga declara os horários disponíveis na página Admin, e o site exibe apenas o que foi aberto.
- **Janela futura (`#16`):** confirmada janela de **30 dias** à frente (exemplo: agenda de dezembro já fechada).
- **Intervalo de horários (`#16`):** em discussão com o Peaga hoje para definir grade/deslocamento.
- **Roadmap & arquitetura (`#15`, `#17`, `#18`):** foco em **cursos**, **sistema de cupons** e **pagamento no site**, com arquitetura **simples, modular e ortogonal** no backend e apoio de um **CMS** para partes do site *(disparou os itens #17 e #18 para alinhar fronteiras)*.

---

## Grupo A — Catálogo, Dados Provisórios & Integração Frontend ↔ Backend

### 1. Slug de "Tranças" divergente (`trancas` no Backend vs `tranças` no Frontend)
- **Tipo:** Integração / Contrato
- **Status:** `Aberto` (aguardando integração Frontend ↔ Backend)
- **Onde está:**
  - Backend: [`backend/src/config/database.ts`](../backend/src/config/database.ts) (`id: "trancas"`, `slug: "trancas"`)
  - Frontend: [`frontend/src/data/servicesData.ts`](../frontend/src/data/servicesData.ts) (`EXTRA_SERVICES.locks.id = "tranças"`)
  - Documentação: [`backend/README.md`](../backend/README.md) e [`docs/backend/specs/00-backend-base.md`](./backend/specs/00-backend-base.md)
- **O que é:** no frontend, o serviço "Tranças" foi cadastrado com `id: "tranças"` (com cedilha, e sob a chave `locks` no objeto `EXTRA_SERVICES`). No backend, normalizamos para `trancas` (ASCII puro, sem cedilha).
- **Por que é importante decidir/alinhar:** URLs, parâmetros de rota e metadados da Stripe devem usar identificadores ASCII limpos. Se na integração o frontend enviar `serviceId: "tranças"` no `POST /payments/checkout`, o backend não encontrará o serviço e retornará erro (`404`/`400`). Quando o frontend passar a consumir `GET /services`, esse problema desaparece automaticamente — ou o `DiassDev` ajusta o ID no front.

### 2. Duplicidade intencional do catálogo de serviços e preços
- **Tipo:** Arquitetura / Segurança (temporariamente duplicado)
- **Status:** `Aberto` (aguardando confirmação de preços oficiais + futura integração do front)
- **Onde está:**
  - Backend: `DEFAULT_SERVICES_SEED` em [`backend/src/config/database.ts`](../backend/src/config/database.ts) (`// TODO(fase-2)`)
  - Frontend: [`frontend/src/data/servicesData.ts`](../frontend/src/data/servicesData.ts) e opções hardcoded do `<select>` em [`frontend/src/components/Contact.tsx`](../frontend/src/components/Contact.tsx)
- **O que é:** os 6 serviços (`Cortes de Cabelo` R\$ 50, `Manutenção` R\$ 40, `Dreads` R\$ 120, `Locs` R\$ 100, `Tranças` R\$ 110, `Braids` R\$ 130) estão copiados no seed do backend em centavos (`price_cents`).
- **Por que é importante decidir/alinhar:**
  1. **Segurança:** na hora de gerar o pagamento na Stripe, o backend **nunca** pode aceitar o valor enviado pelo navegador (um usuário mal-intencionado poderia alterar o preço para R\$ 1,00 no DevTools). O frontend envia apenas o `serviceId`, e o backend busca o preço oficial no banco.
  2. **Sincronia:** precisamos confirmar com o dono da barbearia se esses 6 valores são os preços reais de lançamento. E na integração, o frontend deve passar a ler `GET /services` em vez de manter duas listas manuais.

### 3. Durações dos serviços (`duration_minutes`) são estimativas provisórias
- **Tipo:** Placeholder de Regra de Negócio
- **Status:** `Aberto` (obrigatório definir antes da Fase 4)
- **Onde está:**
  - Backend: `DEFAULT_SERVICES_SEED` em [`backend/src/config/database.ts`](../backend/src/config/database.ts) (`// TODO(fase-4)`)
  - Spec: [`docs/backend/specs/00-backend-base.md`](./backend/specs/00-backend-base.md)
- **O que é:** preenchemos `duration_minutes` com valores iniciais estimados (`Cortes de Cabelo`: 45 min, `Manutenção`: 30 min, `Dreads`: 120 min, `Locs`: 90 min, `Tranças`: 90 min, `Braids`: 120 min).
- **Por que é importante decidir:** o Motor de Agendamento (Fase 4) usa a duração exata de cada serviço para bloquear a agenda e calcular os horários livres seguintes. Se "Dreads" levar 4 horas na vida real e estiver cadastrado como 2 horas (`120`), o sistema vai permitir outro cliente marcar por cima do atendimento.

### 4. Placeholders observados no Frontend (apenas informativo — área do `DiassDev`)
- **Tipo:** Placeholder de Conteúdo / UX (não alteramos `frontend/` pelo backend)
- **Status:** `Aberto` (alinhar com `DiassDev`)
- **Onde está:**
  - [`frontend/src/components/Contact.tsx`](../frontend/src/components/Contact.tsx): WhatsApp placeholder `+55 (11) 99999-9999`, link do Google Maps apontando para `Rua Augusta 1234, São Paulo` enquanto o texto exibe `Volta Redonda, RJ` (e o Peaga atualmente atende **a domicílio**, sem espaço físico fixo).
  - [`frontend/src/data/servicesData.ts`](../frontend/src/data/servicesData.ts): descrições `"Lorem Ipsum"` em `Locs` e `Tranças`.
- **Por que é importante:** quando integrarmos o checkout e a tela de confirmação pós-pagamento (ou redirecionamento para WhatsApp oficial da barbearia), o número de WhatsApp, área de cobertura e endereço (ou indicação de atendimento a domicílio) precisam refletir a operação real.

---

## Grupo B — Gateway de Pagamento / Stripe (Fase 2 — Aguardando Cliente / `DiassDev`)

Estes itens travam o fechamento final da Spec [`docs/backend/specs/01-payment-gateway/`](./backend/specs/01-payment-gateway/README.md):

### 5. Modelo de Checkout (`Stripe Checkout` vs `PaymentIntent / Elements`) + URLs de retorno
- **Status:** `Aberto` (Bloco 1 da Fase 2.1)
- **O que precisa decidir:** se o cliente aceita ser redirecionado para a página hospedada oficial da Stripe (`Stripe Checkout` — mais rápido, seguro, já coleta CPF pro Pix e lida com 3DS) ou exige formulário de cartão embutido no site (`Elements`), e quais serão as rotas de `SUCCESS_URL` e `CANCEL_URL` no frontend.
- **Por que é importante:** muda completamente o contrato da API (`checkoutUrl` vs `clientSecret`), o trabalho necessário no frontend e o fluxo de retorno do usuário.

### 6. Meios de Pagamento, Parcelamento e Expiração
- **Status:** `Aberto` (Bloco 2 da Fase 2.1)
- **O que precisa decidir:**
  - Aceitar só **Cartão de Crédito**, ou **Cartão + Pix**?
  - Haverá **parcelamento** no cartão ou somente à vista?
  - Tempo de expiração da sessão/QR Code (Stripe Checkout exige no mínimo **30 minutos**, padrão escolhido para não segurar horário à toa).
- **Por que é importante:** Pix na Stripe exige conta habilitada (`pix_payments`), moeda `BRL`, coleta de CPF/CNPJ e fluxo assíncrono no webhook (`async_payment_succeeded` / `async_payment_failed`).

### 7. Dados do Cliente & Carrinho (1 serviço vs múltiplos)
- **Status:** `Aberto` (Bloco 3 da Fase 2.1)
- **O que precisa decidir:**
  - Hoje o formulário do frontend pede apenas `Nome`. Para Stripe e contato de confirmação, vamos exigir **E-mail** e/ou **WhatsApp/Telefone**?
  - Como o Peaga atende **a domicílio** (item #16), o **endereço de atendimento** do cliente entra apenas na Fase 4 (`bookings`, com coleta na etapa de agendamento) ou a Fase 2 já vai ao ar antes e precisará coletá-lo no checkout?
  - O cliente agenda sempre **1 serviço por pagamento** ou pode combinar vários (ex.: Corte + Manutenção)?
  - O que `GET /payments/:id` devolve para a tela de retorno sem expor PII desnecessária (LGPD).
- **Por que é importante:** impacta validação de entrada em `POST /payments/checkout`, schema/campos obrigatórios e envio de recibo pela Stripe.

### 8. Reembolso pelo Sistema (`POST /payments/:id/refund`) & Conta Stripe
- **Status:** `Aberto` (Bloco 5 da Fase 2.1)
- **O que precisa decidir:**
  - O reembolso será feito apenas manualmente pelo dono no painel da Stripe, ou haverá um endpoint administrativo (`POST /payments/:id/refund`) protegido por API Key / autenticação? *(Nota: com a confirmação de que o Peaga terá uma **página Admin** para montar a agenda — item #16 — vale definir uma autenticação Admin unificada para Agenda, Cupons e eventual Reembolso.)*
  - Reembolso apenas total ou também parcial?
  - Qual conta Stripe será usada para o **Modo Teste** (conta oficial do dono da barbearia ou conta sandbox de dev por enquanto)?
- **Por que é importante:** define se criamos rota admin autenticada agora na Fase 2 e garante que os testes com a **Stripe CLI** rodem na conta certa.

### 9. Cupom de 100% / Pagamento Gratuito (`is_free = 1`)
- **Status:** `Aberto` (Decisão provisória adotada: **Caminho A** — validar com `DiassDev` e dono da barbearia)
- **Por que existe essa decisão:** pela documentação oficial da Stripe, o valor mínimo de cobrança em `BRL` para Cartão e Pix é **R\$ 0,50 (`50` centavos)** — e a janela do `expires_at` no Stripe Checkout varia de **30 minutos** a **24 horas**. Portanto, não existe cobrança de R\$ 0,00 na Stripe, o que impacta diretamente a estrutura da tabela `payments` e o fluxo do checkout.
- **Os 2 caminhos possíveis:**
  - **Caminho A *(selecionado provisoriamente no Bloco 6)*:** permite cupom de 100%. Quando `final_amount_cents === 0`, o backend **não chama a Stripe** — grava direto `is_free = 1`, `status = 'paid'` e consome o cupom em transação única no banco. Valores entre R\$ 0,01 e R\$ 0,49 são rejeitados (`422`), e valores >= R\$ 0,50 seguem para a Stripe normalmente.
  - **Caminho B *(alternativa mais simples)*:** a barbearia proíbe cupom de 100% no site (ex.: exige que o valor final seja sempre >= R\$ 0,50 ou limita desconto máximo a 90%), e cortesias gratuitas são agendadas manualmente pelo WhatsApp. Nesse caso, remove-se `is_free` e todo agendamento passa pela Stripe.
- **O que o `DiassDev` / cliente precisa confirmar:** se a barbearia vai trabalhar com cupons de 100% no site (mantém Caminho A) ou se todo cupom terá piso mínimo pago (muda para Caminho B antes de congelar a Spec `01-payment-gateway`).
- **Nota sobre `idempotency_key` + `request_hash` (Bloco 3 + Bloco 6):** no Caminho A (e contra duplo clique no checkout pago), `payments` terá `idempotency_key TEXT UNIQUE` + `request_hash TEXT`. Semântica: reenvio com mesma chave e mesmo payload devolve o pagamento já criado; mesma chave com payload diferente (`service_id` ou cupom divergente) retorna `422`. Falta confirmar no Bloco 3 a origem da chave pelo frontend (header `Idempotency-Key` como padrão recomendado).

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
- **Status:** `Planejado` (Ao criar `backend/.env.example` da Fase 2.2)
- **O que é:** documentar explicitamente no `backend/.env.example` que o comando `stripe listen --forward-to ...` da **Stripe CLI** gera um `whsec_` local próprio, diferente do segredo do Dashboard da Stripe (evita erro `400` de assinatura no primeiro teste local).

---

## Grupo D — Descoberta de Negócio para Fases 3 e 4 (Aguardando Cliente / `DiassDev`)

### 15. Regras do Motor de Cupons / Influencers (Fase 3)
- **Status:** `Aberto` (perguntas enviadas para `DiassDev` validar com a barbearia)
- **O que precisa definir antes da Spec `02-coupons.md`:**
  1. **Tipos de desconto e limites:** `%`, valor fixo em reais ou ambos; teto máximo em R\$ para cupons `%`; valor mínimo de serviço para cupom fixo (ex.: não zerar ou achatar `Manutenção` de R\$ 40).
  2. **Cupom de 100% vs. piso mínimo (`>= R$ 0,50`):** conectado ao item #9 deste documento.
  3. **Regras contra abuso & elegibilidade:** confirmação de 1 cupom por agendamento; restrição opcional por **serviço** (e se futuros **cursos** do item #18 entram ou não) e por **dia da semana** (ex.: só Ter–Qui); uso exclusivo de **1ª visita** vs. recorrente; limite por cliente (e como identificar: e-mail/WhatsApp/CPF); limite total de usos e validade.
  4. **Ciclo de uso em abandono/reembolso:** se pagamento com cupom limitado expirar ou for reembolsado, o saldo do cupom é devolvido?
  5. **Comissionamento & relatórios:** 1 código vs. múltiplos códigos por influencer; cálculo de comissão (% fixa ou por influencer, sobre valor cheio ou líquido); métricas e filtros do relatório.
  6. **Gestão operacional:** quem cadastra/pausa cupons (na mesma página Admin da agenda do Peaga ou via API/CMS — alinhar com itens #16 e #17).

### 16. Regras do Motor de Agendamento (Fase 4)
- **Status:** `Em andamento` (primeiras respostas recebidas via Scooby em 09/12/2026; aguardando conversa com Peaga sobre intervalos, domicílio e cancelamento)
- **Já confirmado com Scooby (09/12/2026):**
  1. **Equipe:** profissional único no MVP — apenas o **Peaga** atende (sem seleção de barbeiro por enquanto).
  2. **Local de atendimento:** **a domicílio** (atualmente não possui espaço físico fixo; está juntando capital para abrir o próprio ponto no futuro).
  3. **Agenda dinâmica montada no Admin (em vez de grade fixa):** como o Peaga tem uma *side hustle* e horários flexíveis sem padrão fixo, ele mesmo **declara os horários disponíveis na página Admin**, e o frontend exibe para o cliente apenas o que ele abriu (o que também resolve folgas, bloqueios manuais e meses já fechados como dezembro).
  4. **Janela futura:** **30 dias** à frente confirmados.
- **O que ainda precisa definir antes da Spec `03-booking-engine.md` (incluindo pontos novos do modelo a domicílio):**
  1. **Intervalo & formato da agenda Admin:** (Scooby informou que discutirão hoje com o Peaga) o Peaga prefere declarar **janelas abertas** (ex.: *"14h às 19h"* e o sistema fatia automaticamente pela duração + intervalo) ou **horários exatos**? Qual o tempo de **deslocamento/respiro** entre atendimentos a domicílio?
  2. **Duração real dos 6 serviços:** obrigatório confirmar os minutos exatos de cada serviço (item #3).
  3. **Endereço do cliente & área de cobertura (domicílio):** o endereço completo do cliente (rua, número, bairro, complemento/referência) precisa ser coletado já no site durante o agendamento/checkout (impacta Bloco 3 / Fase 4)? Existe **área de atendimento limitada** (ex.: apenas Volta Redonda/bairros específicos) e **taxa de deslocamento** (ou já está embutida no preço)?
  4. **Antecedência mínima no mesmo dia:** quanto tempo antes o cliente pode reservar (ex.: 2h, 4h ou só até o dia anterior, considerando deslocamento até a casa do cliente)?
  5. **Cancelamento, remarcação & no-show:** prazo mínimo para cancelar/remarcar com estorno e regra para falta / cliente não atender no endereço combinado.
  6. **Acesso Admin & notificações:** confirmação de autenticação simples para a página Admin do Peaga (que unificará agenda + cupons + eventuais reembolsos) e se precisa de aviso automático no WhatsApp/e-mail além da tela.

### 17. Fronteira de Responsabilidade: Nosso Backend ↔ CMS (`DiassDev` / Scooby)
- **Status:** `Aberto` (descoberta nova em 09/12/2026 — Scooby mencionou uso de CMS)
- **O que é:** Scooby informou que pretende usar um **CMS** para cuidar de parte do site em constante evolução, mantendo modularidade/ortogonalidade no backend.
- **O que precisa alinhar antes de integrar:**
  1. **Qual CMS será usado?** (ex.: Sanity, Strapi, Directus, Payload, Contentful, etc.)
  2. **Onde mora o Admin do Peaga?** A *"página admin"* onde o Peaga monta a agenda (e eventualmente gerencia serviços/cupons) será uma tela própria no frontend falando com o **nosso backend**, ou o Scooby pretende usar o próprio painel do **CMS** para isso? *(Se o CMS gerir agenda ou catálogo, nosso backend precisará ler/sincronizar com o CMS sem gerar conflito.)*
  3. **Divisão clara de responsabilidades (Fonte Única da Verdade):**
     - **CMS (Editorial/Visual):** textos, fotos, portfólio, depoimentos, seções institucionais, descrições de serviços/cursos.
     - **Nosso Backend (Transacional/Financeiro):** preços oficiais em centavos (`price_cents`), pagamentos Stripe + webhooks, cupons/comissões, motor de agendamento e agenda Admin do Peaga.
  4. **Atenção crítica com preços:** se o CMS também cadastrar serviços/preços, o backend nunca pode confiar no preço vindo do navegador — precisamos definir se o preço oficial fica no nosso banco ou se o backend consulta/sincroniza o CMS *server-to-server*.

### 18. Expansão Futura: Venda de Cursos (Impacto em Pagamentos & Cupons)
- **Status:** `Aberto` (descoberta nova em 09/12/2026 — Peaga pretende lançar cursos)
- **O que é:** Peaga planeja lançar **cursos** no site além dos serviços de barbearia.
- **O que precisa alinhar (mesmo que Cursos fique para uma Fase 5):**
  1. **Formato & entrega:** os cursos serão **online** (gravados/área de membros, exigindo login/controle de acesso ou plataforma externa) ou **presenciais** (turmas/datas que impactam agenda/local)?
  2. **Onde serão cobrados:** pelo **nosso checkout Stripe** ou por **plataforma externa** (Hotmart, Kiwify, Eduzz, etc., apenas linkada no site)?
  3. **Cupons:** se passarem pelo nosso checkout, os **cupons de influencers (Fase 3)** também valerão para cursos ou só para serviços de barbearia?
  4. **Impacto arquitetural na Fase 2 (ortogonalidade sem overengineering):** hoje `payments.service_id` na Spec 01 (`bloco-06`) referencia diretamente `services(id)` e cursos não consomem horário de atendimento na agenda. Se cursos forem cobrados pelo nosso Stripe, vale decidir antes da Fase 2.2 se mantemos `service_id` agora e evoluímos depois ou se já deixamos o vínculo preparado de forma simples.

---

## Histórico de Itens Resolvidos
*(Vazio por enquanto — itens concluídos serão movidos para cá com a data e PR correspondente.)*
