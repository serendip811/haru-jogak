// 하루조각 — 화면과 조작. 판·풀이 로직은 puzzle.js(window.Puzzle)에 있다.
(function () {
  'use strict';

  const P = window.Puzzle;
  const { W, H, LABELS, WEEKDAYS } = P;
  const COLORS = ['#55796b', '#b27b51', '#7586a9', '#a66572', '#80765b', '#6f8b9c', '#9c775d', '#66846a', '#8e79a2', '#536477'];
  const MAX_HINTS = 3;
  const STORE = 'haru-jogak:v1:';
  const DRAG_START_PX = 6;
  const PREVIEW_UNIT = 13;

  const $ = id => document.getElementById(id);
  const cellEls = [], pieceEls = [];

  let S = null;            // 날짜 하나의 게임 상태 (저장 대상)
  let selected = -1;       // 고른 조각 번호
  let runningSince = null; // 타이머가 돌기 시작한 시각. 멈춰 있으면 null
  let drag = null;         // 끌기 진행 상태
  let hover = null;        // 판 위 미리보기 위치 {i, x, y}
  let lastDragEnd = 0;     // 끌기 직후 따라오는 click 을 무시하기 위한 시각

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

  function transform(fn) {
    if (!canEdit()) return;
    const p = S.pieces[selected];
    startTimer();
    p.shape = fn(p.shape);
    hover = null;
    // 판에 놓인 조각은 제자리에서 돌린다. 안 맞으면 트레이로 돌려보낸다.
    if (p.pos && !fit(selected, p.pos.x, p.pos.y)) {
      p.pos = null;
      setMsg('돌린 모양이 그 자리에 맞지 않아 조각을 뺐어요. 다시 놓아 주세요.');
    } else setMsg('');
    commit();
  }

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

  function previewSvg(shape, color) {
    const u = PREVIEW_UNIT;
    const w = Math.max(...shape.map(c => c[0])) + 1, h = Math.max(...shape.map(c => c[1])) + 1;
    const rects = shape.map(([x, y]) => `<rect x="${x * u}" y="${y * u}" width="${u - 1}" height="${u - 1}" rx="2" fill="${color}"/>`).join('');
    return `<svg width="${w * u}" height="${h * u}" viewBox="0 0 ${w * u} ${h * u}" aria-hidden="true">${rects}</svg>`;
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

    const placed = S.pieces.filter(p => p.pos).length;
    $('progress').textContent = `${placed}/${S.pieces.length} 조각`;
    $('hints').textContent = `힌트 ${S.hints}/${MAX_HINTS}`;
    $('hint').textContent = `힌트 (${MAX_HINTS - S.hints})`;
    $('hint').disabled = S.ended || S.hints >= MAX_HINTS;
    $('answer').disabled = S.ended;
    $('rotate').disabled = $('flip').disabled = !canEdit();
    $('remove').disabled = !canEdit() || !S.pieces[selected].pos;
    $('share').disabled = !S.ended;
    tick();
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
  }

  function activateDrag() {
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
  const justDragged = () => Date.now() - lastDragEnd < 350;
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
        selected = selected === i ? -1 : i;
        hover = null;
        setMsg(selected === i ? '회전·뒤집기·빼기를 하거나, 끌어서 옮기세요.' : '');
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
        selected = selected === i ? -1 : i;
        hover = null;
        setMsg(selected !== i ? '' : S.pieces[i].pos ? '판에 놓인 조각이에요. 돌리거나 빼거나, 다른 칸을 눌러 옮길 수 있어요.' : '판의 칸을 누르면 조각의 맨 윗줄 왼쪽 칸이 그 자리에 놓입니다.');
        render();
      });

      $('tray').append(b);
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
  $('date').onchange = () => { if (!start($('date').value)) $('date').value = S.date; };

  document.addEventListener('keydown', e => {
    if (e.target instanceof HTMLInputElement || e.metaKey || e.ctrlKey || e.altKey) return;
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

  buildBoard();
  buildTray();
  start(today());
  setInterval(tick, 500);
})();
