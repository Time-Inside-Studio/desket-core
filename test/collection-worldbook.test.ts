import { expect, test } from 'bun:test';
import { effective, mutate, selectRows, type Base, type Workspace } from '../src/collection-worldbook';

test('edits and resolves conflicts against changed base entries', () => {
  const entry = { id: 'one', title: '原作', content: '内容', scope: '作品', tier: 'core', keywords: [], spoiler: false, priority: 1 };
  const base: Base = { groupId: 'group', entries: [{ ...entry, eligibility: 'reviewed', sourceIds: [], sourceCount: 0, baseHash: 'old' }] };
  const workspace: Workspace = { overrides: [], additions: [], displayName: '作品', enabled: true, spoilers: false };
  const ports = { validate: (value: unknown) => structuredClone(value) as Workspace, entry: (value: unknown) => value as typeof entry };
  const edited = mutate(base, workspace, 'edit', { entry: { ...entry, content: '修改' } }, ports);
  expect(effective(base, edited, ports.validate)[0]).toMatchObject({ content: '修改', conflict: false });
  base.entries[0].baseHash = 'new';
  expect(effective(base, edited, ports.validate)[0].conflict).toBe(true);
  expect(mutate(base, edited, 'accept', { id: 'one' }, ports).overrides[0].baseHash).toBe('new');
});

test('prioritizes core entries and marks duplicates and budget limits', () => {
  const row = { tier: 'core' as const, priority: 1, reason: 'always', content: '相同', origin: 'package', title: '标题', scope: '范围', included: false };
  const rows = [{ ...row }, { ...row, tier: 'keyword' as const }, { ...row, content: '不同', title: '太长'.repeat(1000) }];
  const result = selectRows(rows, 300);
  expect(rows.map(item => item.reason)).toEqual(['always', 'duplicate', 'budget']);
  expect(result.warnings).toHaveLength(1);
});
