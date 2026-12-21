import { useEffect, useRef, useState } from 'react';
import { RotateCcw, X } from 'lucide-react';
import { createArcadeState, stepArcadeState, type RelayArcadeState } from '../../core/relayArcade';

interface RelayArcadeOverlayProps {
  open: boolean;
  onClose: () => void;
}

const BEST_SCORE_KEY = 'uab.relayArcade.bestScore';

function readBestScore(): number {
  try {
    const raw = window.localStorage.getItem(BEST_SCORE_KEY);
    const n = Number(raw || '0');
    return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
  } catch {
    return 0;
  }
}

function writeBestScore(val: number): void {
  try {
    window.localStorage.setItem(BEST_SCORE_KEY, String(Math.floor(val)));
  } catch {
    // Ignore storage quota errors
  }
}

function drawPixelBot(ctx: CanvasRenderingContext2D, x: number, y: number, primary: string, visor: string) {
  const px = Math.round(x);
  const py = Math.round(y);
  // Subtle glow halo
  ctx.fillStyle = primary;
  ctx.globalAlpha = 0.22;
  ctx.beginPath();
  ctx.arc(px, py, 11, 0, Math.PI * 2);
  ctx.fill();
  ctx.globalAlpha = 1;

  // Compact pixel agent sprite
  ctx.fillStyle = '#e2e8f0';
  ctx.fillRect(px - 6, py - 6, 12, 8);
  ctx.fillStyle = visor;
  ctx.fillRect(px - 4, py - 4, 8, 3);
  ctx.fillStyle = primary;
  ctx.fillRect(px - 5, py + 2, 10, 5);
  ctx.fillStyle = '#94a3b8';
  ctx.fillRect(px - 4, py + 7, 3, 2);
  ctx.fillRect(px + 1, py + 7, 3, 2);
}

export function RelayArcadeOverlay({ open, onClose }: RelayArcadeOverlayProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const stateRef = useRef<RelayArcadeState>(createArcadeState(440, 128, 26));
  const targetXRef = useRef<number | null>(null);
  const moveDirRef = useRef<-1 | 0 | 1>(0);
  const [score, setScore] = useState(0);
  const [bestScore, setBestScore] = useState(() => (typeof window !== 'undefined' ? readBestScore() : 0));
  const [missed, setMissed] = useState(0);
  const [status, setStatus] = useState<'playing' | 'gameover'>('playing');

  const resetGame = () => {
    const rect = containerRef.current?.getBoundingClientRect();
    const w = rect?.width ? Math.max(240, Math.floor(rect.width)) : 440;
    const h = rect?.height ? Math.max(108, Math.floor(rect.height)) : 128;
    const reduceMotion =
      typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    stateRef.current = createArcadeState(w, h, reduceMotion ? 8 : 26);
    setScore(0);
    setMissed(0);
    setStatus('playing');
  };

  useEffect(() => {
    if (!open) return;

    const canvas = canvasRef.current;
    const wrap = containerRef.current;
    if (!canvas || !wrap) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const resize = () => {
      const rect = wrap.getBoundingClientRect();
      const w = Math.max(240, Math.floor(rect.width));
      const h = Math.max(108, Math.floor(rect.height));
      canvas.width = Math.floor(w * dpr);
      canvas.height = Math.floor(h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      stateRef.current = {
        ...stateRef.current,
        width: w,
        height: h,
        playerX: Math.min(w - 36, Math.max(36, stateRef.current.playerX)),
        aiX: Math.min(w - 36, Math.max(36, stateRef.current.aiX)),
        ballX: Math.min(w - 8, Math.max(8, stateRef.current.ballX)),
      };
    };

    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const initRect = wrap.getBoundingClientRect();
    stateRef.current = createArcadeState(
      Math.max(240, Math.floor(initRect.width || 440)),
      Math.max(108, Math.floor(initRect.height || 128)),
      reduceMotion ? 8 : 26
    );
    resize();

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'ArrowLeft' || e.key === 'a' || e.key === 'A') {
        moveDirRef.current = -1;
        targetXRef.current = null;
      } else if (e.key === 'ArrowRight' || e.key === 'd' || e.key === 'D') {
        moveDirRef.current = 1;
        targetXRef.current = null;
      } else if (e.key === 'Escape') {
        onClose();
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (
        e.key === 'ArrowLeft' ||
        e.key === 'ArrowRight' ||
        e.key === 'a' ||
        e.key === 'A' ||
        e.key === 'd' ||
        e.key === 'D'
      ) {
        moveDirRef.current = 0;
      }
    };

    window.addEventListener('resize', resize);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);

    let rafId = 0;
    let lastTime = performance.now();
    let lastScore = 0;
    let lastMissed = 0;
    let lastStatus: 'playing' | 'gameover' = 'playing';

    const frame = (now: number) => {
      const dt = (now - lastTime) / 1000;
      lastTime = now;

      const next = stepArcadeState(stateRef.current, {
        dt,
        targetPlayerX: targetXRef.current,
        moveDir: moveDirRef.current,
      });
      stateRef.current = next;

      if (next.score !== lastScore) {
        lastScore = next.score;
        setScore(next.score);
        setBestScore((prev) => {
          if (next.score > prev) {
            writeBestScore(next.score);
            return next.score;
          }
          return prev;
        });
      }
      if (next.missed !== lastMissed) {
        lastMissed = next.missed;
        setMissed(next.missed);
      }
      if (next.status !== lastStatus) {
        lastStatus = next.status;
        setStatus(next.status);
      }

      // Render frosted ice-glass arena
      const w = next.width;
      const h = next.height;
      ctx.clearRect(0, 0, w, h);

      // Center court hairline
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.22)';
      ctx.setLineDash([4, 6]);
      ctx.beginPath();
      ctx.moveTo(12, h / 2);
      ctx.lineTo(w - 12, h / 2);
      ctx.stroke();
      ctx.setLineDash([]);

      // Side corner pixel server racks (ambient motif)
      const drawServerRack = (rx: number, ry: number) => {
        ctx.fillStyle = 'rgba(226, 232, 240, 0.72)';
        ctx.fillRect(rx, ry, 10, 22);
        ctx.fillStyle = '#0f172a';
        ctx.fillRect(rx + 2, ry + 3, 6, 3);
        ctx.fillRect(rx + 2, ry + 8, 6, 3);
        ctx.fillStyle = '#38bdf8';
        ctx.fillRect(rx + 2, ry + 14, 2, 2);
        ctx.fillStyle = '#fb923c';
        ctx.fillRect(rx + 6, ry + 14, 2, 2);
      };
      drawServerRack(10, h / 2 - 11);
      drawServerRack(w - 20, h / 2 - 11);

      // Drifting frost particles
      for (const f of next.snow) {
        ctx.fillStyle = 'rgba(226, 232, 240, 0.45)';
        ctx.beginPath();
        ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
        ctx.fill();
      }

      // Impact sparks
      for (const p of next.particles) {
        const alpha = Math.max(0, p.life / p.maxLife);
        ctx.fillStyle = `rgba(125, 211, 252, ${alpha.toFixed(2)})`;
        ctx.fillRect(p.x - 1.5, p.y - 1.5, 3, 3);
      }

      // AI paddle & pixel defender
      ctx.fillStyle = 'rgba(148, 163, 184, 0.85)';
      ctx.fillRect(next.aiX - next.paddleWidth / 2, 16, next.paddleWidth, next.paddleHeight);
      drawPixelBot(ctx, next.aiX, 11, '#38bdf8', '#0284c7');

      // Player paddle & pixel defender
      ctx.fillStyle = '#f8fafc';
      ctx.fillRect(next.playerX - next.paddleWidth / 2, h - 18, next.paddleWidth, next.paddleHeight);
      drawPixelBot(ctx, next.playerX, h - 25, '#f97316', '#38bdf8');

      // Glowing packet ball
      ctx.fillStyle = 'rgba(56, 189, 248, 0.32)';
      ctx.beginPath();
      ctx.arc(next.ballX, next.ballY, next.ballRadius + 4, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(next.ballX, next.ballY, next.ballRadius, 0, Math.PI * 2);
      ctx.fill();

      rafId = window.requestAnimationFrame(frame);
    };

    rafId = window.requestAnimationFrame(frame);

    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('resize', resize);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [open, onClose]);

  if (!open) return null;

  const handlePointerMove = (clientX: number) => {
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect) return;
    targetXRef.current = clientX - rect.left;
  };

  return (
    <div
      ref={containerRef}
      data-testid="relay-arcade-overlay"
      onMouseMove={(e) => handlePointerMove(e.clientX)}
      onTouchMove={(e) => {
        if (e.touches[0]) handlePointerMove(e.touches[0].clientX);
      }}
      onTouchStart={(e) => {
        if (e.touches[0]) handlePointerMove(e.touches[0].clientX);
      }}
      className="absolute inset-0 z-20 rounded-2xl overflow-hidden bg-slate-900/72 dark:bg-slate-950/78 backdrop-blur-md border border-slate-300/40 dark:border-slate-600/50 shadow-xl select-none touch-none"
    >
      <canvas ref={canvasRef} className="w-full h-full block" />

      {/* Minimal HUD */}
      <div className="pointer-events-none absolute top-2 left-3 right-12 flex items-center gap-3 text-[11px] font-mono text-slate-100/90 tabular-nums">
        <span>Score {score}</span>
        <span aria-hidden="true" className="opacity-45">·</span>
        <span>Best {bestScore}</span>
        <span aria-hidden="true" className="opacity-45">·</span>
        <span>Lives {Math.max(0, 3 - missed)}</span>
      </div>

      <button
        type="button"
        aria-label="Close mini-game"
        onClick={onClose}
        className="absolute top-1.5 right-2 inline-flex items-center justify-center w-7 h-7 rounded-full bg-slate-950/70 text-slate-200 hover:text-white hover:bg-slate-900 transition-colors border border-white/15"
      >
        <X className="w-3.5 h-3.5" aria-hidden="true" />
      </button>

      {status === 'gameover' && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-slate-950/55 backdrop-blur-[2px]">
          <div className="text-xs font-semibold text-white">Round over · Score {score}</div>
          <button
            type="button"
            onClick={resetGame}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-white text-slate-900 hover:bg-slate-100 transition-colors"
          >
            <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Play again</span>
          </button>
        </div>
      )}
    </div>
  );
}
