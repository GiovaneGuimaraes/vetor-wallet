import { acquireJobLock, JOB_LOCK_LEASE_MS } from 'src/acquireJobLock';
import { makeTestQuery } from 'tests/unit/testQuery';

const now = new Date('2026-12-05T12:00:00.000Z');

describe('acquireJobLock', () => {
  it('um único upsert com lease de 15 min, tomando só linha vencida', async () => {
    const { query, calls } = makeTestQuery([{ rowCount: 1 }]);

    const got = await acquireJobLock({ query, name: 'market-data', holder: 'h1', now });

    expect(got).toBe(true);
    expect(JOB_LOCK_LEASE_MS).toBe(15 * 60 * 1000);
    expect(calls[0].text).toMatchInlineSnapshot(
      `"INSERT INTO job_locks (name, holder, expires_at) VALUES ($1, $2, $3) ON CONFLICT (name) DO UPDATE SET holder = excluded.holder, expires_at = excluded.expires_at WHERE job_locks.expires_at < $4"`
    );
    expect(calls[0].values).toEqual([
      'market-data',
      'h1',
      '2026-12-05T12:15:00.000Z',
      '2026-12-05T12:00:00.000Z',
    ]);
  });

  it('rowCount 0 (lock válido de outro) → não adquiriu', async () => {
    const { query } = makeTestQuery([{ rowCount: 0 }]);
    expect(await acquireJobLock({ query, name: 'x', holder: 'h', now })).toBe(false);
  });

  it('aceita lease próprio', async () => {
    const { query, calls } = makeTestQuery([{ rowCount: 1 }]);
    await acquireJobLock({ query, name: 'x', holder: 'h', now, leaseMs: 1000 });
    expect((calls[0].values as unknown[])[2]).toBe('2026-12-05T12:00:01.000Z');
  });
});
