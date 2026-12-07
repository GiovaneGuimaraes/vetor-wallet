import { db } from './client';
import {
  dropGoalsSchema,
  normalizeExistingCategories,
  seedPlans,
  widenBrapiUsageKinds,
} from './migrations';
import { cleanupExpiredSessions } from './sessionStore';

export async function initDb() {
  await db.batch(
    [
      {
        sql: `CREATE TABLE IF NOT EXISTS users (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          email TEXT NOT NULL UNIQUE,
          password_hash TEXT NOT NULL,
          created_at TEXT NOT NULL DEFAULT (datetime('now'))
        )`,
        args: [],
      },
      {
        sql: `CREATE TABLE IF NOT EXISTS operations (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          ticker TEXT NOT NULL,
          type TEXT NOT NULL CHECK(type IN ('BUY', 'SELL')),
          quantity REAL NOT NULL,
          price REAL NOT NULL,
          date TEXT NOT NULL,
          created_at TEXT NOT NULL DEFAULT (datetime('now'))
        )`,
        args: [],
      },
      {
        sql: `CREATE TABLE IF NOT EXISTS alert_rules (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          ticker TEXT NOT NULL,
          type TEXT NOT NULL CHECK(type IN ('PRICE_ABOVE','PRICE_BELOW','CHANGE_PCT','ALLOCATION_PCT')),
          threshold REAL NOT NULL,
          active INTEGER NOT NULL DEFAULT 1,
          created_at TEXT NOT NULL DEFAULT (datetime('now'))
        )`,
        args: [],
      },
    ],
    'write'
  );

  await db.execute(`
    CREATE TABLE IF NOT EXISTS quote_snapshots (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      ticker      TEXT    NOT NULL,
      price       REAL    NOT NULL,
      captured_at TEXT    NOT NULL DEFAULT (datetime('now'))
    )
  `);

  // Expression-based unique constraints must be separate indexes in SQLite
  await db.execute(
    `CREATE UNIQUE INDEX IF NOT EXISTS idx_snapshots_unique_day
     ON quote_snapshots(ticker, date(captured_at))`
  );

  await db.execute(
    `CREATE INDEX IF NOT EXISTS idx_snapshots_ticker_time
     ON quote_snapshots(ticker, captured_at)`
  );

  await db.execute(`
    CREATE TABLE IF NOT EXISTS hourly_quote_insights (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      ticker      TEXT    NOT NULL,
      quote_date  TEXT    NOT NULL,
      hour        INTEGER NOT NULL CHECK(hour BETWEEN 0 AND 23),
      price       REAL    NOT NULL,
      captured_at TEXT    NOT NULL DEFAULT (datetime('now'))
    )
  `);

  await db.execute(
    `CREATE UNIQUE INDEX IF NOT EXISTS idx_hourly_insights_unique
     ON hourly_quote_insights(ticker, quote_date, hour)`
  );

  await db.execute(
    `CREATE INDEX IF NOT EXISTS idx_hourly_insights_ticker_date
     ON hourly_quote_insights(ticker, quote_date)`
  );

  await db.execute(`
    CREATE TABLE IF NOT EXISTS wallets (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id     INTEGER NOT NULL REFERENCES users(id),
      name        TEXT    NOT NULL,
      description TEXT    NOT NULL DEFAULT '',
      color       TEXT    NOT NULL DEFAULT '#e3d5b8',
      created_at  TEXT    NOT NULL DEFAULT (datetime('now'))
    )
  `);

  await db.execute(`
    CREATE TABLE IF NOT EXISTS income_sources (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id    INTEGER NOT NULL REFERENCES users(id),
      name       TEXT    NOT NULL,
      type       TEXT    NOT NULL DEFAULT 'OUTRO' CHECK(type IN ('SALARIO', 'FREELA', 'OUTRO')),
      amount     REAL    NOT NULL,
      created_at TEXT    NOT NULL DEFAULT (datetime('now'))
    )
  `);

  // T-036: renda avulsa datada (freela pontual, venda, bônus) — espelho de
  // expense_entries para o layer Renda. Distinta de income_sources, que é um
  // item fixo mensal sem data e vale para todo mês exibido.
  await db.execute(`
    CREATE TABLE IF NOT EXISTS income_entries (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id     INTEGER NOT NULL REFERENCES users(id),
      description TEXT    NOT NULL,
      amount      REAL    NOT NULL,
      date        TEXT    NOT NULL,
      created_at  TEXT    NOT NULL DEFAULT (datetime('now'))
    )
  `);

  await db.execute(
    'CREATE INDEX IF NOT EXISTS idx_income_entries_user_date ON income_entries(user_id, date)'
  );

  await db.execute(`
    CREATE TABLE IF NOT EXISTS fixed_expenses (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id    INTEGER NOT NULL REFERENCES users(id),
      name       TEXT    NOT NULL,
      category   TEXT    NOT NULL DEFAULT '',
      amount     REAL    NOT NULL,
      created_at TEXT    NOT NULL DEFAULT (datetime('now'))
    )
  `);

  await db.execute(`
    CREATE TABLE IF NOT EXISTS expense_entries (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id     INTEGER NOT NULL REFERENCES users(id),
      description TEXT    NOT NULL,
      category    TEXT    NOT NULL DEFAULT '',
      amount      REAL    NOT NULL,
      date        TEXT    NOT NULL,
      created_at  TEXT    NOT NULL DEFAULT (datetime('now'))
    )
  `);

  await db.execute(
    'CREATE INDEX IF NOT EXISTS idx_expense_entries_user_date ON expense_entries(user_id, date)'
  );

  // T-035: template de despesa variável que se repete todo mês. Só o template
  // vive aqui; as ocorrências são `expense_entries` normais (editáveis/
  // excluíveis individualmente) materializadas sob demanda — ver
  // services/recurringExpenses.ts.
  await db.execute(`
    CREATE TABLE IF NOT EXISTS recurring_expenses (
      id           INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id      INTEGER NOT NULL REFERENCES users(id),
      description  TEXT    NOT NULL,
      category     TEXT    NOT NULL DEFAULT '',
      amount       REAL    NOT NULL,
      day_of_month INTEGER NOT NULL CHECK(day_of_month BETWEEN 1 AND 31),
      start_month  TEXT    NOT NULL,
      active       INTEGER NOT NULL DEFAULT 1,
      ended_at     TEXT,
      created_at   TEXT    NOT NULL DEFAULT (datetime('now'))
    )
  `);

  await db.execute(
    `CREATE INDEX IF NOT EXISTS idx_recurring_expenses_user_active
     ON recurring_expenses(user_id, active)`
  );

  // Livro-razão de "meses já gerados" de cada recorrência (T-035). É ele — e não
  // a existência da ocorrência em expense_entries — que torna a materialização
  // idempotente: a linha SOBREVIVE ao delete da ocorrência, então excluir um
  // lançamento gerado não o recria no próximo GET do mês.
  await db.execute(`
    CREATE TABLE IF NOT EXISTS recurring_expense_months (
      id           INTEGER PRIMARY KEY AUTOINCREMENT,
      recurring_id INTEGER NOT NULL REFERENCES recurring_expenses(id),
      month        TEXT    NOT NULL,
      created_at   TEXT    NOT NULL DEFAULT (datetime('now'))
    )
  `);

  // A chave única por (recorrência × mês) é o que segura a corrida de dois GETs
  // simultâneos do mesmo mês: o INSERT OR IGNORE de um deles afeta 0 linhas e
  // só o vencedor insere a ocorrência.
  await db.execute(
    `CREATE UNIQUE INDEX IF NOT EXISTS idx_recurring_expense_months_unique
     ON recurring_expense_months(recurring_id, month)`
  );

  await db.execute(`
    CREATE TABLE IF NOT EXISTS savings_entries (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id    INTEGER NOT NULL REFERENCES users(id),
      type       TEXT    NOT NULL CHECK(type IN ('DEPOSIT', 'WITHDRAW', 'YIELD')),
      amount     REAL    NOT NULL,
      date       TEXT    NOT NULL,
      note       TEXT    NOT NULL DEFAULT '',
      created_at TEXT    NOT NULL DEFAULT (datetime('now'))
    )
  `);

  await db.execute(`
    CREATE TABLE IF NOT EXISTS category_budgets (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id    INTEGER NOT NULL REFERENCES users(id),
      category   TEXT    NOT NULL,
      amount     REAL    NOT NULL,
      created_at TEXT    NOT NULL DEFAULT (datetime('now'))
    )
  `);

  // Expression-based unique constraint: um orçamento por categoria por usuário
  await db.execute(
    `CREATE UNIQUE INDEX IF NOT EXISTS idx_category_budgets_user_category
     ON category_budgets(user_id, category)`
  );

  // ── Renda Fixa manual (T-091c/d, fatia c1) ────────────────────────────────
  //
  // Uma linha por POSIÇÃO (CDB, caixinha, Tesouro…), não por lançamento — é
  // isso que a separa de `savings_entries`, que é livro-razão. Dona:
  // `@vetor-wallet/fixed-income-core`.
  //
  // O valor exibido é `current_value ?? invested_amount`: saldo informado pelo
  // usuário numa data, ou o valor aplicado. `rate_type`/`rate` são só
  // informativos — o app NÃO estima rendimento (decisão do humano).
  //
  // `kind` e `rate_type` mudam junto com `FIXED_INCOME_KINDS`/
  // `FIXED_INCOME_RATE_TYPES` do core e com o ENUM do `postgresdb`. O par
  // `current_value`/`current_value_date` (os dois ou nenhum) e
  // `maturity_date >= invested_at` são validados na rota, não por CHECK: um
  // CHECK novo numa tabela existente exigiria rebuild no SQLite.
  await db.execute(`
    CREATE TABLE IF NOT EXISTS fixed_income_positions (
      id                 INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id            INTEGER NOT NULL REFERENCES users(id),
      name               TEXT    NOT NULL,
      kind               TEXT    NOT NULL CHECK(kind IN
                           ('CAIXINHA','CDB','LCI','LCA','TESOURO','DEBENTURE','CRI_CRA','OUTRO')),
      institution        TEXT    NOT NULL DEFAULT '',
      invested_amount    REAL    NOT NULL,
      invested_at        TEXT    NOT NULL,
      maturity_date      TEXT,
      rate_type          TEXT    NOT NULL CHECK(rate_type IN ('PRE','CDI','IPCA','SELIC')),
      rate               REAL    NOT NULL,
      current_value      REAL,
      current_value_date TEXT,
      created_at         TEXT    NOT NULL DEFAULT (datetime('now'))
    )
  `);

  await db.execute(
    `CREATE INDEX IF NOT EXISTS idx_fixed_income_positions_user
     ON fixed_income_positions(user_id, invested_at)`
  );

  // A tabela `goals` era criada aqui. Metas saiu do app na T-091b1 e o dado foi
  // apagado na T-091b2 (`dropGoalsSchema`, chamada no fim deste arquivo). O
  // CREATE precisava sair junto do DROP: `IF NOT EXISTS` + `initDb()` a cada boot
  // significa que deixá-lo aqui recriaria a tabela (vazia) no boot seguinte.

  // ── Billing / assinatura Pix (T-069) ──────────────────────────────────────
  //
  // ATENÇÃO — este é o ÚNICO layer do banco em que dinheiro é guardado em
  // CENTAVOS (INTEGER), e não em REAL como o resto do app (`amount`, `price`,
  // `target_amount`…). O motivo é externo: a API da AbacatePay transaciona
  // valores inteiros em centavos, e arredondar de/para REAL a cada cobrança
  // abriria espaço para divergência de 1 centavo entre o que o app registra e
  // o que o PSP cobrou. Em cobrança isso é reconciliação quebrada, então aqui
  // a representação segue a do provedor. Converter para reais é
  // responsabilidade da camada de apresentação.

  await db.execute(`
    CREATE TABLE IF NOT EXISTS plans (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      code        TEXT    NOT NULL,
      name        TEXT    NOT NULL,
      description TEXT    NOT NULL DEFAULT '',
      price_cents INTEGER NOT NULL,
      interval    TEXT    NOT NULL CHECK(interval IN ('monthly', 'yearly')),
      active      INTEGER NOT NULL DEFAULT 1,
      created_at  TEXT    NOT NULL DEFAULT (datetime('now'))
    )
  `);

  // `code` é a chave estável do plano (o id numérico é detalhe de storage):
  // é por ele que o seed é idempotente e que o front referencia o plano.
  await db.execute(`CREATE UNIQUE INDEX IF NOT EXISTS idx_plans_code ON plans(code)`);

  await db.execute(`
    CREATE TABLE IF NOT EXISTS subscriptions (
      id                 INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id            INTEGER NOT NULL REFERENCES users(id),
      plan_id            INTEGER NOT NULL REFERENCES plans(id),
      status             TEXT    NOT NULL DEFAULT 'pending'
                                 CHECK(status IN ('pending', 'active', 'expired', 'canceled')),
      current_period_end TEXT,
      created_at         TEXT    NOT NULL DEFAULT (datetime('now')),
      updated_at         TEXT    NOT NULL DEFAULT (datetime('now'))
    )
  `);

  // UMA assinatura por usuário — mesma decisão da carteira única (T-050).
  // Trocar de plano é UPDATE da linha existente (plan_id/status), nunca uma
  // segunda linha; sem isso "qual é o plano do usuário?" deixa de ter resposta
  // única e a leitura precisaria de regra de desempate.
  await db.execute(
    `CREATE UNIQUE INDEX IF NOT EXISTS idx_subscriptions_user ON subscriptions(user_id)`
  );

  await db.execute(`
    CREATE TABLE IF NOT EXISTS pix_charges (
      id                INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id           INTEGER NOT NULL REFERENCES users(id),
      plan_id           INTEGER NOT NULL REFERENCES plans(id),
      abacate_charge_id TEXT    NOT NULL,
      amount_cents      INTEGER NOT NULL,
      status            TEXT    NOT NULL DEFAULT 'PENDING'
                                CHECK(status IN ('PENDING', 'PAID', 'EXPIRED', 'CANCELLED', 'REFUNDED')),
      br_code           TEXT    NOT NULL DEFAULT '',
      br_code_base64    TEXT    NOT NULL DEFAULT '',
      expires_at        TEXT,
      paid_at           TEXT,
      created_at        TEXT    NOT NULL DEFAULT (datetime('now'))
    )
  `);

  // O id da cobrança no provedor é único do nosso lado também: é a chave que o
  // webhook usa para achar a linha a atualizar, e duplicá-la tornaria o
  // processamento ambíguo.
  await db.execute(
    `CREATE UNIQUE INDEX IF NOT EXISTS idx_pix_charges_abacate_id
     ON pix_charges(abacate_charge_id)`
  );

  // Leitura típica: "a cobrança PENDING mais recente deste usuário".
  await db.execute(
    `CREATE INDEX IF NOT EXISTS idx_pix_charges_user_status
     ON pix_charges(user_id, status, created_at)`
  );

  // Log de idempotência de webhook. Entra já nesta tarefa de propósito (schema
  // mora num arquivo só); quem passa a escrever nela é a T-070: o handler
  // insere o `event_id` e, se o UNIQUE recusar, o evento é reentrega e o
  // efeito colateral (ativar assinatura) NÃO é reaplicado.
  await db.execute(`
    CREATE TABLE IF NOT EXISTS billing_webhook_events (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      event_id    TEXT NOT NULL,
      event_type  TEXT NOT NULL DEFAULT '',
      charge_id   TEXT NOT NULL DEFAULT '',
      received_at TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `);

  await db.execute(
    `CREATE UNIQUE INDEX IF NOT EXISTS idx_billing_webhook_events_event
     ON billing_webhook_events(event_id)`
  );

  // ── Assinatura recorrente no cartão (T-124a) ──────────────────────────────
  //
  // Só o chão: tabelas e colunas sobre as quais a regra (T-124b1) e as rotas
  // (T-124b2) vão ser escritas. Nada aqui é lido nem escrito pelo app ainda.
  // Dono: `@vetor-wallet/subscription-core`.

  // Cliente na AbacatePay, um por usuário, criado só na assinatura (e-mail +
  // nome, sem CPF/celular — decisão do humano). Fica FORA de `users` porque
  // `users` pertence ao `auth-core` e um core não escreve em tabela de outro.
  // UNIQUE nos dois lados: um usuário tem um cliente, e um cliente do provedor
  // pertence a um usuário só (senão o portal de um mostraria o cartão do outro).
  await db.execute(`
    CREATE TABLE IF NOT EXISTS billing_customers (
      id                  INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id             INTEGER NOT NULL REFERENCES users(id),
      abacate_customer_id TEXT    NOT NULL,
      created_at          TEXT    NOT NULL DEFAULT (datetime('now'))
    )
  `);

  await db.execute(
    `CREATE UNIQUE INDEX IF NOT EXISTS idx_billing_customers_user
     ON billing_customers(user_id)`
  );

  await db.execute(
    `CREATE UNIQUE INDEX IF NOT EXISTS idx_billing_customers_abacate_id
     ON billing_customers(abacate_customer_id)`
  );

  // Checkout de assinatura no provedor: faz para o cartão o papel que
  // `pix_charges` faz para o Pix — o DONO vem desta linha, nunca do payload
  // do provedor. `abacate_checkout_id` (o `bill_…`) é NULL enquanto
  // `CREATING`: a linha nasce antes da chamada ao provedor, para que a trava
  // de checkout simultâneo abaixo valha já durante a criação.
  // `abacate_subscription_id` (o `subs_…`) só existe depois do pagamento.
  await db.execute(`
    CREATE TABLE IF NOT EXISTS subscription_checkouts (
      id                      INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id                 INTEGER NOT NULL REFERENCES users(id),
      plan_id                 INTEGER NOT NULL REFERENCES plans(id),
      abacate_checkout_id     TEXT,
      checkout_url            TEXT,
      status                  TEXT    NOT NULL DEFAULT 'CREATING'
                                      CHECK(status IN ('CREATING', 'OPEN', 'COMPLETED', 'SUPERSEDED', 'FAILED')),
      abacate_subscription_id TEXT,
      created_at              TEXT    NOT NULL DEFAULT (datetime('now')),
      completed_at            TEXT
    )
  `);

  // Único quando presente: vários checkouts em CREATING têm NULL e não colidem.
  await db.execute(
    `CREATE UNIQUE INDEX IF NOT EXISTS idx_subscription_checkouts_abacate_id
     ON subscription_checkouts(abacate_checkout_id) WHERE abacate_checkout_id IS NOT NULL`
  );

  // A trava contra dois checkouts simultâneos do mesmo usuário: no máximo UM
  // em CREATING/OPEN. Os terminais (COMPLETED/SUPERSEDED/FAILED) ficam fora do
  // índice e se acumulam como histórico. Mesmo molde de `idx_users_cognito_sub`.
  await db.execute(
    `CREATE UNIQUE INDEX IF NOT EXISTS idx_subscription_checkouts_user_open
     ON subscription_checkouts(user_id) WHERE status IN ('CREATING', 'OPEN')`
  );

  // ── Open Finance / Pluggy (T-089a) ────────────────────────────────────────
  //
  // Uma linha por CONEXÃO do usuário com uma instituição financeira (o "item"
  // da Pluggy). Antes desta tabela o `itemId` vivia em `PLUGGY_ITEM_ID` no
  // `.env` do `cli` — ou seja, uma instalação, um usuário. Aqui ele passa a ser
  // dado por usuário, que é o que permite o botão de conexão no app.
  //
  // `status` é o último estado conhecido do item na Pluggy (`UPDATED`,
  // `LOGIN_ERROR`, `OUTDATED`…). É cache informativo, não invariante: a Pluggy é
  // a fonte da verdade e quem sincroniza pode encontrar qualquer estado.
  await db.execute(`
    CREATE TABLE IF NOT EXISTS pluggy_items (
      id             INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id        INTEGER NOT NULL REFERENCES users(id),
      item_id        TEXT    NOT NULL,
      connector_id   INTEGER,
      connector_name TEXT,
      status         TEXT    NOT NULL DEFAULT 'UNKNOWN',
      created_at     TEXT    NOT NULL DEFAULT (datetime('now')),
      updated_at     TEXT    NOT NULL DEFAULT (datetime('now'))
    )
  `);

  // Unicidade GLOBAL de `item_id`, não `(user_id, item_id)`.
  //
  // O `itemId` é uma credencial portadora (quem o tem lê o extrato daquela
  // conexão), não um nome escolhido pelo usuário. Com unicidade por usuário, o
  // usuário B poderia registrar o `itemId` de A e passar a importar o extrato
  // bancário de A para dentro da própria conta — vazamento silencioso, sem
  // nenhuma violação de constraint para segurá-lo. Global torna esse caso um
  // erro de unicidade, que a camada de domínio traduz em erro tipado sem
  // revelar de quem é o item.
  //
  // O caso legítimo de "o mesmo item reaparece" é a RECONEXÃO do MESMO usuário:
  // aí o upsert por `item_id` atualiza conector/status da linha existente, e é
  // por isso que `linkPluggyItem` é idempotente sem SELECT prévio (TOCTOU).
  // Custo aceito: item que troca de dono só pode ser religado depois que o dono
  // antigo o remover.
  await db.execute(
    `CREATE UNIQUE INDEX IF NOT EXISTS idx_pluggy_items_item ON pluggy_items(item_id)`
  );

  // Leitura do job/rota: "os items deste usuário" (ordem estável por criação).
  await db.execute(
    `CREATE INDEX IF NOT EXISTS idx_pluggy_items_user ON pluggy_items(user_id, created_at)`
  );

  // Add user_id column to existing tables (idempotent — ignored if already present)
  for (const sql of [
    'ALTER TABLE operations ADD COLUMN user_id INTEGER REFERENCES users(id)',
    'ALTER TABLE alert_rules ADD COLUMN user_id INTEGER REFERENCES users(id)',
    'ALTER TABLE operations ADD COLUMN wallet_id INTEGER REFERENCES wallets(id)',
    "ALTER TABLE users ADD COLUMN roles TEXT NOT NULL DEFAULT '[]'",
    // T-024 adicionava aqui `savings_entries.goal_id` (vínculo do lançamento com
    // a meta). A T-091b2 removeu a coluna: um ALTER idempotente que roda a cada
    // boot **recriaria** o que `dropGoalsSchema` acabou de dropar, então a linha
    // tinha de sair daqui na mesma mudança que a migração.
    // T-035: origem de uma ocorrência materializada de recorrência mensal.
    // NULL = lançamento digitado à mão. O template nunca é apagado (encerrar
    // é `active = 0`), então a FK nunca bloqueia um delete.
    'ALTER TABLE expense_entries ADD COLUMN recurring_id INTEGER REFERENCES recurring_expenses(id)',
    // T-041: etiqueta de procedência que amarra as duas pernas de uma
    // transferência poupança → meta (mesmo uuid nas duas). É só rótulo para a
    // UI: nada é validado entre as pernas e o PATCH não aceita o campo — cada
    // perna segue editável/excluível sozinha. **Sobreviveu à remoção de Metas
    // (T-091b1/T-091b2) de propósito**: pares gravados antes dela continuam no
    // banco e a lista de `/poupanca` ainda os marca com o selo `⇄`. Nada novo
    // nasce com o campo preenchido.
    'ALTER TABLE savings_entries ADD COLUMN transfer_group TEXT',
    // T-084: identificador da transação no sistema de ORIGEM (FITID do OFX,
    // id da transação Pluggy). NULL = lançamento criado à mão pela UI — é a
    // esmagadora maioria das linhas, por isso o índice de unicidade abaixo é
    // PARCIAL. Sem NOT NULL/DEFAULT: a coluna é nullable por design (e
    // `ALTER TABLE ADD COLUMN` no SQLite exigiria default para NOT NULL).
    'ALTER TABLE income_entries ADD COLUMN external_id TEXT',
    'ALTER TABLE expense_entries ADD COLUMN external_id TEXT',
    // T-092: perfil do usuário — nome de exibição e telefone, ambos opcionais
    // (nullable por design; sem DEFAULT porque ADD COLUMN NOT NULL exigiria um).
    'ALTER TABLE users ADD COLUMN name TEXT',
    'ALTER TABLE users ADD COLUMN phone TEXT',
    // T-106: `sub` do usuário no user pool do AWS Cognito, que passou a ser a
    // ÚNICA fonte de identidade. Nullable de propósito e sem DEFAULT: as contas
    // que já existem nascem com NULL e ganham o `sub` no primeiro login pelo
    // Cognito (vínculo por e-mail normalizado — ver `auth-core`), que é o que
    // preserva os dados de quem já usava o app.
    //
    // `password_hash` continua na tabela e continua NOT NULL — a T-106 só
    // PAROU DE USÁ-LO no login. Dropar a coluna é migração destrutiva e vai em
    // tarefa própria, com confirmação do humano entre as etapas (regra de
    // `docs/multi-agent/README.md`). Espelho novo grava um sentinela que nenhum
    // bcrypt aceita (`COGNITO_MANAGED_PASSWORD_HASH`, em `auth-core`).
    'ALTER TABLE users ADD COLUMN cognito_sub TEXT',
    // T-091d, fatia d3a: vínculo manual↔Pluggy, ESCOLHIDO pelo usuário. É o
    // `id` do investimento na Pluggy que substitui esta posição manual na
    // exibição — só um ponteiro anotado sobre a própria linha, nunca dado da
    // Pluggy (decisão P1: posição da Pluggy é lida ao vivo, não gravada).
    // Sem FK (não há tabela a referenciar), sem UNIQUE, sem índice, sem
    // DEFAULT: NULL = sem vínculo. Nada a valida contra a Pluggy, e vínculo
    // órfão (o investimento sumiu da leitura) NÃO é limpo — fica inativo e a
    // posição manual volta a contar (lógica do web, fatia d3b).
    'ALTER TABLE fixed_income_positions ADD COLUMN superseded_by_pluggy_investment_id TEXT',
    // T-124a: produto da AbacatePay que cobra este plano no cartão, e o preço
    // (CENTAVOS) com que ele foi criado lá. Guardar o preço é o que permite
    // perceber que `price_cents` mudou e o produto precisa ser recriado — o
    // provedor não edita preço de produto. NULL = produto ainda não criado.
    'ALTER TABLE plans ADD COLUMN abacate_product_id TEXT',
    'ALTER TABLE plans ADD COLUMN abacate_product_price_cents INTEGER',
    // T-124a: assinatura recorrente no cartão. `provider` NULL = Pix legado
    // (toda linha anterior); os valores futuros são 'pix_legacy' e
    // 'abacatepay_card' — sem CHECK, porque CHECK novo em tabela existente
    // exigiria rebuild no SQLite. O CHECK de `status` também NÃO muda, pelo
    // mesmo motivo: `provider_status` guarda o status cru do provedor
    // (ACTIVE/CANCELLED/…), e `status` segue no vocabulário de sempre.
    'ALTER TABLE subscriptions ADD COLUMN provider TEXT',
    'ALTER TABLE subscriptions ADD COLUMN abacate_subscription_id TEXT',
    'ALTER TABLE subscriptions ADD COLUMN provider_status TEXT',
    'ALTER TABLE subscriptions ADD COLUMN canceled_at TEXT',
    'ALTER TABLE subscriptions ADD COLUMN last_synced_at TEXT',
  ]) {
    try {
      await db.execute(sql);
    } catch {
      // Column already exists — safe to ignore
    }
  }

  // T-084 — dedupe de importação. Índice único PARCIAL: o
  // `WHERE external_id IS NOT NULL` não é só otimização — mantém o índice
  // restrito às linhas importadas (as manuais, maioria, ficam fora) e deixa a
  // intenção explícita, já que em SQLite NULLs nunca colidem num UNIQUE.
  // O par é (user_id, external_id): dois usuários podem importar o MESMO FITID
  // (mesmo extrato, contas diferentes) sem conflito.
  //
  // Ordem importa: estes CREATE INDEX vêm DEPOIS do loop de ALTER acima —
  // criá-los antes falharia com `no such column` no primeiro boot.
  await db.execute(
    `CREATE UNIQUE INDEX IF NOT EXISTS idx_income_entries_user_external
     ON income_entries(user_id, external_id) WHERE external_id IS NOT NULL`
  );
  await db.execute(
    `CREATE UNIQUE INDEX IF NOT EXISTS idx_expense_entries_user_external
     ON expense_entries(user_id, external_id) WHERE external_id IS NOT NULL`
  );

  // T-106 — um `sub` do Cognito pertence a UM usuário nosso, e é por ele que o
  // login acha o espelho. Índice único PARCIAL pelo mesmo motivo do dedupe
  // acima: as contas anteriores ao Cognito têm `cognito_sub` NULL até o
  // primeiro login, e em SQLite NULLs nunca colidem num UNIQUE — o
  // `WHERE ... IS NOT NULL` deixa isso explícito em vez de implícito.
  // Também vem DEPOIS do loop de ALTER, que é quem garante a coluna.
  await db.execute(
    `CREATE UNIQUE INDEX IF NOT EXISTS idx_users_cognito_sub
     ON users(cognito_sub) WHERE cognito_sub IS NOT NULL`
  );

  // T-124a — um `subs_…` da AbacatePay pertence a UMA assinatura nossa.
  // Parcial porque toda assinatura Pix legada tem NULL aqui. Depois do loop de
  // ALTER, que é quem garante a coluna num banco antigo.
  await db.execute(
    `CREATE UNIQUE INDEX IF NOT EXISTS idx_subscriptions_abacate_id
     ON subscriptions(abacate_subscription_id) WHERE abacate_subscription_id IS NOT NULL`
  );

  // T-125a — dados de mercado (dono: `market-data-core`). Catálogo GLOBAL, sem
  // `user_id` (como `quote_snapshots` e `plans`): o universo inteiro do
  // `/quote/list` da brapi, por dia de pregão. Nenhuma rota exporta a base bruta
  // (os termos da brapi proíbem redistribuir).
  //
  // `is_final` 0/1 e `source` decidem a regra de escrita do upsert (ver o
  // CLAUDE.md do core): provisório de `list` é atualizado; definitivo e
  // `history` nunca. `asset_type` é texto livre de propósito — vocabulário da
  // brapi; um tipo novo não pode derrubar o lote inteiro num CHECK.
  await db.execute(`
    CREATE TABLE IF NOT EXISTS market_daily (
      trade_date  TEXT    NOT NULL,
      ticker      TEXT    NOT NULL,
      close       REAL    NOT NULL,
      change_pct  REAL,
      volume      REAL,
      market_cap  REAL,
      asset_type  TEXT,
      source      TEXT    NOT NULL CHECK(source IN ('list','history')),
      is_final    INTEGER NOT NULL CHECK(is_final IN (0,1)),
      captured_at TEXT    NOT NULL,
      PRIMARY KEY (trade_date, ticker)
    )
  `);
  await db.execute(
    `CREATE INDEX IF NOT EXISTS idx_market_daily_ticker_date ON market_daily(ticker, trade_date)`
  );
  await db.execute(`
    CREATE TABLE IF NOT EXISTS market_tickers (
      ticker     TEXT PRIMARY KEY,
      name       TEXT,
      sector     TEXT,
      subsector  TEXT,
      asset_type TEXT,
      sub_type   TEXT,
      updated_at TEXT NOT NULL
    )
  `);
  // Índices (Ibovespa) — só a tabela nesta onda; quem escreve é a onda 2.
  await db.execute(`
    CREATE TABLE IF NOT EXISTS index_daily (
      symbol      TEXT    NOT NULL,
      trade_date  TEXT    NOT NULL,
      close       REAL    NOT NULL,
      source      TEXT    NOT NULL,
      is_final    INTEGER NOT NULL CHECK(is_final IN (0,1)),
      captured_at TEXT    NOT NULL,
      PRIMARY KEY (symbol, trade_date)
    )
  `);
  // Lock entre processos (API + CLI no mesmo banco), com lease: `expires_at`
  // em ISO 8601 UTC; linha vencida = dono morto, pode ser tomada.
  await db.execute(`
    CREATE TABLE IF NOT EXISTS job_locks (
      name       TEXT PRIMARY KEY,
      holder     TEXT NOT NULL,
      expires_at TEXT NOT NULL
    )
  `);
  // T-125b2 — backfill de 15 dias com orçamento de cota (dono: `market-data-core`).
  // Globais, sem `user_id`. `brapi_usage`: requisições COM token do job por dia
  // BRT e tipo (o teto mensal e o orçamento diário leem daqui).
  // `market_backfill_attempts`: última tentativa por ticker — não repete no
  // mesmo dia, e ticker sem histórico espera 7 dias; `checked_through` é o
  // último candle que um `ok` conferiu (pregão até ali sem candle não é lacuna).
  await db.execute(`
    CREATE TABLE IF NOT EXISTS brapi_usage (
      usage_date TEXT    NOT NULL,
      kind       TEXT    NOT NULL CHECK(kind IN ('index','priority','universe','chart')),
      requests   INTEGER NOT NULL,
      PRIMARY KEY (usage_date, kind)
    )
  `);
  await db.execute(`
    CREATE TABLE IF NOT EXISTS market_backfill_attempts (
      ticker               TEXT    PRIMARY KEY,
      last_attempt_date    TEXT    NOT NULL,
      last_status          TEXT    NOT NULL CHECK(last_status IN ('ok','empty','error')),
      consecutive_failures INTEGER NOT NULL,
      checked_through      TEXT
    )
  `);

  // Sessões do express-session (T-034): persistidas no mesmo banco em vez do
  // MemoryStore, para sobreviver a restart do server. Ver SqliteSessionStore
  // em auth/sessionStore.ts para a lógica de TTL/expiração.
  await db.execute(`
    CREATE TABLE IF NOT EXISTS sessions (
      sid        TEXT    PRIMARY KEY,
      data       TEXT    NOT NULL,
      expires_at TEXT    NOT NULL
    )
  `);

  await db.execute(`CREATE INDEX IF NOT EXISTS idx_sessions_expires_at ON sessions(expires_at)`);

  // Varredura de limpeza no boot: remove sessões expiradas de execuções
  // anteriores que nunca mais serão lidas (o lazy-delete do Store só limpa o
  // que é efetivamente consultado em `get`). Lógica extraída para
  // `cleanupExpiredSessions` (db/sessionStore.ts) para ser testada
  // diretamente (T-046), sem precisar iniciar o server inteiro.
  await cleanupExpiredSessions(db);

  // T-091b2 — etapa 2 da remoção de Metas: dropa `goals`, o índice
  // `idx_savings_entries_goal` e a coluna `savings_entries.goal_id` (rebuild da
  // tabela). Precisa vir DEPOIS do loop de ALTER acima, que é quem garante a
  // existência de `transfer_group` — a coluna que o rebuild preserva.
  await dropGoalsSchema();
  await widenBrapiUsageKinds();

  await normalizeExistingCategories();
  await seedPlans();
}
