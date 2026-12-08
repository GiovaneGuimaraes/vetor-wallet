export type OperationType = 'BUY' | 'SELL';

export interface Operation {
  id: number;
  ticker: string;
  type: OperationType;
  quantity: number;
  price: number;
  date: string;
  created_at: string;
  wallet_id?: number | null;
}

export interface NewOperation {
  ticker: string;
  type: OperationType;
  quantity: number;
  price: number;
  date: string;
}

export interface Position {
  ticker: string;
  quantity: number;
  avgPrice: number;
  invested: number;
  currentPrice: number | null;
  currentValue: number | null;
  profitLoss: number | null;
  profitLossPct: number | null;
  allocationPct: number | null;
}

export interface PortfolioSummary {
  positions: Position[];
  totalInvested: number;
  totalCurrentValue: number | null;
  totalProfitLoss: number | null;
  totalProfitLossPct: number | null;
  /**
   * true quando a busca de cotações na brapi.dev falhou (rede/timeout/erro)
   * e por isso as posições ficaram sem `currentPrice`/`currentValue`.
   * Opcional para compatibilidade com clientes/serializações antigas.
   */
  quotesUnavailable?: boolean;
  /**
   * P&L do dia (variação frente ao fechamento anterior), derivado do último
   * `quote_snapshot` de cada ticker anterior a hoje. `null`/ausente quando
   * algum ticker ativo não tem snapshot de fechamento anterior ou quando as
   * cotações atuais não estão disponíveis — nesse caso o cliente deve cair
   * no fallback de P&L total (T-016).
   */
  dayProfitLoss?: number | null;
  /** Percentual correspondente a `dayProfitLoss` sobre o valor de fechamento anterior. */
  dayProfitLossPct?: number | null;
}

/**
 * Um dia da série histórica da carteira (T-058a, `GET /api/portfolio/history`).
 * `value` = valor de mercado (quantidade detida × último fechamento conhecido
 * até a data); `invested` = custo de aquisição das posições detidas na data.
 */
export interface PortfolioHistoryPoint {
  date: string; // YYYY-MM-DD
  value: number;
  invested: number;
}

export interface PortfolioHistoryResponse {
  points: PortfolioHistoryPoint[];
}

export type AlertRuleType = 'PRICE_ABOVE' | 'PRICE_BELOW' | 'CHANGE_PCT' | 'ALLOCATION_PCT';

export interface AlertRule {
  id: number;
  ticker: string;
  type: AlertRuleType;
  threshold: number;
  active: number;
  created_at: string;
  wallet_id?: number | null;
}

export interface NewAlertRule {
  ticker: string;
  type: AlertRuleType;
  threshold: number;
}

export interface CsvRowError {
  line: number;
  raw: string;
  error: string;
}

export interface CsvImportResult {
  imported: number;
  errors: CsvRowError[];
  unknownTickers?: string[];
}

/**
 * Relatório por transação da importação de extrato OFX (T-085).
 *
 * Diferente do CSV de operações (que reporta `errors` por LINHA e um contador de
 * importadas), o OFX reporta **uma linha por transação** com um `status`, porque
 * a importação tem três desfechos e não dois: além de importada e rejeitada,
 * existe a **duplicada** — a transação já estava no banco pelo `external_id`
 * (T-084) e reimportar o mesmo extrato é o caminho normal de uso, não um erro.
 * Os campos crus vêm opcionais: uma transação rejeitada por DTPOSTED ilegível
 * ainda mostra FITID e valor, o que dá contexto ao usuário na UI (T-086).
 */
export type OfxTransactionStatus = 'imported' | 'duplicated' | 'rejected';

export interface OfxImportTransaction {
  status: OfxTransactionStatus;
  fitid?: string;
  date?: string;
  /** Valor ABSOLUTO; `entryType` carrega o sinal. */
  amount?: number;
  description?: string;
  entryType?: 'income' | 'expense';
  /** Presente só em `rejected`. */
  reason?: string;
  /** `id` da linha em `income_entries`/`expense_entries` (importada ou já existente). */
  entryId?: number;
}

export interface OfxImportResult {
  imported: number;
  duplicated: number;
  rejected: number;
  transactions: OfxImportTransaction[];
}

export interface TickerInfo {
  ticker: string;
  name: string;
}

export interface TickersResponse {
  results: TickerInfo[];
  listAvailable: boolean;
}

/**
 * Um ativo do `/quote/list` da brapi (fatia "Mercado hoje"). `change` é a
 * variação do dia em PERCENTUAL (3.2 = +3,2%), `volume` é em AÇÕES (não R$).
 */
export interface MarketQuote {
  ticker: string;
  name: string;
  close: number;
  change: number;
  volume: number;
  marketCap: number | null;
  sector: string | null;
}

/** Um resultado de `GET /api/market/search` (T-126). */
export interface MarketSearchResult {
  ticker: string;
  name: string | null;
  /** Vocabulário da brapi (`stock`, `fund`, `bdr`); `null` se desconhecido. */
  assetType: string | null;
}

/** Resposta de `GET /api/market/search?q=`. */
export interface MarketSearchResponse {
  results: MarketSearchResult[];
  /** Catálogo vazio (banco novo antes da 1ª coleta). */
  catalogEmpty: boolean;
}

/** Resposta de `GET /api/market/today`. */
export interface MarketTodayResponse {
  /** Maiores altas do dia (variação % decrescente). */
  gainers: MarketQuote[];
  /** Maiores baixas do dia (variação % crescente). */
  losers: MarketQuote[];
  /** Mais negociadas (volume financeiro `close × volume` decrescente). */
  mostTraded: MarketQuote[];
  /** Quando a brapi foi consultada (ISO 8601) — o dado tem atraso. */
  asOf: string;
  /** Piso de volume financeiro (R$) que ativos precisam ter para entrar. */
  minTradedValue: number;
}

/**
 * Um item do universo INTEIRO do `/quote/list` da brapi (ações, fundos e BDRs),
 * como o `fetchMarketListAll` do `brapi-core` o entrega ao `market-data-core`
 * (T-125a). Diferente de `MarketQuote`, só `ticker` e `close` são garantidos: o
 * resto vira `null` quando a brapi não manda número/texto. `change` é PERCENTUAL
 * do dia; `volume` é em QUANTIDADE (não R$). `type` ('stock'|'fund'|'bdr') e
 * `subType` ('stock'|'unit'|'fii'|'etf'|…) são vocabulário da brapi — texto
 * livre aqui, para um tipo novo não derrubar a coleta.
 */
export interface MarketListItem {
  ticker: string;
  name: string | null;
  close: number;
  change: number | null;
  volume: number | null;
  marketCap: number | null;
  sector: string | null;
  subsector: string | null;
  type: string | null;
  subType: string | null;
}

/** Resultado de `fetchMarketListAll` (`brapi-core`): itens de TODAS as páginas. */
export interface MarketListAll {
  items: MarketListItem[];
  /** Páginas efetivamente buscadas (= requisições feitas). */
  pages: number;
}

/**
 * "Relógio do pregão" (T-125a): o `regularMarketTime` do último negócio que a
 * brapi conhece, lido do ticker de teste livre (`/quote/PETR4` sem token). ISO
 * 8601 em UTC. É daqui que sai o dia de pregão — não de um calendário.
 */
export interface MarketClock {
  lastTradeAt: string;
}

/** Um fechamento diário (`date` = `YYYY-MM-DD` no fuso de Brasília). */
export interface DailyClose {
  date: string;
  close: number;
}

/** Fechamento diário com volume (quantidade, não R$) — o que a coleta grava (T-125b1). */
export interface DailyBar extends DailyClose {
  volume: number | null;
}

/** `range` aceito pelo plano grátis da brapi com `interval=1d`. */
export type DailyHistoryRange = '1mo' | '3mo';

/**
 * Histórico diário de um ticker para os gráficos de `/investimentos/acoes`
 * (`GET /api/market/history/:ticker`). Plano grátis da brapi: só `interval=1d`
 * e no máximo `range=3mo` — os períodos 5D/1M/3M do web são recortes disto.
 */
export interface TickerHistory {
  ticker: string;
  name: string | null;
  /** Último preço conhecido pela brapi quando o histórico foi buscado. */
  price: number | null;
  /** Variação do dia em PERCENTUAL (1.2 = +1,2%) no momento da busca. */
  changePercent: number | null;
  /** Fechamentos em ordem crescente de data (pode vir vazio). */
  points: DailyClose[];
  /** Quando a brapi foi consultada (ISO 8601) — o servidor cacheia por horas. */
  fetchedAt: string;
}

export interface BenchmarkData {
  period: { from: string; to: string };
  portfolio: number | null;
  cdi: number | null;
  ibovespa: number | null;
}

/** Ponto de uma série histórica de benchmark (`GET /api/benchmarks/history`, T-068). */
export interface BenchmarkSeriesPoint {
  date: string; // YYYY-MM-DD
  /** Índice acumulado (CDI, base 100 no início da série) ou fechamento (Ibovespa). */
  value: number;
}

/**
 * Séries diárias de CDI/Ibovespa para comparar com a evolução da carteira
 * (T-068). `null` por série = indisponível (falha da fonte externa ou sem
 * dado no período) — a UI simplesmente não desenha aquela linha.
 */
export interface BenchmarkHistoryResponse {
  period: { from: string; to: string };
  cdi: BenchmarkSeriesPoint[] | null;
  ibovespa: BenchmarkSeriesPoint[] | null;
}

export interface User {
  id: number;
  email: string;
  name: string | null;
  phone: string | null;
  created_at: string;
  roles: string[];
}

/**
 * Resposta de `POST /api/auth/register` (T-106, identidade no AWS Cognito).
 *
 * Dois desfechos porque o user pool pode estar configurado dos dois jeitos e a
 * decisão de produto ainda está aberta:
 *
 * - `pendingConfirmation: false` (HTTP 201) — o cadastro já saiu confirmado e a
 *   sessão está criada: é o `User` de sempre.
 * - `pendingConfirmation: true` (HTTP 202) — o Cognito enviou um código por
 *   e-mail. **Não há sessão** e o `User` ainda não existe; o próximo passo é
 *   confirmar (`POST /api/auth/confirm`) e depois entrar.
 *
 * O campo é o discriminante de propósito: um `User | { email }` obrigaria o
 * chamador a adivinhar pela ausência de `id`.
 */
export interface RegisterPendingConfirmation {
  pendingConfirmation: true;
  email: string;
}

export type RegisterResult = (User & { pendingConfirmation: false }) | RegisterPendingConfirmation;

export interface QuoteSnapshot {
  id: number;
  ticker: string;
  price: number;
  captured_at: string;
}

export interface HourlyQuoteInsight {
  id: number;
  ticker: string;
  quote_date: string; // YYYY-MM-DD, the trading day this hour belongs to
  hour: number; // 0-23, BRT hour
  price: number;
  captured_at: string;
}

export interface Wallet {
  id: number;
  user_id: number;
  name: string;
  description: string;
  color: string;
  created_at: string;
}

export interface NewWallet {
  name: string;
  description?: string;
  color?: string;
}

export type IncomeSourceType = 'SALARIO' | 'FREELA' | 'OUTRO';

export interface IncomeSource {
  id: number;
  user_id: number;
  name: string;
  type: IncomeSourceType;
  amount: number;
  created_at: string;
}

export interface NewIncomeSource {
  name: string;
  type?: IncomeSourceType;
  amount: number;
}

/**
 * Payload parcial de `PATCH /api/income/:id` (T-031). Todos os campos são
 * opcionais, mas ao menos um deve vir — corpo vazio responde 400. Cada campo
 * informado passa pela mesma validação da criação.
 */
export interface IncomeSourceUpdate {
  name?: string;
  type?: IncomeSourceType;
  amount?: number;
}

/**
 * Lançamento de renda variável (renda avulsa datada: freela pontual, venda,
 * bônus), distinto de `IncomeSource` — que é uma fonte fixa mensal sem data.
 * Ver T-036; é o espelho de `ExpenseEntry` no layer Renda, sem categoria e
 * sem recorrência (fora de escopo).
 */
export interface IncomeEntry {
  id: number;
  user_id: number;
  description: string;
  amount: number;
  /** YYYY-MM-DD */
  date: string;
  /**
   * T-084: id da transação no sistema de ORIGEM (`ofx:<FITID>`, `pluggy:<id>`)
   * ou `null` para lançamento digitado à mão. Único por usuário — é o que faz
   * reimportar o mesmo período não duplicar.
   */
  external_id: string | null;
  created_at: string;
}

export interface NewIncomeEntry {
  description: string;
  amount: number;
  /** YYYY-MM-DD */
  date: string;
  /**
   * T-084: id na origem, para importação idempotente. Repetido para o mesmo
   * usuário, o POST responde 409 `{ duplicate: true, entry }` em vez de criar
   * um segundo lançamento. Omitido = lançamento manual (sem dedupe).
   */
  externalId?: string;
}

/**
 * Payload parcial de `PATCH /api/income-entries/:id` (T-036, padrão T-031).
 * Todos os campos opcionais, mas ao menos um deve vir — corpo sem nenhum campo
 * conhecido responde 400. Editar `date` pode mover o lançamento para outro mês.
 */
export interface IncomeEntryUpdate {
  description?: string;
  amount?: number;
  /** YYYY-MM-DD */
  date?: string;
}

export interface FixedExpense {
  id: number;
  user_id: number;
  name: string;
  category: string;
  amount: number;
  created_at: string;
}

export interface NewFixedExpense {
  name: string;
  category?: string;
  amount: number;
}

/**
 * Payload parcial de `PATCH /api/expenses/:id` (T-031). `category` é gravada
 * na forma canônica normalizada (T-028), igual à criação — enviar `''`
 * limpa a categoria.
 */
export interface FixedExpenseUpdate {
  name?: string;
  category?: string;
  amount?: number;
}

/**
 * Lançamento de despesa variável (gasto datado do dia a dia), distinto de
 * `FixedExpense` — que é um item fixo mensal sem data. Ver T-022.
 */
export interface ExpenseEntry {
  id: number;
  user_id: number;
  description: string;
  category: string;
  amount: number;
  /** YYYY-MM-DD */
  date: string;
  /**
   * Recorrência mensal que gerou este lançamento (T-035), ou `null` se ele foi
   * digitado à mão. Uma ocorrência materializada é um `expense_entries` normal:
   * pode ser editada/excluída individualmente, e excluí-la não a recria.
   */
  recurring_id: number | null;
  /**
   * T-084: id da transação no sistema de ORIGEM (`ofx:<FITID>`, `pluggy:<id>`)
   * ou `null` para lançamento digitado à mão. Único por usuário — é o que faz
   * reimportar o mesmo período não duplicar.
   */
  external_id: string | null;
  created_at: string;
}

export interface NewExpenseEntry {
  description: string;
  category?: string;
  amount: number;
  /** YYYY-MM-DD */
  date: string;
  /**
   * T-035: `true` cria também uma recorrência mensal a partir deste lançamento
   * (que passa a ser a ocorrência do mês de `date`). Não existe POST separado
   * de recorrência — ver `server/src/routes/recurringExpenses.ts`.
   */
  recurring?: boolean;
  /** Dia do mês das próximas ocorrências (1-31). Default: o dia de `date`. */
  dayOfMonth?: number;
  /**
   * T-084: id na origem, para importação idempotente. Repetido para o mesmo
   * usuário, o POST responde 409 `{ duplicate: true, entry }` em vez de criar um
   * segundo lançamento. Incompatível com `recurring: true` (400) — nenhum
   * importador cria recorrência. Omitido = lançamento manual (sem dedupe).
   */
  externalId?: string;
}

/**
 * Template de recorrência mensal de despesa variável (T-035). As ocorrências
 * são `ExpenseEntry` com `recurring_id` apontando para cá, materializadas sob
 * demanda quando um mês é consultado.
 */
export interface RecurringExpense {
  id: number;
  user_id: number;
  description: string;
  category: string;
  amount: number;
  /** 1-31; meses curtos usam o último dia (31 → 28/29 em fevereiro). */
  day_of_month: number;
  /** YYYY-MM — primeiro mês elegível; meses anteriores nunca são gerados. */
  start_month: string;
  /** 1 = ativa, 0 = encerrada (não gera mais ocorrências). */
  active: number;
  /** Momento do encerramento, ou `null` enquanto ativa. */
  ended_at: string | null;
  created_at: string;
}

/**
 * Corpo de `PATCH /api/recurring-expenses/:id`. Só `active: false` (encerrar) é
 * aceito — reativar responde 400, editar o template está fora do escopo.
 */
export interface RecurringExpenseUpdate {
  active?: boolean;
}

/**
 * Payload parcial de `PATCH /api/expense-entries/:id` (T-031). Editar `date`
 * pode mover o lançamento para outro mês — a lista mensal do cliente deve
 * remover o item quando a nova data sai do mês exibido.
 */
export interface ExpenseEntryUpdate {
  description?: string;
  category?: string;
  amount?: number;
  /** YYYY-MM-DD */
  date?: string;
}

/**
 * Um item de `GET /api/expense-entries/summary` (T-033): total de
 * lançamentos variáveis (`expense_entries`) de um mês `YYYY-MM`. Meses sem
 * nenhum lançamento não aparecem no array — o cliente é quem preenche os N
 * meses pedidos com 0 quando um mês não vem na resposta (ver
 * `buildMonthlyHistory` em `web/src/routes/expenseMonth.ts`).
 */
export interface ExpenseMonthSummaryItem {
  /** YYYY-MM */
  month: string;
  total: number;
}

export interface ExpenseMonthSummaryResponse {
  /** Ordenado ascendente por mês. Meses sem lançamentos ficam ausentes. */
  months: ExpenseMonthSummaryItem[];
}

export type SavingsEntryType = 'DEPOSIT' | 'WITHDRAW' | 'YIELD';

export interface SavingsEntry {
  id: number;
  user_id: number;
  type: SavingsEntryType;
  amount: number;
  date: string;
  note: string;
  created_at: string;
  /**
   * Etiqueta que amarrava as duas pernas de uma transferência poupança → meta
   * (T-041). Metas foi removida na T-091b1 e a transferência deixou de existir:
   * o campo sobrevive só como **procedência de dado legado** (nada novo é
   * gravado com ele). `null`/ausente = lançamento normal.
   *
   * Nunca foi invariante: nada é validado entre as pernas, o PATCH não aceita o
   * campo e cada perna sempre pôde ser editada/excluída sozinha.
   */
  transfer_group?: string | null;
}

export interface NewSavingsEntry {
  type: SavingsEntryType;
  amount: number;
  date: string;
  note?: string;
}

/**
 * Payload parcial de `PATCH /api/savings/:id` (T-031).
 *
 * O vínculo com meta saiu na T-091b1 (Metas foi removida do app): campo
 * desconhecido no corpo é ignorado, como no resto da API.
 */
export interface SavingsEntryUpdate {
  type?: SavingsEntryType;
  amount?: number;
  /** YYYY-MM-DD */
  date?: string;
  note?: string;
}

export interface SavingsSummary {
  balance: number;
  totalDeposits: number;
  totalYield: number;
  totalWithdrawals: number;
}

/**
 * Renda Fixa manual (T-091c/d, fatia c1) — irmã de Ações dentro de
 * Investimentos, dona da tabela `fixed_income_positions`
 * (`@vetor-wallet/fixed-income-core`).
 *
 * O vocabulário de `kind` foi aprovado pelo humano; mudar a lista é mudar o
 * CHECK do SQLite e o ENUM do Postgres junto.
 */
export type FixedIncomeKind =
  'CAIXINHA' | 'CDB' | 'LCI' | 'LCA' | 'TESOURO' | 'DEBENTURE' | 'CRI_CRA' | 'OUTRO';

/**
 * Indexador da taxa. O significado de `rate` depende dele:
 * `PRE` = % a.a.; `CDI` = % do CDI; `IPCA`/`SELIC` = spread % a.a.
 *
 * É só informativo: o app **não** estima rendimento a partir da taxa (decisão
 * do humano). O valor exibido é `current_value ?? invested_amount`.
 */
export type FixedIncomeRateType = 'PRE' | 'CDI' | 'IPCA' | 'SELIC';

/** Linha de `fixed_income_positions` como a API devolve (snake_case, como o resto). */
export interface FixedIncomePosition {
  id: number;
  user_id: number;
  name: string;
  kind: FixedIncomeKind;
  institution: string;
  invested_amount: number;
  /** YYYY-MM-DD */
  invested_at: string;
  /** YYYY-MM-DD; `null` = liquidez diária / sem vencimento. */
  maturity_date: string | null;
  rate_type: FixedIncomeRateType;
  rate: number;
  /** Saldo informado pelo usuário; `null` = só o valor aplicado é conhecido. */
  current_value: number | null;
  /** YYYY-MM-DD; presente se e somente se `current_value` estiver presente. */
  current_value_date: string | null;
  /**
   * Vínculo manual↔Pluggy (T-091d, fatia d3): `id` do investimento na Pluggy
   * que SUBSTITUI esta posição na exibição. `null` = sem vínculo. É só um
   * ponteiro anotado pelo usuário — nenhum dado da Pluggy é gravado, nada é
   * validado contra ela, e vínculo órfão não é limpo sozinho.
   */
  superseded_by_pluggy_investment_id: string | null;
  created_at: string;
}

/**
 * Corpo de `POST /api/fixed-income`. camelCase, como o resto dos corpos da API
 * (`externalId`, `walletId`); a resposta é a linha em snake_case.
 */
export interface NewFixedIncomePosition {
  name: string;
  kind: FixedIncomeKind;
  institution?: string;
  investedAmount: number;
  /** YYYY-MM-DD */
  investedAt: string;
  /** YYYY-MM-DD; ausente ou `null` = sem vencimento. */
  maturityDate?: string | null;
  rateType: FixedIncomeRateType;
  rate: number;
  /** Vem junto de `currentValueDate`, ou nenhum dos dois. */
  currentValue?: number | null;
  currentValueDate?: string | null;
}

/**
 * Corpo de `PATCH /api/fixed-income/:id` — parcial. `null` em `maturityDate`
 * limpa o vencimento; `null` no par `currentValue`/`currentValueDate` limpa o
 * saldo informado (o par vai junto, sempre).
 */
export interface FixedIncomePositionUpdate {
  name?: string;
  kind?: FixedIncomeKind;
  institution?: string;
  investedAmount?: number;
  investedAt?: string;
  maturityDate?: string | null;
  rateType?: FixedIncomeRateType;
  rate?: number;
  currentValue?: number | null;
  currentValueDate?: string | null;
  /**
   * Fatia d3: id do investimento na Pluggy que substitui esta posição; `null`
   * desfaz o vínculo. Só pelo PATCH — o POST não aceita (ignora o campo).
   */
  supersededByPluggyInvestmentId?: string | null;
}

/**
 * O `summary` de `GET /api/fixed-income`, em reais (somado em centavos
 * inteiros). `totalCurrent` usa `current_value ?? invested_amount` por posição.
 */
export interface FixedIncomeSummary {
  totalInvested: number;
  totalCurrent: number;
}

/**
 * Posição de Renda Fixa **lida ao vivo** da conexão bancária (Pluggy, T-091d
 * fatia d2). Nunca é gravada no banco (decisão do humano, 2026-10-21). O `id`
 * é o do investimento NA PLUGGY (fatia d3: alvo do vínculo
 * `superseded_by_pluggy_investment_id`), não um id nosso; `itemId` nunca desce.
 * Espelho de `PluggyFixedIncomePosition` do `pluggy-core`:
 * os dois mudam juntos. Tudo anulável; `currentValue: null` = a conexão não
 * informou saldo (não entra na soma). `subtype`/`rateType` vêm crus da Pluggy,
 * sem mapear para `FixedIncomeKind`/`FixedIncomeRateType`.
 */
export interface PluggyFixedIncomePosition {
  /** `id` do investimento na Pluggy; `null` se não veio. */
  id: string | null;
  name: string | null;
  subtype: string | null;
  institution: string | null;
  investedAmount: number | null;
  currentValue: number | null;
  /** YYYY-MM-DD */
  currentValueDate: string | null;
  /** YYYY-MM-DD */
  maturityDate: string | null;
  rateType: string | null;
  rate: number | null;
}

/** Resposta de `GET /api/fixed-income/pluggy` (T-091d, fatia d2). Sempre 200. */
export interface PluggyFixedIncomeResponse {
  /** `false` = integração desligada; nada foi consultado. */
  enabled: boolean;
  /** Quantas conexões bancárias o usuário tem. 0 = a tela fica como sem Pluggy. */
  connections: number;
  /** Conexões cuja leitura falhou AGORA; as posições delas não estão em `positions`. */
  failedConnections: number;
  positions: PluggyFixedIncomePosition[];
  /** Investimentos de outros tipos (ações, fundos...) que ainda não são exibidos. */
  otherInvestments: number;
}

/**
 * Resposta de `GET /api/pluggy/net-worth` (T-089e): saldo das contas `BANK`
 * da conexão bancária, lido AO VIVO — nunca gravado. Mesma doutrina de
 * `PluggyFixedIncomeResponse`: "saldo é posição, não lançamento", sempre 200,
 * isolamento de falha por item. Alimenta o "Patrimônio total" da Home
 * (`stockTotals.current + savingsBalance + totalBankBalance`).
 *
 * Só agrega o total: **não** desce saldo por conta nem nome de instituição —
 * é tudo que a Home precisa, e cada campo a mais é mais superfície de dado
 * sensível trafegando. `CREDIT` (cartão) nunca entra em `totalBankBalance`:
 * é dívida, não patrimônio.
 */
export interface PluggyNetWorthResponse {
  /** `false` = integração desligada; nada foi consultado. */
  enabled: boolean;
  /** Quantas conexões bancárias o usuário tem. 0 = a tela fica como sem Pluggy. */
  connections: number;
  /** Conexões cuja leitura falhou AGORA; o saldo delas não entra em `totalBankBalance`. */
  failedConnections: number;
  /** Soma dos saldos (em reais) das contas `BANK` lidas com sucesso. */
  totalBankBalance: number;
}

/**
 * Billing / assinatura (T-069; cartão recorrente desde a T-124, Pix só legado).
 *
 * ATENÇÃO — neste domínio (e SÓ neste) o dinheiro trafega em **centavos**
 * (`price_cents`, `amount_cents`), inteiro, e não em reais como o resto do app.
 * É a unidade da AbacatePay: manter a mesma representação evita divergência de
 * arredondamento entre o que registramos e o que o provedor cobrou. Formatar em
 * BRL é responsabilidade da UI (dividir por 100 na apresentação).
 */
export type PlanInterval = 'monthly' | 'yearly';

export interface Plan {
  id: number;
  /** Chave estável do plano (`pro_monthly`, `pro_yearly`). */
  code: string;
  name: string;
  description: string;
  /** Em CENTAVOS. */
  price_cents: number;
  interval: PlanInterval;
  active: boolean;
}

/**
 * - `pending`: assinatura criada, aguardando o pagamento do checkout.
 * - `active`: paga e dentro do período (`current_period_end` no futuro).
 * - `expired`: período venceu sem renovação.
 * - `canceled`: cancelada (o acesso segue até `current_period_end`, se no futuro).
 */
export type SubscriptionStatus = 'pending' | 'active' | 'expired' | 'canceled';

/** Uma assinatura por usuário (espelha a carteira única, T-050). */
export interface Subscription {
  id: number;
  plan_id: number;
  status: SubscriptionStatus;
  /** SQLite UTC format `'YYYY-MM-DD HH:MM:SS'`, ou null enquanto nunca houve pagamento confirmado. */
  current_period_end: string | null;
  created_at: string;
  /** T-124b2 (aditivos): `abacatepay_card`; NULL = Pix legado. */
  provider?: string | null;
  /** Status cru do provedor (cartão); NULL no Pix legado. */
  provider_status?: string | null;
  /** Quando foi cancelada (o acesso segue até `current_period_end`). */
  canceled_at?: string | null;
}

/** Checkout de cartão aberto: só a URL hospedada (ids do provedor não saem). */
export interface PendingCheckout {
  url: string;
  plan_id: number;
  created_at: string;
}

/**
 * Estado de billing do usuário logado. `billingEnabled` reflete a flag do
 * server (`BILLING_ENABLED`): quando false a UI não deve oferecer assinatura,
 * mesmo que existam planos cadastrados. O `pendingCharge` (QR Pix) saiu na
 * T-124c: só cartão recorrente.
 */
export interface MySubscriptionResponse {
  billingEnabled: boolean;
  subscription: Subscription | null;
  /** O plano da assinatura acima, já resolvido. */
  plan: Plan | null;
  /** T-124b2: checkout de cartão aberto. */
  pendingCheckout?: PendingCheckout | null;
  /** T-124b2: pago, mas a assinatura ainda não foi gravada (o `sync` corrige). */
  confirming?: boolean;
}

/** Resposta de `POST /api/subscriptions/sync`: o `/me` + falha do provedor. */
export interface SyncSubscriptionResponse extends MySubscriptionResponse {
  providerUnavailable?: boolean;
}

/**
 * Resposta de `POST /api/subscriptions` (T-124c): o cliente redireciona para
 * `checkout.url` (página hospedada da AbacatePay). `checkout.id` é o id LOCAL.
 */
export interface CreateSubscriptionResponse {
  subscription: Subscription | null;
  checkout: { id: number; url: string };
}

// ── Integração Pluggy no app (T-089b/c) ──────────────────────────────────────

/** Uma conexão bancária do usuário, como a UI a exibe. */
export interface PluggyItemView {
  itemId: string;
  connectorId: number | null;
  connectorName: string | null;
  status: string;
  createdAt: string;
  updatedAt: string;
}

/**
 * Estado da integração para o usuário logado.
 *
 * `enabled` reflete o gate da integração no server (T-089b) e é a ÚNICA fonte
 * do estado no cliente: o web nunca lê uma cópia da flag em `VITE_*`. Flag
 * duplicada em dois `.env` diverge, e a cópia do cliente é trivialmente
 * burlável — quem bloqueia de verdade é a rota.
 */
export interface PluggyStatusResponse {
  enabled: boolean;
  items: PluggyItemView[];
}

export interface PluggyConnectTokenResponse {
  accessToken: string;
}

/**
 * `append` grava por cima do que existe, deduplicando por `external_id` (T-084).
 * `replace` APAGA todos os lançamentos do usuário — renda, despesa e poupança,
 * manuais inclusive — antes de importar. Ver `wipeUserFinancialEntries`.
 */
export type PluggyImportMode = 'append' | 'replace';

/** Uma linha do relatório de importação, no vocabulário do bank-import-core. */
export interface PluggySyncLine {
  status: 'imported' | 'duplicated' | 'rejected' | 'skipped' | 'internal' | 'previewed';
  transactionId?: string;
  date?: string;
  amount?: number;
  description?: string;
  entryType?: 'income' | 'expense';
  reason?: string;
  entryId?: number;
}

export interface PluggySyncTotalsView {
  imported: number;
  duplicated: number;
  rejected: number;
  skipped: number;
  internal: number;
  previewed: number;
}

/** O que foi apagado no modo `replace`; ausente no `append`. */
export interface PluggyWipeReport {
  incomeEntries: number;
  expenseEntries: number;
  savingsEntries: number;
}

export interface PluggySyncResponse {
  mode: PluggyImportMode;
  dateFrom: string;
  totals: PluggySyncTotalsView;
  /** Falhas por item/conta — a sincronização não aborta, reporta. */
  failures: number;
  /** Mensagens das falhas, para a UI não dizer só "1 falha". */
  errors: string[];
  transactions: PluggySyncLine[];
  wiped?: PluggyWipeReport;
}
