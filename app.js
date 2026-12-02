/* 밈 메이커 — 외부 라이브러리 없이 동작 */
(function () {
  'use strict';

  // ===================== 설정 =====================
  const RATIOS = { '1:1': [1080, 1080], '4:5': [1080, 1350], '9:16': [1080, 1920] };
  const FONT_STACK = '"Apple SD Gothic Neo", "Malgun Gothic", "Noto Sans KR", "Noto Sans CJK KR", "Segoe UI", system-ui, sans-serif, "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji"';
  const MAX_TEXT = 300;
  const MAX_FILE_BYTES = 20 * 1024 * 1024;
  const MAX_SIDE = 10000;
  const MIN_FONT = 16;
  const TPL_KEY = 'meme-maker-templates';
  const MAX_TEMPLATES = 100;
  const MAX_IMPORT_BYTES = 1024 * 1024;

  function defaultTexts() {
    return [
      { id: 'top', label: '② 위 문구', text: '사진을 올리고', x: 50, y: 12, size: 96, color: '#ffffff', strokeColor: '#000000', stroke: 8, align: 'center' },
      { id: 'bottom', label: '② 아래 문구', text: '문구를 바꿔 보세요', x: 50, y: 88, size: 96, color: '#ffffff', strokeColor: '#000000', stroke: 8, align: 'center' },
    ];
  }

  const state = {
    ratio: '1:1',
    fit: 'cover',
    bgMode: 'gradient',
    bgColor: '#2b2d42',
    format: 'png',
    texts: defaultTexts(),
    activeTemplateId: null,
  };
  let image = null;          // { bitmap, name, w, h }
  let layoutBoxes = [];      // 문구별 그려진 영역 (드래그 판정용)

  // ===================== DOM =====================
  const $ = (id) => document.getElementById(id);
  const canvas = $('canvas');
  const ctx = canvas.getContext('2d');
  const el = {
    toast: $('toast'), fileInput: $('fileInput'), dropZone: $('dropZone'), fileStatus: $('fileStatus'),
    fit: $('fit'), bgMode: $('bgMode'), bgColor: $('bgColor'), clearImageBtn: $('clearImageBtn'),
    textPanels: $('textPanels'), format: $('format'), downloadBtn: $('downloadBtn'), outputInfo: $('outputInfo'),
    tplName: $('tplName'), tplCreateBtn: $('tplCreateBtn'), tplList: $('tplList'), tplStatus: $('tplStatus'),
    exportBtn: $('exportBtn'), importInput: $('importInput'),
  };

  let toastTimer = null;
  function toast(msg, bad) {
    el.toast.textContent = msg;
    el.toast.className = 'toast' + (bad ? ' bad' : '');
    el.toast.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.toast.hidden = true; }, bad ? 6000 : 3000);
  }

  // ===================== 그리기 (미리보기 = 다운로드) =====================
  function fontOf(size) { return '900 ' + size + 'px ' + FONT_STACK; }

  // 글자 단위 = 사람이 보는 한 글자(자소 클러스터). 이모지 👨‍👩‍👧‍👦, 🇰🇷, 👍🏽 가 중간에 쪼개지지 않게 한다
  const segmenter = typeof Intl !== 'undefined' && Intl.Segmenter ? new Intl.Segmenter('ko', { granularity: 'grapheme' }) : null;
  function graphemes(str) {
    if (segmenter) return Array.from(segmenter.segment(str), (x) => x.segment);
    // Segmenter가 없는 브라우저용 대체: 결합 문자(ZWJ, 변형 선택자, 피부색, 국기 쌍)를 앞 글자에 붙인다
    const out = [];
    for (const ch of Array.from(str)) {
      const cp = ch.codePointAt(0);
      const prev = out[out.length - 1];
      const joiner = cp === 0x200d || (cp >= 0xfe00 && cp <= 0xfe0f) || (cp >= 0x1f3fb && cp <= 0x1f3ff) || (cp >= 0xe0020 && cp <= 0xe007f);
      const afterZwj = prev && prev.endsWith('\u200d');
      const flagPair = prev && cp >= 0x1f1e6 && cp <= 0x1f1ff && Array.from(prev).length === 1 && prev.codePointAt(0) >= 0x1f1e6 && prev.codePointAt(0) <= 0x1f1ff;
      if (prev && (joiner || afterZwj || flagPair)) out[out.length - 1] += ch; else out.push(ch);
    }
    return out;
  }

  // 줄바꿈: 공백 기준으로 나누고, 한 단어가 너무 길면 글자(자소 클러스터) 단위로 나눈다
  function wrapLines(c, text, maxWidth) {
    const out = [];
    const paragraphs = text.split('\n');
    for (const para of paragraphs) {
      if (para === '') { out.push(''); continue; }
      const words = para.split(' ');
      let line = '';
      for (let wi = 0; wi < words.length; wi++) {
        const word = words[wi];
        const candidate = line === '' ? word : line + ' ' + word;
        if (c.measureText(candidate).width <= maxWidth) {
          line = candidate;
          continue;
        }
        if (line !== '') { out.push(line); line = ''; }
        if (c.measureText(word).width <= maxWidth) {
          line = word;
        } else {
          // 긴 단어(한글 문장 등)는 글자 단위로 자르기
          for (const ch of graphemes(word)) {
            if (c.measureText(line + ch).width > maxWidth && line !== '') {
              out.push(line);
              line = ch;
            } else {
              line += ch;
            }
          }
        }
      }
      out.push(line);
    }
    return out;
  }

  function layoutText(c, t, W, H) {
    const pad = Math.round(W * 0.04);
    const maxWidth = W - pad * 2;
    const maxHeight = H - pad * 2;
    let size = t.size;
    let lines;
    let shrunk = false;
    for (;;) {
      c.font = fontOf(size);
      lines = wrapLines(c, t.text, maxWidth);
      const h = lines.length * size * 1.2;
      if (h <= maxHeight || size <= MIN_FONT) break;
      size = Math.max(MIN_FONT, size - 2);
      shrunk = true;
    }
    c.font = fontOf(size);
    const lh = size * 1.2;
    const widths = lines.map((l) => c.measureText(l).width);
    const blockW = Math.max(0, ...widths);
    const blockH = lines.length * lh;
    // 가로 기준점
    let ax = (t.x / 100) * W;
    let left = t.align === 'left' ? ax : t.align === 'right' ? ax - blockW : ax - blockW / 2;
    left = Math.min(Math.max(left, pad), Math.max(pad, W - pad - blockW));
    ax = t.align === 'left' ? left : t.align === 'right' ? left + blockW : left + blockW / 2;
    // 세로 기준점 = 블록 가운데
    let top = (t.y / 100) * H - blockH / 2;
    top = Math.min(Math.max(top, pad), Math.max(pad, H - pad - blockH));
    return { size, lines, lh, ax, top, left, blockW, blockH, shrunk, overflow: blockH > maxHeight };
  }

  function drawBackground(c, W, H) {
    c.clearRect(0, 0, W, H);
    const mode = state.bgMode === 'transparent' && state.format === 'jpeg' ? 'color' : state.bgMode;
    if (mode === 'color') {
      c.fillStyle = state.bgColor;
      c.fillRect(0, 0, W, H);
    } else if (mode === 'gradient') {
      const g = c.createLinearGradient(0, 0, W, H);
      g.addColorStop(0, state.bgColor);
      g.addColorStop(1, '#ff9f1c');
      c.fillStyle = g;
      c.fillRect(0, 0, W, H);
    }
  }

  function drawImage(c, W, H) {
    if (!image) return;
    const iw = image.w, ih = image.h;
    const scale = state.fit === 'cover' ? Math.max(W / iw, H / ih) : Math.min(W / iw, H / ih);
    const dw = iw * scale, dh = ih * scale;
    c.imageSmoothingQuality = 'high';
    c.drawImage(image.bitmap, (W - dw) / 2, (H - dh) / 2, dw, dh);
  }

  function render() {
    const [W, H] = RATIOS[state.ratio];
    if (canvas.width !== W || canvas.height !== H) { canvas.width = W; canvas.height = H; }
    drawBackground(ctx, W, H);
    drawImage(ctx, W, H);
    layoutBoxes = [];
    state.texts.forEach((t, i) => {
      const warnEl = el.textPanels.children[i] && el.textPanels.children[i].querySelector('.tb-warn');
      if (t.text.trim() === '') {
        layoutBoxes.push(null);
        if (warnEl) warnEl.hidden = true;
        return;
      }
      const L = layoutText(ctx, t, W, H);
      ctx.font = fontOf(L.size);
      ctx.textAlign = t.align;
      ctx.textBaseline = 'middle';
      ctx.lineJoin = 'round';
      ctx.miterLimit = 2;
      L.lines.forEach((line, li) => {
        const y = L.top + li * L.lh + L.lh / 2;
        if (t.stroke > 0) {
          ctx.lineWidth = t.stroke * 2 * (L.size / t.size);
          ctx.strokeStyle = t.strokeColor;
          ctx.strokeText(line, L.ax, y);
        }
        ctx.fillStyle = t.color;
        ctx.fillText(line, L.ax, y);
      });
      layoutBoxes.push({ x: L.left, y: L.top, w: L.blockW, h: L.blockH, L });
      if (warnEl) {
        if (L.shrunk) {
          warnEl.textContent = '문구가 길어서 글자 크기를 ' + L.size + 'px로 자동으로 줄였어요.';
          warnEl.hidden = false;
        } else warnEl.hidden = true;
      }
    });
    el.outputInfo.textContent = '다운로드 크기: ' + W + '×' + H + 'px · ' + (state.format === 'png' ? 'PNG' : 'JPEG') +
      (image ? ' · 원본 ' + image.w + '×' + image.h + 'px' : '');
  }

  let raf = 0;
  function scheduleRender() {
    if (raf) return;
    raf = requestAnimationFrame(() => { raf = 0; render(); });
  }

  // ===================== 이미지 불러오기 =====================
  function sniff(bytes) {
    const b = bytes;
    const s = (i, str) => str.split('').every((ch, k) => b[i + k] === ch.charCodeAt(0));
    if (b.length >= 8 && b[0] === 0x89 && s(1, 'PNG') && b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a) return 'png';
    if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpeg';
    if (s(0, 'GIF8')) return 'GIF';
    if (s(0, 'RIFF') && s(8, 'WEBP')) return 'WebP';
    if (s(0, 'BM')) return 'BMP';
    if (s(0, '%PDF')) return 'PDF';
    if (s(4, 'ftyp')) return s(8, 'avif') ? 'AVIF' : (s(8, 'heic') || s(8, 'heix') || s(8, 'mif1')) ? 'HEIC' : 'MP4/HEIF 계열';
    if (s(0, 'PK')) return 'ZIP/문서';
    const head = new TextDecoder('utf-8', { fatal: false }).decode(b.slice(0, 200)).trimStart().toLowerCase();
    if (head.startsWith('<svg') || head.startsWith('<?xml') && head.includes('<svg')) return 'SVG';
    if (head.startsWith('<')) return 'HTML/XML 텍스트';
    return null;
  }

  function setFileStatus(msg, kind) {
    el.fileStatus.textContent = msg;
    el.fileStatus.className = 'file-status' + (kind ? ' ' + kind : '');
  }

  function reject(reason) {
    setFileStatus('❌ ' + reason + ' 지금까지 편집한 내용은 그대로예요.', 'bad');
    toast('불러오지 않았어요: ' + reason, true);
  }

  async function loadFile(file) {
    if (!file) return;
    const name = file.name || '이름 없는 파일';
    if (file.size === 0) return reject('"' + name + '"은(는) 빈 파일이에요.');
    if (file.size > MAX_FILE_BYTES) return reject('"' + name + '"은(는) ' + (file.size / 1048576).toFixed(1) + 'MB라서 20MB 제한을 넘어요.');
    let bytes;
    try {
      bytes = new Uint8Array(await file.slice(0, 512).arrayBuffer());
    } catch (e) {
      return reject('"' + name + '"을(를) 읽지 못했어요.');
    }
    const kind = sniff(bytes);
    if (kind !== 'png' && kind !== 'jpeg') {
      return reject('"' + name + '"은(는) ' + (kind ? kind + ' 형식이라' : 'PNG·JPEG 파일이 아니라서') + ' 지원하지 않아요. PNG 또는 JPEG만 불러올 수 있어요.');
    }
    let bitmap;
    try {
      bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
    } catch (e) {
      return reject('"' + name + '"은(는) ' + kind.toUpperCase() + ' 파일이지만 내용이 손상돼서 열 수 없어요.');
    }
    if (bitmap.width > MAX_SIDE || bitmap.height > MAX_SIDE) {
      const w = bitmap.width, h = bitmap.height;
      bitmap.close && bitmap.close();
      return reject('"' + name + '"은(는) ' + w + '×' + h + 'px라서 가로세로 10,000px 제한을 넘어요.');
    }
    if (image && image.bitmap.close) image.bitmap.close();
    image = { bitmap, name, w: bitmap.width, h: bitmap.height, type: kind };
    setFileStatus('✅ ' + name + ' (' + kind.toUpperCase() + ', ' + bitmap.width + '×' + bitmap.height + 'px)', 'ok');
    render();
  }

  // ===================== 문구 패널 =====================
  function buildTextPanels() {
    const tpl = $('textPanelTpl');
    el.textPanels.textContent = '';
    state.texts.forEach((t, i) => {
      const node = tpl.content.firstElementChild.cloneNode(true);
      node.dataset.index = String(i);
      node.querySelector('.tb-title').textContent = t.label;
      const ta = node.querySelector('.tb-text');
      ta.setAttribute('aria-label', t.label + ' 내용');
      ta.placeholder = '문구를 입력하세요 (Enter로 줄바꿈)';
      el.textPanels.appendChild(node);
      bindTextPanel(node, i);
    });
    syncTextPanels();
  }

  function syncTextPanels() {
    state.texts.forEach((t, i) => {
      const node = el.textPanels.children[i];
      if (!node) return;
      const q = (c) => node.querySelector(c);
      if (q('.tb-text').value !== t.text) q('.tb-text').value = t.text;
      q('.tb-count').textContent = String(t.text.length);
      q('.tb-x').value = t.x; q('.tb-x-out').textContent = t.x + '%';
      q('.tb-y').value = t.y; q('.tb-y-out').textContent = t.y + '%';
      q('.tb-size').value = t.size; q('.tb-size-out').textContent = t.size + 'px';
      q('.tb-stroke').value = t.stroke; q('.tb-stroke-out').textContent = t.stroke + 'px';
      q('.tb-color').value = t.color;
      q('.tb-stroke-color').value = t.strokeColor;
      q('.tb-align').value = t.align;
    });
  }

  function bindTextPanel(node, i) {
    const q = (c) => node.querySelector(c);
    q('.tb-text').addEventListener('input', (e) => {
      let v = e.target.value;
      const limitEl = q('.tb-limit');
      if (v.length > MAX_TEXT) {
        // 300자를 넘는 부분만 잘라내고(이모지가 반쪽 나지 않게), 잘랐다는 사실을 알린다
        const cut = v.length - MAX_TEXT;
        let kept = '';
        for (const g of graphemes(v)) { if (kept.length + g.length > MAX_TEXT) break; kept += g; }
        v = kept;
        e.target.value = v;
        limitEl.textContent = '⚠️ 문구는 최대 ' + MAX_TEXT + '자까지라서 넘친 ' + (cut + (MAX_TEXT - kept.length)) + '자는 넣지 않았어요. 기존 문구는 그대로예요.';
        limitEl.hidden = false;
        toast('문구는 최대 ' + MAX_TEXT + '자까지 들어가요. 넘친 부분은 넣지 않았어요.', true);
      } else if (v.length < MAX_TEXT) {
        limitEl.hidden = true;
      }
      state.texts[i].text = v;
      q('.tb-count').textContent = String(v.length);
      scheduleRender();
    });
    const num = (cls, key, unit) => {
      q(cls).addEventListener('input', (e) => {
        state.texts[i][key] = Number(e.target.value);
        q(cls + '-out').textContent = e.target.value + unit;
        scheduleRender();
      });
    };
    num('.tb-x', 'x', '%');
    num('.tb-y', 'y', '%');
    num('.tb-size', 'size', 'px');
    num('.tb-stroke', 'stroke', 'px');
    q('.tb-color').addEventListener('input', (e) => { state.texts[i].color = e.target.value; scheduleRender(); });
    q('.tb-stroke-color').addEventListener('input', (e) => { state.texts[i].strokeColor = e.target.value; scheduleRender(); });
    q('.tb-align').addEventListener('change', (e) => { state.texts[i].align = e.target.value; scheduleRender(); });
  }

  // ===================== 드래그로 문구 옮기기 =====================
  let drag = null;
  function canvasPoint(e) {
    const r = canvas.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * canvas.width, y: ((e.clientY - r.top) / r.height) * canvas.height };
  }
  canvas.addEventListener('pointerdown', (e) => {
    const p = canvasPoint(e);
    for (let i = layoutBoxes.length - 1; i >= 0; i--) {
      const b = layoutBoxes[i];
      if (b && p.x >= b.x - 20 && p.x <= b.x + b.w + 20 && p.y >= b.y - 20 && p.y <= b.y + b.h + 20) {
        drag = { i, start: p, x0: state.texts[i].x, y0: state.texts[i].y };
        canvas.setPointerCapture(e.pointerId);
        canvas.classList.add('dragging');
        e.preventDefault();
        return;
      }
    }
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const p = canvasPoint(e);
    const t = state.texts[drag.i];
    t.x = Math.round(Math.min(100, Math.max(0, drag.x0 + ((p.x - drag.start.x) / canvas.width) * 100)));
    t.y = Math.round(Math.min(100, Math.max(0, drag.y0 + ((p.y - drag.start.y) / canvas.height) * 100)));
    syncTextPanels();
    scheduleRender();
  });
  const endDrag = () => { drag = null; canvas.classList.remove('dragging'); };
  canvas.addEventListener('pointerup', endDrag);
  canvas.addEventListener('pointercancel', endDrag);

  // ===================== 화면비·배경·다운로드 =====================
  function setRatio(r) {
    if (!RATIOS[r]) return;
    state.ratio = r;
    document.querySelectorAll('.tab').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.ratio === r)));
    render();
  }

  function syncControls() {
    el.fit.value = state.fit;
    el.bgMode.value = state.bgMode;
    el.bgColor.value = state.bgColor;
    el.format.value = state.format;
    el.bgMode.querySelector('option[value="transparent"]').disabled = state.format === 'jpeg';
    document.querySelectorAll('.tab').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.ratio === state.ratio)));
  }

  function download() {
    render(); // 미리보기와 같은 캔버스를 그대로 저장
    const type = state.format === 'jpeg' ? 'image/jpeg' : 'image/png';
    canvas.toBlob((blob) => {
      if (!blob) { toast('이미지를 만들지 못했어요. 다시 시도해 주세요.', true); return; }
      const [W, H] = RATIOS[state.ratio];
      const d = new Date();
      const stamp = d.getFullYear() + String(d.getMonth() + 1).padStart(2, '0') + String(d.getDate()).padStart(2, '0') + '-' +
        String(d.getHours()).padStart(2, '0') + String(d.getMinutes()).padStart(2, '0') + String(d.getSeconds()).padStart(2, '0');
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'meme-' + state.ratio.replace(':', 'x') + '-' + W + 'x' + H + '-' + stamp + (state.format === 'jpeg' ? '.jpg' : '.png');
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 2000);
      toast('다운로드했어요: ' + W + '×' + H + 'px');
    }, type, 0.92);
  }

  // ===================== 템플릿 저장소 =====================
  const HEX = /^#[0-9a-fA-F]{6}$/;
  function newId() {
    if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
    return 'id-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
  }

  // 템플릿 하나 검증: 문제 목록(빈 배열이면 정상)을 돌려준다
  function validateTemplate(t, path) {
    const errs = [];
    const need = (cond, msg) => { if (!cond) errs.push(path + msg); };
    if (!t || typeof t !== 'object' || Array.isArray(t)) return [path + ': 객체가 아니에요'];
    need(typeof t.name === 'string' && t.name.trim().length > 0 && t.name.length <= 40, '.name: 1~40자 문자열이 필요해요');
    need(Object.prototype.hasOwnProperty.call(RATIOS, t.ratio), '.ratio: "1:1", "4:5", "9:16" 중 하나여야 해요');
    need(t.fit === 'cover' || t.fit === 'contain', '.fit: "cover" 또는 "contain"이어야 해요');
    need(['color', 'gradient', 'transparent'].includes(t.bgMode), '.bgMode: "color", "gradient", "transparent" 중 하나여야 해요');
    need(typeof t.bgColor === 'string' && HEX.test(t.bgColor), '.bgColor: #RRGGBB 색상이 필요해요');
    if (t.id !== undefined) need(typeof t.id === 'string' && t.id.length > 0 && t.id.length <= 80, '.id: 문자열이어야 해요');
    if (!Array.isArray(t.texts) || t.texts.length !== 2) {
      errs.push(path + '.texts: 문구 2개(위·아래) 배열이 필요해요');
      return errs;
    }
    t.texts.forEach((x, k) => {
      const p = path + '.texts[' + k + ']';
      if (!x || typeof x !== 'object') { errs.push(p + ': 객체가 아니에요'); return; }
      if (typeof x.text !== 'string' || x.text.length > MAX_TEXT) errs.push(p + '.text: ' + MAX_TEXT + '자 이하 문자열이 필요해요');
      [['x', 0, 100], ['y', 0, 100], ['size', 20, 200], ['stroke', 0, 20]].forEach(([key, lo, hi]) => {
        if (typeof x[key] !== 'number' || !Number.isFinite(x[key]) || x[key] < lo || x[key] > hi) errs.push(p + '.' + key + ': ' + lo + '~' + hi + ' 숫자가 필요해요');
      });
      if (typeof x.color !== 'string' || !HEX.test(x.color)) errs.push(p + '.color: #RRGGBB 색상이 필요해요');
      if (typeof x.strokeColor !== 'string' || !HEX.test(x.strokeColor)) errs.push(p + '.strokeColor: #RRGGBB 색상이 필요해요');
      if (!['left', 'center', 'right'].includes(x.align)) errs.push(p + '.align: "left", "center", "right" 중 하나여야 해요');
    });
    return errs;
  }

  function cleanTemplate(t) {
    return {
      id: typeof t.id === 'string' && t.id ? t.id : newId(),
      name: t.name.trim(),
      ratio: t.ratio,
      fit: t.fit,
      bgMode: t.bgMode,
      bgColor: t.bgColor.toLowerCase(),
      texts: t.texts.map((x) => ({
        text: x.text, x: x.x, y: x.y, size: x.size, color: x.color.toLowerCase(),
        strokeColor: x.strokeColor.toLowerCase(), stroke: x.stroke, align: x.align,
      })),
      createdAt: typeof t.createdAt === 'string' ? t.createdAt : new Date().toISOString(),
      updatedAt: typeof t.updatedAt === 'string' ? t.updatedAt : new Date().toISOString(),
    };
  }

  let templates = [];
  function loadTemplates() {
    let raw = null;
    try { raw = localStorage.getItem(TPL_KEY); } catch (e) { setTplStatus('브라우저 저장소를 쓸 수 없어서 템플릿이 이번 접속에만 유지돼요.', 'warn'); return; }
    if (!raw) { templates = []; return; }
    try {
      const data = JSON.parse(raw);
      const list = Array.isArray(data.templates) ? data.templates : [];
      const good = [];
      let bad = 0;
      list.forEach((t, i) => { if (validateTemplate(t, 'templates[' + i + ']').length === 0) good.push(cleanTemplate(t)); else bad++; });
      templates = good;
      if (bad) setTplStatus('저장된 템플릿 중 ' + bad + '개가 손상돼서 빼고 불러왔어요.', 'warn');
    } catch (e) {
      templates = [];
      try { localStorage.setItem(TPL_KEY + '-corrupt-backup', raw.slice(0, 500000)); } catch (e2) { /* 무시 */ }
      setTplStatus('저장된 템플릿 데이터가 손상돼서 빈 목록으로 시작했어요. (원본은 백업해 뒀어요)', 'warn');
    }
  }
  function saveTemplates() {
    try {
      localStorage.setItem(TPL_KEY, JSON.stringify({ version: 1, templates }));
      return true;
    } catch (e) {
      setTplStatus('템플릿을 저장하지 못했어요. (브라우저 저장 공간 부족 또는 사용 불가)', 'bad');
      return false;
    }
  }
  function setTplStatus(msg, kind) {
    el.tplStatus.textContent = msg;
    el.tplStatus.className = 'note' + (kind ? ' ' + kind : '');
  }

  function snapshot(name) {
    return {
      name,
      ratio: state.ratio, fit: state.fit, bgMode: state.bgMode, bgColor: state.bgColor,
      texts: state.texts.map((t) => ({ text: t.text, x: t.x, y: t.y, size: t.size, color: t.color, strokeColor: t.strokeColor, stroke: t.stroke, align: t.align })),
    };
  }

  function applyTemplate(t) {
    state.ratio = t.ratio; state.fit = t.fit; state.bgMode = t.bgMode; state.bgColor = t.bgColor;
    if (state.bgMode === 'transparent' && state.format === 'jpeg') state.format = 'png';
    t.texts.forEach((x, i) => Object.assign(state.texts[i], x));
    state.activeTemplateId = t.id;
    syncControls();
    syncTextPanels();
    render();
    renderTemplates();
  }

  function createTemplate() {
    const name = el.tplName.value.trim();
    if (!name) { setTplStatus('템플릿 이름을 입력해 주세요.', 'bad'); el.tplName.focus(); return; }
    if (templates.length >= MAX_TEMPLATES) { setTplStatus('템플릿은 최대 ' + MAX_TEMPLATES + '개까지 저장할 수 있어요.', 'bad'); return; }
    const now = new Date().toISOString();
    const t = cleanTemplate(Object.assign(snapshot(name.slice(0, 40)), { id: newId(), createdAt: now, updatedAt: now }));
    templates.push(t);
    if (!saveTemplates()) { templates.pop(); return; }
    state.activeTemplateId = t.id;
    el.tplName.value = '';
    setTplStatus('"' + t.name + '" 템플릿을 저장했어요.', 'ok');
    renderTemplates();
  }

  function findTpl(id) { return templates.find((t) => t.id === id); }

  function updateTemplate(id) {
    const t = findTpl(id);
    if (!t) return;
    const before = JSON.stringify(t);
    Object.assign(t, cleanTemplate(Object.assign(snapshot(t.name), { id: t.id, createdAt: t.createdAt, updatedAt: new Date().toISOString() })));
    if (!saveTemplates()) { Object.assign(t, JSON.parse(before)); return; }
    state.activeTemplateId = id;
    setTplStatus('"' + t.name + '" 템플릿을 지금 편집 내용으로 수정했어요.', 'ok');
    renderTemplates();
  }

  function renameTemplate(id, name) {
    const t = findTpl(id);
    if (!t) return;
    const n = name.trim().slice(0, 40);
    if (!n) { setTplStatus('이름은 비워 둘 수 없어요.', 'bad'); return; }
    const old = t.name;
    t.name = n;
    t.updatedAt = new Date().toISOString();
    if (!saveTemplates()) { t.name = old; return; }
    setTplStatus('이름을 "' + n + '"(으)로 바꿨어요.', 'ok');
    renderTemplates();
  }

  const deleteArmed = new Set();
  function deleteTemplate(id, btn) {
    if (!deleteArmed.has(id)) {
      deleteArmed.add(id);
      btn.textContent = '정말 삭제?';
      setTimeout(() => { deleteArmed.delete(id); if (btn.isConnected) btn.textContent = '삭제'; }, 3000);
      return;
    }
    deleteArmed.delete(id);
    const idx = templates.findIndex((t) => t.id === id);
    if (idx < 0) return;
    const [removed] = templates.splice(idx, 1);
    if (!saveTemplates()) { templates.splice(idx, 0, removed); return; }
    if (state.activeTemplateId === id) state.activeTemplateId = null;
    setTplStatus('"' + removed.name + '" 템플릿을 삭제했어요.', 'ok');
    renderTemplates();
  }

  function fmtDate(iso) {
    const d = new Date(iso);
    if (isNaN(d)) return '';
    return (d.getMonth() + 1) + '/' + d.getDate() + ' ' + String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
  }

  function renderTemplates() {
    el.tplList.textContent = '';
    if (!templates.length) {
      const li = document.createElement('li');
      li.className = 'tpl-empty';
      li.textContent = '저장된 템플릿이 없어요. 이름을 쓰고 "새 템플릿으로 저장"을 눌러 보세요.';
      el.tplList.appendChild(li);
      return;
    }
    templates.forEach((t) => {
      const li = document.createElement('li');
      li.dataset.id = t.id;
      if (t.id === state.activeTemplateId) li.classList.add('active');
      const head = document.createElement('div');
      head.className = 'tpl-head';
      const name = document.createElement('span');
      name.className = 'tpl-name';
      name.textContent = t.name;
      const meta = document.createElement('span');
      meta.className = 'tpl-meta';
      meta.textContent = t.ratio + ' · 수정 ' + fmtDate(t.updatedAt);
      head.append(name, meta);
      const actions = document.createElement('div');
      actions.className = 'tpl-actions';
      const mk = (label, fn, cls) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'btn small' + (cls ? ' ' + cls : '');
        b.textContent = label;
        b.addEventListener('click', () => fn(b));
        actions.appendChild(b);
        return b;
      };
      mk('불러오기', () => { applyTemplate(t); setTplStatus('"' + t.name + '" 템플릿을 불러왔어요.', 'ok'); });
      mk('지금 내용으로 수정', () => updateTemplate(t.id));
      mk('이름 바꾸기', () => {
        const input = document.createElement('input');
        input.type = 'text';
        input.maxLength = 40;
        input.value = t.name;
        input.setAttribute('aria-label', '새 이름');
        const ok = document.createElement('button');
        ok.type = 'button';
        ok.className = 'btn small primary';
        ok.textContent = '저장';
        ok.addEventListener('click', () => renameTemplate(t.id, input.value));
        input.addEventListener('keydown', (e) => { if (e.key === 'Enter') renameTemplate(t.id, input.value); if (e.key === 'Escape') renderTemplates(); });
        name.replaceWith(input);
        meta.replaceWith(ok);
        input.focus();
        input.select();
      });
      mk('삭제', (b) => deleteTemplate(t.id, b), 'danger');
      li.append(head, actions);
      el.tplList.appendChild(li);
    });
  }

  // ===================== JSON 내보내기·가져오기 =====================
  function exportJSON() {
    if (!templates.length) { setTplStatus('내보낼 템플릿이 없어요.', 'warn'); return; }
    const data = { app: 'meme-maker', version: 1, exportedAt: new Date().toISOString(), templates };
    const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = 'meme-templates.json';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
    setTplStatus('템플릿 ' + templates.length + '개를 JSON으로 내보냈어요.', 'ok');
  }

  async function importJSON(file) {
    if (!file) return;
    const before = templates.length;
    const fail = (msg) => { setTplStatus('❌ 가져오지 않았어요: ' + msg + ' (기존 템플릿 ' + before + '개는 그대로예요)', 'bad'); toast('JSON 가져오기 실패: ' + msg, true); };
    if (file.size > MAX_IMPORT_BYTES) return fail('파일이 1MB보다 커요.');
    let text;
    try { text = await file.text(); } catch (e) { return fail('파일을 읽지 못했어요.'); }
    let data;
    try {
      data = JSON.parse(text);
    } catch (e) {
      return fail('JSON 문법 오류예요. (' + e.message + ')');
    }
    const list = Array.isArray(data) ? data : data && Array.isArray(data.templates) ? data.templates : null;
    if (!list) return fail('"templates" 배열이 없어요.');
    if (!list.length) return fail('템플릿이 0개예요.');
    const errs = [];
    list.forEach((t, i) => errs.push(...validateTemplate(t, 'templates[' + i + ']')));
    if (errs.length) return fail('필수 항목이 없거나 값이 잘못됐어요 — ' + errs.slice(0, 3).join(' / ') + (errs.length > 3 ? ' 외 ' + (errs.length - 3) + '건' : ''));
    // 모두 검증된 뒤에만 반영 (같은 id는 교체, 새 id는 추가)
    const next = templates.slice();
    let added = 0, replaced = 0;
    list.map(cleanTemplate).forEach((t) => {
      const idx = next.findIndex((x) => x.id === t.id);
      if (idx >= 0) { next[idx] = t; replaced++; } else { next.push(t); added++; }
    });
    if (next.length > MAX_TEMPLATES) return fail('합치면 템플릿이 ' + MAX_TEMPLATES + '개를 넘어요.');
    const prev = templates;
    templates = next;
    if (!saveTemplates()) { templates = prev; return; }
    setTplStatus('✅ JSON에서 템플릿을 가져왔어요. (추가 ' + added + '개, 교체 ' + replaced + '개 → 전체 ' + templates.length + '개)', 'ok');
    renderTemplates();
  }

  // ===================== 이벤트 =====================
  function bind() {
    el.fileInput.addEventListener('change', (e) => { loadFile(e.target.files[0]); e.target.value = ''; });
    ['dragenter', 'dragover'].forEach((ev) => el.dropZone.addEventListener(ev, (e) => { e.preventDefault(); el.dropZone.classList.add('over'); }));
    ['dragleave', 'drop'].forEach((ev) => el.dropZone.addEventListener(ev, () => el.dropZone.classList.remove('over')));
    el.dropZone.addEventListener('drop', (e) => { e.preventDefault(); loadFile(e.dataTransfer.files[0]); });
    // 페이지 다른 곳에 떨어뜨려도 브라우저가 파일을 열어 버리지 않게
    window.addEventListener('dragover', (e) => e.preventDefault());
    window.addEventListener('drop', (e) => e.preventDefault());

    el.clearImageBtn.addEventListener('click', () => {
      if (image && image.bitmap.close) image.bitmap.close();
      image = null;
      setFileStatus('이미지 없음 — 배경만 사용 중이에요.');
      render();
    });
    el.fit.addEventListener('change', () => { state.fit = el.fit.value; render(); });
    el.bgMode.addEventListener('change', () => { state.bgMode = el.bgMode.value; render(); });
    el.bgColor.addEventListener('input', () => { state.bgColor = el.bgColor.value; scheduleRender(); });
    el.format.addEventListener('change', () => {
      state.format = el.format.value;
      if (state.format === 'jpeg' && state.bgMode === 'transparent') {
        state.bgMode = 'color';
        toast('JPEG는 투명 배경을 지원하지 않아서 배경을 단색으로 바꿨어요.');
      }
      syncControls();
      render();
    });
    document.querySelectorAll('.tab').forEach((b) => b.addEventListener('click', () => setRatio(b.dataset.ratio)));
    el.downloadBtn.addEventListener('click', download);

    el.tplCreateBtn.addEventListener('click', createTemplate);
    el.tplName.addEventListener('keydown', (e) => { if (e.key === 'Enter') createTemplate(); });
    el.exportBtn.addEventListener('click', exportJSON);
    el.importInput.addEventListener('change', (e) => { importJSON(e.target.files[0]); e.target.value = ''; });
  }

  // 검사 자동화를 위한 읽기 전용 정보
  window.memeMaker = {
    get state() { return JSON.parse(JSON.stringify(state)); },
    get templates() { return JSON.parse(JSON.stringify(templates)); },
    get layout() { return layoutBoxes.map((b) => b && { lines: b.L.lines, size: b.L.size, x: b.x, y: b.y, w: b.w, h: b.h }); },
  };

  function init() {
    buildTextPanels();
    loadTemplates();
    bind();
    syncControls();
    renderTemplates();
    render();
    // 글꼴이 늦게 준비되는 환경에서 한 번 더 그리기
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(render);
  }
  init();
})();
