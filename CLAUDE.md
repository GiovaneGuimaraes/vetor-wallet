# CLAUDE.md — Vetor Wallet

Carteira financeira pessoal: layers de Renda, Despesas, Poupança/Reserva e Investimentos (Ações da B3 com operações manuais, posição por preço médio ponderado e cotações via [brapi.dev](https://brapi.dev); Cripto e Renda Fixa). **O layer Metas foi removido na T-091b1** (decisão do humano, 2026-08-14) — não existe mais o conceito de objetivo no app, e a T-091b2 (2026-08-18) apagou o dado do banco (`goals`, `savings_entries.goal_id`).

**Detalhes por domínio vivem em `docs/decisions/` — leia só o(s) arquivo(s) do domínio que a tarefa toca (índice no fim deste arquivo).**

## Arquitetura em módulos

O app é organizado em **módulos de negócio** (Auth, Portfolio, Expenses, Savings, Billing,
Insights, BankImport…), cada um atravessando o frontend, a API REST e um ou mais packages de
lógica `packages/*-core`. Dois documentos governam isso:

- **[`docs/MODULES.md`](docs/MODULES.md)** — o que cada módulo faz e quais packages o compõem.
- **[`docs/PACKAGES.md`](docs/PACKAGES.md)** — categorias, regras de dependência e a árvore de
  decisão "onde colocar este código".

Regras que valem já hoje, antes mesmo da migração terminar:

- **Core** = dono das regras/dados de um domínio. Pode falar com o banco; **não** pode importar
  Express nem nada de `rest-api`/`web`.
- **Integration** = client de terceiro (brapi, AbacatePay, Pluggy). **Nunca toca o banco** —
  traduz o mundo externo em tipos nossos e devolve; quem persiste é o core do domínio.
- **Rota** = orquestra core + integration e traduz erro tipado em status HTTP. É o único lugar
  onde dois módulos se cruzam.
- Cada `*-core` carrega seu próprio `CLAUDE.md` com as invariantes do domínio — leia o do
  package antes de mexer nele.

> **Migração em curso.** O alvo é `packages/` = `web`, `rest-api`, `db`, `cli`, `shared` +
> os `*-core`. Desde a T-099c (Ciclo 19) `packages/rest-api/src/api/services/` **não existe
> mais** — toda a lógica de domínio virou package e o `rest-api` ficou só com Express (entry,
> routers, middleware, `auth/router.ts`, `auth/middleware.ts`). O rename `server` → `rest-api`
> saiu na T-100 (2026-08-09): **não existe mais `packages/server`**. O que segue aberto é a
> migração de formato dos `*-core` (T-104x). Os documentos acima marcam o que é *planejado* —
> não procure um package assim marcado. Código **novo** já nasce no formato alvo.

## Stack e estrutura

Monorepo pnpm (`packageManager: pnpm@10.32.1`), lockfile único na raiz. TypeScript strict em tudo; sem ORM (SQL puro via `@libsql/client`); tipos compartilhados em `packages/shared` (types-only, `import type`).

```
packages/
├── shared/   # tipos TS compartilhados (Operation, Position, PortfolioSummary…)
├── db/       # @vetor-wallet/db — camada de banco (client.ts com DATABASE_URL,
│             # schema.ts/initDb, migrations.ts, sessionStore.ts, sqlErrors.ts);
│             # extraída de server/src/db em packages/*-core (T-097, Ciclo 19)
├── brapi-core/       # @vetor-wallet/brapi-core — client HTTP da brapi.dev
│                     # (cotações, tickers); extraído do server (T-098, Ciclo 19)
├── validation-core/  # @vetor-wallet/validation-core — isValidIsoDate,
│                     # isValidMoneyAmount, normalizeCategory; transversal, sem
│                     # módulo, sem I/O; extraído do server (T-099a, Ciclo 19).
│                     # Formato-alvo (T-104a, Ciclo 20): 1 função por arquivo,
│                     # Jest com testes em tests/unit/tests/ e cobertura 100%;
│                     # sem `db` injetado (não tem I/O) — calibre do formato
├── subscription-core/ # @vetor-wallet/subscription-core — datas UTC no formato
│                     # SQLite, ativação idempotente e o provider AbacatePay em
│                     # src/providers/abacatepay/ (fusão de billing-core +
│                     # abacatepay-core, T-103, Ciclo 20). PILOTO do formato
│                     # novo: 1 função por arquivo, `db` injetado, Jest com
│                     # testes em tests/unit/tests/ e cobertura 100%
├── savings-core/     # @vetor-wallet/savings-core — saldo da poupança em
│                     # centavos inteiros + o CRUD de savings_entries que
│                     # vivia na rota (T-099b, Ciclo 19; formato-alvo com
│                     # `db` injetado na T-110a). Metas saíram na T-091b1 e o
│                     # saldo livre virou o próprio saldo
├── postgresdb/       # @vetor-wallet/postgresdb — o schema do Postgres da
│                     # migração (modelos sequelize-typescript + db:sync +
│                     # docker-compose). NÃO atende request (T-112)
├── query/            # @vetor-wallet/query — query({text,values}) que vai
│                     # substituir o `db` injetado nos cores; backend pg na
│                     # fase 1 e Lambda na fase 3 (T-112)
├── fixed-income-core/ # @vetor-wallet/fixed-income-core — Renda Fixa manual
│                     # (posições em fixed_income_positions; irmã de Ações,
│                     # não parte do portfolio-core). Nasceu no formato-alvo
│                     # com `query` injetado (T-091c/d, fatia c1). Valor =
│                     # current_value ?? invested_amount; NÃO estima rendimento
├── income-core/      # @vetor-wallet/income-core — CRUD de fontes fixas e de
│                     # lançamentos avulsos de renda; nasceu no formato-alvo
│                     # (T-110d), extraído das rotas
├── expenses-core/    # @vetor-wallet/expenses-core — recorrência lazy e
│                     # idempotente + o CRUD de despesa fixa que vivia na
│                     # rota (T-099b, Ciclo 19; formato-alvo na T-110c) e o
│                     # CRUD de lançamento variável, expense_entries (T-104).
│                     # O POST de lançamento NÃO está lá: passa pelo dedupe do
│                     # bank-import-core, como o de renda
├── auth-core/        # @vetor-wallet/auth-core — dono da tabela users: espelho
│                     # da identidade (cognito_sub, vínculo por e-mail — T-106),
│                     # perfil, papéis (T-099c, Ciclo 19). O login NÃO usa mais
│                     # bcrypt; password_hash ficou no banco, sem uso. Formato-alvo
│                     # com `query` injetado, Jest, cobertura 100% (T-116a)
├── cognito-core/     # @vetor-wallet/cognito-core — client HTTP do AWS Cognito
│                     # (SignUp, InitiateAuth, ConfirmSignUp, ResendConfirmation
│                     # Code, GetUser, ChangePassword): erro tipado, SECRET_HASH
│                     # opcional, fail closed, NÃO toca o banco (T-106).
│                     # Formato-alvo, runner Vitest, cobertura 100%
├── portfolio-core/   # @vetor-wallet/portfolio-core — preço médio ponderado,
│                     # validação de SELL, série valor × custo, carteira única,
│                     # snapshots + gatilho no boot (T-099c, Ciclo 19).
│                     # Formato-alvo INTEIRO desde a T-104 (fatias 1/2 e 2/2):
│                     # 1 função/arquivo, `db` injetado (inclusive no
│                     # `catchUpIfNeeded({ db })` do boot), só Jest, 100%
├── operations-core/  # @vetor-wallet/operations-core — o CRUD de operations e
│                     # a leitura de wallets que vivia nas rotas; nasceu no
│                     # formato-alvo (T-104). A REGRA (preço médio, SELL) fica
│                     # no portfolio-core — aqui só o acesso a dado
├── alerts-core/      # @vetor-wallet/alerts-core — o CRUD de alert_rules que
│                     # vivia na rota /api/alerts; nasceu no formato-alvo
│                     # (T-104). Validação de tipo/threshold fica na rota
├── insights-core/    # @vetor-wallet/insights-core — benchmarks CDI/Ibovespa
│                     # (T-099c, Ciclo 19). O job de insights horários saiu na
│                     # T-109a (2026-09-20): volta como Lambda + EventBridge
├── bank-import-core/ # @vetor-wallet/bank-import-core — parser OFX, dedupe
│                     # por external_id (T-099c, Ciclo 19), o mapeamento/
│                     # gravação das transações da Pluggy (T-087, Ciclo 20) e
│                     # os items da Pluggy por usuário + o job que itera os N
│                     # items com o client injetado (T-089a, Ciclo 21)
├── pluggy-core/      # @vetor-wallet/pluggy-core — client HTTP da Pluggy
│                     # (Open Finance): apiKey de 2h em cache, contas por
│                     # itemId, transações por cursor; NÃO toca o banco
│                     # (T-087, Ciclo 20). Formato-alvo, runner Vitest
├── market-data-core/ # @vetor-wallet/market-data-core — universo INTEIRO do
│                     # /quote/list por dia de pregão (market_daily, catálogo
│                     # market_tickers, index_daily, lock job_locks); tabelas
│                     # GLOBAIS, sem user_id, sem rota que exporte a base.
│                     # Dia = relógio da brapi (PETR4 sem token); definitivo
│                     # nunca reescrito. Formato-alvo, `query` + brapi
│                     # injetados (T-125a, onda 1 de 3). Ibovespa em
│                     # index_daily = calendário de pregões (T-125b1). Backfill
│                     # de 15 dias com orçamento de cota (brapi_usage) e
│                     # disparo sem cron pela API (T-125b2)
├── rest-api/ # Node + Express (CJS) — API REST; SÓ Express desde a T-099c
│   └── src/  # (chamava-se `server` até a T-100)
│       └── api/   # index.ts (entry), auth/{router,middleware}.ts, routes/,
│                  # middleware/  — não há mais services/
├── web/      # Vite + React 18 (ESM) — páginas em src/routes/ com funções puras
│             # testáveis ao lado (*.test.ts); estado global em App.tsx via props
└── cli/      # jobs de coleta e sincronização (tsx; consome @vetor-wallet/{db,
            #  insights-core,auth-core,validation-core,bank-import-core,
            #  pluggy-core,market-data-core,brapi-core} — o alias para
            #  dentro da API saiu na T-099c)
```

## Comandos (sempre da raiz)

```bash
pnpm install                              # nunca npm/yarn
pnpm dev                                  # rest-api :3001 + web :5173 (usa `&`;
                                          # no Windows prefira dois terminais)
pnpm dev:server / pnpm dev:web            # `dev:server` mantém o nome antigo por hábito (T-100)
pnpm build                                # rest-api → dist/ (entry dist/api/index.js), web → dist/
pnpm lint                                 # ESLint em TODO o monorepo (config única na raiz;
                                          # package não tem config nem script próprio — T-102)
pnpm format / pnpm format:check           # Prettier em packages/*/{src,tests} + configs/json da raiz de cada package
pnpm --filter vetor-wallet-rest-api test  # Vitest (rest-api)
pnpm --filter @vetor-wallet/db test       # Vitest (db)
pnpm --filter @vetor-wallet/brapi-core test        # Vitest (brapi-core)
pnpm --filter @vetor-wallet/subscription-core test # Jest (subscription-core)
pnpm --filter @vetor-wallet/subscription-core mutation  # Stryker, sob demanda
pnpm --filter @vetor-wallet/validation-core test   # Jest (validation-core)
pnpm --filter @vetor-wallet/savings-core test      # Jest (savings-core; cobertura 100%)
pnpm --filter @vetor-wallet/expenses-core test     # Jest (expenses-core; cobertura 100%)
pnpm --filter @vetor-wallet/income-core test       # Jest (income-core; cobertura 100%)
pnpm --filter @vetor-wallet/fixed-income-core test # Jest (fixed-income-core; cobertura 100%)
pnpm --filter @vetor-wallet/market-data-core test  # Jest (market-data-core; cobertura 100%)
pnpm --filter @vetor-wallet/operations-core test   # Jest (operations-core; cobertura 100%)
pnpm --filter @vetor-wallet/alerts-core test       # Jest (alerts-core; cobertura 100%)
pnpm --filter @vetor-wallet/postgresdb test        # Jest (schema + DDL gerado, sem banco)
pnpm --filter @vetor-wallet/postgresdb db:up       # Postgres local em :5433 (Docker)
pnpm --filter @vetor-wallet/postgresdb db:sync     # aplica o schema no Postgres local
pnpm --filter @vetor-wallet/query test             # Jest (query)
pnpm --filter @vetor-wallet/bank-import-core test  # Vitest (bank-import-core)
pnpm --filter @vetor-wallet/pluggy-core test       # Vitest (pluggy-core)
pnpm --filter @vetor-wallet/portfolio-core test    # Jest (portfolio-core; cobertura 100%)
pnpm --filter @vetor-wallet/insights-core test     # Jest (insights-core; cobertura 100%)
pnpm --filter @vetor-wallet/auth-core test         # Jest (auth-core; cobertura 100%)
pnpm --filter @vetor-wallet/cognito-core test      # Vitest (cognito-core)
pnpm --filter @vetor-wallet/cognito-core test --coverage  # 100% é a meta do formato
pnpm --filter vetor-wallet-web test       # Vitest (web, funções puras)
pnpm --filter vetor-wallet-cli pluggy:link [itemId] [--email=] [--remove]
pnpm --filter vetor-wallet-cli pluggy:sync [YYYY-MM-DD] [--dry-run] [--email=]
pnpm --filter vetor-wallet-cli market:collect [--no-backfill] [--budget=N]  # dados de mercado no DATABASE_URL (índice e backfill de 15 dias só com BRAPI_TOKEN)
```

## Ambiente

`cp packages/<pkg>/.env.example packages/<pkg>/.env` para rest-api, web e cli.

| Pacote | Principais variáveis |
|---|---|
| rest-api | `PORT` (3001), `SESSION_SECRET`*, `ALLOWED_ORIGIN`*, `NODE_ENV`*, `BRAPI_TOKEN`, `DATABASE_URL` (default `process.cwd()/data/wallet.db`), `ABACATEPAY_API_KEY`, `ABACATEPAY_API_URL` (default `https://api.abacatepay.com/v2`), `ABACATEPAY_WEBHOOK_SECRET`, `BILLING_ENABLED` (default false; obrigatória true em prod com billing); **Pluggy (T-089b)**: `/api/pluggy/*` sempre liberado desde 2026-11-08 (não há deploy de produção para proteger; contrato pago com a Pluggy segue pendente em `TODO-HUMANO.md` e bloqueia abrir isto para usuários reais em produção), `PLUGGY_CLIENT_ID`, `PLUGGY_CLIENT_SECRET`, `PLUGGY_API_URL`; **Cognito (T-106)**: `COGNITO_REGION`, `COGNITO_USER_POOL_ID`, `COGNITO_CLIENT_ID` (as três obrigatórias — faltando qualquer uma, `/api/auth/*` responde **503**, fail closed), `COGNITO_CLIENT_SECRET` (opcional: presente = toda chamada leva `SECRET_HASH`); **dados de mercado (T-125b2)**: `MARKET_BACKFILL_RUN_BUDGET` (40), `MARKET_BACKFILL_DAILY_BUDGET` (100), `MARKET_BACKFILL_MONTHLY_CAP` (3000) — orçamento de cota da coleta que a API dispara no boot e na 1ª requisição autenticada de cada fase do dia BRT — * obrigatórias em prod |
| web | `VITE_API_URL` (http://localhost:3001). **A flag da Pluggy NÃO vive aqui** — o web lê o estado por `GET /api/pluggy/status`; cópia em `VITE_*` divergiria e seria burlável (T-089b) |
| cli | `DATABASE_URL=file:../rest-api/data/wallet.db` (relativo a packages/cli/), `BRAPI_TOKEN`; para `pluggy:sync` (T-087): `PLUGGY_CLIENT_ID`, `PLUGGY_CLIENT_SECRET`, `PLUGGY_USER_EMAIL` (default do `--email=`; sem default silencioso), `PLUGGY_API_URL` (default `https://api.pluggy.ai`). `PLUGGY_ITEM_ID` **saiu do `pluggy:sync`** na T-089a — os items vivem em `pluggy_items`, por usuário, e são registrados por `pluggy:link` (a variável sobrou só como bootstrap desse comando). `market:collect` (T-125b2): as mesmas `MARKET_BACKFILL_*` do rest-api. **Valores só no `.env` local, nunca no repo.** |

O SQLite (`packages/rest-api/data/wallet.db`) é criado no primeiro boot.

## API (base :3001, sessão via cookie `sid` exceto /api/auth/*)

| Recurso | Rotas | Notas |
|---|---|---|
| auth | POST /api/auth/register·login·logout·confirm·resend-code·forgot-password·reset-password, GET /me, PATCH /me, POST /change-password | **AWS Cognito** + express-session (T-106): a tela é nossa, o cookie `sid` continua sendo a sessão, e o banco não guarda mais senha. `register` tem DOIS desfechos — **201** `{pendingConfirmation:false, ...user}` (pool sem verificação: já logado) e **202** `{pendingConfirmation:true, email}` (código por e-mail; sem sessão e sem linha em `users`). `confirm`/`resend-code` servem o segundo caso (204). `forgot-password`/`reset-password` (T-108a) recuperam senha esquecida, sem sessão. `forgot-password` responde **204 sempre** — inclusive e-mail sem cadastro — para o formulário não virar enumerador de contas. `reset-password` responde **204** para e-mail sem cadastro (mesmo motivo) e sucesso, mas **400** para código errado/vencido e para senha fraca (T-115) — nenhum dos dois vaza existência de conta, só quem já recebeu o código. Corpo malformado é 400 nas duas. Troca de senha exige sessão e não a invalida (T-094), agora por `ChangePassword` com o access token guardado na sessão do servidor. Sem `COGNITO_*` → **503** `AUTH_UNAVAILABLE`; erro do Cognito nunca vaza a mensagem da AWS. **Assumir uma conta que já existe exige `email_verified` no Cognito** — sem isso, **403** `EMAIL_NOT_VERIFIED` e nenhuma sessão (senão quem soubesse o e-mail da vítima tomaria a conta dela; criar conta nova segue liberado) |
| wallets | GET, POST /api/wallets | carteira ÚNICA por usuário (T-050); POST recusa a 2ª |
| operations | GET, POST, DELETE /api/operations[/:id] | `walletId` do cliente é ignorado; SELL validado contra posição atual |
| portfolio | GET /api/portfolio, GET /portfolio/history?days= | cotações em tempo real; série valor × custo |
| snapshots | GET /api/snapshots/:ticker | histórico diário de preços (card "Preço por ação"), `?from=&to=`. Desde a T-125c um ponto por dia de `market_daily` (definitivo ganha) + `quote_snapshots` (preenche); `QuoteSnapshot[]` inalterado (ponto do banco de mercado: `id` negativo) |
| import | POST /api/import | CSV de corretora; rejeição por linha |
| import (OFX) | POST /api/import/ofx | extrato bancário OFX 1.x SGML / 2.x XML no corpo cru (`express.raw`, 1 MB); crédito → `income_entries`, débito → `expense_entries`; `external_id = ofx:<FITID>`; sempre 200 com relatório por transação (`imported`/`duplicated`/`rejected`), 400 só para o documento (T-085) |
| alerts | GET, POST, DELETE /api/alerts[/:id] | backend ativo, sem UI (T-026) |
| benchmarks | GET /api/benchmarks, GET /api/benchmarks/history?days= | CDI/Ibovespa: acumulado do período (número) e série diária p/ o gráfico (T-068). **Ibovespa (T-125b1)**: lido de `index_daily` quando o banco cobre a janela (pregão até 5 dias do início; no fim, até o último pregão de `market_daily` antes de hoje — T-125b2); senão o caminho do gráfico (`loadTickerHistory`, T-125c): série de 3 meses do banco se ela basta, ou brapi `range=3mo` pela fila (prioridade `history`), que grava em `index_daily` e conta em `brapi_usage` (`chart`, fora do teto do job). `/` devolve `ibovespa: null` quando nem banco nem brapi (3 meses) cobrem o início da carteira (honesto, em vez do retorno de outro período); fonte fora → `null`. `today` em BRT nas duas |
| tickers | GET /api/tickers | busca na brapi |
| market | GET /api/market/today, GET /market/search?q=, GET /market/history/:ticker | **`/search` (T-126)**: busca por ticker/nome no catálogo `market_tickers`, só o banco (zero brapi), `q` de 2 a 40 caracteres (senão 400), até 8 `{ticker,name,assetType}` + `catalogEmpty`; sem acento/caixa. "Mercado hoje": top 5 altas, baixas e mais negociadas da B3 (brapi `/quote/list`, grátis, cache 15 min, com atraso) + `asOf`/`minTradedValue`. Piso de liquidez: R$ 5 mi/dia, cotação ≥ R$ 1 e valor de mercado conhecido (`rankMarketMovers`, portfolio-core). Dado global (sem `user_id`); brapi fora sem cache → último pregão de ações de `market_daily` (T-125c), 502 só com o banco vazio. **`/history/:ticker`**: fechamentos diários de 3 meses (`^BVSP` aceito) para os minigráficos e o gráfico expandido 5D/1M/3M; **banco primeiro** (T-125c: `market_daily`/`index_daily` quando cobrem a janela; senão brapi pela fila, que grava os definitivos e conta em `brapi_usage` como `chart`); `Cache-Control: private, max-age=3600`; 400 ticker malformado, 404 sem histórico e banco vazio, 502 brapi fora e banco vazio (com banco → 200) |
| income | CRUD /api/income[/:id] | fontes fixas mensais, sem data |
| income-entries | CRUD /api/income-entries[/:id]?month= | renda avulsa datada (T-036); POST aceita `externalId` opcional — repetido responde 409 `{ duplicate: true, entry }` (T-084) |
| expenses | CRUD /api/expenses[/:id] | fixas; categoria normalizada (T-028) |
| expense-entries | CRUD /api/expense-entries[/:id]?month=, GET /summary?months=&endMonth= | variáveis datadas; `recurring: true` cria recorrência (T-035); POST aceita `externalId` opcional — repetido responde 409 `{ duplicate: true, entry }`; junto de `recurring` → 400 (T-084) |
| recurring-expenses | GET, PATCH (`{active:false}`), DELETE /api/recurring-expenses[/:id] | só encerrar (soft); criação nasce no POST de expense-entries |
| savings | CRUD /api/savings[/:id] | DEPOSIT/WITHDRAW/YIELD + summary; o saldo é também o saldo livre (não há mais reserva — T-091b1) |
| fixed-income | GET, POST, PATCH, DELETE /api/fixed-income[/:id] | Renda Fixa manual (T-091c/d, fatia c1). GET → `{ positions, summary: { totalInvested, totalCurrent } }`; corpo em camelCase (`investedAmount`, `investedAt`, `maturityDate`, `rateType`, `rate`, `currentValue`+`currentValueDate` juntos ou nenhum), resposta em snake_case. `kind` ∈ CAIXINHA/CDB/LCI/LCA/TESOURO/DEBENTURE/CRI_CRA/OUTRO; `rateType` ∈ PRE/CDI/IPCA/SELIC. Valor = `current_value ?? invested_amount` — **não estima rendimento**. Gates `requireAuth` + `requireActiveSubscription`. **`GET /pluggy`** (T-091d, fatia d2): RF da conexão bancária lida AO VIVO, nunca gravada — `{ enabled, connections, failedConnections, positions, otherInvestments }`, sempre 200 (falha de item conta em `failedConnections`), mesmo gate de ambiente das `/api/pluggy/*` (sempre libera desde 2026-11-08); o web soma com a manual, rotulando as duas fontes |
| plans | GET /api/plans | catálogo global de planos (`active = 1`); ÚNICA rota de dados sem filtro por `user_id` |
| subscriptions | POST /api/subscriptions, GET /me, POST /sync·portal | **cartão recorrente** (T-124c): o POST abre/reaproveita o checkout hospedado da AbacatePay → **201** `{ subscription, checkout: { id (local), url } }`; 409 `ALREADY_SUBSCRIBED`/`CHECKOUT_IN_PROGRESS`/`ACTIVATION_PENDING`, 502, 503. `completionUrl`/`returnUrl` vêm SÓ de `ALLOWED_ORIGIN` (1ª origem válida; default `http://localhost:5173`). `/sync` reconcilia por consulta à API; `/portal` → `{url}` (cancelar é por lá). `/me` só leitura. **O Pix de assinatura saiu** (etapa 1: `/api/pix-charges` e `/api/billing/simulate` respondem 404; `pix_charges` fica no banco e o webhook `transparent.completed` ainda ativa QR emitido antes) |
| pluggy | GET /api/pluggy/status, POST /connect-token·items·sync, DELETE /items/:itemId | Open Finance no app (T-089b). Gate de ambiente sempre libera desde 2026-11-08 (sem deploy de produção; contrato pago com a Pluggy pendente em `TODO-HUMANO.md` antes de abrir para usuários reais) + `requireActiveSubscription`. `POST /sync` aceita `mode: 'append' \| 'replace'`; **`replace` apaga TODAS as rendas, despesas e poupanças do usuário** antes de importar. Erro da Pluggy → 502 |
| webhooks | POST /api/webhooks/abacatepay | SEM sessão; `express.raw` + HMAC; montado ANTES do `express.json()` |

PATCHes são parciais: campo a campo com a mesma validação da criação; corpo vazio → 400; registro de outro usuário → 404. Toda rota de dados filtra por `user_id`.

Schema completo do banco: `docs/decisions/db-schema.md` (fonte da verdade: `packages/db/src/schema.ts`).

## Convenções

- **Dado financeiro real do humano nunca entra em arquivo versionado** (nem em corpo de PR,
  mensagem de commit ou issue): **o repo é público**. Isso cobre saldo, valor de lançamento,
  nome de estabelecimento e id de conta/`itemId` — não só credencial. Achado que veio de dado
  real se descreve de forma **relativa** ("a maior parte do débito do mês", "vários múltiplos
  acima do gasto real"), que preserva a decisão sem expor a conta. Fixture usa valor inventado.
  Credencial continua só no `.env` local (fora do repo pelo `.gitignore`). Regra criada em
  2026-08-12, depois de os valores reais de um dry-run da Pluggy irem para o `BACKLOG.md` e o
  `TODO-HUMANO.md`. **Banco também não**: nenhum `.db` é versionado (`packages/*/data/` e `*.db`
  no `.gitignore`) — mesmo vazio, um `wallet.db` num repo público de carteira financeira alarma
  quem passa e ninguém para pra conferir que está vazio.
- Locale pt-BR/BRL no frontend (`Intl.NumberFormat`); tema via CSS custom properties (`web/src/index.css`).
- Sem gerenciador de estado externo no web — estado em `App.tsx`, via props.
- Funções com lógica de negócio no web vivem em módulos puros em `src/routes/*.ts` com teste ao lado (componentes só renderizam).
- Helpers duplicados de propósito entre server/db e web (ex.: `normalizeCategory`, saldo livre da poupança): `shared/` é types-only. **As duas cópias mudam juntas.**
- Gráficos: SVG à mão, sem lib; cores sempre via CSS custom properties.
- Datas aceitam futuro; validação de calendário real via `isValidIsoDate` (`@vetor-wallet/validation-core`); dinheiro com no máx. 2 casas decimais (`isValidMoneyAmount`, mesmo package).

## Política de testes

Toda mudança de comportamento em server, db ou web exige teste automatizado (ou justificativa explícita). Estilo/refactor sem mudança de comportamento/docs não exigem. Padrão: `src/**/*.test.ts` em todos. Testes de rota do server e de db usam banco temporário + `DATABASE_URL` setado ANTES de `await import('@vetor-wallet/db')` (ou de um submódulo relativo dentro do próprio `packages/db`) — o client lê o env no top-level do módulo.

**Teste de render no web (T-092).** Funções puras continuam sendo a regra — componente
que só renderiza não precisa de teste. O que exige render é a **costura**: o componente
chamando a lógica pura já testada, e o fluxo que vive dentro dele (mudança de etapa,
botão travado, mensagem de erro). Um `disabled` invertido no `PluggyImportModal` passava
verde na suíte inteira e destravava o botão que apaga tudo.

- `src/**/*.test.tsx` com Testing Library, e `// @vitest-environment jsdom` **no topo
  do arquivo**: o default do runner segue `node`, para as centenas de testes de função
  pura não pagarem por um DOM que não usam.
- Assertiva pelo que o usuário vê (papel, texto, `.disabled`), nunca por estado interno.
  Sem `@testing-library/jest-dom` — dependência a mais só por açúcar de assertiva.
- `vi.mock('../api')`: o componente é a unidade, rede não entra.
- **Armadilha:** `mockRejectedValue` num `vi.fn()` faz o runner tratar a promise
  rejeitada como erro não tratado e o teste falha mesmo com o componente tratando o
  erro corretamente. O spy só registra a chamada; quem rejeita é uma função comum.
  Explicado em `web/src/components/PluggyImportModal.test.tsx`.

## Índice de decisões (docs/decisions/)

Leia o arquivo do domínio antes de mexer nele:

- **db-schema.md** — schema SQL completo, ALTERs idempotentes, índices.
- **wallets-portfolio.md** — stub: migrado para `packages/portfolio-core/CLAUDE.md` (T-099c).
- **savings-goals.md** — stub: migrado para `packages/savings-core/CLAUDE.md` (T-099b);
  registra também a remoção de Metas em duas etapas (T-091b1 no código, T-091b2 no banco).
- **expenses-budgets.md** — stub: migrado para `packages/expenses-core/CLAUDE.md` (T-099b).
- **income.md** — renda fixa × variável (T-036), sobra do mês real na Home (T-025).
- **validation-money-dates.md** — data de calendário real (T-043), máx. 2 casas decimais (T-052).
- **billing.md** — stub: migrado para `packages/subscription-core/CLAUDE.md`
  (T-099b; renomeado na T-103).
- **sessions-auth.md** — só a persistência de sessão no SQLite (T-034/T-046); credenciais/perfil/papéis migraram para `packages/auth-core/CLAUDE.md` (T-099c) e a identidade virou AWS Cognito na T-106 (`packages/cognito-core/CLAUDE.md`).
- **snapshots-history.md** — stub: dividido entre `packages/portfolio-core/CLAUDE.md` (snapshots, T-058a/T-060/T-061/T-063) e `packages/insights-core/CLAUDE.md` (benchmarks T-068) na T-099c.

Domínios sem `docs/decisions/` próprio, documentados só no package:
`packages/bank-import-core/CLAUDE.md` (OFX + dedupe por `external_id`, T-084/T-085/T-086, e o
mapeamento da Pluggy, T-087), `packages/pluggy-core/CLAUDE.md` (client Open Finance, T-087) e
`packages/cognito-core/CLAUDE.md` (client do AWS Cognito, decisões da T-106 e o que só pode ser
provado contra o user pool real).
