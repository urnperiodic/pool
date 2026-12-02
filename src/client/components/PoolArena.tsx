import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Crosshair,
  Link as LinkIcon,
  RotateCcw,
  Trophy,
} from 'lucide-react';
import {
  BALL_RADIUS,
  HEAD_STRING_X,
  POCKETS,
  TABLE_HEIGHT,
  isPlayerOnEightBall,
} from '../../shared/types.ts';
import type {
  AimState,
  BallState,
  ChatEmotePayload,
  CueSkinId,
  GameStateSnapshot,
  PhysicsTickPayload,
  PlayerSeat,
  ShotParams,
  ShotResolution,
  SoundEvent,
  SpinVector,
  TableTheme,
} from '../../shared/types.ts';
import {
  FIXED_DT,
  applyShotImpulse,
  clamp,
  cloneBalls,
  computeAimPreview,
  findValidCueBallPosition,
  isValidCueBallPosition,
  stepPhysics,
} from '../../shared/physics.ts';
import type { PhysicsContext } from '../../shared/physics.ts';
import { evaluateShot } from '../../shared/rules.ts';
import { chooseBotCueBallPosition, computeBotShot } from '../../shared/bot.ts';
import {
  CANVAS_LOGICAL_HEIGHT,
  CANVAS_LOGICAL_WIDTH,
  RAIL_THICKNESS,
  renderPoolTable,
} from '../tableRenderer.ts';
import type { PocketAnimation } from '../tableRenderer.ts';
import { formatMoney } from '../economy.ts';
import { soundEngine } from '../sound.ts';
import { GameHud } from './GameHud.tsx';
import { PowerSlider } from './PowerSlider.tsx';
import { SpinControl } from './SpinControl.tsx';

export interface PayoutNotice {
  delta: number;
  debtResetTriggered: boolean;
  newBalance: number;
}

interface PoolArenaProps {
  gameState: GameStateSnapshot;
  mySeat: PlayerSeat | null;
  balance: number;
  ownedTableThemes: TableTheme[];
  equippedCueSkin: CueSkinId;
  lastPayout: PayoutNotice | null;
  remoteAim: AimState | null;
  incomingShot: { seat: PlayerSeat; shot: ShotParams; ballsBefore: BallState[]; seq: number } | null;
  physicsTickListenerRef: React.MutableRefObject<((payload: PhysicsTickPayload) => void) | null>;
  recentEmote: ChatEmotePayload | null;
  muted: boolean;
  onToggleMute: () => void;
  onThemeChange: (theme: TableTheme) => void;
  onLeave: () => void;
  onLocalStateUpdate: (nextState: GameStateSnapshot) => void;
  onRestartLocal: () => void;
  onEmitAim?: (aim: AimState) => void;
  onEmitCueBallMove?: (x: number, y: number, confirm?: boolean) => void;
  onEmitCallPocket?: (pocketId: number) => void;
  onEmitFireShot?: (shot: ShotParams) => void;
  onEmitEmote?: (message: string) => void;
  onEmitRematch?: () => void;
}

interface BotChoreography {
  stage: 'placing' | 'aiming' | 'pulling' | 'done';
  startTime: number;
  startAngle: number;
  targetAngle: number;
  targetPower: number;
  shot: ShotParams;
  startCueX: number;
  startCueY: number;
  targetCueX: number;
  targetCueY: number;
}

function shortestAngleDelta(from: number, to: number): number {
  let diff = ((to - from + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (diff < -Math.PI) diff += Math.PI * 2;
  return diff;
}

export const PoolArena: React.FC<PoolArenaProps> = ({
  gameState,
  mySeat,
  balance,
  ownedTableThemes,
  equippedCueSkin,
  lastPayout,
  remoteAim,
  incomingShot,
  physicsTickListenerRef,
  recentEmote,
  muted,
  onToggleMute,
  onThemeChange,
  onLeave,
  onLocalStateUpdate,
  onRestartLocal,
  onEmitAim,
  onEmitCueBallMove,
  onEmitCallPocket,
  onEmitFireShot,
  onEmitEmote,
  onEmitRematch,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const ballsRef = useRef<BallState[]>(cloneBalls(gameState.balls));
  const physCtxRef = useRef<PhysicsContext | null>(null);
  const animatingShotRef = useRef<boolean>(false);
  const ballsBeforeShotRef = useRef<BallState[]>([]);
  const activeShotRef = useRef<ShotParams | null>(null);
  const pocketAnimsRef = useRef<PocketAnimation[]>([]);
  const cueStrikeAnimRef = useRef<number>(0);

  const aimAngleRef = useRef<number>(0);
  const powerRef = useRef<number>(0);
  const spinRef = useRef<SpinVector>({ x: 0, y: 0 });
  const calledPocketRef = useRef<number | null>(gameState.calledPocket);
  const hoveredPocketRef = useRef<number | null>(null);
  const ghostCuePosRef = useRef<{ x: number; y: number; valid: boolean } | null>(null);

  const pointerModeRef = useRef<'none' | 'aim' | 'drag_cue'>('none');
  const lastPointerAngleRef = useRef<number>(0);
  const fineAimShiftRef = useRef<boolean>(false);

  const remoteAimTargetRef = useRef<AimState | null>(null);
  const remoteAimSmoothRef = useRef<AimState>({
    angle: 0,
    power: 0,
    spin: { x: 0, y: 0 },
    calledPocket: null,
  });

  const botChoreoRef = useRef<BotChoreography | null>(null);

  const stateRef = useRef<GameStateSnapshot>(gameState);
  stateRef.current = gameState;
  const mySeatRef = useRef<PlayerSeat | null>(mySeat);
  mySeatRef.current = mySeat;
  const equippedCueSkinRef = useRef<CueSkinId>(equippedCueSkin);
  equippedCueSkinRef.current = equippedCueSkin;

  const lastAimEmitRef = useRef<number>(0);
  const lastCueMoveEmitRef = useRef<number>(0);
  const lastShotSeqRef = useRef<number>(0);

  const [uiPower, setUiPower] = useState(0);
  const [uiSpin, setUiSpin] = useState<SpinVector>({ x: 0, y: 0 });
  const [opponentPower, setOpponentPower] = useState(0);
  const [opponentSpin, setOpponentSpin] = useState<SpinVector>({ x: 0, y: 0 });
  const [turnToast, setTurnToast] = useState<{ text: string; isMine: boolean; id: number } | null>(
    null
  );
  const [fineAimEnabled, setFineAimEnabled] = useState(false);
  const [copiedCode, setCopiedCode] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);

  const spaceChargingRef = useRef(false);
  const spaceDirRef = useRef(1);
  const lastToastKeyRef = useRef<string>('');

  const isWaitingForOpponent =
    gameState.mode === 'online' && !gameState.players[1].connected && gameState.phase !== 'game_over';

  const activePlayer = gameState.players[gameState.currentTurn];
  const isMyTurn =
    !isWaitingForOpponent &&
    gameState.phase !== 'game_over' &&
    (gameState.mode === 'local'
      ? true
      : gameState.mode === 'bot'
      ? gameState.currentTurn === 0
      : mySeat === gameState.currentTurn);

  const canInteract = isMyTurn && gameState.phase !== 'shooting' && !animatingShotRef.current;
  const currentPlayerOnEight = isPlayerOnEightBall(gameState.balls, activePlayer.group);

  const lastTurnSyncKeyRef = useRef<string>('');

  useEffect(() => {
    calledPocketRef.current = gameState.calledPocket;
    if (gameState.phase !== 'shooting') {
      animatingShotRef.current = false;
      physCtxRef.current = null;
      ballsRef.current = cloneBalls(gameState.balls);
      ghostCuePosRef.current = null;

      const turnKey = `${gameState.roomId ?? gameState.mode}-${gameState.shotCount}-${gameState.currentTurn}`;
      if (turnKey !== lastTurnSyncKeyRef.current) {
        lastTurnSyncKeyRef.current = turnKey;
        powerRef.current = 0;
        setUiPower(0);
        spinRef.current = { x: 0, y: 0 };
        setUiSpin({ x: 0, y: 0 });
        setOpponentPower(0);
        setOpponentSpin({ x: 0, y: 0 });
        remoteAimSmoothRef.current.power = 0;
        remoteAimSmoothRef.current.spin = { x: 0, y: 0 };

        const cue = gameState.balls.find((b) => b.id === 0);
        if (cue && !cue.pocketed) {
          if (gameState.isBreak) {
            aimAngleRef.current = Math.atan2(TABLE_HEIGHT / 2 - cue.y, 740 - cue.x);
          } else {
            const group = gameState.players[gameState.currentTurn].group;
            const onEight = isPlayerOnEightBall(gameState.balls, group);
            const candidate = gameState.balls.find((b) => {
              if (b.pocketed || b.id === 0) return false;
              if (onEight) return b.id === 8;
              if (group === 'solids') return b.id >= 1 && b.id <= 7;
              if (group === 'stripes') return b.id >= 9 && b.id <= 15;
              return b.id !== 8;
            });
            if (candidate) {
              aimAngleRef.current = Math.atan2(candidate.y - cue.y, candidate.x - cue.x);
            }
          }
        }
      }
    }
  }, [gameState]);

  // Brief non-blocking turn notification whenever a turn begins
  useEffect(() => {
    if (
      isWaitingForOpponent ||
      gameState.phase === 'game_over' ||
      gameState.phase === 'shooting'
    ) {
      return;
    }

    const toastKey = `${gameState.roomId ?? gameState.mode}-${gameState.shotCount}-${gameState.currentTurn}-${gameState.phase}`;
    if (toastKey === lastToastKeyRef.current) return;
    lastToastKeyRef.current = toastKey;

    const shooterName = gameState.players[gameState.currentTurn].name;
    let text: string;
    if (gameState.mode === 'local') {
      text =
        gameState.phase === 'ball_in_hand'
          ? `${shooterName}'s Turn · Ball in Hand`
          : gameState.isBreak
          ? `${shooterName} to Break`
          : `${shooterName}'s Turn`;
    } else if (isMyTurn) {
      text =
        gameState.phase === 'ball_in_hand'
          ? 'Your Turn · Ball in Hand'
          : gameState.isBreak
          ? 'Your Turn · Break'
          : 'Your Turn';
    } else {
      text = `${shooterName}'s Turn`;
    }

    const id = Date.now();
    setTurnToast({ text, isMine: isMyTurn, id });
    const timer = window.setTimeout(() => {
      setTurnToast((prev) => (prev && prev.id === id ? null : prev));
    }, 1850);
    return () => window.clearTimeout(timer);
  }, [
    gameState.currentTurn,
    gameState.isBreak,
    gameState.mode,
    gameState.phase,
    gameState.players,
    gameState.roomId,
    gameState.shotCount,
    isMyTurn,
    isWaitingForOpponent,
  ]);

  useEffect(() => {
    if (remoteAim) {
      remoteAimTargetRef.current = remoteAim;
      setOpponentPower(remoteAim.power);
      setOpponentSpin(remoteAim.spin);
    } else {
      remoteAimTargetRef.current = null;
      remoteAimSmoothRef.current.power = 0;
      remoteAimSmoothRef.current.spin = { x: 0, y: 0 };
      setOpponentPower(0);
      setOpponentSpin({ x: 0, y: 0 });
    }
  }, [remoteAim]);

  const broadcastAimIfNeeded = useCallback(
    (force = false) => {
      if (stateRef.current.mode !== 'online' || !onEmitAim) return;
      const now = performance.now();
      if (!force && now - lastAimEmitRef.current < 16) return; // 60Hz aim updates
      lastAimEmitRef.current = now;
      onEmitAim({
        angle: aimAngleRef.current,
        power: powerRef.current,
        spin: spinRef.current,
        calledPocket: calledPocketRef.current,
      });
    },
    [onEmitAim]
  );

  const beginLocalShotSimulation = useCallback((shot: ShotParams, startingBalls: BallState[]) => {
    ballsBeforeShotRef.current = cloneBalls(startingBalls);
    ballsRef.current = cloneBalls(startingBalls);
    activeShotRef.current = shot;
    physCtxRef.current = applyShotImpulse(ballsRef.current, shot);
    animatingShotRef.current = true;
    cueStrikeAnimRef.current = 0.01;
    powerRef.current = 0;
    setUiPower(0);
    soundEngine.playCueStrike(shot.power);
  }, []);

  // Register direct 60Hz authoritative physics:tick consumer (zero React re-render overhead)
  useEffect(() => {
    physicsTickListenerRef.current = (payload: PhysicsTickPayload) => {
      if (stateRef.current.mode !== 'online') return;
      const prevBalls = ballsRef.current;
      const now = performance.now();

      for (const nextBall of payload.balls) {
        if (nextBall.pocketed && nextBall.pocketId !== null) {
          const prev = prevBalls.find((b) => b.id === nextBall.id);
          if (prev && !prev.pocketed) {
            pocketAnimsRef.current.push({
              ballId: nextBall.id,
              pocketId: nextBall.pocketId,
              startX: prev.x,
              startY: prev.y,
              startTime: now,
            });
          }
        }
      }

      ballsRef.current = cloneBalls(payload.balls);
      if (payload.sounds.length > 0) {
        soundEngine.playEvents(payload.sounds);
      }
    };

    return () => {
      physicsTickListenerRef.current = null;
    };
  }, [physicsTickListenerRef]);

  useEffect(() => {
    if (!incomingShot || incomingShot.seq === lastShotSeqRef.current) return;
    lastShotSeqRef.current = incomingShot.seq;
    aimAngleRef.current = incomingShot.shot.angle;

    if (stateRef.current.mode === 'online') {
      // Authoritative 60Hz socket stream drives ball positions; trigger strike animation & sound
      ballsBeforeShotRef.current = cloneBalls(incomingShot.ballsBefore);
      ballsRef.current = cloneBalls(incomingShot.ballsBefore);
      physCtxRef.current = null;
      animatingShotRef.current = true;
      cueStrikeAnimRef.current = 0.01;
      powerRef.current = 0;
      setUiPower(0);
      setOpponentPower(0);
      setOpponentSpin(incomingShot.shot.spin);
      soundEngine.playCueStrike(incomingShot.shot.power);
    } else {
      beginLocalShotSimulation(incomingShot.shot, incomingShot.ballsBefore);
    }
  }, [incomingShot, beginLocalShotSimulation]);

  const resolveCalledPocketForShot = useCallback((): number | null => {
    const st = stateRef.current;
    const grp = st.players[st.currentTurn].group;
    if (!isPlayerOnEightBall(ballsRef.current, grp)) return null;
    if (calledPocketRef.current !== null) return calledPocketRef.current;

    const preview = computeAimPreview(ballsRef.current, aimAngleRef.current, grp, st.isBreak);
    if (
      preview &&
      preview.hitBallId === 8 &&
      preview.hitBallX !== undefined &&
      preview.hitBallY !== undefined &&
      preview.targetDirX !== undefined &&
      preview.targetDirY !== undefined
    ) {
      let bestPocket = 0;
      let bestDot = -Infinity;
      for (const p of POCKETS) {
        const dx = p.x - preview.hitBallX;
        const dy = p.y - preview.hitBallY;
        const len = Math.hypot(dx, dy) || 1;
        const dot = (dx / len) * preview.targetDirX + (dy / len) * preview.targetDirY;
        if (dot > bestDot) {
          bestDot = dot;
          bestPocket = p.id;
        }
      }
      return bestPocket;
    }
    return 0;
  }, []);

  const firePlayerShot = useCallback(
    (power: number) => {
      const st = stateRef.current;
      if (animatingShotRef.current || st.phase === 'shooting' || st.phase === 'game_over') return;
      if (st.phase === 'ball_in_hand' && !st.isBreak) return;

      const clampedPower = clamp(power, 0.06, 1);
      const called = resolveCalledPocketForShot();
      const shot: ShotParams = {
        angle: aimAngleRef.current,
        power: clampedPower,
        spin: { ...spinRef.current },
        calledPocket: called,
      };

      if (st.mode === 'online') {
        if (onEmitFireShot) {
          powerRef.current = 0;
          setUiPower(0);
          onEmitFireShot(shot);
        }
      } else {
        onLocalStateUpdate({
          ...st,
          phase: 'shooting',
          calledPocket: called,
        });
        beginLocalShotSimulation(shot, ballsRef.current);
      }
    },
    [beginLocalShotSimulation, onEmitFireShot, onLocalStateUpdate, resolveCalledPocketForShot]
  );

  useEffect(() => {
    if (
      gameState.mode !== 'bot' ||
      gameState.currentTurn !== 1 ||
      gameState.phase === 'shooting' ||
      gameState.phase === 'game_over'
    ) {
      botChoreoRef.current = null;
      return;
    }

    const snap = stateRef.current;
    const botPlayer = snap.players[1];
    const difficulty = botPlayer.difficulty ?? 'pro';
    const currentBalls = cloneBalls(snap.balls);
    const cue = currentBalls.find((b) => b.id === 0);
    if (!cue) return;

    let targetCueX = cue.x;
    let targetCueY = cue.y;
    const needsPlacement = snap.phase === 'ball_in_hand';

    if (needsPlacement) {
      const spot = chooseBotCueBallPosition(currentBalls, botPlayer.group, snap.kitchenOnly);
      targetCueX = spot.x;
      targetCueY = spot.y;
      cue.x = spot.x;
      cue.y = spot.y;
      cue.pocketed = false;
    }

    const shot = computeBotShot(currentBalls, botPlayer.group, snap.isBreak, difficulty);

    const timer = window.setTimeout(() => {
      if (stateRef.current.currentTurn !== 1 || stateRef.current.phase === 'game_over') return;
      const liveCue = ballsRef.current.find((b) => b.id === 0);
      botChoreoRef.current = {
        stage: needsPlacement ? 'placing' : 'aiming',
        startTime: performance.now(),
        startAngle: aimAngleRef.current,
        targetAngle: shot.angle,
        targetPower: shot.power,
        shot,
        startCueX: liveCue ? liveCue.x : HEAD_STRING_X - 24,
        startCueY: liveCue ? liveCue.y : TABLE_HEIGHT / 2,
        targetCueX,
        targetCueY,
      };
      if (shot.calledPocket !== null) {
        calledPocketRef.current = shot.calledPocket;
      }
      setOpponentSpin(shot.spin);
      setOpponentPower(0);
    }, 360);

    return () => {
      window.clearTimeout(timer);
    };
  }, [gameState.mode, gameState.currentTurn, gameState.phase, gameState.shotCount]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.key === 'Shift') fineAimShiftRef.current = true;

      const st = stateRef.current;
      const myTurnNow =
        st.phase !== 'shooting' &&
        st.phase !== 'game_over' &&
        !animatingShotRef.current &&
        (st.mode === 'local' ||
          (st.mode === 'bot' && st.currentTurn === 0) ||
          (st.mode === 'online' &&
            mySeatRef.current === st.currentTurn &&
            st.players[0].connected &&
            st.players[1].connected));

      if (!myTurnNow) return;

      if (e.key === 'ArrowLeft' || e.key === 'a' || e.key === 'A') {
        e.preventDefault();
        const step = e.shiftKey || fineAimEnabled ? 0.0014 : 0.0065;
        aimAngleRef.current -= step;
        broadcastAimIfNeeded();
      } else if (e.key === 'ArrowRight' || e.key === 'd' || e.key === 'D') {
        e.preventDefault();
        const step = e.shiftKey || fineAimEnabled ? 0.0014 : 0.0065;
        aimAngleRef.current += step;
        broadcastAimIfNeeded();
      } else if (e.code === 'Space' && !spaceChargingRef.current) {
        if (st.phase === 'ball_in_hand' && !st.isBreak) return;
        e.preventDefault();
        spaceChargingRef.current = true;
        spaceDirRef.current = 1;
        powerRef.current = 0.08;
        setUiPower(0.08);
      } else if (e.key === 'Escape' && spaceChargingRef.current) {
        spaceChargingRef.current = false;
        powerRef.current = 0;
        setUiPower(0);
        broadcastAimIfNeeded(true);
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === 'Shift') fineAimShiftRef.current = false;
      if (e.code === 'Space' && spaceChargingRef.current) {
        e.preventDefault();
        spaceChargingRef.current = false;
        const p = powerRef.current;
        if (p >= 0.06) {
          firePlayerShot(p);
        } else {
          powerRef.current = 0;
          setUiPower(0);
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [broadcastAimIfNeeded, fineAimEnabled, firePlayerShot]);

  useEffect(() => {
    let rafId = 0;
    let lastTime = performance.now();
    let accumulator = 0;

    const tick = (now: number) => {
      const frameDt = Math.min(0.05, (now - lastTime) / 1000);
      lastTime = now;

      const st = stateRef.current;
      const balls = ballsRef.current;

      if (spaceChargingRef.current) {
        const nextP = powerRef.current + spaceDirRef.current * frameDt * 0.85;
        if (nextP >= 1) {
          powerRef.current = 1;
          spaceDirRef.current = -1;
        } else if (nextP <= 0.08) {
          powerRef.current = 0.08;
          spaceDirRef.current = 1;
        } else {
          powerRef.current = nextP;
        }
        setUiPower(powerRef.current);
        broadcastAimIfNeeded();
      }

      if (st.mode === 'online' && mySeatRef.current !== st.currentTurn && remoteAimTargetRef.current) {
        const target = remoteAimTargetRef.current;
        const sm = remoteAimSmoothRef.current;
        sm.angle += shortestAngleDelta(sm.angle, target.angle) * Math.min(1, frameDt * 24);
        sm.power += (target.power - sm.power) * Math.min(1, frameDt * 24);
        sm.spin = target.spin;
        sm.calledPocket = target.calledPocket;
      }

      const choreo = botChoreoRef.current;
      if (choreo && st.mode === 'bot' && st.currentTurn === 1 && !animatingShotRef.current) {
        const elapsed = now - choreo.startTime;
        if (choreo.stage === 'placing') {
          const t = clamp(elapsed / 480, 0, 1);
          const ease = 1 - Math.pow(1 - t, 3);
          const cue = balls.find((b) => b.id === 0);
          if (cue) {
            cue.pocketed = false;
            cue.x = choreo.startCueX + (choreo.targetCueX - choreo.startCueX) * ease;
            cue.y = choreo.startCueY + (choreo.targetCueY - choreo.startCueY) * ease;
          }
          if (t >= 1) {
            choreo.stage = 'aiming';
            choreo.startTime = now;
            choreo.startAngle = aimAngleRef.current;
          }
        } else if (choreo.stage === 'aiming') {
          const t = clamp(elapsed / 680, 0, 1);
          const ease = 1 - Math.pow(1 - t, 3);
          const delta = shortestAngleDelta(choreo.startAngle, choreo.targetAngle);
          aimAngleRef.current = choreo.startAngle + delta * ease;
          if (t >= 1) {
            choreo.stage = 'pulling';
            choreo.startTime = now;
          }
        } else if (choreo.stage === 'pulling') {
          const t = clamp(elapsed / 520, 0, 1);
          const ease = 1 - Math.pow(1 - t, 2);
          powerRef.current = choreo.targetPower * ease;
          setOpponentPower(powerRef.current);
          if (elapsed >= 660) {
            choreo.stage = 'done';
            botChoreoRef.current = null;
            setOpponentPower(0);
            onLocalStateUpdate({
              ...st,
              balls: cloneBalls(ballsRef.current),
              phase: 'shooting',
              calledPocket: choreo.shot.calledPocket,
            });
            beginLocalShotSimulation(choreo.shot, ballsRef.current);
          }
        }
      }

      if (cueStrikeAnimRef.current > 0) {
        cueStrikeAnimRef.current += frameDt * 7.5;
        if (cueStrikeAnimRef.current >= 1) {
          cueStrikeAnimRef.current = 0;
        }
      }

      if (animatingShotRef.current && physCtxRef.current) {
        // Always read the live ballsRef.current so newly-started bot shots use the post-impulse array!
        const simBalls = ballsRef.current;
        accumulator += frameDt;
        const soundEvents: SoundEvent[] = [];
        let stillMoving = true;

        let safetySteps = 0;
        while (accumulator >= FIXED_DT && safetySteps < 14) {
          const prevUnpocketed = simBalls
            .filter((b) => !b.pocketed)
            .map((b) => ({ id: b.id, x: b.x, y: b.y }));

          stillMoving = stepPhysics(simBalls, physCtxRef.current, FIXED_DT, soundEvents);
          accumulator -= FIXED_DT;
          safetySteps++;

          for (const prev of prevUnpocketed) {
            const after = simBalls.find((b) => b.id === prev.id);
            if (after && after.pocketed && after.pocketId !== null) {
              pocketAnimsRef.current.push({
                ballId: after.id,
                pocketId: after.pocketId,
                startX: prev.x,
                startY: prev.y,
                startTime: now,
              });
            }
          }

          if (!stillMoving) {
            accumulator = 0;
            break;
          }
        }

        if (soundEvents.length > 0) {
          soundEngine.playEvents(soundEvents);
        }

        if (!stillMoving) {
          animatingShotRef.current = false;
          const finishedTelemetry = physCtxRef.current.telemetry;
          physCtxRef.current = null;

          if (st.mode !== 'online') {
            const ballsAfter = cloneBalls(simBalls);
            const res: ShotResolution = evaluateShot({
              ballsBefore: ballsBeforeShotRef.current,
              ballsAfter,
              telemetry: finishedTelemetry,
              currentTurn: st.currentTurn,
              playerGroups: [st.players[0].group, st.players[1].group],
              isBreak: st.isBreak,
              calledPocket: activeShotRef.current?.calledPocket ?? st.calledPocket,
            });

            if (res.winnerSeat !== null) {
              soundEngine.playVictory();
            } else if (res.foul) {
              soundEngine.playFoul();
            } else if (res.nextTurn === 0) {
              soundEngine.playTurnChime();
            }

            const nextPlayers: [GameStateSnapshot['players'][0], GameStateSnapshot['players'][1]] = [
              { ...st.players[0], group: res.playerGroups[0] },
              { ...st.players[1], group: res.playerGroups[1] },
            ];

            onLocalStateUpdate({
              ...st,
              balls: ballsAfter,
              players: nextPlayers,
              currentTurn: res.nextTurn,
              phase:
                res.winnerSeat !== null
                  ? 'game_over'
                  : res.ballInHand
                  ? 'ball_in_hand'
                  : 'aiming',
              isBreak: res.isBreak,
              kitchenOnly: res.kitchenOnly,
              calledPocket: null,
              winnerSeat: res.winnerSeat,
              winReason: res.winReason,
              lastBanner: res.bannerMessage,
              shotCount: st.shotCount + 1,
            });
          }
        }
      }

      if (pocketAnimsRef.current.length > 0) {
        pocketAnimsRef.current = pocketAnimsRef.current.filter((a) => now - a.startTime < 280);
      }

      const canvas = canvasRef.current;
      if (canvas) {
        const ctx = canvas.getContext('2d');
        if (ctx) {
          const dpr = Math.min(window.devicePixelRatio || 1, 2);
          const targetW = Math.round(CANVAS_LOGICAL_WIDTH * dpr);
          const targetH = Math.round(CANVAS_LOGICAL_HEIGHT * dpr);
          if (canvas.width !== targetW || canvas.height !== targetH) {
            canvas.width = targetW;
            canvas.height = targetH;
          }

          ctx.save();
          ctx.scale(dpr, dpr);

          const renderBalls = ballsRef.current;
          const isOnlineOpponentAiming =
            st.mode === 'online' &&
            mySeatRef.current !== st.currentTurn &&
            st.players[0].connected &&
            st.players[1].connected;

          const activeAngle = isOnlineOpponentAiming
            ? remoteAimSmoothRef.current.angle
            : aimAngleRef.current;
          const activePower = isOnlineOpponentAiming
            ? remoteAimSmoothRef.current.power
            : powerRef.current;

          const localControlNow =
            st.phase !== 'shooting' &&
            st.phase !== 'game_over' &&
            !animatingShotRef.current &&
            (st.mode === 'local' ||
              (st.mode === 'bot' && st.currentTurn === 0) ||
              (st.mode === 'online' &&
                mySeatRef.current === st.currentTurn &&
                st.players[0].connected &&
                st.players[1].connected));

          const botReadyToCue =
            st.mode === 'bot' &&
            st.currentTurn === 1 &&
            botChoreoRef.current !== null &&
            botChoreoRef.current.stage !== 'placing';

          const showCue =
            st.phase !== 'game_over' &&
            (cueStrikeAnimRef.current > 0 ||
              (!animatingShotRef.current &&
                st.phase !== 'shooting' &&
                (botReadyToCue || !(st.phase === 'ball_in_hand' && !st.isBreak)) &&
                !(st.mode === 'online' && !st.players[1].connected)));

          const activeGrp = st.players[st.currentTurn].group;
          const onEight = isPlayerOnEightBall(renderBalls, activeGrp);

          const activeSpin = isOnlineOpponentAiming
            ? remoteAimSmoothRef.current.spin
            : st.mode === 'bot' && st.currentTurn === 1 && botChoreoRef.current
            ? botChoreoRef.current.shot.spin
            : spinRef.current;

          const aimPreview =
            showCue && cueStrikeAnimRef.current === 0
              ? computeAimPreview(renderBalls, activeAngle, activeGrp, st.isBreak, activeSpin)
              : null;

          const activeCueSkin =
            st.players[st.currentTurn].cueSkin ??
            (localControlNow ? equippedCueSkinRef.current : 'classic');

          renderPoolTable(ctx, {
            balls: renderBalls,
            theme: st.theme,
            cueSkin: activeCueSkin,
            aimPreview,
            cueAngle: activeAngle,
            cuePower: activePower,
            showCue,
            cueStrikeAnim: cueStrikeAnimRef.current,
            ballInHand: st.phase === 'ball_in_hand',
            kitchenOnly: st.isBreak ? true : st.kitchenOnly,
            isBreak: st.isBreak,
            canPlaceCueBall: localControlNow,
            ghostCuePos: ghostCuePosRef.current,
            highlightPocketsForEight:
              onEight && !animatingShotRef.current && st.phase === 'aiming' && localControlNow,
            calledPocket: isOnlineOpponentAiming
              ? remoteAimSmoothRef.current.calledPocket ?? st.calledPocket
              : calledPocketRef.current,
            hoveredPocket: hoveredPocketRef.current,
            pocketAnims: pocketAnimsRef.current,
            now,
          });

          ctx.restore();
        }
      }

      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [beginLocalShotSimulation, broadcastAimIfNeeded, onLocalStateUpdate]);

  const getTableCoords = (clientX: number, clientY: number) => {
    const canvas = canvasRef.current;
    if (!canvas) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    const lx = ((clientX - rect.left) / rect.width) * CANVAS_LOGICAL_WIDTH - RAIL_THICKNESS;
    const ly = ((clientY - rect.top) / rect.height) * CANVAS_LOGICAL_HEIGHT - RAIL_THICKNESS;
    return { x: lx, y: ly };
  };

  const handleCanvasPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!canInteract) return;
    e.currentTarget.setPointerCapture(e.pointerId);

    const { x, y } = getTableCoords(e.clientX, e.clientY);
    const st = stateRef.current;
    const cue = ballsRef.current.find((b) => b.id === 0);
    if (!cue) return;

    const onEight = isPlayerOnEightBall(ballsRef.current, st.players[st.currentTurn].group);
    if (onEight && st.phase === 'aiming') {
      for (const p of POCKETS) {
        if (Math.hypot(x - p.x, y - p.y) <= p.radius + 16) {
          calledPocketRef.current = p.id;
          if (st.mode === 'online' && onEmitCallPocket) {
            onEmitCallPocket(p.id);
          } else {
            onLocalStateUpdate({ ...st, calledPocket: p.id });
          }
          broadcastAimIfNeeded(true);
          return;
        }
      }
    }

    const distToCue = Math.hypot(x - cue.x, y - cue.y);
    if (st.phase === 'ball_in_hand' || (st.isBreak && distToCue <= BALL_RADIUS * 2.2)) {
      pointerModeRef.current = 'drag_cue';
      const kitchenOnly = st.isBreak ? true : st.kitchenOnly;
      const valid = isValidCueBallPosition(ballsRef.current, x, y, kitchenOnly);
      if (valid) {
        cue.x = x;
        cue.y = y;
        cue.pocketed = false;
      }
      ghostCuePosRef.current = { x, y, valid };
      if (st.mode === 'online' && onEmitCueBallMove && valid) {
        onEmitCueBallMove(x, y, false);
      }
      return;
    }

    pointerModeRef.current = 'aim';
    const pointerAngle = Math.atan2(y - cue.y, x - cue.x);
    lastPointerAngleRef.current = pointerAngle;

    if (!fineAimEnabled && !fineAimShiftRef.current) {
      aimAngleRef.current = pointerAngle;
      broadcastAimIfNeeded(true);
    }
  };

  const handleCanvasPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const { x, y } = getTableCoords(e.clientX, e.clientY);
    const st = stateRef.current;

    if (canInteract && currentPlayerOnEight && st.phase === 'aiming') {
      let found: number | null = null;
      for (const p of POCKETS) {
        if (Math.hypot(x - p.x, y - p.y) <= p.radius + 16) {
          found = p.id;
          break;
        }
      }
      hoveredPocketRef.current = found;
    } else {
      hoveredPocketRef.current = null;
    }

    if (!canInteract || pointerModeRef.current === 'none') return;
    const cue = ballsRef.current.find((b) => b.id === 0);
    if (!cue) return;

    if (pointerModeRef.current === 'drag_cue') {
      const kitchenOnly = st.isBreak ? true : st.kitchenOnly;
      const valid = isValidCueBallPosition(ballsRef.current, x, y, kitchenOnly);
      ghostCuePosRef.current = { x, y, valid };
      if (valid) {
        cue.x = x;
        cue.y = y;
        cue.pocketed = false;
        const now = performance.now();
        if (st.mode === 'online' && onEmitCueBallMove && now - lastCueMoveEmitRef.current >= 16) {
          lastCueMoveEmitRef.current = now;
          onEmitCueBallMove(x, y, false);
        }
      }
      return;
    }

    if (pointerModeRef.current === 'aim') {
      const pointerAngle = Math.atan2(y - cue.y, x - cue.x);
      if (fineAimEnabled || fineAimShiftRef.current) {
        const delta = shortestAngleDelta(lastPointerAngleRef.current, pointerAngle);
        aimAngleRef.current += delta * 0.24;
      } else {
        aimAngleRef.current = pointerAngle;
      }
      lastPointerAngleRef.current = pointerAngle;
      broadcastAimIfNeeded();
    }
  };

  const handleCanvasPointerUp = () => {
    if (pointerModeRef.current === 'drag_cue') {
      const st = stateRef.current;
      const cue = ballsRef.current.find((b) => b.id === 0);
      const kitchenOnly = st.isBreak ? true : st.kitchenOnly;
      if (cue) {
        const finalPos = isValidCueBallPosition(ballsRef.current, cue.x, cue.y, kitchenOnly)
          ? { x: cue.x, y: cue.y }
          : findValidCueBallPosition(ballsRef.current, cue.x, cue.y, kitchenOnly);
        cue.x = finalPos.x;
        cue.y = finalPos.y;
        cue.pocketed = false;

        if (st.mode === 'online' && onEmitCueBallMove) {
          onEmitCueBallMove(finalPos.x, finalPos.y, st.phase === 'ball_in_hand');
        } else if (st.phase === 'ball_in_hand') {
          onLocalStateUpdate({
            ...st,
            balls: cloneBalls(ballsRef.current),
            phase: 'aiming',
            lastBanner: `${st.players[st.currentTurn].name}'s turn`,
          });
        }
      }
      ghostCuePosRef.current = null;
    }

    pointerModeRef.current = 'none';
    broadcastAimIfNeeded(true);
  };

  const handleSpinChange = (nextSpin: SpinVector) => {
    spinRef.current = nextSpin;
    setUiSpin(nextSpin);
    broadcastAimIfNeeded(true);
  };

  const nudgeAim = (deltaRad: number) => {
    if (!canInteract) return;
    aimAngleRef.current += deltaRad;
    broadcastAimIfNeeded(true);
  };

  const copyRoomCode = () => {
    if (!gameState.roomId) return;
    navigator.clipboard?.writeText(gameState.roomId).catch(() => {});
    setCopiedCode(true);
    window.setTimeout(() => setCopiedCode(false), 1800);
  };

  const copyInviteLink = () => {
    if (!gameState.roomId) return;
    const url = `${window.location.origin}${window.location.pathname}?room=${gameState.roomId}`;
    navigator.clipboard?.writeText(url).catch(() => {});
    setCopiedLink(true);
    window.setTimeout(() => setCopiedLink(false), 1800);
  };

  const winnerPlayer =
    gameState.winnerSeat !== null ? gameState.players[gameState.winnerSeat] : null;
  const didIWin =
    gameState.winnerSeat !== null &&
    (gameState.mode === 'local'
      ? true
      : gameState.mode === 'bot'
      ? gameState.winnerSeat === 0
      : mySeat === gameState.winnerSeat);

  const hasVotedRematch =
    mySeat !== null && gameState.rematchVotes.includes(mySeat);

  const isWatchingOpponent =
    !isWaitingForOpponent && gameState.phase !== 'game_over' && !isMyTurn;
  const displayedPower = isWatchingOpponent ? opponentPower : uiPower;
  const displayedSpin = isWatchingOpponent ? opponentSpin : uiSpin;
  const activeCueSkin =
    activePlayer.cueSkin ?? (isMyTurn ? equippedCueSkin : 'classic');

  return (
    <div className="min-h-full flex flex-col billiard-hall-bg text-slate-100 select-none">
      {/* Top 8 Ball Pool Broadcast Scoreboard HUD */}
      <GameHud
        state={gameState}
        mySeat={mySeat}
        balance={balance}
        ownedTableThemes={ownedTableThemes}
        muted={muted}
        onToggleMute={onToggleMute}
        onThemeChange={onThemeChange}
        onLeave={onLeave}
        onSendEmote={onEmitEmote}
        recentEmote={recentEmote}
      />

      {/* Main Billiards Table Arena */}
      <main className="flex-1 w-full max-w-[1260px] mx-auto px-3 sm:px-4 pb-5 flex flex-col items-center justify-center gap-3.5">
        <div className="w-full flex flex-col md:flex-row items-center justify-center gap-4 lg:gap-6">
          {/* Left Machined Control Dock (Power Bar + Cue Ball Spin — live for both player & opponent) */}
          <div
            className={`order-2 md:order-1 flex md:flex-col items-center gap-4 bg-[#0D141E]/95 backdrop-blur-md border rounded-2xl px-4 py-3.5 shadow-[0_14px_36px_rgba(0,0,0,0.5)] shrink-0 transition-colors ${
              isMyTurn && gameState.phase !== 'game_over'
                ? 'border-emerald-400/35'
                : isWatchingOpponent
                ? 'border-amber-400/25'
                : 'border-amber-200/15'
            }`}
          >
            <span
              className={`text-[10px] font-bold uppercase tracking-wider truncate max-w-[82px] text-center ${
                isWatchingOpponent
                  ? 'text-amber-300'
                  : isMyTurn && gameState.phase !== 'game_over'
                  ? 'text-emerald-400'
                  : 'text-slate-400'
              }`}
              title={isWatchingOpponent ? `Viewing ${activePlayer.name}` : 'Your Shot'}
            >
              {isWatchingOpponent ? activePlayer.name : 'Your Shot'}
            </span>

            <PowerSlider
              power={displayedPower}
              disabled={!canInteract || (gameState.phase === 'ball_in_hand' && !gameState.isBreak)}
              spectating={isWatchingOpponent}
              cueSkin={activeCueSkin}
              onPowerChange={(p) => {
                powerRef.current = p;
                setUiPower(p);
                broadcastAimIfNeeded();
              }}
              onShoot={(p) => firePlayerShot(p)}
              onCancel={() => {
                powerRef.current = 0;
                setUiPower(0);
                broadcastAimIfNeeded(true);
              }}
            />

            <div className="w-px h-14 md:w-12 md:h-px bg-amber-200/15" />

            <SpinControl
              spin={displayedSpin}
              onChange={handleSpinChange}
              disabled={!canInteract}
              spectating={isWatchingOpponent}
            />
          </div>

          {/* Central Pool Table Canvas Container with Soft Overhead Halo */}
          <div className="order-1 md:order-2 relative flex-1 w-full max-w-[1060px]">
            <canvas
              ref={canvasRef}
              onPointerDown={handleCanvasPointerDown}
              onPointerMove={handleCanvasPointerMove}
              onPointerUp={handleCanvasPointerUp}
              onPointerCancel={handleCanvasPointerUp}
              className={`w-full aspect-[1116/616] block rounded-2xl touch-none ${
                !canInteract
                  ? 'cursor-default'
                  : gameState.phase === 'ball_in_hand'
                  ? 'cursor-move'
                  : 'cursor-crosshair'
              }`}
            />

            {/* Brief Non-Blocking Turn Notification Toast */}
            <AnimatePresence>
              {turnToast && !isWaitingForOpponent && gameState.phase !== 'game_over' && (
                <motion.div
                  key={turnToast.id}
                  initial={{ opacity: 0, y: -10, scale: 0.96 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: -8, scale: 0.96 }}
                  transition={{ duration: 0.2 }}
                  className="pointer-events-none absolute top-4 left-1/2 -translate-x-1/2 z-10"
                >
                  <div
                    className={`px-4 py-1.5 rounded-xl backdrop-blur-md border shadow-[0_10px_28px_rgba(0,0,0,0.55)] text-xs sm:text-sm font-bold tracking-wide whitespace-nowrap ${
                      turnToast.isMine
                        ? 'bg-emerald-950/90 border-emerald-400/55 text-emerald-200'
                        : 'bg-[#0D141E]/90 border-amber-400/45 text-amber-200'
                    }`}
                  >
                    {turnToast.text}
                  </div>
                </motion.div>
              )}
            </AnimatePresence>

            {/* Private Room Waiting Overlay */}
            {isWaitingForOpponent && gameState.roomId && (
              <div className="absolute inset-0 z-20 flex items-center justify-center bg-[#05080D]/70 backdrop-blur-[3px] rounded-2xl p-4">
                <motion.div
                  initial={{ opacity: 0, scale: 0.96, y: 8 }}
                  animate={{ opacity: 1, scale: 1, y: 0 }}
                  transition={{ duration: 0.2 }}
                  className="w-full max-w-md bg-[#0E1520] border border-amber-200/20 rounded-2xl p-6 sm:p-7 text-center shadow-[0_24px_64px_rgba(0,0,0,0.75)] flex flex-col items-center gap-4"
                >
                  <div className="flex flex-col gap-1">
                    <h2 className="text-xl font-bold text-white">Waiting for Opponent</h2>
                    <p className="text-sm text-slate-400">
                      Share this room code or invite link with a friend to start the match.
                    </p>
                  </div>

                  <div className="w-full py-3.5 px-5 rounded-xl bg-[#060A0F] border border-amber-400/30 font-mono text-3xl font-bold tracking-[0.22em] text-amber-400 tabular-nums">
                    {gameState.roomId}
                  </div>

                  <div className="flex items-center gap-3 w-full">
                    <button
                      type="button"
                      onClick={copyRoomCode}
                      className="flex-1 py-2.5 px-4 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 text-xs font-bold inline-flex items-center justify-center gap-2 transition-colors whitespace-nowrap"
                    >
                      {copiedCode ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                      <span>{copiedCode ? 'Code Copied' : 'Copy Code'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={copyInviteLink}
                      className="flex-1 py-2.5 px-4 rounded-xl bg-slate-800 hover:bg-slate-700 text-white border border-white/10 text-xs font-semibold inline-flex items-center justify-center gap-2 transition-colors whitespace-nowrap"
                    >
                      {copiedLink ? <Check className="w-4 h-4 text-emerald-400" /> : <LinkIcon className="w-4 h-4" />}
                      <span>{copiedLink ? 'Link Copied' : 'Copy Invite Link'}</span>
                    </button>
                  </div>
                </motion.div>
              </div>
            )}

            {/* Game Over / Victory Modal */}
            {gameState.phase === 'game_over' && winnerPlayer && (
              <div className="absolute inset-0 z-30 flex items-center justify-center bg-[#05080D]/78 backdrop-blur-xs rounded-2xl p-4">
                <motion.div
                  initial={{ opacity: 0, scale: 0.94, y: 10 }}
                  animate={{ opacity: 1, scale: 1, y: 0 }}
                  transition={{ duration: 0.22 }}
                  className="w-full max-w-md bg-[#0E1520] border border-amber-200/25 rounded-2xl p-6 sm:p-8 text-center shadow-[0_24px_64px_rgba(0,0,0,0.8)] flex flex-col items-center gap-5"
                >
                  <div
                    className={`w-16 h-16 rounded-2xl flex items-center justify-center border ${
                      didIWin
                        ? 'bg-amber-400/15 border-amber-400/40 text-amber-400'
                        : 'bg-slate-800/80 border-white/10 text-slate-300'
                    }`}
                  >
                    <Trophy className="w-8 h-8" />
                  </div>

                  <div className="flex flex-col gap-1.5">
                    <h2 className="text-2xl sm:text-3xl font-bold text-white">
                      {gameState.mode === 'local'
                        ? `${winnerPlayer.name} Wins!`
                        : didIWin
                        ? 'Victory!'
                        : `${winnerPlayer.name} Wins`}
                    </h2>
                    <p className="text-sm text-slate-300">
                      {gameState.winReason ?? 'Match complete'}
                    </p>
                    <p className="text-xs text-slate-500 pt-1 tabular-nums">
                      Shots played: {gameState.shotCount}
                    </p>
                  </div>

                  {lastPayout && lastPayout.delta !== 0 && (
                    <div
                      className={`w-full px-4 py-2.5 rounded-xl border text-xs font-semibold flex flex-col gap-1 ${
                        lastPayout.debtResetTriggered
                          ? 'bg-amber-500/10 border-amber-400/35 text-amber-200'
                          : lastPayout.delta > 0
                          ? 'bg-emerald-500/12 border-emerald-400/35 text-emerald-300'
                          : 'bg-red-500/12 border-red-400/35 text-red-300'
                      }`}
                    >
                      <span className="font-mono text-sm font-bold tabular-nums">
                        {lastPayout.delta > 0
                          ? `+${formatMoney(lastPayout.delta)} Won`
                          : `${formatMoney(lastPayout.delta)} Lost`}
                      </span>
                      {lastPayout.debtResetTriggered ? (
                        <span className="text-[11px] text-amber-300/90">
                          Reached -$1,000 debt limit — Balance reset to $0
                        </span>
                      ) : (
                        <span className="text-[11px] text-slate-300 font-mono tabular-nums">
                          Balance: {formatMoney(lastPayout.newBalance)}
                        </span>
                      )}
                    </div>
                  )}

                  <div className="flex items-center gap-3 w-full pt-1">
                    {gameState.mode === 'online' ? (
                      <button
                        type="button"
                        disabled={
                          hasVotedRematch ||
                          !gameState.players[0].connected ||
                          !gameState.players[1].connected
                        }
                        onClick={onEmitRematch}
                        className="flex-1 py-2.5 px-4 rounded-xl bg-amber-400 hover:bg-amber-300 disabled:opacity-50 text-slate-950 text-sm font-bold inline-flex items-center justify-center gap-2 transition-colors whitespace-nowrap"
                      >
                        <RotateCcw className="w-4 h-4" />
                        <span>
                          {hasVotedRematch
                            ? `Waiting (${gameState.rematchVotes.length}/2)`
                            : gameState.rematchVotes.length === 1
                            ? 'Accept Rematch'
                            : 'Rematch'}
                        </span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={onRestartLocal}
                        className="flex-1 py-2.5 px-4 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 text-sm font-bold inline-flex items-center justify-center gap-2 transition-colors whitespace-nowrap"
                      >
                        <RotateCcw className="w-4 h-4" />
                        <span>Play Again</span>
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={onLeave}
                      className="flex-1 py-2.5 px-4 rounded-xl bg-slate-800 hover:bg-slate-700 text-white border border-white/10 text-sm font-semibold transition-colors whitespace-nowrap"
                    >
                      Back to Lobby
                    </button>
                  </div>
                </motion.div>
              </div>
            )}
          </div>
        </div>

        {/* Bottom Precision Aim & Context Action Bar */}
        <div className="w-full max-w-[1160px] flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 rounded-xl bg-[#0D141E]/90 border border-amber-200/12 text-xs text-slate-300 shadow-[0_8px_24px_rgba(0,0,0,0.35)]">
          <div className="flex items-center gap-2.5">
            {gameState.phase !== 'game_over' && !isWaitingForOpponent && (
              <span
                className={`text-[11px] font-bold uppercase tracking-wider px-2 py-0.5 rounded whitespace-nowrap shrink-0 ${
                  isMyTurn
                    ? 'bg-emerald-400/15 text-emerald-300 border border-emerald-400/35'
                    : 'bg-amber-400/15 text-amber-300 border border-amber-400/30'
                }`}
              >
                {gameState.mode === 'local'
                  ? `${activePlayer.name}'s Turn`
                  : isMyTurn
                  ? 'Your Turn'
                  : `${activePlayer.name}'s Turn`}
              </span>
            )}
            {gameState.phase === 'ball_in_hand' && isMyTurn ? (
              <span className="text-amber-300 font-semibold">
                Ball in Hand: Drag the cue ball anywhere on the felt and release to place.
              </span>
            ) : currentPlayerOnEight && isMyTurn && gameState.phase === 'aiming' ? (
              <span className="text-amber-300 font-semibold">
                8-Ball Shot: Click any pocket to call it
                {gameState.calledPocket !== null
                  ? ` (Called: ${POCKETS[gameState.calledPocket]?.label})`
                  : ''}.
              </span>
            ) : gameState.isBreak && isMyTurn ? (
              <span>
                Break Shot: Drag the cue ball behind the white line or pull the Power bar to break.
              </span>
            ) : isMyTurn ? (
              <span>
                Drag table to aim · Pull Power bar (or hold Space) to shoot · Shift for fine aim.
              </span>
            ) : (
              <span className="text-slate-400">
                Watching {activePlayer.name}'s aim, power, and spin live...
              </span>
            )}
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              disabled={!canInteract}
              onClick={() => nudgeAim(-0.004)}
              className="p-1.5 rounded-lg bg-[#152030] hover:bg-[#1E2E44] border border-white/10 disabled:opacity-40 text-slate-200 transition-colors"
              title="Fine aim left (Left Arrow)"
              aria-label="Fine aim left"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              disabled={!canInteract}
              onClick={() => setFineAimEnabled((v) => !v)}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                fineAimEnabled
                  ? 'bg-amber-400 text-slate-950'
                  : 'bg-[#152030] border border-white/10 text-slate-200 hover:bg-[#1E2E44]'
              } disabled:opacity-40`}
            >
              <Crosshair className="w-3.5 h-3.5" />
              <span>Fine Aim</span>
            </button>
            <button
              type="button"
              disabled={!canInteract}
              onClick={() => nudgeAim(0.004)}
              className="p-1.5 rounded-lg bg-[#152030] hover:bg-[#1E2E44] border border-white/10 disabled:opacity-40 text-slate-200 transition-colors"
              title="Fine aim right (Right Arrow)"
              aria-label="Fine aim right"
            >
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </main>
    </div>
  );
};
