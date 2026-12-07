// 하루조각 — 판·조각·풀이 로직. 화면 코드 없이 node 에서도 그대로 돌아간다.
(function (root) {
  'use strict';

  const W = 7, H = 8;

  // 조각 10개 (5칸 7개 + 4칸 3개 = 47칸). '1' 이 채워진 칸.
  const BASE = [
    '100/100/111', '111/010/010', '110/010/011', '11/10/10/10', '10/11/01/01',
    '11/11/10', '11/10/11', '11/10/10', '10/11/01', '1/1/1/1',
  ].map(s => s.split('/').flatMap((row, y) => [...row].flatMap((v, x) => (v === '1' ? [[x, y]] : []))));

  // 7x8 판. 빈 문자열은 조각을 놓을 수 없는 빈 칸.
  const LABELS = [
    '1월', '2월', '3월', '4월', '5월', '6월', '',
    '7월', '8월', '9월', '10월', '11월', '12월', '',
    ...Array.from({ length: 31 }, (_, i) => String(i + 1)),
    '일', '월', '화', '수',
    '', '', '', '', '목', '금', '토',
  ];
  const WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'];

  // 왼쪽 위로 붙이고 (행, 열) 순으로 정렬한 표준 모양.
  const norm = p => {
    const x0 = Math.min(...p.map(c => c[0])), y0 = Math.min(...p.map(c => c[1]));
    return p.map(c => [c[0] - x0, c[1] - y0]).sort((a, b) => a[1] - b[1] || a[0] - b[0]);
  };
  const rot = p => norm(p.map(([x, y]) => [-y, x]));
  const flip = p => norm(p.map(([x, y]) => [-x, y]));
  const shapeKey = p => p.map(c => c.join(',')).join(';');

  const VARIANTS = BASE.map(p => {
    const seen = new Map();
    for (let f = 0; f < 2; f++) {
      let q = f ? flip(p) : norm(p);
      for (let r = 0; r < 4; r++) { seen.set(shapeKey(q), q); q = rot(q); }
    }
    return [...seen.values()];
  });

  const bit = i => 1n << BigInt(i);
  const VALID = LABELS.reduce((m, v, i) => (v ? m | bit(i) : m), 0n);

  // 모양을 (x, y) 에 놓았을 때 덮는 칸 번호. 판 밖이나 빈 칸에 걸치면 null.
  function cellsAt(shape, x, y) {
    const ids = [];
    for (const [a, b] of shape) {
      const cx = x + a, cy = y + b;
      if (cx < 0 || cx >= W || cy < 0 || cy >= H) return null;
      const id = cy * W + cx;
      if (!LABELS[id]) return null;
      ids.push(id);
    }
    return ids;
  }

  // 가능한 모든 (조각, 방향, 위치).
  const ALL = [];
  VARIANTS.forEach((vs, i) => vs.forEach(shape => {
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const ids = cellsAt(shape, x, y);
      if (ids) ALL.push({ i, shape, x, y, ids, mask: ids.reduce((m, j) => m | bit(j), 0n) });
    }
  }));

  // 'YYYY-MM-DD' → 남길 칸(월·일·요일). 잘못된 날짜면 null.
  function targetFor(value) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value || '');
    if (!m) return null;
    const d = new Date(2000, 0, 1);
    d.setFullYear(+m[1], +m[2] - 1, +m[3]);
    if (d.getMonth() !== +m[2] - 1 || d.getDate() !== +m[3]) return null;
    const month = d.getMonth() + 1, day = d.getDate(), weekday = d.getDay();
    const ids = [month - 1 + (month > 6 ? 1 : 0), 13 + day, weekday < 4 ? 45 + weekday : 49 + weekday];
    return { month, day, weekday, ids, mask: ids.reduce((mk, j) => mk | bit(j), 0n) };
  }

  // fixed(이미 놓은 조각: {i, mask})를 그대로 두고 나머지 칸을 채우는 배치를 찾는다.
  // 찾으면 새로 놓을 배치만 돌려주고, 없으면 null.
  function solve(target, fixed = []) {
    let open = VALID & ~target, used = 0;
    for (const p of fixed) {
      if ((p.mask & open) !== p.mask || (used & (1 << p.i))) return null;
      open ^= p.mask;
      used |= 1 << p.i;
    }
    const rows = ALL.filter(p => !(p.mask & target));
    const byCell = Array.from({ length: W * H }, (_, j) => rows.filter(p => p.ids.includes(j)));
    const out = [];
    const dfs = (m, u) => {
      if (!m) return true;
      // 후보가 가장 적은 칸부터 채운다.
      let best = null;
      for (let j = 0; j < W * H; j++) {
        if (!(m & bit(j))) continue;
        const cands = byCell[j].filter(p => !(u & (1 << p.i)) && (p.mask & m) === p.mask);
        if (!cands.length) return false;
        if (!best || cands.length < best.length) best = cands;
        if (cands.length === 1) break;
      }
      for (const p of best) {
        out.push(p);
        if (dfs(m ^ p.mask, u | (1 << p.i))) return true;
        out.pop();
      }
      return false;
    };
    return dfs(open, used) ? out : null;
  }

  const api = { W, H, BASE, LABELS, WEEKDAYS, VARIANTS, VALID, ALL, norm, rot, flip, shapeKey, bit, cellsAt, targetFor, solve };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Puzzle = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
