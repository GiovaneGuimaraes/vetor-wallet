import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import session from 'express-session';
import { initDb, db, SqliteSessionStore } from '@vetor-wallet/db';
import operationsRouter from './routes/operations';
import portfolioRouter from './routes/portfolio';
import importRouter from './routes/import';
import importOfxRouter from './routes/importOfx';
import alertsRouter from './routes/alerts';
import benchmarksRouter from './routes/benchmarks';
import authRouter from './auth/router';
import tickersRouter from './routes/tickers';
import snapshotsRouter from './routes/snapshots';
import walletsRouter from './routes/wallets';
import incomeRouter from './routes/income';
import incomeEntriesRouter from './routes/incomeEntries';
import expensesRouter from './routes/expenses';
import expenseEntriesRouter from './routes/expenseEntries';
import recurringExpensesRouter from './routes/recurringExpenses';
import savingsRouter from './routes/savings';
import fixedIncomeRouter from './routes/fixedIncome';
import plansRouter from './routes/plans';
import subscriptionsRouter from './routes/subscriptions';
import webhooksRouter from './routes/webhooks';
import pluggyRouter from './routes/pluggy';
import marketRouter from './routes/market';
import { errorHandler } from './middleware/errorHandler';
import { requestLogger } from './middleware/requestLogger';
import { catchUpIfNeeded } from '@vetor-wallet/portfolio-core';
import { createSqliteQuery } from '@vetor-wallet/query';
import { createMarketDataTrigger } from './middleware/marketDataTrigger';
import { runMarketDataCollection } from './marketData';

const app = express();

// T-125b2 — coleta de dados de mercado SEM cron: no boot e na 1ª requisição
// autenticada de cada fase do dia BRT (antes/depois de 18:15). Na fase pós-
// fechamento dispara também o snapshot da carteira (`catchUpIfNeeded`).
const marketDataTrigger = createMarketDataTrigger({
  collect: runMarketDataCollection,
  catchUp: () => catchUpIfNeeded({ query: createSqliteQuery(db) }),
});

const allowedOrigin = process.env.ALLOWED_ORIGIN ?? 'http://localhost:5173';

app.use(cors({ origin: allowedOrigin, credentials: true }));
// T-122 — logo no começo: mede a request inteira (webhook incluso).
app.use(requestLogger);
// T-070 — ORDEM CRÍTICA: o webhook da AbacatePay verifica um HMAC sobre os
// BYTES do corpo e por isso usa `express.raw`. Ele precisa vir ANTES do
// `express.json()` global: o json consome o stream e marca `req._body`, o que
// faz o `raw` do router ser pulado e o HMAC ser calculado sobre um corpo
// reserializado — que nunca bate. Esta linha não pode descer.
app.use('/api/webhooks', webhooksRouter);

app.use(express.json());
app.use(
  session({
    name: 'sid',
    secret: process.env.SESSION_SECRET ?? 'dev-secret-change-in-production',
    resave: false,
    saveUninitialized: false,
    store: new SqliteSessionStore(db),
    cookie: {
      httpOnly: true,
      sameSite: 'lax',
      secure: process.env.NODE_ENV === 'production',
      maxAge: 7 * 24 * 60 * 60 * 1000,
    },
  })
);
// Depois da sessão: só requisição com `userId` dispara; nunca atrasa a resposta.
app.use(marketDataTrigger.middleware);

app.use('/api/auth', authRouter);
app.use('/api/tickers', tickersRouter);
app.use('/api/snapshots', snapshotsRouter);
app.use('/api/wallets', walletsRouter);
app.use('/api/operations', operationsRouter);
app.use('/api/portfolio', portfolioRouter);
// T-085 — ORDEM: o extrato OFX vem ANTES de `/api/import` (CSV de operações).
// O router do CSV aplica `express.text({ type: '*/*' })` na própria rota `/`, mas
// o `requireAuth`/`requireActiveSubscription` dele também são por rota, então
// `/api/import/ofx` só cai neste router se ele estiver montado primeiro — com a
// ordem invertida a request ainda funcionaria (o router do CSV não tem rota
// `/ofx` e chama `next()`), mas depender disso é frágil.
app.use('/api/import/ofx', importOfxRouter);
app.use('/api/import', importRouter);
app.use('/api/alerts', alertsRouter);
app.use('/api/benchmarks', benchmarksRouter);
app.use('/api/income', incomeRouter);
app.use('/api/income-entries', incomeEntriesRouter);
app.use('/api/expenses', expensesRouter);
app.use('/api/expense-entries', expenseEntriesRouter);
app.use('/api/recurring-expenses', recurringExpensesRouter);
app.use('/api/savings', savingsRouter);
app.use('/api/fixed-income', fixedIncomeRouter);
app.use('/api/plans', plansRouter);
app.use('/api/subscriptions', subscriptionsRouter);
app.use('/api/pluggy', pluggyRouter);
app.use('/api/market', marketRouter);

app.use(errorHandler);

const PORT = process.env.PORT ?? 3001;

initDb()
  .then(() => {
    app.listen(PORT, () => {
      console.log(`Vetor Wallet API running on http://localhost:${PORT}`);
    });

    // T-058a: liga a coleta diária de fechamentos. `catchUpIfNeeded` já traz a
    // própria guarda ("dia útil, depois das 18:15 BRT e ainda sem snapshot de
    // hoje") e o UNIQUE(ticker, date(captured_at)) garante a idempotência no
    // banco, então chamar a cada boot não duplica nada.
    //
    // NÃO bloqueia o listen e NUNCA derruba o processo: a brapi indisponível é
    // um erro logado, do mesmo espírito do `createUser` da T-050a. `runSnapshotJob`
    // já engole a falha de fetch; o `catch` aqui cobre o que sobra (erro de
    // banco na checagem, rejeição inesperada).
    //
    // T-104 (fatia 2/2): o client é injetado aqui — o `portfolio-core` não abre
    // conexão própria. Desde a T-114 é `query` (o `db` atrás do adaptador
    // `createSqliteQuery`), como nas rotas.
    //
    // T-125b2: o catch-up de boot agora sai pelo gatilho de mercado, que o
    // dispara na fase pós-fechamento (≥ 18:15 BRT) — antes disso a própria
    // guarda do `catchUpIfNeeded` já retornava sem fazer nada, então o efeito é
    // o mesmo. O gatilho também dispara a coleta de mercado (hoje + Ibovespa +
    // backfill), em segundo plano: nunca bloqueia o listen nem derruba o processo.
    marketDataTrigger.fireIfNewPhase();

    // T-109b (2026-09-20): o agendador in-process de 30min da T-061 foi
    // REMOVIDO — era o último cron vivo no app, e ele renasce como EventBridge
    // + Lambda quando a infra da AWS existir. O catch-up de boot acima FICA:
    // não é timer nem cron, e é ele que mantém a coleta diária acontecendo a
    // cada vez que o server sobe. Consequência aceita: um server que suba de
    // manhã e fique no ar o dia inteiro não captura o fechamento daquele dia —
    // o forward-fill do gráfico cobre o buraco, e o próximo boot depois das
    // 18:15 BRT captura o que faltou.
  })
  .catch((err) => {
    console.error('Failed to initialize database:', err);
    process.exit(1);
  });
