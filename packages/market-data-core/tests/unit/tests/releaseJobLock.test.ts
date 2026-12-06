import { releaseJobLock } from 'src/releaseJobLock';
import { makeTestQuery } from 'tests/unit/testQuery';

describe('releaseJobLock', () => {
  it('apaga só a linha do próprio holder', async () => {
    const { query, calls } = makeTestQuery();
    await releaseJobLock({ query, name: 'market-data', holder: 'h1' });
    expect(calls[0].text).toBe('DELETE FROM job_locks WHERE name = $1 AND holder = $2');
    expect(calls[0].values).toEqual(['market-data', 'h1']);
  });
});
