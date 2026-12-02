import {
  BALL_RADIUS,
  HEAD_STRING_X,
  POCKETS,
  TABLE_HEIGHT,
  TABLE_WIDTH,
  getBallGroup,
  isPlayerOnEightBall,
} from './types.ts';
import type {
  BallGroup,
  BallState,
  BotDifficulty,
  ShotParams,
} from './types.ts';
import {
  clamp,
  findValidCueBallPosition,
  isValidCueBallPosition,
  simulateFullShot,
} from './physics.ts';

interface CandidateShot {
  angle: number;
  power: number;
  spin: { x: number; y: number };
  calledPocket: number | null;
  score: number;
}

const DIFFICULTY_PROFILE: Record<
  BotDifficulty,
  { angleErrorDeg: number; powerError: number; simulateTopK: number; bankSearch: boolean }
> = {
  rookie: { angleErrorDeg: 2.9, powerError: 0.14, simulateTopK: 1, bankSearch: false },
  pro: { angleErrorDeg: 0.9, powerError: 0.06, simulateTopK: 4, bankSearch: true },
  master: { angleErrorDeg: 0.22, powerError: 0.025, simulateTopK: 7, bankSearch: true },
};

function isPathClear(
  balls: BallState[],
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  ignoreIds: number[]
): boolean {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-4) return true;

  const clearance = BALL_RADIUS * 2.02;
  const clearanceSq = clearance * clearance;

  for (const b of balls) {
    if (b.pocketed || ignoreIds.includes(b.id)) continue;
    const t = clamp(((b.x - x1) * dx + (b.y - y1) * dy) / lenSq, 0, 1);
    const px = x1 + t * dx;
    const py = y1 + t * dy;
    const dSq = (b.x - px) ** 2 + (b.y - py) ** 2;
    if (dSq < clearanceSq) return false;
  }
  return true;
}

function getTargetBallIds(balls: BallState[], group: BallGroup): number[] {
  if (group === null) {
    return balls.filter((b) => !b.pocketed && b.id !== 0 && b.id !== 8).map((b) => b.id);
  }
  if (isPlayerOnEightBall(balls, group)) {
    return [8];
  }
  return balls
    .filter((b) => !b.pocketed && getBallGroup(b.id) === group)
    .map((b) => b.id);
}

/**
 * Picks an intelligent Ball-in-Hand placement for the AI bot by aligning behind an easy target ball.
 */
export function chooseBotCueBallPosition(
  balls: BallState[],
  group: BallGroup,
  kitchenOnly: boolean
): { x: number; y: number } {
  if (kitchenOnly) {
    return findValidCueBallPosition(balls, HEAD_STRING_X - 24, TABLE_HEIGHT / 2 + 22, true);
  }

  const targetIds = getTargetBallIds(balls, group);
  let bestPos: { x: number; y: number } | null = null;
  let bestScore = -Infinity;

  for (const id of targetIds) {
    const ball = balls.find((b) => b.id === id);
    if (!ball || ball.pocketed) continue;

    for (const pocket of POCKETS) {
      const px = pocket.x - ball.x;
      const py = pocket.y - ball.y;
      const pDist = Math.hypot(px, py);
      if (pDist < 10) continue;
      if (!isPathClear(balls, ball.x, ball.y, pocket.x, pocket.y, [0, ball.id])) continue;

      const ux = px / pDist;
      const uy = py / pDist;
      // Place cue ball directly behind the target ball for a straight-in shot
      for (const standoff of [110, 165, 78]) {
        const cx = ball.x - ux * standoff;
        const cy = ball.y - uy * standoff;
        if (!isValidCueBallPosition(balls, cx, cy, false)) continue;
        if (!isPathClear(balls, cx, cy, ball.x - ux * BALL_RADIUS * 2, ball.y - uy * BALL_RADIUS * 2, [0, ball.id])) {
          continue;
        }
        const score = 1000 - pDist - Math.abs(standoff - 125);
        if (score > bestScore) {
          bestScore = score;
          bestPos = { x: cx, y: cy };
        }
      }
    }
  }

  if (bestPos) return bestPos;
  return findValidCueBallPosition(balls, TABLE_WIDTH * 0.3, TABLE_HEIGHT * 0.5, false);
}

/**
 * Computes a high-craft physics-verified shot for the AI bot.
 */
export function computeBotShot(
  balls: BallState[],
  group: BallGroup,
  isBreak: boolean,
  difficulty: BotDifficulty
): ShotParams {
  const cue = balls.find((b) => b.id === 0);
  const profile = DIFFICULTY_PROFILE[difficulty];

  if (!cue || cue.pocketed) {
    return { angle: 0, power: 0.6, spin: { x: 0, y: 0 }, calledPocket: null };
  }

  // Opening break shot
  if (isBreak) {
    const apex = balls.find((b) => !b.pocketed && b.id !== 0);
    const targetX = apex ? apex.x : 740;
    const targetY = apex ? apex.y + (Math.random() - 0.5) * 6 : TABLE_HEIGHT / 2;
    const baseAngle = Math.atan2(targetY - cue.y, targetX - cue.x);
    const jitter = ((Math.random() - 0.5) * profile.angleErrorDeg * 0.5 * Math.PI) / 180;
    return {
      angle: baseAngle + jitter,
      power: clamp(0.92 + (Math.random() - 0.5) * 0.08, 0.82, 1.0),
      spin: { x: 0, y: 0.15 },
      calledPocket: null,
    };
  }

  const targetIds = getTargetBallIds(balls, group);
  const onEight = group !== null && isPlayerOnEightBall(balls, group);
  const candidates: CandidateShot[] = [];

  for (const id of targetIds) {
    const ball = balls.find((b) => b.id === id);
    if (!ball || ball.pocketed) continue;

    for (const pocket of POCKETS) {
      const toPocketX = pocket.x - ball.x;
      const toPocketY = pocket.y - ball.y;
      const distToPocket = Math.hypot(toPocketX, toPocketY);
      if (distToPocket < 5) continue;

      const ux = toPocketX / distToPocket;
      const uy = toPocketY / distToPocket;

      // Ghost ball position directly opposite the pocket line
      const ghostX = ball.x - ux * (BALL_RADIUS * 2);
      const ghostY = ball.y - uy * (BALL_RADIUS * 2);

      // Ghost ball must be inside table
      if (
        ghostX < BALL_RADIUS ||
        ghostX > TABLE_WIDTH - BALL_RADIUS ||
        ghostY < BALL_RADIUS ||
        ghostY > TABLE_HEIGHT - BALL_RADIUS
      ) {
        continue;
      }

      const cueToGhostX = ghostX - cue.x;
      const cueToGhostY = ghostY - cue.y;
      const distCueToGhost = Math.hypot(cueToGhostX, cueToGhostY);
      if (distCueToGhost < 2) continue;

      const cux = cueToGhostX / distCueToGhost;
      const cuy = cueToGhostY / distCueToGhost;

      // Alignment dot product (1 = straight shot, 0 = 90deg impossible thin cut)
      const alignment = cux * ux + cuy * uy;
      if (alignment < 0.24) continue; // Cut too thin

      const pathCueClear = isPathClear(balls, cue.x, cue.y, ghostX, ghostY, [0, ball.id]);
      const pathBallClear = isPathClear(balls, ball.x, ball.y, pocket.x, pocket.y, [0, ball.id]);

      if (!pathCueClear || !pathBallClear) continue;

      // Ideal power based on distance and cut angle
      const totalDist = distCueToGhost + distToPocket;
      const cutPenalty = 1 / Math.max(alignment, 0.32);
      const idealPower = clamp(0.28 + (totalDist / 1200) * 0.42 * Math.min(cutPenalty, 1.5), 0.28, 0.86);

      // Heuristic score
      let score = alignment * 120 - totalDist * 0.09;
      if (!pocket.isCorner) score -= 12; // Corner pockets are wider

      candidates.push({
        angle: Math.atan2(cueToGhostY, cueToGhostX),
        power: idealPower,
        spin: { x: 0, y: alignment > 0.85 ? -0.2 : 0.1 },
        calledPocket: onEight ? pocket.id : null,
        score,
      });
    }
  }

  candidates.sort((a, b) => b.score - a.score);

  // Verify top candidates using the real physics engine (avoids scratches & hidden collisions!)
  let bestVerified: CandidateShot | null = null;
  let bestVerifiedScore = -Infinity;

  const toTest = candidates.slice(0, profile.simulateTopK);
  for (const cand of toTest) {
    const sim = simulateFullShot(
      balls,
      {
        angle: cand.angle,
        power: cand.power,
        spin: cand.spin,
        calledPocket: cand.calledPocket,
      },
      10
    );

    const scratched = sim.telemetry.pocketedOrder.some((p) => p.ballId === 0);
    const eightPotted = sim.telemetry.pocketedOrder.find((p) => p.ballId === 8);
    const hitFirstValid =
      sim.telemetry.firstHitBallId !== null && targetIds.includes(sim.telemetry.firstHitBallId);

    if (!hitFirstValid) continue;
    if (scratched) continue;
    if (!onEight && eightPotted) continue;
    if (onEight && eightPotted && cand.calledPocket !== null && eightPotted.pocketId !== cand.calledPocket) {
      continue;
    }

    const pottedTarget = sim.telemetry.pocketedOrder.some((p) => targetIds.includes(p.ballId));
    const verifiedScore = cand.score + (pottedTarget ? 220 : 0);

    if (verifiedScore > bestVerifiedScore) {
      bestVerifiedScore = verifiedScore;
      bestVerified = cand;
    }
  }

  if (bestVerified) {
    const radErr = ((Math.random() - 0.5) * 2 * profile.angleErrorDeg * Math.PI) / 180;
    const pwrErr = (Math.random() - 0.5) * 2 * profile.powerError;
    return {
      angle: bestVerified.angle + radErr,
      power: clamp(bestVerified.power + pwrErr, 0.2, 0.96),
      spin: bestVerified.spin,
      calledPocket: bestVerified.calledPocket,
    };
  }

  // Fallback: direct hit on closest legal target ball (or cushion safety)
  let fallbackAngle = 0;
  let fallbackCalled: number | null = onEight ? 0 : null;
  let bestFallbackDist = Infinity;

  for (const id of targetIds) {
    const ball = balls.find((b) => b.id === id);
    if (!ball || ball.pocketed) continue;
    const dist = Math.hypot(ball.x - cue.x, ball.y - cue.y);
    const clear = isPathClear(balls, cue.x, cue.y, ball.x, ball.y, [0, ball.id]);
    const effective = clear ? dist : dist + 600;
    if (effective < bestFallbackDist) {
      bestFallbackDist = effective;
      fallbackAngle = Math.atan2(ball.y - cue.y, ball.x - cue.x);
      if (onEight) {
        // Call nearest pocket to the 8-ball
        let nearPocket = 0;
        let minP = Infinity;
        for (const p of POCKETS) {
          const pd = Math.hypot(p.x - ball.x, p.y - ball.y);
          if (pd < minP) {
            minP = pd;
            nearPocket = p.id;
          }
        }
        fallbackCalled = nearPocket;
      }
    }
  }

  // If snookered and bankSearch enabled, try bouncing off top/bottom cushion to reach target
  if (profile.bankSearch && bestFallbackDist > 600 && targetIds.length > 0) {
    const target = balls.find((b) => b.id === targetIds[0]);
    if (target) {
      const mirrors = [
        { x: target.x, y: -target.y },
        { x: target.x, y: TABLE_HEIGHT * 2 - target.y },
        { x: -target.x, y: target.y },
        { x: TABLE_WIDTH * 2 - target.x, y: target.y },
      ];
      for (const m of mirrors) {
        const testAngle = Math.atan2(m.y - cue.y, m.x - cue.x);
        const sim = simulateFullShot(
          balls,
          { angle: testAngle, power: 0.65, spin: { x: 0, y: 0 }, calledPocket: fallbackCalled },
          8
        );
        if (
          sim.telemetry.firstHitBallId !== null &&
          targetIds.includes(sim.telemetry.firstHitBallId) &&
          !sim.telemetry.pocketedOrder.some((p) => p.ballId === 0)
        ) {
          return {
            angle: testAngle,
            power: 0.65,
            spin: { x: 0, y: 0 },
            calledPocket: fallbackCalled,
          };
        }
      }
    }
  }

  return {
    angle: fallbackAngle + ((Math.random() - 0.5) * 0.04),
    power: 0.58,
    spin: { x: 0, y: 0 },
    calledPocket: fallbackCalled,
  };
}
