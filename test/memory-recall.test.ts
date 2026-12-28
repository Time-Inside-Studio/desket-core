import { expect, test } from 'bun:test';
import { association, bound, describe, items, legacyRetrieve, limits, rank, visible } from '../src/memory-recall';

type Memory = { id: string; text: string; topics: string[]; pinned?: boolean; importance: number; updated: number };

const tokenize = (text: string) => text.toLowerCase().match(/[a-z0-9]{2,}|[\u3400-\u9fff]{2,}/g) ?? [];
const memory = (id: string, text: string, patch: Partial<Memory> = {}): Memory => ({ id, text, topics: [], importance: 0, updated: 0, ...patch });

test('recall facts identify constraints, scope, and conflicting preferences', () => {
  expect(describe('用户对花生过敏')).toMatchObject({ topics: ['peanut'], category: 'allergy', constraint: true });
  expect(describe('朋友对花生过敏').scope).toBe('other');
  expect(items([memory('preference', '我喜欢咖啡'), memory('avoid', '我不能喝咖啡')]).map(item => item.conflict)).toEqual([true, true]);
});

test('semantic association ranks relevant constraints and pinned entries', () => {
  const rows = [memory('irrelevant', '喜欢看电影'), memory('constraint', '用户不能喝牛奶'), memory('pinned', '每天散步', { pinned: true })];
  expect(association(rows[1].text, '晚上喝什么')).toMatchObject({ common: [], constraint: true, score: 4 });
  expect(rank(rows, '晚上喝什么', null, tokenize).map(row => row.m.id)).toEqual(['constraint', 'pinned']);
});

test('recall bounds enforce item and character caps while counting omissions', () => {
  const rows = Array.from({ length: 8 }, (_, index) => memory(String(index), index === 0 ? '长'.repeat(limits.characters + 1) : `温水${index}`, { pinned: index === 0 }));
  const bounded = bound(rank(rows, '温水', null, tokenize));
  expect(bounded.selected).toHaveLength(limits.items);
  expect(bounded.characters).toBeLessThanOrEqual(limits.characters);
  expect(bounded.countLimited).toBe(1);
  expect(bounded.characterLimited).toBe(1);
  expect(legacyRetrieve({ memories: rows }, '温水', tokenize).map(row => row.id)).toEqual(bounded.selected.map(row => row.m.id));
});

test('MEM-04: review entries are excluded from visible recall and cannot hide superseded formal items before confirmation', () => {
  const old = { id: 'old', text: '叫我小林', topics: [], importance: 50, updated: 1, pinned: true };
  const pending = { id: 'rev', text: '叫我小周', topics: [], importance: 80, updated: 2, review: true, supersedes: 'old', pinned: true };
  expect(visible([old, pending]).map(row => row.id)).toEqual(['old']);
  expect(rank(visible([old, pending]), '叫我', null, tokenize).map(row => row.m.id)).toEqual(['old']);
  expect(legacyRetrieve({ memories: visible([old, pending]) }, '叫我', tokenize).map(row => row.id)).toEqual(['old']);
  const confirmed = { ...pending, review: false };
  expect(visible([old, confirmed]).map(row => row.id)).toEqual(['rev']);
});

test('MEM-06: paired-source agreement recalls normally without depending on contextRefs or turning into past event', () => {
  const agreement = {
    id: 'agr1',
    text: '约定下周六一起去看海',
    kind: 'relationship',
    sources: ['u1', 'a1'],
    topics: ['看海'],
    importance: 60,
    updated: 100,
  };
  expect(visible([agreement]).map(row => row.id)).toEqual(['agr1']);
  expect(rank(visible([agreement]), '看海', null, tokenize).map(row => row.m.id)).toEqual(['agr1']);
});
