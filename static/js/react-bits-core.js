(() => {
  'use strict';

  if (window.__ATRBitsCoreInitialized && window.ATRBits) {
    window.ATRBits.mount(document);
    return;
  }

  const ATR_COLORS = ['#C42B14', '#F2B705', '#0F4C81', '#121316'];
  const DECRYPT_GLYPHS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789/#+*';
  const mountedFeatures = new WeakMap();
  const plugins = new Map();
  const executedQueueItems = new WeakSet();

  const clamp = (val, min, max) => Math.min(max, Math.max(min, val));
  const reducedMotion = () =>
    Boolean(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);

  const isCoarsePointer = () =>
    Boolean(window.matchMedia && window.matchMedia('(hover: none) and (pointer: coarse)').matches);

  const findAll = (root, selector) => {
    const out = [];
    if (!root) return out;
    if (root.nodeType === 1 && root.matches(selector)) out.push(root);
    if (typeof root.querySelectorAll === 'function') {
      out.push(...root.querySelectorAll(selector));
    }
    return out;
  };

  const claimFeature = (el, feature) => {
    if (!el || el.nodeType !== 1) return false;
    let set = mountedFeatures.get(el);
    if (!set) {
      set = new Set();
      mountedFeatures.set(el, set);
    }
    if (set.has(feature)) return false;
    set.add(feature);
    el.setAttribute('data-rb-mounted', '1');
    return true;
  };

  const isHiddenByLayout = (el) => {
    if (!el || !el.isConnected) return true;
    const closedDetails = el.closest('details:not([open])');
    if (closedDetails && !el.closest('summary')) return true;
    if (typeof el.checkVisibility === 'function' && !el.checkVisibility()) return true;
    const rect = el.getBoundingClientRect();
    return rect.width === 0 && rect.height === 0;
  };

  const isAboveFold = (el) => {
    const rect = el.getBoundingClientRect();
    const vh = window.innerHeight || document.documentElement.clientHeight || 900;
    return rect.top < vh * 1.02 && rect.bottom > -20;
  };

  /* ========================================================================
     1. Global ClickSpark Canvas (Animations/ClickSpark)
     ======================================================================== */
  const clickSpark = (() => {
    let canvas = null;
    let ctx = null;
    let raf = 0;
    let dpr = 1;
    let width = 0;
    let height = 0;
    let bound = false;
    const bursts = [];
    const MAX_BURSTS = 28;
    let lastPress = { time: -1e9, x: 0, y: 0 };

    const ensureCanvas = () => {
      if (canvas && canvas.isConnected) return canvas;
      if (!document.body) return null;
      canvas = document.getElementById('atr-click-spark-canvas');
      if (!canvas) {
        canvas = document.createElement('canvas');
        canvas.id = 'atr-click-spark-canvas';
        canvas.setAttribute('data-rb-click-spark', '1');
        canvas.setAttribute('aria-hidden', 'true');
        Object.assign(canvas.style, {
          position: 'fixed',
          inset: '0',
          width: '100%',
          height: '100%',
          pointerEvents: 'none',
          zIndex: '9999',
        });
        document.body.appendChild(canvas);
      }
      ctx = canvas.getContext('2d');
      resize();
      return canvas;
    };

    const resize = () => {
      if (!canvas) return;
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      width = window.innerWidth || document.documentElement.clientWidth || 1024;
      height = window.innerHeight || document.documentElement.clientHeight || 768;
      canvas.width = Math.max(1, Math.round(width * dpr));
      canvas.height = Math.max(1, Math.round(height * dpr));
    };

    const tick = (now) => {
      raf = 0;
      if (!canvas || !ctx || document.hidden || reducedMotion()) {
        bursts.length = 0;
        if (ctx && canvas) {
          ctx.setTransform(1, 0, 0, 1, 0, 0);
          ctx.clearRect(0, 0, canvas.width, canvas.height);
        }
        return;
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);

      for (let b = bursts.length - 1; b >= 0; b--) {
        const burst = bursts[b];
        const elapsed = now - burst.start;
        if (elapsed >= burst.duration) {
          bursts.splice(b, 1);
          continue;
        }
        const p = clamp(elapsed / burst.duration, 0, 1);
        const eased = 1 - Math.pow(1 - p, 3);
        const fade = p < 0.55 ? 1 : 1 - Math.pow((p - 0.55) / 0.45, 2);

        if (burst.ring) {
          ctx.save();
          ctx.globalAlpha = fade * 0.45;
          ctx.strokeStyle = burst.colors[0];
          ctx.lineWidth = Math.max(1, 2 * (1 - p));
          ctx.beginPath();
          ctx.arc(burst.x, burst.y, 4 + burst.radius * 0.65 * eased, 0, Math.PI * 2);
          ctx.stroke();
          ctx.restore();
        }

        for (let i = 0; i < burst.sparks.length; i++) {
          const sp = burst.sparks[i];
          const dist = burst.radius * sp.reach * eased;
          const len = burst.size * sp.scale * Math.pow(1 - p, 1.45);
          const x1 = burst.x + Math.cos(sp.angle) * dist;
          const y1 = burst.y + Math.sin(sp.angle) * dist;
          const x2 = burst.x + Math.cos(sp.angle) * (dist + Math.max(1, len));
          const y2 = burst.y + Math.sin(sp.angle) * (dist + Math.max(1, len));

          ctx.globalAlpha = fade;
          ctx.strokeStyle = sp.color;
          ctx.lineWidth = burst.lineWidth * sp.scale;
          ctx.lineCap = 'butt';
          ctx.beginPath();
          ctx.moveTo(x1, y1);
          ctx.lineTo(x2, y2);
          ctx.stroke();
        }
      }
      ctx.globalAlpha = 1;
      if (bursts.length > 0) {
        raf = requestAnimationFrame(tick);
      }
    };

    const spawn = (x, y, colors, opts = {}) => {
      if (reducedMotion() || document.hidden) return;
      if (!Number.isFinite(x) || !Number.isFinite(y)) return;
      if (!ensureCanvas() || !ctx) return;

      const palette = Array.isArray(colors) && colors.length ? colors : ATR_COLORS;
      const count = clamp(Math.round(opts.count || 8), 4, 28);
      const radius = Math.max(10, opts.radius || 28);
      const size = Math.max(4, opts.size || 11);
      const duration = Math.max(180, opts.duration || 420);
      const lineWidth = Math.max(1.2, opts.width || 2);
      const offset = Math.floor(Math.random() * palette.length);
      const step = (Math.PI * 2) / count;

      const sparks = [];
      for (let i = 0; i < count; i++) {
        sparks.push({
          angle: step * i + (Math.random() - 0.5) * 0.25,
          reach: 0.85 + Math.random() * 0.35,
          scale: 0.8 + Math.random() * 0.4,
          color: palette[(i + offset) % palette.length],
        });
      }

      bursts.push({
        x,
        y,
        start: performance.now(),
        duration,
        radius,
        size,
        lineWidth,
        ring: Boolean(opts.ring),
        colors: palette,
        sparks,
      });
      while (bursts.length > MAX_BURSTS) bursts.shift();
      if (!raf) raf = requestAnimationFrame(tick);
    };

    const bind = () => {
      if (bound) return;
      bound = true;
      ensureCanvas();
      window.addEventListener('resize', resize, { passive: true });
      document.addEventListener(
        'pointerdown',
        (evt) => {
          if (evt.pointerType === 'mouse' && evt.button !== 0) return;
          if (!Number.isFinite(evt.clientX) || !Number.isFinite(evt.clientY)) return;
          lastPress = { time: performance.now(), x: evt.clientX, y: evt.clientY };
          spawn(evt.clientX, evt.clientY);
        },
        { passive: true }
      );
      document.addEventListener(
        'click',
        (evt) => {
          if (evt.detail === 0 && evt.target instanceof Element) {
            const rect = evt.target.getBoundingClientRect();
            if (rect.width > 0 && rect.height > 0) {
              spawn(rect.left + rect.width / 2, rect.top + rect.height / 2);
            }
            return;
          }
          if ('pointerType' in evt && evt.pointerType === 'mouse') return;
          const recent =
            performance.now() - lastPress.time < 700 &&
            Math.hypot(evt.clientX - lastPress.x, evt.clientY - lastPress.y) < 14;
          if (!recent && evt.clientX && evt.clientY) {
            spawn(evt.clientX, evt.clientY);
          }
        },
        { passive: true }
      );
      document.addEventListener('visibilitychange', () => {
        if (document.hidden && raf) {
          cancelAnimationFrame(raf);
          raf = 0;
        }
      });
    };

    return { bind, ensureCanvas, spawn };
  })();

  /* ========================================================================
     2. Shared Visibility Observer + Failsafe Runner
     ======================================================================== */
  const observeAndReveal = (el, triggerFn, failsafeMs = 680) => {
    if (reducedMotion() || isHiddenByLayout(el)) {
      triggerFn(true);
      return;
    }

    let triggered = false;
    let observer = null;
    let failsafeTimer = 0;

    const fire = (instant = false) => {
      if (triggered) return;
      triggered = true;
      if (observer) {
        observer.disconnect();
        observer = null;
      }
      if (failsafeTimer) {
        window.clearTimeout(failsafeTimer);
        failsafeTimer = 0;
      }
      triggerFn(instant);
    };

    if (isAboveFold(el)) {
      requestAnimationFrame(() => fire(false));
    } else if (typeof IntersectionObserver !== 'undefined') {
      observer = new IntersectionObserver(
        (entries) => {
          if (entries.some((e) => e.isIntersecting)) {
            fire(false);
          }
        },
        { threshold: 0.05, rootMargin: '0px 0px 40px 0px' }
      );
      observer.observe(el);
    } else {
      requestAnimationFrame(() => fire(false));
    }

    failsafeTimer = window.setTimeout(() => fire(false), failsafeMs);
  };

  /* ========================================================================
     3. Text Animations: SplitText, DecryptedText, BlurText, CountUp, ShinyText
     ======================================================================== */
  const collectTextNodes = (root) => {
    const nodes = [];
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        const parent = node.parentElement;
        if (!parent) return NodeFilter.FILTER_REJECT;
        const tag = parent.tagName;
        if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'NOSCRIPT' || tag === 'SVG') {
          return NodeFilter.FILTER_REJECT;
        }
        if (parent.closest('.rb-glare-layer, .rb-pill-indicator, .rb-rubber-thumb')) {
          return NodeFilter.FILTER_REJECT;
        }
        return node.nodeValue ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
      },
    });
    let current;
    while ((current = walker.nextNode())) nodes.push(current);
    return nodes;
  };

  const mountSplitText = (el) => {
    if (!claimFeature(el, 'split')) return;
    const mode = el.dataset.rbSplitMode === 'chars' ? 'chars' : 'words';
    const stepMs = Math.min(Math.max(10, parseInt(el.dataset.rbDelay || (mode === 'chars' ? '16' : '32'), 10) || 28), 60);
    const textNodes = collectTextNodes(el);
    const pieces = [];

    textNodes.forEach((node) => {
      const value = node.nodeValue;
      if (!value || !value.trim()) return;
      const frag = document.createDocumentFragment();
      const parts = value.split(/(\s+)/);
      parts.forEach((part) => {
        if (!part) return;
        if (/^\s+$/.test(part)) {
          frag.appendChild(document.createTextNode(part));
          return;
        }
        if (mode === 'chars') {
          const wordWrap = document.createElement('span');
          wordWrap.className = 'rb-split-word';
          for (const ch of Array.from(part)) {
            const span = document.createElement('span');
            span.className = 'rb-split-piece';
            span.textContent = ch;
            pieces.push(span);
            wordWrap.appendChild(span);
          }
          frag.appendChild(wordWrap);
        } else {
          const span = document.createElement('span');
          span.className = 'rb-split-piece';
          span.textContent = part;
          pieces.push(span);
          frag.appendChild(span);
        }
      });
      node.parentNode.replaceChild(frag, node);
    });

    if (!pieces.length) return;
    if (reducedMotion() || isHiddenByLayout(el)) {
      pieces.forEach((p) => p.classList.add('rb-split-settled'));
      return;
    }

    pieces.forEach((p, idx) => {
      p.style.setProperty('--rb-split-delay', `${Math.min(idx * stepMs, 300)}ms`);
      p.classList.add('rb-split-init');
    });

    const settle = () => {
      pieces.forEach((p) => {
        p.classList.add('rb-split-in', 'rb-split-settled');
        p.classList.remove('rb-split-init');
        p.style.removeProperty('--rb-split-delay');
      });
    };

    observeAndReveal(
      el,
      (instant) => {
        if (instant) {
          settle();
          return;
        }
        requestAnimationFrame(() => {
          pieces.forEach((p) => p.classList.add('rb-split-in'));
        });
        window.setTimeout(settle, 720);
      },
      650
    );
  };

  const mountDecryptedText = (el) => {
    if (!claimFeature(el, 'decrypt')) return;
    const textNodes = collectTextNodes(el);
    if (!textNodes.length) return;

    const snapshots = textNodes.map((node) => ({
      node,
      orig: node.nodeValue,
      chars: Array.from(node.nodeValue),
    }));

    const hoverEnabled =
      el.hasAttribute('data-rb-decrypt-hover') && el.getAttribute('data-rb-decrypt-hover') !== 'false';

    let timer = 0;
    let failsafe = 0;
    let running = false;

    const restore = () => {
      if (timer) {
        window.clearInterval(timer);
        timer = 0;
      }
      if (failsafe) {
        window.clearTimeout(failsafe);
        failsafe = 0;
      }
      running = false;
      el.classList.remove('rb-decrypting');
      el.style.minWidth = '';
      snapshots.forEach((s) => {
        if (s.node.isConnected) s.node.nodeValue = s.orig;
      });
    };

    const run = () => {
      if (reducedMotion() || isHiddenByLayout(el)) {
        restore();
        return;
      }
      if (running) restore();

      const isStaticChar = (ch) => /\s/.test(ch) || ch === '/' || ch === '·' || ch === '—' || ch === ':';
      const scrambleCount = snapshots.reduce(
        (acc, s) => acc + s.chars.filter((ch) => !isStaticChar(ch)).length,
        0
      );
      if (scrambleCount === 0) return;

      const box = el.getBoundingClientRect();
      if (box.width > 0) {
        el.style.minWidth = `${Math.ceil(box.width)}px`;
      }
      el.classList.add('rb-decrypting');
      running = true;

      let step = 0;
      const maxSteps = Math.min(12, Math.max(7, scrambleCount));

      const paint = () => {
        const progress = step / maxSteps;
        let seen = 0;
        snapshots.forEach((s) => {
          const out = s.chars.map((ch) => {
            if (isStaticChar(ch)) return ch;
            const globalIdx = seen++;
            const threshold = (globalIdx + 1) / scrambleCount;
            if (progress >= threshold) return ch;
            return DECRYPT_GLYPHS[Math.floor(Math.random() * DECRYPT_GLYPHS.length)];
          });
          if (s.node.isConnected) s.node.nodeValue = out.join('');
        });
      };

      paint();
      timer = window.setInterval(() => {
        step += 1;
        if (step >= maxSteps || !el.isConnected) {
          restore();
          return;
        }
        paint();
      }, 32);

      failsafe = window.setTimeout(restore, 620);
    };

    if (!reducedMotion() && !isHiddenByLayout(el)) {
      observeAndReveal(el, (instant) => {
        if (!instant) run();
      }, 600);
    }

    if (hoverEnabled) {
      el.addEventListener('pointerenter', (evt) => {
        if (evt.pointerType === 'touch' || reducedMotion()) return;
        if (!running) run();
      });
    }
  };

  const mountBlurText = (el) => {
    if (!claimFeature(el, 'blur')) return;
    const pieces = [];

    const processNode = (parent) => {
      const children = Array.from(parent.childNodes);
      children.forEach((child) => {
        if (child.nodeType === 3) {
          const value = child.nodeValue;
          if (!value || !value.trim()) return;
          const frag = document.createDocumentFragment();
          value.split(/(\s+)/).forEach((part) => {
            if (!part) return;
            if (/^\s+$/.test(part)) {
              frag.appendChild(document.createTextNode(part));
            } else {
              const span = document.createElement('span');
              span.className = 'rb-blur-piece';
              span.textContent = part;
              pieces.push(span);
              frag.appendChild(span);
            }
          });
          parent.replaceChild(frag, child);
        } else if (child.nodeType === 1) {
          const tag = child.tagName;
          if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'SVG') return;
          if (child.classList.contains('rb-glare-layer')) return;
          const disp = window.getComputedStyle(child).display;
          if (disp === 'inline' || disp === 'inline-block' || disp === 'inline-flex') {
            child.classList.add('rb-blur-piece');
            pieces.push(child);
          } else {
            processNode(child);
          }
        }
      });
    };

    processNode(el);
    if (!pieces.length) return;

    if (reducedMotion() || isHiddenByLayout(el)) {
      pieces.forEach((p) => p.classList.add('rb-blur-settled'));
      return;
    }

    pieces.forEach((p, idx) => {
      p.style.setProperty('--rb-blur-delay', `${Math.min(idx * 34, 280)}ms`);
      p.classList.add('rb-blur-init');
    });

    const settle = () => {
      pieces.forEach((p) => {
        p.classList.add('rb-blur-in', 'rb-blur-settled');
        p.classList.remove('rb-blur-init');
        p.style.removeProperty('--rb-blur-delay');
      });
    };

    observeAndReveal(
      el,
      (instant) => {
        if (instant) {
          settle();
          return;
        }
        requestAnimationFrame(() => {
          pieces.forEach((p) => p.classList.add('rb-blur-in'));
        });
        window.setTimeout(settle, 740);
      },
      650
    );
  };

  const mountCountUp = (el) => {
    if (!claimFeature(el, 'countup')) return;

    let targetNode = null;
    if (el.children.length === 0) {
      targetNode = el.firstChild;
    } else {
      const textNodes = collectTextNodes(el);
      targetNode =
        textNodes.find((n) => /^[\s+-]*\d+(?:[.,]\d+)?[\s%]*$/.test(n.nodeValue)) ||
        textNodes.find((n) => /\d/.test(n.nodeValue)) ||
        null;
    }
    if (!targetNode) return;

    const rawOrig = targetNode.nodeValue || '';
    const match = rawOrig.match(/^(.*?)(-?\d+(?:[.,]\d+)?)(.*)$/s);
    if (!match) return;

    const prefix = match[1] || '';
    const token = match[2];
    const suffix = match[3] || '';

    let sep = '.';
    let decimals = 0;
    let parsedTarget = NaN;

    if (el.dataset.rbTarget !== undefined && el.dataset.rbTarget !== '') {
      const overrideStr = String(el.dataset.rbTarget).trim();
      parsedTarget = parseFloat(overrideStr.replace(',', '.'));
      const dotPart = overrideStr.split('.')[1] || overrideStr.split(',')[1];
      decimals = dotPart ? dotPart.length : 0;
    } else {
      if (token.includes('.')) {
        const parts = token.split('.');
        decimals = parts[1] ? parts[1].length : 0;
        parsedTarget = parseFloat(token);
      } else if (token.includes(',') && (token.split(',')[1] || '').length <= 2) {
        sep = ',';
        decimals = token.split(',')[1].length;
        parsedTarget = parseFloat(token.replace(',', '.'));
      } else {
        parsedTarget = parseFloat(token.replace(/,/g, ''));
      }
    }

    if (!Number.isFinite(parsedTarget)) return;
    el.classList.add('rb-tabular');

    const finalText =
      el.dataset.rbTarget !== undefined && el.dataset.rbTarget !== ''
        ? `${prefix}${parsedTarget.toFixed(decimals).replace('.', sep)}${suffix}`
        : rawOrig;

    if (reducedMotion() || parsedTarget === 0 || isHiddenByLayout(el)) {
      targetNode.nodeValue = finalText;
      return;
    }

    let raf = 0;
    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      if (raf) cancelAnimationFrame(raf);
      if (targetNode.isConnected) targetNode.nodeValue = finalText;
    };

    observeAndReveal(
      el,
      (instant) => {
        if (instant) {
          finish();
          return;
        }
        const duration = 600;
        const start = performance.now();
        const frame = (now) => {
          if (finished || !targetNode.isConnected || reducedMotion()) {
            finish();
            return;
          }
          const t = clamp((now - start) / duration, 0, 1);
          const eased = 1 - Math.pow(1 - t, 3);
          const current = parsedTarget * eased;
          const formatted = current.toFixed(decimals).replace('.', sep);
          targetNode.nodeValue = `${prefix}${formatted}${suffix}`;
          if (t < 1) {
            raf = requestAnimationFrame(frame);
          } else {
            finish();
          }
        };
        raf = requestAnimationFrame(frame);
        window.setTimeout(finish, duration + 180);
      },
      700
    );
  };

  const mountShinyText = (el) => {
    if (!claimFeature(el, 'shiny')) return;
    el.classList.add('rb-shiny');
  };

  /* ========================================================================
     4. Layout, Card & Interactive Components
     ======================================================================== */
  const mountReveal = (el) => {
    if (!claimFeature(el, 'reveal')) return;
    if (reducedMotion() || isHiddenByLayout(el)) {
      el.classList.add('rb-reveal-settled');
      return;
    }

    const delay = clamp(parseInt(el.dataset.rbDelay || '0', 10) || 0, 0, 320);
    const distance = clamp(parseInt(el.dataset.rbDistance || '16', 10) || 16, 4, 36);
    const dir = (el.dataset.rbDirection || 'up').toLowerCase();

    let rx = 0;
    let ry = distance;
    if (dir === 'down') {
      rx = 0;
      ry = -distance;
    } else if (dir === 'left') {
      rx = distance;
      ry = 0;
    } else if (dir === 'right') {
      rx = -distance;
      ry = 0;
    }

    el.style.setProperty('--rb-rx', `${rx}px`);
    el.style.setProperty('--rb-ry', `${ry}px`);
    el.style.setProperty('--rb-rdelay', `${delay}ms`);
    el.classList.add('rb-reveal-init');

    const settle = () => {
      el.classList.add('rb-reveal-in', 'rb-reveal-settled');
      el.classList.remove('rb-reveal-init');
      el.style.removeProperty('--rb-rx');
      el.style.removeProperty('--rb-ry');
      el.style.removeProperty('--rb-rdelay');
    };

    observeAndReveal(
      el,
      (instant) => {
        if (instant) {
          settle();
          return;
        }
        requestAnimationFrame(() => {
          el.classList.add('rb-reveal-in');
        });
        window.setTimeout(settle, Math.min(820, delay + 520));
      },
      680
    );
  };

  const staggeredChildren = new WeakSet();

  const mountStagger = (el) => {
    const firstTime = claimFeature(el, 'stagger');
    const step = clamp(parseInt(el.dataset.rbStaggerStep || '45', 10) || 45, 15, 90);
    const children = Array.from(el.children).filter(
      (c) =>
        !['SCRIPT', 'STYLE', 'TEMPLATE'].includes(c.tagName) &&
        !c.classList.contains('hidden') &&
        !staggeredChildren.has(c)
    );
    if (!children.length) return;

    children.forEach((c) => staggeredChildren.add(c));

    if (reducedMotion() || isHiddenByLayout(el)) {
      children.forEach((c) => c.classList.add('rb-reveal-settled'));
      return;
    }

    children.forEach((c, idx) => {
      c.style.setProperty('--rb-rx', '0px');
      c.style.setProperty('--rb-ry', '12px');
      c.style.setProperty('--rb-rdelay', `${Math.min(idx * step, 300)}ms`);
      c.classList.add('rb-reveal-init');
    });

    const settle = () => {
      children.forEach((c) => {
        c.classList.add('rb-reveal-in', 'rb-reveal-settled');
        c.classList.remove('rb-reveal-init');
        c.style.removeProperty('--rb-rx');
        c.style.removeProperty('--rb-ry');
        c.style.removeProperty('--rb-rdelay');
      });
    };

    if (!firstTime) {
      // Newly injected children into an already-visible container (e.g. dossier update)
      requestAnimationFrame(() => {
        children.forEach((c) => c.classList.add('rb-reveal-in'));
      });
      window.setTimeout(settle, 650);
      return;
    }

    observeAndReveal(
      el,
      (instant) => {
        if (instant) {
          settle();
          return;
        }
        requestAnimationFrame(() => {
          children.forEach((c) => c.classList.add('rb-reveal-in'));
        });
        window.setTimeout(settle, 780);
      },
      680
    );
  };

  const mountMagnet = (el) => {
    if (!claimFeature(el, 'magnet')) return;
    el.classList.add('rb-magnet');

    const raw = parseFloat(el.dataset.rbMagnetStrength || '0.2');
    const factor = Number.isFinite(raw) && raw > 0 ? (raw <= 1 ? raw : 1 / raw) : 0.2;
    const maxPx = 8;

    let tx = 0;
    let ty = 0;
    let cx = 0;
    let cy = 0;
    let raf = 0;

    const frame = () => {
      raf = 0;
      if (!el.isConnected || reducedMotion()) {
        el.style.transform = '';
        return;
      }
      cx += (tx - cx) * 0.28;
      cy += (ty - cy) * 0.28;
      const done = Math.abs(tx - cx) < 0.08 && Math.abs(ty - cy) < 0.08;
      if (done) {
        cx = tx;
        cy = ty;
      }
      if (cx === 0 && cy === 0) {
        el.style.transform = '';
      } else {
        el.style.transform = `translate3d(${cx.toFixed(2)}px, ${cy.toFixed(2)}px, 0)`;
      }
      if (!done) {
        raf = requestAnimationFrame(frame);
      }
    };

    const wake = () => {
      if (!raf) raf = requestAnimationFrame(frame);
    };

    const reset = () => {
      tx = 0;
      ty = 0;
      wake();
    };

    el.addEventListener('pointermove', (evt) => {
      if (evt.pointerType === 'touch' || isCoarsePointer() || reducedMotion()) return;
      if (el.disabled || el.getAttribute('aria-disabled') === 'true') {
        reset();
        return;
      }
      const rect = el.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const dx = (evt.clientX - (rect.left + rect.width / 2)) * factor;
      const dy = (evt.clientY - (rect.top + rect.height / 2)) * factor;
      const dist = Math.hypot(dx, dy);
      if (dist > maxPx) {
        tx = (dx / dist) * maxPx;
        ty = (dy / dist) * maxPx;
      } else {
        tx = dx;
        ty = dy;
      }
      wake();
    });

    el.addEventListener('pointerleave', reset);
    el.addEventListener('pointerdown', reset);
    el.addEventListener('blur', reset);
  };

  const mountGlare = (el) => {
    if (!claimFeature(el, 'glare')) return;
    el.classList.add('rb-glare');

    let layer = el.querySelector(':scope > .rb-glare-layer');
    if (!layer) {
      layer = document.createElement('span');
      layer.className = 'rb-glare-layer';
      layer.setAttribute('aria-hidden', 'true');
      const band = document.createElement('span');
      band.className = 'rb-glare-band';
      layer.appendChild(band);
      el.appendChild(layer);
    }

    const triggerSweep = (reverse = false) => {
      if (reducedMotion()) return;
      layer.classList.remove('is-sweeping-fwd', 'is-sweeping-rev');
      void layer.offsetWidth;
      layer.classList.add(reverse ? 'is-sweeping-rev' : 'is-sweeping-fwd');
    };

    layer.addEventListener('animationend', () => {
      layer.classList.remove('is-sweeping-fwd', 'is-sweeping-rev');
    });

    el.addEventListener('pointerenter', (evt) => {
      if (evt.pointerType === 'touch') return;
      const rect = el.getBoundingClientRect();
      const reverse = evt.clientX > rect.left + rect.width / 2;
      triggerSweep(reverse);
    });

    el.addEventListener('focusin', (evt) => {
      if (evt.target && typeof evt.target.matches === 'function' && evt.target.matches(':focus-visible')) {
        triggerSweep(false);
      }
    });
  };

  const mountSpotlight = (el) => {
    if (!claimFeature(el, 'spotlight')) return;
    el.classList.add('rb-spotlight');
    const color = el.dataset.rbSpotlightColor || 'rgba(242, 183, 5, 0.16)';
    el.style.setProperty('--rb-spotlight-color', color);

    const updatePos = (evt) => {
      const rect = el.getBoundingClientRect();
      el.style.setProperty('--rb-mx', `${(evt.clientX - rect.left).toFixed(1)}px`);
      el.style.setProperty('--rb-my', `${(evt.clientY - rect.top).toFixed(1)}px`);
      el.style.setProperty('--rb-spotlight-opacity', '1');
    };

    el.addEventListener('pointerenter', (evt) => {
      if (evt.pointerType !== 'touch') updatePos(evt);
    });
    el.addEventListener('pointermove', (evt) => {
      if (evt.pointerType !== 'touch') updatePos(evt);
    });
    el.addEventListener('pointerleave', () => {
      el.style.setProperty('--rb-spotlight-opacity', '0');
    });
    el.addEventListener('focusin', (evt) => {
      if (evt.target && typeof evt.target.matches === 'function' && evt.target.matches(':focus-visible')) {
        el.style.setProperty('--rb-mx', '50%');
        el.style.setProperty('--rb-my', '50%');
        el.style.setProperty('--rb-spotlight-opacity', '0.75');
      }
    });
    el.addEventListener('focusout', (evt) => {
      if (!el.contains(evt.relatedTarget)) {
        el.style.setProperty('--rb-spotlight-opacity', '0');
      }
    });
  };

  const mountTilt = (el) => {
    if (!claimFeature(el, 'tilt')) return;
    el.classList.add('rb-tilt');
    const maxDeg = clamp(parseFloat(el.dataset.rbTiltMax || '4') || 4, 1, 15);

    let trx = 0;
    let try_ = 0;
    let tscale = 1;
    let crx = 0;
    let cry = 0;
    let cscale = 1;
    let raf = 0;

    const frame = () => {
      raf = 0;
      if (!el.isConnected || reducedMotion() || document.hidden) {
        el.style.transform = '';
        return;
      }
      crx += (trx - crx) * 0.22;
      cry += (try_ - cry) * 0.22;
      cscale += (tscale - cscale) * 0.22;

      const done =
        Math.abs(trx - crx) < 0.02 &&
        Math.abs(try_ - cry) < 0.02 &&
        Math.abs(tscale - cscale) < 0.001;

      if (done) {
        crx = trx;
        cry = try_;
        cscale = tscale;
      }

      if (trx === 0 && try_ === 0 && tscale === 1 && done) {
        el.style.transform = '';
      } else {
        el.style.transform = `perspective(900px) rotateX(${crx.toFixed(2)}deg) rotateY(${cry.toFixed(2)}deg) scale3d(${cscale.toFixed(4)}, ${cscale.toFixed(4)}, 1)`;
      }
      if (!done) {
        raf = requestAnimationFrame(frame);
      }
    };

    const wake = () => {
      if (!raf && !reducedMotion()) raf = requestAnimationFrame(frame);
    };

    const reset = () => {
      trx = 0;
      try_ = 0;
      tscale = 1;
      wake();
    };

    el.addEventListener('pointermove', (evt) => {
      if (evt.pointerType === 'touch' || isCoarsePointer() || reducedMotion()) return;
      const rect = el.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const nx = clamp((evt.clientX - (rect.left + rect.width / 2)) / (rect.width / 2), -1, 1);
      const ny = clamp((evt.clientY - (rect.top + rect.height / 2)) / (rect.height / 2), -1, 1);
      trx = -ny * maxDeg;
      try_ = nx * maxDeg;
      tscale = 1.012;
      wake();
    });

    el.addEventListener('pointerleave', reset);
    el.addEventListener('blur', reset);
  };

  const mountCrosshair = (el) => {
    if (!claimFeature(el, 'crosshair')) return;
    el.classList.add('rb-crosshair-host');

    const canvas = document.createElement('canvas');
    canvas.className = 'rb-crosshair-canvas';
    canvas.setAttribute('aria-hidden', 'true');
    el.appendChild(canvas);

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const color = el.dataset.rbCrosshairColor || '#0F4C81';
    let dpr = 1;
    let w = 0;
    let h = 0;
    let tx = 0;
    let ty = 0;
    let x = 0;
    let y = 0;
    let presence = 0;
    let inside = false;
    let seen = false;
    let targetBox = null;
    let lockAlpha = 0;
    let raf = 0;
    let last = 0;

    const resize = () => {
      const rect = el.getBoundingClientRect();
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      w = rect.width;
      h = rect.height;
      canvas.width = Math.max(1, Math.round(w * dpr));
      canvas.height = Math.max(1, Math.round(h * dpr));
    };

    const drawBrackets = (bx, by, bw, bh, alpha) => {
      const arm = Math.min(10, bw / 3, bh / 3);
      ctx.save();
      ctx.globalAlpha = alpha * 0.45;
      ctx.strokeStyle = '#C42B14';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(bx, by + arm);
      ctx.lineTo(bx, by);
      ctx.lineTo(bx + arm, by);
      ctx.moveTo(bx + bw - arm, by);
      ctx.lineTo(bx + bw, by);
      ctx.lineTo(bx + bw, by + arm);
      ctx.moveTo(bx + bw, by + bh - arm);
      ctx.lineTo(bx + bw, by + bh);
      ctx.lineTo(bx + bw - arm, by + bh);
      ctx.moveTo(bx + arm, by + bh);
      ctx.lineTo(bx, by + bh);
      ctx.lineTo(bx, by + bh - arm);
      ctx.stroke();
      ctx.restore();
    };

    const draw = () => {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
      if (presence <= 0.005 || w <= 0 || h <= 0) return;

      const cx = Math.round(x) + 0.5;
      const cy = Math.round(y) + 0.5;
      const gap = 12;

      ctx.save();
      ctx.globalAlpha = presence * 0.24;
      ctx.strokeStyle = color;
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      if (cx - gap > 0) {
        ctx.moveTo(0, cy);
        ctx.lineTo(cx - gap, cy);
      }
      if (cx + gap < w) {
        ctx.moveTo(cx + gap, cy);
        ctx.lineTo(w, cy);
      }
      if (cy - gap > 0) {
        ctx.moveTo(cx, 0);
        ctx.lineTo(cx, cy - gap);
      }
      if (cy + gap < h) {
        ctx.moveTo(cx, cy + gap);
        ctx.lineTo(cx, h);
      }
      ctx.stroke();
      ctx.restore();

      if (targetBox && lockAlpha > 0.02) {
        drawBrackets(targetBox.x, targetBox.y, targetBox.w, targetBox.h, presence * lockAlpha);
      }
    };

    const tick = (now) => {
      raf = 0;
      if (!el.isConnected || reducedMotion() || document.hidden) {
        presence = 0;
        draw();
        return;
      }
      const dt = last ? Math.min(0.05, Math.max(0.001, (now - last) / 1000)) : 0.016;
      last = now;
      const follow = 1 - Math.exp(-dt / 0.06);
      x += (tx - x) * follow;
      y += (ty - y) * follow;

      const wanted = inside ? 1 : 0;
      presence += (wanted - presence) * (1 - Math.exp(-dt / (wanted ? 0.12 : 0.22)));
      if (Math.abs(wanted - presence) < 0.005) presence = wanted;

      const lockTarget = inside && targetBox ? 1 : 0;
      lockAlpha += (lockTarget - lockAlpha) * (1 - Math.exp(-dt / 0.1));
      if (Math.abs(lockTarget - lockAlpha) < 0.01) lockAlpha = lockTarget;

      draw();

      const moving =
        Math.abs(tx - x) > 0.2 ||
        Math.abs(ty - y) > 0.2 ||
        presence !== wanted ||
        lockAlpha !== lockTarget;
      if (moving || (inside && presence > 0)) {
        if (moving) raf = requestAnimationFrame(tick);
      }
    };

    const wake = () => {
      if (!raf && !reducedMotion()) {
        last = performance.now();
        raf = requestAnimationFrame(tick);
      }
    };

    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(() => {
        if (!el.isConnected) {
          ro.disconnect();
          return;
        }
        resize();
        draw();
      });
      ro.observe(el);
    }
    resize();

    el.addEventListener('pointermove', (evt) => {
      if (evt.pointerType === 'touch' || isCoarsePointer() || reducedMotion()) return;
      const rect = el.getBoundingClientRect();
      if (!w || !h) resize();
      tx = evt.clientX - rect.left;
      ty = evt.clientY - rect.top;
      if (!seen) {
        seen = true;
        x = tx;
        y = ty;
      }
      inside = true;
      const hit = evt.target instanceof Element ? evt.target.closest('a, button') : null;
      if (hit && el.contains(hit) && hit !== el) {
        const hb = hit.getBoundingClientRect();
        targetBox = {
          x: hb.left - rect.left - 3,
          y: hb.top - rect.top - 3,
          w: hb.width + 6,
          h: hb.height + 6,
        };
      } else {
        targetBox = null;
      }
      wake();
    });

    el.addEventListener('pointerleave', () => {
      inside = false;
      targetBox = null;
      wake();
    });
  };

  const setClass = (node, cls, enabled) => {
    if (!node) return;
    const has = node.classList.contains(cls);
    if (enabled && !has) node.classList.add(cls);
    else if (!enabled && has) node.classList.remove(cls);
  };

  const mountPillNav = (el) => {
    if (!claimFeature(el, 'pill-nav')) return;
    setClass(el, 'rb-pill-nav', true);

    const isDark = Boolean(el.closest('header, nav')?.className.includes('bg-carbon'));
    if (isDark) {
      el.style.setProperty('--rb-pill-color', '#F2B705');
      el.style.setProperty('--rb-pill-glow', 'rgba(242, 183, 5, 0.25)');
    } else {
      el.style.setProperty('--rb-pill-color', '#C42B14');
      el.style.setProperty('--rb-pill-glow', 'rgba(196, 43, 20, 0.20)');
    }

    let indicator = el.querySelector(':scope > .rb-pill-indicator');
    if (!indicator) {
      indicator = document.createElement('span');
      indicator.className = 'rb-pill-indicator';
      indicator.setAttribute('aria-hidden', 'true');
      el.appendChild(indicator);
    }

    const storageKey = `atr_pill_${el.getAttribute('aria-label') || el.closest('nav')?.getAttribute('aria-label') || 'nav'}`;
    let firstPaint = true;
    let selfUpdating = false;
    let mo = null;

    const getActiveItem = () =>
      el.querySelector('[aria-current="page"], [aria-selected="true"]');

    const measureRect = (item) => {
      const navRect = el.getBoundingClientRect();
      const itemRect = item.getBoundingClientRect();
      return {
        x: itemRect.left - navRect.left - el.clientLeft + el.scrollLeft,
        y: itemRect.top - navRect.top - el.clientTop + el.scrollTop + itemRect.height - 3,
        w: itemRect.width,
      };
    };

    const withMutedObserver = (fn) => {
      selfUpdating = true;
      try {
        fn();
      } finally {
        if (mo) mo.takeRecords();
        selfUpdating = false;
      }
    };

    const applyPos = (pos, instant) => {
      withMutedObserver(() => {
        const useInstant = Boolean(instant || reducedMotion());
        setClass(indicator, 'is-instant', useInstant);
        const nextWidth = `${Math.max(0, pos.w).toFixed(1)}px`;
        const nextTransform = `translate3d(${pos.x.toFixed(1)}px, ${pos.y.toFixed(1)}px, 0)`;
        const nextOpacity = pos.w > 0 ? '1' : '0';
        if (indicator.style.width !== nextWidth) indicator.style.width = nextWidth;
        if (indicator.style.transform !== nextTransform) indicator.style.transform = nextTransform;
        if (indicator.style.opacity !== nextOpacity) indicator.style.opacity = nextOpacity;
        if (instant && !reducedMotion()) {
          void indicator.offsetWidth;
          setClass(indicator, 'is-instant', false);
        }
      });
    };

    const sync = (forceInstant = false) => {
      if (!el.isConnected || selfUpdating) return;
      const active = getActiveItem();
      if (!active || isHiddenByLayout(el) || isHiddenByLayout(active)) {
        withMutedObserver(() => {
          if (indicator.style.opacity !== '0') indicator.style.opacity = '0';
        });
        return;
      }
      const next = measureRect(active);

      if (firstPaint && !forceInstant && !reducedMotion()) {
        firstPaint = false;
        try {
          const prevRaw = window.sessionStorage.getItem(storageKey);
          window.sessionStorage.removeItem(storageKey);
          if (prevRaw) {
            const prev = JSON.parse(prevRaw);
            if (prev && Number.isFinite(prev.x) && Number.isFinite(prev.w) && Math.abs(prev.x - next.x) > 1) {
              applyPos(prev, true);
              requestAnimationFrame(() => applyPos(next, false));
              return;
            }
          }
        } catch (_) {}
      }
      firstPaint = false;
      applyPos(next, forceInstant);
    };

    el.addEventListener('click', (evt) => {
      const link = evt.target instanceof Element ? evt.target.closest('a[href]') : null;
      if (link && el.contains(link)) {
        const active = getActiveItem();
        if (active && !isHiddenByLayout(active)) {
          try {
            window.sessionStorage.setItem(storageKey, JSON.stringify(measureRect(active)));
          } catch (_) {}
        }
      }
      requestAnimationFrame(() => sync(false));
    });

    mo = new MutationObserver((records) => {
      if (selfUpdating || !el.isConnected) return;
      const relevant = records.some((rec) => {
        const t = rec.target;
        if (t === el || t === indicator || indicator.contains(t)) return false;
        if (t instanceof Element && (t.hasAttribute('data-rb-bell-badge') || t.closest('[data-rb-bell-badge]'))) {
          return false;
        }
        return true;
      });
      if (relevant) sync(false);
    });
    mo.observe(el, {
      subtree: true,
      attributes: true,
      attributeFilter: ['aria-current', 'aria-selected', 'class'],
    });

    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(() => {
        if (!el.isConnected) {
          ro.disconnect();
          mo.disconnect();
          return;
        }
        sync(true);
      });
      ro.observe(el);
    }

    document.fonts?.ready?.then(() => sync(true)).catch(() => {});
    sync(false);
  };

  const mountRubberSegment = (el) => {
    if (!claimFeature(el, 'rubber-segment')) return;
    setClass(el, 'rb-rubber-segment', true);

    let thumb = el.querySelector(':scope > .rb-rubber-thumb');
    if (!thumb) {
      thumb = document.createElement('span');
      thumb.className = 'rb-rubber-thumb';
      thumb.setAttribute('aria-hidden', 'true');
      el.appendChild(thumb);
    }

    let lastPos = null;
    let stretchTimer = 0;
    let selfUpdating = false;
    let mo = null;

    const getActiveItem = () =>
      el.querySelector('[aria-pressed="true"], [aria-current="page"], [aria-checked="true"], [aria-selected="true"], .is-active');

    const measure = (item) => {
      const rootRect = el.getBoundingClientRect();
      const itemRect = item.getBoundingClientRect();
      return {
        x: itemRect.left - rootRect.left - el.clientLeft + el.scrollLeft,
        y: itemRect.top - rootRect.top - el.clientTop + el.scrollTop,
        w: itemRect.width,
        h: itemRect.height,
      };
    };

    const withMutedObserver = (fn) => {
      selfUpdating = true;
      try {
        fn();
      } finally {
        if (mo) mo.takeRecords();
        selfUpdating = false;
      }
    };

    const paint = (pos, instant) => {
      withMutedObserver(() => {
        const useInstant = Boolean(instant || reducedMotion());
        setClass(thumb, 'is-instant', useInstant);
        const nextW = `${pos.w.toFixed(1)}px`;
        const nextH = `${pos.h.toFixed(1)}px`;
        const nextTransform = `translate3d(${pos.x.toFixed(1)}px, ${pos.y.toFixed(1)}px, 0)`;
        if (thumb.style.width !== nextW) thumb.style.width = nextW;
        if (thumb.style.height !== nextH) thumb.style.height = nextH;
        if (thumb.style.transform !== nextTransform) thumb.style.transform = nextTransform;
        if (thumb.style.opacity !== '1') thumb.style.opacity = '1';
        if (instant && !reducedMotion()) {
          void thumb.offsetWidth;
          setClass(thumb, 'is-instant', false);
        }
      });
    };

    const sync = (instant = false) => {
      if (!el.isConnected || selfUpdating) return;
      const active = getActiveItem();
      if (!active || isHiddenByLayout(el) || isHiddenByLayout(active)) {
        withMutedObserver(() => {
          if (thumb.style.opacity !== '0') thumb.style.opacity = '0';
        });
        lastPos = null;
        return;
      }
      const next = measure(active);
      window.clearTimeout(stretchTimer);
      withMutedObserver(() => {
        setClass(thumb, 'is-stretching', false);
      });

      if (!instant && lastPos && !reducedMotion() && Math.abs(lastPos.y - next.y) < 12 && Math.abs(lastPos.x - next.x) > 4) {
        const minX = Math.min(lastPos.x, next.x);
        const maxR = Math.max(lastPos.x + lastPos.w, next.x + next.w);
        withMutedObserver(() => {
          setClass(thumb, 'is-stretching', true);
          thumb.style.width = `${(maxR - minX).toFixed(1)}px`;
          thumb.style.height = `${next.h.toFixed(1)}px`;
          thumb.style.transform = `translate3d(${minX.toFixed(1)}px, ${next.y.toFixed(1)}px, 0) scaleY(0.94)`;
          thumb.style.opacity = '1';
        });
        stretchTimer = window.setTimeout(() => {
          withMutedObserver(() => {
            setClass(thumb, 'is-stretching', false);
          });
          paint(next, false);
        }, 105);
      } else {
        paint(next, instant || !lastPos);
      }
      lastPos = next;
    };

    el.addEventListener('pointerdown', (evt) => {
      if (reducedMotion()) return;
      const btn = evt.target instanceof Element ? evt.target.closest('button, a') : null;
      if (btn && el.contains(btn)) btn.setAttribute('data-rb-pressed', '1');
    });
    const clearPress = () => {
      el.querySelectorAll('[data-rb-pressed]').forEach((b) => b.removeAttribute('data-rb-pressed'));
    };
    el.addEventListener('pointerup', clearPress);
    el.addEventListener('pointercancel', clearPress);
    el.addEventListener('pointerleave', clearPress);

    el.addEventListener('click', () => {
      requestAnimationFrame(() => sync(false));
    });

    mo = new MutationObserver((records) => {
      if (selfUpdating || !el.isConnected) return;
      const relevant = records.some((rec) => {
        const t = rec.target;
        return t !== el && t !== thumb && !thumb.contains(t);
      });
      if (relevant) sync(false);
    });
    mo.observe(el, {
      subtree: true,
      attributes: true,
      attributeFilter: ['aria-pressed', 'aria-current', 'aria-checked', 'aria-selected', 'class'],
    });

    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(() => {
        if (!el.isConnected) {
          ro.disconnect();
          mo.disconnect();
          return;
        }
        sync(true);
      });
      ro.observe(el);
    }

    sync(true);
  };

  const mountDock = (el) => {
    if (!claimFeature(el, 'dock')) return;
    el.classList.add('rb-dock');

    const getItems = () =>
      Array.from(el.querySelectorAll('a, button')).filter(
        (item) => !item.disabled && item.getAttribute('aria-disabled') !== 'true'
      );

    let raf = 0;
    let pointer = null;

    const reset = () => {
      pointer = null;
      if (raf) {
        cancelAnimationFrame(raf);
        raf = 0;
      }
      getItems().forEach((item) => {
        item.style.transform = '';
      });
    };

    const paint = () => {
      raf = 0;
      if (!pointer || reducedMotion() || isCoarsePointer()) {
        reset();
        return;
      }
      const radius = 92;
      getItems().forEach((item) => {
        const rect = item.getBoundingClientRect();
        if (!rect.width || !rect.height) return;
        const cx = rect.left + rect.width / 2;
        const cy = rect.top + rect.height / 2;
        const dist = Math.hypot(pointer.x - cx, (pointer.y - cy) * 1.4);
        if (dist < radius) {
          const inf = Math.pow(Math.cos((dist / radius) * (Math.PI / 2)), 2);
          const lift = -3 * inf;
          const scale = 1 + 0.06 * inf;
          item.style.transform = `translate3d(0, ${lift.toFixed(2)}px, 0) scale(${scale.toFixed(3)})`;
        } else {
          item.style.transform = '';
        }
      });
    };

    el.addEventListener('pointermove', (evt) => {
      if (evt.pointerType === 'touch' || isCoarsePointer() || reducedMotion()) return;
      pointer = { x: evt.clientX, y: evt.clientY };
      if (!raf) raf = requestAnimationFrame(paint);
    });
    el.addEventListener('pointerleave', reset);
    el.addEventListener('blur', reset, true);
  };

  /* ========================================================================
     5. Micro-Interactions: SloshGauge, SpringCheck, BellBadge, SwipeToast
     ======================================================================== */
  const mountSloshBar = (el) => {
    if (!claimFeature(el, 'slosh-bar')) return;

    const children = Array.from(el.children).filter((c) => c.nodeType === 1);
    const isMultiSegment =
      children.length > 1 || (children.length === 1 && window.getComputedStyle(el).display === 'flex' && children[0].style.flexGrow);

    if (isMultiSegment) {
      children.forEach((seg) => seg.classList.add('rb-slosh-segment'));
      if (!reducedMotion() && !isHiddenByLayout(el)) {
        el.style.clipPath = 'inset(0 100% 0 0)';
        requestAnimationFrame(() => {
          el.style.transition = 'clip-path 560ms cubic-bezier(0.22, 1, 0.36, 1)';
          el.style.clipPath = 'inset(0 0% 0 0)';
        });
        window.setTimeout(() => {
          if (el.isConnected) {
            el.style.clipPath = '';
            el.style.transition = '';
          }
        }, 620);
      }
      return;
    }

    const fill = children.length === 1 ? children[0] : el;
    fill.classList.add('rb-slosh-fill');

    let selfUpdating = false;
    let mo = null;

    const readTarget = () => {
      const ariaVal = el.getAttribute('aria-valuenow') ?? el.parentElement?.getAttribute('aria-valuenow');
      if (ariaVal !== null && ariaVal !== undefined && ariaVal !== '') {
        const n = parseFloat(ariaVal);
        if (Number.isFinite(n)) return clamp(n, 0, 100);
      }
      const w = fill.style.width || '';
      if (w.endsWith('%')) {
        const n = parseFloat(w);
        if (Number.isFinite(n)) return clamp(n, 0, 100);
      }
      return 0;
    };

    const setWidth = (pct) => {
      selfUpdating = true;
      try {
        const val = `${pct}%`;
        if (fill.style.width !== val) fill.style.width = val;
      } finally {
        if (mo) mo.takeRecords();
        selfUpdating = false;
      }
    };

    const target = readTarget();
    if (!reducedMotion() && !isHiddenByLayout(el) && target > 0) {
      setWidth(0);
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          setWidth(target);
        });
      });
    } else {
      setWidth(target);
    }

    mo = new MutationObserver(() => {
      if (selfUpdating || !el.isConnected) return;
      const next = readTarget();
      if (fill.style.width !== `${next}%`) {
        setWidth(next);
      }
    });
    mo.observe(el, { attributes: true, attributeFilter: ['aria-valuenow'] });
    if (fill !== el) {
      mo.observe(fill, { attributes: true, attributeFilter: ['style'] });
    }
  };

  let recentCheckedRow = null;

  const mountSpringCheck = (el) => {
    if (!claimFeature(el, 'spring-check')) return;
    const input = el.matches('input[type="checkbox"]') ? el : el.querySelector('input[type="checkbox"]');
    if (!input) return;

    input.classList.add('rb-spring-check');

    const pop = () => {
      if (reducedMotion()) return;
      input.classList.remove('rb-spring-pop');
      void input.offsetWidth;
      input.classList.add('rb-spring-pop');
    };

    input.addEventListener('animationend', () => {
      input.classList.remove('rb-spring-pop');
    });

    // If this row just survived an HTMX outerHTML swap after checking, complete the spring pop smoothly
    const row = input.closest('[id]');
    if (
      recentCheckedRow &&
      row &&
      row.id === recentCheckedRow.id &&
      input.checked &&
      Date.now() - recentCheckedRow.time < 1500
    ) {
      recentCheckedRow = null;
      pop();
    }

    input.addEventListener('change', () => {
      pop();
      if (input.checked && !reducedMotion()) {
        const rect = input.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0) {
          clickSpark.spawn(rect.left + rect.width / 2, rect.top + rect.height / 2, ['#0F4C81', '#F2B705', '#C42B14'], {
            count: 7,
            radius: 22,
            size: 8,
            duration: 360,
          });
        }
        if (row && row.id) {
          recentCheckedRow = { id: row.id, time: Date.now() };
        }
      }
    });
  };

  const mountBellBadge = (el) => {
    if (!claimFeature(el, 'bell-badge')) return;
    setClass(el, 'rb-bell-badge', true);

    let selfUpdating = false;
    let lastCount = parseInt(el.textContent || '0', 10) || 0;
    let wasHidden = el.classList.contains('hidden');
    let mo = null;

    const ring = () => {
      if (reducedMotion() || el.classList.contains('hidden')) return;
      selfUpdating = true;
      try {
        setClass(el, 'rb-bell-ring', false);
        void el.offsetWidth;
        el.classList.add('rb-bell-ring');
      } finally {
        if (mo) mo.takeRecords();
        selfUpdating = false;
      }
    };

    el.addEventListener('animationend', () => {
      selfUpdating = true;
      try {
        setClass(el, 'rb-bell-ring', false);
      } finally {
        if (mo) mo.takeRecords();
        selfUpdating = false;
      }
    });

    if (!wasHidden && lastCount > 0) {
      ring();
    }

    mo = new MutationObserver(() => {
      if (selfUpdating || !el.isConnected) return;
      const isHidden = el.classList.contains('hidden');
      const rawText = (el.textContent || '').trim();
      const count = rawText.includes('+') ? 99 : parseInt(rawText, 10) || 0;
      const externalRingAdded = el.classList.contains('rb-bell-ring');
      const becameVisible = wasHidden && !isHidden && count > 0;
      const countIncreased = !isHidden && count > lastCount && count > 0;

      wasHidden = isHidden;
      lastCount = count;

      if (externalRingAdded || becameVisible || countIncreased) {
        ring();
      }
    });

    mo.observe(el, {
      attributes: true,
      attributeFilter: ['class'],
      childList: true,
      characterData: true,
      subtree: true,
    });
  };

  const mountSwipeToast = (el) => {
    if (!claimFeature(el, 'swipe-toast')) return;
    el.classList.add('rb-swipe-toast');

    let wasHidden = el.classList.contains('hidden');

    const playIn = () => {
      if (reducedMotion() || el.classList.contains('hidden') || el.dataset.closing === '1') return;
      el.classList.remove('rb-swipe-toast-in');
      void el.offsetWidth;
      el.classList.add('rb-swipe-toast-in');
    };

    if (!wasHidden) {
      playIn();
    }

    const mo = new MutationObserver(() => {
      if (!el.isConnected) {
        mo.disconnect();
        return;
      }
      const isHidden = el.classList.contains('hidden');
      if (wasHidden && !isHidden) {
        playIn();
      }
      wasHidden = isHidden;
    });
    mo.observe(el, { attributes: true, attributeFilter: ['class'] });
  };

  /* ========================================================================
     6. Global Mount Orchestrator & Plugin Queue Interop
     ======================================================================== */
  const flushPluginQueues = (root) => {
    if (Array.isArray(window.__ATRBitsQueue)) {
      window.__ATRBitsQueue.forEach((entry, idx) => {
        if (typeof entry === 'function') {
          if (!executedQueueItems.has(entry)) {
            executedQueueItems.add(entry);
            plugins.set(`queue_${idx}_${plugins.size}`, entry);
          }
        } else if (Array.isArray(entry) && typeof entry[1] === 'function') {
          plugins.set(String(entry[0] || `queue_${idx}`), entry[1]);
        } else if (entry && typeof entry.fn === 'function') {
          plugins.set(String(entry.name || `queue_${idx}`), entry.fn);
        }
      });
      window.__ATRBitsQueue.length = 0;
    }

    if (typeof window.__ATRBitsBgMount === 'function') {
      try {
        window.__ATRBitsBgMount(root);
      } catch (_) {}
    } else if (Array.isArray(window.__ATRBitsBgMount)) {
      window.__ATRBitsBgMount.forEach((fn) => {
        if (typeof fn === 'function') {
          try {
            fn(root);
          } catch (_) {}
        }
      });
    }

    plugins.forEach((fn) => {
      try {
        fn(root);
      } catch (_) {}
    });
  };

  const mount = (root = document) => {
    const scope =
      root && (root === document || root.nodeType === 1 || root.nodeType === 11) ? root : document;

    clickSpark.bind();
    clickSpark.ensureCanvas();

    findAll(scope, '[data-rb-split]').forEach(mountSplitText);
    findAll(scope, '[data-rb-decrypt]').forEach(mountDecryptedText);
    findAll(scope, '[data-rb-blur]').forEach(mountBlurText);
    findAll(scope, '[data-rb-countup]').forEach(mountCountUp);
    findAll(scope, '[data-rb-shiny]').forEach(mountShinyText);

    findAll(scope, '[data-rb-reveal]').forEach(mountReveal);
    findAll(scope, '[data-rb-stagger]').forEach(mountStagger);
    findAll(scope, '[data-rb-magnet]').forEach(mountMagnet);
    findAll(scope, '[data-rb-glare]').forEach(mountGlare);
    findAll(scope, '[data-rb-spotlight]').forEach(mountSpotlight);
    findAll(scope, '[data-rb-tilt]').forEach(mountTilt);
    findAll(scope, '[data-rb-crosshair]').forEach(mountCrosshair);
    findAll(scope, '[data-rb-pill-nav]').forEach(mountPillNav);
    findAll(scope, '[data-rb-rubber-segment]').forEach(mountRubberSegment);
    findAll(scope, '[data-rb-dock]').forEach(mountDock);

    findAll(scope, '[data-rb-slosh-bar]').forEach(mountSloshBar);
    findAll(scope, '[data-rb-spring-check]').forEach(mountSpringCheck);
    findAll(scope, '[data-rb-bell-badge]').forEach(mountBellBadge);
    findAll(scope, '[data-rb-swipe-toast]').forEach(mountSwipeToast);

    flushPluginQueues(scope);
  };

  const register = (name, fn) => {
    if (typeof fn !== 'function') return;
    plugins.set(String(name || `plugin_${plugins.size}`), fn);
    if (document.readyState !== 'loading') {
      try {
        fn(document);
      } catch (_) {}
    }
  };

  window.ATRBits = {
    mount,
    register,
    sparkAt: (x, y, colors, opts) => clickSpark.spawn(x, y, colors, opts),
    reducedMotion,
  };
  window.__ATRBitsCoreInitialized = true;

  // Dynamic reduced-motion runtime listener (e.g. OS toggle or Playwright emulateMedia)
  if (window.matchMedia) {
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onMotionChange = () => {
      if (reducedMotion()) {
        document.querySelectorAll('.rb-reveal-init').forEach((el) => {
          el.classList.add('rb-reveal-in', 'rb-reveal-settled');
          el.classList.remove('rb-reveal-init');
        });
        document.querySelectorAll('.rb-split-init').forEach((el) => {
          el.classList.add('rb-split-in', 'rb-split-settled');
          el.classList.remove('rb-split-init');
        });
        document.querySelectorAll('.rb-blur-init').forEach((el) => {
          el.classList.add('rb-blur-in', 'rb-blur-settled');
          el.classList.remove('rb-blur-init');
        });
      }
    };
    if (typeof mq.addEventListener === 'function') {
      mq.addEventListener('change', onMotionChange);
    }
  }

  const boot = () => {
    mount(document);
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot, { once: true });
  } else {
    boot();
  }

  document.addEventListener('htmx:afterSwap', (evt) => {
    const target = evt && evt.detail && (evt.detail.elt || evt.detail.target) ? evt.detail.elt || evt.detail.target : document;
    mount(target);
  });

  document.addEventListener('htmx:afterSettle', (evt) => {
    const target = evt && evt.detail && (evt.detail.elt || evt.detail.target) ? evt.detail.elt || evt.detail.target : document;
    mount(target);
  });

  document.addEventListener('remindersChanged', () => {
    mount(document);
  });
})();
