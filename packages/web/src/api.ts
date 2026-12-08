import type {
  NewOperation,
  Operation,
  PortfolioSummary,
  PortfolioHistoryResponse,
  CsvImportResult,
  AlertRule,
  NewAlertRule,
  BenchmarkData,
  BenchmarkHistoryResponse,
  User,
  TickersResponse,
  QuoteSnapshot,
  MarketSearchResponse,
  MarketTodayResponse,
  TickerHistory,
  Wallet,
  NewWallet,
  IncomeSource,
  NewIncomeSource,
  IncomeSourceUpdate,
  IncomeEntry,
  NewIncomeEntry,
  IncomeEntryUpdate,
  FixedExpense,
  NewFixedExpense,
  FixedExpenseUpdate,
  ExpenseEntry,
  NewExpenseEntry,
  ExpenseEntryUpdate,
  ExpenseMonthSummaryResponse,
  RecurringExpense,
  SavingsEntry,
  NewSavingsEntry,
  SavingsEntryUpdate,
  SavingsSummary,
  FixedIncomePosition,
  NewFixedIncomePosition,
  FixedIncomePositionUpdate,
  FixedIncomeSummary,
  PluggyFixedIncomeResponse,
  PluggyNetWorthResponse,
  Plan,
  MySubscriptionResponse,
  CreateSubscriptionResponse,
  SyncSubscriptionResponse,
  OfxImportResult,
  PluggyStatusResponse,
  PluggyItemView,
  PluggyConnectTokenResponse,
  PluggyImportMode,
  PluggySyncResponse,
  RegisterResult,
} from '@vetor-wallet/shared';

const BASE = import.meta.env.VITE_API_URL ?? 'http://localhost:3001';

async function apiFetch(input: string, init?: RequestInit): Promise<Response> {
  const res = await fetch(`${BASE}${input}`, { ...init, credentials: 'include' });
  if (res.status === 401) {
    window.dispatchEvent(new Event('auth:unauthorized'));
  }
  // T-072: 402 é o sinal do backend de "assinatura obrigatória" (billing
  // gate — ver docs/decisions/billing.md). `res.clone()` é obrigatório: o
  // corpo só pode ser lido uma vez e o CHAMADOR desta função ainda precisa
  // ler o body original (mensagem de erro etc.) — sem o clone, o segundo
  // `.json()` explodiria com "body stream already read".
  if (res.status === 402) {
    try {
      const body = await res.clone().json();
      if (body?.code === 'SUBSCRIPTION_REQUIRED') {
        window.dispatchEvent(new Event('billing:subscription-required'));
      }
    } catch {
      /* corpo não é JSON — nada a sinalizar */
    }
  }
  return res;
}

// ── Auth ─────────────────────────────────────────────────────────────────────

/**
 * Erro de uma rota de `/api/auth/*` preservando o `code` do backend (T-106).
 *
 * A mensagem sozinha não basta: o fluxo do cadastro depende de distinguir
 * "senha errada" de "cadastro ainda não confirmado" (`USER_NOT_CONFIRMED`), e
 * comparar texto em português para decidir navegação quebra no dia em que
 * alguém reescrever a frase. O `code` é o contrato estável — ver
 * `cognitoErrorResponse` no rest-api.
 */
export class AuthApiError extends Error {
  readonly code: string | null;

  constructor(message: string, code: string | null) {
    super(message);
    this.name = 'AuthApiError';
    this.code = code;
  }
}

async function authError(res: Response, fallback: string): Promise<AuthApiError> {
  const body = await res.json().catch(() => ({}) as { error?: string; code?: string });
  return new AuthApiError(body.error ?? fallback, body.code ?? null);
}

export async function getMe(): Promise<User | null> {
  const res = await apiFetch('/api/auth/me');
  if (res.status === 401) return null;
  if (!res.ok) throw new Error('Falha ao verificar sessão');
  return res.json();
}

export async function login(email: string, password: string): Promise<User> {
  const res = await apiFetch('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  if (!res.ok) throw await authError(res, 'Falha ao entrar');
  return res.json();
}

/**
 * Cadastro (T-106: quem cria a conta é o AWS Cognito).
 *
 * A resposta tem **dois desfechos** — 201 já autenticado ou 202 aguardando o
 * código enviado por e-mail —, e é por isso que o retorno é `RegisterResult` e
 * não `User`. Quem interpreta é `interpretRegisterResult` (routes/authRegister),
 * para a decisão ficar testável fora do componente.
 */
export async function register(email: string, password: string): Promise<RegisterResult> {
  const res = await apiFetch('/api/auth/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  if (!res.ok) throw await authError(res, 'Falha ao registrar');
  return res.json();
}

/**
 * Confirma o cadastro com o código de 6 dígitos enviado por e-mail (T-106).
 *
 * Responde 204 e **não cria sessão**: o código chegou por e-mail e não prova
 * posse da senha, então o passo seguinte é o login normal.
 */
export async function confirmSignUp(email: string, code: string): Promise<void> {
  const res = await apiFetch('/api/auth/confirm', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, code }),
  });
  if (!res.ok) throw await authError(res, 'Falha ao confirmar o cadastro');
}

/** Reenvia o código de confirmação (T-106): o código do Cognito expira. */
export async function resendConfirmationCode(email: string): Promise<void> {
  const res = await apiFetch('/api/auth/resend-code', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email }),
  });
  if (!res.ok) throw await authError(res, 'Falha ao reenviar o codigo');
}

/**
 * Inicia a recuperação de senha (T-108b, consumindo a rota da T-108a).
 *
 * O backend responde **204 sempre** — inclusive quando o e-mail não tem
 * cadastro no pool — para não virar um oráculo de contas. Esta função não tem
 * como saber se "deu certo" no sentido de "o e-mail existe": só sabe que o
 * pedido chegou ao servidor. Quem decide o texto honesto é a tela
 * (`AuthPage`), não este módulo.
 */
export async function forgotPassword(email: string): Promise<void> {
  const res = await apiFetch('/api/auth/forgot-password', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email }),
  });
  if (!res.ok) throw await authError(res, 'Falha ao iniciar a recuperação de senha');
}

/**
 * Fecha a recuperação de senha com o código do e-mail e a senha nova
 * (T-108b, rota da T-108a; T-115 diferenciou o desfecho).
 *
 * O backend mascara em 204 só o que vazaria existência de conta
 * (`userNotFound` e qualquer erro inesperado) — **mas responde 400 com
 * mensagem própria para código errado/vencido e para senha fraca**, porque o
 * usuário já sabe o código/senha que ele mesmo digitou e isso não é um oráculo
 * de conta. Esta função lança `AuthApiError` com essa mensagem para esses dois
 * casos, igual a qualquer outra rota de auth; só um 204 significa "pode ter
 * dado certo, sem confirmar".
 */
export async function resetPassword(params: {
  email: string;
  code: string;
  newPassword: string;
}): Promise<void> {
  const res = await apiFetch('/api/auth/reset-password', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  if (!res.ok) throw await authError(res, 'Falha ao trocar a senha');
}

export async function logout(): Promise<void> {
  await apiFetch('/api/auth/logout', { method: 'POST' });
}

/**
 * Edição parcial do perfil (T-093, endpoint da T-092): só `name`/`phone`.
 * Mesmo padrão dos demais PATCH — corpo vazio → 400; `null` limpa o campo.
 */
export async function updateMe(update: {
  name?: string | null;
  phone?: string | null;
}): Promise<User> {
  const res = await apiFetch('/api/auth/me', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(update),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: 'Erro desconhecido' }));
    throw new Error(err.error ?? 'Falha ao atualizar dados');
  }
  return res.json();
}

/**
 * Troca de senha (T-094): `POST /api/auth/change-password`, requer sessão.
 * Mensagem genérica quando a senha atual está errada (mesma cautela do login).
 */
export async function changePassword(currentPassword: string, newPassword: string): Promise<void> {
  const res = await apiFetch('/api/auth/change-password', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ currentPassword, newPassword }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: 'Erro desconhecido' }));
    throw new Error(err.error ?? 'Falha ao trocar a senha');
  }
}

// ── Tickers ───────────────────────────────────────────────────────────────────

export async function searchTickers(query: string): Promise<TickersResponse> {
  const res = await apiFetch(`/api/tickers?search=${encodeURIComponent(query)}`);
  if (!res.ok) return { results: [], listAvailable: false };
  return res.json();
}

// ── Wallets ───────────────────────────────────────────────────────────────────

export async function getWallets(): Promise<Wallet[]> {
  const res = await apiFetch('/api/wallets');
  if (!res.ok) throw new Error('Falha ao buscar carteiras');
  return res.json();
}

export async function createWallet(wallet: NewWallet): Promise<Wallet> {
  const res = await apiFetch('/api/wallets', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(wallet),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: 'Erro' }));
    throw new Error(err.error);
  }
  return res.json();
}

// ── Operations ────────────────────────────────────────────────────────────────

/**
 * T-050b: sem parâmetro de carteira. O escopo das operações é o USUÁRIO —
 * o server ignora `?walletId=` desde a T-050a e agrega tudo.
 */
export async function getOperations(): Promise<Operation[]> {
  const res = await apiFetch('/api/operations');
  if (!res.ok) throw new Error('Falha ao buscar operações');
  return res.json();
}

/** T-050b: sem `wallet_id` — a operação nasce sempre na carteira padrão. */
export async function createOperation(op: NewOperation): Promise<Operation> {
  const res = await apiFetch('/api/operations', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(op),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: 'Erro desconhecido' }));
    throw new Error(err.error ?? 'Falha ao criar operação');
  }
  return res.json();
}

export async function deleteOperation(id: number): Promise<void> {
  const res = await apiFetch(`/api/operations/${id}`, { method: 'DELETE' });
  if (!res.ok) throw new Error('Falha ao remover operação');
}

/** T-050b: consolidado do usuário — sem filtro de carteira (ver T-050a). */
export async function getPortfolio(): Promise<PortfolioSummary> {
  const res = await apiFetch('/api/portfolio');
  if (!res.ok) throw new Error('Falha ao buscar carteira');
  return res.json();
}

/**
 * Série histórica diária valor × custo da carteira (T-058a/b) —
 * `?days=` (padrão 90 no server; faixa 1..365). Dias sem preço conhecido ou
 * anteriores à primeira operação ficam ausentes de `points` — quem consome
 * não deve assumir série contígua.
 */
export async function getPortfolioHistory(days?: number): Promise<PortfolioHistoryResponse> {
  const qs = days !== undefined ? `?days=${encodeURIComponent(String(days))}` : '';
  const res = await apiFetch(`/api/portfolio/history${qs}`);
  if (!res.ok) throw new Error('Falha ao buscar o histórico da carteira');
  return res.json();
}

export async function getAlertRules(): Promise<AlertRule[]> {
  const res = await apiFetch('/api/alerts');
  if (!res.ok) throw new Error('Falha ao buscar alertas');
  return res.json();
}

export async function createAlertRule(rule: NewAlertRule): Promise<AlertRule> {
  const res = await apiFetch('/api/alerts', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(rule),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: 'Erro desconhecido' }));
    throw new Error(err.error ?? 'Falha ao criar alerta');
  }
  return res.json();
}

export async function deleteAlertRule(id: number): Promise<void> {
  const res = await apiFetch(`/api/alerts/${id}`, { method: 'DELETE' });
  if (!res.ok) throw new Error('Falha ao remover alerta');
}

export async function getBenchmarks(): Promise<BenchmarkData> {
  const res = await apiFetch('/api/benchmarks');
  if (!res.ok) throw new Error('Falha ao buscar benchmarks');
  return res.json();
}

/**
 * Séries diárias de CDI/Ibovespa da MESMA janela do histórico da carteira
 * (T-068). `days` segue a mesma faixa de `getPortfolioHistory`.
 */
export async function getBenchmarkHistory(days?: number): Promise<BenchmarkHistoryResponse> {
  const qs = days !== undefined ? `?days=${encodeURIComponent(String(days))}` : '';
  const res = await apiFetch(`/api/benchmarks/history${qs}`);
  if (!res.ok) throw new Error('Falha ao buscar o histórico dos benchmarks');
  return res.json();
}

export async function getSnapshots(
  ticker: string,
  from?: string,
  to?: string
): Promise<QuoteSnapshot[]> {
  const params = new URLSearchParams();
  if (from) params.set('from', from);
  if (to) params.set('to', to);
  const qs = params.toString() ? `?${params.toString()}` : '';
  const res = await apiFetch(`/api/snapshots/${encodeURIComponent(ticker)}${qs}`);
  if (!res.ok) throw new Error('Falha ao buscar histórico de cotações');
  return res.json();
}

/** T-050b: sem `?walletId=` — o server grava na carteira padrão do usuário. */
export async function importCsv(csvText: string): Promise<CsvImportResult> {
  const res = await apiFetch('/api/import', {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain' },
    body: csvText,
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: 'Erro desconhecido' }));
    throw new Error(err.error ?? 'Falha ao importar CSV');
  }
  return res.json();
}

// ── Renda mensal ──────────────────────────────────────────────────────────────

export async function getIncomeSources(): Promise<IncomeSource[]> {
  const res = await apiFetch('/api/income');
  if (!res.ok) throw new Error('Falha ao buscar fontes de renda');
  return res.json();
}

export async function createIncomeSource(income: NewIncomeSource): Promise<IncomeSource> {
  const res = await apiFetch('/api/income', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(income),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: 'Erro desconhecido' }));
    throw new Error(err.error ?? 'Falha ao criar fonte de renda');
  }
  return res.json();
}

/** Edição parcial (T-031): só os campos informados são alterados. */
export async function updateIncomeSource(
  id: number,
  update: IncomeSourceUpdate
): Promise<IncomeSource> {
  const res = await apiFetch(`/api/income/${id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(update),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: 'Erro desconhecido' }));
    throw new Error(err.error ?? 'Falha ao atualizar fonte de renda');
  }
  return res.json();
}

export async function deleteIncomeSource(id: number): Promise<void> {
  const res = await apiFetch(`/api/income/${id}`, { method: 'DELETE' });
  if (!res.ok) throw new Error('Falha ao remover fonte de renda');
}

// ── Lançamentos de renda variável ─────────────────────────────────────────────

/**
 * Lista as rendas variáveis de um mês (`YYYY-MM`) — T-036. Sem `month`, o
 * server usa o mês corrente e devolve qual mês respondeu.
 */
export async function getIncomeEntries(
  month?: string
): Promise<{ month: string; entries: IncomeEntry[] }> {
  const qs = month ? `?month=${encodeURIComponent(month)}` : '';
  const res = await apiFetch(`/api/income-entries${qs}`);
  if (!res.ok) throw new Error('Falha ao buscar rendas do mês');
  return res.json();
}

export async function createIncomeEntry(entry: NewIncomeEntry): Promise<IncomeEntry> {
  const res = await apiFetch('/api/income-entries', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(entry),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: 'Erro desconhecido' }));
    throw new Error(err.error ?? 'Falha ao criar renda do mês');
  }
  return res.json();
}

/**
 * Edição parcial (padrão T-031). Editar `date` pode mover o lançamento para
 * outro mês — quem exibe a lista mensal deve tirar o item da lista.
 */
export async function updateIncomeEntry(
  id: number,
  update: IncomeEntryUpdate
): Promise<IncomeEntry> {
  const res = await apiFetch(`/api/income-entries/${id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(update),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: 'Erro desconhecido' }));
    throw new Error(err.error ?? 'Falha ao atualizar renda do mês');
  }
  return res.json();
}

export async function deleteIncomeEntry(id: number): Promise<void> {
  const res = await apiFetch(`/api/income-entries/${id}`, { method: 'DELETE' });
  if (!res.ok) throw new Error('Falha ao remover renda do mês');
}

// ── Despesas fixas ────────────────────────────────────────────────────────────

export async function getFixedExpenses(): Promise<FixedExpense[]> {
  const res = await apiFetch('/api/expenses');
  if (!res.ok) throw new Error('Falha ao buscar despesas fixas');
  return res.json();
}

export async function createFixedExpense(expense: NewFixedExpense): Promise<FixedExpense> {
  const res = await apiFetch('/api/expenses', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(expense),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: 'Erro desconhecido' }));
    throw new Error(err.error ?? 'Falha ao criar despesa fixa');
  }
  return res.json();
}

/** Edição parcial (T-031). `category` volta normalizada pelo server (T-028). */
export async function updateFixedExpense(
  id: number,
  update: FixedExpenseUpdate
): Promise<FixedExpense> {
  const res = await apiFetch(`/api/expenses/${id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(update),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: 'Erro desconhecido' }));
    throw new Error(err.error ?? 'Falha ao atualizar despesa fixa');
  }
  return res.json();
}

export async function deleteFixedExpense(id: number): Promise<void> {
  const res = await apiFetch(`/api/expenses/${id}`, { method: 'DELETE' });
  if (!res.ok) throw new Error('Falha ao remover despesa fixa');
}

// ── Lançamentos de despesas variáveis ─────────────────────────────────────────

/**
 * Lista os lançamentos variáveis de um mês (`YYYY-MM`). Sem `month`, o server
 * usa o mês corrente e devolve qual mês respondeu.
 */
export async function getExpenseEntries(
  month?: string
): Promise<{ month: string; entries: ExpenseEntry[] }> {
  const qs = month ? `?month=${encodeURIComponent(month)}` : '';
  const res = await apiFetch(`/api/expense-entries${qs}`);
  if (!res.ok) throw new Error('Falha ao buscar lançamentos de despesas');
  return res.json();
}

export async function createExpenseEntry(entry: NewExpenseEntry): Promise<ExpenseEntry> {
  const res = await apiFetch('/api/expense-entries', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(entry),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: 'Erro desconhecido' }));
    throw new Error(err.error ?? 'Falha ao criar lançamento de despesa');
  }
  return res.json();
}

/**
 * Importação de extrato OFX (T-085/T-086). O corpo é os bytes CRUS do arquivo
 * — CRÍTICO não mandar `Content-Type: application/json`, senão o
 * `express.json()` global consome o stream e a rota vê corpo vazio. O server
 * decide o charset pelo header OFX; por isso o caller lê o arquivo como
 * `ArrayBuffer`, não `file.text()` (pré-decodificar como UTF-8 no browser
 * corromperia extratos em cp1252).
 */
export async function importOfx(fileBytes: ArrayBuffer): Promise<OfxImportResult> {
  const res = await apiFetch('/api/import/ofx', {
    method: 'POST',
    headers: { 'Content-Type': 'application/octet-stream' },
    body: fileBytes,
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: 'Erro desconhecido' }));
    throw new Error(err.error ?? 'Falha ao importar extrato OFX');
  }
  return res.json();
}

/**
 * Edição parcial (T-031). Editar `date` pode mover o lançamento para outro mês
 * — quem exibe a lista mensal deve tirar o item quando a nova data sai do mês.
 */
export async function updateExpenseEntry(
  id: number,
  update: ExpenseEntryUpdate
): Promise<ExpenseEntry> {
  const res = await apiFetch(`/api/expense-entries/${id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(update),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: 'Erro desconhecido' }));
    throw new Error(err.error ?? 'Falha ao atualizar lançamento de despesa');
  }
  return res.json();
}

export async function deleteExpenseEntry(id: number): Promise<void> {
  const res = await apiFetch(`/api/expense-entries/${id}`, { method: 'DELETE' });
  if (!res.ok) throw new Error('Falha ao remover lançamento de despesa');
}

/**
 * Histórico mensal (T-033): total de lançamentos variáveis por mês, dos
 * últimos `months` meses até `endMonth` (default: mês corrente do SERVER;
 * cap 24 meses). Meses sem lançamentos não vêm na resposta — ver
 * `buildMonthlyHistory`. `endMonth` (T-049) deixa o cliente ancorar a janela
 * no PRÓPRIO fuso em vez do fuso do processo do server — ver `DespesasPage`,
 * que envia `currentMonthKey()`.
 */
export async function getExpenseEntriesSummary(
  months?: number,
  endMonth?: string
): Promise<ExpenseMonthSummaryResponse> {
  const params = new URLSearchParams();
  if (months !== undefined) params.set('months', String(months));
  if (endMonth !== undefined) params.set('endMonth', endMonth);
  const qs = params.toString() ? `?${params.toString()}` : '';
  const res = await apiFetch(`/api/expense-entries/summary${qs}`);
  if (!res.ok) throw new Error('Falha ao buscar histórico de despesas');
  return res.json();
}

// ── Recorrências mensais de despesa (T-035) ───────────────────────────────────

/**
 * Lista as recorrências ATIVAS. Encerradas não voltam nesta lista — as
 * ocorrências que elas já geraram continuam como lançamentos normais.
 */
export async function getRecurringExpenses(): Promise<RecurringExpense[]> {
  const res = await apiFetch('/api/recurring-expenses');
  if (!res.ok) throw new Error('Falha ao buscar recorrências');
  return res.json();
}

/**
 * Encerra uma recorrência: para de gerar ocorrências futuras, mantendo as já
 * materializadas. Não há criação aqui — uma recorrência nasce em
 * `createExpenseEntry({ recurring: true })`.
 */
export async function endRecurringExpense(id: number): Promise<void> {
  const res = await apiFetch(`/api/recurring-expenses/${id}`, { method: 'DELETE' });
  if (!res.ok) throw new Error('Falha ao encerrar recorrência');
}

// ── Poupança / reserva ────────────────────────────────────────────────────────

export async function getSavings(): Promise<{ entries: SavingsEntry[]; summary: SavingsSummary }> {
  const res = await apiFetch('/api/savings');
  if (!res.ok) throw new Error('Falha ao buscar lançamentos de poupança');
  return res.json();
}

export async function createSavingsEntry(entry: NewSavingsEntry): Promise<SavingsEntry> {
  const res = await apiFetch('/api/savings', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(entry),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: 'Erro desconhecido' }));
    throw new Error(err.error ?? 'Falha ao criar lançamento de poupança');
  }
  return res.json();
}

/** Edição parcial de um lançamento de poupança (T-031). */
export async function updateSavingsEntry(
  id: number,
  update: SavingsEntryUpdate
): Promise<SavingsEntry> {
  const res = await apiFetch(`/api/savings/${id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(update),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: 'Erro desconhecido' }));
    throw new Error(err.error ?? 'Falha ao atualizar lançamento de poupança');
  }
  return res.json();
}

export async function deleteSavingsEntry(id: number): Promise<void> {
  const res = await apiFetch(`/api/savings/${id}`, { method: 'DELETE' });
  if (!res.ok) throw new Error('Falha ao remover lançamento de poupança');
}

// ── Renda Fixa manual (T-091c/d, fatia c2) ───────────────────────────────────

export async function getFixedIncome(): Promise<{
  positions: FixedIncomePosition[];
  summary: FixedIncomeSummary;
}> {
  const res = await apiFetch('/api/fixed-income');
  if (!res.ok) throw new Error('Falha ao buscar posições de renda fixa');
  return res.json();
}

export async function createFixedIncomePosition(
  position: NewFixedIncomePosition
): Promise<FixedIncomePosition> {
  const res = await apiFetch('/api/fixed-income', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(position),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: 'Erro desconhecido' }));
    throw new Error(err.error ?? 'Falha ao criar posição de renda fixa');
  }
  return res.json();
}

/** Edição parcial (mesmo padrão T-031 do resto da API). */
export async function updateFixedIncomePosition(
  id: number,
  update: FixedIncomePositionUpdate
): Promise<FixedIncomePosition> {
  const res = await apiFetch(`/api/fixed-income/${id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(update),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: 'Erro desconhecido' }));
    throw new Error(err.error ?? 'Falha ao atualizar posição de renda fixa');
  }
  return res.json();
}

export async function deleteFixedIncomePosition(id: number): Promise<void> {
  const res = await apiFetch(`/api/fixed-income/${id}`, { method: 'DELETE' });
  if (!res.ok) throw new Error('Falha ao remover posição de renda fixa');
}

/**
 * Renda Fixa da conexão bancária, lida AO VIVO (T-091d, fatia d2) — nunca
 * gravada. Chamada separada de `getFixedIncome` de propósito: falhar aqui não
 * pode derrubar a RF manual.
 */
export async function getPluggyFixedIncome(): Promise<PluggyFixedIncomeResponse> {
  const res = await apiFetch('/api/fixed-income/pluggy');
  if (!res.ok) throw new Error('Falha ao ler a renda fixa da conexão bancária');
  return res.json();
}

// ── Billing / assinatura (T-072; cartão recorrente desde a T-124c) ───────────

export async function getPlans(): Promise<Plan[]> {
  const res = await apiFetch('/api/plans');
  if (!res.ok) throw new Error('Falha ao buscar planos');
  return res.json();
}

export async function getMySubscription(): Promise<MySubscriptionResponse> {
  const res = await apiFetch('/api/subscriptions/me');
  if (!res.ok) throw new Error('Falha ao buscar assinatura');
  return res.json();
}

/** Erro de billing com o `code` do backend (o chamador escolhe a mensagem por ele). */
async function billingError(res: Response, fallback: string): Promise<Error & { code?: string }> {
  const err = await res.json().catch(() => ({ error: 'Erro desconhecido' }));
  const e = new Error(err.error ?? fallback) as Error & { code?: string };
  e.code = err.code;
  return e;
}

/**
 * Abre (ou reaproveita) o checkout de assinatura no CARTÃO (T-124c) e devolve a
 * URL hospedada da AbacatePay para redirecionar. O chamador inspeciona o `code`
 * do erro: 409 `ALREADY_SUBSCRIBED` / `CHECKOUT_IN_PROGRESS` /
 * `ACTIVATION_PENDING`, 502 `PAYMENT_PROVIDER_ERROR` / `BILLING_NOT_CONFIGURED`,
 * 503 `BILLING_NOT_CONFIGURED`.
 */
export async function createSubscription(planId: number): Promise<CreateSubscriptionResponse> {
  const res = await apiFetch('/api/subscriptions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ planId }),
  });
  if (!res.ok) throw await billingError(res, 'Falha ao assinar o plano');
  return res.json();
}

/**
 * Reconcilia com a AbacatePay (o servidor faz o throttling) e devolve o `/me`.
 * `providerUnavailable` = o provedor não respondeu; o estado local vem mesmo assim.
 */
export async function syncSubscription(): Promise<SyncSubscriptionResponse> {
  const res = await apiFetch('/api/subscriptions/sync', { method: 'POST' });
  if (!res.ok) throw await billingError(res, 'Falha ao atualizar a assinatura');
  return res.json();
}

/** URL do portal do cliente na AbacatePay (trocar cartão, cancelar no fim do ciclo). */
export async function openCustomerPortal(): Promise<{ url: string }> {
  const res = await apiFetch('/api/subscriptions/portal', { method: 'POST' });
  if (!res.ok) throw await billingError(res, 'Falha ao abrir o portal da assinatura');
  return res.json();
}

// ── Pluggy / Open Finance (T-089b/c) ─────────────────────────────────────────

/**
 * Estado da integração. É a ÚNICA fonte do `enabled` no cliente — não existe
 * cópia da flag em `VITE_*` de propósito: duas cópias divergem e a do cliente é
 * burlável (quem bloqueia é a rota).
 */
export async function getPluggyStatus(): Promise<PluggyStatusResponse> {
  const res = await apiFetch('/api/pluggy/status');
  if (!res.ok) throw new Error('Falha ao consultar a integração bancária');
  return res.json();
}

/**
 * Saldo das contas BANK da conexão bancária, lido AO VIVO (T-089e) — nunca
 * gravado. Chamada separada de `getPluggyStatus`/`getSavings` de propósito:
 * falhar aqui não pode derrubar o patrimônio total da Home, que cai para
 * ações + poupança do app (mesmo isolamento de `getPluggyFixedIncome`).
 */
export async function getPluggyNetWorth(): Promise<PluggyNetWorthResponse> {
  const res = await apiFetch('/api/pluggy/net-worth');
  if (!res.ok) throw new Error('Falha ao ler o saldo da conexão bancária');
  return res.json();
}

export async function createPluggyConnectToken(itemId?: string): Promise<string> {
  const res = await apiFetch('/api/pluggy/connect-token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(itemId ? { itemId } : {}),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: 'Erro desconhecido' }));
    throw new Error(err.error ?? 'Falha ao iniciar a conexão com o banco');
  }
  const body: PluggyConnectTokenResponse = await res.json();
  return body.accessToken;
}

export async function linkPluggyItem(params: {
  itemId: string;
  connectorId?: number | null;
  connectorName?: string | null;
  status?: string | null;
}): Promise<PluggyItemView> {
  const res = await apiFetch('/api/pluggy/items', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: 'Erro desconhecido' }));
    throw new Error(err.error ?? 'Falha ao registrar a conexão');
  }
  return res.json();
}

export async function unlinkPluggyItem(itemId: string): Promise<void> {
  const res = await apiFetch(`/api/pluggy/items/${encodeURIComponent(itemId)}`, {
    method: 'DELETE',
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: 'Erro desconhecido' }));
    throw new Error(err.error ?? 'Falha ao desconectar o banco');
  }
}

/**
 * Dispara a importação. `mode: 'replace'` APAGA todos os lançamentos do usuário
 * antes de importar (ver `replaceWarnings` em `routes/pluggyImport.ts`).
 */
export async function syncPluggy(params: {
  mode: PluggyImportMode;
  dateFrom?: string;
}): Promise<PluggySyncResponse> {
  const res = await apiFetch('/api/pluggy/sync', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: 'Erro desconhecido' }));
    throw new Error(err.error ?? 'Falha ao importar os dados do banco');
  }
  return res.json();
}

/** "Mercado hoje" (brapi `/quote/list`, com atraso): altas, baixas e mais negociadas. */
export async function getMarketToday(): Promise<MarketTodayResponse> {
  const res = await apiFetch('/api/market/today');
  if (!res.ok) throw new Error('Falha ao buscar o mercado de hoje');
  return res.json();
}

/**
 * Histórico diário (até 3 meses) de um ticker para os gráficos de
 * `/investimentos/acoes`. O servidor cacheia por horas (cota da brapi); quem
 * coordena as chamadas no web é `components/tickerHistory.ts` (cache + limite
 * de concorrência) — não chame direto de componente.
 */
export async function getTickerHistory(ticker: string): Promise<TickerHistory> {
  const res = await apiFetch(`/api/market/history/${encodeURIComponent(ticker)}`);
  if (!res.ok) throw new Error(`Histórico indisponível (${res.status})`);
  return res.json();
}

/**
 * Busca de ativos por ticker ou nome (T-126). Lê só o catálogo do nosso banco
 * (o servidor não chama a brapi); o `signal` cancela a requisição obsoleta.
 */
export async function searchMarket(q: string, signal?: AbortSignal): Promise<MarketSearchResponse> {
  const res = await apiFetch(`/api/market/search?q=${encodeURIComponent(q)}`, { signal });
  if (!res.ok) throw new Error(`Busca indisponível (${res.status})`);
  return res.json();
}
