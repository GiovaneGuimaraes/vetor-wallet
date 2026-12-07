# CLAUDE.md — vetor-wallet-cli

Instruções específicas do package `cli/`. Leia em conjunto com o `CLAUDE.md` da raiz.

---

## Responsabilidade

CLIs de coleta e manutenção de dados, sem dependência do Express. Cada script é uma função exportada por um package `*-core` envelopada num entry point mínimo — estruturada para virar um handler Lambda fino no futuro.

---

## Estrutura

```
cli/
├── src/
│   ├── pluggyCli.ts       # plumbing dos jobs Pluggy (argv/env, máscara)
│   ├── pluggyLink.ts      # registra/remove um item da Pluggy p/ um usuário (T-089a)
│   ├── pluggySync.ts      # sincronização Open Finance via Pluggy (T-087/T-089a)
│   ├── pluggyInvestments.ts # diagnóstico de /investments: só contagem por tipo (T-091d)
│   ├── grantAdmin.ts      # concede a role admin a um e-mail
│   └── marketCollect.ts   # coleta de dados de mercado do dia (T-125a; sem token)
├── .env.example           # DATABASE_URL, BRAPI_TOKEN, PLUGGY_*
├── package.json           # vetor-wallet-cli; scripts: pluggy:link, pluggy:sync,
│                          # pluggy:investments, roles:grant-admin, market:collect
└── tsconfig.json          # path aliases para os packages consumidos
```

---

## Como rodar

```bash
# 1. Criar o .env (necessário apenas na primeira vez)
cp packages/cli/.env.example packages/cli/.env

# 2. Rodar um job (a partir da raiz do workspace)
pnpm --filter vetor-wallet-cli pluggy:sync --dry-run
```

### Dados de mercado (T-125a)

```bash
pnpm --filter vetor-wallet-cli market:collect [--no-backfill] [--budget=N]
```

**Backfill (T-125b2)**: com `BRAPI_TOKEN`, depois de hoje e do índice preenche
os últimos 15 dias de `market_daily` (tickers em carteira sempre — via
`resolveActiveTickers`, por isso o `portfolio-core` virou dependência; o universo
por liquidez, dentro do orçamento `MARKET_BACKFILL_*`). `--no-backfill` só faz
hoje + índice; `--budget=N` sobrescreve o orçamento do universo NESTA execução (o
diário e o teto mensal continuam valendo). O relatório traz `backfill` com
requisições por tipo, pendentes e orçamento restante. Regras no
`packages/market-data-core/CLAUDE.md`.

Roda `ensureMarketData` (`market-data-core`) no `DATABASE_URL` e imprime o
relatório JSON. `/quote/list` e `/quote/PETR4` vão sem token (não gastam cota).
**Com `BRAPI_TOKEN`** (T-125b1) também grava o Ibovespa em `index_daily`: 1
requisição `^BVSP?range=1mo` pela fila global, prioridade `backfill`, no máximo
1 por dia (o core decide — `index.reason: 'up-to-date'` quando pula); sem token o
índice sai `skipped/no-token`. `requestsWithToken` no relatório conta o que gastou
cota. Rodar 2× é seguro: o dia já definitivo não é reescrito, e o lock em
`job_locks` impede duas coletas ao mesmo tempo, inclusive com a API. Sai com 1
só em `status: 'failed'`; `skipped` (lock ocupado, relógio fora ou atrasado) e
falha só do índice saem 0.

### Pluggy: primeiro vincular o item, depois sincronizar (T-089a)

Desde a T-089a o `pluggy:sync` **não lê mais `PLUGGY_ITEM_ID`**: as conexões
vivem na tabela `pluggy_items`, por usuário. As rotas e o botão do app (fases (b)
e (c) da T-089) **não existem ainda**, então **hoje o único caminho para criar a
linha é o `pluggy:link`** — sem ele, o `pluggy:sync` responde "nenhuma conexão
registrada" e sai com código 1.

```bash
# 1. Vincular o item ao usuário — uma vez por instituição conectada.
#    Sem argumento, usa PLUGGY_ITEM_ID do .env (bootstrap de quem vem da T-087).
pnpm --filter vetor-wallet-cli pluggy:link
pnpm --filter vetor-wallet-cli pluggy:link <itemId> --connector-id=200 --connector-name=MeuPluggy
pnpm --filter vetor-wallet-cli pluggy:link <itemId> --email=voce@exemplo.com

# Conferir o que está vinculado (o comando sempre lista ao final) / remover:
pnpm --filter vetor-wallet-cli pluggy:link <itemId> --remove

# 2. Sincronizar TODOS os items do usuário — sempre com --dry-run primeiro
pnpm --filter vetor-wallet-cli pluggy:sync --dry-run
pnpm --filter vetor-wallet-cli pluggy:sync            # janela default: 30 dias
pnpm --filter vetor-wallet-cli pluggy:sync 2026-07-01 # a partir desta data
```

Rodar o `pluggy:link` de novo com o mesmo item é seguro: o upsert atualiza a
linha existente (reconexão preserva o `itemId`). Item que já é de **outro**
usuário é recusado com `ITEM_ALREADY_LINKED`, sem dizer de quem é.

**Não há migração automática a partir do `.env`.** Vincular é ato explícito,
feito uma vez — um job que criasse a linha sozinho a partir de env presente em
runtime transformaria configuração de máquina em dado de usuário.

**O `itemId` nunca é impresso inteiro** (`maskItemId`, 8 primeiros caracteres): é
credencial portadora e saída de terminal acaba em print, issue e PR.

Um usuário com N items sincroniza os N; falha em um item (ou em uma conta) **não
aborta** os outros — o relatório mostra cada falha e o processo sai não-zero no
final.

O relatório conta `interna(s)` desde a T-088: transferência entre contas suas,
pagamento de fatura e aplicação/resgate **não** viram despesa nem renda. Não é
erro nem transação sumida — o resumo explica a contagem quando ela é maior que
zero, porque uma linha que o humano VÊ no extrato e não acha no app é
exatamente o tipo de silêncio que ele não teria como conferir.

`--dry-run` lista o que faria e **não grava nada** (a garantia vive em
`importPluggyTransactions`, no `bank-import-core`, não num `if` daqui). Rodar de
novo é seguro: o dedupe por `external_id` (T-084) faz a segunda passagem reportar
duplicatas em vez de duplicar lançamento. Saída não-zero = alguma conta falhou.

Este job sai por `process.exitCode`, **não** por `process.exit()`: ele mantém
sockets HTTPS abertos e derrubar o processo com handles de rede vivos aborta o
Node no Windows (`UV_HANDLE_CLOSING`, exit 127 — visto de verdade em smoke test).

### Pluggy: diagnóstico de investimentos (T-091d, fatia d1)

```bash
pnpm --filter vetor-wallet-cli pluggy:investments
pnpm --filter vetor-wallet-cli pluggy:investments --email=voce@exemplo.com
```

Para cada item do usuário, chama `GET /investments` da Pluggy e imprime **só
estrutura**: quantos investimentos e a contagem por `type` (`FIXED_INCOME: 3,
EQUITY: 2`…). Existe para o humano ver a forma real do dado antes de a fatia d2
decidir o mapeamento para o `fixed-income-core`.

- **Nunca imprime** nome de ativo, valor, instituição, código do papel nem id de
  investimento — a contagem vem de `summarizePluggyInvestments` (pluggy-core),
  com teste garantindo que nada disso sai. O `itemId` sai mascarado. Mesmo assim,
  confira antes de colar a saída em `BACKLOG.md`, PR ou issue: o repo é público.
- **Nunca grava nada** (não existe escrita de investimento ainda). `--dry-run` é
  aceito só por consistência com os outros comandos e é só informativo.
- Falha em um item não aborta os outros; saída não-zero se algum falhou ou se o
  usuário não tem item vinculado. Sai por `process.exitCode`, como o `pluggy:sync`.

---

## Variáveis de ambiente

| Variável | Exemplo | Obrigatório |
|---|---|---|
| `DATABASE_URL` | `file:../rest-api/data/wallet.db` | **Sim** |
| `BRAPI_TOKEN` | — | Não (limite maior com token; índice e backfill do `market:collect` só com ele) |
| `MARKET_BACKFILL_RUN_BUDGET` / `_DAILY_BUDGET` / `_MONTHLY_CAP` | `40` / `100` / `3000` | Não — orçamento de cota do backfill (T-125b2) |
| `PLUGGY_CLIENT_ID` | — | Só para `pluggy:sync` / `pluggy:investments` |
| `PLUGGY_CLIENT_SECRET` | — | Só para `pluggy:sync` / `pluggy:investments` |
| `PLUGGY_ITEM_ID` | — | Não — só bootstrap do `pluggy:link` (T-089a) |
| `PLUGGY_USER_EMAIL` | `voce@exemplo.com` | Default do `--email=` nos jobs Pluggy |
| `PLUGGY_API_URL` | `https://api.pluggy.ai` | Não (default) |

**Credenciais nunca entram no repositório**: no diff vai só o `.env.example` com
os nomes e valores vazios; quem preenche o `.env` (git-ignored) é o humano. Nada
de `apiKey`/`clientSecret` em log ou mensagem de erro — ver
`packages/pluggy-core/CLAUDE.md`.

`PLUGGY_USER_EMAIL` existe porque toda tabela de dados filtra por `user_id` e um
job não tem sessão HTTP: é o e-mail do usuário do app sobre o qual o comando age,
resolvido em `users.id` via `findUserByEmail`. Desde a T-089a ele é o **default
do CLI** — `--email=` no comando ganha dele —, e não mais "o usuário dono de
tudo": com items por usuário, quem manda é a linha em `pluggy_items`. A
invariante que **não** mudou: **sem default silencioso** — sem `--email=` nem
env, ou com e-mail inexistente, o comando falha; nunca escolhemos um usuário por
conta própria.

`PLUGGY_ITEM_ID` **não é lido pelo `pluggy:sync`** (T-089a). Sobrou como
conveniência de bootstrap do `pluggy:link`, que o usa quando nenhum `itemId` vem
por argumento.

`DATABASE_URL` é relativo ao diretório onde o script roda (`packages/cli/`), então `../rest-api/data/wallet.db` aponta corretamente para o banco da API. Para Turso: `libsql://seu-db.turso.io?authToken=...`.

> **Atenção (T-100)**: o package se chamava `server` até 2026-08-09. Um `.env` local
> antigo com `file:../server/data/wallet.db` **não dá erro** — o libsql cria um banco
> novo e vazio nesse caminho, e o job roda "com sucesso" sobre nada. Se o job parecer
> não enxergar seus dados, confira esta variável primeiro.

---

## Imports e path aliases

O `tsconfig.json` do CLI aponta cada package consumido para o **código-fonte**, não
para o `dist/`: `@vetor-wallet/{shared,db,validation-core,auth-core,insights-core,
bank-import-core,pluggy-core}` e, como transitivos de `auth-core`/`insights-core`,
`@vetor-wallet/{portfolio-core,brapi-core,query}` (`query` desde a T-114: o
`auth-core` chama `createSqliteQuery`).
Os transitivos existem de propósito — sem eles o `tsx` cairia na resolução do Node e
exigiria o `dist` desses cores já construído, e um job de CLI não pode depender de
`pnpm build` ter rodado antes.

O CLI **não** tem alias para dentro da API (o `@vetor-wallet/server/*` saiu na T-099c,
quando `services/` deixou de existir). Ele importa dos cores:

```typescript
import { initDb } from '@vetor-wallet/db';
import { syncPluggyItems } from '@vetor-wallet/bank-import-core';
```

**Não adicione lógica de negócio diretamente nos arquivos de `cli/src/`** — ela pertence ao `*-core` do domínio. O CLI só chama `initDb()`, invoca o job e loga o resultado.

---

## Adicionando um novo CLI

1. Criar `cli/src/<nome>.ts` — chama `initDb()` + função do serviço + loga + `process.exit`.
2. Adicionar script em `cli/package.json`: `"<nome>": "tsx src/<nome>.ts"`.
3. A lógica de negócio fica no `*-core` do domínio, com seus testes.

---

## TODO futuro

Quando o deploy em AWS Lambda + EventBridge for feito, cada `cli/src/*.ts` vira um handler:

```typescript
// lambda/pluggySync.ts (exemplo)
import { db, initDb } from '@vetor-wallet/db';
import { syncPluggyItems } from '@vetor-wallet/bank-import-core';

export const handler = async (event: { userId: number }) => {
  await initDb();
  return syncPluggyItems({ db, userId: event.userId, deps });
};
```

A migração exige um banco que o Lambda alcance pela rede — o arquivo SQLite local não serve.
Desde 2026-09-14 o destino decidido é **Aurora Serverless v2 + Postgres**
(`docs/multi-agent/plano-migracao-aws.md`), não mais Turso.

O job de insights horários era o exemplo canônico desta seção até a **T-109a** (2026-09-20),
quando foi removido justamente para renascer aqui como Lambda + EventBridge, em vez de
envelhecer como cron de máquina.
