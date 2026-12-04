import { test } from 'node:test';
import assert from 'node:assert/strict';
import { schulze } from '../lib/schulze.js';

const [A, B, C, D, E] = [0, 1, 2, 3, 4];

function repeat(count, ranking) {
  return Array.from({ length: count }, () => ranking.map((i) => [i]));
}

test('Wikipedia-Beispiel: 45 Stimmen, Ergebnis E > A > C > B > D', () => {
  const ballots = [
    ...repeat(5, [A, C, B, E, D]),
    ...repeat(5, [A, D, E, C, B]),
    ...repeat(8, [B, E, D, A, C]),
    ...repeat(3, [C, A, B, E, D]),
    ...repeat(7, [C, A, E, B, D]),
    ...repeat(2, [C, B, A, D, E]),
    ...repeat(7, [D, C, E, B, A]),
    ...repeat(8, [E, B, A, D, C]),
  ];
  const r = schulze(5, ballots);

  assert.deepEqual(r.d[A], [0, 20, 26, 30, 22]);
  assert.deepEqual(r.d[E], [23, 27, 21, 31, 0]);
  assert.deepEqual(r.p[A], [0, 28, 28, 30, 24]);
  assert.deepEqual(r.p[E], [25, 28, 28, 31, 0]);
  assert.deepEqual(r.ranking, [[E], [A], [C], [B], [D]]);
  assert.deepEqual(r.winners, [E]);
});

test('Condorcet-Sieger gewinnt', () => {
  const r = schulze(3, [[[0], [1], [2]], [[1], [0], [2]], [[0], [2], [1]]]);
  assert.deepEqual(r.winners, [0]);
});

test('Gleichstände auf Stimmzetteln zählen für keine Seite', () => {
  const r = schulze(3, [[[0, 1], [2]]]);
  assert.equal(r.d[0][1], 0);
  assert.equal(r.d[1][0], 0);
  assert.equal(r.d[0][2], 1);
  assert.deepEqual(r.ranking, [[0, 1], [2]]);
});

test('Zyklischer Gleichstand ergibt geteilten Sieg', () => {
  const r = schulze(3, [[[0], [1], [2]], [[1], [2], [0]], [[2], [0], [1]]]);
  assert.deepEqual(r.winners, [0, 1, 2]);
});

test('ohne Stimmen sind alle gleichauf', () => {
  assert.deepEqual(schulze(3, []).ranking, [[0, 1, 2]]);
});
