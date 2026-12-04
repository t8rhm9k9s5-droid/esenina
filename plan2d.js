/* Есенина 1.5.0 (03.12.2026): «План» — квартира сверху в тёмном (1.6.0) архитектурном виде, как план «Берёзовой рощи».
   Всё берётся из самой модели: стены, полы, мебель, двери и подписи записываются при её построении (window.__E2D),
   поэтому план всегда совпадает с 3D. Жесты: один палец — сдвиг, два — масштаб, двойное касание — вся квартира. */
(function () {
  'use strict';
  const E = window.__E2D; if (!E) return;
  const AREA = {'Кабинет':[2845,3496], 'Гостиная':[3223,3576], 'Спальня':[3482,3501], 'Гардеробная':[1994,2247], 'Санузел':[1830,2841], 'Кухня':[2344,4695]};
  const BOX = [-900, -1100, 10700, 12300];                    // поле плана, мм
  const fx = v => Math.round(v), ar = n => (n / 1e6).toFixed(1).replace('.', ',');
  let root = null, svg = null, vb = null, shown = false;

  function colorOf(m) {
    const k = Object.keys(mat).find(key => mat[key] === m) || '';
    if (/fabric|velour|rug|curtain/.test(k)) return 'rgba(214,205,188,.20)';
    if (k === 'bed') return 'rgba(238,232,220,.26)';
    if (/wood|beech|pine/.test(k)) return 'rgba(214,172,112,.30)';
    if (k === 'white' || k === 'wallW') return 'rgba(245,243,238,.24)';
    if (/ceramic|mirror|glass/.test(k)) return 'rgba(255,255,255,.30)';
    if (/black|tv|steel|gold|lamp/.test(k)) return 'rgba(150,158,172,.34)';
    if (k === 'plant') return 'rgba(124,176,112,.42)';
    if (k === 'blue') return 'rgba(124,168,214,.34)';
    return 'rgba(230,224,210,.18)';
  }
  function build() {
    const o = [], A = s => o.push(s);
    A('<defs><pattern id="e2tile" width="600" height="600" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="600" height="600" fill="rgba(255,255,255,.04)"/><path d="M0 0H600M0 0V600" stroke="rgba(255,255,255,.07)" stroke-width="10"/></pattern>'
      + '<pattern id="e2oak" width="1380" height="190" patternUnits="userSpaceOnUse"><rect width="1380" height="190" fill="rgba(222,184,128,.10)"/><path d="M0 0H1380M690 0V95M0 95H1380M1380 95V190" stroke="rgba(222,184,128,.16)" stroke-width="8"/></pattern></defs>');
    // полы: плитка по диагонали везде, ламинат в комнатах
    E.f.forEach(([x1, z1, x2, z2, y]) => A(`<rect x="${fx(x1)}" y="${fx(z1)}" width="${fx(x2 - x1)}" height="${fx(z2 - z1)}" fill="url(#${y > 0 ? 'e2oak' : 'e2tile'})"/>`));
    // мебель и предметы, стоящие на полу: вид сверху, выше — поверх
    E.b.filter(b => !b[7] && b[6] !== mat.wall && b[4] < 1400 && b[5] > 0 && Math.abs((b[2] - b[0]) * (b[3] - b[1])) >= 30000)
      .sort((a, b) => a[5] - b[5])
      .forEach(([x1, z1, x2, z2, , , m]) => A(`<rect x="${fx(Math.min(x1, x2))}" y="${fx(Math.min(z1, z2))}" width="${fx(Math.abs(x2 - x1))}" height="${fx(Math.abs(z2 - z1))}" rx="25" fill="${colorOf(m)}" stroke="rgba(230,235,243,.38)" stroke-width="0.8" vector-effect="non-scaling-stroke"/>`));
    // окна: низкая стенка под подоконником — светлая, со стеклом по оси
    E.b.filter(b => !b[7] && b[6] === mat.wall && b[4] <= 0 && b[5] < H - 5).forEach(([x1, z1, x2, z2]) => {
      const w = Math.abs(x2 - x1), d = Math.abs(z2 - z1), x = Math.min(x1, x2), z = Math.min(z1, z2);
      A(`<rect x="${fx(x)}" y="${fx(z)}" width="${fx(w)}" height="${fx(d)}" fill="#1a2030" stroke="rgba(230,235,243,.75)" stroke-width="1" vector-effect="non-scaling-stroke"/>`);
      A(w > d ? `<path d="M${fx(x)} ${fx(z + d / 2)}H${fx(x + w)}" stroke="#8fd0ee" stroke-width="1.6" vector-effect="non-scaling-stroke"/>`
              : `<path d="M${fx(x + w / 2)} ${fx(z)}V${fx(z + d)}" stroke="#8fd0ee" stroke-width="1.6" vector-effect="non-scaling-stroke"/>`);
    });
    // стены и колонны во всю высоту — тёмные, как на плане Рощи
    E.b.filter(b => !b[7] && b[6] === mat.wall && b[4] <= 0 && b[5] >= H - 5)
      .forEach(([x1, z1, x2, z2]) => A(`<rect x="${fx(Math.min(x1, x2))}" y="${fx(Math.min(z1, z2))}" width="${fx(Math.abs(x2 - x1))}" height="${fx(Math.abs(z2 - z1))}" fill="#dfe5ee"/>`));
    // двери: полотно в открытом положении и дуга от закрытого
    E.d.forEach(([hx, hz, w, phi]) => {
      const c = E.c.find(([k, a, b, p, q]) => k === 'x' ? hx >= a - 80 && hx <= b + 80 && hz >= p - 80 && hz <= q + 80 : hz >= a - 80 && hz <= b + 80 && hx >= p - 80 && hx <= q + 80);
      const ex = hx + w * Math.cos(phi), ez = hz - w * Math.sin(phi);
      A(`<path d="M${fx(hx)} ${fx(hz)}L${fx(ex)} ${fx(ez)}" stroke="rgba(230,235,243,.75)" stroke-width="2" vector-effect="non-scaling-stroke"/>`);
      if (!c) return;
      const far = c[0] === 'x' ? [Math.abs(hx - c[1]) > Math.abs(hx - c[2]) ? c[1] : c[2], hz] : [hx, Math.abs(hz - c[1]) > Math.abs(hz - c[2]) ? c[1] : c[2]];
      const a0 = Math.atan2(-(far[1] - hz), far[0] - hx), sx = hx + w * Math.cos(a0), sz = hz - w * Math.sin(a0);
      let dA = phi - a0; while (dA > Math.PI) dA -= 2 * Math.PI; while (dA < -Math.PI) dA += 2 * Math.PI;
      A(`<path d="M${fx(sx)} ${fx(sz)}A${fx(w)} ${fx(w)} 0 0 ${dA > 0 ? 0 : 1} ${fx(ex)} ${fx(ez)}" fill="none" stroke="rgba(230,235,243,.55)" stroke-width="1" stroke-dasharray="4 3" vector-effect="non-scaling-stroke"/>`);
    });
    // габариты квартиры — размерные линии сверху и слева, как у Рощи и Варских
    { const W = E.b.filter(b => !b[7] && b[6] === mat.wall && b[5] >= H - 5), xs = W.flatMap(b => [b[0], b[2]]), zs = W.flatMap(b => [b[1], b[3]]);
      const x1 = Math.min(...xs), x2 = Math.max(...xs), z1 = Math.min(...zs), z2 = Math.max(...zs), dz = z1 - 520, dx = x1 - 520, t = 110, C = 'rgba(233,238,246,.75)';
      const S = 'stroke="' + C + '" stroke-width="1" vector-effect="non-scaling-stroke" fill="none"', f = v => (Math.round(v / 10) / 100).toString().replace('.', ',') + ' м';
      A(`<path d="M${fx(x1)} ${fx(z1)}V${fx(dz - t)}M${fx(x2)} ${fx(z1)}V${fx(dz - t)}M${fx(x1)} ${fx(dz)}H${fx(x2)}M${fx(x1 - t)} ${fx(dz + t)}L${fx(x1 + t)} ${fx(dz - t)}M${fx(x2 - t)} ${fx(dz + t)}L${fx(x2 + t)} ${fx(dz - t)}" ${S}/>`);
      A(`<path d="M${fx(x1)} ${fx(z1)}H${fx(dx - t)}M${fx(x1)} ${fx(z2)}H${fx(dx - t)}M${fx(dx)} ${fx(z1)}V${fx(z2)}M${fx(dx - t)} ${fx(z1 + t)}L${fx(dx + t)} ${fx(z1 - t)}M${fx(dx - t)} ${fx(z2 + t)}L${fx(dx + t)} ${fx(z2 - t)}" ${S}/>`);
      const T = (x, z, s, r) => A(`<text x="${fx(x)}" y="${fx(z)}" text-anchor="middle" dominant-baseline="central" font-size="280" font-weight="650" fill="rgba(233,238,246,.75)" paint-order="stroke" stroke="#0a0f1a" stroke-width="90"${r ? ` transform="rotate(-90 ${fx(x)} ${fx(z)})"` : ''}>${s}</text>`);
      T((x1 + x2) / 2, dz, f(x2 - x1)); T(dx, (z1 + z2) / 2, f(z2 - z1), 1); }
    // подписи комнат с площадью
    E.l.forEach(([t, x, z]) => {
      const a = AREA[t];
      A(`<text x="${fx(x)}" y="${fx(z)}" text-anchor="middle" dominant-baseline="central" font-size="300" font-weight="650" fill="#e6ebf3" paint-order="stroke" stroke="#0a0f1a" stroke-width="70">${t}</text>`);
      if (a) A(`<text x="${fx(x)}" y="${fx(z + 330)}" text-anchor="middle" dominant-baseline="central" font-size="230" font-weight="600" fill="rgba(230,235,243,.7)" paint-order="stroke" stroke="#0a0f1a" stroke-width="60">${ar(a[0] * a[1])} м²</text>`);
    });
    return o.join('');
  }
  function setVB() { svg.setAttribute('viewBox', vb.map(Math.round).join(' ')); scale(); }
  // линейка масштаба — как у Варских и Рощи: слева внизу, над нижней панелью
  function scale() {
    let el = document.getElementById('eScale');
    if (!el) { el = document.createElement('div'); el.id = 'eScale'; root.appendChild(el); }
    const ppm = innerWidth / vb[2] * 1000, L = [0.5, 1, 2, 5, 10, 20, 50].filter(v => v * ppm <= 110).pop() || 0.5;
    el.style.width = Math.round(L * ppm) + 'px'; el.textContent = String(L).replace('.', ',') + ' м';
  }
  function fit() {
    const W = innerWidth, Hh = innerHeight, bar = document.getElementById('bar'), chip = document.getElementById('eTitle'), top = chip.getBoundingClientRect().bottom + 10;
    const freeH = Math.max(200, (bar ? bar.getBoundingClientRect().top : Hh - 90) - top - 14), freeW = W - 24;
    const bw = BOX[2] - BOX[0], bh = BOX[3] - BOX[1], k = Math.max(bw / freeW, bh / freeH);   // мм на пиксель
    const cx = (BOX[0] + BOX[2]) / 2, cz = (BOX[1] + BOX[3]) / 2, cyPx = top + freeH / 2;     // центр поля — в середину свободной части экрана
    vb = [cx - W / 2 * k, cz - cyPx * k, W * k, Hh * k]; setVB();
  }
  function make() {
    root = document.createElement('div'); root.id = 'plan2'; root.setAttribute('aria-label', 'План квартиры');
    root.innerHTML = '<svg xmlns="http://www.w3.org/2000/svg" preserveAspectRatio="xMidYMid meet"></svg>';
    const st = document.createElement('style');
    st.textContent = '#eScale{position:absolute;z-index:1;left:max(16px,env(safe-area-inset-left,0px));bottom:calc(96px + env(safe-area-inset-bottom,0px));height:7px;border:2px solid rgba(230,235,243,.85);border-top:0;box-sizing:border-box;font:600 11px/1 -apple-system,system-ui,sans-serif;color:rgba(230,235,243,.85);text-align:center;padding-bottom:12px;line-height:0;pointer-events:none}'
      + '#plan2{position:fixed;inset:0;z-index:5;display:none;background:radial-gradient(60vmax 60vmax at 90% -10%,rgba(196,214,245,.14),transparent 60%),radial-gradient(circle,rgba(170,190,230,.10) 1px,transparent 1.2px) 0 0/22px 22px,#0a0f1a;color-scheme:dark;touch-action:none}'
      + '#plan2.on{display:block}#plan2 svg{position:absolute;inset:0;width:100%;height:100%;font-family:-apple-system,BlinkMacSystemFont,"SF Pro Text",system-ui,sans-serif}'
      ;
    document.head.appendChild(st); document.body.insertBefore(root, document.body.firstChild);
    svg = root.querySelector('svg'); svg.innerHTML = build();
    // жесты
    const pts = new Map(); let last = null, tapT = 0;
    const toW = (x, y) => [vb[0] + x / innerWidth * vb[2], vb[1] + y / innerHeight * vb[3]];
    svg.addEventListener('pointerdown', e => { svg.setPointerCapture(e.pointerId); pts.set(e.pointerId, [e.clientX, e.clientY]);
      const now = performance.now(); if (pts.size === 1 && now - tapT < 300) fit(); tapT = now; last = null; });
    svg.addEventListener('pointermove', e => {
      if (!pts.has(e.pointerId)) return; pts.set(e.pointerId, [e.clientX, e.clientY]);
      const P = [...pts.values()], c = P.reduce((s, p) => [s[0] + p[0] / P.length, s[1] + p[1] / P.length], [0, 0]);
      const d = P.length > 1 ? Math.hypot(P[0][0] - P[1][0], P[0][1] - P[1][1]) : 0;
      if (last && last.n === P.length) {
        const k = last.d && d ? last.d / d : 1, w0 = toW(last.c[0], last.c[1]);
        vb[2] = Math.min(40000, Math.max(1500, vb[2] * k)); vb[3] = vb[2] * innerHeight / innerWidth;
        vb[0] = w0[0] - c[0] / innerWidth * vb[2]; vb[1] = w0[1] - c[1] / innerHeight * vb[3]; setVB();
      }
      last = {n: P.length, c, d};
    });
    const up = e => { pts.delete(e.pointerId); last = null; };
    svg.addEventListener('pointerup', up); svg.addEventListener('pointercancel', up);
    svg.addEventListener('wheel', e => { e.preventDefault(); const w0 = toW(e.clientX, e.clientY), k = Math.exp(e.deltaY * 0.0015);
      vb[2] = Math.min(40000, Math.max(1500, vb[2] * k)); vb[3] = vb[2] * innerHeight / innerWidth;
      vb[0] = w0[0] - e.clientX / innerWidth * vb[2]; vb[1] = w0[1] - e.clientY / innerHeight * vb[3]; setVB(); }, {passive: false});
    addEventListener('resize', () => { if (shown) fit(); });
  }
  // название — матовое стекло, как погода у Варских и название у Рощи: слева сверху, в плане и в 3D
  function title() {
    let t = document.getElementById('eTitle'); if (t) return t;
    const st = document.createElement('style');
    st.textContent = '#eTitle{position:fixed;z-index:6;left:max(12px,env(safe-area-inset-left,0px));top:calc(10px + env(safe-area-inset-top,0px));height:44px;box-sizing:border-box;padding:0 16px;border-radius:22px;'
      + 'display:flex;align-items:center;gap:6px;max-width:calc(100% - 24px);white-space:nowrap;pointer-events:none;color:#eef2f7;font:600 15px/1 -apple-system,BlinkMacSystemFont,"SF Pro Text",system-ui,sans-serif;'
      + 'background:rgba(18,24,38,.62);border:1px solid rgba(255,255,255,.14);-webkit-backdrop-filter:blur(22px) saturate(180%);backdrop-filter:blur(22px) saturate(180%);'
      + 'box-shadow:inset 0 1px 0 rgba(255,255,255,.22),0 14px 40px rgba(0,0,0,.5),0 2px 6px rgba(0,0,0,.35)}'
      + '#eTitle small{font-size:13px;font-weight:400;color:rgba(238,242,247,.62)}';
    document.head.appendChild(st);
    t = document.createElement('div'); t.id = 'eTitle'; t.textContent = 'Есенина'; document.body.appendChild(t); return t;
  }
  window.EseninaPlan = {show(on) { title(); if (!root) make(); shown = !!on; root.classList.toggle('on', shown); if (shown) fit(); }};
  if (document.readyState !== 'loading') title(); else addEventListener('DOMContentLoaded', title);
  // вход — с плана сверху, как у Варских и Рощи (3D — кнопкой «3D»)
  function start() { const b = document.getElementById('bTop'); if (b && !shown) b.click(); }
  if (document.readyState === 'complete') setTimeout(start, 200); else addEventListener('load', () => setTimeout(start, 200));
})();
