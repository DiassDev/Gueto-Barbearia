# Incubadora — Ideias & Evoluções Pós-MVP (Gueto Barbearia)

> **Propósito:** estacionamento oficial de ideias boas que surgiram durante a descoberta e reuniões, mas que **ficam fora do lançamento inicial (15/12/2026)** para proteger prazo, simplicidade e foco do MVP.
>
> **Regra de ouro:** nada entra em código a partir daqui sem primeiro virar **Spec aprovada** em `docs/backend/specs/` após a entrega das Fases 2, 3 e 4.

---

## 1. Fila de Espera Inteligente ("Avise-me quando abrir vaga")
- **Origem:** discussão sobre agenda lotada nos próximos 30 dias e taxa informal de R\$ 25 para furar fila em desistências (reunião 09/12/2026).
- **Ideia:** quando não houver vaga disponível para um serviço nos próximos 30 dias (semelhante a um produto "sem estoque" no e-commerce), permitir que o cliente entre em uma fila de espera (`waitlist`) informando e-mail/WhatsApp e serviço desejado.
- **Comportamento futuro:** quando um agendamento for cancelado (`status = 'refunded'`), notificar automaticamente os interessados da fila (ou oferecer prioridade configurável).
- **Por que ficou fora do MVP:** no lançamento, cancelou → a vaga simplesmente reabre no site; fila adiciona regras de ordem, expiração de convite e disputa de vaga.

## 2. Notificações via WhatsApp Business API & Meta/Instagram Direct
- **Origem:** reunião 09/12/2026.
- **Ideia:** enviar confirmações, lembretes de horário e alertas de vaga diretamente no WhatsApp (ou Direct) além do e-mail.
- **Por que ficou fora do MVP:** WhatsApp Business API exige aprovação de templates e custo por mensagem (~R\$ 0,35/msg); Direct exige vinculação ao Instagram do cliente. No lançamento, notificações saem 100% por **e-mail** (PH + cliente).

## 3. Assinaturas / Pacotes Semanais Recorrentes
- **Origem:** reunião 09/12/2026 (avaliar em 3–5 meses pós-lançamento).
- **Ideia:** permitir reserva recorrente automática de horário fixo (ex.: todas as terças-feiras do mês para um cliente mensalista) com cobrança recorrente (Stripe Subscriptions).
- **Por que ficou fora do MVP:** aumenta significativamente a complexidade do motor de agenda e cobrança recorrente; no MVP, o PH bloqueia dias manualmente no Admin.

## 4. Comissionamento Financeiro de Influenciadores
- **Origem:** reunião 09/12/2026 (horizonte de 2–3 anos; hoje trabalha com permuta/benefícios diretos).
- **Ideia:** ativar cálculo automático de comissão (`%` ou valor fixo por uso confirmado) + relatório financeiro de repasses no painel Admin.
- **Como já nos preparamos:** na Fase 3 (`coupons`), a tabela já nasce com estrutura simples pronta para ativar comissão no futuro sem refatoração pesada.

## 5. Atendimento a Domicílio com Cálculo Automático de Deslocamento
- **Origem:** reunião 09/12/2026 (~90% fixo na residência do PH, ~10% domicílio negociado no WhatsApp).
- **Ideia:** se o PH decidir escalar atendimentos a domicílio no futuro, adicionar seleção de modalidade (fixo vs. domicílio), coleta de endereço completo e cálculo automático de taxa de deslocamento por distância/bairro (estilo Uber/99).

## 6. Expansão para Ponto Comercial Próprio & Múltiplos Profissionais
- **Origem:** plano do PH para 2027 (hoje ~90% dos atendimentos já ocorrem em local fixo na própria residência dele; a meta futura é sair da Guarda e expandir para um ponto comercial próprio fora de casa).
- **Ideia:** evoluir o motor de agendamento de profissional único (`PH`) para múltiplos profissionais (`barbers` / `barber_id`), especialidades por serviço, agendas paralelas e permissões multi-role no Admin.

## 7. Parcelamento por Produto no Dashboard
- **Origem:** reunião 09/12/2026 (Pedro Dias + PH).
- **Ideia:** na Fase 2, o parcelamento já nasce controlável globalmente via `.env` (`STRIPE_ENABLE_INSTALLMENTS` + mínimo R\$ 100). Como evolução, permitir ligar/desligar parcelamento individualmente por serviço no painel Admin.

## 8. Venda de Cursos Integrada / Área de Alunos
- **Origem:** reunião 09/12/2026.
- **Ideia:** se o PH evoluir dos cursos presenciais (landing page → WhatsApp) para cursos online próprios (ou integração com Hotmart/Kiwify via webhooks), adicionar módulo dedicado sem acoplar à tabela de serviços de barbearia.

## 9. Escala de Infraestrutura & Multi-Gateway
- **PostgreSQL (`pg`) + Migrações Versionadas:** migração planejada a partir do `node:sqlite` seguindo `ADR-03` e o checklist em [`docs/pendencias.md` #12](./pendencias.md#12-versionamento-de-migrações-de-banco-pragma-user_version--schema_migrations) e [#13](./pendencias.md#13-migração-futura-de-sqlite-nodesqlite-para-postgresql-pg).
- **Segundo Gateway de Pagamento:** graças à interface `PaymentProvider` (Spec 01 — Bloco 7), plugar PagSeguro, Mercado Pago ou Pagar.me no futuro sem alterar regras de negócio do `PaymentService`.
