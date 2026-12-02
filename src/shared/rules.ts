import {
  HEAD_STRING_X,
  POCKETS,
  TABLE_HEIGHT,
  getBallGroup,
  isPlayerOnEightBall,
} from './types.ts';
import type {
  BallGroup,
  BallState,
  PlayerSeat,
  ShotResolution,
  ShotTelemetry,
} from './types.ts';
import { findSpotForEightBall, findValidCueBallPosition } from './physics.ts';

export interface EvaluateShotInput {
  ballsBefore: BallState[];
  ballsAfter: BallState[];
  telemetry: ShotTelemetry;
  currentTurn: PlayerSeat;
  playerGroups: [BallGroup, BallGroup];
  isBreak: boolean;
  calledPocket: number | null;
}

/**
 * Evaluates an 8-Ball Pool shot according to official 8 Ball Pool rules,
 * mutating `ballsAfter` if the cue ball or early-break 8-ball must be respotted.
 */
export function evaluateShot(input: EvaluateShotInput): ShotResolution {
  const {
    ballsBefore,
    ballsAfter,
    telemetry,
    currentTurn,
    isBreak,
    calledPocket,
  } = input;

  const opponent: PlayerSeat = currentTurn === 0 ? 1 : 0;
  const groups: [BallGroup, BallGroup] = [input.playerGroups[0], input.playerGroups[1]];
  const myGroup = groups[currentTurn];

  const cuePocketed = telemetry.pocketedOrder.some((p) => p.ballId === 0);
  const eightPocketEntry = telemetry.pocketedOrder.find((p) => p.ballId === 8) ?? null;
  const objectPocketed = telemetry.pocketedOrder.filter((p) => p.ballId !== 0 && p.ballId !== 8);

  const respotCueBall = (kitchenOnly: boolean) => {
    const cue = ballsAfter.find((b) => b.id === 0);
    if (!cue) return;
    const spot = findValidCueBallPosition(ballsAfter, HEAD_STRING_X - 24, TABLE_HEIGHT / 2, kitchenOnly);
    cue.pocketed = false;
    cue.pocketId = null;
    cue.x = spot.x;
    cue.y = spot.y;
    cue.vx = 0;
    cue.vy = 0;
  };

  const respotEightBall = () => {
    const eight = ballsAfter.find((b) => b.id === 8);
    if (!eight) return;
    const spot = findSpotForEightBall(ballsAfter);
    eight.pocketed = false;
    eight.pocketId = null;
    eight.x = spot.x;
    eight.y = spot.y;
    eight.vx = 0;
    eight.vy = 0;
  };

  // --- 1. BREAK SHOT RULES ---
  if (isBreak) {
    // 8-Ball pocketed on the break is respotted in standard 8 Ball Pool
    if (eightPocketEntry) {
      respotEightBall();
    }

    const legalBreak =
      objectPocketed.length > 0 ||
      eightPocketEntry !== null ||
      telemetry.numberedBallsHitRail.length >= 4;

    if (cuePocketed) {
      respotCueBall(false);
      return {
        foul: true,
        foulReason: 'Scratch on the break',
        winnerSeat: null,
        winReason: null,
        nextTurn: opponent,
        ballInHand: true,
        kitchenOnly: false,
        playerGroups: [null, null],
        isBreak: false,
        bannerMessage: 'Foul: Scratch on the break · Ball in Hand',
        turnContinued: false,
      };
    }

    if (telemetry.firstHitBallId === null || !legalBreak) {
      return {
        foul: true,
        foulReason: 'Illegal break (fewer than 4 balls hit a rail)',
        winnerSeat: null,
        winReason: null,
        nextTurn: opponent,
        ballInHand: true,
        kitchenOnly: false,
        playerGroups: [null, null],
        isBreak: false,
        bannerMessage: 'Foul: Weak break · Opponent gets Ball in Hand',
        turnContinued: false,
      };
    }

    if (objectPocketed.length > 0 || eightPocketEntry) {
      const msg = eightPocketEntry
        ? '8-Ball respotted · Open table, shoot again!'
        : `Great break! ${objectPocketed.length} ball${objectPocketed.length > 1 ? 's' : ''} pocketed · Open table`;
      return {
        foul: false,
        foulReason: null,
        winnerSeat: null,
        winReason: null,
        nextTurn: currentTurn,
        ballInHand: false,
        kitchenOnly: false,
        playerGroups: [null, null], // Table stays open after break
        isBreak: false,
        bannerMessage: msg,
        turnContinued: true,
      };
    }

    return {
      foul: false,
      foulReason: null,
      winnerSeat: null,
      winReason: null,
      nextTurn: opponent,
      ballInHand: false,
      kitchenOnly: false,
      playerGroups: [null, null],
      isBreak: false,
      bannerMessage: 'Clean break · Open table',
      turnContinued: false,
    };
  }

  // --- 2. NORMAL PLAY RULES ---
  const wasOnEightBall = isPlayerOnEightBall(ballsBefore, myGroup);

  // Determine whether a standard foul occurred
  let foul = false;
  let foulReason: string | null = null;

  if (cuePocketed) {
    foul = true;
    foulReason = 'Cue ball scratched';
  } else if (telemetry.firstHitBallId === null) {
    foul = true;
    foulReason = 'Missed all balls';
  } else if (myGroup === null) {
    // Open table: cannot hit 8-ball first
    if (telemetry.firstHitBallId === 8) {
      foul = true;
      foulReason = 'Hit 8-Ball first on open table';
    }
  } else if (wasOnEightBall) {
    if (telemetry.firstHitBallId !== 8) {
      foul = true;
      foulReason = 'Must hit the 8-Ball first';
    }
  } else {
    const hitGroup = getBallGroup(telemetry.firstHitBallId);
    if (hitGroup !== myGroup) {
      foul = true;
      foulReason =
        telemetry.firstHitBallId === 8
          ? 'Hit 8-Ball before clearing your group'
          : "Hit opponent's ball first";
    }
  }

  // Cushion rule: if no ball pocketed (including 8-ball) and no rail hit after contact -> foul
  if (
    !foul &&
    objectPocketed.length === 0 &&
    !eightPocketEntry &&
    !telemetry.railHitAfterFirstContact
  ) {
    foul = true;
    foulReason = 'No cushion hit after contact';
  }

  // --- 3. 8-BALL POCKETED RESOLUTION ---
  if (eightPocketEntry) {
    if (!wasOnEightBall) {
      if (cuePocketed) respotCueBall(false);
      return {
        foul: true,
        foulReason: '8-Ball pocketed early',
        winnerSeat: opponent,
        winReason: 'Opponent sank the 8-Ball early',
        nextTurn: opponent,
        ballInHand: false,
        kitchenOnly: false,
        playerGroups: groups,
        isBreak: false,
        bannerMessage: '8-Ball pocketed early! Match over.',
        turnContinued: false,
      };
    }

    if (foul) {
      if (cuePocketed) respotCueBall(false);
      return {
        foul: true,
        foulReason: foulReason ?? 'Foul on the 8-Ball',
        winnerSeat: opponent,
        winReason: `${foulReason ?? 'Foul'} on the 8-Ball`,
        nextTurn: opponent,
        ballInHand: false,
        kitchenOnly: false,
        playerGroups: groups,
        isBreak: false,
        bannerMessage: `${foulReason ?? 'Foul'} on the 8-Ball! Match over.`,
        turnContinued: false,
      };
    }

    if (calledPocket !== null && eightPocketEntry.pocketId !== calledPocket) {
      const calledLabel = POCKETS[calledPocket]?.label ?? 'called pocket';
      return {
        foul: true,
        foulReason: `8-Ball missed called pocket (${calledLabel})`,
        winnerSeat: opponent,
        winReason: `8-Ball sank outside called ${calledLabel} pocket`,
        nextTurn: opponent,
        ballInHand: false,
        kitchenOnly: false,
        playerGroups: groups,
        isBreak: false,
        bannerMessage: `8-Ball went into wrong pocket! Match over.`,
        turnContinued: false,
      };
    }

    return {
      foul: false,
      foulReason: null,
      winnerSeat: currentTurn,
      winReason: 'Sank the 8-Ball cleanly!',
      nextTurn: currentTurn,
      ballInHand: false,
      kitchenOnly: false,
      playerGroups: groups,
      isBreak: false,
      bannerMessage: '8-Ball pocketed! Victory!',
      turnContinued: false,
    };
  }

  // --- 4. FOUL HANDLING (non-8-ball) ---
  if (foul) {
    if (cuePocketed) {
      respotCueBall(false);
    }
    return {
      foul: true,
      foulReason,
      winnerSeat: null,
      winReason: null,
      nextTurn: opponent,
      ballInHand: true,
      kitchenOnly: false,
      playerGroups: groups,
      isBreak: false,
      bannerMessage: `Foul: ${foulReason} · Ball in Hand`,
      turnContinued: false,
    };
  }

  // --- 5. LEGAL SHOT (GROUP CLAIM & TURN CONTINUATION) ---
  if (myGroup === null && objectPocketed.length > 0) {
    const firstPocketedGroup = getBallGroup(objectPocketed[0].ballId);
    if (firstPocketedGroup) {
      groups[currentTurn] = firstPocketedGroup;
      groups[opponent] = firstPocketedGroup === 'solids' ? 'stripes' : 'solids';
      const label = firstPocketedGroup === 'solids' ? 'Solids (1–7)' : 'Stripes (9–15)';
      return {
        foul: false,
        foulReason: null,
        winnerSeat: null,
        winReason: null,
        nextTurn: currentTurn,
        ballInHand: false,
        kitchenOnly: false,
        playerGroups: groups,
        isBreak: false,
        bannerMessage: `Claimed ${label} · Shoot again!`,
        turnContinued: true,
      };
    }
  }

  if (myGroup !== null) {
    const pottedOwn = objectPocketed.some((p) => getBallGroup(p.ballId) === myGroup);
    if (pottedOwn) {
      const nowOnEight = isPlayerOnEightBall(ballsAfter, myGroup);
      return {
        foul: false,
        foulReason: null,
        winnerSeat: null,
        winReason: null,
        nextTurn: currentTurn,
        ballInHand: false,
        kitchenOnly: false,
        playerGroups: groups,
        isBreak: false,
        bannerMessage: nowOnEight
          ? 'Group cleared! Call a pocket for the 8-Ball'
          : 'Nice shot! Shoot again',
        turnContinued: true,
      };
    }
  }

  return {
    foul: false,
    foulReason: null,
    winnerSeat: null,
    winReason: null,
    nextTurn: opponent,
    ballInHand: false,
    kitchenOnly: false,
    playerGroups: groups,
    isBreak: false,
    bannerMessage: 'Turn switches',
    turnContinued: false,
  };
}
