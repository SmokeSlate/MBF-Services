import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

test('admin sorting agrees with direction for date, code and summary', () => {
  const source = readFileSync(new URL('../api/handler.js', import.meta.url), 'utf8');
  const fn = source.slice(source.indexOf('  function getFiltered()'), source.indexOf('\n  function render()'));
  for (const sortKey of ['createdAt', 'code', 'summary']) for (const sortDir of [-1, 1]) {
    const context = { ALL: [{ code: 'm', createdAt: '2020', summary: 'z' },
      { code: 'a', createdAt: '2026', summary: 'm' }, { code: 'z', createdAt: '2023', summary: 'a' }],
      state: { q: '', sortKey, sortDir } };
    vm.createContext(context); vm.runInContext(fn, context);
    const order = { createdAt: 'mza', code: 'amz', summary: 'zam' }[sortKey];
    assert.equal(context.getFiltered().map(row => row.code).join(''), sortDir === 1 ? order : [...order].reverse().join(''));
  }
});
