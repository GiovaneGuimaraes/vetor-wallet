# Packages

Categorias, regras de dependência e onde colocar código novo. Para o mapa de domínios de
negócio, veja [`MODULES.md`](./MODULES.md).

> **Estado da migração.** Desde a T-099c (Ciclo 19) `packages/rest-api/src/api/services/`
> **não existe mais**: toda a lógica de domínio virou package. O que resta no `server` é
> Express puro (entry, routers, middleware, `auth/router.ts`, `auth/middleware.ts`).
> Packages marcados *(planejado)* **não existem ainda**; falta renomear `server` → `rest-api`
> (T-100).

## Estrutura

| Package | Categoria | Módulo | Descrição | Hoje em |
|---|---|---|---|---|
| **web** | Frontend | – | React 18 + Vite (ESM); páginas em `src/routes/` | ✅ existe |
| **rest-api** *(planejado)* | Backend | – | Express (CJS): rotas, middleware, entry HTTP | `packages/rest-api` |
| **cli** | Tool | – | Jobs de coleta e scripts (tsx) | ✅ existe |
| **shared** | Core | – | Tipos TS compartilhados, **types-only** | ✅ existe |
| **db** | Infrastructure | – | libsql client, `schema`, `migrations`, `sessionStore`, `sqlErrors` | ✅ existe (T-097) |
| **validation-core** | Core | – | `isValidIsoDate`, `isValidMoneyAmount`, `normalizeCategory` | ✅ existe (T-099a) |
| **auth-core** | Core | Auth | Espelho de identidade (`cognito_sub`), perfil, papéis | ✅ existe (T-099c) |
| **cognito-core** | Integration | Auth | Client HTTP do AWS Cognito (login, cadastro, confirmação, troca de senha) | ✅ existe (T-106) |
| **portfolio-core** | Core | Portfolio | Posição, preço médio, carteira única, histórico, snapshots (gatilho no boot) | ✅ existe (T-099c), formato-alvo pela metade (T-104, fatia 1/2) |
| **operations-core** | Core | Portfolio | CRUD de `operations` + leitura de `wallets` (o SQL que estava nas rotas) | ✅ existe (T-104) |
| **alerts-core** | Core | Portfolio | CRUD de `alert_rules` (o SQL que estava na rota `/api/alerts`) | ✅ existe (T-104) |
| **brapi-core** | Integration | Portfolio | Client HTTP da brapi.dev (cotações, tickers; universo paginado e relógio do pregão para o `market-data-core`, T-125a; histórico com volume `fetchDailyBars` e fila com prioridade `backfill`, T-125b1; coalescência que não rebaixa prioridade, T-125b2) | ✅ existe (T-098) |
| **postgresdb** | Infra | — | Schema do Postgres (modelos + `sync`); não atende request | ✅ existe (T-112) |
| **query** | Infra | — | `query({text,values})` com backend pg (fase 1) e Lambda (fase 3) — roteiro de troca `db`→`query` por package em `docs/multi-agent/plano-migracao-aws.md` §5.4 passo 5 | ✅ existe (T-112) |
| **income-core** | Core | Income | CRUD de fontes fixas e lançamentos avulsos (T-110d) | ✅ existe (T-110d) |
| **expenses-core** | Core | Expenses | Recorrência lazy + CRUD de despesa fixa + CRUD de lançamento variável (`expense_entries`, T-104) (a normalização de categoria é chamada aqui, mas mora em `validation-core`, T-099a) | ✅ existe (T-099b), formato-alvo na T-110c |
| **savings-core** | Core | Savings | Saldo da poupança em centavos + CRUD de `savings_entries` (metas saíram na T-091b1) | ✅ existe (T-099b), formato-alvo na T-110a |
| **fixed-income-core** | Core | FixedIncome | CRUD de `fixed_income_positions` + resumo aplicado × atual (Renda Fixa manual; não estima rendimento) | ✅ existe (T-091c/d, fatia c1) |
| **market-data-core** | Core | MarketData | Universo do `/quote/list` por dia de pregão em `market_daily` + catálogo `market_tickers` + Ibovespa em `index_daily` (calendário de pregões, T-125b1) + lock `job_locks` (coleta `ensureMarketData`; brapi injetada) + backfill de 15 dias com orçamento (`brapi_usage`, `market_backfill_attempts`, T-125b2) | ✅ existe (T-125a) |
| **subscription-core** | Core | Subscriptions | Datas, ativação idempotente, gating + provider AbacatePay | ✅ existe (T-103) |
| **insights-core** | Core | Insights | Benchmarks CDI/Ibovespa | ✅ existe (T-099c) |
| **bank-import-core** | Core | BankImport | Parser OFX, dedupe por `external_id` | ✅ existe (T-099c) |
| **pluggy-core** | Integration | BankImport | Client HTTP da Pluggy (Open Finance): auth 2h, contas, transações por cursor | ✅ existe (T-087) |

## Categorias

- **Frontend** — aplicação web voltada ao usuário.
- **Backend** — a API HTTP. Só aqui existe Express, sessão, `req`/`res`.
- **Core** — lógica de negócio dona de um domínio. A maioria é pura, mas um core **pode** ter
  persistência quando ele é o dono daquele dado (`subscription-core`, `savings-core` e
  `portfolio-core` falam com `db`). "Core" significa *dono das regras/dados do domínio*, não
  *nunca faz I/O*.
- **Integration** — cliente de serviço de terceiro (brapi, Pluggy). Traduz o mundo externo em
  tipos nossos e devolve. **Só vira package quando mais de um módulo o consome** — integração
  de um módulo só vive como provider dentro do core dele (ver regra 3).
- **Infrastructure** — banco e afins, sem regra de negócio.
- **Tool** — utilitários de desenvolvimento e operação.

## Regras de dependência

1. **Core não depende de Frontend/Backend.** Nenhum `*-core` importa `express`, `req`, `res`
   ou qualquer coisa de `rest-api`/`web`. Um core que precisa reportar erro lança um erro
   tipado; quem traduz para status HTTP é a rota.
2. **Client de terceiro não toca `db`.** Busca, valida o envelope e devolve; quem persiste é o
   core de domínio. Vale tanto para package de Integração quanto para provider dentro de um
   core — lá a regra é fronteira de *pasta*, não de package.
3. **Integração de um módulo só nasce como provider dentro do core dele**, em
   `src/providers/<nome>/`; vira package de Integração quando um segundo módulo passar a
   consumi-la.

   > `pluggy-core` (T-087) é a exceção deliberada: nasceu package porque era a decisão
   > registrada no roadmap do módulo BankImport, e porque há um segundo consumidor previsto
   > (endpoint `investments`, para reconciliar posição B3 no Portfolio). Não use como
   > precedente para integração nova de um módulo só.

   > `cognito-core` (T-106) é package, e não `auth-core/src/providers/cognito/`,
   > por um motivo diferente do `pluggy-core`: a regra 2 diz que client de
   > terceiro **não toca `db`**, e o `auth-core` existe justamente para tocar o
   > banco (é o dono de `users`). Provider dentro dele colocaria o `fetch` da AWS
   > e o SQL do espelho no mesmo package — a fronteira que mais importa aqui, com
   > senha e token de um lado e `user_id` do outro, ficaria sendo só disciplina de
   > pasta. Fora isso, o `rest-api` precisa dos dois **lado a lado** na mesma
   > rota, o que já é o formato de "dois módulos se cruzam na rota".

   > `brapi-core` é package porque Portfolio **e** Insights o consomem. A AbacatePay virou
   > `subscription-core/src/providers/abacatepay/` (T-103) porque só existe por causa da
   > assinatura — Pix é forma de cobrar, não domínio. Enquanto era package irmão, "quem
   > orquestra o provedor" não tinha dono e a orquestração se espalhou por quatro rotas.
4. **Backend depende de Core e Integration**, e é o único lugar onde dois módulos se cruzam.
5. **`shared` é types-only** e não depende de nada. **`db` é standalone** — não importa nenhum core.
6. **Core não depende de outro core de módulo diferente.** Transversais (`validation-core`,
   `db`, `shared`) são exceção.

   > **Sem violações conhecidas (T-121).** `auth-core → portfolio-core` e `insights-core → portfolio-core`, herdadas da
   > extração (T-099c), foram desfeitas: a rota de auth cria a carteira padrão e o retorno da carteira para
   > `/api/benchmarks` passou para o `portfolio-core` (cotação injetada), com a rota costurando os dois cores.
   > Core novo que precise de dado de outro módulo recebe-o por parâmetro ou deixa a rota orquestrar.

   > **Dois cores no MESMO módulo** (`portfolio-core` + `operations-core`, T-104) não caem
   > nesta regra, que fala de módulos diferentes — e mesmo assim nenhum dos dois importa o
   > outro: `operations-core` tem o CRUD, `portfolio-core` tem a regra, e quem os costura
   > é a rota. Nasceu como divisão **de migração**, com prazo. O prazo venceu na fatia 2/2
   > da T-104 — os dois estão no formato-alvo e o barrel do `portfolio-core` não carrega
   > mais o `db` singleton —, e a fusão foi **decidida mas não executada** naquela PR
   > (motivo em `packages/portfolio-core/CLAUDE.md` → "Fusão com `operations-core`").
   > Até ela sair, não acrescente outro core dono de `operations`/`wallets` ao módulo, e
   > não abra um segundo core sobre as mesmas tabelas sem esse tipo de prazo.

   > **Contraexemplo da mesma T-104**: o CRUD de `expense_entries` **não** virou um
   > `expense-entries-core`. O `expenses-core` já é dono daquela tabela (a ocorrência de
   > recorrência é uma linha dela) e já está no formato-alvo, então não havia o prazo de
   > migração que justificou o `operations-core`. Um package separado deixaria duas funções
   > escrevendo na mesma tabela em packages diferentes — que é o acoplamento que a regra 6
   > existe para evitar. Precedente direto: `income-core` guarda `income_sources` **e**
   > `income_entries` juntos (T-110d).

### Nota sobre helpers duplicados server ↔ web

`normalizeCategory` e o cálculo de saldo livre existem em duas cópias porque `shared` é
types-only e o `web` não consome packages de backend. **Extrair para um core não muda isso** —
mesmo um core transversal e sem I/O como `validation-core` (T-099a) roda em Node via `require()`,
o navegador não vai consumi-lo. A regra continua valendo: **as duas cópias mudam juntas** — a
extração só colapsou as cópias do lado backend (`db` e `server` agora compartilham
`validation-core`), não a do `web`. Se um dia isso incomodar, a saída seria expor a função em
runtime também para o bundle do web — não é o caso hoje.

## Onde colocar este código?

1. **É regra de negócio de um domínio (com ou sem banco)?** → `*-core` do módulo dono.
2. **Chama uma API externa (brapi, AbacatePay, Pluggy)?** → `src/providers/<nome>/` do core do
   módulo que a usa; package de Integração só se **dois ou mais** módulos a consumirem.
3. **É rota HTTP, middleware ou validação de request?** → `rest-api`.
4. **É SQL de schema, migração ou o client?** → `db`.
5. **É tipo compartilhado entre server e web?** → `shared` (só tipos).
6. **É componente, página ou hook React?** → `web`.
7. **É script ou job disparado por fora?** → `cli`.

**Qual módulo?** Consulte [`MODULES.md`](./MODULES.md) e escolha o dono da entidade primária.

## Convenções de package

- Cada package tem seu próprio `CLAUDE.md` com as invariantes do domínio — é o que os agentes
  leem antes de mexer ali. Ele substitui o arquivo equivalente em `docs/decisions/`.
- **ESLint e Prettier são configurados só na raiz** (`eslint.config.mjs`, `.prettierrc`) e
  rodam pelos scripts da raiz (`pnpm lint`, `pnpm format`). Package **não** tem config nem
  script próprio de lint/format: um package novo já nasce coberto, sem ninguém precisar
  lembrar de criar o arquivo. Regras específicas de um package (React no `web`, por exemplo)
  entram como bloco com `files:` na config da raiz. Foi assim que os onze `*-core` ficaram
  fora do ESLint durante o Ciclo 19 inteiro (T-102).
- Cada core publica `main: dist/index.js` + `types: dist/index.d.ts` — é o que o `rest-api`
  **compilado** precisa em produção, já que o `require()` emitido no `dist` do `rest-api` não
  entende `.ts`. Em dev e teste, porém, a resolução tem que ir para o CÓDIGO-FONTE, nunca para o
  `dist` (que pode não existir ou estar desatualizado): os `paths` do `tsconfig.json` cobrem
  `tsc`/`tsx watch`, e cada `vitest.config.ts` que consome um core precisa do alias explícito
  correspondente em `resolve.alias` (ex.: `'@vetor-wallet/db': path.resolve(__dirname,
  '../db/src/index.ts')`) — sem ele o Vitest cai no `main` do package.json e a suíte passa a
  validar um build antigo (falso verde).

## Formato de package (alvo)

O `subscription-core` (T-103) é o **piloto** do formato para o qual todos os `*-core` vão
migrar. Package novo já nasce assim; os antigos migram um por vez, em tarefas próprias.

- **Uma função exportada por arquivo**, nome do arquivo = nome da função. `src/index.ts` é um
  barrel de exports nomeados explícitos, nada mais. Tipo de linha do banco fica junto do mapper
  que o projeta (`Plan.ts` = `PlanRow` + `toPlan`).
- **`db` chega injetado.** Nenhum core importa o singleton `db`; as funções com I/O recebem
  `db: Db` (tipo de `@vetor-wallet/db`) no objeto de argumentos, e quem passa é a rota, o job ou
  o teste. É o que permite testar com `{ execute: jest.fn(), batch: jest.fn() }`, sem banco
  temporário e sem `DATABASE_URL` antes de um `await import()` dinâmico.
- **Teste fora do `src/`**, em `tests/unit/tests/*.test.ts`, **um por arquivo de `src/`**,
  importando por path alias (`import { x } from 'src/x'`). Bordas (`db`, `fetch`) são mockadas;
  funções do próprio package, **nunca** — mockar o vizinho faz o teste provar a chamada em vez
  da regra.
- **Cobertura 100%** em statements/branches/functions/lines, com `src/index.ts` fora da conta.
- **Snapshot no SQL** das queries: elas são o contrato com o banco, e um `WHERE` alterado em
  silêncio é o que mais passa despercebido em review.
- **Stryker (mutation testing) sob demanda** — `pnpm --filter <pkg> mutation`, fora do
  `pnpm test` e do CI de PR.

### Estado da migração de formato

> **Runner: Jest é o padrão** (decisão do humano, 2026-09-20). A T-110a tinha
> adotado Vitest com teste ao lado, seguindo os dois packages anteriores; o
> humano reverteu na T-110b e o `savings-core` virou o molde: Jest,
> `tests/unit/tests/`, `coverageThreshold` em 100%. Os cores que ainda vão
> migrar seguem este molde, e `pluggy-core`/`cognito-core` ficam como estão
> até terem tarefa própria — converter runner sem mexer no código não paga a PR.

| Package | Formato | Runner |
|---|---|---|
| `subscription-core` | ✅ alvo | Jest + Stryker |
| `validation-core` | ✅ alvo (T-104a) | Jest |
| `pluggy-core` | ✅ alvo, exceto runner (T-087) | Vitest, teste ao lado (segue `brapi-core`) |
| `cognito-core` | ✅ alvo, exceto runner (T-106) | Vitest, teste ao lado, cobertura 100% |
| `savings-core` | ✅ alvo completo (T-110a/b) — **primeiro com `db` injetado** | Jest, `tests/unit/tests/`, cobertura 100% por `coverageThreshold` |
| `expenses-core` | ✅ alvo completo (T-110c) — inclui a exceção `TransactionalDb` | Jest, cobertura 100%; 1 teste com client real (prova rollback) |
| `income-core` | ✅ nasceu no formato-alvo (T-110d) | Jest, cobertura 100% |
| `operations-core` | ✅ nasceu no formato-alvo (T-104) | Jest, cobertura 100% |
| `alerts-core` | ✅ nasceu no formato-alvo (T-104) | Jest, cobertura 100% |
| `fixed-income-core` | ✅ nasceu no formato-alvo (T-091c/d) — já com `query: Query` injetado (convenção da T-113), não `db` | Jest, cobertura 100% |
| `market-data-core` | ✅ nasceu no formato-alvo (T-125a) — `query: Query` injetado e as buscas na brapi injetadas (`deps`) | Jest, cobertura 100%; 1 teste com SQLite real (prova o `WHERE` do upsert e o `rowCount` do lock) |
| `portfolio-core` | ✅ alvo completo (T-104, fatias 1/2 e 2/2) — posição, carteira única, série histórica e snapshots; `db` injetado inclusive no `catchUpIfNeeded` do boot | Jest, cobertura 100% |
| demais `*-core`, `db` | arquivo-balaio, `db` importado, teste em `src/**/*.test.ts` | Vitest |

> `validation-core` foi o segundo package migrado e o **calibre** do formato:
> puro, sem I/O, sem `db` para injetar — escolhido de propósito para descobrir
> cedo e barato o que do padrão do `subscription-core` só faz sentido por
> causa de `db`/provider HTTP. Achado: `db` injetado, `setupTests.ts` e
> `moduleNameMapper` de workspace package não se aplicam a um core sem
> dependência nem estado global; Stryker não entrou nesta migração (fora do
> escopo da T-104a). Ver `packages/validation-core/CLAUDE.md` → "Onde este
> package DIVERGE do piloto".

Enquanto um package não migrou, valem as regras antigas: teste ao lado do código
(`src/**/*.test.ts`) e teste que toca banco define `DATABASE_URL` **antes** do
`await import('@vetor-wallet/db')` — o client lê o env no top-level do módulo.
