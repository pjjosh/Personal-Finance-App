import { accountGroup } from '../src/features/investments/model';

test('classifies retirement plans by subtype, independent of institution', () => {
  for (const subtype of ['401k', 'ira', 'roth 403B', 'roth', 'retirement']) {
    expect(accountGroup({ type: 'investment', subtype })).toBe('Retirement');
  }
  expect(accountGroup({ type: 'investment', subtype: 'brokerage' })).toBe('Investments');
  expect(accountGroup({ type: 'investment', subtype: null })).toBe('Investments');
  expect(accountGroup({ type: 'depository', subtype: 'cash management' })).toBe('Cash');
});
