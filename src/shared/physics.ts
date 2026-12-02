import {
  BALL_RADIUS,
  FOOT_SPOT_X,
  FOOT_SPOT_Y,
  HEAD_STRING_X,
  POCKETS,
  TABLE_HEIGHT,
  TABLE_WIDTH,
  getBallGroup,
  isPlayerOnEightBall,
} from './types.ts';
import type {
  AimPreview,
  BallGroup,
  BallState,
  ShotParams,
  ShotTelemetry,
  SoundEvent,
  SpinVector,
} from './types.ts';

export const FIXED_DT = 1 / 240; // High-precision sub-step (4 substeps per 60fps frame)
export const MAX_SHOT_SPEED = 1880; // px/sec — crisp tournament break speed
export const MIN_SHOT_SPEED = 95;
const BALL_RESTITUTION = 0.96;
const RAIL_RESTITUTION = 0.84;
const SPIN_FOLLOW_FACTOR = 0.5;
const RAIL_ENGLISH_FACTOR = 0.36;
const LINEAR_DRAG = 0.36; // fast Simonis tournament cloth drag
const ROLLING_FRICTION = 78; // smooth rolling deceleration (px/s^2)
const STOP_SPEED = 3.8;

export interface PhysicsContext {
  cueSpin: SpinVector;
  spinAppliedOnFirstHit: boolean;
  telemetry: ShotTelemetry;
}

export function createPhysicsContext(spin: SpinVector): PhysicsContext {
  return {
    cueSpin: { x: clamp(spin.x, -1, 1), y: clamp(spin.y, -1, 1) },
    spinAppliedOnFirstHit: false,
    telemetry: {
      firstHitBallId: null,
      pocketedOrder: [],
      railHitAfterFirstContact: false,
      numberedBallsHitRail: [],
    },
  };
}

export function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function makeIdentityBall(id: number, x: number, y: number): BallState {
  // Give each ball a nice readable initial orientation so numbers face upward/slightly varied
  const angle = (id * 0.73) % (Math.PI * 2);
  return {
    id,
    x,
    y,
    vx: 0,
    vy: 0,
    pocketed: false,
    pocketId: null,
    qx: Math.sin(angle * 0.15) * 0.12,
    qy: Math.cos(angle * 0.15) * 0.12,
    qz: 0,
    qw: 0.99,
  };
}

export function cloneBalls(balls: BallState[]): BallState[] {
  return balls.map((b) => ({ ...b }));
}

/**
 * Generates an official 8-Ball Pool triangle rack:
 * - 8-ball at center (row 3, col 2 -> index 4)
 * - Back corners (indices 10 and 14) are guaranteed 1 solid + 1 stripe
 * - Remaining balls distributed cleanly for crisp break action
 */
export function createInitialBalls(seed = 1): BallState[] {
  const solids = [1, 2, 3, 4, 5, 6, 7];
  const stripes = [9, 10, 11, 12, 13, 14, 15];

  // Deterministic pseudo-random shuffle based on seed so server & clients can match if needed
  let s = seed | 0;
  const nextRand = () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };

  const shuffle = (arr: number[]) => {
    const a = [...arr];
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(nextRand() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  };

  const shSolids = shuffle(solids);
  const shStripes = shuffle(stripes);

  // Build 15 rack slots:
  // Index 0 = apex (row 0)
  // Index 4 = center (row 2, middle) -> 8-ball
  // Index 10 = back-top corner (row 4, col 0) -> solid
  // Index 14 = back-bottom corner (row 4, col 4) -> stripe
  const rackIds = new Array<number>(15).fill(0);
  rackIds[4] = 8;
  rackIds[10] = shSolids.pop()!;
  rackIds[14] = shStripes.pop()!;

  // Put 1-ball at apex if still available, else first solid
  const apexIdx = shSolids.indexOf(1);
  if (apexIdx >= 0) {
    rackIds[0] = shSolids.splice(apexIdx, 1)[0];
  } else {
    rackIds[0] = shSolids.pop()!;
  }

  const remaining = shuffle([...shSolids, ...shStripes]);
  for (let i = 0; i < 15; i++) {
    if (rackIds[i] === 0) {
      rackIds[i] = remaining.pop()!;
    }
  }

  const balls: BallState[] = [];
  // Cue ball behind head string
  balls.push(makeIdentityBall(0, HEAD_STRING_X - 24, TABLE_HEIGHT / 2));

  const spacing = BALL_RADIUS * 2 + 0.06;
  const colStep = spacing * Math.cos(Math.PI / 6); // sqrt(3)/2

  let slot = 0;
  for (let row = 0; row < 5; row++) {
    const x = FOOT_SPOT_X + row * colStep;
    const startY = FOOT_SPOT_Y - (row * spacing) / 2;
    for (let col = 0; col <= row; col++) {
      const y = startY + col * spacing;
      balls.push(makeIdentityBall(rackIds[slot], x, y));
      slot++;
    }
  }

  return balls;
}

export function applyShotImpulse(balls: BallState[], shot: ShotParams): PhysicsContext {
  const cue = balls.find((b) => b.id === 0);
  const ctx = createPhysicsContext(shot.spin);
  if (!cue || cue.pocketed) return ctx;

  const clampedPower = clamp(shot.power, 0.04, 1);
  // Non-linear power curve gives fine control at low power and explosive breaks at high power
  const speed = MIN_SHOT_SPEED + Math.pow(clampedPower, 1.38) * (MAX_SHOT_SPEED - MIN_SHOT_SPEED);
  cue.vx = Math.cos(shot.angle) * speed;
  cue.vy = Math.sin(shot.angle) * speed;
  return ctx;
}

function rotateBallQuaternion(ball: BallState, dx: number, dy: number): void {
  const dist = Math.hypot(dx, dy);
  if (dist < 1e-6) return;

  // Rolling axis is perpendicular to velocity in XY plane: (-dy, dx, 0)
  const ax = -dy / dist;
  const ay = dx / dist;
  const angle = dist / BALL_RADIUS;
  const half = angle * 0.5;
  const s = Math.sin(half);
  const c = Math.cos(half);

  // Delta quaternion dq = (ax*s, ay*s, 0, c)
  const dqx = ax * s;
  const dqy = ay * s;
  const dqw = c;

  // q' = dq * q
  const nx = dqw * ball.qx + dqx * ball.qw - dqy * ball.qz;
  const ny = dqw * ball.qy + dqy * ball.qw + dqx * ball.qz;
  const nz = dqw * ball.qz + dqx * ball.qy - dqy * ball.qx;
  const nw = dqw * ball.qw - dqx * ball.qx - dqy * ball.qy;

  const len = Math.hypot(nx, ny, nz, nw) || 1;
  ball.qx = nx / len;
  ball.qy = ny / len;
  ball.qz = nz / len;
  ball.qw = nw / len;
}

/**
 * Checks whether a ball is near a pocket opening so cushion collision skips the pocket gap.
 */
function isNearPocketMouth(x: number, y: number): boolean {
  // Corner mouths leading into recessed wall pockets
  const cornerMouth = 39;
  const sideMouth = 30;
  if (x < cornerMouth && y < cornerMouth) return true;
  if (x > TABLE_WIDTH - cornerMouth && y < cornerMouth) return true;
  if (x < cornerMouth && y > TABLE_HEIGHT - cornerMouth) return true;
  if (x > TABLE_WIDTH - cornerMouth && y > TABLE_HEIGHT - cornerMouth) return true;

  // Top/bottom side pocket mouths
  if (Math.abs(x - TABLE_WIDTH / 2) < sideMouth && (y < 24 || y > TABLE_HEIGHT - 24)) {
    return true;
  }
  return false;
}

// Rounded pocket jaw knuckles aligned with the angled cushion jaws
const POCKET_KNUCKLES: Array<{ x: number; y: number; r: number }> = [
  // Top-left corner jaws
  { x: 42, y: -2, r: 5 },
  { x: -2, y: 42, r: 5 },
  // Top-right corner jaws
  { x: TABLE_WIDTH - 42, y: -2, r: 5 },
  { x: TABLE_WIDTH + 2, y: 42, r: 5 },
  // Bottom-left corner jaws
  { x: 42, y: TABLE_HEIGHT + 2, r: 5 },
  { x: -2, y: TABLE_HEIGHT - 42, r: 5 },
  // Bottom-right corner jaws
  { x: TABLE_WIDTH - 42, y: TABLE_HEIGHT + 2, r: 5 },
  { x: TABLE_WIDTH + 2, y: TABLE_HEIGHT - 42, r: 5 },
  // Top side pocket jaws
  { x: TABLE_WIDTH / 2 - 33, y: -2, r: 4.5 },
  { x: TABLE_WIDTH / 2 + 33, y: -2, r: 4.5 },
  // Bottom side pocket jaws
  { x: TABLE_WIDTH / 2 - 33, y: TABLE_HEIGHT + 2, r: 4.5 },
  { x: TABLE_WIDTH / 2 + 33, y: TABLE_HEIGHT + 2, r: 4.5 },
];

export function stepPhysics(
  balls: BallState[],
  ctx: PhysicsContext,
  dt = FIXED_DT,
  sounds?: SoundEvent[]
): boolean {
  let anyMoving = false;

  // 1. Integrate positions & apply cloth friction
  for (let i = 0; i < balls.length; i++) {
    const b = balls[i];
    if (b.pocketed) continue;

    const speed = Math.hypot(b.vx, b.vy);
    if (speed > 0) {
      const dx = b.vx * dt;
      const dy = b.vy * dt;
      b.x += dx;
      b.y += dy;
      rotateBallQuaternion(b, dx, dy);

      // Exponential + constant rolling resistance
      const dragFactor = Math.max(0, 1 - LINEAR_DRAG * dt);
      let newSpeed = speed * dragFactor - ROLLING_FRICTION * dt;

      // Apply subtle ongoing follow/draw curve on cue ball right after impact
      if (b.id === 0 && ctx.spinAppliedOnFirstHit && Math.abs(ctx.cueSpin.y) > 0.05) {
        ctx.cueSpin.y *= Math.max(0, 1 - 4.2 * dt);
      }

      if (newSpeed <= STOP_SPEED) {
        b.vx = 0;
        b.vy = 0;
      } else {
        const scale = newSpeed / speed;
        b.vx *= scale;
        b.vy *= scale;
        anyMoving = true;
      }
    }
  }

  // 2. Check pockets first so balls entering mouths drop cleanly
  for (let i = 0; i < balls.length; i++) {
    const b = balls[i];
    if (b.pocketed) continue;

    for (let p = 0; p < POCKETS.length; p++) {
      const pocket = POCKETS[p];
      const dx = pocket.x - b.x;
      const dy = pocket.y - b.y;
      const dist = Math.hypot(dx, dy);

      if (dist < pocket.radius) {
        const speed = Math.hypot(b.vx, b.vy);
        b.pocketed = true;
        b.pocketId = pocket.id;
        b.x = pocket.x;
        b.y = pocket.y;
        b.vx = 0;
        b.vy = 0;
        ctx.telemetry.pocketedOrder.push({ ballId: b.id, pocketId: pocket.id });
        if (sounds) {
          sounds.push({
            type: 'pocket',
            intensity: clamp(speed / 700 + 0.35, 0.35, 1),
            ballId: b.id,
            pocketId: pocket.id,
          });
        }
        break;
      } else if (dist < pocket.radius + 9) {
        // Gentle lip gravity right on the bevel edge of the pocket slate
        const pull = 280 * dt;
        b.vx += (dx / dist) * pull;
        b.vy += (dy / dist) * pull;
        anyMoving = true;
      }
    }
  }

  // 3. Cushion wall collisions (skipping pocket mouths)
  for (let i = 0; i < balls.length; i++) {
    const b = balls[i];
    if (b.pocketed) continue;

    let hitRail = false;
    let impactSpeed = 0;
    const nearMouth = isNearPocketMouth(b.x, b.y);

    if (!nearMouth) {
      if (b.x - BALL_RADIUS < 0) {
        b.x = BALL_RADIUS;
        if (b.vx < 0) {
          impactSpeed = Math.abs(b.vx);
          b.vx = -b.vx * RAIL_RESTITUTION;
          // Apply sidespin (English) on cue ball off vertical rail
          if (b.id === 0 && Math.abs(ctx.cueSpin.x) > 0.05) {
            b.vy += ctx.cueSpin.x * impactSpeed * RAIL_ENGLISH_FACTOR;
            ctx.cueSpin.x *= 0.45;
          }
          hitRail = true;
        }
      } else if (b.x + BALL_RADIUS > TABLE_WIDTH) {
        b.x = TABLE_WIDTH - BALL_RADIUS;
        if (b.vx > 0) {
          impactSpeed = Math.abs(b.vx);
          b.vx = -b.vx * RAIL_RESTITUTION;
          if (b.id === 0 && Math.abs(ctx.cueSpin.x) > 0.05) {
            b.vy -= ctx.cueSpin.x * impactSpeed * RAIL_ENGLISH_FACTOR;
            ctx.cueSpin.x *= 0.45;
          }
          hitRail = true;
        }
      }

      if (b.y - BALL_RADIUS < 0) {
        b.y = BALL_RADIUS;
        if (b.vy < 0) {
          impactSpeed = Math.max(impactSpeed, Math.abs(b.vy));
          b.vy = -b.vy * RAIL_RESTITUTION;
          if (b.id === 0 && Math.abs(ctx.cueSpin.x) > 0.05) {
            b.vx -= ctx.cueSpin.x * impactSpeed * RAIL_ENGLISH_FACTOR;
            ctx.cueSpin.x *= 0.45;
          }
          hitRail = true;
        }
      } else if (b.y + BALL_RADIUS > TABLE_HEIGHT) {
        b.y = TABLE_HEIGHT - BALL_RADIUS;
        if (b.vy > 0) {
          impactSpeed = Math.max(impactSpeed, Math.abs(b.vy));
          b.vy = -b.vy * RAIL_RESTITUTION;
          if (b.id === 0 && Math.abs(ctx.cueSpin.x) > 0.05) {
            b.vx += ctx.cueSpin.x * impactSpeed * RAIL_ENGLISH_FACTOR;
            ctx.cueSpin.x *= 0.45;
          }
          hitRail = true;
        }
      }
    } else {
      // Pocket knuckle collisions + hard outer safety boundary
      for (let k = 0; k < POCKET_KNUCKLES.length; k++) {
        const kn = POCKET_KNUCKLES[k];
        const dx = b.x - kn.x;
        const dy = b.y - kn.y;
        const dist = Math.hypot(dx, dy);
        const minDist = BALL_RADIUS + kn.r;
        if (dist > 0 && dist < minDist) {
          const nx = dx / dist;
          const ny = dy / dist;
          const overlap = minDist - dist;
          b.x += nx * overlap;
          b.y += ny * overlap;
          const vn = b.vx * nx + b.vy * ny;
          if (vn < 0) {
            impactSpeed = Math.max(impactSpeed, -vn);
            b.vx -= (1 + RAIL_RESTITUTION * 0.92) * vn * nx;
            b.vy -= (1 + RAIL_RESTITUTION * 0.92) * vn * ny;
            hitRail = true;
          }
        }
      }

      // Hard outer pocket-throat safety boundary behind the recessed wall pockets
      const margin = 18;
      if (b.x < -margin) {
        b.x = -margin;
        b.vx = Math.abs(b.vx) * 0.55;
      } else if (b.x > TABLE_WIDTH + margin) {
        b.x = TABLE_WIDTH + margin;
        b.vx = -Math.abs(b.vx) * 0.55;
      }
      if (b.y < -margin) {
        b.y = -margin;
        b.vy = Math.abs(b.vy) * 0.55;
      } else if (b.y > TABLE_HEIGHT + margin) {
        b.y = TABLE_HEIGHT + margin;
        b.vy = -Math.abs(b.vy) * 0.55;
      }
    }

    if (hitRail) {
      if (ctx.telemetry.firstHitBallId !== null) {
        ctx.telemetry.railHitAfterFirstContact = true;
      }
      if (b.id > 0 && !ctx.telemetry.numberedBallsHitRail.includes(b.id)) {
        ctx.telemetry.numberedBallsHitRail.push(b.id);
      }
      if (sounds && impactSpeed > 18) {
        sounds.push({
          type: 'rail',
          intensity: clamp(impactSpeed / 950, 0.08, 1),
          ballId: b.id,
        });
      }
    }
  }

  // 4. Ball-to-Ball elastic collisions (2 passes for crisp rack break energy transfer)
  const minDist = BALL_RADIUS * 2;
  const minDistSq = minDist * minDist;

  for (let pass = 0; pass < 2; pass++) {
    for (let i = 0; i < balls.length; i++) {
      const a = balls[i];
      if (a.pocketed) continue;

      for (let j = i + 1; j < balls.length; j++) {
        const b = balls[j];
        if (b.pocketed) continue;

        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const distSq = dx * dx + dy * dy;

        if (distSq < minDistSq && distSq > 1e-8) {
          const dist = Math.sqrt(distSq);
          const nx = dx / dist;
          const ny = dy / dist;

          // Positional separation
          const overlap = (minDist - dist) * 0.502;
          a.x -= nx * overlap;
          a.y -= ny * overlap;
          b.x += nx * overlap;
          b.y += ny * overlap;

          // Record first ball hit by cue ball
          if (ctx.telemetry.firstHitBallId === null) {
            if (a.id === 0) ctx.telemetry.firstHitBallId = b.id;
            else if (b.id === 0) ctx.telemetry.firstHitBallId = a.id;
          }

          // Relative velocity along normal
          const rvx = a.vx - b.vx;
          const rvy = a.vy - b.vy;
          const velAlongNormal = rvx * nx + rvy * ny;

          if (velAlongNormal > 0) {
            const preCueVx = a.id === 0 ? a.vx : b.id === 0 ? b.vx : 0;
            const preCueVy = a.id === 0 ? a.vy : b.id === 0 ? b.vy : 0;
            const preCueSpeed = Math.hypot(preCueVx, preCueVy);

            const impulse = (1 + BALL_RESTITUTION) * 0.5 * velAlongNormal;
            a.vx -= impulse * nx;
            a.vy -= impulse * ny;
            b.vx += impulse * nx;
            b.vy += impulse * ny;

            // Apply Topspin (Follow) / Backspin (Draw) on first cue ball impact
            if (!ctx.spinAppliedOnFirstHit && (a.id === 0 || b.id === 0)) {
              ctx.spinAppliedOnFirstHit = true;
              const cue = a.id === 0 ? a : b;
              if (preCueSpeed > 25 && Math.abs(ctx.cueSpin.y) > 0.04) {
                const dirX = preCueVx / preCueSpeed;
                const dirY = preCueVy / preCueSpeed;
                const fullness = clamp(velAlongNormal / preCueSpeed, 0.25, 1);
                const spinBoost = ctx.cueSpin.y * preCueSpeed * SPIN_FOLLOW_FACTOR * fullness;
                cue.vx += dirX * spinBoost;
                cue.vy += dirY * spinBoost;
              }
            }

            if (sounds && velAlongNormal > 12) {
              sounds.push({
                type: 'ball',
                intensity: clamp(velAlongNormal / 980, 0.08, 1),
              });
            }
            anyMoving = true;
          }
        }
      }
    }
  }

  return anyMoving;
}

/**
 * Runs a full shot to completion synchronously (used by authoritative server & bot lookahead).
 */
export function simulateFullShot(
  initialBalls: BallState[],
  shot: ShotParams,
  maxSeconds = 18
): { balls: BallState[]; telemetry: ShotTelemetry } {
  const balls = cloneBalls(initialBalls);
  const ctx = applyShotImpulse(balls, shot);
  const maxSteps = Math.ceil(maxSeconds / FIXED_DT);

  for (let step = 0; step < maxSteps; step++) {
    const moving = stepPhysics(balls, ctx, FIXED_DT);
    if (!moving) break;
  }

  // Zero any tiny residual velocities
  for (const b of balls) {
    b.vx = 0;
    b.vy = 0;
  }

  return { balls, telemetry: ctx.telemetry };
}

export function isValidCueBallPosition(
  balls: BallState[],
  x: number,
  y: number,
  kitchenOnly: boolean
): boolean {
  const pad = BALL_RADIUS + 2;
  const maxX = kitchenOnly ? HEAD_STRING_X - BALL_RADIUS : TABLE_WIDTH - pad;
  if (x < pad || x > maxX || y < pad || y > TABLE_HEIGHT - pad) {
    return false;
  }

  // Don't drop directly into a pocket
  for (const p of POCKETS) {
    if (Math.hypot(x - p.x, y - p.y) < p.radius + BALL_RADIUS * 0.7) {
      return false;
    }
  }

  const minDist = BALL_RADIUS * 2 + 1.5;
  for (const b of balls) {
    if (b.id === 0 || b.pocketed) continue;
    if (Math.hypot(x - b.x, y - b.y) < minDist) {
      return false;
    }
  }

  return true;
}

export function findValidCueBallPosition(
  balls: BallState[],
  preferredX: number,
  preferredY: number,
  kitchenOnly: boolean
): { x: number; y: number } {
  const pad = BALL_RADIUS + 2;
  const maxX = kitchenOnly ? HEAD_STRING_X - BALL_RADIUS : TABLE_WIDTH - pad;
  const cx = clamp(preferredX, pad, maxX);
  const cy = clamp(preferredY, pad, TABLE_HEIGHT - pad);

  if (isValidCueBallPosition(balls, cx, cy, kitchenOnly)) {
    return { x: cx, y: cy };
  }

  // Spiral search for nearest valid spot
  for (let r = 8; r <= 300; r += 8) {
    const steps = Math.max(12, Math.floor((2 * Math.PI * r) / 14));
    for (let i = 0; i < steps; i++) {
      const a = (i / steps) * Math.PI * 2;
      const tx = cx + Math.cos(a) * r;
      const ty = cy + Math.sin(a) * r;
      if (isValidCueBallPosition(balls, tx, ty, kitchenOnly)) {
        return { x: tx, y: ty };
      }
    }
  }

  return { x: HEAD_STRING_X - 30, y: TABLE_HEIGHT / 2 };
}

export function findSpotForEightBall(balls: BallState[]): { x: number; y: number } {
  // Standard foot spot, shifting along long string toward foot rail if occupied
  for (let offset = 0; offset < 220; offset += 6) {
    const x = FOOT_SPOT_X + offset;
    const y = FOOT_SPOT_Y;
    if (x > TABLE_WIDTH - BALL_RADIUS - 4) break;
    const blocked = balls.some(
      (b) => b.id !== 8 && !b.pocketed && Math.hypot(b.x - x, b.y - y) < BALL_RADIUS * 2 + 1
    );
    if (!blocked) return { x, y };
  }
  return findValidCueBallPosition(balls, FOOT_SPOT_X, FOOT_SPOT_Y, false);
}

function tracePredictedSegment(
  balls: BallState[],
  startX: number,
  startY: number,
  dirX: number,
  dirY: number,
  maxLen: number,
  ignoreIds: number[]
): { endX: number; endY: number; pocketId: number | null } {
  const pad = BALL_RADIUS;
  let bestT = maxLen;
  let hitPocketId: number | null = null;

  // 1. Check wall bounds
  if (dirX < -1e-6) {
    const t = (pad - startX) / dirX;
    if (t > 0 && t < bestT) bestT = t;
  } else if (dirX > 1e-6) {
    const t = (TABLE_WIDTH - pad - startX) / dirX;
    if (t > 0 && t < bestT) bestT = t;
  }
  if (dirY < -1e-6) {
    const t = (pad - startY) / dirY;
    if (t > 0 && t < bestT) bestT = t;
  } else if (dirY > 1e-6) {
    const t = (TABLE_HEIGHT - pad - startY) / dirY;
    if (t > 0 && t < bestT) bestT = t;
  }

  // 2. Check other balls blocking the path
  const combinedR = BALL_RADIUS * 2;
  const combinedRSq = combinedR * combinedR;
  for (const b of balls) {
    if (b.pocketed || ignoreIds.includes(b.id)) continue;
    const ocX = b.x - startX;
    const ocY = b.y - startY;
    const proj = ocX * dirX + ocY * dirY;
    if (proj <= 0) continue;
    const perpSq = ocX * ocX + ocY * ocY - proj * proj;
    if (perpSq >= combinedRSq) continue;
    const t = proj - Math.sqrt(combinedRSq - perpSq);
    if (t > 0 && t < bestT) {
      bestT = t;
    }
  }

  // 3. Check pockets along the segment (allow pocket reach slightly beyond wall pad)
  for (const p of POCKETS) {
    const ocX = p.x - startX;
    const ocY = p.y - startY;
    const proj = ocX * dirX + ocY * dirY;
    if (proj <= 0 || proj > Math.min(maxLen, bestT + 26)) continue;
    const perpSq = ocX * ocX + ocY * ocY - proj * proj;
    const catchR = p.radius * 0.88;
    if (perpSq <= catchR * catchR) {
      const t = Math.max(0, proj - Math.sqrt(catchR * catchR - perpSq));
      if (t <= bestT + 18) {
        bestT = proj;
        hitPocketId = p.id;
      }
    }
  }

  return {
    endX: startX + dirX * bestT,
    endY: startY + dirY * bestT,
    pocketId: hitPocketId,
  };
}

/**
 * Computes exact swept-circle aiming guideline with live Follow/Draw/English spin prediction.
 */
export function computeAimPreview(
  balls: BallState[],
  angle: number,
  playerGroup: BallGroup,
  isBreak: boolean,
  spin: SpinVector = { x: 0, y: 0 }
): AimPreview | null {
  const cue = balls.find((b) => b.id === 0);
  if (!cue || cue.pocketed) return null;

  const dx = Math.cos(angle);
  const dy = Math.sin(angle);
  const pad = BALL_RADIUS;
  const safeSpinX = clamp(spin.x, -1, 1);
  const safeSpinY = clamp(spin.y, -1, 1);

  // 1. Distance to walls
  let wallT = Infinity;
  let wallNormalX = 0;
  let wallNormalY = 0;

  if (dx < -1e-6) {
    const t = (pad - cue.x) / dx;
    if (t > 0 && t < wallT) {
      wallT = t;
      wallNormalX = 1;
      wallNormalY = 0;
    }
  } else if (dx > 1e-6) {
    const t = (TABLE_WIDTH - pad - cue.x) / dx;
    if (t > 0 && t < wallT) {
      wallT = t;
      wallNormalX = -1;
      wallNormalY = 0;
    }
  }

  if (dy < -1e-6) {
    const t = (pad - cue.y) / dy;
    if (t > 0 && t < wallT) {
      wallT = t;
      wallNormalX = 0;
      wallNormalY = 1;
    }
  } else if (dy > 1e-6) {
    const t = (TABLE_HEIGHT - pad - cue.y) / dy;
    if (t > 0 && t < wallT) {
      wallT = t;
      wallNormalX = 0;
      wallNormalY = -1;
    }
  }

  // 2. Swept circle intersection against every unpocketed object ball (radius = 2 * BALL_RADIUS)
  const combinedR = BALL_RADIUS * 2;
  const combinedRSq = combinedR * combinedR;
  let bestBallT = Infinity;
  let hitBall: BallState | null = null;

  for (const b of balls) {
    if (b.id === 0 || b.pocketed) continue;
    const ocX = b.x - cue.x;
    const ocY = b.y - cue.y;
    const proj = ocX * dx + ocY * dy;
    if (proj <= 0) continue;

    const perpSq = ocX * ocX + ocY * ocY - proj * proj;
    if (perpSq >= combinedRSq) continue;

    const thc = Math.sqrt(combinedRSq - perpSq);
    const t = proj - thc;
    if (t > 0 && t < bestBallT) {
      bestBallT = t;
      hitBall = b;
    }
  }

  if (hitBall && bestBallT < wallT) {
    const endX = cue.x + dx * bestBallT;
    const endY = cue.y + dy * bestBallT;

    // Direction the object ball travels (line of centers from ghost ball to target ball)
    const tx = hitBall.x - endX;
    const ty = hitBall.y - endY;
    const tLen = Math.hypot(tx, ty) || 1;
    const targetDirX = tx / tLen;
    const targetDirY = ty / tLen;

    // Trace object ball trajectory cleanly (short skill-based tip, stops at rails/balls)
    const targetTrace = tracePredictedSegment(
      balls,
      hitBall.x,
      hitBall.y,
      targetDirX,
      targetDirY,
      68,
      [0, hitBall.id]
    );

    // Exact post-impact cue ball velocity including Follow (topspin) / Draw (backspin)
    const dot = dx * targetDirX + dy * targetDirY;
    const impulse = (1 + BALL_RESTITUTION) * 0.5 * dot;
    let postCueVx = dx - impulse * targetDirX;
    let postCueVy = dy - impulse * targetDirY;

    const hasFollowDraw = Math.abs(safeSpinY) > 0.04;
    if (hasFollowDraw) {
      const fullness = clamp(dot, 0.25, 1);
      const spinBoost = safeSpinY * SPIN_FOLLOW_FACTOR * fullness;
      postCueVx += dx * spinBoost;
      postCueVy += dy * spinBoost;
    }

    const postSpeed = Math.hypot(postCueVx, postCueVy);
    let cueDeflectX = 0;
    let cueDeflectY = 0;
    let cueDeflectEndX = endX;
    let cueDeflectEndY = endY;
    let cueScratchRisk = false;

    if (postSpeed > 0.04) {
      cueDeflectX = postCueVx / postSpeed;
      cueDeflectY = postCueVy / postSpeed;
      const cueGuideLen = clamp(postSpeed * 42, 12, 38);
      const cueTrace = tracePredictedSegment(
        balls,
        endX,
        endY,
        cueDeflectX,
        cueDeflectY,
        cueGuideLen,
        [0, hitBall.id]
      );
      cueDeflectEndX = cueTrace.endX;
      cueDeflectEndY = cueTrace.endY;
      cueScratchRisk = false;
    }

    // Check target legality for red-X indicator
    const onEight = isPlayerOnEightBall(balls, playerGroup);
    let isLegalTarget = true;
    if (!isBreak) {
      if (playerGroup === null) {
        isLegalTarget = hitBall.id !== 8;
      } else if (onEight) {
        isLegalTarget = hitBall.id === 8;
      } else {
        isLegalTarget = getBallGroup(hitBall.id) === playerGroup;
      }
    }

    return {
      startX: cue.x,
      startY: cue.y,
      endX,
      endY,
      hitBallId: hitBall.id,
      hitBallX: hitBall.x,
      hitBallY: hitBall.y,
      targetDirX,
      targetDirY,
      targetEndX: targetTrace.endX,
      targetEndY: targetTrace.endY,
      targetPocketId: targetTrace.pocketId,
      cueDeflectX,
      cueDeflectY,
      cueDeflectEndX,
      cueDeflectEndY,
      cueDeflectStrength: clamp(postSpeed, 0, 1),
      cueScratchRisk,
      isLegalTarget,
      hitWall: false,
      hasSpinEffect: hasFollowDraw,
    };
  }

  // Hit wall — factor in exact Left / Right English sidespin rebound!
  const endX = cue.x + dx * wallT;
  const endY = cue.y + dy * wallT;

  let rvx = dx;
  let rvy = dy;
  const hasEnglish = Math.abs(safeSpinX) > 0.05;

  if (wallNormalX === 1) {
    rvx = -dx * RAIL_RESTITUTION;
    if (hasEnglish) rvy += safeSpinX * Math.abs(dx) * RAIL_ENGLISH_FACTOR;
  } else if (wallNormalX === -1) {
    rvx = -dx * RAIL_RESTITUTION;
    if (hasEnglish) rvy -= safeSpinX * Math.abs(dx) * RAIL_ENGLISH_FACTOR;
  } else if (wallNormalY === 1) {
    rvy = -dy * RAIL_RESTITUTION;
    if (hasEnglish) rvx -= safeSpinX * Math.abs(dy) * RAIL_ENGLISH_FACTOR;
  } else if (wallNormalY === -1) {
    rvy = -dy * RAIL_RESTITUTION;
    if (hasEnglish) rvx += safeSpinX * Math.abs(dy) * RAIL_ENGLISH_FACTOR;
  }

  const rLen = Math.hypot(rvx, rvy) || 1;
  const refX = rvx / rLen;
  const refY = rvy / rLen;

  const wallTrace = tracePredictedSegment(balls, endX, endY, refX, refY, 28, [0]);

  return {
    startX: cue.x,
    startY: cue.y,
    endX,
    endY,
    hitBallId: null,
    isLegalTarget: true,
    hitWall: true,
    wallReflectX: refX,
    wallReflectY: refY,
    wallReflectEndX: wallTrace.endX,
    wallReflectEndY: wallTrace.endY,
    hasSpinEffect: hasEnglish,
  };
}
