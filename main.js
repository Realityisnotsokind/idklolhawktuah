/* Two Balls Arena Simulation */
(function () {
  const canvas = document.getElementById('game');
  const ctx = canvas.getContext('2d');
  // favor crisper visuals
  ctx.imageSmoothingEnabled = false;

  const startBtn = document.getElementById('start-btn');
  const statusDiv = document.getElementById('status');

  // Arena dimensions
  const WIDTH = canvas.width; // 600
  const HEIGHT = canvas.height; // 600

  // Physics constants
  const GRAVITY = 500; // px/s^2 downward
  const FRICTION = 0.04; // unit/s fractional velocity drain
  const WALL_RESTITUTION = 0.98; // bouncy walls
  const MIN_SPEED = 160; // px/s minimum speed floor
  const MAX_SPEED = 320; // soft cap

  // Weapons
  const SPIN_RPS = 1; // 1 rotation per second
  const SPIN_RAD_PER_S = Math.PI * 2 * SPIN_RPS;
  const PARRY_THRESHOLD = 16; // px between tips for parry
  const GLOBAL_PARRY_PAUSE_MS = 300; // pause everything for 0.3s after parry
  const HIT_COOLDOWN_MS = 200; // avoid multi-hit same frame

  // Balls
  const BALL_RADIUS = 20; // can fit 25 easily in 600x600
  const RED_COLOR = '#e74c3c';
  const BLUE_COLOR = '#3498db';

  // Utility
  function clamp(value, min, max) { return Math.max(min, Math.min(max, value)); }
  function magnitude(x, y) { return Math.sqrt(x * x + y * y); }
  function normalize(x, y) {
    const m = magnitude(x, y) || 1;
    return { x: x / m, y: y / m };
  }
  function nowMs() { return performance.now(); }
  function lineToCircleMinDistance(ax, ay, bx, by, cx, cy) {
    // distance from point C to segment AB
    const abx = bx - ax, aby = by - ay;
    const acx = cx - ax, acy = cy - ay;
    const abLen2 = abx * abx + aby * aby;
    let t = (acx * abx + acy * aby) / (abLen2 || 1);
    t = clamp(t, 0, 1);
    const px = ax + abx * t;
    const py = ay + aby * t;
    const dx = cx - px;
    const dy = cy - py;
    return Math.sqrt(dx * dx + dy * dy);
  }
  function segmentsIntersect(p1, p2, p3, p4) {
    // Robust segment intersection for optional use
    function ccw(a, b, c) { return (c.y - a.y) * (b.x - a.x) > (b.y - a.y) * (c.x - a.x); }
    return (
      ccw(p1, p3, p4) !== ccw(p2, p3, p4) &&
      ccw(p1, p2, p3) !== ccw(p1, p2, p4)
    );
  }

  class Weapon {
    constructor(kind) {
      this.kind = kind; // 'sword' | 'spear'
      this.angle = 0; // radians
      this.spinDirection = 1; // will be set so balls are opposite
      this.angularSpeed = SPIN_RAD_PER_S;
      this.lastHitMs = -Infinity;
      this.lastParryMs = -Infinity;
      if (kind === 'sword') {
        this.baseDamage = 1;
        this.damagePerHitIncrease = 1;
        this.currentDamage = this.baseDamage;
        this.length = 54; // px
        this.width = 10; // px
      } else {
        this.baseDamage = 1;
        this.damagePerHitIncrease = 0.5;
        this.currentDamage = this.baseDamage;
        this.length = 62; // spear starts a bit longer
        this.width = 8;
        this.lengthGrowthPerHit = 4; // spear gets longer
      }
    }

    tipFrom(centerX, centerY) {
      const tx = centerX + Math.cos(this.angle) * this.length;
      const ty = centerY + Math.sin(this.angle) * this.length;
      return { x: tx, y: ty };
    }

    update(dt) {
      this.angle += this.spinDirection * this.angularSpeed * dt;
      // keep angle in -pi..pi for stability
      if (this.angle > Math.PI) this.angle -= Math.PI * 2;
      if (this.angle < -Math.PI) this.angle += Math.PI * 2;
    }

    draw(ctx, x, y) {
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(this.angle);

      // pixelated look via blocky rectangles
      ctx.fillStyle = this.kind === 'sword' ? '#888' : '#996633';
      const L = this.length;
      const W = this.width;
      // draw a rectangle from center to tip; center as origin
      ctx.fillRect(0, -W / 2, L, W);

      // blade/point tip
      ctx.fillStyle = this.kind === 'sword' ? '#c0c0c0' : '#d9b38c';
      ctx.fillRect(L - Math.max(6, W), -W / 2, Math.max(6, W), W);

      // simple guard/hilt near center for sword, or shaft band for spear
      ctx.fillStyle = '#333';
      if (this.kind === 'sword') {
        ctx.fillRect(6, -Math.max(12, W + 4) / 2, 4, Math.max(12, W + 4));
      } else {
        ctx.fillRect(L * 0.5, -W / 2, 3, W);
      }

      ctx.restore();
    }
  }

  class Ball {
    constructor(x, y, color, weaponKind) {
      this.x = x;
      this.y = y;
      this.vx = 0;
      this.vy = 0;
      this.radius = BALL_RADIUS;
      this.color = color;
      this.hp = 100; // start with 100 hp
      this.weapon = new Weapon(weaponKind);
      this.isDead = false;
      this.name = color === RED_COLOR ? 'Red' : 'Blue';
    }

    setVelocity(speed, directionRadians) {
      this.vx = Math.cos(directionRadians) * speed;
      this.vy = Math.sin(directionRadians) * speed;
    }

    ensureMinSpeed() {
      const speed = magnitude(this.vx, this.vy);
      if (speed < MIN_SPEED) {
        const dir = normalize(this.vx, this.vy);
        this.vx = dir.x * MIN_SPEED;
        this.vy = dir.y * MIN_SPEED;
      } else if (speed > MAX_SPEED) {
        const dir = normalize(this.vx, this.vy);
        this.vx = dir.x * MAX_SPEED;
        this.vy = dir.y * MAX_SPEED;
      }
    }

    updatePhysics(dt) {
      // gravity and friction
      this.vy += GRAVITY * dt;
      const frictionFactor = Math.max(0, 1 - FRICTION * dt);
      this.vx *= frictionFactor;
      this.vy *= frictionFactor;
      this.ensureMinSpeed();

      // integrate
      this.x += this.vx * dt;
      this.y += this.vy * dt;

      // wall collisions (bouncy)
      if (this.x - this.radius < 0) {
        this.x = this.radius;
        this.vx = Math.abs(this.vx) * WALL_RESTITUTION;
      } else if (this.x + this.radius > WIDTH) {
        this.x = WIDTH - this.radius;
        this.vx = -Math.abs(this.vx) * WALL_RESTITUTION;
      }
      if (this.y - this.radius < 0) {
        this.y = this.radius;
        this.vy = Math.abs(this.vy) * WALL_RESTITUTION;
      } else if (this.y + this.radius > HEIGHT) {
        this.y = HEIGHT - this.radius;
        this.vy = -Math.abs(this.vy) * WALL_RESTITUTION;
      }

      // speed floor after bounce
      this.ensureMinSpeed();
    }

    draw(ctx) {
      // ball
      ctx.save();
      ctx.fillStyle = this.color;
      ctx.beginPath();
      ctx.arc(this.x, this.y, this.radius, 0, Math.PI * 2);
      ctx.fill();

      // HP text centered in black
      ctx.fillStyle = '#000';
      ctx.font = 'bold 16px monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(Math.max(0, Math.round(this.hp))), this.x, this.y);

      // weapon
      this.weapon.draw(ctx, this.x, this.y);
      ctx.restore();
    }
  }

  // Simulation state
  const balls = [];
  let started = false;
  let lastFrameTime = 0;
  let pausedUntilMs = -Infinity;
  let winner = null;

  function resetGame() {
    balls.length = 0;
    winner = null;
    statusDiv.textContent = '';

    const margin = 80;
    const r = BALL_RADIUS;
    // positions far apart
    const red = new Ball(margin + r, margin + r, RED_COLOR, 'sword');
    const blue = new Ball(WIDTH - margin - r, HEIGHT - margin - r, BLUE_COLOR, 'spear');

    // weapons spin opposite by default
    red.weapon.spinDirection = 1;
    blue.weapon.spinDirection = -1;

    balls.push(red, blue);
  }

  function launchBalls() {
    const speed = 240; // good speed
    const dir1 = Math.random() * Math.PI * 2;
    let dir2 = Math.random() * Math.PI * 2;
    // ensure not too similar
    if (Math.abs(Math.cos(dir1 - dir2)) > 0.9) dir2 += Math.PI / 2;

    balls[0].setVelocity(speed, dir1);
    balls[1].setVelocity(speed, dir2);
  }

  function handleBallBallCollision(a, b) {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const dist = Math.sqrt(dx * dx + dy * dy) || 0.0001;
    const overlap = a.radius + b.radius - dist;
    if (overlap > 0) {
      // separate
      const nx = dx / dist;
      const ny = dy / dist;
      const push = overlap / 2 + 0.1;
      a.x -= nx * push; a.y -= ny * push;
      b.x += nx * push; b.y += ny * push;

      // elastic velocity swap along normal
      const va = a.vx * nx + a.vy * ny;
      const vb = b.vx * nx + b.vy * ny;
      const impulse = (vb - va);
      a.vx += nx * impulse; a.vy += ny * impulse;
      b.vx -= nx * impulse; b.vy -= ny * impulse;

      a.ensureMinSpeed();
      b.ensureMinSpeed();
    }
  }

  function applyWeaponHit(attacker, defender, tMs) {
    const weapon = attacker.weapon;
    if (tMs - weapon.lastHitMs < HIT_COOLDOWN_MS) return; // cooldown

    // compute line segment for weapon from center to tip
    const tip = weapon.tipFrom(attacker.x, attacker.y);
    const dist = lineToCircleMinDistance(attacker.x, attacker.y, tip.x, tip.y, defender.x, defender.y);
    if (dist <= defender.radius) {
      // hit
      defender.hp -= weapon.currentDamage;
      weapon.lastHitMs = tMs;
      if (weapon.kind === 'sword') {
        weapon.currentDamage += weapon.damagePerHitIncrease; // +1 each hit
      } else {
        weapon.currentDamage += weapon.damagePerHitIncrease; // +0.5 each hit
        weapon.length += weapon.lengthGrowthPerHit; // spear grows longer
      }

      // optional tiny knockback
      const nx = Math.cos(weapon.angle);
      const ny = Math.sin(weapon.angle);
      defender.vx += nx * 20; defender.vy += ny * 20;
      defender.ensureMinSpeed();

      if (defender.hp <= 0 && !winner) {
        defender.hp = 0;
        winner = attacker;
        started = false;
        statusDiv.textContent = `${attacker.name} wins!`;
      }
    }
  }

  function maybeParry(a, b, tMs) {
    const wa = a.weapon; const wb = b.weapon;
    if (tMs - wa.lastParryMs < GLOBAL_PARRY_PAUSE_MS || tMs - wb.lastParryMs < GLOBAL_PARRY_PAUSE_MS) {
      // keep opposite regardless
      if (wa.spinDirection === wb.spinDirection) wb.spinDirection *= -1;
      return false;
    }
    const tipA = wa.tipFrom(a.x, a.y);
    const tipB = wb.tipFrom(b.x, b.y);
    const dx = tipA.x - tipB.x;
    const dy = tipA.y - tipB.y;
    const dist = Math.sqrt(dx * dx + dy * dy);

    let parried = false;
    // consider parry if tips close or weapon segments intersect
    if (dist < PARRY_THRESHOLD) {
      parried = true;
    } else {
      // optional segment intersection check for more robustness
      const aTip = wa.tipFrom(a.x, a.y);
      const bTip = wb.tipFrom(b.x, b.y);
      const didIntersect = segmentsIntersect(
        { x: a.x, y: a.y }, aTip, { x: b.x, y: b.y }, bTip
      );
      if (didIntersect) parried = true;
    }

    if (parried) {
      wa.spinDirection *= -1;
      wb.spinDirection *= -1;
      wa.lastParryMs = tMs;
      wb.lastParryMs = tMs;
      pausedUntilMs = tMs + GLOBAL_PARRY_PAUSE_MS; // pause everything
    }

    // ensure they keep opposite direction
    if (wa.spinDirection === wb.spinDirection) {
      wb.spinDirection *= -1;
    }

    return parried;
  }

  function update(dt, tMs) {
    if (!started) return;

    const isPaused = tMs < pausedUntilMs;
    if (!isPaused) {
      // physics and weapons update
      for (const b of balls) {
        if (!b.isDead) {
          b.updatePhysics(dt);
          b.weapon.update(dt);
        }
      }

      // ball-ball collision
      handleBallBallCollision(balls[0], balls[1]);

      // parry check
      const parried = maybeParry(balls[0], balls[1], tMs);

      // hits (both directions) only if not parried this frame
      if (!parried) {
        applyWeaponHit(balls[0], balls[1], tMs);
        applyWeaponHit(balls[1], balls[0], tMs);
      }
    }
  }

  function render() {
    // clear
    ctx.clearRect(0, 0, WIDTH, HEIGHT);

    // draw both balls (with weapons)
    for (const b of balls) {
      b.draw(ctx);
    }

    // draw winner overlay if any
    if (winner) {
      ctx.save();
      ctx.globalAlpha = 0.12;
      ctx.fillStyle = '#000';
      ctx.fillRect(0, 0, WIDTH, HEIGHT);
      ctx.globalAlpha = 1;
      ctx.fillStyle = '#111';
      ctx.font = 'bold 28px Arial';
      ctx.textAlign = 'center';
      ctx.fillText(`${winner.name} wins!`, WIDTH / 2, HEIGHT / 2);
      ctx.restore();
    }
  }

  function frame(ts) {
    if (!lastFrameTime) lastFrameTime = ts;
    const dt = clamp((ts - lastFrameTime) / 1000, 0, 0.033); // cap at ~30ms
    lastFrameTime = ts;

    update(dt, ts);
    render();

    requestAnimationFrame(frame);
  }

  function startGame() {
    resetGame();
    launchBalls();
    started = true;
    lastFrameTime = 0;
    pausedUntilMs = -Infinity;
    winner = null;
    statusDiv.textContent = '';
    startBtn.disabled = true;
  }

  // Initialize
  resetGame();
  requestAnimationFrame(frame);

  startBtn.addEventListener('click', startGame);
})();