import { describe, it, expect, beforeAll } from 'vitest';
import { tmpdir } from 'os';
import path from 'path';

// Banco temporário próprio por arquivo de teste. `import` estático de '../db'
// seria hoisted acima do set de DATABASE_URL, então o módulo db é importado
// dinamicamente dentro do beforeAll (mesmo padrão dos testes de rota).
const testDbPath = path.join(
  tmpdir(),
  `vetor-wallet-test-db-schema-${Date.now()}-${Math.random().toString(36).slice(2)}.db`
);
process.env.DATABASE_URL = `file:${testDbPath.replace(/\\/g, '/')}`;

type Db = (typeof import('./index'))['db'];

/**
 * T-064: índice em quote_snapshots(ticker, captured_at) para evitar full scan
 * na query do piso de data usada por /portfolio/history (T-063).
 */
describe('initDb — índice idx_snapshots_ticker_time', () => {
  let db: Db;

  beforeAll(async () => {
    const mod = await import('./index');
    db = mod.db;
    await mod.initDb();
  });

  it('cria o índice idx_snapshots_ticker_time em quote_snapshots(ticker, captured_at)', async () => {
    const res = await db.execute({
      sql: `SELECT name, tbl_name, sql FROM sqlite_master
            WHERE type = 'index' AND name = ?`,
      args: ['idx_snapshots_ticker_time'],
    });

    expect(res.rows).toHaveLength(1);
    expect(res.rows[0].tbl_name).toBe('quote_snapshots');
    expect(String(res.rows[0].sql)).toContain('ticker');
    expect(String(res.rows[0].sql)).toContain('captured_at');
  });

  it('roda de novo sem erro (idempotente)', async () => {
    const mod = await import('./index');
    await mod.initDb();
    await mod.initDb();

    const res = await db.execute({
      sql: `SELECT COUNT(*) as cnt FROM sqlite_master
            WHERE type = 'index' AND name = ?`,
      args: ['idx_snapshots_ticker_time'],
    });
    expect(Number(res.rows[0].cnt)).toBe(1);
  });
});

/**
 * T-084: coluna `external_id` + índice único PARCIAL por (user_id, external_id)
 * nas duas tabelas de lançamento — base da importação idempotente.
 */
describe('initDb — external_id em income_entries/expense_entries (T-084)', () => {
  let db: Db;

  beforeAll(async () => {
    const mod = await import('./index');
    db = mod.db;
    await mod.initDb();
  });

  for (const table of ['income_entries', 'expense_entries'] as const) {
    it(`cria a coluna external_id (TEXT, nullable) em ${table}`, async () => {
      const res = await db.execute(`PRAGMA table_info(${table})`);
      const column = res.rows.find((row) => String(row.name) === 'external_id');
      expect(column).toBeDefined();
      expect(String(column?.type).toUpperCase()).toBe('TEXT');
      // nullable por design: lançamento manual não tem id de origem.
      expect(Number(column?.notnull)).toBe(0);
    });
  }

  for (const [table, indexName] of [
    ['income_entries', 'idx_income_entries_user_external'],
    ['expense_entries', 'idx_expense_entries_user_external'],
  ] as const) {
    it(`cria o índice único parcial ${indexName}`, async () => {
      const res = await db.execute({
        sql: `SELECT name, tbl_name, sql FROM sqlite_master
              WHERE type = 'index' AND name = ?`,
        args: [indexName],
      });

      expect(res.rows).toHaveLength(1);
      expect(res.rows[0].tbl_name).toBe(table);
      const sql = String(res.rows[0].sql);
      expect(sql).toContain('UNIQUE');
      expect(sql).toContain('user_id');
      expect(sql).toContain('external_id');
      expect(sql).toContain('WHERE external_id IS NOT NULL');
    });
  }

  it('roda de novo sem erro (ALTER idempotente + IF NOT EXISTS do índice)', async () => {
    const mod = await import('./index');
    await mod.initDb();
    await mod.initDb();

    const res = await db.execute({
      sql: `SELECT COUNT(*) as cnt FROM sqlite_master
            WHERE type = 'index' AND name IN (?, ?)`,
      args: ['idx_income_entries_user_external', 'idx_expense_entries_user_external'],
    });
    expect(Number(res.rows[0].cnt)).toBe(2);
  });

  it('o índice parcial deixa NULLs de fora (vários lançamentos manuais do mesmo usuário)', async () => {
    await db.execute({
      sql: `INSERT INTO users (email, password_hash) VALUES (?, ?)`,
      args: ['schema-external-id@test.com', 'hash'],
    });
    const user = await db.execute({
      sql: 'SELECT id FROM users WHERE email = ?',
      args: ['schema-external-id@test.com'],
    });
    const userId = Number(user.rows[0].id);

    for (let i = 0; i < 3; i += 1) {
      await db.execute({
        sql: `INSERT INTO income_entries (user_id, description, amount, date, external_id)
              VALUES (?, ?, ?, ?, NULL)`,
        args: [userId, `manual ${i}`, 10, '2026-01-01'],
      });
    }

    const count = await db.execute({
      sql: 'SELECT COUNT(*) as cnt FROM income_entries WHERE user_id = ?',
      args: [userId],
    });
    expect(Number(count.rows[0].cnt)).toBe(3);
  });
});

/**
 * T-089a: `pluggy_items` — a conexão Open Finance passa a viver no banco, por
 * usuário, em vez de `PLUGGY_ITEM_ID` no `.env` do cli.
 */
describe('initDb — pluggy_items (T-089a)', () => {
  let db: Db;

  beforeAll(async () => {
    const mod = await import('./index');
    db = mod.db;
    await mod.initDb();
  });

  it('cria a tabela com as colunas do domínio', async () => {
    const res = await db.execute('PRAGMA table_info(pluggy_items)');
    const byName = new Map(res.rows.map((row) => [String(row.name), row]));

    for (const column of [
      'id',
      'user_id',
      'item_id',
      'connector_id',
      'connector_name',
      'status',
      'created_at',
      'updated_at',
    ]) {
      expect(byName.has(column)).toBe(true);
    }
    // user_id/item_id/status são obrigatórios; conector é opcional.
    expect(Number(byName.get('user_id')?.notnull)).toBe(1);
    expect(Number(byName.get('item_id')?.notnull)).toBe(1);
    expect(Number(byName.get('status')?.notnull)).toBe(1);
    expect(Number(byName.get('connector_id')?.notnull)).toBe(0);
    expect(Number(byName.get('connector_name')?.notnull)).toBe(0);
  });

  it('a unicidade de item_id é GLOBAL, não por (user_id, item_id)', async () => {
    const res = await db.execute({
      sql: `SELECT name, tbl_name, sql FROM sqlite_master WHERE type = 'index' AND name = ?`,
      args: ['idx_pluggy_items_item'],
    });

    expect(res.rows).toHaveLength(1);
    expect(res.rows[0].tbl_name).toBe('pluggy_items');
    const sql = String(res.rows[0].sql);
    expect(sql).toContain('UNIQUE');
    expect(sql).toContain('item_id');
    // Se `user_id` entrasse no índice, dois usuários poderiam registrar o mesmo
    // item — e o `itemId` é credencial portadora, não um nome escolhido.
    expect(sql).not.toContain('user_id');
  });

  it('cria o índice de leitura por usuário', async () => {
    const res = await db.execute({
      sql: `SELECT name, tbl_name, sql FROM sqlite_master WHERE type = 'index' AND name = ?`,
      args: ['idx_pluggy_items_user'],
    });
    expect(res.rows).toHaveLength(1);
    expect(String(res.rows[0].sql)).toContain('user_id');
  });

  it('o UNIQUE global recusa o mesmo item_id em dois usuários', async () => {
    const first = await db.execute({
      sql: 'INSERT INTO users (email, password_hash) VALUES (?, ?)',
      args: ['pluggy-items-schema-a@test.com', 'hash'],
    });
    const second = await db.execute({
      sql: 'INSERT INTO users (email, password_hash) VALUES (?, ?)',
      args: ['pluggy-items-schema-b@test.com', 'hash'],
    });

    // UUID INVENTADO — nenhum itemId real entra em arquivo versionado.
    const itemId = '6e3a1f7c-0000-4000-8000-cccccccccccc';
    await db.execute({
      sql: 'INSERT INTO pluggy_items (user_id, item_id) VALUES (?, ?)',
      args: [Number(first.lastInsertRowid ?? 0), itemId],
    });

    await expect(
      db.execute({
        sql: 'INSERT INTO pluggy_items (user_id, item_id) VALUES (?, ?)',
        args: [Number(second.lastInsertRowid ?? 0), itemId],
      })
    ).rejects.toThrow(/UNIQUE/i);
  });

  it('roda de novo sem erro (CREATE TABLE/INDEX IF NOT EXISTS)', async () => {
    const mod = await import('./index');
    await mod.initDb();
    await mod.initDb();

    const res = await db.execute({
      sql: `SELECT COUNT(*) as cnt FROM sqlite_master
            WHERE name IN (?, ?, ?)`,
      args: ['pluggy_items', 'idx_pluggy_items_item', 'idx_pluggy_items_user'],
    });
    expect(Number(res.rows[0].cnt)).toBe(3);
  });
});

/**
 * T-091c/d (fatia c1): `fixed_income_positions` — posições de Renda Fixa
 * manuais, irmãs de Ações em Investimentos.
 */
describe('initDb — fixed_income_positions (T-091c/d)', () => {
  let db: Db;
  let userId: number;

  beforeAll(async () => {
    const mod = await import('./index');
    db = mod.db;
    await mod.initDb();
    const user = await db.execute({
      sql: 'INSERT INTO users (email, password_hash) VALUES (?, ?)',
      args: ['fixed-income-schema@test.com', 'hash'],
    });
    userId = Number(user.lastInsertRowid ?? 0);
  });

  function insert(overrides: Record<string, unknown> = {}) {
    const row = {
      user_id: userId,
      name: 'Caixinha teste',
      kind: 'CAIXINHA',
      invested_amount: 100,
      invested_at: '2026-01-10',
      rate_type: 'CDI',
      rate: 100,
      ...overrides,
    };
    const columns = Object.keys(row);
    return db.execute({
      sql: `INSERT INTO fixed_income_positions (${columns.join(', ')})
            VALUES (${columns.map(() => '?').join(', ')})`,
      args: Object.values(row) as (string | number | null)[],
    });
  }

  it('cria a tabela com as colunas e a nulidade do domínio', async () => {
    const res = await db.execute('PRAGMA table_info(fixed_income_positions)');
    const byName = new Map(res.rows.map((row) => [String(row.name), row]));

    const obrigatorias = [
      'user_id',
      'name',
      'kind',
      'institution',
      'invested_amount',
      'invested_at',
      'rate_type',
      'rate',
      'created_at',
    ];
    const opcionais = ['maturity_date', 'current_value', 'current_value_date'];
    for (const column of obrigatorias) {
      expect(Number(byName.get(column)?.notnull)).toBe(1);
    }
    for (const column of opcionais) {
      expect(byName.has(column)).toBe(true);
      expect(Number(byName.get(column)?.notnull)).toBe(0);
    }
    expect(String(byName.get('institution')?.dflt_value)).toBe("''");
  });

  it('cria o índice de leitura idx_fixed_income_positions_user(user_id, invested_at)', async () => {
    const res = await db.execute({
      sql: `SELECT tbl_name, sql FROM sqlite_master WHERE type = 'index' AND name = ?`,
      args: ['idx_fixed_income_positions_user'],
    });
    expect(res.rows).toHaveLength(1);
    expect(res.rows[0].tbl_name).toBe('fixed_income_positions');
    expect(String(res.rows[0].sql)).toMatch(/\(\s*user_id\s*,\s*invested_at\s*\)/);
  });

  it('aceita uma posição mínima, com institution default vazio e opcionais nulos', async () => {
    const created = await insert();
    const res = await db.execute({
      sql: 'SELECT * FROM fixed_income_positions WHERE id = ?',
      args: [Number(created.lastInsertRowid ?? 0)],
    });
    expect(res.rows[0].institution).toBe('');
    expect(res.rows[0].maturity_date).toBeNull();
    expect(res.rows[0].current_value).toBeNull();
    expect(res.rows[0].current_value_date).toBeNull();
  });

  it('aceita todo kind do vocabulário aprovado', async () => {
    for (const kind of [
      'CAIXINHA',
      'CDB',
      'LCI',
      'LCA',
      'TESOURO',
      'DEBENTURE',
      'CRI_CRA',
      'OUTRO',
    ]) {
      await expect(insert({ kind })).resolves.toBeDefined();
    }
  });

  it('o CHECK recusa kind fora do vocabulário', async () => {
    await expect(insert({ kind: 'POUPANCA' })).rejects.toThrow(/CHECK/i);
  });

  it('o CHECK recusa rate_type fora dos quatro indexadores', async () => {
    await expect(insert({ rate_type: 'IGPM' })).rejects.toThrow(/CHECK/i);
  });

  it('roda de novo sem erro (CREATE TABLE/INDEX IF NOT EXISTS)', async () => {
    const mod = await import('./index');
    await mod.initDb();
    await mod.initDb();

    const res = await db.execute({
      sql: `SELECT COUNT(*) as cnt FROM sqlite_master WHERE name IN (?, ?)`,
      args: ['fixed_income_positions', 'idx_fixed_income_positions_user'],
    });
    expect(Number(res.rows[0].cnt)).toBe(2);
  });

  describe('superseded_by_pluggy_investment_id (T-091d, fatia d3a)', () => {
    async function columnInfo() {
      const res = await db.execute('PRAGMA table_info(fixed_income_positions)');
      return res.rows.find((row) => String(row.name) === 'superseded_by_pluggy_investment_id');
    }

    it('é TEXT anulável, sem DEFAULT e fora de qualquer PK', async () => {
      const column = await columnInfo();
      expect(column).toBeDefined();
      expect(String(column?.type)).toBe('TEXT');
      expect(Number(column?.notnull)).toBe(0);
      expect(column?.dflt_value).toBeNull();
      expect(Number(column?.pk)).toBe(0);
    });

    it('não tem FK, índice nem UNIQUE', async () => {
      const fks = await db.execute('PRAGMA foreign_key_list(fixed_income_positions)');
      expect(fks.rows.map((row) => String(row.from))).not.toContain(
        'superseded_by_pluggy_investment_id'
      );

      const indexes = await db.execute('PRAGMA index_list(fixed_income_positions)');
      for (const index of indexes.rows) {
        const info = await db.execute(`PRAGMA index_info(${String(index.name)})`);
        expect(info.rows.map((row) => String(row.name))).not.toContain(
          'superseded_by_pluggy_investment_id'
        );
      }

      // Sem UNIQUE: duas posições podem apontar para o mesmo investimento.
      await insert({ superseded_by_pluggy_investment_id: 'inv-repetido' });
      await expect(
        insert({ superseded_by_pluggy_investment_id: 'inv-repetido' })
      ).resolves.toBeDefined();
    });

    it('posição nova nasce com NULL (sem vínculo)', async () => {
      const created = await insert();
      const res = await db.execute({
        sql: 'SELECT superseded_by_pluggy_investment_id AS v FROM fixed_income_positions WHERE id = ?',
        args: [Number(created.lastInsertRowid ?? 0)],
      });
      expect(res.rows[0].v).toBeNull();
    });

    it('ALTER idempotente: banco antigo sem a coluna ganha ela no boot, e o 2º boot não quebra', async () => {
      // Simula o banco anterior à fatia d3a. A coluna não tem índice nem FK,
      // então o DROP COLUMN do SQLite a aceita sem rebuild.
      const antiga = await insert({ name: 'Posição de antes da d3a' });
      await db.execute(
        'ALTER TABLE fixed_income_positions DROP COLUMN superseded_by_pluggy_investment_id'
      );
      expect(await columnInfo()).toBeUndefined();

      const mod = await import('./index');
      await mod.initDb();
      expect(await columnInfo()).toBeDefined();
      await mod.initDb();
      expect(Number((await columnInfo())?.notnull)).toBe(0);

      const res = await db.execute({
        sql: 'SELECT name, superseded_by_pluggy_investment_id AS v FROM fixed_income_positions WHERE id = ?',
        args: [Number(antiga.lastInsertRowid ?? 0)],
      });
      expect(res.rows[0].name).toBe('Posição de antes da d3a');
      expect(res.rows[0].v).toBeNull();
    });
  });
});

/**
 * T-091b2 — etapa 2 (destrutiva) da remoção de Metas. Aqui é o caminho do banco
 * NOVO: nada a dropar, e nada de Metas pode nascer. O caminho do banco LEGADO
 * (com `goals`/`goal_id` já gravados, que a migração de rebuild precisa apagar)
 * vive em `dropGoalsSchema.test.ts` — `initDb()` opera sobre o client singleton
 * do processo, então os dois caminhos não caberiam no mesmo arquivo.
 */
describe('initDb — Metas não existe mais no schema (T-091b2)', () => {
  let db: Db;

  beforeAll(async () => {
    const mod = await import('./index');
    db = mod.db;
    await mod.initDb();
  });

  it('não cria a tabela goals', async () => {
    const res = await db.execute({
      sql: `SELECT COUNT(*) as cnt FROM sqlite_master WHERE type = 'table' AND name = ?`,
      args: ['goals'],
    });
    expect(Number(res.rows[0].cnt)).toBe(0);
  });

  it('não cria a coluna savings_entries.goal_id', async () => {
    const res = await db.execute('PRAGMA table_info(savings_entries)');
    expect(res.rows.map((row) => String(row.name))).not.toContain('goal_id');
  });

  it('não cria o índice idx_savings_entries_goal', async () => {
    const res = await db.execute({
      sql: `SELECT COUNT(*) as cnt FROM sqlite_master WHERE type = 'index' AND name = ?`,
      args: ['idx_savings_entries_goal'],
    });
    expect(Number(res.rows[0].cnt)).toBe(0);
  });

  it('mantém transfer_group, que NÃO saiu com Metas (T-041)', async () => {
    const res = await db.execute('PRAGMA table_info(savings_entries)');
    expect(res.rows.map((row) => String(row.name))).toContain('transfer_group');
  });

  it('nada de Metas volta depois de reiniciar o boot (initDb 2x)', async () => {
    const mod = await import('./index');
    await mod.initDb();
    await mod.initDb();

    const leftovers = await db.execute({
      sql: `SELECT COUNT(*) as cnt FROM sqlite_master WHERE name IN (?, ?)`,
      args: ['goals', 'idx_savings_entries_goal'],
    });
    expect(Number(leftovers.rows[0].cnt)).toBe(0);

    const columns = await db.execute('PRAGMA table_info(savings_entries)');
    expect(columns.rows.map((row) => String(row.name))).not.toContain('goal_id');
  });
});

/**
 * Era coberto pelo `cognitoMirror.test.ts` do auth-core (banco real) e perdeu o
 * teste quando o package migrou para `query` injetado (T-116a): um mock de
 * `query` não prova índice. `idx_users_cognito_sub` é o que faz a corrida entre
 * dois logins do mesmo `sub` falhar em vez de duplicar a conta.
 */
describe('initDb — idx_users_cognito_sub (T-106)', () => {
  let db: Db;

  beforeAll(async () => {
    const mod = await import('./index');
    db = mod.db;
    await mod.initDb();
  });

  it('dois usuários não podem compartilhar o mesmo cognito_sub', async () => {
    await db.execute({
      sql: 'INSERT INTO users (email, password_hash, cognito_sub) VALUES (?, ?, ?)',
      args: ['sub-a@example.com', 'x', 'sub-dup'],
    });
    await expect(
      db.execute({
        sql: 'INSERT INTO users (email, password_hash, cognito_sub) VALUES (?, ?, ?)',
        args: ['sub-b@example.com', 'x', 'sub-dup'],
      })
    ).rejects.toThrow();
  });

  it('o índice é parcial: várias contas legadas sem cognito_sub convivem', async () => {
    for (const email of ['legado-1@example.com', 'legado-2@example.com']) {
      await db.execute({
        sql: 'INSERT INTO users (email, password_hash) VALUES (?, ?)',
        args: [email, 'x'],
      });
    }
    const res = await db.execute(
      `SELECT COUNT(*) AS cnt FROM users WHERE email LIKE 'legado-%@example.com'`
    );
    expect(Number(res.rows[0].cnt)).toBe(2);
  });
});

/**
 * T-125a — tabelas de dados de mercado (dono: `market-data-core`). Globais, sem
 * `user_id`; PK composta em `market_daily`/`index_daily`; `job_locks` é o lock
 * entre processos da coleta.
 */
describe('initDb — dados de mercado (T-125a)', () => {
  let db: Db;

  beforeAll(async () => {
    const mod = await import('./index');
    db = mod.db;
    await mod.initDb();
    await mod.initDb(); // idempotente: o 2º boot não quebra
  });

  const columns = async (table: string) =>
    (await db.execute(`PRAGMA table_info(${table})`)).rows.map((r) => ({
      name: String(r.name),
      pk: Number(r.pk),
      notnull: Number(r.notnull),
    }));

  it('cria as 6 tabelas, nenhuma com user_id', async () => {
    for (const table of [
      'market_daily',
      'market_tickers',
      'index_daily',
      'job_locks',
      'brapi_usage',
      'market_backfill_attempts',
    ]) {
      const cols = await columns(table);
      expect(cols.length).toBeGreaterThan(0);
      expect(cols.map((c) => c.name)).not.toContain('user_id');
    }
  });

  it('market_daily: PK (trade_date, ticker) e índice (ticker, trade_date)', async () => {
    const cols = await columns('market_daily');
    expect(cols.filter((c) => c.pk > 0).map((c) => c.name)).toEqual(['trade_date', 'ticker']);
    expect(cols.map((c) => c.name)).toEqual([
      'trade_date',
      'ticker',
      'close',
      'change_pct',
      'volume',
      'market_cap',
      'asset_type',
      'source',
      'is_final',
      'captured_at',
    ]);
    const idx = await db.execute({
      sql: `SELECT sql FROM sqlite_master WHERE type = 'index' AND name = ?`,
      args: ['idx_market_daily_ticker_date'],
    });
    expect(String(idx.rows[0].sql)).toContain('market_daily(ticker, trade_date)');
  });

  it('market_daily recusa source fora de list/history e is_final fora de 0/1', async () => {
    const insert = (source: string, isFinal: number) =>
      db.execute({
        sql: `INSERT INTO market_daily (trade_date, ticker, close, source, is_final, captured_at)
              VALUES ('2026-12-04', ?, 1, ?, ?, '2026-12-05T00:00:00.000Z')`,
        args: [`T${source}${isFinal}`, source, isFinal],
      });
    await expect(insert('outro', 1)).rejects.toThrow();
    await expect(insert('list', 2)).rejects.toThrow();
    await expect(insert('history', 0)).resolves.toBeDefined();
  });

  it('index_daily: PK (symbol, trade_date)', async () => {
    const cols = await columns('index_daily');
    expect(cols.filter((c) => c.pk > 0).map((c) => c.name)).toEqual(['symbol', 'trade_date']);
  });

  it('job_locks: name é a PK; holder e expires_at obrigatórios', async () => {
    const cols = await columns('job_locks');
    expect(cols).toEqual([
      { name: 'name', pk: 1, notnull: 0 },
      { name: 'holder', pk: 0, notnull: 1 },
      { name: 'expires_at', pk: 0, notnull: 1 },
    ]);
  });

  it('brapi_usage (T-125b2): PK (usage_date, kind) e kind com CHECK', async () => {
    const cols = await columns('brapi_usage');
    expect(cols.filter((c) => c.pk > 0).map((c) => c.name)).toEqual(['usage_date', 'kind']);
    await expect(
      db.execute(`INSERT INTO brapi_usage (usage_date, kind, requests) VALUES ('2026-12-01','x',1)`)
    ).rejects.toThrow(/CHECK/);
    await expect(
      db.execute(
        `INSERT INTO brapi_usage (usage_date, kind, requests) VALUES ('2026-12-01','chart',1)`
      )
    ).resolves.toBeDefined();
  });

  it('brapi_usage (T-125c): banco da T-125b2 ganha o kind chart sem perder contagem', async () => {
    const { widenBrapiUsageKinds } = await import('./migrations');
    await db.execute('DROP TABLE brapi_usage');
    await db.execute(`CREATE TABLE brapi_usage (
      usage_date TEXT NOT NULL,
      kind TEXT NOT NULL CHECK(kind IN ('index','priority','universe')),
      requests INTEGER NOT NULL, PRIMARY KEY (usage_date, kind))`);
    await db.execute(`INSERT INTO brapi_usage VALUES ('2026-12-01','universe',7)`);
    const chart = () => db.execute(`INSERT INTO brapi_usage VALUES ('2026-12-02','chart',1)`);
    await expect(chart()).rejects.toThrow(/CHECK/);

    await widenBrapiUsageKinds();
    await widenBrapiUsageKinds(); // idempotente
    await expect(chart()).resolves.toBeDefined();
    const rows = await db.execute('SELECT kind, requests FROM brapi_usage ORDER BY usage_date');
    expect(rows.rows.map((r) => [r.kind, Number(r.requests)])).toEqual([
      ['universe', 7],
      ['chart', 1],
    ]);
  });

  it('market_backfill_attempts (T-125b2): ticker é a PK; checked_through opcional', async () => {
    expect(await columns('market_backfill_attempts')).toEqual([
      { name: 'ticker', pk: 1, notnull: 0 },
      { name: 'last_attempt_date', pk: 0, notnull: 1 },
      { name: 'last_status', pk: 0, notnull: 1 },
      { name: 'consecutive_failures', pk: 0, notnull: 1 },
      { name: 'checked_through', pk: 0, notnull: 0 },
    ]);
  });
});
