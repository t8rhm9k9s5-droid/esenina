/* real3d.js — один принцип графики для 3D-сцен «Дом», «Берёзовая роща», «Есенина». Three.js r128, без внешних файлов.
   02.12.2026, версия 1.0.0; 07.12.2026, 2.0.0 — фото-текстуры и модели из общего пакета /real/v1/, тени по кадру, замер ?perf=1.
   Что даёт сцене:
   1. Пресеты Low / Medium / High: плотность пикселей, размер карты теней, затенение в углах. Выбираются сами по устройству,
      а замер FPS во время вращения снижает пресет, если кадры не успевают (ниже ~38 FPS). Ручной выбор: ?q=low|medium|high|auto.
   2. Затенение в углах и на стыках (AO) по буферу глубины, поверх готового кадра. На Medium — когда камера стоит,
      проявляется за 0,45 с после остановки; на High — всегда; на Low — выключено.
   3. Поверхности: тонкий рельеф, пятна цвета и блеска (износ), крупные пятна на больших плоскостях (газон, отмостка),
      сдержанная насыщенность после плёночной кривой ACES. Один общий шейдер — не добавляет программ и файлов.
   4. Подготовка материалов: цвета в линейном свете, предел яркости «белого» (как у настоящей краски), sRGB для текстур.
   5. Окружение комнаты для интерьеров (RoomEnvironment из Three r128) и воздушная дымка (FogExp2). */
(function () {
  'use strict';
  var T = window.THREE;
  if (!T || window.REAL3D) return;
  var R = {version: '2.0.0', list: []};
  var ls = {get: function (k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
    set: function (k, v) { try { localStorage.setItem(k, v); } catch (e) {} }};

  /* ---------- пресеты ---------- */
  var P = {
    low:    {name: 'low',    dpr: 1.5, shadow: 1024, ao: 0, aoRes: 0.5},
    medium: {name: 'medium', dpr: 2,   shadow: 2048, ao: 1, aoRes: 0.5},
    high:   {name: 'high',   dpr: 2.5, shadow: 2048, ao: 2, aoRes: 0.5}
  };
  var ORDER = ['low', 'medium', 'high'], listeners = [];
  function has(k) { return typeof k === 'string' && Object.prototype.hasOwnProperty.call(P, k); }
  var COARSE = false;
  try { COARSE = matchMedia('(pointer: coarse)').matches; } catch (e) {}
  (function () {                                            // ?q= из адреса запоминается на устройстве
    try { var q = new URL(location.href).searchParams.get('q'); if (q && (has(q) || q === 'auto')) ls.set('real3d.q', q); } catch (e) {}
  })();
  var choice = ls.get('real3d.q') || 'auto';
  function guess() { var a = ls.get('real3d.auto'); return has(a) ? a : (COARSE ? 'medium' : 'high'); }
  R.mode = has(choice) ? 'manual' : 'auto';
  R.preset = has(choice) ? P[choice] : P[guess()];
  R.presets = P;
  R.onChange = function (fn) { listeners.push(fn); };
  function apply(name) {
    if (!has(name) || P[name] === R.preset) return;
    R.preset = P[name];
    listeners.slice().forEach(function (f) { try { f(R.preset); } catch (e) {} });
  }
  R.setPreset = function (name) {                           // ручной выбор (запоминается); 'auto' — снова сам
    if (name === 'auto') { ls.set('real3d.q', 'auto'); R.mode = 'auto'; apply(guess()); }
    else if (has(name)) { ls.set('real3d.q', name); R.mode = 'manual'; apply(name); }
  };
  R.dpr = function (native) { return Math.min(native || window.devicePixelRatio || 1, R.preset.dpr); };
  R.shadowSize = function (renderer) { return Math.min(R.preset.shadow, renderer ? renderer.capabilities.maxTextureSize : 4096); };
  R.applyShadow = function (light, renderer) {              // новый размер карты теней — старая карта освобождается
    var s = R.shadowSize(renderer);
    if (!light || !light.shadow || light.shadow.mapSize.x === s) return false;
    light.shadow.mapSize.set(s, s);
    if (light.shadow.map) { light.shadow.map.dispose(); light.shadow.map = null; }
    return true;
  };

  /* замер FPS: сайт зовёт R.frame(now) после каждого нарисованного кадра. Считаются только кадры подряд (вращение, анимация).
     Медиана интервала дольше 26 мс на 45 кадрах — пресет на ступень ниже (только в режиме «авто», не чаще раза в 4 с) */
  var fq = [], fLast = 0, fDrop = 0;
  R.frame = function (now) {
    var dt = now - fLast; fLast = now;
    if (R.mode !== 'auto' || dt <= 0 || dt > 120) return;
    fq.push(dt); if (fq.length < 45) return;
    var s = fq.slice().sort(function (a, b) { return a - b; }), med = s[s.length >> 1]; fq.length = 0;
    var i = ORDER.indexOf(R.preset.name);
    if (med > 26 && i > 0 && now - fDrop > 4000) { fDrop = now; ls.set('real3d.auto', ORDER[i - 1]); apply(ORDER[i - 1]); }
  };

  /* ---------- шейдер поверхностей ---------- */
  // цепочка onBeforeCompile: не затирает правки сайта (например, quality41 у Рощи), ключ программы дополняется
  R.patch = function (m, key, fn) {
    var before = m.onBeforeCompile, baseKey = m.customProgramCacheKey ? m.customProgramCacheKey() : '';
    m.onBeforeCompile = function (sh, r) { if (before) before.call(this, sh, r); fn.call(this, sh, r); };
    m.customProgramCacheKey = function () { return baseKey + '|' + key; };
    m.needsUpdate = true;
  };
  R.grade = {value: 0.9};                                   // насыщенность после ACES: 1 — как есть; общий для всех материалов
  // тонкий рельеф 2–3 см, пятна цвета и блеска (от «Дома», 13.11.2026) + крупные пятна 3–10 м на больших плоскостях
  // и сдержанная насыщенность. Гладкое стекло и полировка остаются чистыми; рельеф гаснет с расстоянием — дальнее не мерцает
  R.surface = function (sh) {
    if (sh.fragmentShader.indexOf('vMicroW') >= 0) return;   // уже подключён (двойное подключение не ломает программу)
    var m = this, glass = (m.roughness < 0.3 && !m.map) || m.transparent, metal = m.metalness > 0.5;
    sh.uniforms.uMicro = {value: glass ? 0 : (m.map || m.normalMap ? 0 : (metal ? 0.35 : 1.0))};
    sh.uniforms.uTint = {value: glass ? 0 : (metal ? 0.05 : 0.09)};
    sh.uniforms.uMacro = {value: glass || metal ? 0 : (m.userData && m.userData.r3macro != null ? m.userData.r3macro : 0.06)};
    sh.uniforms.uSat = R.grade;
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vMicroW;')
      .replace('#include <project_vertex>', '#include <project_vertex>\n{ vec4 mw = vec4(transformed, 1.0);\n#ifdef USE_INSTANCING\nmw = instanceMatrix * mw;\n#endif\nvMicroW = (modelMatrix * mw).xyz; }');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\n' +
      'varying vec3 vMicroW; uniform float uMicro, uTint, uMacro, uSat;\n' +
      'float mh(vec3 p){ return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }\n' +
      'float mn(vec3 p){ vec3 i = floor(p), f = fract(p); f = f*f*(3.0 - 2.0*f);\n' +
      '  return mix(mix(mix(mh(i), mh(i + vec3(1,0,0)), f.x), mix(mh(i + vec3(0,1,0)), mh(i + vec3(1,1,0)), f.x), f.y),\n' +
      '             mix(mix(mh(i + vec3(0,0,1)), mh(i + vec3(1,0,1)), f.x), mix(mh(i + vec3(0,1,1)), mh(i + vec3(1,1,1)), f.x), f.y), f.z); }')
      .replace('#include <color_fragment>', '#include <color_fragment>\n' +
        'float mPatch = mn(vMicroW*0.9) * 0.6 + mn(vMicroW*3.1) * 0.4;\n' +
        'float mMacro = mn(vMicroW*0.11) * 0.65 + mn(vMicroW*0.37) * 0.35;\n' +
        'diffuseColor.rgb *= (1.0 + uTint * (mPatch - 0.5) * 2.0) * (1.0 + uMacro * (mMacro - 0.5) * 2.4);')
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n' +
        'roughnessFactor = clamp(roughnessFactor * (1.0 + uTint * 1.6 * (mPatch - 0.5)), 0.04, 1.0);')
      .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\n' +
        '#if __VERSION__ >= 300\n' +
        '{ float fade = uMicro * smoothstep(22.0, 5.0, length(vViewPosition));\n' +   // производные — вне ветвлений (иначе полосы на границе)
        '  vec3 mQ = vMicroW * 42.0; float mH = (mn(mQ) * 0.65 + mn(mQ * 2.3) * 0.35) * 0.0016 * fade;\n' +
        '  vec3 mSp = -vViewPosition, mDx = dFdx(mSp), mDy = dFdy(mSp); float mHx = dFdx(mH), mHy = dFdy(mH);\n' +
        '  vec3 mR1 = cross(mDy, normal), mR2 = cross(normal, mDx); float mDet = dot(mDx, mR1);\n' +
        '  if (fade > 0.001 && abs(mDet) > 1e-12){ vec3 mG = sign(mDet) * (mHx * mR1 + mHy * mR2); normal = normalize(abs(mDet) * normal - mG); } }\n' +
        '#endif')
      .replace('#include <tonemapping_fragment>', '#include <tonemapping_fragment>\n' +
        'gl_FragColor.rgb = max(mix(vec3(dot(gl_FragColor.rgb, vec3(0.2126, 0.7152, 0.0722))), gl_FragColor.rgb, uSat), 0.0);');
  };
  R.surface.key = function () { return 'r3s1'; };

  /* подготовка всех материалов сцены (один раз после загрузки; повторный вызов пропускает уже готовые).
     opt.srgb    — цвета материалов заданы как sRGB-коды (#rrggbb) без перевода: перевести в линейный свет, текстуры цвета — sRGB;
     opt.white   — предел яркости поверхности в линейном свете (настоящая белая краска ≈ 0,8);
     opt.env     — envMapIntensity для всех (если задан);
     opt.surface — подключить общий шейдер (по умолчанию да);
     opt.macro(m, obj) — сила крупных пятен для материала (газон 0,2–0,3) или null — по умолчанию 0,06;
     opt.skip(m, obj) — true, чтобы не трогать материал */
  R.tune = function (root, opt) {
    opt = opt || {};
    var white = opt.white || 0.8, seen = new Set();
    root.traverse(function (o) {
      if (!o.material) return;
      (Array.isArray(o.material) ? o.material : [o.material]).forEach(function (m) {
        if (!m || seen.has(m) || !(m.isMeshStandardMaterial)) return;
        seen.add(m);
        if (m.userData.r3 || (opt.skip && opt.skip(m, o))) return;
        m.userData.r3 = 1;
        if (opt.srgb) {
          m.color.convertSRGBToLinear();
          if (m.emissive) m.emissive.convertSRGBToLinear();
          [m.map, m.emissiveMap].forEach(function (t) { if (t && t.encoding !== T.sRGBEncoding) { t.encoding = T.sRGBEncoding; t.needsUpdate = true; } });
        }
        var mx = Math.max(m.color.r, m.color.g, m.color.b);          // у текстур и цветов вершин цвет — множитель, его не трогаем
        if (!m.map && !m.vertexColors && mx > white) m.color.multiplyScalar(white / mx);
        if (opt.macro) { var mv = opt.macro(m, o); if (mv != null) m.userData.r3macro = mv; }
        if (opt.env != null) m.envMapIntensity = opt.env;
        if (opt.surface !== false && !m.userData.r3s) { m.userData.r3s = 1; R.patch(m, 'r3s1', R.surface); }
        m.needsUpdate = true;
      });
    });
  };

  /* ---------- окружение и дымка ---------- */
  R.roomEnv = function (renderer) {                         // мягкий свет комнаты для интерьеров (по model-viewer / Three r128)
    var g = new T.BoxGeometry(); g.deleteAttribute('uv');
    var s = new T.Scene(), room = new T.MeshStandardMaterial({side: T.BackSide}), box = new T.MeshStandardMaterial();
    function add(mat, p, r, sc) { var m = new T.Mesh(g, mat); m.position.set(p[0], p[1], p[2]); m.rotation.set(0, r, 0); m.scale.set(sc[0], sc[1], sc[2]); s.add(m); }
    function lamp(i) { var m = new T.MeshBasicMaterial(); m.color.setScalar(i); return m; }
    var pl = new T.PointLight(0xffffff, 5, 28, 2); pl.position.set(0.418, 16.199, 0.3); s.add(pl);
    add(room, [-0.757, 13.219, 0.717], 0, [31.713, 28.305, 28.591]);
    add(box, [-10.906, 2.009, 1.846], -0.195, [2.328, 7.905, 4.651]); add(box, [-5.607, -0.754, -0.758], 0.994, [1.97, 1.534, 3.955]);
    add(box, [6.167, 0.857, 7.803], 0.561, [3.927, 6.285, 3.687]); add(box, [-2.017, 0.018, 6.124], 0.333, [2.002, 4.566, 2.064]);
    add(box, [2.291, -0.756, -2.621], -0.286, [1.546, 1.552, 1.496]); add(box, [-2.193, -0.369, -5.547], 0.516, [3.875, 3.487, 2.986]);
    add(lamp(50), [-16.116, 14.37, 8.208], 0, [0.1, 2.428, 2.739]); add(lamp(50), [-16.109, 18.021, -8.207], 0, [0.1, 2.425, 2.751]);
    add(lamp(17), [14.904, 12.198, -1.832], 0, [0.15, 4.265, 6.331]); add(lamp(43), [-0.462, 8.89, 14.52], 0, [4.38, 5.441, 0.088]);
    add(lamp(20), [3.235, 11.486, -12.541], 0, [2.5, 2.0, 0.1]); add(lamp(100), [0, 20, 0], 0, [1, 0.1, 1]);
    var pm = new T.PMREMGenerator(renderer), rt = pm.fromScene(s, 0.04);
    pm.dispose(); g.dispose(); room.dispose(); box.dispose();
    return rt.texture;
  };
  R.haze = function (scene, color, density) {               // воздушная дымка: дальнее светлеет к цвету горизонта
    var c = color && color.isColor ? color : new T.Color(color);
    if (scene.fog && scene.fog.isFogExp2) { scene.fog.color.copy(c); scene.fog.density = density; }
    else scene.fog = new T.FogExp2(c, density);
    return scene.fog;
  };

  /* ---------- затенение в углах (AO) ----------
     R.ao(renderer, scene, camera, {radius, intensity, maxDist, request, dynamic, override, exclude})
     ao.render(now) — сразу после renderer.render(scene, camera) на экран. Буфер глубины пересчитывается, только когда
     сдвинулась камера (или раз в 0,4 с, если сцена движется сама — opt.dynamic). request() — попросить сайт нарисовать ещё
     кадр (проявление после остановки камеры). Нужна глубина-текстура (WebGL2 или WEBGL_depth_texture), иначе AO молча выключен */
  var FS_V = 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }';
  var LINZ = 'uniform float uNear, uFar; uniform vec2 uProj;\n' +
    'float linZ(float d){ return 2.0*uNear*uFar / (uFar + uNear - (d*2.0 - 1.0)*(uFar - uNear)); }\n' +
    'vec3 vpos(vec2 uv, float d){ float z = linZ(d); vec2 n = uv*2.0 - 1.0; return vec3(n.x*z/uProj.x, n.y*z/uProj.y, -z); }\n';
  var AO_F = 'varying vec2 vUv; uniform sampler2D tDepth; uniform vec2 uRes; uniform float uRadius, uIntensity, uMaxDist;\n' + LINZ +
    'vec3 at(vec2 uv){ return vpos(uv, texture2D(tDepth, uv).x); }\n' +
    'void main(){\n' +
    '  float d = texture2D(tDepth, vUv).x; if (d >= 0.99999){ gl_FragColor = vec4(1.0); return; }\n' +
    '  vec3 P = vpos(vUv, d); vec2 px = 1.0 / uRes;\n' +
    '  vec3 r = at(vUv + vec2(px.x, 0.0)), l = at(vUv - vec2(px.x, 0.0)), t = at(vUv + vec2(0.0, px.y)), b = at(vUv - vec2(0.0, px.y));\n' +
    '  vec3 dx = abs(r.z - P.z) < abs(P.z - l.z) ? r - P : P - l; vec3 dy = abs(t.z - P.z) < abs(P.z - b.z) ? t - P : P - b;\n' +
    '  vec3 cN = cross(dx, dy); float lN = length(cN); if (lN < 1e-12){ gl_FragColor = vec4(1.0); return; } vec3 N = cN / lN;\n' +
    '  float rpx = clamp(uRadius * uProj.y * 0.5 * uRes.y / -P.z, 3.0, 48.0);\n' +
    '  float rnd = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));\n' +
    '  float occ = 0.0, r2 = uRadius*uRadius;\n' +
    '  for (int i = 0; i < 12; i++){\n' +
    '    float k = (float(i) + 0.5) / 12.0, a = float(i)*2.39996 + rnd*6.2831853;\n' +
    '    vec2 o = vec2(cos(a), sin(a)) * (k * rpx) * px;\n' +
    '    vec3 v = at(vUv + o) - P; float vv = dot(v, v);\n' +
    '    occ += max(0.0, 1.0 - vv / r2) * max(0.0, dot(v, N) - 0.02 * -P.z * 0.05) / (vv + 0.02);\n' +
    '  }\n' +
    '  float ao = clamp(1.0 - uIntensity * occ * uRadius / 12.0 * 2.0, 0.0, 1.0);\n' +
    '  ao = mix(ao, 1.0, smoothstep(uMaxDist * 0.6, uMaxDist, -P.z));\n' +
    '  gl_FragColor = vec4(ao, ao, ao, 1.0);\n' +
    '}';
  var CO_F = 'varying vec2 vUv; uniform sampler2D tAO, tDepth; uniform vec2 uRes; uniform float uStrength;\n' + LINZ +
    'void main(){\n' +
    '  float zc = linZ(texture2D(tDepth, vUv).x), s = 0.0, w = 0.0;\n' +
    '  for (int y = 0; y < 4; y++) for (int x = 0; x < 4; x++){\n' +
    '    vec2 uv = vUv + (vec2(float(x), float(y)) - 1.5) / uRes;\n' +
    '    float z = linZ(texture2D(tDepth, uv).x), k = 1.0 / (0.0001 + abs(z - zc) / zc * 40.0 + 0.02);\n' +
    '    s += texture2D(tAO, uv).r * k; w += k;\n' +
    '  }\n' +
    '  float ao = mix(1.0, s / w, uStrength); gl_FragColor = vec4(ao, ao, ao, 1.0);\n' +
    '}';
  R.ao = function (renderer, scene, camera, opt) {
    opt = opt || {};
    var gl = renderer.getContext(), ok = renderer.capabilities.isWebGL2 || renderer.extensions.has('WEBGL_depth_texture');
    var self = {enabled: !!ok, strength: 0, radius: Math.min(10, Math.max(0.05, opt.radius || 0.6)), intensity: opt.intensity || 1.0, maxDist: opt.maxDist || 60};
    if (!ok) { self.render = function () {}; self.dispose = function () {}; return self; }
    var rtD = null, rtA = null, w = 0, h = 0, size = new T.Vector2();
    var cam0 = new T.Matrix4(), proj0 = new T.Matrix4(), movedAt = -1e9, aoAt = -1e9, aoFresh = false, timer = 0;
    var quad = new T.Mesh(new T.PlaneGeometry(2, 2)), qs = new T.Scene(), qc = new T.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    quad.frustumCulled = false; qs.add(quad);
    var depthMat = new T.MeshBasicMaterial({colorWrite: false, side: T.DoubleSide});
    var common = {uNear: {value: 0.1}, uFar: {value: 100}, uProj: {value: new T.Vector2(1, 1)}};
    var aoMat = new T.ShaderMaterial({vertexShader: FS_V, fragmentShader: AO_F, depthTest: false, depthWrite: false,
      uniforms: {tDepth: {value: null}, uRes: {value: new T.Vector2()}, uRadius: {value: 1}, uIntensity: {value: 1}, uMaxDist: {value: 60},
        uNear: common.uNear, uFar: common.uFar, uProj: common.uProj}});
    var coMat = new T.ShaderMaterial({vertexShader: FS_V, fragmentShader: CO_F, depthTest: false, depthWrite: false, transparent: true,
      blending: T.CustomBlending, blendEquation: T.AddEquation, blendSrc: T.DstColorFactor, blendDst: T.ZeroFactor,
      uniforms: {tAO: {value: null}, tDepth: {value: null}, uRes: {value: new T.Vector2()}, uStrength: {value: 0},
        uNear: common.uNear, uFar: common.uFar, uProj: common.uProj}});
    function ensure() {
      renderer.getDrawingBufferSize(size);
      var nw = Math.max(1, Math.round(size.x * R.preset.aoRes)), nh = Math.max(1, Math.round(size.y * R.preset.aoRes));
      if (rtD && nw === w && nh === h) return;
      w = nw; h = nh; if (rtD) { rtD.dispose(); rtD.depthTexture.dispose(); rtA.dispose(); }
      rtD = new T.WebGLRenderTarget(w, h, {minFilter: T.NearestFilter, magFilter: T.NearestFilter, generateMipmaps: false, stencilBuffer: false});
      rtD.depthTexture = new T.DepthTexture(w, h); rtD.depthTexture.type = T.UnsignedIntType;
      rtD.texture.encoding = renderer.outputEncoding;          // те же шейдерные программы, что и для экрана: без второй компиляции
      rtA = new T.WebGLRenderTarget(w, h, {minFilter: T.LinearFilter, magFilter: T.LinearFilter, generateMipmaps: false, depthBuffer: false, stencilBuffer: false});
      aoFresh = false;
    }
    function compute() {
      var prev = renderer.getRenderTarget(), su = renderer.shadowMap.autoUpdate, sn = renderer.shadowMap.needsUpdate, ac = renderer.autoClear;
      renderer.shadowMap.autoUpdate = false; renderer.shadowMap.needsUpdate = false; renderer.autoClear = true;
      // глубина: по желанию сайта — без вырезанных по альфе листьев/травинок и неба (opt.exclude) и упрощённым материалом (opt.override)
      var hid = opt.exclude ? opt.exclude().filter(function (x) { return x && x.visible; }) : [];
      hid.forEach(function (x) { x.visible = false; });
      var om = scene.overrideMaterial; if (opt.override) scene.overrideMaterial = depthMat;
      try { renderer.setRenderTarget(rtD); renderer.render(scene, camera); }
      finally { scene.overrideMaterial = om; hid.forEach(function (x) { x.visible = true; }); }
      common.uNear.value = camera.near; common.uFar.value = camera.far;
      common.uProj.value.set(camera.projectionMatrix.elements[0], camera.projectionMatrix.elements[5]);
      aoMat.uniforms.tDepth.value = rtD.depthTexture; aoMat.uniforms.uRes.value.set(w, h);
      aoMat.uniforms.uRadius.value = self.radius; aoMat.uniforms.uIntensity.value = self.intensity; aoMat.uniforms.uMaxDist.value = self.maxDist;
      quad.material = aoMat; renderer.setRenderTarget(rtA); renderer.render(qs, qc);
      renderer.setRenderTarget(prev); renderer.shadowMap.autoUpdate = su; renderer.shadowMap.needsUpdate = sn; renderer.autoClear = ac;
      aoFresh = true;
    }
    // насколько сдвинулась камера (наибольшее относительное изменение элементов матрицы). Затухание OrbitControls ещё
    // секунды доводит камеру на доли миллиметра: это не движение — AO только пересчитывается, не гаснет
    function dist(m, n) { var a = m.elements, b = n.elements, d = 0; for (var i = 0; i < 16; i++) d = Math.max(d, Math.abs(a[i] - b[i]) / (1 + Math.abs(a[i]))); return d; }
    function ask(ms) { if (!opt.request) return; clearTimeout(timer); timer = setTimeout(function () { opt.request(); }, ms); }
    self.render = function (now) {
      now = now || performance.now();
      var mode = R.preset.ao;
      if (!mode || !camera.isPerspectiveCamera || renderer.getRenderTarget() !== null) { self.strength = 0; return; }
      var dc = dist(cam0, camera.matrixWorld), dp = dist(proj0, camera.projectionMatrix);
      if (dc > 1e-4 || dp > 1e-4) {                         // сдвинулась: глубину пересчитать
        cam0.copy(camera.matrixWorld); proj0.copy(camera.projectionMatrix); aoFresh = false;
        if (dc > 4e-3 || dp > 1e-3) {                       // настоящее движение (жест, пролёт), а не доводка затуханием
          movedAt = now;
          if (mode === 1) { self.strength = 0; ask(200); return; }
        }
      }
      if (mode === 1) {
        var still = now - movedAt;
        if (still < 180) { self.strength = 0; ask(200 - still); return; }
        self.strength = Math.min(1, (still - 180) / 250);
        if (self.strength < 1) ask(16);
      } else self.strength = 1;
      ensure();
      if (!aoFresh || (opt.dynamic && now - aoAt > 400)) { compute(); aoAt = now; }
      coMat.uniforms.tAO.value = rtA.texture; coMat.uniforms.tDepth.value = rtD.depthTexture;
      coMat.uniforms.uRes.value.set(w, h); coMat.uniforms.uStrength.value = self.strength;
      var ac = renderer.autoClear; renderer.autoClear = false; quad.material = coMat; renderer.render(qs, qc); renderer.autoClear = ac;
    };
    self.invalidate = function () { aoFresh = false; };      // сцена поменялась без движения камеры (слои, подсветка)
    self.dispose = function () { clearTimeout(timer); listeners.splice(listeners.indexOf(onPreset) >>> 0, 1); R.list.splice(R.list.indexOf(self) >>> 0, 1); if (rtD) { rtD.dispose(); rtD.depthTexture.dispose(); rtA.dispose(); } aoMat.dispose(); coMat.dispose(); depthMat.dispose(); quad.geometry.dispose(); };
    var onPreset = function () { aoFresh = false; if (opt.request) opt.request(); };
    R.onChange(onPreset);
    self.renderer = renderer; R.list.push(self);              // для проверок со стороны (консоль, автотесты)
    return self;
  };


  /* ======================= 2.0.0 (07.12.2026): пакет ассетов, замер, тени по кадру =======================
     Ассеты (фото-текстуры Poly Haven CC0, модели) — общий пакет для трёх сайтов на «me» в /real/v1/. Грузится после первого
     кадра 3D, по мере надобности; не загрузилось (нет сети, сайт вне «me», ?real=0) — остаётся прежняя процедурная графика.
     ?perf=1 — табличка замера поверх сцены: время до 3D, объём загрузки, кадры в секунду, вызовы отрисовки, треугольники. */
  var QS = (function () { try { return new URL(location.href).searchParams; } catch (e) { return {get: function () { return null; }}; } })();
  R.version = '2.1.0';
  R.assetBase = (function () {
    if (QS.get('real') === '0') return null;
    var b = QS.get('realbase'); if (b && /^\/[\w\/.-]*\/$/.test(b)) return b;          // только путь своего сайта (для проверки копий)
    return /(^|\.)moi-saity-w94dw\.web\.app$/.test(location.hostname) ? '/real/v1/' : null;
  })();
  var libs = {};
  function script(src) {
    return libs[src] || (libs[src] = new Promise(function (res, rej) {
      var s = document.createElement('script'); s.src = src; s.async = true;
      s.onload = function () { res(); }; s.onerror = function () { delete libs[src]; rej(new Error('script ' + src)); };
      document.head.appendChild(s);
    }));
  }
  R.idle = function (fn, ms) {                                // после первого кадра, когда браузер свободен
    setTimeout(function () { (window.requestIdleCallback || function (f) { return setTimeout(f, 1); })(fn, {timeout: 1500}); }, ms || 600);
  };

  /* --- фото-текстуры: <name>_d (цвет), _n (нормаль OpenGL), _r (R — AO, G — шероховатость, B — металл) --- */
  var sets = {};
  function meanLinear(img) {                                // средний цвет картинки в линейном свете — чтобы подкрасить под нужный тон
    try {
      var c = document.createElement('canvas'); c.width = c.height = 16; var g = c.getContext('2d'); g.drawImage(img, 0, 0, 16, 16);
      var d = g.getImageData(0, 0, 16, 16).data, s = [0, 0, 0];
      for (var i = 0; i < d.length; i += 4) for (var k = 0; k < 3; k++) { var v = d[i + k] / 255; s[k] += v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }
      return s.map(function (v) { return v / 256; });
    } catch (e) { return [0.5, 0.5, 0.5]; }
  }
  R.texSet = function (name, aniso) {
    if (!R.assetBase) return Promise.reject(new Error('no assets'));
    if (sets[name]) return sets[name];
    var L = new T.TextureLoader(), base = R.assetBase + 'tex/' + name;
    var one = function (suf, srgb) {
      return new Promise(function (res, rej) {
        L.load(base + suf + '.webp', function (t) {
          t.wrapS = t.wrapT = T.RepeatWrapping; t.anisotropy = aniso || 4;
          if (srgb) { t.encoding = T.sRGBEncoding; t.realMean = meanLinear(t.image); }
          res(t);
        }, undefined, function () { rej(new Error('tex ' + name + suf)); });
      });
    };
    return (sets[name] = Promise.all([one('_d', true), one('_n'), one('_r')]).then(function (a) {
      return {map: a[0], normalMap: a[1], orm: a[2], mean: a[0].realMean};
    }, function (e) { delete sets[name]; throw e; }));
  };
  // надеть фото-текстуру на материал: tile — размер образца в метрах (UV материала — в метрах), tint — нужный средний цвет,
  // rough — множитель шероховатости карты, normal — сила рельефа
  R.dress = function (m, set, o) {
    o = o || {};
    var rep = 1 / (o.tile || 1), rx = o.rx || rep * (o.sx || 1), ry = o.ry || rep * (o.sy || 1);
    var own = function (t) { var c = t.clone(); c.needsUpdate = true; c.repeat.set(rx, ry); if (o.rot) { c.center.set(0.5, 0.5); c.rotation = o.rot; } return c; };
    m.map = own(set.map); m.normalMap = own(set.normalMap); m.roughnessMap = own(set.orm); m.metalnessMap = m.roughnessMap;
    if (m.normalScale) m.normalScale.set(o.normal || 1, o.normal || 1);             // нормали OpenGL, картинка грузится с flipY — как ждёт Three
    m.roughness = o.rough || 1; m.metalness = o.metal || 0;
    if (o.tint !== undefined) {
      var tc = new T.Color(o.tint).convertSRGBToLinear(), mu = set.mean, k = o.keep || 1;
      m.color.setRGB(Math.min(4, tc.r / Math.max(mu[0], 0.02)) * k, Math.min(4, tc.g / Math.max(mu[1], 0.02)) * k, Math.min(4, tc.b / Math.max(mu[2], 0.02)) * k);
    } else m.color.setRGB(1, 1, 1);
    m.needsUpdate = true;
    return m;
  };

  /* --- модели glTF (meshopt + webp), загрузчики подтягиваются только когда нужны --- */
  var models = {};
  R.model = function (file) {
    if (!R.assetBase) return Promise.reject(new Error('no assets'));
    if (models[file]) return models[file];
    var lib = R.assetBase + 'lib/';
    return (models[file] = script(lib + 'GLTFLoader.js').then(function () { return script(lib + 'meshopt_decoder.js'); })
      .then(function () { return window.MeshoptDecoder.ready; })
      .then(function () {
        return new Promise(function (res, rej) {
          var L = new T.GLTFLoader(); L.setMeshoptDecoder(window.MeshoptDecoder);
          L.load(R.assetBase + 'models/' + file, function (g) { res(g.scene); }, undefined, function (e) { rej(e); });
        });
      }).catch(function (e) { delete models[file]; throw e; }));
  };
  // одна модель во многих местах одним вызовом отрисовки на материал: list — [{x, y, z, ry, s, sy}] (y вверх, метры)
  R.instances = function (src, list, o) {
    o = o || {};
    var grp = new T.Group(), M4 = new T.Matrix4(), q = new T.Quaternion(), e = new T.Euler(), v = new T.Vector3(), sc = new T.Vector3();
    src.updateMatrixWorld(true);
    src.traverse(function (n) {
      if (!n.isMesh) return;
      var g = n.geometry.clone();
      Object.keys(g.attributes).forEach(function (k) {         // сжатые (квантованные, чередующиеся) атрибуты → обычные числа: иначе матрица их портит
        var a = g.attributes[k], arr = a.isInterleavedBufferAttribute ? a.data.array : a.array;
        if (!a.isInterleavedBufferAttribute && arr instanceof Float32Array) return;
        var s = !a.normalized ? 1 : arr instanceof Int8Array ? 1 / 127 : arr instanceof Uint8Array ? 1 / 255 : arr instanceof Int16Array ? 1 / 32767 : arr instanceof Uint16Array ? 1 / 65535 : 1;
        var get = [a.getX, a.getY, a.getZ, a.getW], n = a.itemSize, f = new Float32Array(a.count * n);
        for (var i = 0; i < a.count; i++) for (var c = 0; c < n; c++) { var v = get[c].call(a, i) * s; f[i * n + c] = s !== 1 ? Math.max(-1, v) : v; }
        g.setAttribute(k, new T.BufferAttribute(f, n));
      });
      if (!g.attributes.normal) g.computeVertexNormals();
      g.applyMatrix4(n.matrixWorld);
      var mats = Array.isArray(n.material) ? n.material : [n.material];
      mats.forEach(function (mm) { if (!mm.metalnessMap) mm.metalness = 0; if (o.mat) o.mat(mm); });   // у сгенерированных бывает «металл = 1» — делает модель чёрной
      var im = new T.InstancedMesh(g, n.material, list.length);
      list.forEach(function (p, i) {
        e.set(0, p.ry || 0, 0); q.setFromEuler(e); var s = p.s || 1; sc.set(s, s * (p.sy || 1), s); v.set(p.x, p.y || 0, p.z);
        M4.compose(v, q, sc); im.setMatrixAt(i, M4);
      });
      im.castShadow = o.shadow !== false; im.receiveShadow = true; im.frustumCulled = false;   // сфера геометрии у начала координат, а копии — по участку
      if (o.info) im.userData.info = o.info;
      grp.add(im);
    });
    return grp;
  };

  /* --- тень по кадру: карта теней покрывает то, на что смотрит камера (а не весь участок) — тени резче и мягче по краю --- */
  R.fitShadow = function (light, center, half) {
    var cam = light.shadow.camera, s = light.shadow.mapSize.x || 1024, step = 2 * half / s;
    var off = new T.Vector3().subVectors(light.position, light.target.position);
    var cx = Math.round(center.x / step) * step, cz = Math.round(center.z / step) * step;   // по сетке текселей — края не дрожат
    light.target.position.set(cx, 0, cz); light.target.updateMatrixWorld();
    light.position.copy(light.target.position).add(off);
    if (cam.right !== half) { cam.left = cam.bottom = -half; cam.right = cam.top = half; cam.updateProjectionMatrix(); }
  };

  /* --- замер (?perf=1) --- */
  R.attach = function (renderer) {
    R.renderer = renderer;
    if (QS.get('perf') !== '1' || R.perfBox) return;
    var box = R.perfBox = document.createElement('div');
    box.style.cssText = 'position:fixed;left:8px;top:calc(env(safe-area-inset-top,0px) + 8px);z-index:9999;padding:8px 10px;border-radius:12px;' +
      'background:rgba(10,15,26,.78);color:#e8eefc;font:12px/1.35 ui-monospace,Menlo,monospace;pointer-events:none;white-space:pre;-webkit-backdrop-filter:blur(8px);backdrop-filter:blur(8px)';
    document.body.appendChild(box);
    var frames = [], first = 0, peak = {calls: 0, tris: 0}, last = {calls: 0, tris: 0};
    var fr0 = R.frame;
    renderer.info.autoReset = false;                        // все проходы кадра (тени, сцена, AO) — в одну сумму
    R.frame = function (now) {
      fr0(now); if (!first) first = performance.now(); frames.push(now); if (frames.length > 240) frames.shift();
      var r = renderer.info.render; last = {calls: r.calls, tris: r.triangles};
      if (r.calls > peak.calls) peak.calls = r.calls; if (r.triangles > peak.tris) peak.tris = r.triangles; renderer.info.reset();
    };
    setInterval(function () {
      var now = performance.now(), recent = frames.filter(function (t) { return now - t < 2000; }), fps = '—';
      if (recent.length > 10) { var gaps = []; for (var i = 1; i < recent.length; i++) gaps.push(recent[i] - recent[i - 1]); gaps.sort(function (a, b) { return a - b; });
        var med = gaps[gaps.length >> 1], worst = gaps[Math.floor(gaps.length * 0.95)]; fps = Math.round(1000 / med) + ' (худшие ' + Math.round(1000 / worst) + ')'; }
      var bytes = 0; try { performance.getEntriesByType('resource').concat(performance.getEntriesByType('navigation')).forEach(function (e) { bytes += e.transferSize || e.encodedBodySize || 0; }); } catch (e) {}
      var m = renderer.info.memory, r = last;
      box.textContent = 'real3d ' + R.version + ' · ' + R.preset.name + ' · dpr ' + renderer.getPixelRatio().toFixed(2) + '\n' +
        '3D за ' + (first ? (first / 1000).toFixed(1) + ' с' : '—') + ' · загружено ' + (bytes / 1048576).toFixed(1) + ' МБ\n' +
        'кадров/с ' + fps + '\n' +
        'вызовов ' + r.calls + ' (макс ' + peak.calls + ') · треуг. ' + Math.round(r.tris / 1000) + ' тыс\n' +
        'текстур ' + m.textures + ' · геометрий ' + m.geometries + ' · ассеты ' + (R.assetBase ? 'да' : 'нет');
    }, 500);
  };


  /* ---------- 2.1.0: склейка неподвижных деталей (меньше вызовов отрисовки) ----------
     Сетки внутри root с одной краской, одинаковыми флагами теней и порядком рисования собираются в одну (координаты — в системе root).
     Не трогаются: прозрачные, с несколькими красками, с данными (userData), с детьми, инстансы и всё, на что укажет opt.skip(o).
     Склеиваются только части, у которых все родители до root видимы и не попали в skip. Возвращает {meshes, made}. */
  R.merge = function (root, opt) {
    opt = opt || {}; var skip = opt.skip || function () { return false; }, min = opt.min || 2;
    root.updateMatrixWorld(true);
    var inv = new T.Matrix4().copy(root.matrixWorld).invert(), buckets = new Map(), n = 0;
    root.traverse(function (o) {
      if (!o.isMesh || o.isInstancedMesh || o.isSkinnedMesh || Array.isArray(o.material) || !o.visible) return;
      for (var p = o; p && p !== root; p = p.parent) { if (!p.visible || skip(p)) return; }
      var g = o.geometry, m = o.material;
      if (!g || !g.isBufferGeometry || !g.attributes.position || !g.attributes.normal || Object.keys(g.morphAttributes || {}).length) return;
      if (Object.keys(o.userData).length || o.children.length || o.customDepthMaterial || m.transparent) return;
      if (o.onBeforeRender !== T.Object3D.prototype.onBeforeRender) return;
      var key = [m.uuid, o.castShadow ? 1 : 0, o.receiveShadow ? 1 : 0, o.renderOrder, g.attributes.uv ? 1 : 0, g.attributes.color ? 1 : 0, o.layers.mask].join('|');
      var b = buckets.get(key); if (!b) { b = []; buckets.set(key, b); } b.push(o); n++;
    });
    var made = 0, joined = 0, mw = new T.Matrix4(), nm = new T.Matrix3(), v = new T.Vector3();
    buckets.forEach(function (list) {
      if (list.length < min) return;
      var nv = 0, ni = 0, uv = !!list[0].geometry.attributes.uv, col = !!list[0].geometry.attributes.color;
      list.forEach(function (o) { var g = o.geometry; nv += g.attributes.position.count; ni += g.index ? g.index.count : g.attributes.position.count; });
      var pos = new Float32Array(nv * 3), nor = new Float32Array(nv * 3), tx = uv ? new Float32Array(nv * 2) : null, cl = col ? new Float32Array(nv * 3) : null;
      var idx = nv > 65535 ? new Uint32Array(ni) : new Uint16Array(ni), vo = 0, io = 0;
      list.forEach(function (o) {
        var g = o.geometry, P = g.attributes.position, N = g.attributes.normal, U = g.attributes.uv, C = g.attributes.color, I = g.index, c = P.count;
        mw.multiplyMatrices(inv, o.matrixWorld); nm.getNormalMatrix(mw); var flip = mw.determinant() < 0;
        for (var i = 0; i < c; i++) {
          v.fromBufferAttribute(P, i).applyMatrix4(mw); pos[(vo + i) * 3] = v.x; pos[(vo + i) * 3 + 1] = v.y; pos[(vo + i) * 3 + 2] = v.z;
          v.fromBufferAttribute(N, i).applyMatrix3(nm).normalize(); nor[(vo + i) * 3] = v.x; nor[(vo + i) * 3 + 1] = v.y; nor[(vo + i) * 3 + 2] = v.z;
          if (tx) { tx[(vo + i) * 2] = U.getX(i); tx[(vo + i) * 2 + 1] = U.getY(i); }
          if (cl) { cl[(vo + i) * 3] = C.getX(i); cl[(vo + i) * 3 + 1] = C.getY(i); cl[(vo + i) * 3 + 2] = C.getZ(i); }
        }
        var cnt = I ? I.count : c;
        for (var t = 0; t < cnt; t += 3) {
          var a = I ? I.getX(t) : t, b2 = I ? I.getX(t + 1) : t + 1, d = I ? I.getX(t + 2) : t + 2;
          idx[io++] = vo + a; idx[io++] = vo + (flip ? d : b2); idx[io++] = vo + (flip ? b2 : d);
        }
        vo += c;
      });
      var g = new T.BufferGeometry();
      g.setAttribute('position', new T.BufferAttribute(pos, 3)); g.setAttribute('normal', new T.BufferAttribute(nor, 3));
      if (tx) g.setAttribute('uv', new T.BufferAttribute(tx, 2)); if (cl) g.setAttribute('color', new T.BufferAttribute(cl, 3));
      g.setIndex(new T.BufferAttribute(idx, 1)); g.computeBoundingSphere(); g.computeBoundingBox();
      var o0 = list[0], mesh = new T.Mesh(g, o0.material);
      mesh.castShadow = o0.castShadow; mesh.receiveShadow = o0.receiveShadow; mesh.renderOrder = o0.renderOrder; mesh.layers.mask = o0.layers.mask;
      mesh.name = 'merged · ' + (o0.material.name || o0.material.type) + ' · ' + list.length; mesh.userData.merged = list.length;
      root.add(mesh); list.forEach(function (o) { if (o.parent) o.parent.remove(o); }); made++; joined += list.length;
    });
    return {meshes: n, joined: joined, made: made};
  };
  window.REAL3D = R;
})();
