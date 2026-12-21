export type RunStepVisualState = 'done' | 'active' | 'pending' | 'failed';

export function formatElapsedDuration(startIso: string | null | undefined, endMsOrIso?: number | string | null): string {
  if (!startIso) return '';
  const startMs = Date.parse(startIso);
  if (!Number.isFinite(startMs)) return '';

  let endMs = Date.now();
  if (typeof endMsOrIso === 'number' && Number.isFinite(endMsOrIso)) {
    endMs = endMsOrIso;
  } else if (typeof endMsOrIso === 'string' && endMsOrIso.trim()) {
    const parsed = Date.parse(endMsOrIso);
    if (Number.isFinite(parsed)) endMs = parsed;
  }

  const totalSec = Math.max(0, Math.floor((endMs - startMs) / 1000));
  if (totalSec < 60) return `${totalSec}s`;

  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  if (mins < 60) return secs > 0 ? `${mins}m ${secs}s` : `${mins}m`;

  const hrs = Math.floor(mins / 60);
  const remMins = mins % 60;
  return remMins > 0 ? `${hrs}h ${remMins}m` : `${hrs}h`;
}

export function classifyRunTaskState(rawStatus: string | null | undefined): RunStepVisualState {
  const s = String(rawStatus || '').trim().toLowerCase();
  if (s === 'accepted' || s === 'integrated' || s === 'finished' || s === 'completed' || s === 'done') {
    return 'done';
  }
  if (s === 'failed' || s === 'error' || s === 'rejected' || s === 'cancelled') {
    return 'failed';
  }
  if (s === 'running' || s === 'assigned' || s === 'in_progress' || s === 'reviewing' || s === 'verifying') {
    return 'active';
  }
  return 'pending';
}

export interface ArcadeParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
}

export interface ArcadeSnowflake {
  x: number;
  y: number;
  r: number;
  speed: number;
  drift: number;
}

export interface RelayArcadeState {
  width: number;
  height: number;
  playerX: number;
  aiX: number;
  paddleWidth: number;
  paddleHeight: number;
  ballX: number;
  ballY: number;
  ballVx: number;
  ballVy: number;
  ballRadius: number;
  score: number;
  missed: number;
  maxMissed: number;
  rally: number;
  status: 'playing' | 'gameover';
  particles: ArcadeParticle[];
  snow: ArcadeSnowflake[];
}

export interface ArcadeStepInput {
  dt: number;
  targetPlayerX?: number | null;
  moveDir?: -1 | 0 | 1;
}

const DEFAULT_WIDTH = 440;
const DEFAULT_HEIGHT = 128;

export function createArcadeState(width = DEFAULT_WIDTH, height = DEFAULT_HEIGHT, snowCount = 24): RelayArcadeState {
  const w = Math.max(220, width);
  const h = Math.max(96, height);
  const snow: ArcadeSnowflake[] = [];
  for (let i = 0; i < snowCount; i++) {
    // Deterministic distribution across the viewport
    const seed = (i + 1) * 9301 + 49297;
    const rx = ((seed % 233280) / 233280) * w;
    const ry = (((seed * 7) % 233280) / 233280) * h;
    snow.push({
      x: rx,
      y: ry,
      r: (i % 3 === 0 ? 1.8 : 1.1),
      speed: 14 + (i % 5) * 6,
      drift: ((i % 2 === 0 ? 1 : -1) * (4 + (i % 3) * 3)),
    });
  }

  return {
    width: w,
    height: h,
    playerX: w / 2,
    aiX: w / 2,
    paddleWidth: 56,
    paddleHeight: 6,
    ballX: w / 2,
    ballY: h / 2,
    ballVx: 145,
    ballVy: -102,
    ballRadius: 4.5,
    score: 0,
    missed: 0,
    maxMissed: 3,
    rally: 0,
    status: 'playing',
    particles: [],
    snow,
  };
}

function spawnSparks(x: number, y: number, count: number): ArcadeParticle[] {
  const out: ArcadeParticle[] = [];
  for (let i = 0; i < count; i++) {
    const angle = (Math.PI * 2 * i) / Math.max(1, count);
    const speed = 35 + (i % 3) * 28;
    out.push({
      x,
      y,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
      life: 0.35,
      maxLife: 0.35,
    });
  }
  return out;
}

export function stepArcadeState(prev: RelayArcadeState, input: ArcadeStepInput): RelayArcadeState {
  const dt = Math.min(0.05, Math.max(0.001, input.dt));
  const halfPaddle = prev.paddleWidth / 2;
  const minX = halfPaddle + 8;
  const maxX = Math.max(minX, prev.width - halfPaddle - 8);

  const snow = prev.snow.map((flake) => {
    let nx = flake.x + flake.drift * dt;
    let ny = flake.y + flake.speed * dt;
    if (ny > prev.height + 4) ny = -4;
    if (nx < -4) nx = prev.width + 4;
    if (nx > prev.width + 4) nx = -4;
    return { ...flake, x: nx, y: ny };
  });

  const particles = prev.particles
    .map((p) => ({
      ...p,
      x: p.x + p.vx * dt,
      y: p.y + p.vy * dt,
      life: p.life - dt,
    }))
    .filter((p) => p.life > 0);

  if (prev.status === 'gameover') {
    return { ...prev, snow, particles };
  }

  // Player paddle movement
  let playerX = prev.playerX;
  if (typeof input.targetPlayerX === 'number' && Number.isFinite(input.targetPlayerX)) {
    playerX = playerX + (input.targetPlayerX - playerX) * Math.min(1, dt * 18);
  } else if (input.moveDir) {
    playerX += input.moveDir * 290 * dt;
  }
  playerX = Math.min(maxX, Math.max(minX, playerX));

  // Gentle tracking AI paddle along top edge
  const aiDiff = prev.ballX - prev.aiX;
  const aiSpeed = Math.min(200, Math.abs(aiDiff) * 5.2);
  let aiX = prev.aiX + Math.sign(aiDiff) * Math.min(Math.abs(aiDiff), aiSpeed * dt);
  aiX = Math.min(maxX, Math.max(minX, aiX));

  let ballX = prev.ballX + prev.ballVx * dt;
  let ballY = prev.ballY + prev.ballVy * dt;
  let ballVx = prev.ballVx;
  let ballVy = prev.ballVy;
  let score = prev.score;
  let missed = prev.missed;
  let rally = prev.rally;
  let status: RelayArcadeState['status'] = prev.status;
  let nextParticles = particles;

  // Left/right wall bounce
  if (ballX - prev.ballRadius <= 4) {
    ballX = 4 + prev.ballRadius;
    ballVx = Math.abs(ballVx);
    nextParticles = [...nextParticles, ...spawnSparks(ballX, ballY, 5)];
  } else if (ballX + prev.ballRadius >= prev.width - 4) {
    ballX = prev.width - 4 - prev.ballRadius;
    ballVx = -Math.abs(ballVx);
    nextParticles = [...nextParticles, ...spawnSparks(ballX, ballY, 5)];
  }

  const topPaddleY = 18;
  const bottomPaddleY = prev.height - 16;

  // Top AI paddle bounce
  if (ballVy < 0 && ballY - prev.ballRadius <= topPaddleY + prev.paddleHeight / 2) {
    if (Math.abs(ballX - aiX) <= halfPaddle + 8) {
      ballY = topPaddleY + prev.paddleHeight / 2 + prev.ballRadius;
      ballVy = Math.abs(ballVy);
      const offset = (ballX - aiX) / halfPaddle;
      ballVx = Math.max(-240, Math.min(240, ballVx + offset * 48));
      nextParticles = [...nextParticles, ...spawnSparks(ballX, topPaddleY + 4, 6)];
    } else if (ballY < 0) {
      // Player scored past the top defender
      score += 5;
      rally = 0;
      ballX = prev.width / 2;
      ballY = prev.height / 2;
      ballVx = (ballVx >= 0 ? -1 : 1) * 145;
      ballVy = 104;
      nextParticles = [...nextParticles, ...spawnSparks(prev.width / 2, 16, 10)];
    }
  }

  // Bottom player paddle bounce
  if (ballVy > 0 && ballY + prev.ballRadius >= bottomPaddleY - prev.paddleHeight / 2) {
    if (Math.abs(ballX - playerX) <= halfPaddle + 10) {
      ballY = bottomPaddleY - prev.paddleHeight / 2 - prev.ballRadius;
      const boost = Math.min(1.06, 1.02 + rally * 0.004);
      ballVy = -Math.min(220, Math.abs(ballVy) * boost);
      const offset = (ballX - playerX) / halfPaddle;
      ballVx = Math.max(-250, Math.min(250, ballVx + offset * 68));
      rally += 1;
      score += 1;
      nextParticles = [...nextParticles, ...spawnSparks(ballX, bottomPaddleY - 3, 8)];
    } else if (ballY > prev.height + 6) {
      missed += 1;
      rally = 0;
      if (missed >= prev.maxMissed) {
        status = 'gameover';
      } else {
        ballX = prev.width / 2;
        ballY = prev.height / 2;
        ballVx = (score % 2 === 0 ? 1 : -1) * 145;
        ballVy = -102;
      }
    }
  }

  return {
    ...prev,
    playerX,
    aiX,
    ballX,
    ballY,
    ballVx,
    ballVy,
    score,
    missed,
    rally,
    status,
    particles: nextParticles.slice(-36),
    snow,
  };
}
