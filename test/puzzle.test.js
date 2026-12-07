'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const P = require('../puzzle.js');

const maskOf = ids => ids.reduce((m, j) => m | P.bit(j), 0n);

test('판은 유효 칸 50개, 조각은 합쳐서 47칸', () => {
  assert.equal(P.LABELS.length, P.W * P.H);
  assert.equal(P.LABELS.filter(Boolean).length, 50);
  assert.equal(P.BASE.length, 10);
  assert.equal(P.BASE.reduce((n, s) => n + s.length, 0), 47);
});

test('회전 4번, 뒤집기 2번이면 원래 모양으로 돌아온다', () => {
  for (const shape of P.BASE) {
    const start = P.norm(shape);
    let r = start;
    for (let k = 0; k < 4; k++) r = P.rot(r);
    assert.deepEqual(r, start);
    assert.deepEqual(P.flip(P.flip(start)), start);
  }
});

test('조각별 방향 수는 1~8개이고 서로 겹치지 않는다', () => {
  P.VARIANTS.forEach(vs => {
    assert.ok(vs.length >= 1 && vs.length <= 8);
    assert.equal(new Set(vs.map(P.shapeKey)).size, vs.length);
  });
  // 일자 조각은 가로·세로 두 방향뿐이다
  assert.equal(P.VARIANTS[9].length, 2);
});

test('cellsAt 은 판 밖이나 빈 칸에 걸치면 null', () => {
  const bar = P.norm(P.BASE[9]); // 세로 4칸
  assert.deepEqual(P.cellsAt(bar, 0, 0), [0, 7, 14, 21]);
  assert.equal(P.cellsAt(bar, 6, 0), null); // (6,0) 은 빈 칸
  assert.equal(P.cellsAt(bar, 0, 5), null); // 아래로 넘침
  assert.equal(P.cellsAt(bar, -1, 0), null);
  assert.equal(P.cellsAt(bar, 7, 0), null);
});

test('날짜에서 남길 칸 3개를 찾는다', () => {
  const t = P.targetFor('2026-12-07');
  assert.equal(t.month, 12);
  assert.equal(t.day, 7);
  assert.equal(t.weekday, 1);
  assert.deepEqual(t.ids.map(j => P.LABELS[j]), ['12월', '7', '월']);
  assert.equal(P.targetFor('2026-02-30'), null);
  assert.equal(P.targetFor('엉뚱한 값'), null);
  assert.equal(P.targetFor(''), null);
});

test('2026년 모든 날짜에 해가 있고, 해는 판을 정확히 덮는다', () => {
  for (let d = new Date(2026, 0, 1); d.getFullYear() === 2026; d.setDate(d.getDate() + 1)) {
    const key = `2026-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const t = P.targetFor(key);
    const sol = P.solve(t.mask);
    assert.ok(sol, key);
    assert.equal(sol.length, 10, key);
    assert.equal(new Set(sol.map(p => p.i)).size, 10, key);
    let covered = 0n;
    for (const p of sol) {
      assert.equal(p.mask & covered, 0n, key);
      assert.deepEqual(P.cellsAt(p.shape, p.x, p.y), p.ids, key);
      covered |= p.mask;
    }
    assert.equal(covered, P.VALID & ~t.mask, key);
  }
});

test('이미 놓은 조각을 살려서 나머지만 돌려준다', () => {
  const t = P.targetFor('2026-12-07');
  const full = P.solve(t.mask);
  const fixed = full.slice(0, 4);
  const rest = P.solve(t.mask, fixed);
  assert.ok(rest);
  assert.equal(rest.length, 6);
  const used = new Set(fixed.map(p => p.i));
  let covered = maskOf(fixed.flatMap(p => p.ids));
  for (const p of rest) {
    assert.ok(!used.has(p.i));
    assert.equal(p.mask & covered, 0n);
    covered |= p.mask;
  }
  assert.equal(covered, P.VALID & ~t.mask);
});

test('풀 수 없는 배치는 null', () => {
  const t = P.targetFor('2026-12-07');
  // 세로 일자 조각을 (0,0) 에 놓으면 (0,4) 아래 왼쪽 줄이 남지만,
  // 같은 조각을 두 번 쓰거나 남길 칸을 덮는 배치는 바로 거절돼야 한다.
  const bar = P.norm(P.BASE[9]);
  const ids = P.cellsAt(bar, 0, 0);
  const piece = { i: 9, mask: maskOf(ids) };
  assert.equal(P.solve(t.mask, [piece, piece]), null);
  const onTarget = { i: 9, mask: maskOf(P.cellsAt(P.rot(bar), 3, 2)) }; // 17~20 → '7'(20) 을 덮음
  assert.equal(P.solve(t.mask, [onTarget]), null);
  // 구석 한 칸을 고립시키는 배치: 4칸으로 (0,0) 만 남기면 채울 조각이 없다
  const corner = { i: 7, mask: maskOf([1, 7, 8, 14]) };
  assert.equal(P.solve(t.mask, [corner]), null);
});
