import {
  BALL_COLORS,
  BALL_RADIUS,
  FOOT_SPOT_X,
  FOOT_SPOT_Y,
  HEAD_STRING_X,
  POCKETS,
  TABLE_HEIGHT,
  TABLE_WIDTH,
} from '../shared/types.ts';
import type {
  AimPreview,
  BallState,
  TableTheme,
} from '../shared/types.ts';

// Outer wooden frame thickness in table coordinate space
export const RAIL_THICKNESS = 58;
export const CANVAS_LOGICAL_WIDTH = TABLE_WIDTH + RAIL_THICKNESS * 2;
export const CANVAS_LOGICAL_HEIGHT = TABLE_HEIGHT + RAIL_THICKNESS * 2;

export interface PocketAnimation {
  ballId: number;
  pocketId: number;
  startX: number;
  startY: number;
  startTime: number;
}

export interface RenderOptions {
  balls: BallState[];
  theme: TableTheme;
  aimPreview: AimPreview | null;
  cueAngle: number;
  cuePower: number; // 0 to 1
  showCue: boolean;
  cueStrikeAnim: number; // 0 = idle, >0 = forward strike thrust progress
  ballInHand: boolean;
  kitchenOnly: boolean;
  isBreak: boolean;
  canPlaceCueBall: boolean;
  ghostCuePos: { x: number; y: number; valid: boolean } | null;
  highlightPocketsForEight: boolean;
  calledPocket: number | null;
  hoveredPocket: number | null;
  pocketAnims: PocketAnimation[];
  now: number;
}

const THEME_PALETTES: Record<
  TableTheme,
  {
    feltCenter: string;
    feltMid: string;
    feltEdge: string;
    cushionLight: string;
    cushionDark: string;
    woodOuter: string;
    woodInner: string;
    woodHighlight: string;
    metalLight: string;
    metalMid: string;
    metalDark: string;
  }
> = {
  blue: {
    feltCenter: '#1E7CC9',
    feltMid: '#1360A3',
    feltEdge: '#0A3B68',
    cushionLight: '#196DB8',
    cushionDark: '#09345A',
    woodOuter: '#351A0F',
    woodInner: '#592E1B',
    woodHighlight: '#7D4529',
    metalLight: '#F3DFAA',
    metalMid: '#CFA14B',
    metalDark: '#78541C',
  },
  green: {
    feltCenter: '#178250',
    feltMid: '#0F633C',
    feltEdge: '#073A22',
    cushionLight: '#157548',
    cushionDark: '#06321D',
    woodOuter: '#35190E',
    woodInner: '#5B2F1B',
    woodHighlight: '#7B4326',
    metalLight: '#F4E1AF',
    metalMid: '#D4A852',
    metalDark: '#7C591F',
  },
  burgundy: {
    feltCenter: '#91293C',
    feltMid: '#701C2C',
    feltEdge: '#430D17',
    cushionLight: '#852335',
    cushionDark: '#3A0A13',
    woodOuter: '#1E1412',
    woodInner: '#36231D',
    woodHighlight: '#4E342B',
    metalLight: '#E5E7EB',
    metalMid: '#B8C0CC',
    metalDark: '#596577',
  },
};

// Cached procedural textures so we never re-allocate per frame
let cachedFeltPattern: CanvasPattern | null = null;
let cachedWoodPattern: CanvasPattern | null = null;

function getFeltPattern(ctx: CanvasRenderingContext2D): CanvasPattern | null {
  if (cachedFeltPattern) return cachedFeltPattern;
  if (typeof document === 'undefined') return null;

  const tile = document.createElement('canvas');
  tile.width = 96;
  tile.height = 96;
  const tctx = tile.getContext('2d');
  if (!tctx) return null;

  // Fine woven worsted wool micro-grain
  const img = tctx.createImageData(96, 96);
  let seed = 4219;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  for (let i = 0; i < img.data.length; i += 4) {
    const px = (i / 4) % 96;
    const py = Math.floor(i / 4 / 96);
    const weave = ((px + py) % 2 === 0 ? 1 : -1) * 7;
    const grain = (rand() - 0.5) * 18;
    const v = 128 + weave + grain;
    img.data[i] = v;
    img.data[i + 1] = v;
    img.data[i + 2] = v;
    img.data[i + 3] = 16; // Subtle tactile weave alpha
  }
  tctx.putImageData(img, 0, 0);
  cachedFeltPattern = ctx.createPattern(tile, 'repeat');
  return cachedFeltPattern;
}

function getWoodPattern(ctx: CanvasRenderingContext2D): CanvasPattern | null {
  if (cachedWoodPattern) return cachedWoodPattern;
  if (typeof document === 'undefined') return null;

  const tile = document.createElement('canvas');
  tile.width = 160;
  tile.height = 64;
  const tctx = tile.getContext('2d');
  if (!tctx) return null;

  tctx.clearRect(0, 0, 160, 64);
  for (let y = 0; y < 64; y += 2) {
    const wave = Math.sin(y * 0.25) * 0.5 + 0.5;
    tctx.strokeStyle = wave > 0.5 ? 'rgba(255, 224, 185, 0.055)' : 'rgba(15, 6, 2, 0.14)';
    tctx.lineWidth = 1.2;
    tctx.beginPath();
    tctx.moveTo(0, y);
    tctx.bezierCurveTo(50, y + Math.sin(y) * 2, 110, y - Math.cos(y) * 2, 160, y);
    tctx.stroke();
  }
  cachedWoodPattern = ctx.createPattern(tile, 'repeat');
  return cachedWoodPattern;
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/**
 * Draws the tournament mahogany frame with wood grain, brushed brass castings,
 * woven felt surface, cushion bevels, diamond sights, and sunken leather pockets.
 */
function drawTableSurface(
  ctx: CanvasRenderingContext2D,
  theme: TableTheme,
  opts: RenderOptions
) {
  const pal = THEME_PALETTES[theme];
  const R = RAIL_THICKNESS;

  // Outer ambient shadow underneath table frame
  ctx.save();
  ctx.shadowColor = 'rgba(0, 0, 0, 0.78)';
  ctx.shadowBlur = 34;
  ctx.shadowOffsetY = 14;
  drawRoundedRect(ctx, 3, 3, CANVAS_LOGICAL_WIDTH - 6, CANVAS_LOGICAL_HEIGHT - 6, 30);
  ctx.fillStyle = pal.woodOuter;
  ctx.fill();
  ctx.restore();

  // Polished rosewood / mahogany outer rail with warm bevel gradient
  const woodGrad = ctx.createLinearGradient(0, 0, 0, CANVAS_LOGICAL_HEIGHT);
  woodGrad.addColorStop(0, pal.woodHighlight);
  woodGrad.addColorStop(0.06, pal.woodInner);
  woodGrad.addColorStop(0.5, pal.woodOuter);
  woodGrad.addColorStop(0.94, pal.woodInner);
  woodGrad.addColorStop(1, '#1B0C06');

  drawRoundedRect(ctx, 3, 3, CANVAS_LOGICAL_WIDTH - 6, CANVAS_LOGICAL_HEIGHT - 6, 30);
  ctx.fillStyle = woodGrad;
  ctx.fill();

  // Procedural subtle wood grain overlay clipped to frame
  const woodPattern = getWoodPattern(ctx);
  if (woodPattern) {
    ctx.save();
    drawRoundedRect(ctx, 3, 3, CANVAS_LOGICAL_WIDTH - 6, CANVAS_LOGICAL_HEIGHT - 6, 30);
    ctx.clip();
    ctx.fillStyle = woodPattern;
    ctx.fillRect(0, 0, CANVAS_LOGICAL_WIDTH, CANVAS_LOGICAL_HEIGHT);
    ctx.restore();
  }

  // Lacquer specular rim highlights
  ctx.strokeStyle = 'rgba(255, 236, 204, 0.22)';
  ctx.lineWidth = 1.6;
  drawRoundedRect(ctx, 5, 5, CANVAS_LOGICAL_WIDTH - 10, CANVAS_LOGICAL_HEIGHT - 10, 28);
  ctx.stroke();

  ctx.strokeStyle = 'rgba(0, 0, 0, 0.55)';
  ctx.lineWidth = 2;
  drawRoundedRect(ctx, 12, 12, CANVAS_LOGICAL_WIDTH - 24, CANVAS_LOGICAL_HEIGHT - 24, 22);
  ctx.stroke();

  // Inner wood rail bevel frame
  const innerRim = R - 16;
  drawRoundedRect(
    ctx,
    innerRim,
    innerRim,
    CANVAS_LOGICAL_WIDTH - innerRim * 2,
    CANVAS_LOGICAL_HEIGHT - innerRim * 2,
    12
  );
  ctx.fillStyle = pal.cushionDark;
  ctx.fill();

  // Brushed brass/steel corner castings with rivets
  const drawCornerPlate = (cx: number, cy: number, startAngle: number) => {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(startAngle);
    const g = ctx.createLinearGradient(-30, -30, 38, 38);
    g.addColorStop(0, pal.metalDark);
    g.addColorStop(0.32, pal.metalLight);
    g.addColorStop(0.58, pal.metalMid);
    g.addColorStop(1, pal.metalDark);
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.moveTo(-26, -26);
    ctx.lineTo(48, -26);
    ctx.lineTo(48, -5);
    ctx.quadraticCurveTo(10, -5, -5, 10);
    ctx.lineTo(-5, 48);
    ctx.lineTo(-26, 48);
    ctx.closePath();
    ctx.fill();

    ctx.strokeStyle = 'rgba(0, 0, 0, 0.45)';
    ctx.lineWidth = 1.1;
    ctx.stroke();

    // Recessed brass rivets
    ctx.fillStyle = 'rgba(30, 20, 8, 0.48)';
    for (const [rx, ry] of [
      [34, -15],
      [-15, 34],
    ]) {
      ctx.beginPath();
      ctx.arc(rx, ry, 2.3, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  };

  drawCornerPlate(29, 29, 0);
  drawCornerPlate(CANVAS_LOGICAL_WIDTH - 29, 29, Math.PI / 2);
  drawCornerPlate(CANVAS_LOGICAL_WIDTH - 29, CANVAS_LOGICAL_HEIGHT - 29, Math.PI);
  drawCornerPlate(29, CANVAS_LOGICAL_HEIGHT - 29, -Math.PI / 2);

  // Side pocket metal plates
  const drawSidePlate = (x: number, y: number) => {
    const g = ctx.createLinearGradient(x - 38, y, x + 38, y);
    g.addColorStop(0, pal.metalDark);
    g.addColorStop(0.3, pal.metalMid);
    g.addColorStop(0.5, pal.metalLight);
    g.addColorStop(0.7, pal.metalMid);
    g.addColorStop(1, pal.metalDark);
    drawRoundedRect(ctx, x - 38, y - 9, 76, 18, 6);
    ctx.fillStyle = g;
    ctx.fill();
    ctx.strokeStyle = 'rgba(0,0,0,0.45)';
    ctx.lineWidth = 1;
    ctx.stroke();
  };
  drawSidePlate(CANVAS_LOGICAL_WIDTH / 2, 12);
  drawSidePlate(CANVAS_LOGICAL_WIDTH / 2, CANVAS_LOGICAL_HEIGHT - 12);

  // Mother-of-pearl diamond sights with tiny brass bevels along all 4 rails
  const drawDiamond = (dx: number, dy: number) => {
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(dx, dy - 4.6);
    ctx.lineTo(dx + 3.6, dy);
    ctx.lineTo(dx, dy + 4.6);
    ctx.lineTo(dx - 3.6, dy);
    ctx.closePath();
    const dg = ctx.createLinearGradient(dx - 3, dy - 4, dx + 3, dy + 4);
    dg.addColorStop(0, '#FFFDF7');
    dg.addColorStop(1, '#D7CBAE');
    ctx.fillStyle = dg;
    ctx.fill();
    ctx.strokeStyle = 'rgba(0,0,0,0.4)';
    ctx.lineWidth = 0.8;
    ctx.stroke();
    ctx.restore();
  };

  for (const frac of [1 / 8, 2 / 8, 3 / 8, 5 / 8, 6 / 8, 7 / 8]) {
    const sx = R + TABLE_WIDTH * frac;
    drawDiamond(sx, R * 0.44);
    drawDiamond(sx, CANVAS_LOGICAL_HEIGHT - R * 0.44);
  }
  for (const frac of [1 / 4, 2 / 4, 3 / 4]) {
    const sy = R + TABLE_HEIGHT * frac;
    drawDiamond(R * 0.44, sy);
    drawDiamond(CANVAS_LOGICAL_WIDTH - R * 0.44, sy);
  }

  // --- PLAYING FELT SURFACE (translated to table coordinates 0..1000, 0..500) ---
  ctx.save();
  ctx.translate(R, R);

  // Overhead tournament lamp spotlight gradient across the cloth
  const feltGrad = ctx.createRadialGradient(
    TABLE_WIDTH * 0.5,
    TABLE_HEIGHT * 0.46,
    55,
    TABLE_WIDTH * 0.5,
    TABLE_HEIGHT * 0.5,
    TABLE_WIDTH * 0.66
  );
  feltGrad.addColorStop(0, pal.feltCenter);
  feltGrad.addColorStop(0.56, pal.feltMid);
  feltGrad.addColorStop(1, pal.feltEdge);

  ctx.fillStyle = feltGrad;
  ctx.fillRect(0, 0, TABLE_WIDTH, TABLE_HEIGHT);

  // Tactile woven worsted wool micro-texture
  const feltPattern = getFeltPattern(ctx);
  if (feltPattern) {
    ctx.fillStyle = feltPattern;
    ctx.fillRect(0, 0, TABLE_WIDTH, TABLE_HEIGHT);
  }

  // Cushion rubber strips framing the felt (6 beveled segments)
  const cw = 16;
  const drawCushionSegment = (pts: Array<[number, number]>, light: boolean) => {
    ctx.beginPath();
    ctx.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
    ctx.closePath();
    ctx.fillStyle = light ? pal.cushionLight : pal.cushionDark;
    ctx.fill();
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.44)';
    ctx.lineWidth = 1.2;
    ctx.stroke();
  };

  drawCushionSegment(
    [
      [32, -cw],
      [TABLE_WIDTH / 2 - 26, -cw],
      [TABLE_WIDTH / 2 - 33, 0],
      [42, 0],
    ],
    true
  );
  drawCushionSegment(
    [
      [TABLE_WIDTH / 2 + 26, -cw],
      [TABLE_WIDTH - 32, -cw],
      [TABLE_WIDTH - 42, 0],
      [TABLE_WIDTH / 2 + 33, 0],
    ],
    true
  );
  drawCushionSegment(
    [
      [42, TABLE_HEIGHT],
      [TABLE_WIDTH / 2 - 33, TABLE_HEIGHT],
      [TABLE_WIDTH / 2 - 26, TABLE_HEIGHT + cw],
      [32, TABLE_HEIGHT + cw],
    ],
    false
  );
  drawCushionSegment(
    [
      [TABLE_WIDTH / 2 + 33, TABLE_HEIGHT],
      [TABLE_WIDTH - 42, TABLE_HEIGHT],
      [TABLE_WIDTH - 32, TABLE_HEIGHT + cw],
      [TABLE_WIDTH / 2 + 26, TABLE_HEIGHT + cw],
    ],
    false
  );
  drawCushionSegment(
    [
      [-cw, 32],
      [0, 42],
      [0, TABLE_HEIGHT - 42],
      [-cw, TABLE_HEIGHT - 32],
    ],
    true
  );
  drawCushionSegment(
    [
      [TABLE_WIDTH, 42],
      [TABLE_WIDTH + cw, 32],
      [TABLE_WIDTH + cw, TABLE_HEIGHT - 32],
      [TABLE_WIDTH, TABLE_HEIGHT - 42],
    ],
    false
  );

  // Subtle cushion edge highlight line
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(42, 0.5);
  ctx.lineTo(TABLE_WIDTH / 2 - 33, 0.5);
  ctx.moveTo(TABLE_WIDTH / 2 + 33, 0.5);
  ctx.lineTo(TABLE_WIDTH - 42, 0.5);
  ctx.stroke();

  // Deep inner cushion drop shadows onto the felt
  const topShadow = ctx.createLinearGradient(0, 0, 0, 22);
  topShadow.addColorStop(0, 'rgba(0,0,0,0.42)');
  topShadow.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = topShadow;
  ctx.fillRect(0, 0, TABLE_WIDTH, 22);

  const leftShadow = ctx.createLinearGradient(0, 0, 20, 0);
  leftShadow.addColorStop(0, 'rgba(0,0,0,0.34)');
  leftShadow.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = leftShadow;
  ctx.fillRect(0, 0, 20, TABLE_HEIGHT);

  const botShadow = ctx.createLinearGradient(0, TABLE_HEIGHT - 18, 0, TABLE_HEIGHT);
  botShadow.addColorStop(0, 'rgba(0,0,0,0)');
  botShadow.addColorStop(1, 'rgba(0,0,0,0.32)');
  ctx.fillStyle = botShadow;
  ctx.fillRect(0, TABLE_HEIGHT - 18, TABLE_WIDTH, 18);

  const rightShadow = ctx.createLinearGradient(TABLE_WIDTH - 18, 0, TABLE_WIDTH, 0);
  rightShadow.addColorStop(0, 'rgba(0,0,0,0)');
  rightShadow.addColorStop(1, 'rgba(0,0,0,0.3)');
  ctx.fillStyle = rightShadow;
  ctx.fillRect(TABLE_WIDTH - 18, 0, 18, TABLE_HEIGHT);

  // Baulk / Head String Line, Center Ring, Head Spot & Foot Spot
  ctx.save();
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.22)';
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.moveTo(HEAD_STRING_X, 2);
  ctx.lineTo(HEAD_STRING_X, TABLE_HEIGHT - 2);
  ctx.stroke();

  // Subtle geometric center ornament (refined double ring)
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.055)';
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.arc(TABLE_WIDTH / 2, TABLE_HEIGHT / 2, 56, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(TABLE_WIDTH / 2, TABLE_HEIGHT / 2, 42, 0, Math.PI * 2);
  ctx.stroke();

  // Head & Foot spots
  ctx.fillStyle = 'rgba(255, 255, 255, 0.34)';
  ctx.beginPath();
  ctx.arc(HEAD_STRING_X, TABLE_HEIGHT / 2, 3.4, 0, Math.PI * 2);
  ctx.fill();

  ctx.beginPath();
  ctx.arc(FOOT_SPOT_X, FOOT_SPOT_Y, 4.2, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // Subtle playable zone overlay during break / ball-in-hand
  if (opts.canPlaceCueBall && (opts.ballInHand || opts.isBreak)) {
    const zoneW = opts.kitchenOnly ? HEAD_STRING_X : TABLE_WIDTH;
    ctx.save();
    ctx.fillStyle = 'rgba(255, 255, 255, 0.045)';
    ctx.fillRect(0, 0, zoneW, TABLE_HEIGHT);
    if (opts.kitchenOnly) {
      ctx.strokeStyle = 'rgba(251, 191, 36, 0.6)';
      ctx.lineWidth = 2;
      ctx.setLineDash([7, 5]);
      ctx.beginPath();
      ctx.moveTo(HEAD_STRING_X, 2);
      ctx.lineTo(HEAD_STRING_X, TABLE_HEIGHT - 2);
      ctx.stroke();
    }
    ctx.restore();
  }

  // Sunken Leather Pockets + Called-Pocket Ring for 8-Ball
  for (const p of POCKETS) {
    // Leather rim lip
    ctx.beginPath();
    ctx.arc(p.x, p.y, p.radius + 4, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(0, 0, 0, 0.56)';
    ctx.fill();

    // Inner deep sunken pocket cavity
    const pGrad = ctx.createRadialGradient(p.x, p.y, 4, p.x, p.y, p.radius);
    pGrad.addColorStop(0, '#010205');
    pGrad.addColorStop(0.68, '#080C12');
    pGrad.addColorStop(1, '#1B2330');
    ctx.beginPath();
    ctx.arc(p.x, p.y, p.radius, 0, Math.PI * 2);
    ctx.fillStyle = pGrad;
    ctx.fill();

    ctx.beginPath();
    ctx.arc(p.x, p.y, p.radius, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
    ctx.lineWidth = 1;
    ctx.stroke();

    // Highlight pockets when player is shooting the 8-ball
    if (opts.highlightPocketsForEight) {
      const isCalled = opts.calledPocket === p.id;
      const isHovered = opts.hoveredPocket === p.id;
      const pulse = 0.62 + 0.38 * Math.sin(opts.now / 260);

      ctx.save();
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.radius + (isCalled ? 6 : 4), 0, Math.PI * 2);
      if (isCalled) {
        ctx.strokeStyle = '#F59E0B';
        ctx.lineWidth = 3.5;
        ctx.fillStyle = 'rgba(245, 158, 11, 0.24)';
        ctx.fill();
        ctx.stroke();
      } else if (isHovered) {
        ctx.strokeStyle = 'rgba(251, 191, 36, 0.92)';
        ctx.lineWidth = 2.5;
        ctx.fillStyle = 'rgba(251, 191, 36, 0.14)';
        ctx.fill();
        ctx.stroke();
      } else {
        ctx.strokeStyle = `rgba(255, 255, 255, ${0.32 * pulse})`;
        ctx.lineWidth = 2;
        ctx.setLineDash([4, 4]);
        ctx.stroke();
      }
      ctx.restore();
    }
  }

  ctx.restore();
}

/**
 * Draws a single 3D-shaded pool ball with authentic drop shadow, rolling stripe orientation,
 * crisp white number disc, and overhead glossy specular reflection.
 */
function drawPoolBall(
  ctx: CanvasRenderingContext2D,
  ball: BallState,
  x: number,
  y: number,
  radius: number,
  alpha = 1
) {
  const info = BALL_COLORS[ball.id] ?? { base: '#FFFFFF', stripe: false };

  ctx.save();
  ctx.globalAlpha = alpha;

  // Soft directional drop shadow beneath ball
  ctx.beginPath();
  ctx.ellipse(x + 2.4, y + 3.6, radius * 1.04, radius * 0.94, 0, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(0, 0, 0, 0.46)';
  ctx.fill();

  // Clip to ball sphere
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.clip();

  if (ball.id === 0) {
    const cueGrad = ctx.createRadialGradient(
      x - radius * 0.34,
      y - radius * 0.34,
      radius * 0.08,
      x,
      y,
      radius
    );
    cueGrad.addColorStop(0, '#FFFFFF');
    cueGrad.addColorStop(0.65, '#ECEFF4');
    cueGrad.addColorStop(1, '#B4BFCE');
    ctx.fillStyle = cueGrad;
    ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);

    // Subtle red training dot that rotates with the cue ball quaternion
    const { qx, qy, qz, qw } = ball;
    const rx = 2 * (qx * qz + qw * qy);
    const ry = 2 * (qy * qz - qw * qx);
    const rz = 1 - 2 * (qx * qx + qy * qy);
    if (rz > -0.1) {
      const dotX = x + rx * radius * 0.85;
      const dotY = y + ry * radius * 0.85;
      ctx.beginPath();
      ctx.arc(dotX, dotY, 2.2 * Math.max(0.45, rz), 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(220, 38, 38, 0.74)';
      ctx.fill();
    }
  } else {
    ctx.fillStyle = info.stripe ? '#F7F4EC' : info.base;
    ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);

    const { qx, qy, qz, qw } = ball;
    const fx = 2 * (qx * qz + qw * qy);
    const fy = 2 * (qy * qz - qw * qx);
    const fz = 1 - 2 * (qx * qx + qy * qy);
    const py = 1 - 2 * (qx * qx + qz * qz);
    const px = 2 * (qx * qy - qw * qz);
    const stripeAngle = Math.atan2(py, px);

    if (info.stripe) {
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(stripeAngle);
      const bandOffset = fy * radius * 0.35;
      ctx.fillStyle = info.base;
      ctx.fillRect(-radius * 1.2, -radius * 0.56 + bandOffset, radius * 2.4, radius * 1.12);
      ctx.restore();
    }

    const faceX = x + fx * radius * 0.42;
    const faceY = y + fy * radius * 0.42;
    const visibility = Math.max(0.42, (fz + 1) * 0.5);

    ctx.save();
    ctx.translate(faceX, faceY);
    const circleR = radius * 0.46;
    ctx.beginPath();
    ctx.arc(0, 0, circleR, 0, Math.PI * 2);
    ctx.fillStyle = '#FAFAF9';
    ctx.globalAlpha = alpha * Math.min(1, visibility + 0.35);
    ctx.fill();

    ctx.fillStyle = '#0F172A';
    ctx.font = `700 ${Math.round(radius * 0.72)}px "Outfit", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(ball.id), 0, 0.5);
    ctx.restore();

    const shadeGrad = ctx.createRadialGradient(
      x - radius * 0.34,
      y - radius * 0.36,
      radius * 0.1,
      x,
      y,
      radius * 1.05
    );
    shadeGrad.addColorStop(0, 'rgba(255, 255, 255, 0.26)');
    shadeGrad.addColorStop(0.52, 'rgba(255, 255, 255, 0)');
    shadeGrad.addColorStop(0.84, 'rgba(0, 0, 0, 0.28)');
    shadeGrad.addColorStop(1, 'rgba(0, 0, 0, 0.56)');
    ctx.fillStyle = shadeGrad;
    ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);
  }

  // Overhead specular highlight
  ctx.beginPath();
  ctx.ellipse(
    x - radius * 0.32,
    y - radius * 0.34,
    radius * 0.27,
    radius * 0.16,
    -Math.PI / 4,
    0,
    Math.PI * 2
  );
  ctx.fillStyle = 'rgba(255, 255, 255, 0.78)';
  ctx.fill();

  // Crisp edge rim
  ctx.beginPath();
  ctx.arc(x, y, radius - 0.5, 0, Math.PI * 2);
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.28)';
  ctx.lineWidth = 1;
  ctx.stroke();

  ctx.restore();
}

/**
 * Draws the upgraded 8 Ball Pool aiming guideline with live Follow/Draw/English spin paths,
 * extended object-ball pocket lock, and scratch-risk warnings.
 */
function drawAimGuideline(ctx: CanvasRenderingContext2D, preview: AimPreview) {
  ctx.save();
  ctx.translate(RAIL_THICKNESS, RAIL_THICKNESS);

  const lineColor = preview.isLegalTarget ? 'rgba(255, 255, 255, 0.92)' : 'rgba(248, 113, 113, 0.88)';

  // Main aim ray from cue ball to ghost ball
  ctx.strokeStyle = lineColor;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(preview.startX, preview.startY);
  ctx.lineTo(preview.endX, preview.endY);
  ctx.stroke();

  // Ghost cue ball circle at exact impact point
  ctx.beginPath();
  ctx.arc(preview.endX, preview.endY, BALL_RADIUS, 0, Math.PI * 2);
  ctx.strokeStyle = lineColor;
  ctx.lineWidth = 1.8;
  ctx.fillStyle = preview.isLegalTarget
    ? 'rgba(255, 255, 255, 0.14)'
    : 'rgba(239, 68, 68, 0.18)';
  ctx.fill();
  ctx.stroke();

  if (preview.hitBallId !== null && preview.hitBallX !== undefined && preview.hitBallY !== undefined) {
    if (!preview.isLegalTarget) {
      const r = BALL_RADIUS * 0.52;
      ctx.strokeStyle = '#EF4444';
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.moveTo(preview.endX - r, preview.endY - r);
      ctx.lineTo(preview.endX + r, preview.endY + r);
      ctx.moveTo(preview.endX + r, preview.endY - r);
      ctx.lineTo(preview.endX - r, preview.endY + r);
      ctx.stroke();
    } else if (preview.targetEndX !== undefined && preview.targetEndY !== undefined) {
      const lockedPocket = preview.targetPocketId !== null && preview.targetPocketId !== undefined;

      // Object ball predicted line (extended up to pocket/rail/blocking ball)
      const grad = ctx.createLinearGradient(
        preview.hitBallX,
        preview.hitBallY,
        preview.targetEndX,
        preview.targetEndY
      );
      if (lockedPocket) {
        grad.addColorStop(0, 'rgba(255, 255, 255, 0.96)');
        grad.addColorStop(0.65, 'rgba(253, 224, 71, 0.9)');
        grad.addColorStop(1, 'rgba(245, 158, 11, 0.85)');
      } else {
        grad.addColorStop(0, 'rgba(255, 255, 255, 0.94)');
        grad.addColorStop(1, 'rgba(255, 255, 255, 0.2)');
      }

      ctx.strokeStyle = grad;
      ctx.lineWidth = lockedPocket ? 2.8 : 2.4;
      ctx.beginPath();
      ctx.moveTo(preview.hitBallX, preview.hitBallY);
      ctx.lineTo(preview.targetEndX, preview.targetEndY);
      ctx.stroke();

      // Subtle target endpoint marker (glowing pocket lock ring or impact dot)
      if (lockedPocket) {
        const pocket = POCKETS[preview.targetPocketId!];
        if (pocket) {
          ctx.beginPath();
          ctx.arc(pocket.x, pocket.y, pocket.radius - 3, 0, Math.PI * 2);
          ctx.strokeStyle = 'rgba(251, 191, 36, 0.82)';
          ctx.lineWidth = 2.2;
          ctx.stroke();
        }
      } else {
        ctx.beginPath();
        ctx.arc(preview.targetEndX, preview.targetEndY, 3, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(255, 255, 255, 0.55)';
        ctx.fill();
      }

      // Spin-reactive Cue Ball post-impact trajectory (Follow / Draw / Deflection)
      if (
        preview.cueDeflectEndX !== undefined &&
        preview.cueDeflectEndY !== undefined &&
        Math.hypot(preview.cueDeflectEndX - preview.endX, preview.cueDeflectEndY - preview.endY) > 6
      ) {
        const cueGrad = ctx.createLinearGradient(
          preview.endX,
          preview.endY,
          preview.cueDeflectEndX,
          preview.cueDeflectEndY
        );

        if (preview.cueScratchRisk) {
          cueGrad.addColorStop(0, 'rgba(248, 113, 113, 0.95)');
          cueGrad.addColorStop(1, 'rgba(239, 68, 68, 0.35)');
        } else if (preview.hasSpinEffect) {
          cueGrad.addColorStop(0, 'rgba(251, 191, 36, 0.95)');
          cueGrad.addColorStop(1, 'rgba(251, 191, 36, 0.25)');
        } else {
          cueGrad.addColorStop(0, 'rgba(255, 255, 255, 0.72)');
          cueGrad.addColorStop(1, 'rgba(255, 255, 255, 0.16)');
        }

        ctx.strokeStyle = cueGrad;
        ctx.lineWidth = preview.hasSpinEffect || preview.cueScratchRisk ? 2.2 : 1.7;
        ctx.setLineDash([5, 4]);
        ctx.beginPath();
        ctx.moveTo(preview.endX, preview.endY);
        ctx.lineTo(preview.cueDeflectEndX, preview.cueDeflectEndY);
        ctx.stroke();
        ctx.setLineDash([]);

        // Small arrowhead / endpoint indicator on cue ball predicted path so Follow vs Draw is unmistakable
        ctx.beginPath();
        ctx.arc(preview.cueDeflectEndX, preview.cueDeflectEndY, 3.2, 0, Math.PI * 2);
        ctx.fillStyle = preview.cueScratchRisk
          ? '#EF4444'
          : preview.hasSpinEffect
          ? '#FBBF24'
          : 'rgba(255, 255, 255, 0.65)';
        ctx.fill();
      }
    }
  } else if (
    preview.hitWall &&
    preview.wallReflectEndX !== undefined &&
    preview.wallReflectEndY !== undefined
  ) {
    // Extended cushion bank / kick rebound line (bends live with Left/Right English spin)
    const wallGrad = ctx.createLinearGradient(
      preview.endX,
      preview.endY,
      preview.wallReflectEndX,
      preview.wallReflectEndY
    );
    if (preview.hasSpinEffect) {
      wallGrad.addColorStop(0, 'rgba(251, 191, 36, 0.9)');
      wallGrad.addColorStop(1, 'rgba(251, 191, 36, 0.14)');
    } else {
      wallGrad.addColorStop(0, 'rgba(255, 255, 255, 0.7)');
      wallGrad.addColorStop(1, 'rgba(255, 255, 255, 0.1)');
    }

    ctx.strokeStyle = wallGrad;
    ctx.lineWidth = preview.hasSpinEffect ? 2.1 : 1.7;
    ctx.setLineDash([6, 4]);
    ctx.beginPath();
    ctx.moveTo(preview.endX, preview.endY);
    ctx.lineTo(preview.wallReflectEndX, preview.wallReflectEndY);
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.beginPath();
    ctx.arc(preview.wallReflectEndX, preview.wallReflectEndY, 3, 0, Math.PI * 2);
    ctx.fillStyle = preview.hasSpinEffect ? '#FBBF24' : 'rgba(255, 255, 255, 0.5)';
    ctx.fill();
  }

  ctx.restore();
}

/**
 * Draws a bespoke inlaid tournament cue stick with maple shaft, pearl diamond inlays,
 * brass collar, linen wrap, and dynamic pullback power tension.
 */
function drawCueStick(
  ctx: CanvasRenderingContext2D,
  cueX: number,
  cueY: number,
  angle: number,
  power: number,
  strikeAnim: number
) {
  ctx.save();
  ctx.translate(RAIL_THICKNESS + cueX, RAIL_THICKNESS + cueY);
  ctx.rotate(angle);

  const baseOffset = BALL_RADIUS + 8;
  const pullback = power * 98;
  const thrust = strikeAnim > 0 ? Math.sin(strikeAnim * Math.PI) * 14 : 0;
  const tipX = -(baseOffset + pullback - thrust);

  const cueLength = 396;
  const tipHalfW = 2.6;
  const buttHalfW = 6.5;

  // Soft shadow underneath cue stick
  ctx.save();
  ctx.translate(0, 6);
  ctx.beginPath();
  ctx.moveTo(tipX, -tipHalfW);
  ctx.lineTo(tipX - cueLength, -buttHalfW);
  ctx.lineTo(tipX - cueLength, buttHalfW);
  ctx.lineTo(tipX, tipHalfW);
  ctx.closePath();
  ctx.fillStyle = 'rgba(0, 0, 0, 0.38)';
  ctx.fill();
  ctx.restore();

  // Blue chalked leather tip
  ctx.fillStyle = '#2563EB';
  ctx.fillRect(tipX - 5, -tipHalfW, 5, tipHalfW * 2);

  // Ivory ferrule
  ctx.fillStyle = '#F8FAFC';
  ctx.fillRect(tipX - 15, -tipHalfW * 1.05, 10, tipHalfW * 2.1);

  // Tapered Maple Shaft
  const shaftGrad = ctx.createLinearGradient(0, -5, 0, 5);
  shaftGrad.addColorStop(0, '#F5DEB3');
  shaftGrad.addColorStop(0.32, '#FFF5DC');
  shaftGrad.addColorStop(1, '#BC8F55');

  ctx.beginPath();
  ctx.moveTo(tipX - 15, -tipHalfW * 1.05);
  ctx.lineTo(tipX - 216, -4.7);
  ctx.lineTo(tipX - 216, 4.7);
  ctx.lineTo(tipX - 15, tipHalfW * 1.05);
  ctx.closePath();
  ctx.fillStyle = shaftGrad;
  ctx.fill();

  // Brushed brass joint collar
  const collarGrad = ctx.createLinearGradient(0, -5, 0, 5);
  collarGrad.addColorStop(0, '#9A6F22');
  collarGrad.addColorStop(0.45, '#FDE68A');
  collarGrad.addColorStop(1, '#785116');
  ctx.fillStyle = collarGrad;
  ctx.fillRect(tipX - 223, -4.8, 7, 9.6);

  // Inlaid Ebony & Rosewood Butt
  const buttGrad = ctx.createLinearGradient(0, -6.5, 0, 6.5);
  buttGrad.addColorStop(0, '#2C1A13');
  buttGrad.addColorStop(0.34, '#623724');
  buttGrad.addColorStop(0.7, '#1B100C');
  buttGrad.addColorStop(1, '#0C0705');

  ctx.beginPath();
  ctx.moveTo(tipX - 223, -4.8);
  ctx.lineTo(tipX - 388, -buttHalfW);
  ctx.lineTo(tipX - 388, buttHalfW);
  ctx.lineTo(tipX - 223, 4.8);
  ctx.closePath();
  ctx.fillStyle = buttGrad;
  ctx.fill();

  // Pearlescent diamond inlays along the forearm
  ctx.fillStyle = 'rgba(255, 248, 231, 0.82)';
  for (const dx of [tipX - 242, tipX - 255]) {
    ctx.beginPath();
    ctx.moveTo(dx + 4, 0);
    ctx.lineTo(dx, -2.5);
    ctx.lineTo(dx - 4, 0);
    ctx.lineTo(dx, 2.5);
    ctx.closePath();
    ctx.fill();
  }

  // Gold accent rings
  ctx.fillStyle = '#F59E0B';
  ctx.fillRect(tipX - 268, -5.2, 3.5, 10.4);
  ctx.fillRect(tipX - 356, -6.0, 4.5, 12.0);

  // Textured Irish linen wrap
  ctx.fillStyle = 'rgba(12, 18, 28, 0.78)';
  ctx.fillRect(tipX - 352, -5.8, 84, 11.6);

  // Rubber butt bumper
  ctx.beginPath();
  ctx.roundRect(tipX - cueLength, -buttHalfW, 8, buttHalfW * 2, [3, 0, 0, 3]);
  ctx.fillStyle = '#1E293B';
  ctx.fill();

  ctx.restore();
}

export function renderPoolTable(ctx: CanvasRenderingContext2D, opts: RenderOptions): void {
  ctx.clearRect(0, 0, CANVAS_LOGICAL_WIDTH, CANVAS_LOGICAL_HEIGHT);

  // 1. Table wood frame, felt, cushions, and pockets
  drawTableSurface(ctx, opts.theme, opts);

  // 2. Pocket drop animations & soft golden pocket ripple
  ctx.save();
  ctx.translate(RAIL_THICKNESS, RAIL_THICKNESS);
  for (const anim of opts.pocketAnims) {
    const elapsed = opts.now - anim.startTime;
    const t = Math.min(1, elapsed / 260);
    const pocket = POCKETS[anim.pocketId];
    if (!pocket) continue;

    // Subtle pocket splash ring
    ctx.save();
    ctx.beginPath();
    ctx.arc(pocket.x, pocket.y, pocket.radius + t * 14, 0, Math.PI * 2);
    ctx.strokeStyle = `rgba(251, 191, 36, ${(1 - t) * 0.45})`;
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.restore();

    const px = anim.startX + (pocket.x - anim.startX) * t;
    const py = anim.startY + (pocket.y - anim.startY) * t;
    const r = BALL_RADIUS * (1 - t * 0.45);
    const ball = opts.balls.find((b) => b.id === anim.ballId);
    if (ball) {
      drawPoolBall(ctx, ball, px, py, r, 1 - t);
    }
  }
  ctx.restore();

  // 3. Aim guideline
  if (opts.aimPreview && opts.showCue) {
    drawAimGuideline(ctx, opts.aimPreview);
  }

  // 4. All active unpocketed pool balls
  ctx.save();
  ctx.translate(RAIL_THICKNESS, RAIL_THICKNESS);
  for (const ball of opts.balls) {
    if (ball.pocketed) continue;
    drawPoolBall(ctx, ball, ball.x, ball.y, BALL_RADIUS, 1);

    if (ball.id === 0 && opts.canPlaceCueBall && (opts.ballInHand || opts.isBreak)) {
      const pulse = 0.55 + 0.45 * Math.sin(opts.now / 240);
      ctx.beginPath();
      ctx.arc(ball.x, ball.y, BALL_RADIUS + 6, 0, Math.PI * 2);
      ctx.strokeStyle = `rgba(251, 191, 36, ${0.45 + 0.45 * pulse})`;
      ctx.lineWidth = 2.2;
      ctx.stroke();
    }
  }

  // Ghost cue ball indicator while dragging Ball-in-Hand
  if (opts.ghostCuePos) {
    ctx.beginPath();
    ctx.arc(opts.ghostCuePos.x, opts.ghostCuePos.y, BALL_RADIUS + 4, 0, Math.PI * 2);
    ctx.strokeStyle = opts.ghostCuePos.valid ? '#10B981' : '#EF4444';
    ctx.lineWidth = 2.5;
    ctx.fillStyle = opts.ghostCuePos.valid
      ? 'rgba(16, 185, 129, 0.16)'
      : 'rgba(239, 68, 68, 0.22)';
    ctx.fill();
    ctx.stroke();
  }
  ctx.restore();

  // 5. Cue Stick
  const cueBall = opts.balls.find((b) => b.id === 0);
  if (opts.showCue && cueBall && !cueBall.pocketed) {
    drawCueStick(ctx, cueBall.x, cueBall.y, opts.cueAngle, opts.cuePower, opts.cueStrikeAnim);
  }
}
