/*
 * 페이지 편집 모드.
 * python3 tools/edit_server.py 로 띄운 뒤 http://localhost:8000/?edit 에서만 켜집니다.
 * 저장하면 편집 도구(data-editor)와 편집용 속성은 빠지고 페이지 HTML만 index.html에 저장됩니다.
 */
(() => {
  'use strict';

  // 클릭하면 선택되는 블록 (안쪽부터 찾음)
  const BLOCKS = [
    'section.section', 'section.hero', '.columns > .column', 'figure.fig', '.teaser > video',
    'section p', 'section h3', '.timeline .item', '.stats .stat', '.news li', '.content li',
    'ol.refs > li', '.publication-links > .button', '.publication-authors > .author-block',
    'table tr', '.pipeline > div', '.table-container',
  ].join(', ');
  // 글자를 바로 고칠 수 있는 요소
  const TEXTS = [
    'h1', 'h2', 'h3', 'h4', 'p', 'li', 'figcaption', 'td', 'th', '.num', '.lbl', '.rc-title',
    '.rc-meta', '.author-block', '.pipeline .node', '.publication-links .button span:not(.icon)',
  ].join(', ');
  // 폭을 바꿀 수 있는 블록
  const SIZABLE = 'section.section, .columns > .column, figure.fig, .teaser > video, .table-container, .news, .stats, .pipeline > div';
  const VIDEO_EXT = /\.(mp4|webm|mov|m4v|ogv)$/i;
  const MIME = { mp4: 'video/mp4', m4v: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime', ogv: 'video/ogg' };

  let sel = null, hover = null, dirty = false;
  const undoStack = [];
  let ui, bar, tb, label, statusEl, fileInput;

  const $ = (s, r = document) => r.querySelector(s);
  const isUI = n => n && n.closest && n.closest('[data-editor]');

  function makeEditable() {
    document.querySelectorAll(TEXTS).forEach(el => {
      if (isUI(el) || el.closest('nav') || el.closest('footer')) return;
      if (el.parentElement && el.parentElement.closest('[contenteditable="true"]')) return;
      el.contentEditable = 'true';
    });
  }

  function kind(el) {
    if (el.matches('section')) {
      const h = el.querySelector('h2, h1');
      return '섹션' + (h ? ': ' + h.textContent.trim().slice(0, 24) : '');
    }
    if (el.matches('video') || (el.matches('figure') && el.querySelector('video'))) return '영상';
    if (el.matches('figure')) return '그림';
    if (el.matches('.column')) return el.querySelector('video') ? '칸 (영상)' : el.querySelector('img') ? '칸 (그림)' : '칸';
    if (el.matches('.item')) return '진행 기록';
    if (el.matches('.stat')) return '숫자 칸';
    if (el.matches('li')) return '목록 항목';
    if (el.matches('tr')) return '표 한 줄';
    if (el.matches('.table-container')) return '표';
    if (el.matches('h3')) return '소제목';
    if (el.matches('p')) return '문단';
    if (el.matches('.button')) return '버튼';
    if (el.matches('.author-block')) return '이름';
    if (el.matches('.pipeline > div')) return '흐름도 칸';
    return '블록';
  }

  const mediaIn = el => (el.matches('img, video') ? el : el.querySelector('img, video'));
  const linkIn = el => (el.matches('a') ? el : el.querySelector('a'));

  // ---------- 선택과 도구 막대 ----------
  function select(el) {
    if (sel) sel.classList.remove('ed-selected');
    sel = el || null;
    if (!sel) { tb.style.display = 'none'; return; }
    sel.classList.add('ed-selected');
    label.textContent = kind(sel);
    tb.querySelector('[data-act="media"]').style.display = mediaIn(sel) ? '' : 'none';
    tb.querySelector('[data-act="link"]').style.display = linkIn(sel) ? '' : 'none';
    tb.querySelector('[data-act="parent"]').style.display =
      sel.parentElement && sel.parentElement.closest(BLOCKS) ? '' : 'none';
    const hasText = textEls(sel).length > 0;
    tb.querySelectorAll('[data-act="font-"], [data-act="font+"], [data-act="align"]')
      .forEach(b => { b.style.display = hasText ? '' : 'none'; });
    tb.querySelectorAll('[data-act="w-"], [data-act="w+"]')
      .forEach(b => { b.style.display = sel.matches(SIZABLE) ? '' : 'none'; });
    tb.style.display = 'flex';
    place();
  }

  function place() {
    if (!sel || !document.contains(sel)) { tb.style.display = 'none'; return; }
    const r = sel.getBoundingClientRect();
    let top = window.scrollY + r.top - tb.offsetHeight - 8;
    // 블록 윗부분이 메뉴에 가려지면 블록 안쪽 위에 붙임 (블록이 화면 위로 완전히 지나갔으면 그대로)
    if (r.top - tb.offsetHeight - 8 < 60 && r.bottom > 120) top = window.scrollY + Math.max(r.top, 60) + 4;
    const left = Math.min(window.scrollX + Math.max(r.left, 4), window.scrollX + document.documentElement.clientWidth - tb.offsetWidth - 8);
    tb.style.top = top + 'px';
    tb.style.left = Math.max(4, left) + 'px';
  }

  function setHover(el) {
    if (hover === el) return;
    if (hover) hover.classList.remove('ed-hover');
    hover = el;
    if (hover && hover !== sel) hover.classList.add('ed-hover');
  }

  // ---------- 되돌리기 (구조 변경 전 페이지 상태 저장) ----------
  function cleanClone(node) {
    const c = node.cloneNode(true);
    c.querySelectorAll('[data-editor]').forEach(n => n.remove());
    c.querySelectorAll('.ed-selected, .ed-hover').forEach(n => n.classList.remove('ed-selected', 'ed-hover'));
    return c;
  }
  function snapshot() {
    undoStack.push(cleanClone(document.body).innerHTML);
    if (undoStack.length > 50) undoStack.shift();
  }
  function undo() {
    if (!undoStack.length) { status('더 되돌릴 게 없어요.'); return; }
    const html = undoStack.pop();
    select(null); setHover(null);
    [...document.body.childNodes].forEach(n => { if (n !== ui) n.remove(); });
    ui.insertAdjacentHTML('beforebegin', html);
    document.querySelectorAll('video').forEach(v => v.pause());
    makeEditable();
    markDirty();
    status('되돌렸어요.');
  }

  // ---------- 동작 ----------
  function group(el) {
    // 섹션은 바로 앞의 주석(<!-- === ... === -->)도 같이 옮김
    const nodes = [el];
    if (el.matches('section')) {
      let p = el.previousSibling;
      while (p && p.nodeType === 3 && !p.textContent.trim()) p = p.previousSibling;
      if (p && p.nodeType === 8) nodes.unshift(p);
    }
    return nodes;
  }
  function move(dir) {
    const sib = dir < 0 ? sel.previousElementSibling : sel.nextElementSibling;
    if (!sib || isUI(sib) || !sib.matches(BLOCKS) || sib.matches('section.hero')) {
      status(dir < 0 ? '더 위로 옮길 수 없어요.' : '더 아래로 옮길 수 없어요.');
      return;
    }
    snapshot();
    if (dir < 0) {
      const first = group(sib)[0];
      group(sel).forEach(n => first.parentNode.insertBefore(n, first));
    } else {
      const after = sib.nextSibling;
      group(sel).forEach(n => sib.parentNode.insertBefore(n, after));
    }
    markDirty(); place();
    sel.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }
  function duplicate() {
    snapshot();
    const c = cleanClone(sel);
    c.removeAttribute('id');
    c.querySelectorAll('[id]').forEach(n => n.removeAttribute('id'));
    sel.after(c);
    markDirty();
    select(c);
    status('복제했어요. 글자나 파일을 바꿔서 쓰면 돼요.');
  }
  function remove() {
    if (sel.matches('section') && !confirm(`"${kind(sel)}" 섹션 전체를 지울까요?`)) return;
    snapshot();
    const k = kind(sel);
    group(sel).forEach(n => n.remove());
    select(null);
    markDirty();
    status(`${k} 삭제. 저장하기 전까지는 [되돌리기]로 살릴 수 있어요.`);
  }
  function editLink() {
    const a = linkIn(sel);
    const v = prompt('링크 주소 (페이지 안 섹션은 #아이디, 예: #videos)', a.getAttribute('href') || '');
    if (v === null) return;
    snapshot();
    a.setAttribute('href', v.trim());
    markDirty();
    status('링크를 바꿨어요.');
  }

  async function replaceMedia(file) {
    const target = mediaIn(sel);
    if (!target || !file) return;
    const mb = file.size / 1e6;
    if (mb > 95) { alert(`파일이 ${mb.toFixed(0)}MB예요. GitHub는 100MB 넘는 파일을 못 올려요. 압축한 뒤 다시 골라 주세요.`); return; }
    if (mb > 50 && !confirm(`파일이 ${mb.toFixed(0)}MB로 커요. 페이지가 느려질 수 있어요. 그래도 올릴까요?`)) return;
    if (/\.(mov|m4v|avi|mkv)$/i.test(file.name) &&
        !confirm('이 형식은 브라우저에 따라 재생이 안 될 수 있어요 (mp4 또는 webm 권장). 그래도 올릴까요?')) return;
    status(`올리는 중… ${file.name}`);
    const r = await fetch('/__upload?name=' + encodeURIComponent(file.name), { method: 'POST', body: file });
    const j = await r.json();
    if (!j.ok) { status('올리기 실패: ' + j.error, true); return; }
    snapshot();
    const isVid = VIDEO_EXT.test(j.path);
    let el = target;
    if (isVid && target.tagName === 'VIDEO') {
      let s = target.querySelector('source');
      if (!s) { s = document.createElement('source'); target.appendChild(s); }
      s.setAttribute('src', j.path);
      s.setAttribute('type', MIME[j.path.split('.').pop().toLowerCase()] || 'video/mp4');
      target.removeAttribute('src');
      target.removeAttribute('poster');
      target.load();
    } else if (!isVid && target.tagName === 'IMG') {
      target.setAttribute('src', j.path);
    } else if (isVid) {
      el = document.createElement('video');
      ['controls', 'muted', 'playsinline'].forEach(a => el.setAttribute(a, ''));
      el.setAttribute('preload', 'metadata');
      const s = document.createElement('source');
      s.setAttribute('src', j.path);
      s.setAttribute('type', MIME[j.path.split('.').pop().toLowerCase()] || 'video/mp4');
      el.appendChild(s);
      target.replaceWith(el);
    } else {
      el = document.createElement('img');
      el.setAttribute('src', j.path);
      el.setAttribute('alt', target.getAttribute('alt') || '');
      el.setAttribute('loading', 'lazy');
      target.replaceWith(el);
    }
    if (sel === target) select(el); else place();
    markDirty();
    status(`파일을 바꿨어요: ${j.path}. 설명 글도 맞게 고쳐 주세요.`);
  }

  // ---------- 크기 · 정렬 ----------
  function textEls(el) {
    const list = el.matches(TEXTS) ? [el] : [];
    el.querySelectorAll(TEXTS).forEach(n => { if (!isUI(n)) list.push(n); });
    return list;
  }
  function scaleFont(f) {
    const els = textEls(sel);
    if (!els.length) return;
    snapshot();
    const px = els.map(n => parseFloat(getComputedStyle(n).fontSize));
    els.forEach((n, i) => { n.style.fontSize = (Math.round(px[i] * f / 16 * 100) / 100) + 'rem'; });
    markDirty(); place();
    status(`글자 크기 ${Math.round(parseFloat(getComputedStyle(els[0]).fontSize))}px`);
  }
  function colSize(c) {
    for (const k of c.classList) { const m = /^is-(\d{1,2})$/.exec(k); if (m) return +m[1]; }
    return null;
  }
  function setColSize(c, n) {
    [...c.classList].forEach(k => { if (/^is-\d{1,2}$/.test(k)) c.classList.remove(k); });
    if (n) c.classList.add('is-' + n);
  }
  function widen(d) {
    if (sel.matches('.columns > .column') && !sel.parentElement.matches('.is-multiline')) {
      const cols = [...sel.parentElement.children].filter(n => n.matches('.column'));
      const cur = colSize(sel) || Math.round(12 / cols.length);
      const n = Math.min(10, Math.max(2, cur + d));
      snapshot();
      setColSize(sel, n);
      if (cols.length === 2) setColSize(cols.find(c => c !== sel), 12 - n);
      markDirty(); place();
      status(`이 칸 너비 ${n}/12` + (cols.length === 2 ? `, 옆 칸 ${12 - n}/12` : ''));
      return;
    }
    if (sel.matches('section')) {
      const box = sel.querySelector('.container');
      if (!box) return;
      const cur = Math.round(box.getBoundingClientRect().width / 40) * 40;
      const n = Math.min(1600, Math.max(480, cur + d * 80));
      snapshot();
      box.style.maxWidth = n + 'px';
      markDirty(); place();
      status(`이 섹션 폭 ${n}px (페이지 전체 폭은 아래 막대에서)`);
      return;
    }
    const parentW = sel.parentElement.getBoundingClientRect().width || 1;
    const cur = Math.round(sel.getBoundingClientRect().width / parentW * 10) * 10;
    const n = Math.min(100, Math.max(20, cur + d * 10));
    snapshot();
    sel.style.maxWidth = n + '%';
    sel.style.marginLeft = 'auto';
    sel.style.marginRight = 'auto';
    if (/^inline/.test(getComputedStyle(sel).display)) sel.style.display = 'block';
    markDirty(); place();
    status(`폭 ${n}%`);
  }
  function toggleAlign() {
    snapshot();
    const center = getComputedStyle(sel).textAlign === 'center';
    sel.style.textAlign = center ? 'left' : 'center';
    markDirty();
    status(center ? '왼쪽 정렬' : '가운데 정렬');
  }
  function resetStyle() {
    snapshot();
    textEls(sel).forEach(n => n.style.removeProperty('font-size'));
    ['max-width', 'margin-left', 'margin-right', 'text-align', 'display'].forEach(p => sel.style.removeProperty(p));
    if (sel.matches('section')) { const box = sel.querySelector('.container'); if (box) box.style.removeProperty('max-width'); }
    if (sel.matches('.columns > .column') && !sel.parentElement.matches('.is-multiline')) {
      [...sel.parentElement.children].filter(n => n.matches('.column')).forEach(c => setColSize(c, null));
    }
    markDirty(); place();
    status('크기와 정렬을 기본으로 되돌렸어요.' + (sel.matches('.column') ? ' (칸 너비는 같은 비율로)' : ''));
  }

  // 페이지 전체 설정: <style id="page-settings"> 에 저장 (index.html에 같이 저장됨)
  const PAGE = { font: 16, width: 960 };
  function pageStyleEl() {
    let st = document.getElementById('page-settings');
    if (!st) { st = document.createElement('style'); st.id = 'page-settings'; document.head.appendChild(st); }
    return st;
  }
  function readPage() {
    const t = (document.getElementById('page-settings') || {}).textContent || '';
    const f = /html\s*{\s*font-size:\s*([\d.]+)px/.exec(t); if (f) PAGE.font = +f[1];
    const w = /max-width:\s*([\d.]+)px/.exec(t); if (w) PAGE.width = +w[1];
  }
  function writePage() {
    const rules = [];
    if (PAGE.font !== 16) rules.push(`html { font-size: ${PAGE.font}px; }`);
    if (PAGE.width !== 960) rules.push(`.container.is-max-desktop { max-width: ${PAGE.width}px !important; }`);
    pageStyleEl().textContent = rules.length ? '\n    ' + rules.join('\n    ') + '\n  ' : '';
    $('.ed-pfont', ui).textContent = Math.round(PAGE.font / 16 * 100) + '%';
    $('.ed-pwidth', ui).textContent = PAGE.width + 'px';
    markDirty(); place();
  }

  // ---------- 저장 ----------
  function serialize() {
    const root = document.documentElement.cloneNode(true);
    root.querySelectorAll('[data-editor]').forEach(n => n.remove());
    root.querySelectorAll('[contenteditable]').forEach(n => n.removeAttribute('contenteditable'));
    root.querySelectorAll('.ed-selected, .ed-hover, .navbar-burger.is-active, .navbar-menu.is-active')
      .forEach(n => n.classList.remove('ed-selected', 'ed-hover', 'is-active'));
    const body = root.querySelector('body');
    body.classList.remove('ed-on');
    root.querySelectorAll('[class=""]').forEach(n => n.removeAttribute('class'));
    root.querySelectorAll('[style=""]').forEach(n => n.removeAttribute('style'));
    const ps = root.querySelector('#page-settings');
    if (ps && !ps.textContent.trim()) ps.remove();
    // 지운 섹션을 가리키는 메뉴·버튼은 빼고, 본문 링크는 글자만 남김
    let fixed = 0;
    root.querySelectorAll('a[href^="#"]').forEach(a => {
      const id = a.getAttribute('href').slice(1);
      if (!id || root.querySelector('#' + CSS.escape(id))) return;
      fixed++;
      if (a.closest('nav') || a.closest('.publication-links')) a.remove();
      else a.replaceWith(document.createTextNode(a.textContent));
    });
    return { html: '<!DOCTYPE html>\n' + root.outerHTML + '\n', fixed };
  }

  async function save() {
    const { html, fixed } = serialize();
    status('저장하는 중…');
    let j;
    try {
      const r = await fetch('/__save', { method: 'POST', headers: { 'Content-Type': 'text/html; charset=utf-8' }, body: html });
      j = await r.json();
    } catch (e) {
      status('저장 실패: 편집 서버(tools/edit_server.py)가 켜져 있는지 확인해 주세요.', true);
      return null;
    }
    if (!j.ok) { status('저장 실패: ' + j.error, true); return j; }
    dirty = false;
    const msg = ['저장했어요.'];
    if (fixed) msg.push(`지운 섹션을 가리키던 링크 ${fixed}개 정리.`);
    if (j.trashed.length) msg.push(`안 쓰는 파일 ${j.trashed.length}개를 .edit_trash로 옮김 (${j.trashed.join(', ')}).`);
    if (j.restored.length) msg.push(`휴지통에서 ${j.restored.length}개 되살림.`);
    if (j.missing.length) msg.push(`없는 파일: ${j.missing.join(', ')}`);
    status(msg.join(' '), j.missing.length > 0);
    return j;
  }

  // ---------- 화면 ----------
  function status(t, warn) {
    statusEl.textContent = t;
    statusEl.classList.toggle('warn', !!warn);
  }
  function markDirty() { dirty = true; }

  function buildUI() {
    ui = document.createElement('div');
    ui.setAttribute('data-editor', '');
    ui.innerHTML = `
      <div class="ed-toolbar">
        <span class="ed-label"></span>
        <button type="button" data-act="parent" title="바깥 블록 선택">바깥 선택</button>
        <button type="button" data-act="up" title="위로">▲</button>
        <button type="button" data-act="down" title="아래로">▼</button>
        <button type="button" data-act="dup">복제</button>
        <button type="button" data-act="media">파일 바꾸기</button>
        <button type="button" data-act="link">링크</button>
        <span class="ed-sep"></span>
        <button type="button" data-act="font-" title="글자 작게">가−</button>
        <button type="button" data-act="font+" title="글자 크게">가+</button>
        <button type="button" data-act="w-" title="좁게">폭−</button>
        <button type="button" data-act="w+" title="넓게">폭+</button>
        <button type="button" data-act="align" title="가운데 / 왼쪽 정렬">정렬</button>
        <button type="button" data-act="reset" title="크기와 정렬을 기본으로">기본</button>
        <span class="ed-sep"></span>
        <button type="button" data-act="del" class="danger">삭제</button>
      </div>
      <div class="ed-bar">
        <strong>편집 모드</strong>
        <span class="ed-help">글자 클릭 → 고치기 (굵게 Ctrl+B) · 블록 클릭 → 도구 · 저장 Ctrl+S · 해제 Esc</span>
        <span class="ed-group">전체 글자 <button type="button" data-act="pfont-">−</button><b class="ed-pfont">100%</b><button type="button" data-act="pfont+">+</button></span>
        <span class="ed-group">페이지 폭 <button type="button" data-act="pwidth-">−</button><b class="ed-pwidth">960px</b><button type="button" data-act="pwidth+">+</button></span>
        <span class="ed-status"></span>
        <button type="button" data-act="undo">되돌리기</button>
        <a href="./" target="_blank" rel="noopener">저장된 페이지 보기</a>
        <button type="button" data-act="save" class="primary">저장</button>
      </div>
      <input type="file" accept="image/*,video/*" hidden>`;
    document.body.appendChild(ui);
    tb = $('.ed-toolbar', ui); label = $('.ed-label', ui); bar = $('.ed-bar', ui);
    statusEl = $('.ed-status', ui); fileInput = $('input[type=file]', ui);
    fileInput.addEventListener('change', () => { replaceMedia(fileInput.files[0]); fileInput.value = ''; });
    ui.addEventListener('click', e => {
      const b = e.target.closest('[data-act]');
      if (!b) return;
      const act = b.dataset.act;
      if (act === 'save') return save();
      if (act === 'undo') return undo();
      if (act === 'pfont-' || act === 'pfont+') { PAGE.font = Math.min(22, Math.max(12, PAGE.font + (act === 'pfont+' ? 1 : -1))); return writePage(); }
      if (act === 'pwidth-' || act === 'pwidth+') { PAGE.width = Math.min(1600, Math.max(640, PAGE.width + (act === 'pwidth+' ? 80 : -80))); return writePage(); }
      if (!sel) return;
      if (act === 'parent') select(sel.parentElement.closest(BLOCKS));
      else if (act === 'up') move(-1);
      else if (act === 'down') move(1);
      else if (act === 'dup') duplicate();
      else if (act === 'del') remove();
      else if (act === 'link') editLink();
      else if (act === 'media') fileInput.click();
      else if (act === 'font-') scaleFont(1 / 1.1);
      else if (act === 'font+') scaleFont(1.1);
      else if (act === 'w-') widen(-1);
      else if (act === 'w+') widen(1);
      else if (act === 'align') toggleAlign();
      else if (act === 'reset') resetStyle();
    });
  }

  function init() {
    document.body.classList.add('ed-on');
    document.querySelectorAll('video').forEach(v => v.pause());
    makeEditable();
    buildUI();
    readPage();
    $('.ed-pfont', ui).textContent = Math.round(PAGE.font / 16 * 100) + '%';
    $('.ed-pwidth', ui).textContent = PAGE.width + 'px';

    document.addEventListener('click', e => {
      if (isUI(e.target)) return;
      const a = e.target.closest('a');
      if (a) e.preventDefault();
      select(e.target.closest(BLOCKS));
    }, true);
    document.addEventListener('mouseover', e => { if (!isUI(e.target)) setHover(e.target.closest(BLOCKS)); });
    document.addEventListener('keydown', e => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); save(); return; }
      if (e.key === 'Escape') { select(null); if (document.activeElement) document.activeElement.blur(); return; }
      const host = e.target.closest && e.target.closest('[contenteditable="true"]');
      if (host && e.key === 'Enter') { e.preventDefault(); document.execCommand('insertLineBreak'); }
    });
    document.addEventListener('paste', e => {
      if (!(e.target.closest && e.target.closest('[contenteditable="true"]'))) return;
      e.preventDefault();
      document.execCommand('insertText', false, (e.clipboardData || window.clipboardData).getData('text/plain'));
    });
    document.addEventListener('input', e => { if (!isUI(e.target)) { markDirty(); place(); } });
    window.addEventListener('scroll', place, { passive: true });
    window.addEventListener('resize', place);
    window.addEventListener('beforeunload', e => { if (dirty) { e.preventDefault(); e.returnValue = ''; } });
    status('수식은 편집 모드에서 원본(LaTeX) 그대로 보여요.');
    window.__editor = { select, save, serialize, undo, move, duplicate, remove, get selected() { return sel; } };
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
