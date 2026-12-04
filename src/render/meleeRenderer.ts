import { SHIELD_MAX_HP, SHIELD_RADIUS_MAX, SHIELD_RADIUS_MIN, WORLD_HEIGHT, WORLD_WIDTH } from "../engine/constants";
import { FIGHTERS } from "../engine/fighters";
import { getActiveHitboxesForRender, getFighterMoveData, getHurtbox } from "../engine/simulation";
import { STAGES } from "../engine/stages";
import { FighterState, GameEvent, GameState } from "../engine/types";

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  size: number;
  color: string;
  kind: "spark" | "ring" | "dust" | "beam";
  angle?: number;
}

export interface RenderOptions {
  showHitboxes: boolean;
  showFrameData: boolean;
  pingMs?: number;
  rollbacks?: number;
}

export class MeleeRenderer {
  private particles: Particle[] = [];
  private shakeTimer = 0;
  private shakeIntensity = 0;
  private flashAlpha = 0;

  public consumeEvents(events: GameEvent[]): void {
    for (const ev of events) {
      if (ev.type === "hit" || ev.type === "sweetspot") {
        const sweet = ev.type === "sweetspot";
        const count = sweet ? 18 : 10;
        this.shakeTimer = sweet ? 10 : 5;
        this.shakeIntensity = sweet ? 11 : 5;
        if (sweet) this.flashAlpha = 0.25;

        this.particles.push({
          x: ev.x,
          y: ev.y,
          vx: 0,
          vy: 0,
          life: sweet ? 16 : 11,
          maxLife: sweet ? 16 : 11,
          size: sweet ? 68 : 42,
          color: sweet ? "#ffe066" : ev.color ?? "#ffffff",
          kind: "ring",
        });

        for (let i = 0; i < count; i++) {
          const ang = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.4;
          const spd = (sweet ? 6 : 4) + Math.random() * (sweet ? 10 : 6);
          this.particles.push({
            x: ev.x,
            y: ev.y,
            vx: Math.cos(ang) * spd,
            vy: Math.sin(ang) * spd,
            life: 12 + Math.floor(Math.random() * 10),
            maxLife: 22,
            size: sweet ? 4.5 : 3,
            color: i % 2 === 0 ? "#ffffff" : sweet ? "#ffaa00" : ev.color ?? "#ff2a4b",
            kind: "spark",
          });
        }
      } else if (ev.type === "ko") {
        this.shakeTimer = 18;
        this.shakeIntensity = 16;
        this.flashAlpha = 0.42;
        this.particles.push({
          x: ev.x,
          y: ev.y,
          vx: 0,
          vy: 0,
          life: 28,
          maxLife: 28,
          size: 160,
          color: ev.color ?? "#ff2a4b",
          kind: "beam",
          angle: Math.atan2(-ev.y, -ev.x),
        });
      } else if (ev.type === "wavedash" || ev.type === "dash" || ev.type === "jump") {
        for (let i = 0; i < 6; i++) {
          this.particles.push({
            x: ev.x + (Math.random() - 0.5) * 16,
            y: ev.y - 2,
            vx: (Math.random() - 0.5) * 3.5,
            vy: -Math.random() * 2.2 - 0.5,
            life: 14,
            maxLife: 14,
            size: 5 + Math.random() * 4,
            color: ev.type === "wavedash" ? ev.color ?? "#ffffff" : "rgba(255,255,255,0.65)",
            kind: "dust",
          });
        }
      } else if (ev.type === "lcancel" || ev.type === "tech") {
        this.particles.push({
          x: ev.x,
          y: ev.y - 24,
          vx: 0,
          vy: 0,
          life: 14,
          maxLife: 14,
          size: 52,
          color: ev.type === "lcancel" ? "#ffffff" : "#00e5ff",
          kind: "ring",
        });
      }
    }
  }

  public render(ctx: CanvasRenderingContext2D, state: GameState, opts: RenderOptions): void {
    const w = ctx.canvas.width;
    const h = ctx.canvas.height;
    const stage = STAGES[state.stageId];

    // Step particles
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.x += p.vx;
      p.y += p.vy;
      p.vx *= 0.92;
      p.vy *= 0.92;
      p.life--;
      if (p.life <= 0) this.particles.splice(i, 1);
    }
    if (this.shakeTimer > 0) this.shakeTimer--;
    if (this.flashAlpha > 0) this.flashAlpha = Math.max(0, this.flashAlpha - 0.04);

    // 1. High-contrast Stickman Fighter: Epic Battle backdrop
    const grad = ctx.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, stage.theme.skyTop);
    grad.addColorStop(1, stage.theme.skyBottom);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    // Subtle dramatic sun/moon disc & silhouetted dojo horizon
    ctx.save();
    ctx.fillStyle = stage.theme.accent;
    ctx.globalAlpha = 0.14;
    ctx.beginPath();
    ctx.arc(w * 0.5, h * 0.42, Math.min(w, h) * 0.26, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 1;

    // Distant silhouetted mountains/pillars
    ctx.fillStyle = stage.theme.silhouette;
    ctx.beginPath();
    ctx.moveTo(0, h);
    ctx.lineTo(0, h * 0.72);
    ctx.lineTo(w * 0.18, h * 0.58);
    ctx.lineTo(w * 0.36, h * 0.7);
    ctx.lineTo(w * 0.52, h * 0.62);
    ctx.lineTo(w * 0.72, h * 0.74);
    ctx.lineTo(w * 0.88, h * 0.56);
    ctx.lineTo(w, h * 0.68);
    ctx.lineTo(w, h);
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    // Camera transform (fit logical 1280x720 centered at 0,0)
    const scale = Math.min(w / WORLD_WIDTH, h / WORLD_HEIGHT);
    const shakeX = this.shakeTimer > 0 ? (Math.random() - 0.5) * this.shakeIntensity : 0;
    const shakeY = this.shakeTimer > 0 ? (Math.random() - 0.5) * this.shakeIntensity : 0;

    ctx.save();
    ctx.translate(w / 2 + shakeX, h / 2 + shakeY);
    ctx.scale(scale, scale);

    // 2. Stage geometry
    this.drawStage(ctx, state);

    // 3. Projectiles
    for (const proj of state.projectiles) {
      ctx.save();
      ctx.shadowColor = proj.color;
      ctx.shadowBlur = 16;
      ctx.fillStyle = "#ffffff";
      ctx.beginPath();
      ctx.ellipse(proj.x, proj.y, proj.radius * 2.2, proj.radius * 0.65, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = proj.color;
      ctx.lineWidth = 3;
      ctx.stroke();
      ctx.restore();
    }

    // 4. Fighters (Stickman Fighter silhouettes + glowing headbands/weapons)
    for (const f of state.fighters) {
      if (f.state !== "dead") {
        this.drawStickman(ctx, f, state.frame, opts.showHitboxes);
      }
    }

    // 5. Particles & Hitsparks
    this.drawParticles(ctx);

    ctx.restore();

    // Screen impact flash
    if (this.flashAlpha > 0) {
      ctx.fillStyle = `rgba(255,255,255,${this.flashAlpha.toFixed(2)})`;
      ctx.fillRect(0, 0, w, h);
    }

    // 6. Arcade HUD (Percents, Stocks, Countdown, Winner, Frame Data)
    this.drawHUD(ctx, state, opts);
  }

  private drawStage(ctx: CanvasRenderingContext2D, state: GameState): void {
    const stage = STAGES[state.stageId];
    const floor = stage.mainFloor;

    // Under-stage dramatic pedestal
    ctx.save();
    ctx.fillStyle = "#08090d";
    ctx.beginPath();
    ctx.moveTo(floor.x + 12, floor.y);
    ctx.lineTo(floor.x + floor.width - 12, floor.y);
    ctx.lineTo(floor.x + floor.width - 65, floor.y + 135);
    ctx.lineTo(floor.x + 65, floor.y + 135);
    ctx.closePath();
    ctx.fill();

    // Main arena top surface
    ctx.fillStyle = stage.theme.floorFill;
    ctx.fillRect(floor.x, floor.y, floor.width, 22);

    // Crisp glowing top edge (high readability like Stickman Fighter)
    ctx.shadowColor = stage.theme.floorEdge;
    ctx.shadowBlur = 14;
    ctx.fillStyle = stage.theme.floorEdge;
    ctx.fillRect(floor.x, floor.y, floor.width, 4);
    ctx.shadowBlur = 0;

    // Ledge corner indicators
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(floor.x, floor.y, 10, 8);
    ctx.fillRect(floor.x + floor.width - 10, floor.y, 10, 8);

    // Pass-through platforms
    for (const plat of stage.platforms) {
      ctx.fillStyle = stage.theme.platformFill;
      ctx.fillRect(plat.x, plat.y, plat.width, 10);
      ctx.fillStyle = stage.theme.accent;
      ctx.fillRect(plat.x, plat.y, plat.width, 3);
    }
    ctx.restore();
  }

  private drawStickman(
    ctx: CanvasRenderingContext2D,
    f: FighterState,
    frame: number,
    showHitboxes: boolean
  ): void {
    const attr = FIGHTERS[f.fighterId];
    const dir = f.facing;

    ctx.save();
    ctx.translate(f.x, f.y);

    // Invincibility / L-Cancel flash
    const invFlash = f.invincibleFrames > 0 && frame % 4 < 2;
    const lcFlash = f.lCancelSuccessFlash > 0;
    const bodyColor = lcFlash ? "#ffffff" : invFlash ? "#93c5fd" : "#0b0b0f";
    const outlineColor = lcFlash ? attr.accentColor : f.slot === 0 ? attr.accentColor : "#ffffff";

    // Subtle ground shadow
    if (f.grounded) {
      ctx.fillStyle = "rgba(0,0,0,0.45)";
      ctx.beginPath();
      ctx.ellipse(0, 2, 20, 5, 0, 0, Math.PI * 2);
      ctx.fill();
    }

    // Dynamic body lean / squash
    let scaleX = 1;
    let scaleY = 1;
    let rot = 0;
    if (f.state === "jumpsquat" || f.state === "landing" || f.state === "waveland") {
      scaleX = 1.18;
      scaleY = 0.82;
    } else if (f.state === "crouch") {
      scaleX = 1.15;
      scaleY = 0.65;
    } else if (f.state === "dash" || f.state === "run") {
      rot = dir * 0.24;
    } else if (f.state === "hitstun" || f.state === "tumble") {
      rot = frame * 0.35 * dir;
    } else if (f.state === "roll_f" || f.state === "roll_b" || f.state === "tech_f" || f.state === "tech_b") {
      rot = (f.stateFrame / Math.max(1, f.stateDuration)) * Math.PI * 2 * dir;
    }

    ctx.rotate(rot);
    ctx.scale(scaleX, scaleY);

    // Pose joint computation
    const t = f.stateFrame * 0.35;
    const isMoving = f.state === "dash" || f.state === "run" || f.state === "walk";
    const legSwing = isMoving ? Math.sin(t * 1.4) * 16 : !f.grounded ? 8 : 0;
    const armSwing = isMoving ? -Math.sin(t * 1.4) * 14 : 0;

    const hipX = 0;
    const hipY = -28;
    const shoulderX = dir * (isMoving ? 6 : 2);
    const shoulderY = -52;
    const headX = shoulderX + dir * 2;
    const headY = -64;

    // Attack limb extension
    let frontHandX = shoulderX + dir * (16 + armSwing * 0.4);
    let frontHandY = shoulderY + 10;
    let backHandX = shoulderX - dir * (12 - armSwing * 0.4);
    let backHandY = shoulderY + 12;
    let frontFootX = hipX + dir * (12 + legSwing);
    let frontFootY = 0;
    let backFootX = hipX - dir * (12 + legSwing);
    let backFootY = 0;

    if (!f.grounded) {
      frontFootY = -6;
      backFootY = -10;
    }

    if (f.state === "attack" && f.currentMove) {
      const m = f.currentMove;
      if (m === "jab" || m === "fsmash" || m === "neutralB" || m === "sideB") {
        frontHandX = shoulderX + dir * 36;
        frontHandY = shoulderY + 2;
      } else if (m === "utilt" || m === "usmash" || m === "uair" || m === "upB") {
        frontHandX = shoulderX + dir * 10;
        frontHandY = shoulderY - 34;
      } else if (m === "dtilt" || m === "dsmash" || m === "dair") {
        frontFootX = hipX + dir * 28;
        frontFootY = -4;
      } else if (m === "fair" || m === "ftilt" || m === "dashAttack") {
        frontFootX = hipX + dir * 34;
        frontFootY = -24;
      } else if (m === "bair") {
        backFootX = hipX - dir * 34;
        backFootY = -26;
      }
    }

    // Draw bold outer glow/outline then solid black stickman core (Epic Battle aesthetic!)
    const drawLimbs = (stroke: string, width: number) => {
      ctx.strokeStyle = stroke;
      ctx.lineWidth = width;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";

      // Torso
      ctx.beginPath();
      ctx.moveTo(hipX, hipY);
      ctx.lineTo(shoulderX, shoulderY);
      ctx.stroke();

      // Legs
      ctx.beginPath();
      ctx.moveTo(hipX, hipY);
      ctx.lineTo((hipX + frontFootX) * 0.5 + dir * 4, (hipY + frontFootY) * 0.5);
      ctx.lineTo(frontFootX, frontFootY);
      ctx.moveTo(hipX, hipY);
      ctx.lineTo((hipX + backFootX) * 0.5 - dir * 3, (hipY + backFootY) * 0.5);
      ctx.lineTo(backFootX, backFootY);
      ctx.stroke();

      // Arms
      ctx.beginPath();
      ctx.moveTo(shoulderX, shoulderY);
      ctx.lineTo(frontHandX, frontHandY);
      ctx.moveTo(shoulderX, shoulderY);
      ctx.lineTo(backHandX, backHandY);
      ctx.stroke();

      // Head
      ctx.fillStyle = stroke;
      ctx.beginPath();
      ctx.arc(headX, headY, width > 7 ? 12 : 9.5, 0, Math.PI * 2);
      ctx.fill();
    };

    // High-contrast accent rim + stark black silhouette
    drawLimbs(outlineColor, 10);
    drawLimbs(bodyColor, 6.5);

    // Flowing glowing headband / scarf (instant P1/P2 + archetype readability!)
    ctx.strokeStyle = attr.accentColor;
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(headX - dir * 6, headY - 2);
    ctx.quadraticCurveTo(
      headX - dir * 18,
      headY - 4 + Math.sin(frame * 0.3) * 5,
      headX - dir * 28,
      headY + 4 + Math.cos(frame * 0.25) * 6
    );
    ctx.stroke();

    // Kensei Katana Blade
    if (attr.hasSword) {
      const swordAngle =
        f.state === "attack" ? -0.4 + (f.stateFrame / Math.max(1, f.stateDuration)) * 1.8 : -0.7;
      const tipX = frontHandX + Math.cos(swordAngle) * 44 * dir;
      const tipY = frontHandY + Math.sin(swordAngle) * 44;
      ctx.save();
      ctx.shadowColor = attr.accentColor;
      ctx.shadowBlur = 12;
      ctx.strokeStyle = "#ffffff";
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(frontHandX, frontHandY);
      ctx.lineTo(tipX, tipY);
      ctx.stroke();
      ctx.strokeStyle = attr.accentColor;
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.restore();
    }

    // Blitz Hexagonal Shine Reflector!
    if (f.fighterId === "blitz" && f.state === "attack" && f.currentMove === "downB") {
      ctx.save();
      ctx.translate(0, -34);
      ctx.strokeStyle = "#00e5ff";
      ctx.fillStyle = "rgba(0, 229, 255, 0.28)";
      ctx.lineWidth = 3;
      ctx.beginPath();
      for (let i = 0; i < 6; i++) {
        const a = (Math.PI / 3) * i - Math.PI / 6;
        const r = 34;
        if (i === 0) ctx.moveTo(Math.cos(a) * r, Math.sin(a) * r);
        else ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
      }
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }

    // Attack motion smear arc
    if (f.state === "attack" && f.currentMove) {
      const hbs = getActiveHitboxesForRender(f);
      for (const { spec } of hbs) {
        ctx.save();
        ctx.fillStyle = spec.sweetspot ? "rgba(255, 224, 102, 0.35)" : `${attr.accentColor}44`;
        ctx.beginPath();
        ctx.arc(spec.offsetX * dir, spec.offsetY, spec.radius * 0.85, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
    }

    // Shield bubble
    if (f.state === "shield" || f.state === "shield_stun") {
      const ratio = Math.max(0, f.shieldHp / SHIELD_MAX_HP);
      const r = SHIELD_RADIUS_MIN + (SHIELD_RADIUS_MAX - SHIELD_RADIUS_MIN) * ratio;
      ctx.fillStyle = f.slot === 0 ? "rgba(0, 229, 255, 0.28)" : "rgba(255, 42, 75, 0.28)";
      ctx.strokeStyle = f.slot === 0 ? "#00e5ff" : "#ff2a4b";
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(0, -36, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }

    // Player tag above head (P1 / P2)
    ctx.scale(1 / scaleX, 1 / scaleY);
    ctx.rotate(-rot);
    ctx.font = "900 12px system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.fillStyle = f.slot === 0 ? "#00e5ff" : "#ff2a4b";
    ctx.fillText(f.slot === 0 ? "P1" : "P2", 0, -84);

    ctx.restore();

    // Training Mode Hitbox / Hurtbox Overlay (in world coords)
    if (showHitboxes) {
      const hurt = getHurtbox(f);
      ctx.save();
      ctx.strokeStyle = f.invincibleFrames > 0 ? "#60a5fa" : "#22c55e";
      ctx.fillStyle = f.invincibleFrames > 0 ? "rgba(96,165,250,0.2)" : "rgba(34,197,94,0.16)";
      ctx.lineWidth = 2;
      ctx.fillRect(hurt.x, hurt.y, hurt.w, hurt.h);
      ctx.strokeRect(hurt.x, hurt.y, hurt.w, hurt.h);

      const activeHbs = getActiveHitboxesForRender(f);
      for (const { spec, wx, wy } of activeHbs) {
        ctx.fillStyle = spec.sweetspot ? "rgba(250, 204, 21, 0.42)" : "rgba(239, 68, 68, 0.4)";
        ctx.strokeStyle = spec.sweetspot ? "#facc15" : "#ef4444";
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.arc(wx, wy, spec.radius, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
      ctx.restore();
    }
  }

  private drawParticles(ctx: CanvasRenderingContext2D): void {
    for (const p of this.particles) {
      const alpha = Math.max(0, p.life / p.maxLife);
      ctx.save();
      ctx.globalAlpha = alpha;
      if (p.kind === "ring") {
        const progress = 1 - alpha;
        ctx.strokeStyle = p.color;
        ctx.lineWidth = 4 * alpha;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size * (0.25 + progress * 0.9), 0, Math.PI * 2);
        ctx.stroke();
      } else if (p.kind === "beam") {
        ctx.translate(p.x, p.y);
        ctx.rotate(p.angle ?? 0);
        ctx.fillStyle = p.color;
        ctx.fillRect(0, -p.size * 0.25 * alpha, 900, p.size * 0.5 * alpha);
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, -p.size * 0.1 * alpha, 900, p.size * 0.2 * alpha);
      } else {
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size * alpha, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }
  }

  private drawHUD(ctx: CanvasRenderingContext2D, state: GameState, opts: RenderOptions): void {
    const w = ctx.canvas.width;
    const h = ctx.canvas.height;

    // Bottom Melee-style Damage & Stock Cards
    const cardW = 220;
    const cardH = 82;
    const positions = [w * 0.26 - cardW / 2, w * 0.74 - cardW / 2];

    for (let i = 0; i < 2; i++) {
      const f = state.fighters[i];
      const attr = FIGHTERS[f.fighterId];
      const x = positions[i];
      const y = h - cardH - 18;

      ctx.save();
      ctx.fillStyle = "rgba(10, 11, 18, 0.85)";
      ctx.strokeStyle = attr.accentColor;
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.roundRect(x, y, cardW, cardH, 10);
      ctx.fill();
      ctx.stroke();

      // Name & Tag
      ctx.fillStyle = attr.accentColor;
      ctx.font = "900 14px system-ui, sans-serif";
      ctx.textAlign = "left";
      ctx.fillText(`P${i + 1} · ${attr.name}`, x + 14, y + 22);

      // Stocks dots
      if (!state.trainingMode) {
        for (let s = 0; s < f.stocks; s++) {
          ctx.fillStyle = attr.accentColor;
          ctx.beginPath();
          ctx.arc(x + 20 + s * 16, y + 40, 5.5, 0, Math.PI * 2);
          ctx.fill();
        }
      } else {
        ctx.fillStyle = "#94a3b8";
        ctx.font = "700 11px system-ui, sans-serif";
        ctx.fillText("TRAINING", x + 14, y + 42);
      }

      // Damage % (color shifts white -> yellow -> red like Melee!)
      const dmg = Math.floor(f.damage);
      const dmgColor = dmg >= 120 ? "#ff2a4b" : dmg >= 70 ? "#ffaa00" : "#ffffff";
      ctx.fillStyle = dmgColor;
      ctx.font = "900 42px system-ui, sans-serif";
      ctx.textAlign = "right";
      ctx.fillText(`${dmg}%`, x + cardW - 14, y + 64);

      // Combo badge
      if (f.comboCount >= 2 && state.frame - f.lastHitByFrame < 90) {
        ctx.fillStyle = "#ffe066";
        ctx.font = "900 13px system-ui, sans-serif";
        ctx.textAlign = "left";
        ctx.fillText(`${f.comboCount} HIT COMBO`, x + 14, y + 68);
      }
      ctx.restore();
    }

    // Netcode telemetry (top right)
    if (opts.pingMs !== undefined) {
      ctx.save();
      ctx.fillStyle = "rgba(10,11,18,0.75)";
      ctx.fillRect(w - 175, 12, 162, 34);
      ctx.fillStyle = opts.pingMs < 60 ? "#22c55e" : opts.pingMs < 110 ? "#facc15" : "#ef4444";
      ctx.font = "700 12px ui-monospace, monospace";
      ctx.textAlign = "right";
      ctx.fillText(`PING ${opts.pingMs}ms · RB ${opts.rollbacks ?? 0}`, w - 22, 33);
      ctx.restore();
    }

    // Training Mode Frame Data Strip (top left)
    if (opts.showFrameData) {
      const f = state.fighters[0];
      const move = getFighterMoveData(f);
      ctx.save();
      ctx.fillStyle = "rgba(10, 11, 18, 0.86)";
      ctx.strokeStyle = "#334155";
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.roundRect(14, 14, 340, 74, 8);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = "#00e5ff";
      ctx.font = "800 12px ui-monospace, monospace";
      ctx.textAlign = "left";
      const label = move
        ? `${move.name.toUpperCase()}  [F ${f.stateFrame}/${move.totalFrames}]`
        : `STATE: ${f.state.toUpperCase()}  [F ${f.stateFrame}]`;
      ctx.fillText(label, 26, 36);

      ctx.fillStyle = "#cbd5e1";
      ctx.font = "600 11px ui-monospace, monospace";
      const info = `POS (${Math.round(f.x)}, ${Math.round(f.y)})  VEL (${f.vx.toFixed(1)}, ${f.vy.toFixed(1)})  ${
        f.lCancelSuccessFlash > 0 ? "★ L-CANCEL!" : ""
      }`;
      ctx.fillText(info, 26, 56);

      // Frame bar visualization (Startup=Yellow, Active=Red, Endlag=Slate)
      if (move) {
        const barX = 26;
        const barY = 66;
        const barW = 314;
        const total = move.totalFrames;
        for (let fr = 1; fr <= total; fr++) {
          const isActive = move.hitboxes.some((hb) => fr >= hb.startFrame && fr <= hb.endFrame);
          const isBeforeFirst = move.hitboxes.length > 0 && fr < move.hitboxes[0].startFrame;
          ctx.fillStyle = isActive ? "#ef4444" : isBeforeFirst ? "#facc15" : "#475569";
          const segW = barW / total;
          ctx.fillRect(barX + (fr - 1) * segW, barY, Math.max(1, segW - 1), 10);
        }
        // Current frame cursor
        const curX = barX + ((Math.min(f.stateFrame, total) - 1) / Math.max(1, total)) * barW;
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(curX, barY - 2, 3, 14);
      }
      ctx.restore();
    }

    // Countdown Overlay
    if (state.matchStatus === "countdown") {
      const sec = Math.ceil(state.countdownFrames / 40);
      const text = sec >= 1 ? `${sec}` : "FIGHT!";
      ctx.save();
      ctx.font = "900 96px system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.fillStyle = "#ffffff";
      ctx.shadowColor = "#ff2a4b";
      ctx.shadowBlur = 24;
      ctx.fillText(text, w / 2, h / 2);
      ctx.restore();
    }

    // Winner Banner
    if (state.matchStatus === "finished" && state.winner !== -1) {
      const winFighter = state.fighters[state.winner];
      const attr = FIGHTERS[winFighter.fighterId];
      ctx.save();
      ctx.fillStyle = "rgba(0,0,0,0.55)";
      ctx.fillRect(0, h / 2 - 75, w, 150);
      ctx.font = "900 62px system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.fillStyle = attr.accentColor;
      ctx.shadowColor = attr.accentColor;
      ctx.shadowBlur = 20;
      ctx.fillText(`PLAYER ${state.winner + 1} (${attr.name}) WINS!`, w / 2, h / 2 + 16);
      ctx.restore();
    }
  }
}
