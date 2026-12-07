/**
 * ATR React Bits Background & Perimeter Effects Engine
 * Ported cleanly from React Bits (DotGrid, Noise, MagnetLines, Waves, ElectricBorder)
 * for the ATR Constructivist Press design system.
 */
(() => {
  'use strict';

  const TAU = Math.PI * 2;
  const HALF_PI = Math.PI / 2;
  const instances = new Set();

  const motionQuery =
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-reduced-motion: reduce)')
      : null;

  function isReducedMotion() {
    if (window.ATRBits && typeof window.ATRBits.reducedMotion === 'function') {
      try {
        if (window.ATRBits.reducedMotion()) return true;
      } catch (_) {}
    }
    return Boolean(motionQuery && motionQuery.matches);
  }

  const clamp = (v, min, max) => Math.min(max, Math.max(min, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  const smootherstep = (t) => {
    const x = clamp(t, 0, 1);
    return x * x * x * (x * (x * 6 - 15) + 10);
  };
  const backOut = (t) => {
    const s = 1.9;
    const x = clamp(t, 0, 1) - 1;
    return 1 + x * x * ((s + 1) * x + s);
  };
  const wrapAngle = (value, period) => {
    const half = period / 2;
    return ((((value + half) % period) + period) % period) - half;
  };

  function parseColor(value, fallback) {
    const fb = fallback || { r: 18, g: 19, b: 22, a: 1 };
    if (!value) return { ...fb };
    const text = String(value).trim();
    const hex = /^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(text);
    if (hex) {
      let h = hex[1];
      if (h.length === 3) h = h.replace(/./g, (c) => c + c);
      return {
        r: parseInt(h.slice(0, 2), 16),
        g: parseInt(h.slice(2, 4), 16),
        b: parseInt(h.slice(4, 6), 16),
        a: h.length === 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1,
      };
    }
    const rgb = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:[\s,/]+([\d.]+%?))?\s*\)$/i.exec(text);
    if (rgb) {
      let a = 1;
      if (rgb[4] !== undefined) {
        a = rgb[4].endsWith('%') ? clamp(parseFloat(rgb[4]) / 100, 0, 1) : clamp(parseFloat(rgb[4]), 0, 1);
      }
      return {
        r: clamp(parseFloat(rgb[1]), 0, 255),
        g: clamp(parseFloat(rgb[2]), 0, 255),
        b: clamp(parseFloat(rgb[3]), 0, 255),
        a,
      };
    }
    return { ...fb };
  }

  function rgbaStr(r, g, b, a) {
    return `rgba(${Math.round(r)}, ${Math.round(g)}, ${Math.round(b)}, ${clamp(a, 0, 1).toFixed(3)})`;
  }

  function ensurePositioned(el) {
    const cs = window.getComputedStyle(el);
    if (cs.position === 'static') {
      el.style.position = 'relative';
    }
  }

  function createCanvasLayer(el, layerName, zIndex = '0') {
    const canvas = document.createElement('canvas');
    canvas.className = `rb-${layerName}-canvas`;
    canvas.dataset.rbLayer = layerName;
    canvas.setAttribute('aria-hidden', 'true');
    Object.assign(canvas.style, {
      position: 'absolute',
      inset: '0',
      width: '100%',
      height: '100%',
      display: 'block',
      pointerEvents: 'none',
      zIndex,
    });
    el.appendChild(canvas);
    return canvas;
  }

  function cleanupDisconnected() {
    for (const inst of instances) {
      if (!inst.el.isConnected || !inst.layer.isConnected) {
        inst.destroy();
        instances.delete(inst);
      }
    }
  }

  function registerInstance(el, layer, destroyFn, onMotionChange) {
    const entry = { el, layer, destroy: destroyFn, onMotionChange };
    instances.add(entry);
    return () => {
      destroyFn();
      instances.delete(entry);
    };
  }

  /* ========================================================================
     1. DotGrid — Interactive Blueprint Dot Grid ([data-rb-dotgrid])
     ======================================================================== */
  function mountDotGrid(el) {
    ensurePositioned(el);
    const canvas = createCanvasLayer(el, 'dotgrid', '0');
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const getOpts = () => ({
      dotSize: clamp(parseFloat(el.dataset.rbDotSize) || 3.2, 1.5, 16),
      gap: clamp(parseFloat(el.dataset.rbDotGap) || 28, 8, 120),
      base: parseColor(el.dataset.rbDotColor || 'rgba(15,76,129,0.14)', { r: 15, g: 76, b: 129, a: 0.14 }),
      active: parseColor(el.dataset.rbDotActive || '#C42B14', { r: 196, g: 43, b: 20, a: 1 }),
      proximity: clamp(parseFloat(el.dataset.rbDotProximity) || 135, 30, 400),
      bounce: 0.6,
      returnDuration: 0.8,
      shockRadius: 280,
      shockStrength: 4.5,
    });

    const view = { width: 0, height: 0, dpr: 1 };
    const grid = { count: 0, cols: 1, rows: 1, cell: 1, cx: 0, cy: 0, reach: 1 };
    let rest = new Float32Array(0);
    let offset = new Float32Array(0);
    let velocity = new Float32Array(0);
    let force = new Float32Array(0);
    let nextVel = new Float32Array(0);
    let wave = new Float32Array(0);
    let energy = new Float32Array(0);
    const pointer = { x: 0, y: 0, vx: 0, vy: 0, time: 0, inside: false, presence: 0 };
    const shocks = [];
    let introStart = isReducedMotion() ? null : -1;
    let visible = true;
    let raf = 0;
    let last = 0;
    let destroyed = false;

    const rebuild = () => {
      const s = getOpts();
      if (view.width <= 0 || view.height <= 0) {
        grid.count = 0;
        return;
      }
      const cell = Math.max(8, s.dotSize + s.gap);
      const cols = Math.max(1, Math.floor((view.width + s.gap) / cell));
      const rows = Math.max(1, Math.floor((view.height + s.gap) / cell));
      const startX = (view.width - (cols * cell - s.gap)) / 2 + s.dotSize / 2;
      const startY = (view.height - (rows * cell - s.gap)) / 2 + s.dotSize / 2;
      const count = cols * rows;
      rest = new Float32Array(count * 2);
      offset = new Float32Array(count * 2);
      velocity = new Float32Array(count * 2);
      force = new Float32Array(count * 2);
      nextVel = new Float32Array(count * 2);
      wave = new Float32Array(count * 4);
      energy = new Float32Array(count);
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const idx = (r * cols + c) * 2;
          rest[idx] = startX + c * cell;
          rest[idx + 1] = startY + r * cell;
        }
      }
      grid.count = count;
      grid.cols = cols;
      grid.rows = rows;
      grid.cell = cell;
      grid.cx = view.width / 2;
      grid.cy = view.height / 2;
      grid.reach = Math.hypot(view.width, view.height) / 2 || 1;
    };

    const render = (now) => {
      if (destroyed || view.width <= 0 || view.height <= 0) return;
      const s = getOpts();
      const reduced = isReducedMotion();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      if (!grid.count) return;
      ctx.setTransform(view.dpr, 0, 0, view.dpr, 0, 0);

      const radius = Math.max(1, s.proximity);
      const introAge = introStart === null || reduced ? Infinity : introStart < 0 ? 0 : (now - introStart) / 1000;
      const introFront = introAge * grid.reach * 1.45;
      const introBand = Math.max(1, grid.cell * 3.5);
      const baseRadius = s.dotSize * 0.5;
      const activeAlphaMax = Math.max(s.base.a, Math.min(0.75, s.active.a * 0.72));

      for (let i = 0; i < grid.count; i++) {
        const idx = i * 2;
        const src = i * 4;
        const x = rest[idx] + offset[idx] + wave[src];
        const y = rest[idx + 1] + offset[idx + 1] + wave[src + 1];
        let glow = reduced ? 0 : energy[i];
        if (!reduced && pointer.presence > 0.002) {
          const dist = Math.hypot(x - pointer.x, y - pointer.y);
          if (dist < radius) {
            glow = Math.max(glow, smootherstep(1 - dist / radius) * 0.55 * pointer.presence);
          }
        }
        let scale = 1;
        if (introStart !== null && !reduced) {
          const dist = Math.hypot(rest[idx] - grid.cx, rest[idx + 1] - grid.cy);
          const appear = clamp((introFront - dist) / introBand, 0, 1);
          scale = appear >= 1 ? 1 : 0.7 + 0.3 * Math.max(0, backOut(appear));
          glow = Math.max(glow, Math.sin(appear * Math.PI) * 0.35);
        }

        const t = clamp(glow * 1.15, 0, 1);
        const r = lerp(s.base.r, s.active.r, t);
        const g = lerp(s.base.g, s.active.g, t);
        const b = lerp(s.base.b, s.active.b, t);
        const a = lerp(s.base.a, activeAlphaMax, t);
        const dotR = baseRadius * scale * (1 + (reduced ? 0 : 0.65 * glow));

        ctx.fillStyle = rgbaStr(r, g, b, a);
        ctx.beginPath();
        ctx.arc(x, y, dotR, 0, TAU);
        ctx.fill();
      }
    };

    const step = (dt, now) => {
      const s = getOpts();
      const reduced = isReducedMotion();
      if (reduced) {
        offset.fill(0);
        velocity.fill(0);
        wave.fill(0);
        energy.fill(0);
        shocks.length = 0;
        return;
      }

      const zeta = 1 - 0.85 * clamp(s.bounce, 0, 1);
      const omega = 4 / (zeta * Math.max(0.2, s.returnDuration));
      const stiffness = omega * omega;
      const damping = 2 * zeta * omega;
      const radius = Math.max(1, s.proximity);
      const speed = Math.hypot(pointer.vx, pointer.vy);
      const drive = pointer.inside ? 5200 * Math.tanh(speed / 900) : 0;
      const dirX = speed > 0.001 ? pointer.vx / speed : 0;
      const dirY = speed > 0.001 ? pointer.vy / speed : 0;
      const width = grid.cell * 1.4;
      const travel = 650;
      const activeShocks = shocks.map((shock) => {
        const front = ((now - shock.start) / 1000) * travel;
        const power = smootherstep(1 - front / Math.max(1, s.shockRadius));
        return { ...shock, front, amplitude: power * s.shockStrength * grid.cell * 0.2 };
      });

      const steps = Math.min(12, Math.max(1, Math.ceil(dt / (1 / 120))));
      const h = dt / steps;

      for (let i = 0; i < grid.count; i++) {
        const idx = i * 2;
        const rx = rest[idx];
        const ry = rest[idx + 1];
        let ax = 0;
        let ay = 0;
        if (drive > 0) {
          const ex = rx + offset[idx] - pointer.x;
          const ey = ry + offset[idx + 1] - pointer.y;
          const dist = Math.hypot(ex, ey);
          if (dist < radius) {
            const w = smootherstep(1 - dist / radius) * drive;
            const nx = dist > 0.001 ? ex / dist : 0;
            const ny = dist > 0.001 ? ey / dist : 0;
            ax += w * (dirX + nx * 0.55);
            ay += w * (dirY + ny * 0.55);
          }
        }
        let wx = 0;
        let wy = 0;
        let wvx = 0;
        let wvy = 0;
        for (const shock of activeShocks) {
          if (shock.amplitude <= 0) continue;
          const ex = rx - shock.x;
          const ey = ry - shock.y;
          const dist = Math.hypot(ex, ey);
          const u = (dist - shock.front) / width;
          if (Math.abs(u) < 3 && dist > 0.001) {
            const nx = ex / dist;
            const ny = ey / dist;
            const prof = Math.exp(-u * u);
            const push = shock.amplitude * prof;
            const rate = ((shock.amplitude * 2 * u * prof) / width) * travel;
            wx += nx * push;
            wy += ny * push;
            wvx += nx * rate;
            wvy += ny * rate;
            ax += nx * push * stiffness * 0.3;
            ay += ny * push * stiffness * 0.3;
          }
        }
        force[idx] = ax;
        force[idx + 1] = ay;
        const t = i * 4;
        wave[t] = wx;
        wave[t + 1] = wy;
        wave[t + 2] = wvx;
        wave[t + 3] = wvy;
      }

      for (let n = 0; n < steps; n++) {
        for (let i = 0; i < grid.count; i++) {
          const idx = i * 2;
          const ax = force[idx] - stiffness * offset[idx] - damping * velocity[idx];
          const ay = force[idx + 1] - stiffness * offset[idx + 1] - damping * velocity[idx + 1];
          nextVel[idx] = velocity[idx] + ax * h;
          nextVel[idx + 1] = velocity[idx + 1] + ay * h;
        }
        for (let i = 0; i < offset.length; i++) {
          velocity[i] = nextVel[i];
          offset[i] += velocity[i] * h;
        }
      }

      for (let i = 0; i < grid.count; i++) {
        const idx = i * 2;
        const t = i * 4;
        energy[i] = Math.min(
          1,
          (Math.hypot(velocity[idx] + wave[t + 2], velocity[idx + 1] + wave[t + 3]) / 360) * 0.85 +
            (Math.hypot(offset[idx] + wave[t], offset[idx + 1] + wave[t + 1]) / (grid.cell * 2)) * 0.35
        );
      }

      for (let i = shocks.length - 1; i >= 0; i--) {
        if (activeShocks[i].front > s.shockRadius + width * 3) shocks.splice(i, 1);
      }
      const decay = 1 - Math.exp(-dt / 0.08);
      pointer.vx -= pointer.vx * decay;
      pointer.vy -= pointer.vy * decay;
      const presenceTarget = pointer.inside ? 1 : 0;
      pointer.presence += (presenceTarget - pointer.presence) * (1 - Math.exp(-dt / 0.2));
    };

    const settled = (now) => {
      if (isReducedMotion()) return true;
      if (shocks.length) return false;
      if (introStart !== null) {
        if (introStart < 0 || (now - introStart) / 1000 < 0.9) return false;
        introStart = null;
      }
      if (Math.abs(pointer.vx) + Math.abs(pointer.vy) > 1) return false;
      const presenceTarget = pointer.inside ? 1 : 0;
      if (Math.abs(presenceTarget - pointer.presence) > 0.002) return false;
      for (let i = 0; i < offset.length; i++) {
        if (Math.abs(offset[i]) > 0.03 || Math.abs(velocity[i]) > 0.5) return false;
      }
      return true;
    };

    const frame = (now) => {
      raf = 0;
      if (destroyed || !el.isConnected || !canvas.isConnected) {
        cleanupDisconnected();
        return;
      }
      if (document.hidden || !visible || isReducedMotion()) {
        if (isReducedMotion()) render(now);
        return;
      }
      if (introStart !== null && introStart < 0) introStart = now;
      const dt = Math.min(0.05, (now - last) / 1000 || 0);
      last = now;
      step(dt, now);
      render(now);
      if (!settled(now)) {
        raf = window.requestAnimationFrame(frame);
      }
    };

    const wake = () => {
      if (destroyed || raf || document.hidden || !visible) return;
      if (isReducedMotion()) {
        render(performance.now());
        return;
      }
      last = performance.now();
      raf = window.requestAnimationFrame(frame);
    };

    const resize = () => {
      if (destroyed) return;
      const rect = el.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const width = Math.max(0, Math.round(rect.width));
      const height = Math.max(0, Math.round(rect.height));
      view.width = width;
      view.height = height;
      view.dpr = dpr;
      canvas.width = Math.max(1, Math.round(width * dpr));
      canvas.height = Math.max(1, Math.round(height * dpr));
      rebuild();
      render(performance.now());
      wake();
    };

    const locate = (e) => {
      const rect = el.getBoundingClientRect();
      return [e.clientX - rect.left, e.clientY - rect.top];
    };

    const onMove = (e) => {
      if (isReducedMotion() || document.hidden || !visible) return;
      const [x, y] = locate(e);
      const inside = x >= 0 && y >= 0 && x <= view.width && y <= view.height;
      const time = e.timeStamp || performance.now();
      if (inside && pointer.inside && pointer.time) {
        const elapsed = Math.max(4, time - pointer.time) / 1000;
        const vx = (x - pointer.x) / elapsed;
        const vy = (y - pointer.y) / elapsed;
        pointer.vx += (vx - pointer.vx) * 0.6;
        pointer.vy += (vy - pointer.vy) * 0.6;
      } else {
        pointer.vx = 0;
        pointer.vy = 0;
      }
      pointer.x = x;
      pointer.y = y;
      pointer.time = time;
      if (inside !== pointer.inside || inside) {
        pointer.inside = inside;
        wake();
      }
    };

    const onLeave = () => {
      pointer.inside = false;
      pointer.time = 0;
      wake();
    };

    const onOut = (e) => {
      if (!e.relatedTarget) onLeave();
    };

    const onDown = (e) => {
      if (isReducedMotion() || document.hidden || !visible) return;
      const [x, y] = locate(e);
      if (x < 0 || y < 0 || x > view.width || y > view.height) return;
      shocks.push({ x, y, start: performance.now() });
      if (shocks.length > 5) shocks.shift();
      wake();
    };

    const onVisibility = () => {
      if (document.hidden) {
        if (raf) {
          window.cancelAnimationFrame(raf);
          raf = 0;
        }
      } else {
        wake();
      }
    };

    window.addEventListener('pointermove', onMove, { passive: true });
    window.addEventListener('pointerdown', onDown, { passive: true });
    window.addEventListener('pointerout', onOut);
    window.addEventListener('blur', onLeave);
    document.addEventListener('visibilitychange', onVisibility);

    const resizeObserver = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(resize) : null;
    resizeObserver?.observe(el);

    const visObserver =
      typeof IntersectionObserver !== 'undefined'
        ? new IntersectionObserver(([entry]) => {
            visible = Boolean(entry && entry.isIntersecting);
            if (visible) wake();
            else if (raf) {
              window.cancelAnimationFrame(raf);
              raf = 0;
            }
          })
        : null;
    visObserver?.observe(el);

    resize();

    registerInstance(
      el,
      canvas,
      () => {
        destroyed = true;
        if (raf) window.cancelAnimationFrame(raf);
        raf = 0;
        resizeObserver?.disconnect();
        visObserver?.disconnect();
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerdown', onDown);
        window.removeEventListener('pointerout', onOut);
        window.removeEventListener('blur', onLeave);
        document.removeEventListener('visibilitychange', onVisibility);
        if (canvas.isConnected) canvas.remove();
      },
      () => {
        if (isReducedMotion()) {
          if (raf) {
            window.cancelAnimationFrame(raf);
            raf = 0;
          }
          offset.fill(0);
          velocity.fill(0);
          wave.fill(0);
          energy.fill(0);
          shocks.length = 0;
          render(performance.now());
        } else {
          wake();
        }
      }
    );
  }

  /* ========================================================================
     2. Noise — Broadsheet Grain & Newsprint Fiber ([data-rb-noise])
     ======================================================================== */
  const NOISE_TILE = 256;
  let cachedNoiseTile = null;

  function getNoiseTile() {
    if (cachedNoiseTile) return cachedNoiseTile;
    const tile = document.createElement('canvas');
    tile.width = NOISE_TILE;
    tile.height = NOISE_TILE;
    const ctx = tile.getContext('2d');
    if (!ctx) return null;
    const img = ctx.createImageData(NOISE_TILE, NOISE_TILE);
    const data = img.data;
    // Deterministic PRNG seeded identically to React Bits Noise.jsx
    let state = 1013904223 >>> 0;
    const nextRand = () => {
      state = (state + 0x6d2b79f5) | 0;
      let t = Math.imul(state ^ (state >>> 15), 1 | state);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    for (let i = 0; i < data.length; i += 4) {
      const n = nextRand() + nextRand() - 1; // -1..1 triangular distribution
      const dark = n < 0;
      data[i] = dark ? 18 : 252;
      data[i + 1] = dark ? 19 : 251;
      data[i + 2] = dark ? 22 : 247;
      data[i + 3] = Math.round(Math.min(1, Math.abs(n) * 1.15) * 255);
    }
    ctx.putImageData(img, 0, 0);
    cachedNoiseTile = tile;
    return tile;
  }

  function mountNoise(el) {
    ensurePositioned(el);
    const canvas = createCanvasLayer(el, 'noise', '1');
    const opacity = clamp(parseFloat(el.dataset.rbNoiseOpacity) || 0.055, 0.01, 0.45);
    const fps = clamp(parseFloat(el.dataset.rbNoiseFps) || 10, 1, 30);
    canvas.style.opacity = String(opacity);

    const ctx = canvas.getContext('2d');
    const tile = getNoiseTile();
    if (!ctx || !tile) return;

    let pattern = null;
    let width = 0;
    let height = 0;
    let dpr = 1;
    let visible = true;
    let raf = 0;
    let last = 0;
    let destroyed = false;

    const paint = (staticFrame) => {
      if (destroyed || width <= 0 || height <= 0) return;
      if (!pattern) pattern = ctx.createPattern(tile, 'repeat');
      if (!pattern) return;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);

      const ox = staticFrame ? 0 : Math.floor(Math.random() * NOISE_TILE);
      const oy = staticFrame ? 0 : Math.floor(Math.random() * NOISE_TILE);
      ctx.save();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.translate(-ox, -oy);
      ctx.fillStyle = pattern;
      ctx.fillRect(ox, oy, width + NOISE_TILE, height + NOISE_TILE);
      ctx.restore();

      // Subtle broadsheet paper specks
      if (!staticFrame) {
        ctx.save();
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        for (let i = 0; i < 6; i++) {
          const sx = Math.random() * width;
          const sy = Math.random() * height;
          const sr = 0.5 + Math.random() * 1.1;
          ctx.fillStyle = i % 3 === 0 ? 'rgba(252,251,247,0.55)' : 'rgba(18,19,22,0.35)';
          ctx.beginPath();
          ctx.arc(sx, sy, sr, 0, TAU);
          ctx.fill();
        }
        ctx.restore();
      }
    };

    const tick = (now) => {
      raf = 0;
      if (destroyed || !el.isConnected || !canvas.isConnected) {
        cleanupDisconnected();
        return;
      }
      if (document.hidden || !visible || isReducedMotion()) {
        if (isReducedMotion()) paint(true);
        return;
      }
      if (now - last >= 1000 / fps) {
        last = now;
        paint(false);
      }
      raf = window.requestAnimationFrame(tick);
    };

    const wake = () => {
      if (destroyed || raf || document.hidden || !visible) return;
      if (isReducedMotion()) {
        paint(true);
        return;
      }
      raf = window.requestAnimationFrame(tick);
    };

    const resize = () => {
      if (destroyed) return;
      const rect = el.getBoundingClientRect();
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      width = Math.max(0, Math.round(rect.width));
      height = Math.max(0, Math.round(rect.height));
      canvas.width = Math.max(1, Math.round(width * dpr));
      canvas.height = Math.max(1, Math.round(height * dpr));
      paint(isReducedMotion());
      wake();
    };

    const onVisibility = () => {
      if (document.hidden) {
        if (raf) {
          window.cancelAnimationFrame(raf);
          raf = 0;
        }
      } else {
        wake();
      }
    };

    document.addEventListener('visibilitychange', onVisibility);
    const resizeObserver = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(resize) : null;
    resizeObserver?.observe(el);

    const visObserver =
      typeof IntersectionObserver !== 'undefined'
        ? new IntersectionObserver(([entry]) => {
            visible = Boolean(entry && entry.isIntersecting);
            if (visible) wake();
            else if (raf) {
              window.cancelAnimationFrame(raf);
              raf = 0;
            }
          })
        : null;
    visObserver?.observe(el);

    resize();

    registerInstance(
      el,
      canvas,
      () => {
        destroyed = true;
        if (raf) window.cancelAnimationFrame(raf);
        raf = 0;
        resizeObserver?.disconnect();
        visObserver?.disconnect();
        document.removeEventListener('visibilitychange', onVisibility);
        if (canvas.isConnected) canvas.remove();
      },
      () => {
        if (isReducedMotion()) {
          if (raf) {
            window.cancelAnimationFrame(raf);
            raf = 0;
          }
          paint(true);
        } else {
          wake();
        }
      }
    );
  }

  /* ========================================================================
     3. MagnetLines — Magnetic Compass Field ([data-rb-magnet-lines])
     ======================================================================== */
  function mountMagnetLines(el) {
    ensurePositioned(el);
    const canvas = createCanvasLayer(el, 'magnet-lines', '0');
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const getOpts = () => ({
      rows: clamp(parseInt(el.dataset.rbRows, 10) || 8, 1, 60),
      cols: clamp(parseInt(el.dataset.rbCols, 10) || 12, 1, 80),
      color: parseColor(el.dataset.rbColor || 'rgba(18,19,22,0.14)', { r: 18, g: 19, b: 22, a: 0.14 }),
      accent: parseColor(el.dataset.rbAccentColor || '#C42B14', { r: 196, g: 43, b: 20, a: 1 }),
      mode: el.dataset.rbMode || 'attract',
      baseAngle: (-10 * Math.PI) / 180,
      radius: 220,
      stretch: 0.35,
      inertia: 0.35,
      bounce: 0.3,
    });

    let width = 0;
    let height = 0;
    let dpr = 1;
    let count = 0;
    let centers = new Float32Array(0);
    let angles = new Float32Array(0);
    let speeds = new Float32Array(0);
    let lineLen = 18;
    const pointer = { x: 0, y: 0, vx: 0, vy: 0, time: 0, seen: false, inside: false };
    const pulses = [];
    let clock = 0;
    let last = 0;
    let raf = 0;
    let visible = true;
    let destroyed = false;

    const rebuild = () => {
      const s = getOpts();
      if (width <= 0 || height <= 0) {
        count = 0;
        return;
      }
      const total = s.rows * s.cols;
      const cellW = width / s.cols;
      const cellH = height / s.rows;
      lineLen = clamp(Math.min(cellW, cellH) * 0.42, 10, 26);

      const nextCenters = new Float32Array(total * 2);
      const nextAngles = new Float32Array(total);
      const nextSpeeds = new Float32Array(total);
      for (let r = 0; r < s.rows; r++) {
        for (let c = 0; c < s.cols; c++) {
          const i = r * s.cols + c;
          nextCenters[i * 2] = (c + 0.5) * cellW;
          nextCenters[i * 2 + 1] = (r + 0.5) * cellH;
          nextAngles[i] = i < count ? angles[i] : s.baseAngle + Math.PI / 2;
          nextSpeeds[i] = i < count ? speeds[i] : 0;
        }
      }
      count = total;
      centers = nextCenters;
      angles = nextAngles;
      speeds = nextSpeeds;
    };

    const fieldAngle = (s, cx, cy, px, py) => {
      const dx = px - cx;
      const dy = py - cy;
      const toward = Math.atan2(dy, dx);
      if (s.mode === 'orbit') return toward + HALF_PI;
      if (s.mode === 'spiral') return toward + Math.PI / 4;
      return toward;
    };

    const draw = () => {
      if (destroyed || width <= 0 || height <= 0) return;
      const s = getOpts();
      const reduced = isReducedMotion();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      if (!count) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.lineCap = 'round';

      const accentAlphaMax = Math.max(s.color.a, 0.45);
      const restAngle = s.baseAngle + Math.PI / 2;

      for (let i = 0; i < count; i++) {
        const cx = centers[i * 2];
        const cy = centers[i * 2 + 1];
        let angle = reduced || !pointer.seen ? restAngle : angles[i];
        let emphasis = 0;
        let flash = 0;

        if (!reduced && pointer.seen) {
          const near = Math.hypot(pointer.x - cx, pointer.y - cy);
          emphasis = Math.exp(-(near * near) / (s.radius * s.radius));
          for (const pulse of pulses) {
            const travelled = (clock - pulse.start) * 520;
            const gap = Math.hypot(cx - pulse.x, cy - pulse.y);
            const local = (travelled - gap) / (520 * 0.34);
            if (local > 0 && local < 1) angle += smootherstep(local) * Math.PI;
            const band = (travelled - gap - 520 * 0.17) / 60;
            flash += Math.exp(-band * band) * Math.max(0, 1 - (clock - pulse.start) / pulse.life);
          }
        }

        const mixT = clamp(emphasis * 0.85 + flash * 0.8, 0, 1);
        const r = lerp(s.color.r, s.accent.r, mixT);
        const g = lerp(s.color.g, s.accent.g, mixT);
        const b = lerp(s.color.b, s.accent.b, mixT);
        const a = lerp(s.color.a, accentAlphaMax, mixT);
        const half = (lineLen * (1 + s.stretch * emphasis)) * 0.5;
        const dx = Math.cos(angle) * half;
        const dy = Math.sin(angle) * half;

        ctx.strokeStyle = rgbaStr(r, g, b, a);
        ctx.lineWidth = 1.75 + emphasis * 0.65;
        ctx.beginPath();
        ctx.moveTo(cx - dx, cy - dy);
        ctx.lineTo(cx + dx, cy + dy);
        ctx.stroke();
      }
    };

    const frame = (now) => {
      raf = 0;
      if (destroyed || !el.isConnected || !canvas.isConnected) {
        cleanupDisconnected();
        return;
      }
      if (document.hidden || !visible || isReducedMotion()) {
        if (isReducedMotion()) draw();
        return;
      }

      const s = getOpts();
      const dt = clamp((now - last) / 1000 || 0, 0, 0.05);
      last = now;
      clock += dt;

      for (let i = pulses.length - 1; i >= 0; i--) {
        if (clock - pulses[i].start > pulses[i].life) pulses.splice(i, 1);
      }

      const stiffness = Math.pow(6 + 42 * Math.pow(1 - s.inertia, 2), 2);
      const damping = 2 * Math.sqrt(stiffness) * (1 - 0.75 * s.bounce);
      const steps = Math.max(1, Math.ceil(dt / (1 / 180)));
      const h = dt / steps;
      const period = Math.PI;
      const restAngle = s.baseAngle + Math.PI / 2;
      let moving = false;

      for (let i = 0; i < count; i++) {
        const cx = centers[i * 2];
        const cy = centers[i * 2 + 1];
        const goal = pointer.seen ? fieldAngle(s, cx, cy, pointer.x, pointer.y) : restAngle;
        let a = angles[i];
        let v = speeds[i];
        for (let stepIdx = 0; stepIdx < steps; stepIdx++) {
          v += (stiffness * wrapAngle(goal - a, period) - damping * v) * h;
          a += v * h;
        }
        if (Math.abs(v) < 0.002 && Math.abs(wrapAngle(goal - a, period)) < 0.0005) {
          a += wrapAngle(goal - a, period);
          v = 0;
        } else {
          moving = true;
        }
        if (a > 40 || a < -40) a = wrapAngle(a, TAU);
        angles[i] = a;
        speeds[i] = v;
      }

      draw();
      if (moving || pulses.length > 0) {
        raf = window.requestAnimationFrame(frame);
      }
    };

    const wake = () => {
      if (destroyed || raf || document.hidden || !visible) return;
      if (isReducedMotion()) {
        draw();
        return;
      }
      last = performance.now();
      raf = window.requestAnimationFrame(frame);
    };

    const resize = () => {
      if (destroyed) return;
      const rect = el.getBoundingClientRect();
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      width = Math.max(0, Math.round(rect.width));
      height = Math.max(0, Math.round(rect.height));
      canvas.width = Math.max(1, Math.round(width * dpr));
      canvas.height = Math.max(1, Math.round(height * dpr));
      rebuild();
      draw();
      if (pointer.seen && !isReducedMotion()) wake();
    };

    const onPointerMove = (e) => {
      if (isReducedMotion() || document.hidden || !visible) return;
      const rect = el.getBoundingClientRect();
      pointer.x = e.clientX - rect.left;
      pointer.y = e.clientY - rect.top;
      pointer.seen = true;
      pointer.inside =
        e.clientX >= rect.left && e.clientX <= rect.right && e.clientY >= rect.top && e.clientY <= rect.bottom;
      wake();
    };

    const onPointerDown = (e) => {
      if (isReducedMotion() || document.hidden || !visible) return;
      const rect = el.getBoundingClientRect();
      const px = e.clientX - rect.left;
      const py = e.clientY - rect.top;
      if (px < 0 || py < 0 || px > width || py > height) return;
      pointer.x = px;
      pointer.y = py;
      pointer.seen = true;
      const farthest = Math.hypot(Math.max(px, width - px), Math.max(py, height - py));
      pulses.push({ x: px, y: py, start: clock, life: Math.min(4, farthest / 520 + 0.45) });
      if (pulses.length > 5) pulses.shift();
      wake();
    };

    const onVisibility = () => {
      if (document.hidden) {
        if (raf) {
          window.cancelAnimationFrame(raf);
          raf = 0;
        }
      } else if (pointer.seen || pulses.length > 0) {
        wake();
      }
    };

    window.addEventListener('pointermove', onPointerMove, { passive: true });
    window.addEventListener('pointerdown', onPointerDown, { passive: true });
    document.addEventListener('visibilitychange', onVisibility);

    const resizeObserver = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(resize) : null;
    resizeObserver?.observe(el);

    const visObserver =
      typeof IntersectionObserver !== 'undefined'
        ? new IntersectionObserver(([entry]) => {
            visible = Boolean(entry && entry.isIntersecting);
            if (visible && (pointer.seen || pulses.length > 0)) wake();
            else if (!visible && raf) {
              window.cancelAnimationFrame(raf);
              raf = 0;
            }
          })
        : null;
    visObserver?.observe(el);

    resize();

    registerInstance(
      el,
      canvas,
      () => {
        destroyed = true;
        if (raf) window.cancelAnimationFrame(raf);
        raf = 0;
        resizeObserver?.disconnect();
        visObserver?.disconnect();
        window.removeEventListener('pointermove', onPointerMove);
        window.removeEventListener('pointerdown', onPointerDown);
        document.removeEventListener('visibilitychange', onVisibility);
        if (canvas.isConnected) canvas.remove();
      },
      () => {
        if (isReducedMotion()) {
          if (raf) {
            window.cancelAnimationFrame(raf);
            raf = 0;
          }
          pulses.length = 0;
          draw();
        } else if (pointer.seen) {
          wake();
        }
      }
    );
  }

  /* ========================================================================
     4. Waves — Perlin Contour Wave Backdrop ([data-rb-waves])
     ======================================================================== */
  const WAVE_GRADIENTS = [
    [1, 1], [-1, 1], [1, -1], [-1, -1],
    [1, 0], [-1, 0], [1, 0], [-1, 0],
    [0, 1], [0, -1], [0, 1], [0, -1],
  ];

  function waveGrad(ix, iy) {
    let qx = (ix + 65536) >>> 0;
    let qy = (iy + 65536) >>> 0;
    qx = Math.imul(1103515245, ((qx >>> 1) ^ qy) >>> 0) >>> 0;
    qy = Math.imul(1103515245, ((qy >>> 1) ^ qx) >>> 0) >>> 0;
    const n = Math.imul(1103515245, (qx ^ (qy >>> 3)) >>> 0) >>> 0;
    return WAVE_GRADIENTS[((n >>> 16) % 12 + 12) % 12];
  }

  function waveEase(t) {
    return t * t * t * (t * (t * 6 - 15) + 10);
  }

  function perlin2d(px, py) {
    const ix = Math.floor(px);
    const iy = Math.floor(py);
    const fx = px - ix;
    const fy = py - iy;
    const g00 = waveGrad(ix, iy);
    const g10 = waveGrad(ix + 1, iy);
    const g01 = waveGrad(ix, iy + 1);
    const g11 = waveGrad(ix + 1, iy + 1);
    const n00 = g00[0] * fx + g00[1] * fy;
    const n10 = g10[0] * (fx - 1) + g10[1] * fy;
    const n01 = g01[0] * fx + g01[1] * (fy - 1);
    const n11 = g11[0] * (fx - 1) + g11[1] * (fy - 1);
    const ux = waveEase(fx);
    const uy = waveEase(fy);
    return lerp(lerp(n00, n10, ux), lerp(n01, n11, ux), uy);
  }

  const WAVE_PRESETS = {
    focus: {
      color: { r: 196, g: 43, b: 20, a: 0.45 }, // Vermilion
      accent: { r: 242, g: 183, b: 5 },         // Cadmium highlight
      speed: 1.25,
      amplitude: 26,
      lineWidth: 1.5,
    },
    break: {
      color: { r: 15, g: 76, b: 129, a: 0.40 }, // Blueprint
      accent: { r: 18, g: 19, b: 22 },          // Carbon accent
      speed: 0.65,
      amplitude: 18,
      lineWidth: 1.35,
    },
    paused: {
      color: { r: 71, g: 74, b: 82, a: 0.24 },  // Graphite
      accent: { r: 71, g: 74, b: 82 },
      speed: 0.08,
      amplitude: 14,
      lineWidth: 1.15,
    },
  };

  function mountWaves(el) {
    ensurePositioned(el);
    const canvas = createCanvasLayer(el, 'waves', '0');
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const readState = () => {
      const s = String(el.getAttribute('data-rb-wave-state') || 'paused').toLowerCase();
      return WAVE_PRESETS[s] ? s : 'paused';
    };

    let targetKey = readState();
    const initP = WAVE_PRESETS[targetKey];
    const current = {
      r: initP.color.r,
      g: initP.color.g,
      b: initP.color.b,
      a: initP.color.a,
      ar: initP.accent.r,
      ag: initP.accent.g,
      ab: initP.accent.b,
      speed: initP.speed,
      amplitude: initP.amplitude,
      lineWidth: initP.lineWidth,
    };

    let width = 0;
    let height = 0;
    let dpr = 1;
    let flow = 0;
    let raf = 0;
    let last = 0;
    let visible = true;
    let destroyed = false;
    const pointer = { x: -9999, y: -9999, inside: false, energy: 0 };

    const draw = () => {
      if (destroyed || width <= 0 || height <= 0) return;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      const spacing = 16;
      const stepX = 12;
      const margin = 40;
      const lineCount = Math.ceil((height + margin * 2) / spacing);
      const baseStroke = rgbaStr(current.r, current.g, current.b, current.a);
      ctx.lineWidth = current.lineWidth;

      for (let i = 0; i <= lineCount; i++) {
        const baseY = -margin + i * spacing;
        const rowAlpha = current.a * (0.72 + 0.28 * Math.sin(i * 0.55));
        ctx.strokeStyle =
          pointer.energy > 0.05
            ? rgbaStr(
                lerp(current.r, current.ar, 0.25 * pointer.energy),
                lerp(current.g, current.ag, 0.25 * pointer.energy),
                lerp(current.b, current.ab, 0.25 * pointer.energy),
                rowAlpha
              )
            : baseStroke;
        ctx.beginPath();

        for (let x = -margin; x <= width + margin; x += stepX) {
          const n = perlin2d(x * 0.0028 + flow * 0.14, baseY * 0.0024 + flow * 0.045);
          const turn = n * 9.5;
          let py = baseY + Math.sin(turn) * current.amplitude * 0.72;
          let px = x + Math.cos(turn) * current.amplitude * 0.35;

          if (pointer.energy > 0.01) {
            const dx = px - pointer.x;
            const dy = py - pointer.y;
            const dist = Math.hypot(dx, dy);
            if (dist < 140 && dist > 0.5) {
              const push = smootherstep(1 - dist / 140) * 18 * pointer.energy;
              px += (dx / dist) * push * 0.45;
              py += (dy / dist) * push;
            }
          }

          if (x === -margin) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.stroke();
      }
    };

    const frame = (now) => {
      raf = 0;
      if (destroyed || !el.isConnected || !canvas.isConnected) {
        cleanupDisconnected();
        return;
      }
      if (document.hidden || !visible || isReducedMotion()) {
        if (isReducedMotion()) draw();
        return;
      }

      const dt = last ? clamp((now - last) / 1000, 0.001, 0.05) : 1 / 60;
      last = now;

      const target = WAVE_PRESETS[targetKey] || WAVE_PRESETS.paused;
      const blend = 1 - Math.exp(-dt * 5.5);
      current.r = lerp(current.r, target.color.r, blend);
      current.g = lerp(current.g, target.color.g, blend);
      current.b = lerp(current.b, target.color.b, blend);
      current.a = lerp(current.a, target.color.a, blend);
      current.ar = lerp(current.ar, target.accent.r, blend);
      current.ag = lerp(current.ag, target.accent.g, blend);
      current.ab = lerp(current.ab, target.accent.b, blend);
      current.speed = lerp(current.speed, target.speed, blend);
      current.amplitude = lerp(current.amplitude, target.amplitude, blend);
      current.lineWidth = lerp(current.lineWidth, target.lineWidth, blend);

      pointer.energy = lerp(pointer.energy, pointer.inside ? 1 : 0, 1 - Math.exp(-dt * 4));
      flow += dt * current.speed;

      draw();
      raf = window.requestAnimationFrame(frame);
    };

    const wake = () => {
      if (destroyed || raf || document.hidden || !visible) return;
      if (isReducedMotion()) {
        const target = WAVE_PRESETS[targetKey] || WAVE_PRESETS.paused;
        current.r = target.color.r;
        current.g = target.color.g;
        current.b = target.color.b;
        current.a = target.color.a;
        current.amplitude = target.amplitude;
        current.lineWidth = target.lineWidth;
        draw();
        return;
      }
      last = performance.now();
      raf = window.requestAnimationFrame(frame);
    };

    const resize = () => {
      if (destroyed) return;
      const rect = el.getBoundingClientRect();
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      width = Math.max(0, Math.round(rect.width));
      height = Math.max(0, Math.round(rect.height));
      canvas.width = Math.max(1, Math.round(width * dpr));
      canvas.height = Math.max(1, Math.round(height * dpr));
      draw();
      wake();
    };

    const onPointerMove = (e) => {
      if (isReducedMotion() || document.hidden || !visible) return;
      const rect = el.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;
      pointer.inside = x >= 0 && y >= 0 && x <= rect.width && y <= rect.height;
      if (pointer.inside) {
        pointer.x = x;
        pointer.y = y;
      }
    };

    const onVisibility = () => {
      if (document.hidden) {
        if (raf) {
          window.cancelAnimationFrame(raf);
          raf = 0;
        }
      } else {
        last = 0;
        wake();
      }
    };

    const attrObserver = new MutationObserver(() => {
      const nextKey = readState();
      if (nextKey !== targetKey) {
        targetKey = nextKey;
        if (isReducedMotion()) {
          const target = WAVE_PRESETS[targetKey] || WAVE_PRESETS.paused;
          current.r = target.color.r;
          current.g = target.color.g;
          current.b = target.color.b;
          current.a = target.color.a;
          current.amplitude = target.amplitude;
          current.lineWidth = target.lineWidth;
          draw();
        } else {
          wake();
        }
      }
    });
    attrObserver.observe(el, { attributes: true, attributeFilter: ['data-rb-wave-state'] });

    window.addEventListener('pointermove', onPointerMove, { passive: true });
    document.addEventListener('visibilitychange', onVisibility);

    const resizeObserver = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(resize) : null;
    resizeObserver?.observe(el);

    const visObserver =
      typeof IntersectionObserver !== 'undefined'
        ? new IntersectionObserver(([entry]) => {
            visible = Boolean(entry && entry.isIntersecting);
            if (visible) {
              last = 0;
              wake();
            } else if (raf) {
              window.cancelAnimationFrame(raf);
              raf = 0;
            }
          })
        : null;
    visObserver?.observe(el);

    resize();

    registerInstance(
      el,
      canvas,
      () => {
        destroyed = true;
        if (raf) window.cancelAnimationFrame(raf);
        raf = 0;
        attrObserver.disconnect();
        resizeObserver?.disconnect();
        visObserver?.disconnect();
        window.removeEventListener('pointermove', onPointerMove);
        document.removeEventListener('visibilitychange', onVisibility);
        if (canvas.isConnected) canvas.remove();
      },
      () => {
        if (isReducedMotion()) {
          if (raf) {
            window.cancelAnimationFrame(raf);
            raf = 0;
          }
          draw();
        } else {
          wake();
        }
      }
    );
  }

  /* ========================================================================
     5. ElectricBorder — High-Voltage Perimeter ([data-rb-electric-border])
     ======================================================================== */
  function hashFloat(n, seed) {
    let x = ((Math.imul(n, 0x8da6b343) ^ Math.imul(seed, 0xcb1ab31f)) + 0x9e3779b9) | 0;
    x = Math.imul(x ^ (x >>> 16), 0x7feb352d);
    x = Math.imul(x ^ (x >>> 15), 0x846ca68b);
    x ^= x >>> 16;
    return ((x >>> 0) / 4294967296) * 2 - 1;
  }

  function wobble1D(p, seed) {
    const i = Math.floor(p);
    const f = p - i;
    const u = f * f * f * (f * (f * 6 - 15) + 10);
    return lerp(hashFloat(i, seed), hashFloat(i + 1, seed), u);
  }

  function rectPoint(x0, y0, w, h, r, s) {
    const topLen = Math.max(0, w - 2 * r);
    const sideLen = Math.max(0, h - 2 * r);
    const arcLen = HALF_PI * r;
    const perim = 2 * topLen + 2 * sideLen + 4 * arcLen;
    if (perim <= 0) return { x: x0, y: y0, nx: 0, ny: -1 };
    let u = ((s % perim) + perim) % perim;

    if (u < topLen) {
      return { x: x0 + r + u, y: y0, nx: 0, ny: -1 };
    }
    u -= topLen;
    if (u < arcLen) {
      const a = r > 0 ? u / r : 0;
      return { x: x0 + w - r + Math.sin(a) * r, y: y0 + r - Math.cos(a) * r, nx: Math.sin(a), ny: -Math.cos(a) };
    }
    u -= arcLen;
    if (u < sideLen) {
      return { x: x0 + w, y: y0 + r + u, nx: 1, ny: 0 };
    }
    u -= sideLen;
    if (u < arcLen) {
      const a = r > 0 ? u / r : 0;
      return { x: x0 + w - r + Math.cos(a) * r, y: y0 + h - r + Math.sin(a) * r, nx: Math.cos(a), ny: Math.sin(a) };
    }
    u -= arcLen;
    if (u < topLen) {
      return { x: x0 + w - r - u, y: y0 + h, nx: 0, ny: 1 };
    }
    u -= topLen;
    if (u < arcLen) {
      const a = r > 0 ? u / r : 0;
      return { x: x0 + r - Math.sin(a) * r, y: y0 + h - r + Math.cos(a) * r, nx: -Math.sin(a), ny: Math.cos(a) };
    }
    u -= arcLen;
    if (u < sideLen) {
      return { x: x0, y: y0 + h - r - u, nx: -1, ny: 0 };
    }
    u -= sideLen;
    const a = r > 0 ? u / r : 0;
    return { x: x0 + r - Math.cos(a) * r, y: y0 + r - Math.sin(a) * r, nx: -Math.cos(a), ny: -Math.sin(a) };
  }

  function mountElectricBorder(el) {
    ensurePositioned(el);
    const canvas = document.createElement('canvas');
    canvas.className = 'rb-electric-canvas';
    canvas.dataset.rbLayer = 'electric-border';
    canvas.setAttribute('aria-hidden', 'true');
    Object.assign(canvas.style, {
      position: 'absolute',
      display: 'block',
      pointerEvents: 'none',
      zIndex: '20',
    });
    el.appendChild(canvas);
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const readConfig = () => ({
      active: el.getAttribute('data-rb-electric-active') !== 'false',
      color: parseColor(el.getAttribute('data-rb-electric-color') || '#C42B14', { r: 196, g: 43, b: 20, a: 1 }),
    });

    let cfg = readConfig();
    let width = 0;
    let height = 0;
    let dpr = 1;
    let margin = 10;
    let radius = 0;
    let visible = true;
    let raf = 0;
    let last = 0;
    let time = Math.random() * 50;
    let power = cfg.active ? 1 : 0;
    let reveal = cfg.active ? 1 : 0;
    let wasActive = cfg.active;
    let destroyed = false;
    const arcs = [];

    const layoutCanvas = () => {
      const cs = window.getComputedStyle(el);
      const clipped = cs.overflow === 'hidden' || cs.overflowX === 'hidden' || cs.overflowY === 'hidden';
      const rect = el.getBoundingClientRect();
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      const borderTop = parseFloat(cs.borderTopWidth) || 0;
      const borderLeft = parseFloat(cs.borderLeftWidth) || 0;

      if (clipped) {
        margin = 0;
        width = Math.max(0, Math.round(el.clientWidth || rect.width));
        height = Math.max(0, Math.round(el.clientHeight || rect.height));
        radius = clamp(parseFloat(cs.borderRadius) || 0, 0, Math.min(width, height) * 0.45);
        Object.assign(canvas.style, { inset: '0', top: '0', left: '0', width: '100%', height: '100%' });
      } else {
        margin = 10;
        width = Math.max(0, Math.round(rect.width));
        height = Math.max(0, Math.round(rect.height));
        radius = clamp(parseFloat(cs.borderRadius) || 0, 0, Math.min(width, height) * 0.45);
        Object.assign(canvas.style, {
          inset: 'auto',
          top: `-${margin + borderTop}px`,
          left: `-${margin + borderLeft}px`,
          width: `${width + margin * 2}px`,
          height: `${height + margin * 2}px`,
        });
      }
      canvas.width = Math.max(1, Math.round((width + margin * 2) * dpr));
      canvas.height = Math.max(1, Math.round((height + margin * 2) * dpr));
    };

    const drawStaticReduced = () => {
      if (destroyed || width <= 0 || height <= 0) return;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      if (!cfg.active) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const inset = margin === 0 ? 4 : margin;
      const bw = Math.max(2, width - (margin === 0 ? 8 : 0));
      const bh = Math.max(2, height - (margin === 0 ? 8 : 0));
      const c = cfg.color;
      ctx.strokeStyle = rgbaStr(c.r, c.g, c.b, 0.85);
      ctx.lineWidth = 2;
      ctx.strokeRect(inset, inset, bw, bh);
      ctx.strokeStyle = rgbaStr(242, 183, 5, 0.55);
      ctx.lineWidth = 1;
      ctx.strokeRect(inset + 2, inset + 2, Math.max(1, bw - 4), Math.max(1, bh - 4));
    };

    const drawFrame = () => {
      if (destroyed || width <= 0 || height <= 0) return;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      if (power <= 0.004 && arcs.length === 0) return;

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      const inset = margin === 0 ? 4.5 : margin;
      const bw = Math.max(4, width - (margin === 0 ? 9 : 0));
      const bh = Math.max(4, height - (margin === 0 ? 9 : 0));
      const r = clamp(radius - (margin === 0 ? 2 : 0), 0, Math.min(bw, bh) * 0.45);
      const perim = 2 * Math.max(0, bw - 2 * r) + 2 * Math.max(0, bh - 2 * r) + 4 * HALF_PI * r;
      if (perim <= 0) return;

      const c = cfg.color;
      const coreR = Math.round(lerp(c.r, 242, 0.55));
      const coreG = Math.round(lerp(c.g, 183, 0.55));
      const coreB = Math.round(lerp(c.b, 5, 0.45));
      const pSmooth = power * power * (3 - 2 * power);
      const samples = clamp(Math.ceil(perim / 7), 48, 360);
      const stepS = perim / samples;
      const maxRevealS = perim * reveal;

      const traceStrand = (seed, amp, speedMul, lineWidth, strokeStyle) => {
        ctx.strokeStyle = strokeStyle;
        ctx.lineWidth = lineWidth;
        ctx.beginPath();
        let started = false;
        for (let i = 0; i <= samples; i++) {
          const s = (i % samples) * stepS;
          const distFromOrigin = Math.min(i * stepS, perim - i * stepS);
          if (reveal < 0.99 && distFromOrigin > maxRevealS * 0.5 + 12) {
            started = false;
            continue;
          }
          const pt = rectPoint(inset, inset, bw, bh, r, s);
          const n1 = wobble1D(s * 0.032 + time * 1.9 * speedMul, seed);
          const n2 = wobble1D(s * 0.11 - time * 3.7 * speedMul, seed + 17);
          const disp = (n1 * 0.65 + n2 * 0.35) * amp * pSmooth;
          const px = pt.x + pt.nx * disp;
          const py = pt.y + pt.ny * disp;
          if (!started) {
            ctx.moveTo(px, py);
            started = true;
          } else {
            ctx.lineTo(px, py);
          }
        }
        if (reveal >= 0.99) ctx.closePath();
        ctx.stroke();
      };

      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      // 1. Soft high-voltage outer glow
      traceStrand(3, 3.2, 1.0, 5.2, rgbaStr(c.r, c.g, c.b, 0.22 * pSmooth));
      // 2. Primary electric strand
      traceStrand(7, 3.8, 1.15, 1.9, rgbaStr(c.r, c.g, c.b, 0.92 * pSmooth));
      // 3. Secondary crackle core
      traceStrand(19, 4.6, 1.55, 1.15, rgbaStr(coreR, coreG, coreB, 0.72 * pSmooth));

      // Leaping micro-arcs along perimeter
      for (const arc of arcs) {
        const lifeT = clamp((time - arc.born) / arc.life, 0, 1);
        const fade = Math.sin(Math.PI * lifeT) * pSmooth;
        if (fade <= 0.01) continue;
        ctx.strokeStyle = rgbaStr(c.r, c.g, c.b, 0.85 * fade);
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        const segs = 7;
        for (let k = 0; k <= segs; k++) {
          const u = k / segs;
          const pt = rectPoint(inset, inset, bw, bh, r, arc.from + arc.span * u);
          const taper = Math.sin(Math.PI * u);
          const jag = wobble1D(u * 5 + arc.seed + time * 6, 41) * arc.bow * taper;
          const px = pt.x + pt.nx * jag;
          const py = pt.y + pt.ny * jag;
          if (k === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.stroke();
      }
    };

    const frame = (now) => {
      raf = 0;
      if (destroyed || !el.isConnected || !canvas.isConnected) {
        cleanupDisconnected();
        return;
      }
      if (document.hidden || !visible || isReducedMotion()) {
        if (isReducedMotion()) drawStaticReduced();
        return;
      }

      const dt = last ? clamp((now - last) / 1000, 0.001, 0.05) : 1 / 60;
      last = now;
      time += dt * 1.4;

      if (cfg.active && !wasActive) reveal = 0;
      wasActive = cfg.active;

      power += ((cfg.active ? 1 : 0) - power) * (1 - Math.exp(-dt / (cfg.active ? 0.22 : 0.32)));
      if (cfg.active) reveal = Math.min(1, reveal + dt / 0.55);

      for (let i = arcs.length - 1; i >= 0; i--) {
        if (time - arcs[i].born > arcs[i].life) arcs.splice(i, 1);
      }
      if (cfg.active && reveal >= 0.9 && arcs.length < 3 && Math.random() < dt * 2.4) {
        const perim = Math.max(40, (width + height) * 2);
        arcs.push({
          from: Math.random() * perim,
          span: 45 + Math.random() * 85,
          bow: (Math.random() < 0.5 ? -1 : 1) * (4 + Math.random() * 5),
          seed: Math.random() * 50,
          born: time,
          life: 0.25 + Math.random() * 0.35,
        });
      }

      drawFrame();
      if (cfg.active || power > 0.005 || arcs.length > 0) {
        raf = window.requestAnimationFrame(frame);
      } else {
        power = 0;
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.clearRect(0, 0, canvas.width, canvas.height);
      }
    };

    const wake = () => {
      if (destroyed || raf || document.hidden || !visible) return;
      if (isReducedMotion()) {
        drawStaticReduced();
        return;
      }
      if (!cfg.active && power <= 0.005 && arcs.length === 0) return;
      last = performance.now();
      raf = window.requestAnimationFrame(frame);
    };

    const resize = () => {
      if (destroyed) return;
      layoutCanvas();
      if (isReducedMotion()) drawStaticReduced();
      else {
        drawFrame();
        wake();
      }
    };

    const attrObserver = new MutationObserver(() => {
      cfg = readConfig();
      if (isReducedMotion()) {
        drawStaticReduced();
      } else {
        if (cfg.active) {
          wake();
        } else {
          // Wake briefly to fade out smoothly if currently lit
          if (power > 0.005) wake();
        }
      }
    });
    attrObserver.observe(el, {
      attributes: true,
      attributeFilter: ['data-rb-electric-active', 'data-rb-electric-color'],
    });

    const onVisibility = () => {
      if (document.hidden) {
        if (raf) {
          window.cancelAnimationFrame(raf);
          raf = 0;
        }
      } else {
        last = 0;
        wake();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);

    const resizeObserver = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(resize) : null;
    resizeObserver?.observe(el);

    const visObserver =
      typeof IntersectionObserver !== 'undefined'
        ? new IntersectionObserver(([entry]) => {
            visible = Boolean(entry && entry.isIntersecting);
            if (visible) {
              last = 0;
              wake();
            } else if (raf) {
              window.cancelAnimationFrame(raf);
              raf = 0;
            }
          })
        : null;
    visObserver?.observe(el);

    resize();

    registerInstance(
      el,
      canvas,
      () => {
        destroyed = true;
        if (raf) window.cancelAnimationFrame(raf);
        raf = 0;
        attrObserver.disconnect();
        resizeObserver?.disconnect();
        visObserver?.disconnect();
        document.removeEventListener('visibilitychange', onVisibility);
        if (canvas.isConnected) canvas.remove();
      },
      () => {
        if (isReducedMotion()) {
          if (raf) {
            window.cancelAnimationFrame(raf);
            raf = 0;
          }
          arcs.length = 0;
          drawStaticReduced();
        } else {
          wake();
        }
      }
    );
  }

  /* ========================================================================
     Mount & ATRBits Core Handshake (order-independent + HTMX-idempotent)
     ======================================================================== */
  function mountMatching(scope, selector, handler, flagKey, layerName) {
    const targets = [];
    if (scope instanceof Element && scope.matches(selector)) {
      targets.push(scope);
    }
    scope.querySelectorAll?.(selector).forEach((el) => targets.push(el));

    for (const el of targets) {
      const existingLayer = el.querySelector(`:scope > [data-rb-layer="${layerName}"]`);
      if (el.dataset[flagKey] === '1' && existingLayer) continue;
      if (el.dataset[flagKey] === '1' && !existingLayer) {
        cleanupDisconnected();
      }
      el.dataset[flagKey] = '1';
      el.dataset.rbBgMounted = '1';
      handler(el);
    }
  }

  function mountBg(root = document) {
    cleanupDisconnected();
    const scope = root && root.nodeType === 1 ? root : document;
    mountMatching(scope, '[data-rb-dotgrid]', mountDotGrid, 'rbDotgridMounted', 'dotgrid');
    mountMatching(scope, '[data-rb-noise]', mountNoise, 'rbNoiseMounted', 'noise');
    mountMatching(scope, '[data-rb-magnet-lines]', mountMagnetLines, 'rbMagnetLinesMounted', 'magnet-lines');
    mountMatching(scope, '[data-rb-waves]', mountWaves, 'rbWavesMounted', 'waves');
    mountMatching(scope, '[data-rb-electric-border]', mountElectricBorder, 'rbElectricMounted', 'electric-border');
  }

  if (motionQuery) {
    const handleMotionChange = () => {
      for (const inst of instances) {
        inst.onMotionChange?.();
      }
    };
    if (typeof motionQuery.addEventListener === 'function') {
      motionQuery.addEventListener('change', handleMotionChange);
    } else if (typeof motionQuery.addListener === 'function') {
      motionQuery.addListener(handleMotionChange);
    }
  }

  // Register via window.ATRBits if core loaded first, AND queue for core if bg loaded first
  if (window.ATRBits && typeof window.ATRBits.register === 'function') {
    window.ATRBits.register('bg', mountBg);
  }
  window.__ATRBitsBgMount = window.__ATRBitsBgMount || [];
  if (!window.__ATRBitsBgMount.includes(mountBg)) {
    window.__ATRBitsBgMount.push(mountBg);
  }

  // Idempotent self-mount lifecycle (DOMContentLoaded + HTMX swaps + remindersChanged)
  const boot = () => mountBg(document);
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot, { once: true });
  } else {
    boot();
  }

  document.addEventListener('htmx:afterSwap', (evt) => {
    mountBg(evt.detail?.target || document);
  });
  document.addEventListener('htmx:afterSettle', (evt) => {
    mountBg(evt.detail?.target || document);
  });
  document.addEventListener('htmx:beforeCleanupElement', (evt) => {
    const target = evt.detail?.elt || evt.target;
    if (!target) return;
    for (const inst of instances) {
      if (target === inst.el || (target.contains && target.contains(inst.el))) {
        inst.destroy();
        instances.delete(inst);
      }
    }
  });
  document.addEventListener('remindersChanged', () => mountBg(document));
})();
