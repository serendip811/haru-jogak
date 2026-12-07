// 하루조각 — 화면과 조작. 판·풀이 로직은 puzzle.js(window.Puzzle)에 있다.
(function () {
  'use strict';

  const P = window.Puzzle;
  const { W, H, LABELS, WEEKDAYS } = P;
  // 대표 이미지의 나무 조각 색에 맞춘 팔레트
  const COLORS = ['#87956a', '#d3613b', '#7f93b5', '#b195b0', '#e9a93a', '#9dbcc8', '#ee9a78', '#5f7a55', '#47557f', '#3f8f8a'];
  const MAX_HINTS = 3;
  const STORE = 'haru-jogak:v1:';
  const DRAG_START_PX = 6;
  const PREVIEW_UNIT = 13;
  const VARIANT_UNIT = 9;
  const LONG_PRESS_MS = 450;
  const REFIT_MAX_DIST = 2.5; // 돌린 조각을 옮겨 놓을 때 허용하는 거리(칸)

  const $ = id => document.getElementById(id);
  const cellEls = [], pieceEls = [];

  let S = null;            // 날짜 하나의 게임 상태 (저장 대상)
  let selected = -1;       // 고른 조각 번호
  let runningSince = null; // 타이머가 돌기 시작한 시각. 멈춰 있으면 null
  let drag = null;         // 끌기 진행 상태
  let hover = null;        // 판 위 미리보기 위치 {i, x, y}
  let lastDragEnd = 0;     // 끌기 직후 따라오는 click 을 무시하기 위한 시각
  let swallowClick = false; // 길게 누르기 뒤 손을 뗄 때 오는 click 을 무시한다
  let pressTimer = 0;
  let variantsFor = -2;    // 모양 고르기 줄이 지금 보여 주는 조각 번호

  // ── 상태 ────────────────────────────────────────────────────────────────

  const fresh = (date, info) => ({
    date, info,
    pieces: P.BASE.map(s => ({ shape: P.norm(s), pos: null, locked: false })),
    hints: 0, elapsed: 0, ended: false, revealed: false,
  });

  const maskOf = ids => ids.reduce((m, j) => m | P.bit(j), 0n);
  const idsOf = p => P.cellsAt(p.shape, p.pos.x, p.pos.y);

  // 칸마다 놓인 조각 번호(-1 은 빈 칸). skip 조각은 없는 것으로 친다.
  function occupancy(skip) {
    const occ = new Array(W * H).fill(-1);
    S.pieces.forEach((p, i) => {
      if (!p.pos || i === skip) return;
      for (const id of idsOf(p)) occ[id] = i;
    });
    return occ;
  }

  // 조각 i 를 (x, y) 에 놓을 수 있으면 덮는 칸들, 아니면 null.
  function fit(i, x, y) {
    const ids = P.cellsAt(S.pieces[i].shape, x, y);
    if (!ids) return null;
    const occ = occupancy(i);
    return ids.some(id => S.info.ids.includes(id) || occ[id] >= 0) ? null : ids;
  }

  const elapsedNow = () => S.elapsed + (runningSince === null ? 0 : Date.now() - runningSince);
  function startTimer() { if (!S.ended && runningSince === null) runningSince = Date.now(); }
  function pauseTimer() {
    if (runningSince === null) return;
    S.elapsed += Date.now() - runningSince;
    runningSince = null;
  }

  // ── 저장 ────────────────────────────────────────────────────────────────

  function save() {
    try {
      localStorage.setItem(STORE + S.date, JSON.stringify({
        pieces: S.pieces.map(p => ({ s: p.shape, p: p.pos, l: p.locked })),
        hints: S.hints, elapsed: Math.round(elapsedNow()), revealed: S.revealed,
      }));
    } catch { /* 저장소를 못 쓰는 환경에서는 저장 없이 진행한다 */ }
  }

  // 저장된 상태를 읽는다. 없거나 지금 판과 맞지 않으면 null.
  function load(date, info) {
    let raw;
    try { raw = JSON.parse(localStorage.getItem(STORE + date)); } catch { return null; }
    if (!raw || !Array.isArray(raw.pieces) || raw.pieces.length !== P.BASE.length) return null;
    const state = fresh(date, info), prev = S;
    S = state; // fit() 이 지금 만드는 상태를 보도록 잠시 바꿔 둔다
    try {
      raw.pieces.forEach((r, i) => {
        const shape = P.VARIANTS[i].find(v => P.shapeKey(v) === P.shapeKey(r.s));
        if (!shape) throw new Error('shape');
        state.pieces[i].shape = shape;
        if (r.p) {
          if (!Number.isInteger(r.p.x) || !Number.isInteger(r.p.y) || !fit(i, r.p.x, r.p.y)) throw new Error('pos');
          state.pieces[i].pos = { x: r.p.x, y: r.p.y };
          state.pieces[i].locked = !!r.l;
        }
      });
    } catch { return null; } finally { S = prev; }
    state.hints = Math.min(MAX_HINTS, Math.max(0, raw.hints | 0));
    state.elapsed = Math.max(0, +raw.elapsed || 0);
    state.revealed = !!raw.revealed;
    state.ended = state.pieces.every(p => p.pos);
    return state;
  }

  // ── 진행 ────────────────────────────────────────────────────────────────

  const fmt = ms => {
    const s = Math.floor(ms / 1000);
    return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
  };
  const setMsg = text => { $('msg').textContent = text; };
  const endMessage = () => (S.revealed ? '정답을 공개했습니다.' : `성공! ${fmt(S.elapsed)} · 힌트 ${S.hints}개로 해결했어요.`);

  function start(date) {
    const info = P.targetFor(date);
    if (!info) return false;
    if (S && elapsedNow() > 0) { pauseTimer(); save(); }
    runningSince = null;
    S = load(date, info) || fresh(date, info);
    selected = -1;
    hover = null;
    if (S.elapsed > 0 && !S.ended && !document.hidden) runningSince = Date.now();
    $('date').value = date;
    $('heading').textContent = `${info.month}월 ${info.day}일 ${WEEKDAYS[info.weekday]}요일`;
    setMsg(S.ended ? endMessage() : S.elapsed > 0 ? '하던 판을 이어서 합니다.' : '조각을 끌어다 놓거나, 조각을 고른 뒤 판의 칸을 누르세요.');
    render();
    return true;
  }

  // 상태를 바꾼 뒤 공통 마무리: 완성 판정 → 저장 → 다시 그리기.
  function commit() {
    if (!S.ended && S.pieces.every(p => p.pos)) {
      pauseTimer();
      S.ended = true;
      selected = -1;
      setMsg(endMessage());
    }
    save();
    render();
  }

  function place(i, x, y) {
    hover = null;
    if (!fit(i, x, y)) {
      setMsg('다른 조각이나 날짜 칸과 겹치지 않게 놓으세요.');
      render();
      return false;
    }
    startTimer();
    S.pieces[i].pos = { x, y };
    selected = -1;
    setMsg('');
    commit();
    return true;
  }

  const canEdit = () => selected >= 0 && !S.ended && !S.pieces[selected].locked;

  const sizeOf = shape => [Math.max(...shape.map(c => c[0])) + 1, Math.max(...shape.map(c => c[1])) + 1];

  // 모양이 바뀐 조각 i 가 들어갈 수 있는 자리 중, 원래 있던 곳(중심 기준)에서 가장 가까운 곳.
  function nearestFit(i, oldShape, oldPos) {
    const [ow, oh] = sizeOf(oldShape), [nw, nh] = sizeOf(S.pieces[i].shape);
    const cx = oldPos.x + (ow - 1) / 2, cy = oldPos.y + (oh - 1) / 2;
    let best = null, bestDist = REFIT_MAX_DIST;
    for (let y = 0; y <= H - nh; y++) for (let x = 0; x <= W - nw; x++) {
      const dist = Math.hypot(x + (nw - 1) / 2 - cx, y + (nh - 1) / 2 - cy);
      if (dist < bestDist && fit(i, x, y)) { best = { x, y }; bestDist = dist; }
    }
    return best;
  }

  // 고른 조각의 모양을 바꾼다(회전·뒤집기·모양 직접 고르기 공통).
  function reshape(next) {
    if (!canEdit()) return;
    const i = selected, p = S.pieces[i], oldShape = p.shape;
    hover = null;
    if (P.shapeKey(next) === P.shapeKey(oldShape)) { render(); return; }
    startTimer();
    p.shape = next;
    let text = '';
    // 판에 놓인 조각은 제자리에서 바꾸고, 안 맞으면 가까운 자리로 옮긴다. 그것도 없으면 뺀다.
    if (p.pos && !fit(i, p.pos.x, p.pos.y)) {
      p.pos = nearestFit(i, oldShape, p.pos);
      text = p.pos ? '그 자리에는 맞지 않아 가까운 칸으로 옮겼어요.' : '바꾼 모양이 들어갈 자리가 가까이에 없어 조각을 뺐어요.';
    }
    setMsg(text);
    commit();
  }
  const transform = fn => { if (canEdit()) reshape(fn(S.pieces[selected].shape)); };

  function removeSelected() {
    if (!canEdit() || !S.pieces[selected].pos) return;
    S.pieces[selected].pos = null;
    setMsg('');
    commit();
  }

  const fixedPieces = keep => S.pieces.flatMap((p, i) => (p.pos && keep(p) ? [{ i, mask: maskOf(idsOf(p)) }] : []));

  function hint() {
    if (S.ended || S.hints >= MAX_HINTS) return;
    let text = '정답 조각 하나를 고정했어요.';
    let sol = P.solve(S.info.mask, fixedPieces(() => true));
    if (!sol) {
      sol = P.solve(S.info.mask, fixedPieces(p => p.locked));
      if (!sol) { setMsg('힌트를 찾지 못했어요.'); return; }
      S.pieces.forEach(p => { if (!p.locked) p.pos = null; });
      text = '지금 배치로는 풀 수 없어서 판을 비우고 정답 조각을 하나 고정했어요.';
    }
    const h = sol[0];
    if (!h) return;
    startTimer();
    Object.assign(S.pieces[h.i], { shape: h.shape, pos: { x: h.x, y: h.y }, locked: true });
    S.hints++;
    selected = -1;
    hover = null;
    setMsg(text);
    commit();
  }

  function reveal() {
    if (S.ended) return;
    if (!confirm('정답을 공개할까요? 직접 해결한 기록으로 남지 않습니다.')) return;
    let sol = P.solve(S.info.mask, fixedPieces(p => p.locked));
    if (sol) S.pieces.forEach(p => { if (!p.locked) p.pos = null; });
    else {
      sol = P.solve(S.info.mask);
      if (!sol) { setMsg('이 날짜의 해답을 찾지 못했습니다.'); return; }
      S.pieces.forEach(p => { p.pos = null; p.locked = false; });
    }
    for (const h of sol) Object.assign(S.pieces[h.i], { shape: h.shape, pos: { x: h.x, y: h.y } });
    S.revealed = true;
    hover = null;
    commit();
  }

  function reset() {
    if (!confirm('현재 게임을 다시 시작할까요?')) return;
    try { localStorage.removeItem(STORE + S.date); } catch { /* 저장소 없음 */ }
    const { date, info } = S;
    runningSince = null;
    S = fresh(date, info);
    selected = -1;
    hover = null;
    setMsg('조각을 끌어다 놓거나, 조각을 고른 뒤 판의 칸을 누르세요.');
    render();
  }

  async function share() {
    const text = `🧩 하루조각 ${S.date}\n${S.revealed ? '정답 공개' : '성공!'}\n⏱ ${fmt(S.elapsed)} · 💡 ${S.hints}/${MAX_HINTS}`;
    try {
      await navigator.clipboard.writeText(text);
      setMsg('결과를 복사했어요.');
    } catch { prompt('결과를 복사하세요.', text); }
  }

  // ── 그리기 ──────────────────────────────────────────────────────────────

  // 조각 그림. unit 을 주면 그 크기(px)로, 안 주면 CSS 의 --u(칸 한 변)를 따른다.
  function previewSvg(shape, color, unit) {
    const k = PREVIEW_UNIT, [w, h] = sizeOf(shape);
    const rects = shape.map(([x, y]) => `<rect x="${x * k}" y="${y * k}" width="${k - 1}" height="${k - 1}" rx="2" fill="${color}"/>`).join('');
    const size = unit ? `width="${w * unit}" height="${h * unit}"` : `style="width:calc(${w} * var(--u));height:calc(${h} * var(--u))"`;
    return `<svg ${size} viewBox="0 0 ${w * k} ${h * k}" aria-hidden="true">${rects}</svg>`;
  }

  // 미리보기 칸: 놓을 수 있으면 그 칸들, 아니면 판 안에 걸치는 칸만 표시.
  function previewCells() {
    if (!hover) return null;
    const ids = fit(hover.i, hover.x, hover.y);
    if (ids) return { ok: true, ids };
    const partial = S.pieces[hover.i].shape
      .map(([a, b]) => [hover.x + a, hover.y + b])
      .filter(([x, y]) => x >= 0 && x < W && y >= 0 && y < H)
      .map(([x, y]) => y * W + x)
      .filter(id => LABELS[id]);
    return { ok: false, ids: partial };
  }

  function render() {
    const dragging = drag && drag.active ? drag.i : -1;
    const occ = occupancy(dragging);
    const pv = previewCells();

    $('board').classList.toggle('done', S.ended);
    cellEls.forEach((c, j) => {
      const p = occ[j], inPv = !!pv && pv.ids.includes(j);
      let cls = 'cell';
      if (!LABELS[j]) cls += ' hole';
      if (S.info.ids.includes(j)) cls += ' target';
      if (p >= 0) {
        cls += ' filled';
        if (S.pieces[p].locked) cls += ' locked';
        if (selected === p) cls += ' selected';
      }
      if (inPv) cls += pv.ok ? ' pv-ok' : ' pv-bad';
      c.className = cls;
      c.textContent = p >= 0 || (inPv && pv.ok) ? '' : LABELS[j];
      c.style.background = p >= 0 ? COLORS[p] : inPv && pv.ok ? COLORS[hover.i] + 'aa' : '';
    });

    pieceEls.forEach((b, i) => {
      const p = S.pieces[i];
      b.className = 'piece' + (selected === i ? ' active' : '') + (p.pos && dragging !== i ? ' used' : '') + (dragging === i ? ' dragging' : '');
      b.innerHTML = previewSvg(p.shape, COLORS[i]);
      b.disabled = S.ended || p.locked;
      b.setAttribute('aria-pressed', String(selected === i));
    });

    renderVariants();

    const placed = S.pieces.filter(p => p.pos).length;
    $('progress').textContent = `${placed}/${S.pieces.length} 조각`;
    $('hints').textContent = `힌트 ${S.hints}/${MAX_HINTS}`;
    $('hint').textContent = `힌트 (${MAX_HINTS - S.hints})`;
    $('hint').disabled = S.ended || S.hints >= MAX_HINTS;
    $('answer').disabled = S.ended;
    $('rotate').disabled = $('flip').disabled = !canEdit();
    $('remove').disabled = !canEdit() || !S.pieces[selected].pos;
    $('share').disabled = !S.ended;
    placeFloat();
    tick();
  }

  // 회전·뒤집기·빼기 단추를 고른 조각 바로 위(자리가 없으면 아래)에 띄운다.
  function placeFloat() {
    const box = $('float'), show = canEdit() && !(drag && drag.active);
    box.hidden = !show;
    if (!show) return;
    const p = S.pieces[selected];
    $('remove').hidden = !p.pos;
    const rects = (p.pos ? idsOf(p).map(j => cellEls[j]) : [pieceEls[selected].querySelector('svg')]).map(el => el.getBoundingClientRect());
    const left = Math.min(...rects.map(r => r.left)), right = Math.max(...rects.map(r => r.right));
    const top = Math.min(...rects.map(r => r.top)), bottom = Math.max(...rects.map(r => r.bottom));
    const w = box.offsetWidth, h = box.offsetHeight, gap = 8;
    const x = Math.max(4, Math.min(document.documentElement.clientWidth - w - 4, (left + right) / 2 - w / 2));
    const y = top - h - gap >= 4 ? top - h - gap : bottom + gap;
    box.style.left = `${x + window.scrollX}px`;
    box.style.top = `${y + window.scrollY}px`;
  }

  // 고른 조각이 될 수 있는 모든 모양을 펼쳐 보여 준다. 누르면 그 모양이 된다.
  function renderVariants() {
    const box = $('variants'), i = canEdit() ? selected : -1;
    // 같은 조각이면 단추를 새로 만들지 않고 표시만 바꾼다(누르는 중인 단추가 사라지지 않게).
    if (i !== variantsFor || !box.childElementCount) {
      variantsFor = i;
      box.innerHTML = i < 0
        ? '<span>조각을 고르면 가능한 모양이 여기에 나옵니다.</span>'
        : P.VARIANTS[i].map((s, k) => `<button type="button" data-k="${k}" aria-label="모양 ${k + 1}">${previewSvg(s, COLORS[i], VARIANT_UNIT)}</button>`).join('');
    }
    if (i < 0) return;
    const cur = P.shapeKey(S.pieces[i].shape);
    [...box.children].forEach((b, k) => {
      const on = P.shapeKey(P.VARIANTS[i][k]) === cur;
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', String(on));
    });
  }

  function tick() { $('time').textContent = fmt(elapsedNow()); }

  // ── 끌기 (마우스·터치 공통, Pointer Events) ─────────────────────────────

  function boardGeo() {
    const r0 = cellEls[0].getBoundingClientRect();
    const pw = cellEls[1].getBoundingClientRect().left - r0.left;
    const ph = cellEls[W].getBoundingClientRect().top - r0.top;
    return { left: r0.left, top: r0.top, pw, ph, size: r0.width, gap: pw - r0.width };
  }

  // 누른 순간에는 끌기 후보만 만들어 두고, 조금 움직였을 때 실제 끌기로 바꾼다.
  function armDrag(e, i, grab) {
    if (drag || S.ended || S.pieces[i].locked || e.button > 0) return;
    drag = { i, grab, id: e.pointerId, x0: e.clientX, y0: e.clientY, touch: e.pointerType === 'touch', active: false, ghost: null };
    // 움직이지 않고 길게 누르면 뒤집는다.
    clearTimeout(pressTimer);
    pressTimer = setTimeout(() => {
      if (!drag || drag.active || drag.i !== i) return;
      drag = null;
      swallowClick = true;
      selected = i;
      transform(P.flip);
    }, LONG_PRESS_MS);
  }

  function activateDrag() {
    clearTimeout(pressTimer);
    const geo = boardGeo(), ghost = document.createElement('div');
    ghost.className = 'ghost';
    for (const [a, b] of S.pieces[drag.i].shape) {
      const el = document.createElement('i');
      el.style.cssText = `left:${a * geo.pw}px;top:${b * geo.ph}px;width:${geo.size}px;height:${geo.size}px;background:${COLORS[drag.i]}`;
      ghost.append(el);
    }
    document.body.append(ghost);
    document.body.classList.add('dragging');
    drag.ghost = ghost;
    drag.active = true;
    selected = drag.i;
    setMsg('');
  }

  function moveDrag(e) {
    const geo = boardGeo(), [ga, gb] = drag.grab;
    // 터치에서는 손가락에 가리지 않게 조각을 위로 띄운다.
    const px = e.clientX, py = e.clientY - (drag.touch ? geo.ph * 1.2 : 0);
    drag.ghost.style.transform = `translate(${px - (ga + 0.5) * geo.pw}px, ${py - (gb + 0.5) * geo.ph}px)`;
    const cx = Math.floor((px - geo.left + geo.gap / 2) / geo.pw);
    const cy = Math.floor((py - geo.top + geo.gap / 2) / geo.ph);
    const next = cx >= 0 && cx < W && cy >= 0 && cy < H ? { i: drag.i, x: cx - ga, y: cy - gb } : null;
    const changed = !hover !== !next || (next && (hover.x !== next.x || hover.y !== next.y));
    hover = next;
    if (changed) render();
  }

  function endDrag(drop) {
    const d = drag;
    drag = null;
    clearTimeout(pressTimer);
    if (!d || !d.active) return;
    d.ghost.remove();
    document.body.classList.remove('dragging');
    lastDragEnd = Date.now();
    const at = hover, piece = S.pieces[d.i];
    hover = null;
    if (drop && at) {
      if (!place(d.i, at.x, at.y)) { selected = d.i; render(); }
    } else if (drop && piece.pos) {
      // 판에 있던 조각을 판 밖에 놓으면 뺀다.
      piece.pos = null;
      setMsg('조각을 뺐어요.');
      commit();
    } else render();
  }

  document.addEventListener('pointermove', e => {
    if (!drag || e.pointerId !== drag.id) return;
    if (!drag.active) {
      if (Math.hypot(e.clientX - drag.x0, e.clientY - drag.y0) < DRAG_START_PX) return;
      activateDrag();
      render();
    }
    moveDrag(e);
  });
  document.addEventListener('pointerup', e => { if (drag && e.pointerId === drag.id) endDrag(true); });
  document.addEventListener('pointercancel', e => { if (drag && e.pointerId === drag.id) endDrag(false); });

  // ── 판·트레이 입력 ──────────────────────────────────────────────────────

  const cellIndex = e => {
    const c = e.target.closest ? e.target.closest('.cell') : null;
    return c ? +c.dataset.j : -1;
  };
  const justDragged = () => swallowClick || Date.now() - lastDragEnd < 350;
  const SELECT_TIP = '옆에 뜬 단추나 한 번 더 누르기로 회전, 길게 누르면 뒤집기.';
  // 칸을 눌러 놓을 때는 조각의 맨 윗줄 왼쪽 칸이 그 칸에 온다.
  const anchored = (i, j) => {
    const [a, b] = S.pieces[i].shape[0];
    return { i, x: (j % W) - a, y: Math.floor(j / W) - b };
  };

  function buildBoard() {
    const board = $('board');
    LABELS.forEach((_, j) => {
      const c = document.createElement('div');
      c.dataset.j = j;
      board.append(c);
      cellEls.push(c);
    });

    board.addEventListener('pointerdown', e => {
      const j = cellIndex(e);
      if (j < 0) return;
      const i = occupancy(-1)[j];
      if (i < 0) return;
      const { x, y } = S.pieces[i].pos;
      armDrag(e, i, [(j % W) - x, Math.floor(j / W) - y]);
    });

    board.addEventListener('click', e => {
      const j = cellIndex(e);
      if (j < 0 || S.ended || justDragged()) return;
      const i = occupancy(-1)[j];
      if (i >= 0) {
        if (S.pieces[i].locked) { setMsg('힌트로 고정된 조각이에요.'); return; }
        // 이미 고른 조각을 다시 누르면 회전한다.
        if (selected === i) { transform(P.rot); return; }
        selected = i;
        hover = null;
        setMsg(SELECT_TIP);
        render();
        return;
      }
      if (!LABELS[j]) return;
      if (selected < 0) { setMsg('먼저 조각을 고르세요.'); return; }
      const a = anchored(selected, j);
      place(a.i, a.x, a.y);
    });

    // 마우스로 조각을 고른 채 판 위를 움직이면 놓일 자리를 미리 보여준다.
    board.addEventListener('pointermove', e => {
      if (drag || S.ended || selected < 0 || e.pointerType !== 'mouse') return;
      const j = cellIndex(e);
      const next = j >= 0 && LABELS[j] ? anchored(selected, j) : null;
      const changed = !hover !== !next || (next && (hover.x !== next.x || hover.y !== next.y));
      hover = next;
      if (changed) render();
    });
    board.addEventListener('pointerleave', () => {
      if (drag || !hover) return;
      hover = null;
      render();
    });
  }

  function buildTray() {
    P.BASE.forEach((_, i) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.setAttribute('aria-label', `조각 ${i + 1}`);

      b.addEventListener('pointerdown', e => {
        // 미리보기 그림에서 누른 위치와 가장 가까운 칸을 잡은 칸으로 삼는다.
        const shape = S.pieces[i].shape, svg = b.querySelector('svg');
        let grab = shape[0];
        if (svg) {
          const r = svg.getBoundingClientRect();
          const unit = r.width / (Math.max(...shape.map(c => c[0])) + 1);
          const fx = (e.clientX - r.left) / unit - 0.5, fy = (e.clientY - r.top) / unit - 0.5;
          let best = Infinity;
          for (const c of shape) {
            const dist = (c[0] - fx) ** 2 + (c[1] - fy) ** 2;
            if (dist < best) { best = dist; grab = c; }
          }
        }
        armDrag(e, i, grab);
      });

      b.addEventListener('click', () => {
        if (justDragged() || S.ended) return;
        if (selected === i) { transform(P.rot); return; }
        selected = i;
        hover = null;
        setMsg(SELECT_TIP);
        render();
      });

      // 앞의 다섯 개는 왼쪽(좁은 화면에서는 윗줄), 나머지는 오른쪽 더미에 놓는다.
      $(i < P.BASE.length / 2 ? 'pile-l' : 'pile-r').append(b);
      pieceEls.push(b);
    });
  }

  // ── 시작 ────────────────────────────────────────────────────────────────

  const today = () => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  };

  $('rotate').onclick = () => transform(P.rot);
  $('flip').onclick = () => transform(P.flip);
  $('remove').onclick = removeSelected;
  $('hint').onclick = hint;
  $('answer').onclick = reveal;
  $('reset').onclick = reset;
  $('share').onclick = share;
  $('variants').addEventListener('click', e => {
    const b = e.target.closest('button');
    if (b && canEdit()) reshape(P.VARIANTS[selected][+b.dataset.k]);
  });
  // 길게 누르기가 브라우저 메뉴를 띄우지 않게 한다.
  document.querySelector('.stage').addEventListener('contextmenu', e => e.preventDefault());
  // 새로 누르기 시작하면 '다음 click 무시' 표시를 지운다.
  document.addEventListener('pointerdown', () => { swallowClick = false; }, true);
  // 판·조각·버튼 바깥을 누르면 선택을 푼다.
  document.addEventListener('click', e => {
    if (selected < 0 || justDragged() || e.target.closest('#board,.piece,#variants,#float,.controls,header,dialog')) return;
    selected = -1;
    hover = null;
    setMsg('');
    render();
  });
  $('help-open').onclick = () => $('help').showModal();
  // 창 바깥(어두운 부분)을 눌러도 닫힌다.
  $('help').addEventListener('click', e => { if (e.target === $('help')) $('help').close(); });
  $('date').onchange = () => { if (!start($('date').value)) $('date').value = S.date; };

  document.addEventListener('keydown', e => {
    if (e.target instanceof HTMLInputElement || e.metaKey || e.ctrlKey || e.altKey || $('help').open) return;
    swallowClick = false;
    const k = e.key.toLowerCase();
    if (k === 'r') transform(P.rot);
    else if (k === 'f') transform(P.flip);
    else if (k === 'backspace' || k === 'delete') removeSelected();
    else if (k === 'escape' && selected >= 0) { selected = -1; hover = null; setMsg(''); render(); }
    else return;
    e.preventDefault();
  });

  // 탭을 가리거나 떠날 때는 타이머를 멈추고 저장한다.
  const suspend = () => { if (runningSince !== null) { pauseTimer(); save(); } };
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) suspend();
    else if (S.elapsed > 0 && !S.ended) startTimer();
  });
  window.addEventListener('pagehide', suspend);

  window.addEventListener('resize', () => { if (S) placeFloat(); });

  buildBoard();
  buildTray();
  start(today());
  setInterval(tick, 500);
})();
