# Checklist de Deploy em Produção (Go-Live) — Gueto Barbearia Backend

> **Objetivo:** roteiro prático e verificável para virar a chave de sandbox para **produção com dinheiro real** sem esquecer nenhuma etapa crítica de segurança, Stripe, banco ou monitoramento.
>
> **Referências:** [`backend-plan.md`](./backend-plan.md) · [`docs/pendencias.md`](../pendencias.md) · [`Spec 01 — Bloco 8 (.env)`](./specs/01-payment-gateway/bloco-08-http-contracts-env.md#5-tabela-canônica-de-variáveis-env-fase-22)

---

## 1. Conta Stripe de Produção (Conta do PH)

- [ ] **Ativar conta real na Stripe:** preencher dados da barbearia (CNPJ/CPF, dados bancários para repasse, verificação de identidade).
- [ ] **Desligar Modo Teste / Área Restrita** (confirmar que está no painel de **Produção**).
- [ ] **Ativar meios de pagamento** em **Configurações → Pagamentos → Formas de pagamento**:
  - [ ] **Cartões (Cards)** ativado.
  - [ ] **Pix** ativado (exigido pelo `allowed_payment_method_types` na API `2026-11-18.endive`).
- [ ] **Gerar chave secreta de produção** (`sk_live_...`) em **Desenvolvedores → Chaves de API**.
- [ ] **Cadastrar Webhook Endpoint de produção** em **Desenvolvedores → Webhooks → Adicionar destino**:
  - **URL:** `https://<dominio-api-producao>/payments/webhook` *(obrigatório HTTPS)*.
  - **Versão da API:** `2026-11-18.endive` (mesma versão do SDK `stripe@^23.3.0`).
  - **Eventos obrigatórios a assinar:**
    - `checkout.session.completed`
    - `checkout.session.async_payment_succeeded`
    - `checkout.session.async_payment_failed`
    - `checkout.session.expired`
    - `charge.refunded`
  - [ ] Copiar o **Segredo de assinatura do webhook** (`whsec_...`) gerado especificamente para este endpoint de produção *(nunca usar o `whsec_` local do `stripe listen`)*.

---

## 2. Variáveis de Ambiente em Produção (`.env` / Secrets do Host)

> Nunca versionar `.env` no Git. Configurar diretamente nas variáveis de ambiente seguras da hospedagem (Railway, Render, Fly.io ou VPS).

- [ ] `PORT` — porta definida pelo host (ou `3333` atrás de proxy reverso).
- [ ] `CORS_ORIGIN` — domínio exato HTTPS do frontend em produção (ex.: `https://guetobarbearia.com.br`, sem `/` no final).
- [ ] `FRONTEND_URL` — mesmo domínio HTTPS do frontend (base das URLs de retorno da Stripe).
- [ ] `STRIPE_SECRET_KEY` — chave **`sk_live_...`** da conta de produção do PH *(define `expectedLivemode = true` automaticamente)*.
- [ ] `STRIPE_WEBHOOK_SECRET` — segredo **`whsec_...`** do endpoint de produção cadastrado na seção 1.
- [ ] `STRIPE_ENABLE_CARD=true` e `STRIPE_ENABLE_PIX=true` *(conforme decisão comercial do PH)*.
- [ ] `STRIPE_ENABLE_INSTALLMENTS` e `STRIPE_INSTALLMENTS_MIN_AMOUNT_CENTS` *(ex.: `true` e `10000` para parcelar a partir de R\$ 100,00)*.
- [ ] `ADMIN_API_KEY` — gerar segredo criptograficamente forte de 64 caracteres hex:
  ```bash
  node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
  ```
- [ ] Conferir se URLs de retorno (`STRIPE_SUCCESS_URL` / `STRIPE_CANCEL_URL`, se customizadas) apontam para rotas reais existentes no frontend em produção.

---

## 3. Infraestrutura, HTTPS & Banco de Dados

- [ ] **HTTPS obrigatório** com certificado TLS válido (obrigatório para Stripe Webhooks e segurança de tráfego).
- [ ] **Build de produção:** rodar `npm ci && npm run build` e executar `node dist/server.js` *(não rodar com `dev` nem `--watch`)*.
- [ ] **Banco de dados persistente + Backup:**
  - Se ainda estiver em SQLite no lançamento inicial: usar volume persistente fora do container efêmero + rotina diária de backup do arquivo `.db`.
  - Recomendado para escala/produção definitiva: concluir migração SQLite → PostgreSQL (`docs/pendencias.md` #13) com backups automáticos gerenciados.
- [ ] **Graceful shutdown:** garantir que o orquestrador envie `SIGTERM` (o `server.ts` já encerra o `setInterval` de expiração e aguarda requisições ativas em até 10 s).

---

## 4. Observabilidade & Alertas Operacionais

- [ ] **Monitorar logs `[ALERT]`:** configurar alerta no provedor de hospedagem (e-mail/Discord/WhatsApp) sempre que aparecer `[ALERT]` nos logs do servidor — cobre:
  - Divergência de `livemode` em webhook.
  - Pagamento tardio após `expired` / `failed` (`needs_review = 1`).
  - Mismatch de valor/moeda ou overflow de reembolso (`needs_review = 1`).
  - Erro `invalid_request` na comunicação com a Stripe.
- [ ] **Health check automático:** apontar o monitor de uptime do host para `GET /health` (espera `200 OK` com `{ "status": "ok", "database": "connected" }`).
- [ ] **Rotina de revisão manual:** verificar periodicamente se há registros com `needs_review = 1` na tabela `payments`.

---

## 5. Smoke Test Pós-Deploy (Antes de Divulgar aos Clientes)

- [ ] `GET https://<dominio-api>/health` retorna `200` com `database: "connected"`.
- [ ] `GET https://<dominio-api>/services` retorna os serviços reais cadastrados pelo PH com preços corretos em centavos.
- [ ] Criar 1 checkout real de valor mínimo (ou serviço teste) pelo frontend em produção:
  - [ ] Confirmar redirecionamento para o Stripe Checkout com **Cartão** e **Pix** visíveis.
  - [ ] Completar 1 pagamento real (Cartão ou Pix) e confirmar que o webhook `checkout.session.completed` chegou com `200 OK` no painel da Stripe e atualizou `GET /payments/:id` para `status: "paid"` sem expor PII.
  - [ ] Acionar reembolso via `POST /payments/:id/refund` com `Authorization: Bearer <ADMIN_API_KEY>`, confirmar `202 Accepted` e validar que o webhook `charge.refunded` atualizou `status: "refunded"` e estornou o valor real.
- [ ] Confirmar no painel da Stripe (**Desenvolvedores → Webhooks → Logs**) que **zero** eventos estão falhando com `400`/`500`.

---

## 6. Itens que Entram Neste Checklist nas Próximas Fases

- **Fase 3 (Motor de Cupons):** validar cupons iniciais cadastrados, regras de porcentagem e estorno de uso em reembolso.
- **Fase 4 (Motor de Agendamento):** conferir `store_settings` (fuso `America/Sao_Paulo`, janela de dias, prazo de cancelamento) e credenciais de envio de e-mail de confirmação.
