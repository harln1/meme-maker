/* 밈 메이커 — 외부 라이브러리 없이 동작 */
(function () {
  'use strict';
  const t = window.I18N.t;
  const T = window.I18N.t; // 템플릿 코드처럼 변수 t를 쓰는 곳에서 사용

  // ===================== 설정 =====================
  const RATIOS = { '1:1': [1080, 1080], '4:5': [1080, 1350], '9:16': [1080, 1920] };
  const FALLBACK_STACK = '"Apple SD Gothic Neo", "Malgun Gothic", "Noto Sans KR", "Noto Sans CJK KR", "Segoe UI", system-ui, sans-serif, "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji"';
  // 글씨체: 손글씨는 같은 크기에서 작아 보여서 scale로 보정한다
  const FONTS = {
    jua: { family: 'Jua', weight: 400, scale: 1 },
    dohyeon: { family: 'Do Hyeon', weight: 400, scale: 1 },
    gaegu: { family: 'Gaegu', weight: 700, scale: 1.12 },
    pen: { family: 'Nanum Pen Script', weight: 400, scale: 1.35 },
    dodum: { family: 'Gowun Dodum', weight: 400, scale: 0.95 },
  };
  const QUICK_COLORS = ['#ffffff', '#111111', '#ffe066', '#ff8fab', '#8ecbff', '#9be7a6'];
  const PRESETS = [
    { key: 'pastel', c1: '#fbc2eb', c2: '#a6c1ee' },
    { key: 'peach', c1: '#ffecd2', c2: '#fcb69f' },
    { key: 'ocean', c1: '#89f7fe', c2: '#66a6ff' },
    { key: 'mint', c1: '#d4fc79', c2: '#96e6a1' },
    { key: 'lavender', c1: '#e0c3fc', c2: '#8ec5fc' },
    { key: 'night', c1: '#30cfd0', c2: '#330867' },
    { key: 'mono', c1: '#f5f5f5', c2: '#c9c9cf' },
  ];
  const MAX_TEXT = 300;
  const MAX_FILE_BYTES = 20 * 1024 * 1024;
  const MAX_SIDE = 10000;
  const MIN_FONT = 16;
  const TPL_KEY = 'meme-maker-templates';
  const MAX_TEMPLATES = 100;
  const MAX_IMPORT_BYTES = 1024 * 1024;

  function defaultTexts() {
    return [
      { id: 'top', labelKey: 'text.top', phKey: 'text.phTop', text: '', font: 'jua', x: 50, y: 12, size: 84, color: '#ffffff', strokeColor: '#333333', stroke: 6, align: 'center' },
      { id: 'bottom', labelKey: 'text.bottom', phKey: 'text.phBottom', text: '', font: 'jua', x: 50, y: 88, size: 84, color: '#ffffff', strokeColor: '#333333', stroke: 6, align: 'center' },
    ];
  }

  const state = {
    ratio: '1:1',
    fit: 'cover',
    bgMode: 'gradient',
    bgColor: '#fbc2eb',
    bgColor2: '#a6c1ee',
    format: 'png',
    texts: defaultTexts(),
    activeTemplateId: null,
    started: false,
    activeTab: 0,
    imgZoom: 100,   // 사진 확대 (%)
    imgX: 0,        // 사진 위치 (캔버스 너비 대비 %)
    imgY: 0,        // 사진 위치 (캔버스 높이 대비 %)
  };
  let image = null;          // { bitmap, name, w, h }
  let layoutBoxes = [];      // 문구별 그려진 영역 (드래그 판정용)

  // ===================== DOM =====================
  const $ = (id) => document.getElementById(id);
  const canvas = $('canvas');
  const ctx = canvas.getContext('2d');
  const el = {
    toast: $('toast'), fileInput: $('fileInput'), dropZone: $('dropZone'), fileStatus: $('fileStatus'),
    bgColor: $('bgColor'), clearImageBtn: $('clearImageBtn'), resetBtn: $('resetBtn'),
    textPanels: $('textPanels'), downloadBtn: $('downloadBtn'), outputInfo: $('outputInfo'),
    themeBtn: $('themeBtn'), themeIcon: $('themeIcon'), bgColor2: $('bgColor2'), bgColor2Wrap: $('bgColor2Wrap'),
    presets: $('presets'), emptyState: $('emptyState'), emptyNoPhoto: $('emptyNoPhoto'), textTabs: $('textTabs'),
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
  function fontOf(size, key) {
    const f = FONTS[key] || FONTS.jua;
    return f.weight + ' ' + Math.round(size * f.scale) + 'px "' + f.family + '", ' + FALLBACK_STACK;
  }
  function fontsReady(keys) {
    if (!document.fonts || !document.fonts.load) return Promise.resolve();
    const list = Array.from(new Set(keys)).map((k) => document.fonts.load(fontOf(40, k), '가A😀').catch(() => null));
    // 글꼴 서버가 느리거나 막혀 있어도 2초 뒤에는 대체 글꼴로 진행
    return Promise.race([Promise.all(list), new Promise((r) => setTimeout(r, 2000))]);
  }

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
      c.font = fontOf(size, t.font);
      lines = wrapLines(c, t.text, maxWidth);
      const h = lines.length * size * 1.2;
      if (h <= maxHeight || size <= MIN_FONT) break;
      size = Math.max(MIN_FONT, size - 2);
      shrunk = true;
    }
    c.font = fontOf(size, t.font);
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
      const g = c.createLinearGradient(0, 0, W * 0.35, H);
      g.addColorStop(0, state.bgColor);
      g.addColorStop(1, state.bgColor2);
      c.fillStyle = g;
      c.fillRect(0, 0, W, H);
    }
  }

  function drawImage(c, W, H) {
    if (!image) return;
    const iw = image.w, ih = image.h;
    const base = state.fit === 'cover' ? Math.max(W / iw, H / ih) : Math.min(W / iw, H / ih);
    const scale = base * (state.imgZoom / 100);
    const dw = iw * scale, dh = ih * scale;
    const dx = (W - dw) / 2 + (state.imgX / 100) * W;
    const dy = (H - dh) / 2 + (state.imgY / 100) * H;
    c.imageSmoothingQuality = 'high';
    c.drawImage(image.bitmap, dx, dy, dw, dh);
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
      ctx.font = fontOf(L.size, t.font);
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
          warnEl.textContent = T('text.shrunk', { size: L.size });
          warnEl.hidden = false;
        } else warnEl.hidden = true;
      }
    });
    el.emptyState.hidden = !!image || state.started;
    el.outputInfo.textContent = t('preview.info', { w: W, h: H, fmt: state.format === 'png' ? 'PNG' : 'JPEG' }) +
      (image ? t('preview.orig', { w: image.w, h: image.h }) : '');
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
    if (s(4, 'ftyp')) return s(8, 'avif') ? 'AVIF' : (s(8, 'heic') || s(8, 'heix') || s(8, 'mif1')) ? 'HEIC' : 'MP4/HEIF';
    if (s(0, 'PK')) return 'ZIP';
    const head = new TextDecoder('utf-8', { fatal: false }).decode(b.slice(0, 200)).trimStart().toLowerCase();
    if (head.startsWith('<svg') || head.startsWith('<?xml') && head.includes('<svg')) return 'SVG';
    if (head.startsWith('<')) return 'HTML/XML';
    return null;
  }

  function setFileStatus(msg, kind) {
    el.fileStatus.textContent = msg;
    el.fileStatus.className = 'file-status' + (kind ? ' ' + kind : '');
  }

  let fileStatusKey = { key: 'file.none' };
  function reject(reason) {
    fileStatusKey = null;
    setFileStatus('❌ ' + reason + ' ' + t('file.keep'), 'bad');
    toast(t('toast.rejected', { reason }), true);
  }

  async function loadFile(file) {
    if (!file) return;
    const name = file.name || 'file';
    if (file.size === 0) return reject(t('err.empty', { name }));
    if (file.size > MAX_FILE_BYTES) return reject(t('err.big', { name, mb: (file.size / 1048576).toFixed(1) }));
    let bytes;
    try {
      bytes = new Uint8Array(await file.slice(0, 512).arrayBuffer());
    } catch (e) {
      return reject(t('err.read', { name }));
    }
    const kind = sniff(bytes);
    if (kind !== 'png' && kind !== 'jpeg') {
      return reject(kind ? t('err.type', { name, kind }) : t('err.notimg', { name }));
    }
    let bitmap;
    try {
      bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
    } catch (e) {
      return reject(t('err.broken', { name, type: kind.toUpperCase() }));
    }
    if (bitmap.width > MAX_SIDE || bitmap.height > MAX_SIDE) {
      const w = bitmap.width, h = bitmap.height;
      bitmap.close && bitmap.close();
      return reject(t('err.side', { name, w, h }));
    }
    if (image && image.bitmap.close) image.bitmap.close();
    image = { bitmap, name, w: bitmap.width, h: bitmap.height, type: kind };
    fileStatusKey = { key: 'file.ok', vars: { name, type: kind.toUpperCase(), w: bitmap.width, h: bitmap.height }, kind: 'ok' };
    setFileStatus(t(fileStatusKey.key, fileStatusKey.vars), 'ok');
    state.started = true;
    resetPhotoAdjust();
    render();
  }

  // ===================== 문구 패널 =====================
  function buildTextPanels() {
    const tpl = $('textPanelTpl');
    el.textPanels.textContent = '';
    state.texts.forEach((tx, i) => {
      const node = tpl.content.firstElementChild.cloneNode(true);
      node.dataset.index = String(i);
      const ta = node.querySelector('.tb-text');
      ta.dataset.i18nAria = tx.labelKey;
      ta.dataset.i18nPh = tx.phKey;
      const fonts = node.querySelector('.tb-fonts');
      Object.keys(FONTS).forEach((k) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.dataset.font = k;
        b.setAttribute('role', 'radio');
        b.dataset.i18n = 'font.' + k;
        b.style.fontFamily = '"' + FONTS[k].family + '", ' + FALLBACK_STACK;
        b.style.fontWeight = FONTS[k].weight;
        b.style.fontSize = (1.1 * FONTS[k].scale).toFixed(2) + 'rem';
        fonts.appendChild(b);
      });
      const colors = node.querySelector('.tb-colors');
      const picker = colors.querySelector('.tb-color');
      QUICK_COLORS.forEach((c) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'color-dot';
        b.dataset.color = c;
        b.style.background = c;
        b.setAttribute('role', 'radio');
        b.setAttribute('aria-label', c);
        colors.insertBefore(b, picker);
      });
      picker.title = t('color.custom');
      window.I18N.applyStatic(node);
      el.textPanels.appendChild(node);
      bindTextPanel(node, i);
    });
    syncTextPanels();
  }

  function syncTextPanels() {
    el.textTabs.querySelectorAll('button').forEach((b) => b.setAttribute('aria-selected', String(Number(b.dataset.tab) === state.activeTab)));
    el.textTabs.querySelectorAll('button').forEach((b) => b.setAttribute('aria-checked', String(Number(b.dataset.tab) === state.activeTab)));
    state.texts.forEach((t, i) => {
      const node = el.textPanels.children[i];
      if (!node) return;
      node.hidden = i !== state.activeTab;
      const q = (c) => node.querySelector(c);
      node.querySelectorAll('.tb-fonts button').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.font === t.font)));
      node.querySelectorAll('.color-dot').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.color === t.color)));
      if (q('.tb-text').value !== t.text) q('.tb-text').value = t.text;
      q('.tb-count').textContent = String(t.text.length);
      q('.tb-x').value = t.x; q('.tb-x-out').textContent = t.x + '%';
      q('.tb-y').value = t.y; q('.tb-y-out').textContent = t.y + '%';
      q('.tb-size').value = t.size; q('.tb-size-out').textContent = t.size + 'px';
      q('.tb-stroke').value = t.stroke; q('.tb-stroke-out').textContent = t.stroke + 'px';
      q('.tb-color').value = t.color;
      q('.tb-stroke-color').value = t.strokeColor;
      q('.tb-align').querySelectorAll('button').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.value === t.align)));
    });
  }

  function bindTextPanel(node, i) {
    const q = (c) => node.querySelector(c);
    node.querySelectorAll('.tb-fonts button').forEach((b) => b.addEventListener('click', () => {
      state.texts[i].font = b.dataset.font;
      syncTextPanels();
      fontsReady([b.dataset.font]).then(render);
      render();
    }));
    node.querySelectorAll('.color-dot').forEach((b) => b.addEventListener('click', () => {
      state.texts[i].color = b.dataset.color;
      syncTextPanels();
      scheduleRender();
    }));
    q('.tb-text').addEventListener('input', (e) => {
      state.started = true;
      let v = e.target.value;
      const limitEl = q('.tb-limit');
      if (v.length > MAX_TEXT) {
        // 300자를 넘는 부분만 잘라내고(이모지가 반쪽 나지 않게), 잘랐다는 사실을 알린다
        const cut = v.length - MAX_TEXT;
        let kept = '';
        for (const g of graphemes(v)) { if (kept.length + g.length > MAX_TEXT) break; kept += g; }
        v = kept;
        e.target.value = v;
        limitEl.textContent = t('text.limit', { max: MAX_TEXT, cut: (cut + (MAX_TEXT - kept.length)).toLocaleString() });
        limitEl.hidden = false;
        toast(t('toast.limit', { max: MAX_TEXT }), true);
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
    q('.tb-color').addEventListener('input', (e) => { state.texts[i].color = e.target.value; syncTextPanels(); scheduleRender(); });
    q('.tb-stroke-color').addEventListener('input', (e) => { state.texts[i].strokeColor = e.target.value; scheduleRender(); });
    q('.tb-align').querySelectorAll('button').forEach((b) => b.addEventListener('click', () => {
      state.texts[i].align = b.dataset.value;
      syncTextPanels();
      scheduleRender();
    }));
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
        if (state.activeTab !== i) { state.activeTab = i; syncTextPanels(); }
        canvas.setPointerCapture(e.pointerId);
        canvas.classList.add('dragging');
        e.preventDefault();
        return;
      }
    }
    // 문구가 아닌 곳을 잡으면 사진 옮기기
    if (image) {
      drag = { photo: true, start: p, x0: state.imgX, y0: state.imgY };
      canvas.setPointerCapture(e.pointerId);
      canvas.classList.add('dragging');
      e.preventDefault();
    }
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const p = canvasPoint(e);
    if (drag.photo) {
      state.imgX = Math.round(Math.min(100, Math.max(-100, drag.x0 + ((p.x - drag.start.x) / canvas.width) * 100)));
      state.imgY = Math.round(Math.min(100, Math.max(-100, drag.y0 + ((p.y - drag.start.y) / canvas.height) * 100)));
      syncPhotoControls();
      scheduleRender();
      return;
    }
    const t = state.texts[drag.i];
    t.x = Math.round(Math.min(100, Math.max(0, drag.x0 + ((p.x - drag.start.x) / canvas.width) * 100)));
    t.y = Math.round(Math.min(100, Math.max(0, drag.y0 + ((p.y - drag.start.y) / canvas.height) * 100)));
    syncTextPanels();
    scheduleRender();
  });
  const endDrag = () => { drag = null; canvas.classList.remove('dragging'); };
  canvas.addEventListener('pointerup', endDrag);
  canvas.addEventListener('pointercancel', endDrag);

  // ===================== 사진 확대·위치 =====================
  function syncPhotoControls() {
    const box = document.getElementById('photoAdjust');
    box.hidden = !image;
    document.getElementById('imgZoom').value = state.imgZoom;
    document.getElementById('imgZoomOut').textContent = state.imgZoom + '%';
  }
  function resetPhotoAdjust() { state.imgZoom = 100; state.imgX = 0; state.imgY = 0; syncPhotoControls(); }

  // ===================== 화면비·배경·다운로드 =====================
  function setRatio(r) {
    if (!RATIOS[r]) return;
    state.ratio = r;
    document.querySelectorAll('.tab').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.ratio === r)));
    render();
  }

  function syncControls() {
    document.querySelectorAll('[data-seg]').forEach((seg) => {
      const key = seg.dataset.seg;
      seg.querySelectorAll('button').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.value === state[key])));
    });
    const tr = document.querySelector('[data-seg="bgMode"] button[data-value="transparent"]');
    tr.disabled = state.format === 'jpeg';
    el.bgColor.value = state.bgColor;
    el.bgColor2.value = state.bgColor2;
    el.presets.hidden = state.bgMode !== 'gradient';
    el.bgColor2Wrap.hidden = state.bgMode !== 'gradient';
    el.bgColor.closest('.field-row').hidden = state.bgMode === 'transparent';
    el.bgColor.previousElementSibling.textContent = t(state.bgMode === 'gradient' ? 'bg.color1' : 'bg.solid1');
    el.presets.querySelectorAll('button').forEach((b) => {
      const p = PRESETS.find((x) => x.key === b.dataset.preset);
      b.setAttribute('aria-checked', String(state.bgColor === p.c1 && state.bgColor2 === p.c2));
    });
    document.querySelectorAll('.tab').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.ratio === state.ratio)));
  }

  function setOption(key, value) {
    if (key === 'format') {
      state.format = value;
      if (value === 'jpeg' && state.bgMode === 'transparent') {
        state.bgMode = 'color';
        toast(t('toast.jpegBg'));
      }
    } else if (key === 'bgMode') {
      if (value === 'transparent' && state.format === 'jpeg') return;
      state.bgMode = value;
    } else {
      state[key] = value;
    }
    syncControls();
    render();
  }

  async function download() {
    await fontsReady(state.texts.map((x) => x.font));
    render(); // 미리보기와 같은 캔버스를 그대로 저장
    const type = state.format === 'jpeg' ? 'image/jpeg' : 'image/png';
    canvas.toBlob((blob) => {
      if (!blob) { toast(t('toast.downloadFail'), true); return; }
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
      toast(t('toast.downloaded', { w: W, h: H }));
    }, type, 0.92);
  }

  // ===================== 템플릿 저장소 =====================
  const HEX = /^#[0-9a-fA-F]{6}$/;
  function newId() {
    if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
    return 'id-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
  }

  // 템플릿 하나 검증: 문제 목록(빈 배열이면 정상)을 돌려준다
  function validateTemplate(tpl, path) {
    const errs = [];
    const need = (cond, key) => { if (!cond) errs.push(path + t(key)); };
    const tp = tpl;
    if (!tp || typeof tp !== 'object' || Array.isArray(tp)) return [path + t('v.obj')];
    need(typeof tp.name === 'string' && tp.name.trim().length > 0 && tp.name.length <= 40, 'v.name');
    need(Object.prototype.hasOwnProperty.call(RATIOS, tp.ratio), 'v.ratio');
    need(tp.fit === 'cover' || tp.fit === 'contain', 'v.fit');
    need(['color', 'gradient', 'transparent'].includes(tp.bgMode), 'v.bgMode');
    need(typeof tp.bgColor === 'string' && HEX.test(tp.bgColor), 'v.bgColor');
    if (tp.id !== undefined) need(typeof tp.id === 'string' && tp.id.length > 0 && tp.id.length <= 80, 'v.id');
    if (tp.bgColor2 !== undefined) need(typeof tp.bgColor2 === 'string' && HEX.test(tp.bgColor2), 'v.bgColor2');
    if (!Array.isArray(tp.texts) || tp.texts.length !== 2) {
      errs.push(path + t('v.texts'));
      return errs;
    }
    tp.texts.forEach((x, k) => {
      const p = path + '.texts[' + k + ']';
      if (!x || typeof x !== 'object') { errs.push(p + t('v.obj')); return; }
      if (typeof x.text !== 'string' || x.text.length > MAX_TEXT) errs.push(p + t('v.text', { max: MAX_TEXT }));
      [['x', 0, 100], ['y', 0, 100], ['size', 20, 200], ['stroke', 0, 20]].forEach(([key, lo, hi]) => {
        if (typeof x[key] !== 'number' || !Number.isFinite(x[key]) || x[key] < lo || x[key] > hi) errs.push(p + t('v.num', { key, lo, hi }));
      });
      if (typeof x.color !== 'string' || !HEX.test(x.color)) errs.push(p + t('v.color', { key: 'color' }));
      if (typeof x.strokeColor !== 'string' || !HEX.test(x.strokeColor)) errs.push(p + t('v.color', { key: 'strokeColor' }));
      if (!['left', 'center', 'right'].includes(x.align)) errs.push(p + t('v.align'));
      if (x.font !== undefined && !Object.prototype.hasOwnProperty.call(FONTS, x.font)) errs.push(p + t('v.font', { list: Object.keys(FONTS).join(', ') }));
    });
    return errs;
  }

  function cleanTemplate(tp) {
    return {
      id: typeof tp.id === 'string' && tp.id ? tp.id : newId(),
      name: tp.name.trim(),
      ratio: tp.ratio,
      fit: tp.fit,
      bgMode: tp.bgMode,
      bgColor: tp.bgColor.toLowerCase(),
      bgColor2: typeof tp.bgColor2 === 'string' ? tp.bgColor2.toLowerCase() : '#a6c1ee',
      texts: tp.texts.map((x) => ({
        text: x.text, font: FONTS[x.font] ? x.font : 'jua', x: x.x, y: x.y, size: x.size, color: x.color.toLowerCase(),
        strokeColor: x.strokeColor.toLowerCase(), stroke: x.stroke, align: x.align,
      })),
      createdAt: typeof tp.createdAt === 'string' ? tp.createdAt : new Date().toISOString(),
      updatedAt: typeof tp.updatedAt === 'string' ? tp.updatedAt : new Date().toISOString(),
    };
  }

  let templates = [];
  function loadTemplates() {
    let raw = null;
    try { raw = localStorage.getItem(TPL_KEY); } catch (e) { setTplStatus(T('tpl.storageOff'), 'warn'); return; }
    if (!raw) { templates = []; return; }
    try {
      const data = JSON.parse(raw);
      const list = Array.isArray(data.templates) ? data.templates : [];
      const good = [];
      let bad = 0;
      list.forEach((t, i) => { if (validateTemplate(t, 'templates[' + i + ']').length === 0) good.push(cleanTemplate(t)); else bad++; });
      templates = good;
      if (bad) setTplStatus(T('tpl.someBad', { n: bad }), 'warn');
    } catch (e) {
      templates = [];
      try { localStorage.setItem(TPL_KEY + '-corrupt-backup', raw.slice(0, 500000)); } catch (e2) { /* 무시 */ }
      setTplStatus(T('tpl.corrupt'), 'warn');
    }
  }
  function saveTemplates() {
    try {
      localStorage.setItem(TPL_KEY, JSON.stringify({ version: 1, templates }));
      return true;
    } catch (e) {
      setTplStatus(T('tpl.saveFail'), 'bad');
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
      ratio: state.ratio, fit: state.fit, bgMode: state.bgMode, bgColor: state.bgColor, bgColor2: state.bgColor2,
      texts: state.texts.map((x) => ({ text: x.text, font: x.font, x: x.x, y: x.y, size: x.size, color: x.color, strokeColor: x.strokeColor, stroke: x.stroke, align: x.align })),
    };
  }

  function applyTemplate(t) {
    state.ratio = t.ratio; state.fit = t.fit; state.bgMode = t.bgMode; state.bgColor = t.bgColor; state.bgColor2 = t.bgColor2;
    state.started = true;
    if (state.bgMode === 'transparent' && state.format === 'jpeg') state.format = 'png';
    t.texts.forEach((x, i) => Object.assign(state.texts[i], x));
    state.activeTemplateId = t.id;
    syncControls();
    syncTextPanels();
    fontsReady(state.texts.map((x) => x.font)).then(render);
    render();
    renderTemplates();
  }

  function createTemplate() {
    const name = el.tplName.value.trim();
    if (!name) { setTplStatus(T('tpl.needName'), 'bad'); el.tplName.focus(); return; }
    if (templates.length >= MAX_TEMPLATES) { setTplStatus(T('tpl.max', { max: MAX_TEMPLATES }), 'bad'); return; }
    const now = new Date().toISOString();
    const t = cleanTemplate(Object.assign(snapshot(name.slice(0, 40)), { id: newId(), createdAt: now, updatedAt: now }));
    templates.push(t);
    if (!saveTemplates()) { templates.pop(); return; }
    state.activeTemplateId = t.id;
    el.tplName.value = '';
    setTplStatus(T('tpl.created', { name: t.name }), 'ok');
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
    setTplStatus(T('tpl.updated', { name: t.name }), 'ok');
    renderTemplates();
  }

  function renameTemplate(id, name) {
    const t = findTpl(id);
    if (!t) return;
    const n = name.trim().slice(0, 40);
    if (!n) { setTplStatus(T('tpl.emptyName'), 'bad'); return; }
    const old = t.name;
    t.name = n;
    t.updatedAt = new Date().toISOString();
    if (!saveTemplates()) { t.name = old; return; }
    setTplStatus(T('tpl.renamed', { name: n }), 'ok');
    renderTemplates();
  }

  const deleteArmed = new Set();
  function deleteTemplate(id, btn) {
    if (!deleteArmed.has(id)) {
      deleteArmed.add(id);
      btn.textContent = T('tpl.confirm');
      setTimeout(() => { deleteArmed.delete(id); if (btn.isConnected) btn.textContent = T('tpl.delete'); }, 3000);
      return;
    }
    deleteArmed.delete(id);
    const idx = templates.findIndex((t) => t.id === id);
    if (idx < 0) return;
    const [removed] = templates.splice(idx, 1);
    if (!saveTemplates()) { templates.splice(idx, 0, removed); return; }
    if (state.activeTemplateId === id) state.activeTemplateId = null;
    setTplStatus(T('tpl.deleted', { name: removed.name }), 'ok');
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
      li.textContent = T('tpl.empty');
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
      meta.textContent = t.ratio + ' · ' + T('tpl.edited') + ' ' + fmtDate(t.updatedAt);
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
      mk(T('tpl.load'), () => { applyTemplate(t); setTplStatus(T('tpl.loaded', { name: t.name }), 'ok'); });
      mk(T('tpl.update'), () => updateTemplate(t.id));
      mk(T('tpl.rename'), () => {
        const input = document.createElement('input');
        input.type = 'text';
        input.maxLength = 40;
        input.value = t.name;
        input.setAttribute('aria-label', T('tpl.newName'));
        const ok = document.createElement('button');
        ok.type = 'button';
        ok.className = 'btn small primary';
        ok.textContent = T('tpl.save');
        ok.addEventListener('click', () => renameTemplate(t.id, input.value));
        input.addEventListener('keydown', (e) => { if (e.key === 'Enter') renameTemplate(t.id, input.value); if (e.key === 'Escape') renderTemplates(); });
        name.replaceWith(input);
        meta.replaceWith(ok);
        input.focus();
        input.select();
      });
      mk(T('tpl.delete'), (b) => deleteTemplate(t.id, b), 'danger');
      li.append(head, actions);
      el.tplList.appendChild(li);
    });
  }

  // ===================== JSON 내보내기·가져오기 =====================
  function exportJSON() {
    if (!templates.length) { setTplStatus(T('json.none'), 'warn'); return; }
    const data = { app: 'meme-maker', version: 1, exportedAt: new Date().toISOString(), templates };
    const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = 'meme-templates.json';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
    setTplStatus(T('json.exported', { n: templates.length }), 'ok');
  }

  async function importJSON(file) {
    if (!file) return;
    const before = templates.length;
    const fail = (msg) => { setTplStatus(T('json.fail', { msg, n: before }), 'bad'); toast(T('json.failToast', { msg }), true); };
    if (file.size > MAX_IMPORT_BYTES) return fail(T('json.big'));
    let text;
    try { text = await file.text(); } catch (e) { return fail(T('json.read')); }
    let data;
    try {
      data = JSON.parse(text);
    } catch (e) {
      return fail(T('json.syntax', { detail: e.message }));
    }
    const list = Array.isArray(data) ? data : data && Array.isArray(data.templates) ? data.templates : null;
    if (!list) return fail(T('json.noArray'));
    if (!list.length) return fail(T('json.zero'));
    const errs = [];
    list.forEach((t, i) => errs.push(...validateTemplate(t, 'templates[' + i + ']')));
    if (errs.length) return fail(T('json.invalid', { list: errs.slice(0, 3).join(' / ') + (errs.length > 3 ? T('json.more', { n: errs.length - 3 }) : '') }));
    // 모두 검증된 뒤에만 반영 (같은 id는 교체, 새 id는 추가)
    const next = templates.slice();
    let added = 0, replaced = 0;
    list.map(cleanTemplate).forEach((t) => {
      const idx = next.findIndex((x) => x.id === t.id);
      if (idx >= 0) { next[idx] = t; replaced++; } else { next.push(t); added++; }
    });
    if (next.length > MAX_TEMPLATES) return fail(T('json.over', { max: MAX_TEMPLATES }));
    const prev = templates;
    templates = next;
    if (!saveTemplates()) { templates = prev; return; }
    setTplStatus(T('json.ok', { a: added, r: replaced, n: templates.length }), 'ok');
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
      resetPhotoAdjust();
      fileStatusKey = { key: 'file.cleared' };
      setFileStatus(t('file.cleared'));
      render();
    });
    document.querySelectorAll('[data-seg]').forEach((seg) => {
      seg.querySelectorAll('button').forEach((b) => b.addEventListener('click', () => setOption(seg.dataset.seg, b.dataset.value)));
    });
    el.bgColor.addEventListener('input', () => { state.bgColor = el.bgColor.value; syncControls(); scheduleRender(); });
    el.bgColor2.addEventListener('input', () => { state.bgColor2 = el.bgColor2.value; syncControls(); scheduleRender(); });
    PRESETS.forEach((p) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.dataset.preset = p.key;
      b.setAttribute('role', 'radio');
      const chip = document.createElement('span');
      chip.className = 'chip';
      chip.style.background = 'linear-gradient(160deg, ' + p.c1 + ', ' + p.c2 + ')';
      const label = document.createElement('span');
      label.dataset.i18n = 'preset.' + p.key;
      b.append(chip, label);
      b.addEventListener('click', () => { state.bgMode = 'gradient'; state.bgColor = p.c1; state.bgColor2 = p.c2; syncControls(); render(); });
      el.presets.appendChild(b);
    });
    window.I18N.applyStatic(el.presets);
    el.textTabs.querySelectorAll('button').forEach((b) => b.addEventListener('click', () => { state.activeTab = Number(b.dataset.tab); syncTextPanels(); }));
    el.emptyNoPhoto.addEventListener('click', () => {
      state.started = true;
      render();
      const ta = el.textPanels.children[state.activeTab].querySelector('.tb-text');
      ta.focus();
    });
    el.resetBtn.addEventListener('click', resetEditor);
    document.getElementById('imgZoom').addEventListener('input', (e) => { state.imgZoom = Number(e.target.value); syncPhotoControls(); scheduleRender(); });
    document.getElementById('photoResetBtn').addEventListener('click', () => { resetPhotoAdjust(); render(); });
    // 미리보기 위에서 Ctrl(⌘)+휠로 확대·축소
    canvas.addEventListener('wheel', (e) => {
      if (!image || !(e.ctrlKey || e.metaKey)) return;
      e.preventDefault();
      state.imgZoom = Math.min(400, Math.max(50, state.imgZoom + (e.deltaY < 0 ? 10 : -10)));
      syncPhotoControls();
      scheduleRender();
    }, { passive: false });
    el.themeBtn.addEventListener('click', () => setTheme(prefs.theme === 'dark' ? 'light' : 'dark'));
    document.querySelectorAll('#langSeg button').forEach((b) => b.addEventListener('click', () => setLang(b.dataset.lang)));
    document.querySelectorAll('.tab').forEach((b) => b.addEventListener('click', () => setRatio(b.dataset.ratio)));
    el.downloadBtn.addEventListener('click', download);

    el.tplCreateBtn.addEventListener('click', createTemplate);
    el.tplName.addEventListener('keydown', (e) => { if (e.key === 'Enter') createTemplate(); });
    el.exportBtn.addEventListener('click', exportJSON);
    el.importInput.addEventListener('change', (e) => { importJSON(e.target.files[0]); e.target.value = ''; });
  }

  // ===================== 화면 설정 (테마·언어) =====================
  const PREFS_KEY = 'meme-maker-prefs';
  const prefs = { theme: document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light', lang: 'ko' };
  function loadPrefs() {
    try {
      const p = JSON.parse(localStorage.getItem(PREFS_KEY) || '{}');
      if (p && (p.theme === 'light' || p.theme === 'dark')) prefs.theme = p.theme;
      if (p && window.I18N.LANGS.includes(p.lang)) prefs.lang = p.lang;
      else {
        const nav = (navigator.language || 'ko').slice(0, 2);
        prefs.lang = window.I18N.LANGS.includes(nav) ? nav : 'ko';
      }
    } catch (e) { /* 손상된 설정은 무시하고 기본값 */ }
  }
  function savePrefs() { try { localStorage.setItem(PREFS_KEY, JSON.stringify(prefs)); } catch (e) { /* 무시 */ } }
  function setTheme(theme) {
    prefs.theme = theme;
    document.documentElement.dataset.theme = theme;
    el.themeIcon.textContent = theme === 'dark' ? '☀' : '☾';
    el.themeBtn.setAttribute('aria-label', t(theme === 'dark' ? 'theme.toLight' : 'theme.toDark'));
    el.themeBtn.title = el.themeBtn.getAttribute('aria-label');
    savePrefs();
  }
  function setLang(lang) {
    window.I18N.set(lang);
    prefs.lang = lang;
    document.querySelectorAll('#langSeg button').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.lang === lang)));
    if (fileStatusKey) setFileStatus(t(fileStatusKey.key, fileStatusKey.vars), fileStatusKey.kind);
    setTheme(prefs.theme);
    syncControls();
    syncTextPanels();
    renderTemplates();
    render();
    savePrefs();
  }
  function resetEditor() {
    const fresh = defaultTexts();
    state.texts.forEach((tx, i) => Object.assign(tx, fresh[i]));
    Object.assign(state, { ratio: '1:1', fit: 'cover', bgMode: 'gradient', bgColor: '#fbc2eb', bgColor2: '#a6c1ee', format: 'png', activeTemplateId: null, started: false, activeTab: 0 });
    if (image && image.bitmap.close) image.bitmap.close();
    image = null;
    resetPhotoAdjust();
    fileStatusKey = { key: 'file.none' };
    setFileStatus(t('file.none'));
    el.textPanels.querySelectorAll('.tb-limit, .tb-warn').forEach((n) => { n.hidden = true; });
    syncControls();
    syncTextPanels();
    renderTemplates();
    render();
    toast(t('toast.reset'));
  }

  // 검사 자동화를 위한 읽기 전용 정보
  window.memeMaker = {
    get state() { return JSON.parse(JSON.stringify(state)); },
    get templates() { return JSON.parse(JSON.stringify(templates)); },
    get layout() { return layoutBoxes.map((b) => b && { lines: b.L.lines, size: b.L.size, x: b.x, y: b.y, w: b.w, h: b.h }); },
  };

  function init() {
    loadPrefs();
    window.I18N.set(prefs.lang);
    state.texts = defaultTexts();
    buildTextPanels();
    setFileStatus(t('file.none'));
    loadTemplates();
    bind();
    syncControls();
    setLang(prefs.lang);
    syncPhotoControls();
    // 글꼴이 준비되면 다시 그리기
    fontsReady(Object.keys(FONTS)).then(render);
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(render);
  }
  init();
})();
