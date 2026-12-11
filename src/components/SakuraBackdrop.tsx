import { useEffect, useRef } from 'react';

export type StudioTheme = 'washi' | 'sumi';

interface SakuraBackdropProps {
  theme: StudioTheme;
}

const WALLPAPER_SRC = '/assets/aistudio/Gemini_Generated_Image_6rq1106rq1106rq1_fa807211.png';

const DAYLIGHT_SHADES = ['#FADADD', '#F7B7C9', '#F299B4', '#FFEBF0'] as const;
const MOONLIT_SHADES = ['#F9C8DA', '#F4A6C2', '#E882A9', '#FFEAF2'] as const;
const PETAL_COUNT = 30;

interface SakuraPetal {
  x: number;
  y: number;
  vx: number;
  vy: number;
  impulseX: number;
  impulseY: number;
  size: number;
  rotation: number;
  rotSpeed: number;
  tumblePhase: number;
  tumbleSpeed: number;
  swayPhase: number;
  swayAmp: number;
  swayFreq: number;
  opacity: number;
  depth: number;
  shadeIdx: number;
}

function buildPetalSprites(shades: readonly string[], isDark: boolean): HTMLCanvasElement[] {
  const spriteSize = 48;
  const cx = spriteSize / 2;
  const cy = spriteSize / 2;
  const s = 17;

  return shades.map((color) => {
    const off = document.createElement('canvas');
    off.width = spriteSize;
    off.height = spriteSize;
    const octx = off.getContext('2d');
    if (!octx) return off;

    octx.translate(cx, cy);
    octx.beginPath();
    octx.moveTo(0, -s * 0.94);
    octx.bezierCurveTo(s * 0.76, -s * 0.84, s * 0.9, s * 0.16, s * 0.17, s * 0.9);
    octx.quadraticCurveTo(0, s * 0.66, -s * 0.17, s * 0.9);
    octx.bezierCurveTo(-s * 0.9, s * 0.16, -s * 0.76, -s * 0.84, 0, -s * 0.94);
    octx.closePath();

    const grad = octx.createRadialGradient(0, -s * 0.24, s * 0.1, 0, s * 0.14, s);
    grad.addColorStop(0, isDark ? '#FFF8FA' : '#FFF6F8');
    grad.addColorStop(0.55, color);
    grad.addColorStop(1, isDark ? '#C94B7C' : '#E07D9E');

    octx.fillStyle = grad;
    octx.fill();
    octx.strokeStyle = isDark ? 'rgba(255, 224, 236, 0.34)' : 'rgba(196, 49, 99, 0.16)';
    octx.lineWidth = 0.7;
    octx.stroke();

    return off;
  });
}

function createPetal(width: number, height: number, initialScatter: boolean): SakuraPetal {
  const r = Math.random();
  const depth = r < 0.5 ? 0.44 + Math.random() * 0.24 : r < 0.88 ? 0.7 + Math.random() * 0.24 : 0.96 + Math.random() * 0.18;
  const size = (13 + Math.random() * 12) * depth;

  let x: number;
  let y: number;
  if (initialScatter) {
    const progress = Math.random();
    const originX = width * (0.58 + Math.random() * 0.42);
    const originY = height * (-0.04 + Math.random() * 0.36);
    x = originX - progress * width * (0.48 + Math.random() * 0.28);
    y = originY + progress * height * (0.72 + Math.random() * 0.34);
  } else {
    x = width * (0.54 + Math.random() * 0.46);
    y = Math.random() < 0.35 ? -size - Math.random() * 48 : height * (-0.04 + Math.random() * 0.42);
  }

  return {
    x,
    y,
    vx: -(0.22 + Math.random() * 0.3) * (0.7 + depth * 0.35),
    vy: (0.32 + Math.random() * 0.42) * (0.7 + depth * 0.35),
    impulseX: 0,
    impulseY: 0,
    size,
    rotation: Math.random() * Math.PI * 2,
    rotSpeed: (Math.random() - 0.5) * 0.02,
    tumblePhase: Math.random() * Math.PI * 2,
    tumbleSpeed: 0.016 + Math.random() * 0.02,
    swayPhase: Math.random() * Math.PI * 2,
    swayAmp: 0.16 + Math.random() * 0.26,
    swayFreq: 0.009 + Math.random() * 0.011,
    opacity: depth > 0.96 ? 0.24 + Math.random() * 0.16 : 0.32 + depth * 0.4,
    depth,
    shadeIdx: Math.floor(Math.random() * DAYLIGHT_SHADES.length),
  };
}

export function SakuraBackdrop({ theme }: SakuraBackdropProps) {
  const parallaxRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const themeRef = useRef<StudioTheme>(theme);

  useEffect(() => {
    themeRef.current = theme;
  }, [theme]);

  useEffect(() => {
    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const daySprites = buildPetalSprites(DAYLIGHT_SHADES, false);
    const nightSprites = buildPetalSprites(MOONLIT_SHADES, true);

    let width = window.innerWidth;
    let height = window.innerHeight;
    let dpr = Math.min(window.devicePixelRatio || 1, 1.5);

    const resize = () => {
      width = window.innerWidth;
      height = window.innerHeight;
      dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    resize();
    window.addEventListener('resize', resize, { passive: true });

    const petals: SakuraPetal[] = Array.from({ length: PETAL_COUNT }, () =>
      createPetal(width, height, true),
    );

    const drawAll = () => {
      const sprites = themeRef.current === 'sumi' ? nightSprites : daySprites;
      const darkScale = themeRef.current === 'sumi' ? 0.84 : 0.92;
      ctx.clearRect(0, 0, width, height);

      for (let i = 0; i < petals.length; i++) {
        const p = petals[i];
        const edgeFade =
          p.y > height - 88
            ? Math.max(0, (height - p.y) / 88)
            : p.x < 56
              ? Math.max(0, p.x / 56)
              : 1;
        const alpha = p.opacity * edgeFade * darkScale;
        if (alpha <= 0.01) continue;

        const scaleX = 0.52 + 0.48 * Math.cos(p.tumblePhase);
        const scaleY = 0.74 + 0.26 * Math.sin(p.tumblePhase * 0.8 + 0.6);

        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rotation);
        ctx.scale(scaleX, scaleY);
        ctx.globalAlpha = alpha;
        ctx.drawImage(sprites[p.shadeIdx], -p.size / 2, -p.size / 2, p.size, p.size);
        ctx.restore();
      }
    };

    if (prefersReduced) {
      drawAll();
      return () => window.removeEventListener('resize', resize);
    }

    let pointerX = -9999;
    let pointerY = -9999;
    let pointerVx = 0;
    let pointerVy = 0;
    let lastParallaxTs = 0;

    const onPointerMove = (e: PointerEvent) => {
      const now = performance.now();
      if (pointerX > -5000) {
        pointerVx = Math.max(-16, Math.min(16, (e.clientX - pointerX) * 0.24));
        pointerVy = Math.max(-16, Math.min(16, (e.clientY - pointerY) * 0.24));
      }
      pointerX = e.clientX;
      pointerY = e.clientY;

      if (now - lastParallaxTs >= 64 && width > 0 && height > 0) {
        lastParallaxTs = now;
        const nx = (e.clientX / width - 0.5) * 2;
        const ny = (e.clientY / height - 0.5) * 2;
        const px = (-nx * 6).toFixed(1);
        const py = (-ny * 4.5).toFixed(1);
        if (parallaxRef.current) {
          parallaxRef.current.style.transform = `translate3d(${px}px, ${py}px, 0) scale(1.03)`;
        }
      }
    };

    const onPointerLeave = () => {
      pointerX = -9999;
      pointerY = -9999;
      pointerVx = 0;
      pointerVy = 0;
    };

    window.addEventListener('pointermove', onPointerMove, { passive: true });
    window.addEventListener('pointerleave', onPointerLeave, { passive: true });

    let rafId = 0;
    let timerId = 0;
    let isPaused = document.hidden;
    let lastTime = performance.now();
    let elapsed = 0;
    let slowFrames = 0;

    const scheduleNext = (delayMs: number) => {
      if (isPaused) return;
      if (delayMs > 0) {
        timerId = window.setTimeout(() => {
          timerId = 0;
          if (!isPaused) rafId = window.requestAnimationFrame(frame);
        }, delayMs);
      } else {
        rafId = window.requestAnimationFrame(frame);
      }
    };

    const onVisibility = () => {
      isPaused = document.hidden;
      if (!isPaused && rafId === 0 && timerId === 0) {
        lastTime = performance.now();
        scheduleNext(0);
      }
    };
    document.addEventListener('visibilitychange', onVisibility);

    const WAKE_RADIUS = 136;
    const WAKE_RADIUS_SQ = WAKE_RADIUS * WAKE_RADIUS;

    const frame = (now: number) => {
      rafId = 0;
      if (isPaused) return;

      const rawDt = now - lastTime;
      lastTime = now;

      if (rawDt > 34) slowFrames = Math.min(slowFrames + 1, 10);
      else if (slowFrames > 0) slowFrames -= 1;

      const dt = Math.min(Math.max(rawDt, 8), 50) / 16.6667;
      elapsed += dt;

      pointerVx *= 0.9;
      pointerVy *= 0.9;

      const breeze = Math.sin(elapsed * 0.007) * 0.14 + Math.sin(elapsed * 0.0026) * 0.08;

      for (let i = 0; i < petals.length; i++) {
        const p = petals[i];
        p.swayPhase += p.swayFreq * dt;
        p.tumblePhase += p.tumbleSpeed * dt;

        if (pointerX > -5000) {
          const dx = p.x - pointerX;
          const dy = p.y - pointerY;
          const distSq = dx * dx + dy * dy;
          if (distSq > 4 && distSq < WAKE_RADIUS_SQ) {
            const dist = Math.sqrt(distSq);
            const falloff = (1 - dist / WAKE_RADIUS) * (0.55 + p.depth * 0.45);
            const repel = falloff * 0.22;
            p.impulseX += ((dx / dist) * repel + pointerVx * 0.03 * falloff) * dt;
            p.impulseY += ((dy / dist) * repel + pointerVy * 0.03 * falloff) * dt;
          }
        }

        p.impulseX *= Math.pow(0.93, dt);
        p.impulseY *= Math.pow(0.93, dt);
        p.rotation += (p.rotSpeed + Math.sin(p.swayPhase) * 0.0025 + p.impulseX * 0.012) * dt;

        p.x += (p.vx + breeze * p.depth + Math.sin(p.swayPhase) * p.swayAmp + p.impulseX) * dt;
        p.y += (p.vy + Math.cos(p.swayPhase * 0.7) * 0.07 + p.impulseY) * dt;

        if (p.y > height + 24 || p.x < -32 || p.x > width + 72) {
          petals[i] = createPetal(width, height, false);
        }
      }

      drawAll();
      scheduleNext(slowFrames >= 2 ? 64 : 0);
    };

    drawAll();
    scheduleNext(0);

    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      if (timerId) window.clearTimeout(timerId);
      window.removeEventListener('resize', resize);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerleave', onPointerLeave);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, []);

  return (
    <div
      aria-hidden="true"
      data-testid="sakura-backdrop"
      className="fixed inset-0 overflow-hidden pointer-events-none select-none"
      style={{ zIndex: 0 }}
    >
      <div
        ref={parallaxRef}
        className="sakura-horizon-wrap absolute inset-0"
        style={{
          transform: 'scale(1.03)',
          backgroundColor: 'var(--wallpaper-bg)',
        }}
      >
        <img
          src={WALLPAPER_SRC}
          alt=""
          referrerPolicy="no-referrer"
          className="sakura-horizon-img w-full h-full object-cover object-right-top"
        />
      </div>

      {/* Asymmetric Left-to-Right Editorial Veil (Crisp Ink Left, Living Sakura Right) */}
      <div className="absolute inset-0" style={{ background: 'var(--veil-gradient)' }} />
      <div className="washi-micro-texture absolute inset-0" />

      {/* Cursor-Reactive Falling Sakura Petals */}
      <canvas
        ref={canvasRef}
        data-testid="sakura-petals-canvas"
        className="fixed inset-0 pointer-events-none"
        style={{ zIndex: 1 }}
      />
    </div>
  );
}
