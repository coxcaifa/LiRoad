/* 小理过马路 LiRoad · 由 tools/build.cjs 从 src/ 多模块源码打包（无第三方依赖） */
(function () {
  'use strict';
  var __modules = {};
  var __cache = {};
  function __require(id) {
    if (__cache[id]) return __cache[id].exports;
    var module = __cache[id] = { exports: {} };
    if (!__modules[id]) throw new Error('缺少模块：' + id);
    __modules[id](module, module.exports, __require);
    return module.exports;
  }
  __modules["core/constants.js"] = function (module, exports, __require) {
'use strict';
// 全局基础常量：坐标、固定步长、节奏/反馈参数。各玩法域的规则常量放在各自模块里。
    const world = {edge: 4, step: 0.115, start: -2, tick: 1 / 120};
    const vectors = {up: [0, 1], down: [0, -1], left: [-1, 0], right: [1, 0]};
const DT = world.tick;
    const recordKey = 'liroad-run-v41';
    const tutorialKey = 'liroad-tutorial-v1';

    const PACE_V11_3 = {zoom: 1.58, cameraMs: 340, turnDelayMs: 240, targetScreenX: .5, targetScreenY: .56,
      sheepScale: 1.72, hitX: -.32, hitY: -.33, enterMs: 430, contactMs: 830, holdEndMs: 1370,
      sheepExitMs: 1880, playerExitMs: 2050, resultMs: 2130, durationMs: 2180,
      flashMs: 120, shakeMs: 520, shakePx: 18, ringMs: 560, spinDegrees: 230, apexCells: 1.5};
    const PACE_SOUNDS = [
      {key: 'sheep-baa', atMs: PACE_V11_3.enterMs, duckMs: 0},
      {key: 'sheep-hit', atMs: PACE_V11_3.contactMs, duckMs: 1200}
    ];

    const TRAFFIC_FX = {frontZone: .55, sideResultMs: 470, frontSettleMs: 170,
      settleMs: 260, impactWiden: .05, impactSquash: .08};

    const RECORD_FX = {celebrateMs: 1260, tieMs: 700, splitMs: 320,
      lineHalfWidth: 4.5, screenHeightCells: .22};

// 停留限制沿用 V8：压力线比人最多领先两格，一格相当于 3.05 秒 → 满额 6.1 秒。
// 每次向前落到新的一行会把线拉回脚下；横移、后退不续时。
    const pace = {limit: 2, seconds: 6.1, warn: 2.5};
const PACE_CAMERA = {marginCells: .16};

// V11.4：充电桩贴图按实测轮廓校正角度与宽度（只影响绘制，占格与碰撞不变）。
const CHARGER_FIT = {screenRotationDegrees: -1.5, screenWidthScale: 1.36};

module.exports = { world, vectors, DT, recordKey, tutorialKey, PACE_V11_3, PACE_SOUNDS, TRAFFIC_FX, RECORD_FX, pace, PACE_CAMERA, CHARGER_FIT };
  };
  __modules["core/util.js"] = function (module, exports, __require) {
'use strict';
// 纯数学小工具（无状态、无 DOM）。
    const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
    const smooth = t => t * t * (3 - 2 * t);
    const wrap = (n, cycle) => n - Math.floor(n / cycle) * cycle;
    const radians = degrees => degrees * Math.PI / 180;

    function sampleKeys(keys, ms) {
      if (!keys || !keys.length) return [];
      if (ms <= keys[0][0]) return keys[0].slice(1);
      for (let i = 1; i < keys.length; i++) {
        const a = keys[i - 1], b = keys[i];
        if (ms <= b[0]) {
          const t = clamp((ms - a[0]) / (b[0] - a[0]), 0, 1);
          const e = t * t * (3 - 2 * t);
          return b.slice(1).map((value, j) => a[j + 1] + (value - a[j + 1]) * e);
        }
      }
      return keys[keys.length - 1].slice(1);
    }

module.exports = { clamp, smooth, wrap, radians, sampleKeys };
  };
  __modules["core/rng.js"] = function (module, exports, __require) {
'use strict';
// xorshift 伪随机与整数抽样。
    function makeRng(seed) {
      let x = (seed >>> 0) || 1;
      // xorshift 的原始小种子前几个输出偏低（实测 seed 1–2000 的第一段都会落在路面）；
      // 先空转 8 次把状态打散，保证「第一行起任何地形都有机会」在真实开局分布里成立。
      for (let i = 0; i < 8; i++) {
        x ^= x << 13; x >>>= 0;
        x ^= x >>> 17;
        x ^= x << 5; x >>>= 0;
      }
      return () => {
        x ^= x << 13; x >>>= 0;
        x ^= x >>> 17;
        x ^= x << 5; x >>>= 0;
        return x / 4294967296;
      };
    }
    function randomInt(rng, lo, hi) { return lo + Math.floor(rng() * (hi - lo + 1)); }

module.exports = { makeRng, randomInt };
  };
  __modules["core/water.js"] = function (module, exports, __require) {
'use strict';
// 水路规则：浮冰花纹、浮冰支撑点、逐行速度、整段生成与可通行性搜索。
// 本模块是纯规则（不读 DOM、不读 game 状态）；调用方把 rows/state 显式传进来。
const { wrap } = __require("core/util.js");
const { world, DT } = __require("core/constants.js");
const { makeRng } = __require("core/rng.js");

    const WATER = {period: 16, tolerance: 0, edge: 4.5, attempts: 18, rockChance: .225,
      speedMin: .6, speedMax: 1.6, speedGap: .3};

    const RAPIDS = {edge: WATER.edge, bandInner: WATER.edge, bandOuter: 6.6,
      flowSpeed: 2.7, launchSpeed: 2.4, accel: 110, resultMs: 420, durationMs: 520, sprayMs: 360,
      // V15：急流带内冰块速度平滑升到 4×（正常可玩区 |x|≤edge 仍原速）；ramp 为过渡宽度（格）。
      speedFactor: 4, ramp: 1.0};

    const WATER_FX = {
      resultMs: 620, durationMs: 620, soundMs: 35, frameMs: 34, framesPerLayer: 18, columns: 6,
      frameSizePx: [256, 160], anchorPx: [128, 105], screenWidthCells: 2.45,
      layerRowOffsets: {back: 0, front: 3},
      // [ms, 下沉格数, scaleX, scaleY, rotation°]（美术接入说明的线性插值姿态）
      pose: [[0, 0, 1, 1, -2], [54, .065, 1.05, .9, -3], [115, .22, 1.01, .99, 5],
        [195, .61, .99, .99, 10], [270, 1.13, 1, 1, 13]]
    };

    const FLOE_FX = {sink: .132, sinkOmega: 19, sinkZeta: .18, sinkKick: .65,
      rollOmega: 15, rollZeta: .12, rollKick: 3.4};

    function makeFloePattern(rng, nChoices) {
      for (let tries = 0; tries < 240; tries++) {
        const n = nChoices[Math.floor(rng() * nChoices.length)];
        const lens = [];
        let sum = 0;
        for (let i = 0; i < n; i++) { const len = 1 + Math.floor(rng() * 3); lens.push(len); sum += len; }
        const gapSum = WATER.period - sum;
        if (gapSum < n || gapSum > 3 * n) continue;
        const gaps = new Array(n).fill(1);
        for (let k = 0; k < gapSum - n; k++) {
          let i;
          do { i = Math.floor(rng() * n); } while (gaps[i] >= 3);
          gaps[i]++;
        }
        let u = Math.floor(rng() * WATER.period);
        const floes = [];
        for (let i = 0; i < n; i++) {
          floes.push({start: u, len: lens[i]});
          u = (u + lens[i] + gaps[i]) % WATER.period;
        }
        return {floes, lens, gaps};
      }
      return {floes: [{start: 0, len: 2}, {start: 4, len: 2}, {start: 8, len: 2}, {start: 12, len: 2}], lens: [2, 2, 2, 2], gaps: [2, 2, 2, 2]};
    }
    // ---- V15 急流速度：把物理 x 映射到「流相位」φ(x)。正常区 |x|≤edge 时 φ(x)=x（与原版完全一致），
    // 急流区 |x| 在 edge..edge+ramp 内速度因子线性 1→4，再往外恒 4×。冰在 φ 坐标中匀速移动。
    const FLOW_LOG_V = Math.log(RAPIDS.speedFactor);
    function waterFlowPhase(x) {
      const e = WATER.edge, w = RAPIDS.ramp, F = RAPIDS.speedFactor;
      const a = Math.abs(x);
      if (a <= e) return x;
      const s = x < 0 ? -1 : 1;
      if (a < e + w) return s * (e + (w / (F - 1)) * Math.log(1 + (F - 1) * (a - e) / w));
      return s * (e + (w / (F - 1)) * FLOW_LOG_V + (a - e - w) / F);
    }
    function waterFlowX(q) {
      const e = WATER.edge, w = RAPIDS.ramp, F = RAPIDS.speedFactor;
      const a = Math.abs(q);
      if (a <= e) return q;
      const s = q < 0 ? -1 : 1;
      const qEdge = e + (w / (F - 1)) * FLOW_LOG_V;
      if (a < qEdge) return s * (e + (w / (F - 1)) * (Math.exp((F - 1) * (a - e) / w) - 1));
      return s * (e + w + (a - qEdge) * F);
    }
    function waterSpeedFactor(x) {
      const a = Math.abs(x), e = WATER.edge, w = RAPIDS.ramp, F = RAPIDS.speedFactor;
      if (a <= e) return 1;
      if (a >= e + w) return F;
      return 1 + (F - 1) * (a - e) / w;
    }
    // 返回 x 所在的那一格石墩（|x-rock.x|≤.5）；没有返回 -1。相邻石墩的边界点同时落入两格时取最近的中心，
    // 等距平局取数组靠前者（xs 已排序），避免 tolerance/浮点误差时拿到较远的墩、du 贴错边。
    function waterRockAt(row, x, tolerance = 0) {
      const rocks = row && row.rocks;
      if (!rocks) return -1;
      let best = -1, bestDist = Infinity;
      for (let i = 0; i < rocks.length; i++) {
        const dist = Math.abs(x - rocks[i].x);
        if (dist <= .5 + tolerance + 1e-9 && dist < bestDist - 1e-12) { best = i; bestDist = dist; }
      }
      return best;
    }
    // 站在石墩上不漂移；其余照旧随水流方向移动（正常区因子=1，与原版同速）。
    function waterDriftX(row, x, dt) {
      if (waterRockAt(row, x) >= 0) return x;
      return x + row.dir * row.speed * waterSpeedFactor(x) * dt;
    }
    // 渲染用：列出当前时刻物理横坐标落在 [xMin,xMax] 内的浮冰实例（含被急流拉开的周期副本）。
    function waterFloeInstances(row, time, xMin, xMax) {
      const out = [];
      if (!row.floes || !row.floes.length) return out;
      const shift = row.dir * row.speed * time, n = WATER.period;
      const qMin = waterFlowPhase(xMin) - 3, qMax = waterFlowPhase(xMax) + 3;
      for (let i = 0; i < row.floes.length; i++) {
        const f = row.floes[i];
        // 流相位随时间无限增长：不能写死 k∈[-8,8]（游戏跑过约 100 秒后会错位看不到冰），
        // 而是就当前视野 [xMin,xMax] 的 φ 范围算出需要的周期副本 k 区间。
        const base = f.start + f.len / 2 - n / 2 + shift;
        const k0 = Math.ceil((qMin - base) / n), k1 = Math.floor((qMax - base) / n);
        for (let k = k0; k <= k1; k++) {
          const center = waterFlowX(base + k * n);
          if (center + f.len / 2 < xMin || center - f.len / 2 > xMax) continue;
          out.push({i, center, len: f.len});
        }
      }
      return out;
    }
    // 找指定浮冰离 x 最近的一个周期副本中心（用于急流冲走时的 sweep 起点）。
    function waterFloeCenterNear(row, i, time, x) {
      const f = row.floes[i] || row.floes[0];
      if (!f) return x;
      const shift = row.dir * row.speed * time, n = WATER.period;
      const base = f.start + f.len / 2 - n / 2 + shift;
      const kNear = Math.round((waterFlowPhase(x) - base) / n);
      let best = x, bestD = Infinity;
      for (let d = -1; d <= 1; d++) {
        const center = waterFlowX(base + (kNear + d) * n);
        const dist = Math.abs(center - x);
        if (dist < bestD) { bestD = dist; best = center; }
      }
      return best;
    }
    // 返回 {hit, du}：du 是越过冰块边缘的有符号量，落格后 x - du 会贴回冰块边缘。
    // V15.1：多石墩行没有任何浮冰（生成时 floes=[]）；只有落在石墩顶面（|x-rock.x|≤.5）才被支撑，
    // du 把脚点贴回该格石墩中心。石墩之外不提供任何残留支撑/踩冰效果。
    function waterSupport(row, x, time, tolerance = 0) {
      const rockIndex = waterRockAt(row, x, tolerance);
      if (rockIndex >= 0) {
        const rock = row.rocks[rockIndex];
        return {hit: true, i: -1, du: x - rock.x, rock: true, rockIndex};
      }
      const u = wrap(waterFlowPhase(x) + WATER.period / 2 - row.dir * row.speed * time, WATER.period);
      for (let i = 0; i < row.floes.length; i++) {
        const f = row.floes[i];
        const rel = wrap(u - f.start, WATER.period);
        if (rel <= f.len + 1e-9) return {hit: true, i, du: 0};
        if (tolerance > 0) {
          if (rel <= f.len + tolerance && rel < WATER.period - tolerance) return {hit: true, i, du: rel - f.len};
          if (rel >= WATER.period - tolerance) return {hit: true, i, du: rel - WATER.period};
        }
      }
      return {hit: false};
    }

// V10：每一行水路都独立随机方向与速度（从第一段水路起就一样）；同一行浮冰同速，
// 相邻两行速度至少相差 0.3 格/秒（满足「每一行速度都要有区别」）。
    function pickNextWaterSpeed(prev, rng) {
      if (prev === null) return WATER.speedMin + rng() * (WATER.speedMax - WATER.speedMin);
      // 从上一条可行区间里按长度抽：低于 prev−0.3 或高于 prev+0.3（两边都限制在 .6–1.6）。
      const lowHi = Math.min(WATER.speedMax, prev - WATER.speedGap);
      const highLo = Math.max(WATER.speedMin, prev + WATER.speedGap);
      const lowLength = Math.max(0, lowHi - WATER.speedMin);
      const highLength = Math.max(0, WATER.speedMax - highLo);
      const roll = rng() * (lowLength + highLength);
      return roll < lowLength
        ? WATER.speedMin + roll
        : highLo + (roll - lowLength);
    }
    function makeWaterRows(width, rng) {
      const rows = [];
      for (let i = 0; i < width; i++) {
        const dir = rng() < .5 ? 1 : -1;
        const speed = pickNextWaterSpeed(i ? rows[i - 1].speed : null, rng);
        const pat = makeFloePattern(rng, [3, 4, 4, 5]);
        rows.push({dir, speed, floes: pat.floes, lens: pat.lens, gaps: pat.gaps});
      }
      return rows;
    }
    // 只有 18 次随机都不通过可通行性校验时才用这里的兜底：逐行交替方向/快慢，仍满足 ≥0.3 速差。
    function fallbackWaterRows(width) {
      const speeds = [.7, 1.3];
      const dirs = [1, -1];
      const candidates = [];
      for (let phase = 0; phase < 2; phase++) {
        for (let flip = 0; flip < 2; flip++) {
          const rows = [];
          for (let i = 0; i < width; i++) {
            const pat = makeFloePattern(makeRng(9173 + i), [4]);
            rows.push({dir: (i + phase) % 2 ? 1 : -1, speed: speeds[(i + flip + phase) % 2],
              floes: pat.floes, lens: pat.lens, gaps: pat.gaps});
          }
          if (validateWaterRows(rows)) return rows;
          candidates.push(rows);
        }
      }
      return candidates[0] || [];
    }

    // ---- V9 水路可通行性：逐帧精确的事件式搜索 ----
    // state.t 是 autoWalk 所在决策帧（该帧 game.time 已加一帧）；x 已含本帧开始时的冰块漂移。
    // 只搜水路本身：上、左、右 + 等待。它既用来验证生成的水路，也用来驱动「自动试走」。
    function waterAdvanceWait(rows, state) {
      const k = rows.length;
      let {x, y, t, line} = state;
      if (y >= 1 && y <= k) {
        x = waterDriftX(rows[y - 1], x, DT);
        if (Math.abs(x) > WATER.edge) return null;
      }
      line = Math.max(y, line + DT * 2 / 6.1);
      if (line - y >= 2 - 1e-9) return null;
      return {x, y, t: t + 1, line};
    }
    function waterAttemptHop(rows, state, action) {
      const k = rows.length;
      let {x, y, t, line} = state;
      const vec = action === 'up' ? [0, 1] : action === 'left' ? [-1, 0] : action === 'right' ? [1, 0] : null;
      if (!vec) return null;
      const fy = y, fx = x, ty = y + vec[1], tx = x + vec[0];
      if (ty < 0 || ty > k + 1 || Math.abs(tx) > WATER.edge + 1e-9) return null;
      for (let i = 0; i < 14; i++) {
        const progress = Math.min(1, (i + 1) * DT / world.step);
        const iy = fy + (ty - fy) * progress;
        line = Math.max(iy, line + DT * 2 / 6.1);
        if (line - iy >= 2 - 1e-9) return null;
        if (i === 13) {
          if (ty >= 1 && ty <= k) {
            const sup = waterSupport(rows[ty - 1], tx, (state.t + 13) * DT, WATER.tolerance);
            if (!sup.hit) return null;
            x = tx - sup.du;
            // 下一帧开头，人还站在冰上会先随冰漂一格时间；再到决策点。
            x = waterDriftX(rows[ty - 1], x, DT);
            if (Math.abs(x) > WATER.edge) return null;
          } else x = Math.round(tx); // V11.4：离开水路落到地面时吸附最近格心
          y = ty;
          return {x, y, t: state.t + 14, line};
        }
      }
      return null;
    }
    function planWaterCrossing(rows, startX, startT, startLine = 0, maxStates = 8000, maxTicks = 760, opts = {}) {
      const k = rows.length;
      const seen = new Set();
      const buckets = new Array(maxTicks + 2);
      let expanded = 0, generated = 0;
      function push(s, plan) {
        if (!s) return;
        const rel = s.t - startT;
        if (rel < 0 || rel > maxTicks) return;
        const key = s.y + '|' + Math.round(s.x * 3000) + '|' + s.t;
        if (seen.has(key)) return;
        seen.add(key);
        s.plan = plan;
        (buckets[rel] || (buckets[rel] = [])).push(s);
        generated++;
      }
      push({x: startX, y: 0, t: startT, line: startLine}, []);
      outer: for (let rel = 0; rel <= maxTicks && expanded < maxStates; rel++) {
        const bucket = buckets[rel];
        if (!bucket) continue;
        for (const s of bucket) {
          if (expanded >= maxStates) break outer;
          expanded++;
          if (s.y === k + 1) return {actions: s.plan, expanded, generated};
          let cur = s, found = 0;
          const maxWait = Math.min(maxTicks - (s.t - startT),
            Math.ceil((2 - (s.line - s.y)) / (2 / 6.1) / DT) + 2);
          for (let i = 0; i < maxWait; i++) {
            const up = waterAttemptHop(rows, cur, 'up');
            if (up) {
              const plan = cur.plan.concat([{at: cur.t, action: 'up'}]);
              if (up.y === k + 1) return {actions: plan, expanded, generated};
              push(up, plan); found++;
              if (found >= (opts.alts || 2)) break;
            }
            if (i === 0) {
              for (const action of ['left', 'right']) {
                const lateral = waterAttemptHop(rows, cur, action);
                if (lateral) push(lateral, cur.plan.concat([{at: cur.t, action}]));
              }
            }
            const previousPlan = cur.plan;
            cur = waterAdvanceWait(rows, cur);
            if (!cur) break;
            cur.plan = previousPlan;
          }
        }
      }
      return {actions: null, expanded, generated};
    }
    function validateWaterRows(rows) {
      for (const tick of [1, 251, 501]) {
        if (!planWaterCrossing(rows, 0, tick, 0, 8000, 760, {alts: 2}).actions) return false;
      }
      return true;
    }

    // V15.1（#729 覆盖上一版“石礁同行保留冰”）：每段水路按整段 17.5% 概率（terrain 里只掷一次）
    // 命中时，挑一整行作为「石墩行」：该行 **floes 清空（无浮冰生成/判定/绘制/特效/残留支撑）**，
    // 只放 1–3 个分散（互不相邻、间距≥2 格）的独立石墩。优先 3/4 行宽的中间行。
    // 位置由 validateWaterRows 用同一套 waterSupport/漂移/等待限制校验；过不了只换候选位置（同一数量）。
    // 只用一次 terrain rng 派生局部 rng 来选数量和位置 → 尽量少扰动后续地形随机流（保证车流校准仍成立）。
    function rockColumnSets(local, count) {
      // V15.2：九列里左右各三列禁放。允许位置只有 -1 / 0 / 1，每个组合内位置唯一、无重复。
      // 1 个：从中间开始随机轮转；2 个：优先 -1、1，其次才是相邻的两种合法组合；3 个：必定 [-1,0,1] 并排。
      if (count === 3) return [[-1, 0, 1]];
      if (count === 2) {
        const rest = [[-1, 0], [0, 1]];
        if (local() < .5) { const t = rest[0]; rest[0] = rest[1]; rest[1] = t; }
        return [[-1, 1], ...rest];
      }
      const order = [[0], [-1], [1]];
      const offset = Math.floor(local() * order.length);
      return order.slice(offset).concat(order.slice(0, offset));
    }
    function placeRock(rows, rng) {
      const k = rows.length;
      const rowOrder = Array.from({length: k}, (_, i) => i)
        .sort((a, b) => Math.abs(a - (k - 1) / 2) - Math.abs(b - (k - 1) / 2) || a - b);
      const local = makeRng(1 + Math.floor(rng() * 0x7fffffff));
      const count = 1 + Math.floor(local() * 3); // 1/2/3 都快照可得，三种数量都会出现
      for (const i of rowOrder) {
        const row = rows[i];
        const savedFloes = row.floes, savedLens = row.lens, savedGaps = row.gaps;
        row.floes = []; row.lens = []; row.gaps = []; // 石墩行无浮冰：不生成、不判定、不绘制、无残留支撑
        for (const xs of rockColumnSets(local, count)) {
          row.rocks = xs.map(x => ({x}));
          if (validateWaterRows(rows)) return {row: i, xs, count};
        }
        row.floes = savedFloes; row.lens = savedLens; row.gaps = savedGaps;
        delete row.rocks;
      }
      return null;
    }

module.exports = { WATER, RAPIDS, WATER_FX, FLOE_FX, makeFloePattern, waterSupport, pickNextWaterSpeed,
  makeWaterRows, fallbackWaterRows, waterAdvanceWait, waterAttemptHop, planWaterCrossing, validateWaterRows,
  waterFlowPhase, waterFlowX, waterSpeedFactor, waterDriftX, waterFloeInstances, waterFloeCenterNear, placeRock,
  waterRockAt };
  };
  __modules["core/rail.js"] = function (module, exports, __require) {
'use strict';
// 铁路规则：每处铁路每局一列，落地接近时触发；railPhase() 是纯查询，不改状态。
// 自动试走的「假设触发时刻」模拟也在本模块——它同样只读列车对象。
const { world } = __require("core/constants.js");

const RAIL = { approach: 4, leadMin: .85, leadMax: 2.05, passMin: 1.45, passMax: 1.95,
  // V15.2：最坏投影实测同屏最多 23 个可见行（1920/1280 双人 .85 变焦+41°俯角+12°斜角），
  // 所以相邻铁路行号差至少 23；由 terrain 的 railAllowedAt 在首段/连段/延伸/跨段统一约束。
  minRowGap: 23,
  span: 48, length: 21.6, hitPad: .22, carStep: 2.4 };

function railPassStart(rail, triggerAt) { return triggerAt + rail.lead; }

// 每处每局一列，落地接近时只鸣笛，列车进入通行范围后才亮灯。
// 触发只在 updateRailTriggers() 里发生；railPhase() 是纯查询，预生成 / 自动试走 / 渲染 / 音频读它都不会改动状态。
function makeRail(y, randomForRow) {
  const rng = randomForRow(y, 7733);
  const pass = RAIL.passMin + rng() * (RAIL.passMax - RAIL.passMin);
  const lead = RAIL.leadMin + rng() * (RAIL.leadMax - RAIL.leadMin);
  const dir = rng() < .5 ? -1 : 1;
  return { y, pass, lead, dir, triggerAt: null, warnStart: null, passStart: null, passEnd: null, cycle: null };
}
function resetRailRoundState(terrain) {
  if (!terrain) return;
  for (const row of terrain.rows) {
    const rail = row && row.rail;
    if (!rail) continue;
    rail.triggerAt = null; rail.warnStart = null; rail.passStart = null; rail.passEnd = null; rail.cycle = null;
  }
}
function armRail(rail, time) {
  if (rail.triggerAt !== null) return false;
  rail.triggerAt = time;
  rail.warnStart = time;
  rail.passStart = railPassStart(rail, time);
  rail.passEnd = rail.passStart + rail.pass;
  rail.cycle = { triggerAt: time, warnStart: rail.warnStart, passStart: rail.passStart, passEnd: rail.passEnd,
    pass: rail.pass, dir: rail.dir, count: 1,
    trains: [{ start: rail.passStart, end: rail.passEnd, pass: rail.pass, dir: rail.dir }] };
  return true;
}
// 在落地时只检查正前方最近的一道铁路。相邻两道不会在起跑时同时鸣响。
function nextRailInReach(y, terrainRow) {
  if (y < 0 || !Number.isInteger(y)) return null;
  for (let at = y; at <= y + RAIL.approach; at++) {
    const row = terrainRow(at);
    if (row && row.rail) return row.rail;
  }
  return null;
}
// 只读查询：triggerAt=null → idle，之后依次为鸣笛预警、行驶、结束。
function railPhase(rail, time) {
  if (rail.triggerAt === null) return { phase: 'clear', state: 'idle', left: Infinity, cycle: null };
  if (time >= rail.passEnd) return { phase: 'clear', state: 'done', left: 0, cycle: rail.cycle };
  if (time < rail.passStart) return { phase: 'warning', state: 'warning', until: rail.passStart,
    left: rail.passStart - time, cycle: rail.cycle };
  const span = RAIL.span + RAIL.length;
  const progress = (time - rail.passStart) / rail.pass;
  return { phase: 'train', state: 'train', until: rail.passEnd, left: rail.passEnd - time, cycle: rail.cycle,
    train: rail.cycle.trains[0], index: 0, dir: rail.dir, passStart: rail.passStart, passEnd: rail.passEnd,
    pass: rail.pass, center: rail.dir * (-span / 2 + span * progress) };
}
// V15：预警灯只在 warning 期亮（与预警铃同步开始，沿用现有随机 lead 约 0.85–2.05s；结束立即熄灭）；
// 列车经过的行车期以及结束后都不亮。渲染 drawSignal 与逻辑共用这一个判定。
function railRed(state) {
  return state.phase === 'warning';
}
// 供自动试走的状态模拟：给定某个假设的触发时刻（null=还没触发），用同一公式判碰。
function railHitsAtTrigger(rail, triggerAt, x, time) {
  if (triggerAt === null) return false;
  const passStart = railPassStart(rail, triggerAt);
  const passEnd = passStart + rail.pass;
  if (time < passStart || time >= passEnd) return false;
  const span = RAIL.span + RAIL.length;
  const center = rail.dir * (-span / 2 + span * (time - passStart) / rail.pass);
  return Math.abs(x - center) <= RAIL.length / 2 + RAIL.hitPad;
}
function railHits(rail, x, time) {
  return railHitsAtTrigger(rail, rail.triggerAt, x, time);
}

module.exports = { RAIL, railPassStart, makeRail, resetRailRoundState, armRail, nextRailInReach,
  railPhase, railRed, railHitsAtTrigger, railHits };
  };
  __modules["core/terrain.js"] = function (module, exports, __require) {
'use strict';
// 地图生成：地形段（安全区/马路/宽路/铁路/水路）、随机障碍、街景装饰种子与同图复现。
// 拥有 terrain / runSeed / obstacleCursor / obstacleStats；对外通过 S 暴露读取与生成函数。
const { makeRng, randomInt } = __require("core/rng.js");
const waterRules = __require("core/water.js");
const railRules = __require("core/rail.js");
const { recordKey } = __require("core/constants.js");
const { WATER, makeWaterRows, validateWaterRows, fallbackWaterRows } = waterRules;

// V15：水 .21 → .168（-20%）；铁路保持 .14；道路 + 宽路按原 45:20 比例分摊剩下的 69.2%。
// road .4790769 / wide .2129231 / rail .14 / water .168，四者和 = 1（pickChainKind 也按这些权重归一化）。
const V15_WATER_WEIGHT = .168, V15_RAIL_WEIGHT = .14;
const V15_REST_WEIGHT = 1 - V15_WATER_WEIGHT - V15_RAIL_WEIGHT;
const V15_BASE_ROAD_SHARE = .45 / (.45 + .20);
const RAIL_MIN_ROW_GAP = railRules.RAIL.minRowGap;
const RAIL_AFTER_FIRST_BOOST = 10; // 仅在已出现第一道铁路后，对“可放窗口”的铁路选择加权（开局仍原始 .14）
const TERRAIN_WEIGHTS = [
  ['road', V15_REST_WEIGHT * V15_BASE_ROAD_SHARE],
  ['wide', V15_REST_WEIGHT * (1 - V15_BASE_ROAD_SHARE)],
  ['rail', V15_RAIL_WEIGHT],
  ['water', V15_WATER_WEIGHT]
];
// 计划铁路只占约4.33%行（V15.1原5.76%）；若仍按原绝对权重填补，水段会增至约2985。用略小的水选择权，
// 让实际水段/水行回到 V15.1 水平（不改 WATER.rockChance、连段26%或其他机制；仅地形铺排的水路选权）。
const PLAN_WATER_SCALE = .6;
const PLAN_SALT = 1;
const PLAN_TERRAIN_WEIGHTS = TERRAIN_WEIGHTS.map(([kind, weight]) => [kind, kind === 'water' ? weight * PLAN_WATER_SCALE : weight]);
const CHAIN = { chance: .26 };
const SAFE = { one: .5 };
const TERRAIN_ROWS_INITIAL = 320;

function installTerrain(S) {
  if (!S.obstacleStats) S.obstacleStats = { bands: 0, occupied: 0, cells: 0, byType: {}, motifs: {} };
  function addSafeRows(length) {
    const start = S.terrain.rows.length;
    S.terrain.segments.push({index: S.terrain.segments.length, type: 'safe', start, length});
    for (let i = 0; i < length; i++) S.terrain.rows.push({type: 'safe', seg: S.terrain.segments.length - 1, obstacles: []});
  }
  function addRoadRows(length) {
    const start = S.terrain.rows.length;
    S.terrain.segments.push({index: S.terrain.segments.length, type: 'road', start, length, wide: length >= 4});
    for (let i = 0; i < length; i++) S.terrain.rows.push({type: 'road', seg: S.terrain.segments.length - 1});
  }
  function addRailRow() {
    const y = S.terrain.rows.length;
    const rail = railRules.makeRail(y, randomForRow);
    S.terrain.segments.push({index: S.terrain.segments.length, type: 'rail', start: y, length: 1});
    S.terrain.rows.push({type: 'rail', seg: S.terrain.segments.length - 1, rail});
  }
  function addWaterRows(length) {
    const start = S.terrain.rows.length;
    let rows = null, valid = false;
    let attemptsUsed = 0;
    // V15.1：每段独立掷一次 17.5%（整段只掷一次，不管重抽多少轮都不重掷；宽度 1–4 行）。
    const wantsRock = S.terrain.rng() < WATER.rockChance;
    let rockPlaced = null;
    for (let attempt = 0; attempt < WATER.attempts; attempt++) {
      attemptsUsed = attempt + 1;
      rows = makeWaterRows(length, S.terrain.rng);
      if (wantsRock) {
        rockPlaced = waterRules.placeRock(rows, S.terrain.rng);
        if (!rockPlaced) continue;
      } else rockPlaced = null;
      if (validateWaterRows(rows)) { valid = true; break; }
    }
    if (!valid) {
      rows = fallbackWaterRows(length);
      if (wantsRock) {
        // 极端兜底：仍按本段石礁决定尝试放置；若确实放不下则这次兜底不含石礁（fallback 标记见下）。
        rockPlaced = waterRules.placeRock(rows, S.terrain.rng) || null;
      }
    }
    const seg = {index: S.terrain.segments.length, type: 'water', start, length, rows,
      validated: valid, attemptsUsed, fallback: !valid,
      wantsRock, rockRow: rockPlaced ? rockPlaced.row : -1,
      rockXs: rockPlaced ? rockPlaced.xs.slice() : null,
      rockCount: rockPlaced ? rockPlaced.count : 0,
      mixed: rows.some(row => row.dir !== rows[0].dir),
      adjacentSpeedGap: rows.slice(1).every((row, i) => Math.abs(row.speed - rows[i].speed) >= WATER.speedGap - 1e-9)};
    S.terrain.segments.push(seg);
    for (let i = 0; i < length; i++) S.terrain.rows.push({type: 'water', seg: seg.index, water: rows[i]});
  }
  function pickSafeLength() { return S.terrain.rng() < SAFE.one ? 1 : 2; }
  function addTerrainKind(kind, limit = Infinity) {
    if (kind === 'road') { const n = Math.min(randomInt(S.terrain.rng, 1, 3), limit); if (n < 1) return 0; addRoadRows(n); return n; }
    if (kind === 'wide') { const n = Math.min(randomInt(S.terrain.rng, 4, 6), limit); if (n < 4) return 0; addRoadRows(n); return n; }
    if (kind === 'rail') { if (limit < 1) return 0; addRailRow(); return 1; }
    const n = Math.min(randomInt(S.terrain.rng, 1, 4), limit); if (n < 1) return 0; addWaterRows(n); return n; // V15：水路 1–4 行（#659）
  }
  // V15.2 修订（#761 尾项）：所有被选中的铁路都要先过这个约束（首次、连段、延伸、跨段边界共用）。
  // 不在不可放窗口把铁路权重转嫁给其它地形，也不提高铁路权重、不强制连段：
  // 加权抽中 rail 但 gap 不够时，这一次选择直接作废（随后照常走 safe），铁路概率保持基础 .14、连段仍 26%。
  function railAllowedAt(y) {
    for (let j = y - 1; j >= Math.max(0, y - RAIL_MIN_ROW_GAP + 1); j--) {
      if (S.terrain.rows[j] && S.terrain.rows[j].type === 'rail') return false;
    }
    return true;
  }
  function weightedKind(table) {
    let total = 0;
    for (const [, weight] of table) total += weight;
    let roll = S.terrain.rng() * total;
    for (const [kind, weight] of table) {
      roll -= weight;
      if (roll < 0) return kind;
    }
    return table[table.length - 1][0];
  }
  // V15.2 final（#761 最后校准）：每种子自备独立预排铁路目标行，不使用主地形 rng，首条1..20均匀，
  // 后续83%→23行、15%→24行、3%→25行（平均23.21）。普通非铁路地块仍按原权重与26%连段生成。
  let railTargets = [], railTargetIndex = 0;
  function makeRailTargets(seed) {
    let state = (seed + 0x9e3779b9 + PLAN_SALT) >>> 0;
    const next = () => {
      state = (state + 0x9e3779b9) >>> 0;
      let z = state;
      z = Math.imul(z ^ (z >>> 16), 0x85ebca6b);
      z = Math.imul(z ^ (z >>> 13), 0xc2b2ae35);
      return ((z ^ (z >>> 16)) >>> 0) / 4294967296;
    };
    const out = [];
    let y = 1 + Math.floor(next() * 20);
    while (y < 100000) {
      out.push(y);
      const u = next();
      y += u < .82 ? 23 : u < .97 ? 24 : 25;
    }
    return out;
  }
  function pickTerrainKind(limit = Infinity) {
    // 铁路只由预排目标行插入；随机选中 .14 的铁路权重时按道路落地，让被抽走的地块不额外转给水路。
    const table = PLAN_TERRAIN_WEIGHTS.filter(([kind]) => kind !== 'wide' || limit >= 4);
    if (!table.length) return null;
    const kind = weightedKind(table);
    return kind === 'rail' ? 'road' : kind;
  }
  // 危险地形之间的「直接紧接」不再看行数：每次都用同一个 26% 概率尝试再接一种不同类别，
  // 最多三段；它属于全程随机的一部分，第 1 行后与第 300 行后规则完全相同。
  function terrainFamily(kind) { return kind === 'wide' ? 'road' : kind; }
  function pickChainKind(used, limit = Infinity) {
    const table = PLAN_TERRAIN_WEIGHTS.filter(([kind]) => (kind !== 'wide' || limit >= 4) &&
      !used.includes(terrainFamily(kind)) && !(kind === 'rail' && used.includes('road')));
    if (!table.length) return null;
    const kind = weightedKind(table);
    return kind === 'rail' ? 'road' : kind;
  }
  function addTerrainChain(limit = Infinity) {
    const first = pickTerrainKind(limit);
    if (!first) return false;
    let left = limit;
    const used = [terrainFamily(first)];
    left -= addTerrainKind(first, left);
    while (left > 0 && used.length < 3 && S.terrain.rng() < CHAIN.chance) {
      const kind = pickChainKind(used, left);
      if (!kind) break;
      left -= addTerrainKind(kind, left);
      used.push(terrainFamily(kind));
    }
    return true;
  }
  function extendTerrainRows(target) {
    while (S.terrain.rows.length < target) {
      const y = S.terrain.rows.length, next = railTargets[railTargetIndex];
      if (next !== undefined && y === next) {
        addRailRow();
        railTargetIndex++;
        addSafeRows(pickSafeLength());
        continue;
      }
      if (next !== undefined) {
        const remaining = next - y;
        addTerrainChain(remaining);
        const left = next - S.terrain.rows.length;
        if (left > 0) addSafeRows(Math.min(pickSafeLength(), left));
        continue;
      }
      addTerrainChain();
      addSafeRows(pickSafeLength());
    }
    populateObstacles();
  }
  function buildTerrain(seed) {
    S.runSeed = (seed >>> 0) || 1;
    S.terrain = {seed: S.runSeed, rows: [], segments: [], rng: makeRng(S.runSeed)};
    railTargets = makeRailTargets(S.runSeed); railTargetIndex = 0;
    S.obstacleCursor = 0;
    // 只保留 y=0 的出生安全格：从 y=1 起就可能是马路、铁路、水路或另一段安全区。
    addSafeRows(1);
    extendTerrainRows(TERRAIN_ROWS_INITIAL);
    return S.terrain;
  }

  const OBSTACLE = {
    minCol: -4, maxCol: 4, maxCount: 8, retries: 36, emptyChance: .09,
    oneRow: {maxCount: 6, emptyChance: .18},
    trees: ['oak', 'lime', 'peach', 'pine'], small: ['flowers', 'hedge'],
    targetShares: {flowers: .20, hedge: .21, oak: .11, lime: .11, peach: .11, pine: .11, charger: .15},
    typeMix: {
      scatter: [['flowers', .160], ['hedge', .199], ['oak', .118], ['lime', .118], ['peach', .118], ['pine', .118], ['charger', .168]],
      cluster: [['flowers', .101], ['hedge', .089], ['oak', .153], ['lime', .153], ['peach', .153], ['pine', .153], ['charger', .196]],
      one: [['flowers', .263], ['hedge', .284], ['oak', .090], ['lime', .090], ['peach', .090], ['pine', .090], ['charger', .092]],
      line: [['flowers', .348], ['hedge', .342], ['oak', .049], ['lime', .049], ['peach', .049], ['pine', .049], ['charger', .115]]
    }
  };
  function obstacleCellKey(r, c) { return r * 16 + c; }
  function obstacleLayoutValid(length, cells) {
    const blocked = new Set(cells.map(([r, c]) => obstacleCellKey(r, c)));
    const free = (r, c) => r >= 0 && r < length && c >= 0 && c < 9 && !blocked.has(obstacleCellKey(r, c));
    for (let r = 0; r < length; r++) {
      for (let c = 0; c < 9; c++) {
        if (!free(r, c)) continue;
        const seen = new Set([obstacleCellKey(r, c)]);
        const queue = [[r, c]];
        const exits = new Set();
        for (let q = 0; q < queue.length; q++) {
          const [qr, qc] = queue[q];
          if (qr === length - 1) exits.add(qc);
          for (const [dr, dc] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
            const nr = qr + dr, nc = qc + dc, key = obstacleCellKey(nr, nc);
            if (!free(nr, nc) || seen.has(key)) continue;
            seen.add(key); queue.push([nr, nc]);
          }
        }
        if (exits.size < 2) return false; // 只有 0 或 1 个出口 = 死路或唯一通路
      }
    }
    return true;
  }
  function obstacleCandidate(rng, length, allowed, target, motif) {
    const allowedCells = [];
    for (let r = 0; r < length; r++) for (let c = 0; c < 9; c++) if (allowed[r][c]) allowedCells.push([r, c]);
    const picked = new Map();
    const add = cell => picked.set(obstacleCellKey(cell[0], cell[1]), cell);
    if (motif === 'cluster' && allowedCells.length) {
      add(allowedCells[Math.floor(rng() * allowedCells.length)]);
      while (picked.size < target) {
        const frontier = [];
        for (const cell of picked.values()) {
          for (const [dr, dc] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
            const nr = cell[0] + dr, nc = cell[1] + dc, key = obstacleCellKey(nr, nc);
            if (nr < 0 || nr >= length || nc < 0 || nc >= 9 || !allowed[nr][nc] || picked.has(key)) continue;
            if (!frontier.some(f => f[0] === nr && f[1] === nc)) frontier.push([nr, nc]);
          }
        }
        if (!frontier.length) break;
        add(frontier[Math.floor(rng() * frontier.length)]);
      }
    } else if (motif === 'line') {
      // 找一条连续可用的横向空位，摆成花带/绿篱。
      const runs = [];
      for (let r = 0; r < length; r++) {
        let start = -1;
        for (let c = 0; c <= 9; c++) {
          const ok = c < 9 && allowed[r][c];
          if (ok && start < 0) start = c;
          if (!ok && start >= 0) { if (c - start >= 2) runs.push([r, start, c - start]); start = -1; }
        }
      }
      if (runs.length) {
        const [r, start, runLength] = runs[Math.floor(rng() * runs.length)];
        const take = Math.min(target, runLength);
        const offset = Math.floor(rng() * (runLength - take + 1));
        for (let i = 0; i < take; i++) add([r, start + offset + i]);
      }
    }
    if (picked.size === 0) { // scatter（也作为其它摆法摆不下时的回退）
      const rest = allowedCells.slice();
      const take = Math.min(target, rest.length);
      for (let i = 0; i < take; i++) {
        const j = i + Math.floor(rng() * (rest.length - i));
        [rest[i], rest[j]] = [rest[j], rest[i]];
        add(rest[i]);
      }
    }
    return Array.from(picked.values());
  }
  function obstacleType(rng, motif, length = 2) {
    const context = length === 1 ? 'one' : (motif === 'line' || motif === 'cluster' ? motif : 'scatter');
    const table = OBSTACLE.typeMix[context];
    let total = 0;
    for (const [, weight] of table) total += weight;
    let roll = rng() * total;
    for (const [type, weight] of table) {
      roll -= weight;
      if (roll < 0) return type;
    }
    return table[table.length - 1][0];
  }
  function layObstacles(seg, prevKind, nextKind) {
    const length = seg.length, start = seg.start;
    seg.obstacles = []; seg.obstaclesDone = true;
    for (let i = 0; i < length; i++) S.terrain.rows[start + i].obstacles = [];
    const rng = randomForRow(start, 51723);
    rng(); // 第一行（seed 只与 runSeed 混合）的首个 xorshift 输出偏低，先丢弃一次让各段抽样一致。
    const allowed = Array.from({length}, () => new Array(9).fill(true));
    // 列车出口与浮冰上岸点所在的第一行全空；铁路/水路入口前的顶行全空。
    if (prevKind === 'water' || prevKind === 'rail') allowed[0].fill(false);
    if (nextKind === 'water' || nextKind === 'rail') allowed[length - 1].fill(false);
    // V11.1：-2/-1/0 是两格安全起步区，y=0 全宽 9 列都不放障碍。
    if (start === 0) allowed[0].fill(false);
    if (!allowed.some(row => row.some(Boolean))) return;
    S.obstacleStats.bands++;
    const density = length === 1 ? OBSTACLE.oneRow : OBSTACLE;
    if (rng() < density.emptyChance) return;
    const target = 1 + Math.floor(Math.pow(rng(), 1.15) * density.maxCount);
    const motifs = ['scatter', 'cluster', 'line', 'cluster', 'scatter'];
    let chosen = null, chosenMotif = 'scatter';
    for (let attempt = 0; attempt < OBSTACLE.retries && !chosen; attempt++) {
      const motif = attempt === 0 ? motifs[Math.floor(rng() * motifs.length)] : motifs[(attempt + Math.floor(rng() * motifs.length)) % motifs.length];
      const count = Math.max(1, target - Math.floor(attempt / 12));
      const cells = obstacleCandidate(rng, length, allowed, count, motif);
      if (cells.length && obstacleLayoutValid(length, cells)) { chosen = cells; chosenMotif = motif; }
    }
    if (!chosen) return;
    S.obstacleStats.occupied++;
    S.obstacleStats.motifs[chosenMotif] = (S.obstacleStats.motifs[chosenMotif] || 0) + 1;
    for (const [r, c] of chosen) {
      const type = obstacleType(rng, chosenMotif, length);
      const ob = {x: c + OBSTACLE.minCol, y: start + r, type};
      seg.obstacles.push(ob);
      S.terrain.rows[start + r].obstacles.push(ob);
      S.obstacleStats.cells++;
      S.obstacleStats.byType[type] = (S.obstacleStats.byType[type] || 0) + 1;
    }
    seg.obstacleMotif = chosenMotif;
  }
  function populateObstacles() {
    while (S.obstacleCursor < S.terrain.segments.length) {
      const seg = S.terrain.segments[S.obstacleCursor];
      if (seg.type !== 'safe') { S.obstacleCursor++; continue; }
      const end = seg.start + seg.length;
      if (end >= S.terrain.rows.length) break; // 后面还没有危险地形，等下次延长时再放
      if (!seg.obstaclesDone) layObstacles(seg, S.terrain.rows[seg.start - 1]?.type || null, S.terrain.rows[end].type);
      S.obstacleCursor++;
    }
  }
  function obstacleAt(x, y) {
    if (!S.terrain) return false;
    if (y < 0 || y >= S.terrain.rows.length) return false;
    const row = S.terrain.rows[Math.round(y)];
    if (!row || row.type !== 'safe' || !row.obstacles || !row.obstacles.length) return false;
    const col = Math.round(x);
    for (const ob of row.obstacles) if (ob.x === col) return true;
    return false;
  }
  function terrainRow(y) {
    if (y < 0) return null;
    if (y >= S.terrain.rows.length) extendTerrainRows(y + 80);
    return S.terrain.rows[y];
  }
  function isRoad(y) { const row = terrainRow(y); return !!row && row.type === 'road'; }
  function isWater(y) { const row = terrainRow(y); return !!row && row.type === 'water'; }
  function isRail(y) { const row = terrainRow(y); return !!row && row.type === 'rail'; }
  function isSafe(y) { const row = terrainRow(y); return !row || row.type === 'safe'; }
  function isHazard(y) { return isRoad(y) || isRail(y) || isWater(y); }
  function roadDir(y) { return randomForRow(y, 6101)() < .5 ? 1 : -1; }
  function openingSignature() {
    return S.terrain.segments.slice(0, 12).map(s => s.type + s.length +
      (s.type === 'water' ? (s.rows[0].dir > 0 ? 'r' : 'l') + s.rows.map(r => r.speed.toFixed(2)).join(',') : '') +
      (s.type === 'safe' ? ':' + (s.obstacles || []).map(o => (o.y - s.start) + ',' + o.x + o.type.charAt(0)).join(';') : '')).join('|');
  }
  function mapCode() { return '44-' + S.runSeed.toString(36).toUpperCase(); }
  function newRun() {
    let prior = '';
    try { prior = S.storage.getItem(recordKey + '-prior') || ''; } catch {}
    for (let attempt = 0; attempt < 24; attempt++) {
      buildTerrain(Math.floor(Math.random() * 4294967295) + 1);
      if (openingSignature() !== prior) break;
    }
    try { S.storage.setItem(recordKey + '-prior', openingSignature()); } catch {}
  }
  function randomForRow(y, salt) {
    let seed = Math.imul(y + 3031, 0x9e3779b1) ^ salt ^ S.runSeed;
    return () => {
      seed ^= seed << 13;
      seed ^= seed >>> 17;
      seed ^= seed << 5;
      return (seed >>> 0) / 4294967296;
    };
  }

  // V6：两款小屋只摆到人行区外侧的草地上。开局一对靠近起点；
  // 每个 16 行街区块的末行固定是草地（下一块前两行也是草地），再留一对。
  function housesAt(y) {
    const houses = [];
    if (y === -1) {
      houses.push({x: -6.8, y, type: 'house-coral'});
      houses.push({x: 6.0, y, type: 'house-blue'});
    }
    if (y >= 0 && y % 16 === 15 && isSafe(y)) {
      houses.push({x: -6.8, y, type: 'house-coral'});
      houses.push({x: 6.8, y, type: 'house-blue'});
    }
    return houses;
  }
  function parkEdges(y) {
    const props = [];
    const random = randomForRow(y, 412);
    const trees = ['pine','oak','lime','pine','peach','oak'];
    // 本行与下一行的屋位都不种树：同排的树会挡在屋前，下一行屋位的屋前
    // 正是本行（更靠近镜头）的树。给小屋留出连通的空地，仍照原顺序消耗随机数。
    const houses = housesAt(y);
    const lots = houses.concat(housesAt(y + 1));
    const houseLot = x => lots.some(house => Math.abs(x - house.x) < 1.66);
    for (const side of [-1, 1]) {
      if (y >= 0 && (isHazard(y + 1) || isHazard(y - 1))) {
        props.push({x: side * 4.62, y, type: 'post'});
      }
      for (let i = 0; i < 10; i++) {
        const x = side * (5.41 + i * 1.31 + .21 * random());
        const edge = isHazard(y + 1);
        let type = trees[Math.floor(random() * trees.length)];
        if (edge && i < 2) type = i === 0 ? 'flowers' : 'hedge';
        else if (random() < .24) type = 'hedge';
        else if (edge) type = 'low-' + type;
        else if (isHazard(y + 2)) type = 'mid-' + type;
        const propY = y + (random() - .5) * .19;
        if (!houseLot(x)) props.push({x, y: propY, type});
      }
    }
    // V11.1：-2、-1、0 三行现在是全宽可走的起步区；原 V6 起点人行道上的
    // 标牌/围栏/花坛和两侧绿篱是纯装饰，不再摆在这里，避免看起来挡路。
    props.push(...houses);
    return props;
  }

  Object.assign(S, { TERRAIN_WEIGHTS, RAIL_MIN_ROW_GAP, RAIL_AFTER_FIRST_BOOST, CHAIN, SAFE, TERRAIN_ROWS_INITIAL, OBSTACLE, buildTerrain, extendTerrainRows,
    terrainRow, isRoad, isWater, isRail, isSafe, isHazard, roadDir, randomForRow, obstacleAt, obstacleLayoutValid,
    housesAt, parkEdges, openingSignature, mapCode, newRun });
}

module.exports = { installTerrain };
  };
  __modules["core/traffic.js"] = function (module, exports, __require) {
'use strict';
// V15 车流规则：5 种车型 / 10 套配色、每行一种车型（同方向、同速）、IDM 跟车；
// 大卡车与警车各自独立成行并留更大的间隔。拥有 rowCache（按行缓存 lane / rail / water / 装饰）。
const { clamp } = __require("core/util.js");

function installTraffic(S) {
  if (!S.rowCache) S.rowCache = new Map();
  // ---- V10 车流：5 种车型、10 套配色；外观用「暖阳玩具镇-车流」双向贴图 ----
  // 车身碰撞长度取素材清单 bodyLengthCells。目标速度按车型分档，大小顺序全程一致：
  // 未加成的档位为 大卡车 .78–.96 < MEGA 1.04–1.26 < L9 1.30–1.48 < L6 1.54–1.72 < i6 1.78–2.00 格/秒。
  // V12：统一 ×1.20；V15：再 ×1.10 → TRAFFIC.speedBoost=1.32（所有车，包括警车）。
  const VEHICLE_MODELS = {
    truck: {weight: .10, low: .78, high: .96},
    mega: {weight: .15, low: 1.04, high: 1.26},
    l9: {weight: .21, low: 1.30, high: 1.48},
    l6: {weight: .30, low: 1.54, high: 1.72},
    i6: {weight: .24, low: 1.78, high: 2.00}
  };
  const MODEL_PAINTS = {
    mega: ['mega-panda', 'mega-grey'],
    l9: ['l9-green', 'l9-black'],
    l6: ['l6-sand', 'l6-grey'],
    i6: ['i6-blue', 'i6-purple']
  };
  const cars = {
    'l6-sand': {model: 'l6', length: 1.85, color: '#e7c88c'},
    'l6-grey': {model: 'l6', length: 1.85, color: '#92908b'},
    'i6-blue': {model: 'i6', length: 1.85, color: '#6f91a2'},
    'i6-purple': {model: 'i6', length: 1.85, color: '#8b7d9d'},
    'l9-green': {model: 'l9', length: 2.08, color: '#355e4f'},
    'l9-black': {model: 'l9', length: 2.08, color: '#292a2d'},
    'mega-panda': {model: 'mega', length: 2.64, color: '#ffffff'},
    'mega-grey': {model: 'mega', length: 2.64, color: '#777380'},
    truck: {model: 'truck', length: 4, color: '#e2c8a2'},
    police: {model: 'police', length: 1.85, color: '#2a4e92'}
  };
  const MODEL_KEYS = ['l6', 'i6', 'l9', 'mega', 'truck'];
  const LANE = {slots: 10, initial: 6, step: 1 / 60, accel: .9, brake: 2.0,
    headway: .65, standstill: .8, exponent: 4};
  const TRAFFIC = {
    // V15：V12 的 ×1.20 再整体 +10% → 1.32；警车随之同步 = 2.34×最快普通车（再 +10%）。
    speedBoost: 1.32,
    speedScaleMin: .94, speedScaleRange: .12,
    // V15 修订：以「相同路程（每种子前 100 行）相同采样时刻的全图道路在场车辆总数 ≈ V14 ×1.10」为主口径。
    // 地形重排后 100 行道路车道数约 +18%，所以单车道密度必然要更低；车距整体 ×1.34 校准。
    gapMinLow: 7.25, gapMinRange: 3.76,
    gapSpreadLow: 3.63, gapSpreadRange: 1.29,
    fastestNormalBase: 2.00,
    // V15 每行同车型后，这两类车道用更大间隔：大卡车要留出通行空隙，警车独立高速行。
    truckGapMin: 17.24, truckGapSpread: 4.88,
    // 修订：警车是大车道占比 15%→1% 的独立稀疏行 + 间距 22–28 格；样本 9,750→目标约 600（原 118），
    // 仍远高于 V14 的偶发警车，但不让警笛一直响。详见 docs/validation/v15-revision。
    policeGapMin: 22, policeGapSpread: 6, policeInitial: 2
  };
  const POLICE = {chance: .01, factor: 2.34, flashHz: 12};
  function policeLightPhase() { return Math.floor(S.sceneTime * POLICE.flashHz) % 2; }
  function laneDesired(kind, r, lane) {
    const model = VEHICLE_MODELS[cars[kind].model];
    return lane.speedScale * (model.low + r * (model.high - model.low)) * TRAFFIC.speedBoost;
  }
  // 每行只抽一次车型（按全车型权重）；颜色也只抽一次 → 同行所有车同车型、同配色、同方向、同目标速度。
  function pickLaneModel(rng) {
    let roll = rng();
    for (const key of MODEL_KEYS) {
      roll -= VEHICLE_MODELS[key].weight;
      if (roll < 0) return key;
    }
    return MODEL_KEYS[MODEL_KEYS.length - 1];
  }
  function paintForModel(model, rng) {
    if (model === 'truck') return 'truck';
    const paints = MODEL_PAINTS[model];
    return paints[Math.floor(rng() * paints.length)];
  }
  function bumpLaneStat(lane, group, key) {
    if (!lane[group]) lane[group] = {};
    lane[group][key] = (lane[group][key] || 0) + 1;
  }
  function pushLaneFrame(lane) {
    if (lane.frames === lane.capacity) {
      const grown = new Float32Array(lane.capacity * 2 * LANE.slots);
      grown.set(lane.traj);
      lane.traj = grown;
      lane.capacity *= 2;
    }
    const base = lane.frames * LANE.slots;
    for (let i = 0; i < LANE.slots; i++) lane.traj[base + i] = lane.active[i] ? lane.s[i] : -1e9;
    lane.frames++;
  }
  function makeLane(y) {
    const dir = S.roadDir(y);
    const rand = S.randomForRow(y, 8317);
    const length = 50 + rand() * 6;
    const speedScale = TRAFFIC.speedScaleMin + rand() * TRAFFIC.speedScaleRange;
    const hasPolice = rand() < POLICE.chance;
    let kind, gapMin, gapSpread, initialAttempts;
    if (hasPolice) {
      kind = 'police';
      gapMin = TRAFFIC.policeGapMin; gapSpread = TRAFFIC.policeGapSpread; initialAttempts = TRAFFIC.policeInitial;
    } else {
      const model = pickLaneModel(rand);
      kind = paintForModel(model, rand);
      if (model === 'truck') { gapMin = TRAFFIC.truckGapMin; gapSpread = TRAFFIC.truckGapSpread; }
      else {
        gapMin = TRAFFIC.gapMinLow + rand() * TRAFFIC.gapMinRange;
        gapSpread = TRAFFIC.gapSpreadLow + rand() * TRAFFIC.gapSpreadRange;
      }
      initialAttempts = LANE.initial;
    }
    const kinds = new Array(LANE.slots).fill(kind), lens = new Array(LANE.slots).fill(cars[kind].length);
    const desired = new Array(LANE.slots).fill(0), s = new Array(LANE.slots).fill(-1e9);
    const v = new Array(LANE.slots).fill(0), active = new Array(LANE.slots).fill(false);
    const lane = {y, dir, length, kinds, lens, desired, s, v, active, rng: rand,
      speedScale, gapMin, gapSpread, kind, desiredSpeed: 0,
      fastestNormal: TRAFFIC.fastestNormalBase * speedScale * TRAFFIC.speedBoost,
      nextGap: gapMin + rand() * gapSpread,
      vehicleKinds: {}, vehicleModels: {}, truckEntries: 0, maxTruckRun: 0, truckRun: 0,
      police: null, nextSpeed: new Float64Array(LANE.slots),
      traj: new Float32Array(LANE.slots * 512), capacity: 512, frames: 0,
      exits: 0, enters: 0, followSteps: 0, totalSteps: 0, minGap: Infinity};
    lane.desiredSpeed = hasPolice ? POLICE.factor * lane.fastestNormal
      : laneDesired(kind, rand(), lane);
    if (hasPolice) lane.police = {speed: lane.desiredSpeed, factor: POLICE.factor};
    // 初始车：全部同 kind、同 desiredSpeed（初始 v 也直接等于目标速度，避免刚入场快慢不一）。
    let cursor = rand() * 3;
    for (let i = 0; i < initialAttempts; i++) {
      const len = cars[kind].length;
      if (cursor + len > length - 3) break;
      const slot = active.indexOf(false);
      if (slot < 0) break;
      desired[slot] = lane.desiredSpeed; v[slot] = lane.desiredSpeed;
      s[slot] = cursor + len / 2; active[slot] = true;
      lane.enters++;
      bumpLaneStat(lane, 'vehicleKinds', kind);
      bumpLaneStat(lane, 'vehicleModels', cars[kind].model);
      if (kind === 'truck') { lane.truckRun++; lane.truckEntries++; lane.maxTruckRun = Math.max(lane.maxTruckRun, lane.truckRun); }
      cursor = s[slot] + len / 2 + gapMin + rand() * gapSpread;
    }
    lane.nextGap = gapMin + rand() * gapSpread;
    pushLaneFrame(lane);
    return lane;
  }
  // V15：每一行同车型、同方向、同一固定速度（lane.desiredSpeed）。同速车流不靠 IDM 互相调速，
  // 入口间距按同一速度下的车距控制；同行的车距全程不变 → 真正「同速」，也避免后车追上前车产生快慢差。
  function stepLane(lane) {
    const {desired, lens, s, v, active} = lane;
    const speed = lane.desiredSpeed;
    for (let i = 0; i < LANE.slots; i++) {
      if (!active[i]) continue;
      v[i] = speed;
      s[i] += speed * LANE.step;
      if (s[i] - lens[i] / 2 >= lane.length) {
        active[i] = false; lane.exits++; s[i] = -1e9; v[i] = 0;
      }
    }
    let rear = -1;
    for (let i = 0; i < LANE.slots; i++) if (active[i] && (rear < 0 || s[i] < s[rear])) rear = i;
    const room = rear < 0 ? Infinity : s[rear] - lens[rear] / 2;
    if (room >= lane.nextGap) {
      const slot = active.indexOf(false);
      if (slot >= 0) {
        const kind = lane.kind;
        lens[slot] = cars[kind].length;
        desired[slot] = lane.desiredSpeed;
        s[slot] = -lens[slot] / 2; v[slot] = lane.desiredSpeed;
        active[slot] = true;
        lane.nextGap = lane.gapMin + lane.rng() * lane.gapSpread;
        lane.enters++;
        bumpLaneStat(lane, 'vehicleKinds', kind);
        bumpLaneStat(lane, 'vehicleModels', cars[kind].model);
        if (kind === 'truck') { lane.truckRun++; lane.truckEntries++; lane.maxTruckRun = Math.max(lane.maxTruckRun, lane.truckRun); }
      }
    }
  }
  function advanceLane(lane, time) {
    const need = Math.max(0, Math.ceil(time / LANE.step - 1e-9));
    while (lane.frames - 1 < need) {
      stepLane(lane);
      pushLaneFrame(lane);
    }
  }
  function laneAt(lane, time) {
    advanceLane(lane, time);
    const f = Math.max(0, time) / LANE.step;
    let i = Math.floor(f + 1e-7);
    if (i > lane.frames - 1) i = lane.frames - 1;
    const frac = i === lane.frames - 1 ? 0 : clamp(f - i, 0, 1);
    const out = new Float32Array(LANE.slots);
    const base = i * LANE.slots;
    if (frac < 1e-6) {
      for (let k = 0; k < LANE.slots; k++) out[k] = lane.traj[base + k];
    } else {
      const next = base + LANE.slots;
      for (let k = 0; k < LANE.slots; k++) {
        const a = lane.traj[base + k], b = lane.traj[next + k];
        if (a < -1e8 && b < -1e8) out[k] = -1e9;
        else if (a < -1e8) out[k] = b;
        else if (b < -1e8) out[k] = a;
        else out[k] = a + (b - a) * frac;
      }
    }
    return out;
  }
  function laneX(lane, s) { return lane.dir * (s - lane.length / 2); }
  function getRow(y) {
    if (!S.rowCache.has(y)) {
      const info = S.terrainRow(y);
      const type = info ? info.type : 'safe';
      const row = {y, type};
      if (type === 'road') row.lane = makeLane(y);
      else if (type === 'rail') row.rail = info.rail;
      else if (type === 'water') row.water = info.water;
      else {
        row.edges = S.parkEdges(y);
        row.obstacles = (info && info.obstacles) || [];
        // 教学的十行障碍整体后移到助跑区之前。
        if (S.game && S.game.tutorial) {
          const tutorialRow = S.tutorialObstaclesAt(y);
          if (tutorialRow) row.obstacles = tutorialRow;
        }
      }
      S.rowCache.set(y, row);
    }
    return S.rowCache.get(y);
  }
  function trafficAt(x, y, time, margin = 0) {
    if (!S.isRoad(y)) return false;
    const lane = getRow(y).lane;
    const at = laneAt(lane, time);
    for (let i = 0; i < LANE.slots; i++) {
      if (at[i] < -1e8) continue;
      const offset = x - laneX(lane, at[i]);
      const nearest = offset - Math.round(offset / lane.length) * lane.length;
      if (Math.abs(nearest) < cars[lane.kinds[i]].length / 2 + .06 + margin) return true;
    }
    return false;
  }
  // ---- V10.2（g-group#358）：撞车后黏在车上；开局前 / 结算后场景继续运动 ----
  // 和 trafficAt 同一套判据，只是多返回「是哪辆车」：卡片槽位、中心 x、周期副本、当时轨迹帧。
  function trafficCollision(x, y, time, margin = 0) {
    if (!S.isRoad(y)) return null;
    const lane = getRow(y).lane;
    const at = laneAt(lane, time);
    for (let i = 0; i < LANE.slots; i++) {
      if (at[i] < -1e8) continue;
      const offset = x - laneX(lane, at[i]);
      const copies = Math.round(offset / lane.length);
      const nearest = offset - copies * lane.length;
      if (Math.abs(nearest) < cars[lane.kinds[i]].length / 2 + .06 + margin) {
        return {lane, slot: i, kind: lane.kinds[i], s: at[i], copies,
          center: laneX(lane, at[i]) + copies * lane.length};
      }
    }
    return null;
  }

  Object.assign(S, { VEHICLE_MODELS, MODEL_PAINTS, cars, MODEL_KEYS, LANE, TRAFFIC, POLICE, policeLightPhase,
    laneDesired, makeLane, stepLane, advanceLane, laneAt, laneX, getRow, trafficAt, trafficCollision,
    laneKindOf: lane => lane.kind });
}

module.exports = { installTraffic };
  };
  __modules["core/planner.js"] = function (module, exports, __require) {
'use strict';
// 自动试走 / 生成校验共用的逐帧事件式规划：水路单段搜索在 water.js；这里跨整段地形（障碍/公路/铁路/水路）。
// 只读游戏状态，不写 terrain / lane / rail；rail 的假设触发时刻记在局部 state.railTriggers。
const { world, DT } = __require("core/constants.js");
const { RAIL } = __require("core/rail.js");
const { WATER, waterSupport, waterDriftX } = __require("core/water.js");

function installPlanner(S) {
  // ---- V10 整段规划：穿过障碍与连续危险地形 ----
  // V10 的自动试走、压力抽样都用这里的逐帧事件式 BFS：从安全区里的当前格出发，
  // 同时考虑安全区障碍（只能走空格）、前方任意长度的地形链（公路/铁路/水路可紧接）
  // 与节奏线。动作有 等待/上/左/右；按真实 update 的帧序模拟：漂移 → 动作 → 碰撞 → 落格 → 追赶线。
  function chainCollisionAt(absY, x, time) {
    if (S.isRoad(absY)) return S.trafficAt(x, absY, time);
    if (S.isRail(absY)) return S.railHits(S.terrainRow(absY).rail, x, time);
    return false;
  }
  function chainAdvanceWait(startY, state, railPlan = null) {
    const absY = startY + state.yi;
    const time = state.t * DT;
    const prepared = railPlan ? railPlanPrepare(railPlan, state, absY, time) : state;
    let collides;
    if (railPlan) {
      collides = S.isRoad(absY) ? S.trafficAt(prepared.x, absY, time)
        : S.isRail(absY) ? railPlanCollides(railPlan, prepared, absY, prepared.x, time) : false;
    } else collides = chainCollisionAt(absY, prepared.x, time);
    if (collides) return null;
    if (S.isSafe(absY) && S.obstacleAt(prepared.x, absY)) return null;
    let line = Math.max(state.yi, state.line + DT * 2 / 6.1);
    if (line - state.yi >= 2 - 1e-9) return null;
    let x = prepared.x;
    if (S.isWater(absY)) {
      const w = S.terrainRow(absY).water;
      x = waterDriftX(w, x, DT);
      if (Math.abs(x) > WATER.edge) return null;
    }
    const next = {x, yi: state.yi, t: state.t + 1, line};
    if (prepared.railTriggers) next.railTriggers = prepared.railTriggers;
    return next;
  }
  function chainAttemptHop(startY, state, action, railPlan = null) {
    const vec = action === 'up' ? [0, 1] : action === 'left' ? [-1, 0] : action === 'right' ? [1, 0] : null;
    if (!vec) return null;
    let {x, yi, line} = state;
    const fy = yi, fx = x, ty = yi + vec[1];
    const targetY = startY + ty;
    // V11.4（g-group#515）：与 move() 同口径——离开浮冰落向非水路时把 x 吸到最近整格；
    // 仍在浮冰上（含横向换冰）保持随冰漂移得到的小数 x。自动试走必须按这条真实规则规划。
    let tx = x + vec[0];
    if (ty < 0) return null;
    if (!S.isWater(targetY)) tx = Math.round(tx);
    if (Math.abs(tx) > WATER.edge + 1e-9) return null;
    let railTriggers = state.railTriggers;
    for (let i = 0; i < 14; i++) {
      const progress = Math.min(1, (i + 1) * DT / world.step);
      const ix = fx + (tx - fx) * progress;
      const iy = fy + (ty - fy) * progress;
      const time = (state.t + i) * DT;
      const absY = startY + iy;
      const row = Math.round(absY);
      if (railPlan) {
        const prepared = railPlanPrepare(railPlan, {railTriggers}, absY, time);
        if (prepared.railTriggers !== railTriggers) railTriggers = prepared.railTriggers;
      }
      if (Math.abs(absY - row) < .38) {
        if (S.isRoad(row) && S.trafficAt(ix, row, time)) return null;
        if (S.isRail(row)) {
          if (railPlan) { if (railPlanCollides(railPlan, {railTriggers}, row, ix, time)) return null; }
          else if (S.railHits(S.terrainRow(row).rail, ix, time)) return null;
        }
      }
      line = Math.max(iy, line + DT * 2 / 6.1);
      if (line - iy >= 2 - 1e-9) return null;
      if (i === 13) {
        // 安全区的整格障碍：任何落点/横移目标落在障碍格上都不允许。
        // 空中不贴边走，只有落格瞬间要检查；马路/铁路/水路格本身没有障碍。
        if (S.isSafe(targetY) && S.obstacleAt(tx, targetY)) return null;
        if (S.isWater(targetY)) {
          const w = S.terrainRow(targetY).water;
          const sup = S.waterSupport(w, tx, time, WATER.tolerance);
          if (!sup.hit) return null;
          x = tx - sup.du;
          x = waterDriftX(w, x, DT);
          if (Math.abs(x) > WATER.edge) return null;
        } else x = tx;
        const next = {x, yi: ty, t: state.t + 14, line};
        if (railTriggers) next.railTriggers = railTriggers;
        return next;
      }
    }
    return null;
  }
  // 从安全区任意一格出发，越过所在安全段的剩余行与下一整段危险地形后，
  // 到达的第一行安全区就是这一段的目标；全程不依赖行数或阶段。
  function autoGoalY(startY) {
    let y = startY + 1;
    for (let guard = 0; guard < 16 && S.isSafe(y); guard++) y++;
    for (let guard = 0; guard < 24 && S.isHazard(y); guard++) y++;
    return y;
  }
  function planChainCrossing(startY, startX, startT, startLine = 0, maxStates = 30000, maxTicks = 1400, opts = {}) {
    const goal = autoGoalY(startY) - startY;
    const railPlan = makeRailPlan(startY, startY + goal);
    const seen = new Set();
    const buckets = new Array(maxTicks + 2);
    let expanded = 0, generated = 0;
    function push(s, plan) {
      if (!s) return;
      const rel = s.t - startT;
      if (rel < 0 || rel > maxTicks) return;
      const key = s.yi + '|' + Math.round(s.x * 3000) + '|' + s.t + railPlanSig(s);
      if (seen.has(key)) return;
      seen.add(key);
      s.plan = plan;
      (buckets[rel] || (buckets[rel] = [])).push(s);
      generated++;
    }
    push(railPlanPrepare(railPlan, {x: startX, yi: 0, t: startT, line: startLine}, startY, startT * DT), []);
    outer: for (let rel = 0; rel <= maxTicks && expanded < maxStates; rel++) {
      const bucket = buckets[rel];
      if (!bucket) continue;
      for (const s of bucket) {
        if (expanded >= maxStates) break outer;
        expanded++;
        if (s.yi === goal) return {actions: s.plan, expanded, generated};
        let cur = s, found = 0;
        const maxWait = Math.min(maxTicks - (s.t - startT),
          Math.ceil((2 - (s.line - s.yi)) / (2 / 6.1) / DT) + 2);
        for (let i = 0; i < maxWait; i++) {
          const up = chainAttemptHop(startY, cur, 'up', railPlan);
          if (up) {
            const plan = cur.plan.concat([{at: cur.t, action: 'up'}]);
            if (up.yi === goal) return {actions: plan, expanded, generated};
            push(up, plan); found++;
            if (found >= (opts.alts || 2)) break;
          }
          if (i === 0) {
            for (const action of ['left', 'right']) {
              const lateral = chainAttemptHop(startY, cur, action, railPlan);
              if (lateral) push(lateral, cur.plan.concat([{at: cur.t, action}]));
            }
          }
          const previousPlan = cur.plan;
          cur = chainAdvanceWait(startY, cur, railPlan);
          if (!cur) break;
          cur.plan = previousPlan;
        }
      }
    }
    return {actions: null, expanded, generated};
  }

  // ---- V11.1 自动试走的铁路状态模拟 ----
  // 只读 rail.triggerAt 作初始值；对计划中首次进入三格内的假设时刻记在 state.railTriggers
  // 覆盖表里（不写 rail 对象——保证「避开预测/渲染误触发」）。同 (x,y,t) 带不同触发表要分开。
  function makeRailPlan(startY, goalAbs) {
    const rails = [], index = new Map();
    const from = Math.max(0, Math.floor(startY - RAIL.approach));
    const to = Math.floor(goalAbs + RAIL.approach);
    for (let y = from; y <= to; y++) {
      const row = S.terrainRow(y);
      if (row && row.type === 'rail') { index.set(y, rails.length); rails.push(row.rail); }
    }
    return {rails, index};
  }
  function railPlanTriggerAt(plan, state, i) {
    if (state && state.railTriggers && Object.prototype.hasOwnProperty.call(state.railTriggers, i)) return state.railTriggers[i];
    return plan.rails[i].triggerAt;
  }
  function railPlanPrepare(plan, state, absY, time) {
    if (!plan || !plan.rails.length) return state;
    const rail = S.nextRailInReach(absY);
    if (!rail) return state;
    const i = plan.index.get(rail.y);
    if (i === undefined || railPlanTriggerAt(plan, state, i) !== null) return state;
    return {...state, railTriggers: {...state.railTriggers, [i]: time}};
  }
  function railPlanCollides(plan, state, row, x, time) {
    const i = plan.index.get(row);
    if (i === undefined) return false;
    return S.railHitsAtTrigger(plan.rails[i], railPlanTriggerAt(plan, state, i), x, time);
  }
  function railPlanSig(state) {
    const rt = state.railTriggers;
    if (!rt) return '';
    let sig = '';
    for (const k in rt) sig += '|' + k + ':' + rt[k];
    return sig;
  }

  const api = { chainCollisionAt, chainAdvanceWait, chainAttemptHop, autoGoalY, planChainCrossing,
    makeRailPlan, railPlanTriggerAt, railPlanPrepare, railPlanCollides, railPlanSig };
  Object.assign(S, api);
  return api;
}

module.exports = { installPlanner };
  };
  __modules["core/runtime.js"] = function (module, exports, __require) {
'use strict';
// 一局的运行规则与状态机：角色起跳/落格/失败、教学、6.1 秒停留压力、双人限时竞技。
// 与渲染/音频/界面解耦：只读写 S 上的状态，界面操作一律走 S 上的回调（由 ui/audio 模块安装）。
const C = __require("core/constants.js");
const waterRules = __require("core/water.js");
const railRules = __require("core/rail.js");

function versusDefaults() {
  return { active: false, phase: 'idle', actors: [], ready: [false, false], readyTimer: null,
    elapsed: 0, countdownLeft: 0, countdownResume: false, countdownShown: '', lastTickSecond: null,
    result: null, startedAt: 0, endedAt: null, round: 0 };
}

function installRuntime(S, motionPack) {
  const { world, vectors, DT, PACE_V11_3, PACE_SOUNDS, TRAFFIC_FX, RECORD_FX, pace, PACE_CAMERA, recordKey, tutorialKey } = C;
  const { WATER, RAPIDS, waterSupport, waterDriftX, waterFloeCenterNear, FLOE_FX } = waterRules;
  const { clamp, wrap, smooth } = __require("core/util.js");
  const { RAIL, railPhase, railHits, armRail, nextRailInReach } = railRules;
  const motion = motionPack.motion;
  const TUT = motion.tutorial;
  const FAILURE_MOTION = motion.failures;

  // ---- 教学障碍（十格教学整体后移到助跑区之前） ----
  const TUTORIAL_SHIFT = world.start - TUT.startY;
  const TUTORIAL_TOP = TUT.spawn[1] + TUTORIAL_SHIFT; // -12
  const TUTORIAL_ROWS = new Map(Object.entries(TUT.blockersByY).map(([y, list]) => {
    const shifted = Number(y) + TUTORIAL_SHIFT;
    return [shifted, list.map(([x, type]) => ({x, y: shifted, type}))];
  }));
  function tutorialObstaclesAt(y) { return TUTORIAL_ROWS.get(Math.round(y)) || null; }
  function tutorialObstacleAt(x, y) {
    const row = tutorialObstaclesAt(y);
    if (!row) return false;
    const col = Math.round(x);
    for (const ob of row) if (ob.x === col) return true;
    return false;
  }

  // ---- V11.3 浮冰载重晃动（纯表现状态，只挂在 game.floeMoods 上，不参与落脚/漂移判定） ----
  function floeMood(key, create = false) {
    if (!S.game.floeMoods) S.game.floeMoods = new Map();
    let mood = S.game.floeMoods.get(key);
    if (!mood && create) {
      mood = {sink: 0, sinkVel: 0, roll: 0, rollVel: 0, standing: false, pressAt: -99, pressCount: 0};
      S.game.floeMoods.set(key, mood);
    }
    return mood;
  }
  function pressFloe(y, i, x) {
    const row = S.terrainRow(y);
    if (!row || row.type !== 'water' || !row.water.floes[i]) return;
    const f = row.water.floes[i];
    const mood = floeMood(y + ':' + i, true);
    const u = wrap(x + WATER.period / 2 - row.water.dir * row.water.speed * S.game.time, WATER.period);
    const rel = wrap(u - f.start, WATER.period);
    const side = clamp(rel / f.len * 2 - 1, -1, 1); // 落点在冰面左/右哪一边，哪边先沉
    mood.standing = true; mood.pressAt = S.game.time; mood.pressCount++;
    mood.sinkVel += FLOE_FX.sinkKick;
    mood.rollVel += side * FLOE_FX.rollKick;
    // V11.4（g-group#515）：换成单段真实的薄冰踩裂声（CC0），不再叠加木头嘎吱和水声。
    S.playSound('ice-step');
  }
  function releaseFloe(y, i) {
    const mood = S.game.floeMoods && S.game.floeMoods.get(y + ':' + i);
    if (!mood || !mood.standing) return;
    mood.standing = false;
    mood.sinkVel -= FLOE_FX.sinkKick * .6;
    mood.rollVel -= Math.sign(mood.roll || 1) * FLOE_FX.rollKick * .25;
  }
  function stepFloeMoods(dt) {
    if (!S.game || !S.game.floeMoods) return;
    for (const [key, mood] of S.game.floeMoods) {
      const target = mood.standing ? FLOE_FX.sink : 0;
      mood.sinkVel += (-FLOE_FX.sinkOmega * FLOE_FX.sinkOmega * (mood.sink - target)
        - 2 * FLOE_FX.sinkZeta * FLOE_FX.sinkOmega * mood.sinkVel) * dt;
      mood.sink += mood.sinkVel * dt;
      mood.rollVel += (-FLOE_FX.rollOmega * FLOE_FX.rollOmega * mood.roll
        - 2 * FLOE_FX.rollZeta * FLOE_FX.rollOmega * mood.rollVel) * dt;
      mood.roll += mood.rollVel * dt;
      if (!mood.standing && Math.abs(mood.sink) < .0008 && Math.abs(mood.sinkVel) < .006
          && Math.abs(mood.roll) < .0008 && Math.abs(mood.rollVel) < .006) S.game.floeMoods.delete(key);
    }
  }
  // V10：每一行水路都独立随机方向与速度（从第一段水路起就一样）；同一行浮冰同速，

  // ---- V14 双人限时竞技常量 ----
  const VERSUS = {
    durationSec: 60, respawnMs: 2000, countdownMs: 3000, readyDelayMs: 420,
    players: [
      {key: 'blue', name: '玩家一', side: '蓝方', accent: '#2f8fd3', dark: '#1c5f92', soft: '#d7edff'},
      {key: 'orange', name: '玩家二', side: '橙方', accent: '#ed8735', dark: '#a95316', soft: '#ffe1c6'}
    ]
  };

  function inTutorial() {
    return !!(S.game && S.game.tutorial && S.game.tutorial.phase !== 'done');
  }
  // V11.1：suggestedMoves 每一步「出发前」所在的格子，供偏离后的 BFS 指引回下一处路点。
  // suggestedMoves 每一步「出发前」所在的格子，供偏离后的 BFS 指引回下一处路点。
  const TUTORIAL_ROUTE = [];
  {
    let rx = TUT.spawn[0], ry = TUT.spawn[1] + TUTORIAL_SHIFT;
    for (const direction of TUT.suggestedMoves) {
      TUTORIAL_ROUTE.push([rx, ry]);
      rx += vectors[direction][0];
      ry += vectors[direction][1];
    }
  }

  function paceExitLead() {
    if (!S.view.height || !S.view.unit) return pace.limit * 2;
    let top = 0;
    for (const name of ['li-up', 'li-down', 'li-left', 'li-right']) {
      const def = S.art.sprites[name];
      if (!def) continue;
      top = Math.max(top, def.anchorPx[1] * def.screenWidthCells / def.sizePx[0] * S.view.unit);
    }
    const bobZ = .05 * S.view.lift * S.view.unit; // drawPlayerArt 的 bob(.018)+站姿高度 .03 取最高
    return (S.view.height - S.view.anchorY + top + bobZ) / (S.view.unit * S.view.c * S.view.rise);
  }
  function paceViewLead() {
    const lead = Math.max(0, S.game ? S.game.line - S.game.y : 0);
    return lead <= 0 ? 0 : lead * (paceExitLead() + PACE_CAMERA.marginCells) / pace.limit;
  }
  function secondsLeft() {
    return Math.max(0, (1 - (S.game.line - S.game.y) / pace.limit) * pace.seconds);
  }

  // ---- V14 限时双人竞技的状态机（纯逻辑，DOM 同步在下方） ----
  function clearVersusSession() {
    if (S.versus.readyTimer) clearTimeout(S.versus.readyTimer);
    S.versus.readyTimer = null;
    S.versus.active = false;
    S.versus.phase = 'idle';
    S.versus.actors = [];
    S.versus.ready = [false, false];
    S.versus.elapsed = 0;
    S.versus.countdownLeft = 0;
    S.versus.countdownResume = false;
    S.versus.countdownShown = '';
    S.versus.lastTickSecond = null;
    S.versus.result = null;
    S.clearVersusUi();
  }
  function newVersusActor(index) {
    const startY = world.start;
    return {
      versusIndex: index,
      x: 0, y: startY, time: 0, farthest: 0, line: startY, failure: '',
      hop: null, queued: null, facing: 'down', lastHop: -1,
      started: false, demo: false, nextMove: .48, auto: null, ended: false, bumped: -1,
      stuck: null, endTime: null, startedAt: null, paceShot: null,
      tutorial: null, record: null, resultShown: false, failureSoundPlayed: false,
      extraSounds: new Set(), floeMoods: new Map(), sweep: null, shake: null,
      checkpoint: {x: 0, y: startY}, respawns: 0, respawnedAt: null
    };
  }
  // 临时把全局 game/camera 切到某个玩家。逻辑函数（move/land/update…）原先按单局写，
  // 现在用同一份实现分别跑两份状态，避免再造一套规则；返回时恢复为 P1+单屏视角。
  function withActorState(index, fn) {
    const prevGame = S.game, prevCamera = S.camera;
    S.game = S.versus.actors[index];
    S.camera = S.cameras[index];
    try { return fn(); }
    finally { S.game = prevGame || S.versus.actors[0]; S.camera = prevCamera || S.cameras[0]; }
  }
  function startVersusRound(newMap = true) {
    if (!S.versus.active) return false;
    if (newMap || !S.terrain) S.newRun();
    S.accumulator = 0;
    S.resetRoundAudio();
    resetRailRoundState();
    S.hideRecordCelebration();
    S.hideRecordMarker();
    S.recordMarkerPrior = -1;
    S.rowCache.clear();
    S.versus.actors = [newVersusActor(0), newVersusActor(1)];
    S.game = S.versus.actors[0];
    S.camera = S.cameras[0];
    S.cameras[0].x = 0; S.cameras[0].y = world.start;
    S.cameras[1].x = 0; S.cameras[1].y = world.start;
    S.versus.phase = 'countdown';
    S.versus.elapsed = 0;
    S.versus.countdownLeft = VERSUS.countdownMs;
    S.versus.countdownResume = false;
    S.versus.countdownShown = '3';
    S.versus.lastTickSecond = null;
    S.versus.result = null;
    S.versus.round++;
    S.titleOpen = false;
    S.transition = null;
    S.sprites.clear();
    S.hideRoundStartScreens();
    S.hideTutorialStatus();
    S.showPanel('');
    S.hideCountdown();
    S.showCountdownDigit(3);
    S.setVersusModeUi();
    S.syncHud();
    if (typeof S.ensureDeferredGameAssets === 'function') S.ensureDeferredGameAssets();
    return true;
  }
  function endVersusRound() {
    if (!S.versus.active || S.versus.phase === 'result') return;
    const p1 = Math.max(0, S.versus.actors[0].farthest);
    const p2 = Math.max(0, S.versus.actors[1].farthest);
    S.versus.phase = 'result';
    S.versus.endedAt = Date.now();
    S.versus.result = {p1, p2, winner: p1 === p2 ? 'tie' : (p1 > p2 ? 0 : 1), diff: Math.abs(p1 - p2)};
    S.hideCountdown();
    if (typeof S.fadeOutPolice === 'function') S.fadeOutPolice();
    S.showPanel('versusResult');
  }
  function respawnVersusActor(actor) {
    if (!actor || !actor.ended) return false;
    const checkpoint = actor.checkpoint || {x: 0, y: world.start};
    actor.x = checkpoint.x;
    actor.y = checkpoint.y;
    actor.line = actor.y;
    actor.hop = null;
    actor.queued = null;
    actor.facing = 'down';
    actor.lastHop = -1;
    actor.ended = false;
    actor.failure = '';
    actor.endTime = null;
    actor.resultShown = false;
    actor.failureSoundPlayed = false;
    actor.stuck = null;
    actor.sweep = null;
    actor.shake = null;
    actor.paceShot = null;
    actor.bumped = -1;
    actor.extraSounds.clear();
    actor.floeMoods.clear();
    actor.respawns = (actor.respawns || 0) + 1;
    actor.respawnedAt = actor.time;
    S.camera.x = checkpoint.x;
    S.camera.y = checkpoint.y;
    return true;
  }
  function updateVersusTick(dt) {
    if (!S.versus.active) return;
    if (S.versus.phase === 'countdown') {
      S.versus.countdownLeft = Math.max(0, S.versus.countdownLeft - dt * 1000);
      if (S.versus.countdownLeft > 0) {
        const digit = Math.ceil(S.versus.countdownLeft / 1000);
        const text = String(digit);
        if (text !== S.versus.countdownShown) {
          S.versus.countdownShown = text;
          S.showCountdownDigit(digit);
        }
        return;
      }
      S.versus.phase = 'playing';
      S.versus.countdownResume = false;
      S.versus.countdownShown = '';
      S.versus.startedAt = S.versus.elapsed;
      S.hideCountdown();
      S.syncHud();
      return;
    }
    if (S.versus.phase !== 'playing') return;
    S.versus.elapsed += dt;
    if (S.versus.elapsed >= VERSUS.durationSec - 1e-9) {
      S.versus.elapsed = VERSUS.durationSec;
      endVersusRound();
      return;
    }
    const whole = Math.ceil(VERSUS.durationSec - S.versus.elapsed);
    if (whole <= 10 && whole >= 1 && S.versus.lastTickSecond !== whole) {
      S.versus.lastTickSecond = whole;
      S.playSound('pace-tick', {pan: 0});
    }
    for (let index = 0; index < 2; index++) {
      withActorState(index, () => {
        if (S.game.ended) {
          if ((S.game.time - S.game.endTime) * 1000 >= VERSUS.respawnMs) {
            respawnVersusActor(S.game);
            update(dt); // 复活这一 tick 仍要推进同一步世界时钟，不能比另一名玩家少走一拍。
          }
          else updateAftermath(dt);
        } else {
          update(dt);
          if (S.game.ended && (S.game.time - S.game.endTime) * 1000 >= VERSUS.respawnMs) respawnVersusActor(S.game);
        }
      });
    }
  }

  function start(demo = false, replay = false, tutorial = false) {
    clearVersusSession();
    if (!replay || !S.terrain) S.newRun();
    S.accumulator = 0;
    S.resetRoundAudio();
    resetRailRoundState(); // V11.1：同图重试/换图都清回 idle，可重新触发这一局唯一的一列
    S.hideRecordCelebration();
    S.hideRecordMarker();
    S.recordMarkerPrior = -1;
    S.clearRecordPop();
    if (S.view.baseUnit) { S.view.unit = S.view.baseUnit; S.view.rowHeight = S.view.baseRowHeight; }
    const startY = tutorial ? TUTORIAL_TOP : world.start;
    S.game = {
      x: 0, y: startY, time: 0, farthest: 0, line: startY, failure: '',
      hop: null, queued: null, facing: 'down', lastHop: -1,
      started: false, demo: demo && !tutorial, nextMove: .48, auto: null, ended: false, bumped: -1,
      stuck: null, endTime: null, startedAt: null, paceShot: null,
      tutorial: tutorial ? {phase: 'practice', moves: new Set(), stage: 0, blockedAt: null,
        reachedAt: null, countdownAt: null, gestureEpoch: 0, practiceMoves: 0} : null,
      // V13 历史最高线：普通局开局时把当时的纪录冻结成本局要挑战的线。教学与自动试走不参与。
      record: (!demo && !tutorial) ? {priorBest: Math.max(0, S.best), tied: false, tiedAt: null,
        broken: false, brokenAt: null} : null,
      resultShown: false, failureSoundPlayed: false, extraSounds: new Set(), floeMoods: new Map(), sweep: null,
      shake: null
    };
    S.camera.x = 0;
    S.camera.y = startY;
    S.rowCache.clear();
    S.sprites.clear();
    S.updateScoreUi();
    S.hideCountdown();
    S.hideTutorialStatus();
    S.showPanel('');
    S.syncHud();
    if (!S.titleOpen && typeof S.ensureDeferredGameAssets === 'function') S.ensureDeferredGameAssets();
  }
  // 可活动的横向范围是 9 列的中心 ±4.5；冰上被带出的边界也用这个值。
  function blocked(x, y) {
    if (Math.abs(x) > world.edge + .5) return true;
    if (inTutorial()) return y < TUTORIAL_TOP || y > world.start || tutorialObstacleAt(x, y);
    return y < world.start || S.obstacleAt(x, y);
  }
  function move(direction) {
    if (S.panel || S.game.ended || S.titleOpen || S.transition) return;
    if (S.versus.active && S.versus.phase !== 'playing') return;
    // V11.1：countdown 仍锁；phase 变成 done 后立刻交还操作（旧的 `game.tutorial` 判空会连 done 也挡掉）。
    if (inTutorial() && S.game.tutorial.phase !== 'practice') return;
    if (S.game.hop) {
      S.game.queued = direction;
      return;
    }
    const [dx, dy] = vectors[direction];
    let toX = S.game.x + dx;
    const toY = S.game.y + dy;
    // V11.4（g-group#515）：浮冰上会随冰漂出小数 x；离开浮冰落向地面/路面时吸附最近格心，
    // 之后横移与前进都回到整数列，小理不会“走着走着就歪”。仍在浮冰上则不改 x。
    if (!S.isWater(toY)) toX = Math.round(toX);
    if (blocked(toX, toY)) {
      const obstacle = inTutorial() ? tutorialObstacleAt(toX, toY) : S.obstacleAt(toX, toY);
      if (obstacle) {
        S.game.bumped = S.game.time;
        if (S.game.tutorial) S.game.tutorial.blockedAt = S.game.time;
        if (!S.game.demo) S.notify(inTutorial() ? '前面有障碍，换个方向滑一滑' : '前面有障碍，向左或向右绕一绕');
      } else if (inTutorial()) {
        // 教学区边界也算「受阻」：给同样的换方向提示，不能没反馈。
        S.game.tutorial.blockedAt = S.game.time;
        if (!S.game.demo) S.notify('这里是练习区边缘，换个方向滑一滑');
      }
      return;
    }
    // V11.2：教学只给指引，不卡方向 / 四向次数；自己走到 y=world.start 就进入倒数。
    // V11.1：起步保护期里横移、等待、向上一格都不开计时；正式开始由 land() 落到 y=0 时统一触发。
    // V11.3：离开浮冰起跳的那一刻让它回弹。
    if (!S.game.hop) {
      const fromRow = S.terrainRow(Math.round(S.game.y));
      if (fromRow && fromRow.type === 'water') {
        const on = waterSupport(fromRow.water, S.game.x, S.game.time, WATER.tolerance);
        if (on.hit) releaseFloe(Math.round(S.game.y), on.i);
      }
    }
    S.game.facing = direction;
    S.game.hop = {fromX: S.game.x, fromY: S.game.y, toX, toY, progress: 0};
    S.playSound('hop');
  }

  function land() {
    const hop = S.game.hop;
    const toX = hop.toX, toY = hop.toY;
    S.game.lastHop = S.game.time;
    S.game.hop = null;
    if (inTutorial()) {
      const t = S.game.tutorial;
      t.moves.add(S.game.facing);
      t.practiceMoves++;
      const stage = t.stage;
      if (stage < TUT.suggestedMoves.length) {
        const point = TUTORIAL_ROUTE[stage];
        if (Math.round(hop.fromX) === point[0] && Math.round(hop.fromY) === point[1] &&
            S.game.facing === TUT.suggestedMoves[stage]) t.stage++;
      }
      t.blockedAt = null;
      t.gestureEpoch = S.game.time;
      S.game.x = toX;
      S.game.y = toY;
      if (toY === world.start) {
        t.phase = 'countdown';
        t.reachedAt = S.game.time;
        t.countdownAt = S.game.time;
        S.game.queued = null;
        S.showCountdownDigit(3);
        S.syncHud();
        return;
      }
      if (S.game.queued) {
        const direction = S.game.queued;
        S.game.queued = null;
        move(direction);
      }
      S.syncHud();
      return;
    }
    let nextX = toX;
    if (S.isWater(toY)) {
      const wr = S.terrainRow(toY).water;
      const support = waterSupport(wr, toX, S.game.time, WATER.tolerance);
      if (!support.hit) {
        S.game.x = toX; S.game.y = toY;
        finish('water');
        return;
      }
      nextX = toX - support.du;
      pressFloe(toY, support.i, nextX);
    }
    S.game.x = nextX;
    S.game.y = toY;
    // 双人赛：只把「已经稳稳落下的安全格」记为复活点。浮冰、马路、铁路都不是安全地带。
    if (S.versus.active && S.isSafe(toY)) S.game.checkpoint = {x: S.game.x, y: S.game.y};
    // V11.1：起步保护期（-2→-1→0）不开始计时/压力；第二次向前落到 y=0 才正式开始。
    if (!S.game.started && toY >= 0) {
      S.game.started = true;
      S.game.startedAt = S.game.time;
      S.game.line = toY;
      if (!S.game.demo && !S.versus.active) S.notify('正式计时开始！');
      S.syncHud();
    } else if (!S.game.started && !S.game.demo && hop.fromY !== toY) {
      S.hideNotice();
      S.syncHud();
    }
    updateRailTriggers();
    // 「正式计分从原 0 起」：保护期的 y=-2/-1/0 都不计分，第一次落到 y=1 才是第 1 步。
    const steps = Math.max(0, S.game.y);
    if (steps > S.game.farthest) {
      S.game.farthest = steps;
      if (!S.game.demo && !S.versus.active && S.game.farthest > S.best) {
        S.best = S.game.farthest;
        try { S.storage.setItem(recordKey, String(S.best)); } catch {}
      }
      S.updateScoreUi();
      // V13 历史最高线：踏到 priorBest 行时触发一次追平仪式；再上一步越过这条线才庆祝。
      // priorBest 在 start() 冻结，所以即使 best 被本局刷新，这里的线仍不会跟着往前跑。
      const record = S.game.record;
      if (record && record.priorBest > 0) {
        if (!record.tied && steps >= record.priorBest) {
          record.tied = true;
          record.tiedAt = S.game.time;
          S.playSound('record-line');
          S.notify('追平历史最佳 ' + record.priorBest + ' 步！再走一步刷新纪录');
          S.pulseRecordHud();
        }
        if (!record.broken && steps > record.priorBest) {
          record.broken = true;
          record.brokenAt = S.game.time;
          record.splitX = clamp(S.game.x, -RECORD_FX.lineHalfWidth, RECORD_FX.lineHalfWidth);
          S.showRecordCelebration();
        }
      }
    }
    if (S.game.queued) {
      const direction = S.game.queued;
      S.game.queued = null;
      move(direction);
    }
  }

  // ---- V10 自动试走 ----
  // 和玩家共用同一套 move/update/碰撞/时钟。V10 统一按「下一段」规划：
  // planChainCrossing 从当前安全格出发，既绕安全区障碍，也穿过前方可能紧接的
  // 公路/铁路/水路链，到达下一段安全区后落地，再由下一轮规划继续。
  function autoWalk() {
    if (S.game.hop || S.game.time + 1e-7 < S.game.nextMove) return;
    const y = Math.round(S.game.y);
    if (S.game.auto && S.game.auto.kind === 'advance') {
      const plan = S.game.auto;
      if (Math.round(S.game.y) >= plan.goalY) {
        S.game.auto = null;
      } else {
        const nowT = Math.round(S.game.time / DT);
        const action = plan.actions[plan.index];
        if (!action) S.game.auto = null;
        else if (nowT < action.at) { S.game.nextMove = action.at * DT; return; }
        else if (nowT === action.at) {
          plan.index++;
          move(action.action);
          S.game.nextMove = 0;
          return;
        } else { S.game.auto = null; S.game.nextMove = S.game.time + .05; return; }
      }
    }
    if (S.isHazard(y)) {
      // 理论上计划只停在安全行；万一需要从危险行脱身，先尝试向上一格。
      if (!blocked(S.game.x, S.game.y + 1)) move('up');
      S.game.nextMove = S.game.time + .05;
      return;
    }
    const startT = Math.round(S.game.time / DT);
    const goalY = S.autoGoalY(y);
    if (goalY <= y || goalY - y > 24) { S.game.nextMove = S.game.time + .2; return; }
    const planAt = alts => S.planChainCrossing(y, S.game.x, startT, Math.max(0, S.game.line - S.game.y),
      60000, 1800, {alts});
    let result = planAt(1);
    // V10.1：取消浮冰越界容错后，有的落点（如 seed 4 的 y=184）只剩「先横移、再借道路横移绕开
    // 下一块安全区的障碍」这一条分支。先用便宜的 alts:1，找不到路时再用 alts:4 复查，
    // 避免把存在可行路线的局面误判成无路（只影响自动试走，不是玩家玩法）。
    if (!result.actions) result = planAt(4);
    if (result.actions && result.actions.length) {
      S.game.auto = {kind: 'advance', goalY, actions: result.actions, index: 0};
      // 计划里的第一步可能就是这个决策帧，必须当帧执行，不能等下一帧。
      const first = S.game.auto.actions[0];
      if (first.at === startT) {
        S.game.auto.index = 1;
        move(first.action);
        S.game.nextMove = 0;
      } else S.game.nextMove = first.at * DT;
    } else {
      S.game.nextMove = S.game.time + .15;
    }
  }

  const FAILURE_TEXT = {
    traffic: {title: '被来车撞到了', cause: '横穿马路时没有避开车辆。看准整段空隙再前进。'},
    train: {title: '被火车撞到了', cause: '听到汽笛，尽快离开轨道。还没上轨道，就等车尾通过再走。'},
    water: {title: '踩空掉进了水里', cause: '脚底圆环中心要落在浮冰内，冰缘外没有落脚点。等冰块靠近再跳过去。'},
    carried: {title: '被湍急水流冲走了！', cause: '河流两侧是湍急水流，浮冰漂到边界会被瞬间冲出屏幕。要提前跳到下一行。'},
    pace: {title: '超时，被小羊撞飞了！', cause: '向前跳到新的一行，就能重新获得 6.1 秒。横移和后退不会续时。'}
  };

  // V11.2：把玩家记到撞到的那辆车的槽位上，并判「车头」还是「侧面」。
  // 侧面 → 扁平地贴在车身侧面随车带走；车头 → 原地拍扁在地板上，不随车移动。
  function stickToTraffic() {
    const y = Math.round(S.game.y);
    const hit = S.trafficCollision(S.game.x, y, S.game.time);
    if (!hit) return false;
    const half = S.cars[hit.kind].length / 2;
    const along = (S.game.x - hit.center) * hit.lane.dir;
    const mode = along > half - TRAFFIC_FX.frontZone ? 'front' : 'side';
    const offset = S.game.x - hit.center;
    S.game.stuck = {type: 'car', mode, y, slot: hit.slot, kind: hit.kind, dir: hit.lane.dir,
      sAtHit: hit.s, copies: hit.copies, offset, hitTime: S.game.time, done: false,
      passed: false, clearAt: null};
    S.game.hop = null;
    S.game.y = y;
    return true;
  }
  function stickToTrain() {
    const y = Math.round(S.game.y);
    const info = S.terrainRow(y);
    const ph = railPhase(info.rail, S.game.time);
    if (ph.phase !== 'train') return false;
    // 黏到最靠外的「一节车厢」的中心以内（半长 − 节距/2 = 9.6），车头在行进最前端，
    // 玩家不会落在 21.6 格车体轮廓之外的前端尖角上。
    const grip = Math.max(0, RAIL.length / 2 - RAIL.carStep / 2);
    const offset = clamp(S.game.x - ph.center, -grip, grip);
    S.game.stuck = {type: 'train', y, rail: info.rail, cycle: ph.cycle, dir: ph.cycle.dir,
      offset, hitTime: S.game.time, done: false};
    S.game.hop = null;
    S.game.y = y;
    S.game.x = ph.center + offset;
    return true;
  }

  // ---- V11 教学与结算动画的纯规则 / 时间轴辅助 ----
  const TUTORIAL_LABELS = {up: '向上滑动', down: '向下滑动，退一格', left: '向左滑动，绕过花坛', right: '向右滑动，绕过绿篱'};
  function tutorialGuidance() {
    const t = S.game.tutorial;
    if (!t || t.phase !== 'practice') return null;
    // 跳步途中仍按起跳前所在格算（与预览页 state.x/state.y 只在落地时改一致）。
    const sx = Math.round(S.game.hop ? S.game.hop.fromX : S.game.x);
    const sy = Math.round(S.game.hop ? S.game.hop.fromY : S.game.y);
    if (sy === world.start) return null;
    const seen = new Set([sx + ',' + sy]);
    const queue = [[sx, sy, null]];
    for (let q = 0; q < queue.length; q++) {
      const [cx, cy, first] = queue[q];
      if (cy === world.start) return first;
      for (const direction of ['up', 'down', 'left', 'right']) {
        const nx = cx + vectors[direction][0], ny = cy + vectors[direction][1];
        if (ny < TUTORIAL_TOP || ny > world.start || Math.abs(nx) > 4) continue;
        if (tutorialObstacleAt(nx, ny)) continue;
        const key = nx + ',' + ny;
        if (seen.has(key)) continue;
        seen.add(key);
        queue.push([nx, ny, first === null ? direction : first]);
      }
    }
    return null;
  }

  // 到路口后：3、2、1 共 2 秒（每字约 667ms）。期间背景车流照走，玩家与计时都停住。
  function updateTutorialCountdown() {
    const t = S.game.tutorial;
    // 用整帧计数，避免时间累加误差让 240 帧的倒数多等一帧。
    const ticks = Math.round((S.game.time - t.reachedAt) / DT);
    const totalTicks = Math.round(TUT.countdownMs / (1000 * DT));
    if (ticks < totalTicks) {
      const digit = 3 - Math.floor(ticks * 3 / totalTicks);
      if (String(digit) !== S.countdownShown) S.showCountdownDigit(digit);
      return;
    }
    t.phase = 'done';
    S.game.line = S.game.y;
    S.tutorialDone = true;
    try { S.storage.setItem(tutorialKey, 'done'); } catch {}
    S.hideCountdown();
    S.hideTutorialStatus();
    S.notify('准备好了！向前走两格开始计时');
    S.syncHud();
  }

  function beginPaceShot() {
    if (!S.view.baseUnit) return;
    const z = PACE_V11_3.zoom;
    const U = S.view.baseUnit * z;
    // 屏幕 x 方程是 anchorX + U*(dx*c - dy*s) = 目标 x（A 不再除 c，免得把投影后反向偏移带错）。
    const a = (S.view.width * PACE_V11_3.targetScreenX - S.view.anchorX) / U;
    const b = (S.view.anchorY - S.view.height * PACE_V11_3.targetScreenY) / (U * S.view.rise);
    const dx = a * S.view.c + b * S.view.s;
    const dy = -a * S.view.s + b * S.view.c;
    S.game.paceShot = {fromX: S.camera.x, fromY: S.camera.y, toX: S.game.x - dx, toY: S.game.y - dy};
  }
  function applyPaceShot(elapsed) {
    const shot = S.game.paceShot;
    if (!shot || !S.view.baseUnit) return;
    // V11.3：超时后先停在“小理刚出画”的画面 240ms，再转镜头去追小羊。
    const k = smooth(clamp((elapsed - PACE_V11_3.turnDelayMs) / PACE_V11_3.cameraMs, 0, 1));
    S.camera.x = shot.fromX + (shot.toX - shot.fromX) * k;
    S.camera.y = shot.fromY + (shot.toY - shot.fromY) * k;
    const z = 1 + (PACE_V11_3.zoom - 1) * k;
    S.view.unit = S.view.baseUnit * z;
    S.view.rowHeight = S.view.baseRowHeight * z;
    // V11.2 慢镜头：撞上那一刻开始画面震动，520ms 内衰减。每次从 shot 基准重新加偏移。
    const hit = elapsed - PACE_V11_3.contactMs;
    if (hit >= 0 && hit < PACE_V11_3.shakeMs) {
      const fall = Math.pow(1 - hit / PACE_V11_3.shakeMs, 1.7);
      const amp = PACE_V11_3.shakePx * fall;
      S.camera.x += (Math.sin(hit * .092) * .65 + Math.sin(hit * .23) * .35) * amp / (S.view.unit * S.view.c);
      S.camera.y += (Math.cos(hit * .117) * .6 + Math.sin(hit * .197) * .4) * amp * .8 / (S.view.unit * S.view.rise * S.view.c);
    }
  }

  // V12：记录急流带走的是哪一块浮冰、离玩家中心多远；演出期间浮冰与玩家一起被加速甩出。
  function beginRapidsSweep() {
    const y = Math.round(S.game.y);
    const row = S.terrainRow(y);
    if (!row || row.type !== 'water') return null;
    const w = row.water;
    const support = waterSupport(w, S.game.x, S.game.time, 0);
    const index = support.hit ? support.i : 0;
    const floe = w.floes[index] || w.floes[0];
    if (!floe) return null;
    const center = waterFloeCenterNear(w, index, S.game.time, S.game.x);
    S.game.sweep = {y, floeIndex: index, len: floe.len, offsetX: center - S.game.x,
      side: S.game.x >= 0 ? 1 : -1, startX: S.game.x, hitTime: S.game.time};
    return S.game.sweep;
  }

  function finish(reason) {
    S.game.failure = reason;
    S.game.ended = true;
    S.game.endTime = S.game.time;
    S.game.queued = null;
    S.game.hop = null;
    S.game.stuck = null;
    S.game.resultShown = false;
    S.game.failureSoundPlayed = false;
    S.game.paceShot = null;
    S.game.shake = null;
    S.hideNotice();
    if (reason === 'traffic') stickToTraffic();
    else if (reason === 'train') stickToTrain();
    else if (reason === 'pace') beginPaceShot();
    else if (reason === 'carried') beginRapidsSweep();
    // V11：finish 只触发动作时间轴；resultMs 之后 updateAftermath 再露出结算面板。
    S.syncHud();
  }

  // V11.2：撞车结算时机。侧面 470ms 后露；车头等车从身上开过去（车尾离身）+170ms 才露。
  function trafficResultMs() {
    const stuck = S.game.stuck;
    if (S.game.failure !== 'traffic' || !stuck) return FAILURE_MOTION.traffic.resultMs;
    if (stuck.mode === 'side') return TRAFFIC_FX.sideResultMs;
    return stuck.passed ? (stuck.clearAt - S.game.endTime) * 1000 + TRAFFIC_FX.frontSettleMs : Infinity;
  }
  // 结算后仍在跑的那部分：时钟照走，被撞的玩家跟着肇事车/火车一起被带走（黏连）。
  // V11：动作计时 = (game.time - game.endTime) × 1000，与场景同一时钟，暂停即冻结。
  function updateAftermath(dt) {
    S.game.time += dt;
    const elapsed = (S.game.time - S.game.endTime) * 1000;
    const spec = FAILURE_MOTION[S.game.failure];
    if (S.game.failure === 'pace') applyPaceShot(elapsed);
    // 车头撞击：小理一直趴在原地；等这辆车的车尾完全越过小理，才允许结算露出。
    if (S.game.stuck && S.game.stuck.type === 'car' && S.game.stuck.mode === 'front' && !S.game.stuck.passed) {
      const lane = S.getRow(S.game.stuck.y).lane;
      const now = S.laneAt(lane, S.game.time)[S.game.stuck.slot];
      const center = now > -1e8 ? S.laneX(lane, now) : null;
      if (center === null || Math.abs(S.game.x - center) >= S.cars[S.game.stuck.kind].length / 2 + .07) {
        S.game.stuck.passed = true;
        S.game.stuck.clearAt = S.game.time;
      }
    }
    if (spec) {
      if (spec.sound && !S.game.failureSoundPlayed && elapsed >= spec.sound.atMs) {
        S.game.failureSoundPlayed = true;
        S.playSound(spec.sound.key);
        // V15：撞车声触发的同一帧开始 150ms 的轻震（5px 左右，快速衰减）。
        // 存在当前 actor 上：双人分屏时只有被撞那半屏的 drawScene 会读到它。
        if (S.game.failure === 'traffic') S.game.shake = {start: S.game.time, durationMs: 150, amplitudePx: 5};
        if (S.game.failure === 'carried') S.duckBgm(1050); // 急流卷走时把循环 BGM 暂降约 4 dB，随 1.05s 水声收尾
      }
      const resultAt = S.game.failure === 'traffic' ? trafficResultMs() : spec.resultMs;
      if (!S.game.resultShown && elapsed >= resultAt) {
        S.game.resultShown = true;
        if (!S.versus.active) S.showPanel('result');
      }
    }
    // V11.2：慢镜头里羊先叫一声（入画），撞上时再来一记重撞击声。
    if (S.game.failure === 'pace') {
      for (const cue of PACE_SOUNDS) {
        if (S.game.extraSounds.has(cue.key) || elapsed < cue.atMs) continue;
        S.game.extraSounds.add(cue.key);
        S.playSound(cue.key);
        if (cue.duckMs) S.duckBgm(cue.duckMs);
      }
    }
    if (S.game.failure === 'carried' && S.game.sweep) {
      // V12：浮冰带着玩家被边界急流加速甩出屏幕（位移只影响演出，不再读行水的匀速漂移）。
      const t = clamp(S.game.time - S.game.endTime, 0, RAPIDS.durationMs / 1000);
      S.game.x = S.game.sweep.startX + S.game.sweep.side *
        (RAPIDS.launchSpeed * t + .5 * RAPIDS.accel * t * t);
    }
    const stuck = S.game.stuck;
    if (!stuck || stuck.done) return;
    if (stuck.type === 'car') {
      if (stuck.mode === 'front') return; // 扁扁的小理一直留在地板上，不跟车走
      const lane = S.getRow(stuck.y).lane;
      const now = S.laneAt(lane, S.game.time)[stuck.slot];
      if (!(now > -1e8) || now < stuck.sAtHit - 1e-4) { stuck.done = true; return; }
      S.game.x = S.laneX(lane, now) + stuck.copies * lane.length + stuck.offset;
      S.game.y = stuck.y;
    } else if (stuck.type === 'train') {
      const ph = railPhase(stuck.rail, S.game.time);
      if (ph.phase !== 'train' || ph.cycle !== stuck.cycle) { stuck.done = true; return; }
      S.game.x = ph.center + stuck.offset;
      S.game.y = stuck.y;
    }
  }
  function update(dt) {
    // 暂停面板 / 镜头对照：彻底冻结（时间、车辆、浮冰、警灯都不走）。
    if (S.panel === 'pausePanel' || S.panel === 'inspector' || S.panel === 'exitConfirm') return;
    stepFloeMoods(dt);
    if (S.game.ended) { updateAftermath(dt); return; }
    S.game.time += dt;
    if (S.game.tutorial && S.game.tutorial.phase === 'countdown') {
      updateTutorialCountdown();
      if (S.game.tutorial.phase !== 'done') {
        S.game.line = S.game.y;
        S.camera.x += (S.game.x * .78 - S.camera.x) * (1 - Math.exp(-dt / .12));
        S.camera.y += (S.game.line - S.camera.y) * (1 - Math.exp(-dt / .105));
        return;
      }
    }
    // V10.2：还没开始也照样走时钟——车流、浮冰正常运动；
    // V11.1：正式开始前先站在 -2 的保护起跑区（-2/-1/0），可以滑/点/键盘移动，不扣停留；
    // 落到 y=0 时 land() 置 started=true，从那一格开始计 6.1 秒与正式步数。
    // 站在冰块上：本帧开始没有在跳，就先随冰漂一帧。跳起后不再随冰漂。
    if (!S.game.hop) {
      const riding = S.terrainRow(Math.round(S.game.y));
      if (riding && riding.type === 'water') {
        // V15：石礁固定不漂移；浮冰在正常区仍原速，急流带按约 4× 平滑加速（waterDriftX）。
        // 修订：浮冰漂到石礁边界时由石礁接住（waterSupport 优先 rock），要释放原浮冰的“站人”状态。
        const w = riding.water;
        const preSupport = waterSupport(w, S.game.x, S.game.time, 0);
        S.game.x = waterDriftX(w, S.game.x, dt);
        if (Math.abs(S.game.x) > world.edge + .5) return finish('carried');
        const support = waterSupport(w, S.game.x, S.game.time, 0);
        // V10.1：站在浮冰上的每一帧也核对落脚中心是否仍在冰面内；不再允许半个身子探出冰缘还站着。
        if (!support.hit) return finish('water');
        if (support.rock && preSupport.hit && !preSupport.rock) releaseFloe(Math.round(S.game.y), preSupport.i);
      }
    }
    if (S.game.demo) autoWalk();
    const hop = S.game.hop;
    if (hop) {
      hop.progress = Math.min(1, hop.progress + dt / world.step);
      S.game.x = hop.fromX + (hop.toX - hop.fromX) * hop.progress;
      S.game.y = hop.fromY + (hop.toY - hop.fromY) * hop.progress;
    }
    const row = Math.round(S.game.y);
    if (Math.abs(S.game.y - row) < .38) {
      if (S.isRoad(row) && S.trafficAt(S.game.x, row, S.game.time)) return finish('traffic');
      if (S.isRail(row)) {
        const info = S.terrainRow(row);
        if (railHits(info.rail, S.game.x, S.game.time)) return finish('train');
      }
    }
    if (hop && hop.progress === 1) {
      land();
      if (S.game.ended) return;
    }
    if (!S.game.started || S.game.startedAt === S.game.time) {
      // 教学、倒数、起步保护期：镜头线贴着玩家走，不跑停留惩罚。
      S.game.line = S.game.y;
    } else if (S.versus.active) {
      // 双人限时赛用整局 60 秒计时，不再叠加单人的 6.1 秒停留惩罚。
      S.game.line = S.game.y;
    } else {
      // Forward movement can outrun the line. Side steps and retreats cannot reset it.
      S.game.line = Math.max(S.game.y, S.game.line + dt * pace.limit / pace.seconds);
    }
    S.camera.x += (S.game.x * .78 - S.camera.x) * (1 - Math.exp(-dt / .12));
    // V11.3：看画面的镜头 = 玩家 + 放大后的提前量（压力线本身仍是原来的 2 格 / 6.1 秒）。
    if (S.versus.active) {
      // 双人赛各自独立镜头，只跟自己的角色，不借用另一名玩家的推进。
      S.camera.y += (S.game.y - S.camera.y) * (1 - Math.exp(-dt / .105));
    } else {
      S.camera.y += (S.game.y + paceViewLead() - S.camera.y) * (1 - Math.exp(-dt / .105));
      if (S.game.started && S.game.line - S.game.y >= pace.limit - 1e-9) finish('pace');
    }
  }

  // 落地时只检查正前方最近一道铁路：只读 terrain，做触发标记（状态改动只在 updateRailTriggers 里）。
  function updateRailTriggers() {
    if (!S.game || !S.game.started || S.game.ended || !S.terrain) return 0;
    const rail = nextRailInReach(S.game.y, S.terrainRow);
    return rail && armRail(rail, S.game.time) ? 1 : 0;
  }
  function resetRailRoundState() { railRules.resetRailRoundState(S.terrain); }

  Object.assign(S, {
    VERSUS, TUTORIAL_SHIFT, TUTORIAL_TOP, TUTORIAL_ROWS, TUTORIAL_ROUTE, TUTORIAL_LABELS, FAILURE_TEXT,
    TUT, FAILURE_MOTION, motion,
    tutorialObstaclesAt, tutorialObstacleAt, tutorialGuidance, inTutorial,
    floeMood, pressFloe, releaseFloe, stepFloeMoods,
    clearVersusSession, newVersusActor, withActorState, startVersusRound, endVersusRound,
    respawnVersusActor, updateVersusTick,
    paceExitLead, paceViewLead, secondsLeft,
    start, blocked, move, land, autoWalk, stickToTraffic, stickToTrain, beginPaceShot, applyPaceShot,
    beginRapidsSweep, finish, trafficResultMs, updateAftermath, update, updateTutorialCountdown,
    updateRailTriggers, resetRailRoundState
  });
}

module.exports = { installRuntime, versusDefaults };
  };
  __modules["core/motion-patch.js"] = function (module, exports, __require) {
'use strict';
// 运行期对动作数据的覆写（V11.2 倒数时长、V11.3 超时小羊、V12/V13 失败演出与落水时间轴）。
// 原始 motion.json 不改；这些常量都来自对应玩法版本，集中放在这里，渲染/运行状态只读结果。
const { PACE_V11_3, PACE_SOUNDS } = __require("core/constants.js");
const { RAPIDS, WATER_FX } = __require("core/water.js");

function applyMotionPatches(motionPack) {
  const motion = motionPack.motion;
  const TUT = motion.tutorial;
  const FAILURE_MOTION = motion.failures;
  TUT.countdownMs = 2000;
  // ---- V11.3（g-group#505）超时小羊：先让小理被上移的镜头推出画，再把镜头转回小羊冲撞 ----
  // 停步时镜头比压力线更快（见 PACE_CAMERA）：6.1 秒时限不变，到点时小理刚好完全出画。
  // 超时后 0–240ms 先定格在这张“刚出画”的画面（秒表音 0ms、秒表视觉 0–198ms 照旧）；
  // 240–580ms 镜头转回去追小羊；430ms 羊叫、羊入画；830ms 撞上 → 暖白闪光 + 震动 + 冲击波；
  // 慢镜到 1370ms；1370ms 起小理 230° 旋转甩出，2050ms 前完全出画；2130ms 才露大标题结算，
  // 2180ms 收尾。羊鼻、星花和冲击波对齐小理左侧身体，坐标相对小理脚点。
  {
    const pace = FAILURE_MOTION.pace;
    const pose = pace.pose;
    const originalEnd = pose[pose.length - 1][0] || 345;
    pace.pose = pose.map(row => [Math.round(row[0] * PACE_V11_3.contactMs / originalEnd), ...row.slice(1)]);
    pace.durationMs = PACE_V11_3.durationMs;
    pace.resultMs = PACE_V11_3.resultMs;
    const sheet = motion.actors.sheepRush;
    const ratio = sheet.screenWidthCells * PACE_V11_3.sheepScale / sheet.framesPx[sheet.contactFrameIndex][2];
    const { hitX, hitY, contactMs, holdEndMs } = PACE_V11_3;
    pace.rush.sheepFootOffsetCells = [
      hitX - (sheet.contactPx[0] - sheet.anchorPx[0]) * ratio,
      hitY - (sheet.contactPx[1] - sheet.anchorPx[1]) * ratio
    ];
    // 撞上时短促挤压，再慢慢离地，接续抛物线，避免半秒静帧。
    pace.pose.push([contactMs + 75, .055, -.015, .86, 1.095, 10, 1],
      [holdEndMs, .19, -.095, 1, 1, 20, 1]);
    pace.effects.push({ frame: 'impact-pop', layer: 'above', offsetCells: [hitX, hitY],
      scale: [.42, .84], startMs: contactMs, endMs: contactMs + 330 });
    pace.rush.playerSpinDegrees = PACE_V11_3.spinDegrees;
    pace.rush.playerApexCells = PACE_V11_3.apexCells;
    Object.assign(pace.rush, { startMs: PACE_V11_3.enterMs, contactMs: PACE_V11_3.contactMs,
      holdEndMs: PACE_V11_3.holdEndMs, flyStartMs: PACE_V11_3.holdEndMs,
      sheepExitMs: PACE_V11_3.sheepExitMs, playerExitMs: PACE_V11_3.playerExitMs });
  }
  // V12（g-group#541 第 3 条）：浮冰带人沿出流方向极速冲出屏幕。
  Object.assign(FAILURE_MOTION.carried, { resultMs: RAPIDS.resultMs, durationMs: RAPIDS.durationMs,
    sound: { key: 'rapids-sweep', atMs: 0 } });
  // V13（g-group#573 第 3 条）：落水动画按游戏美术交付的 18 帧水花序列重做（见 assets/暖阳玩具镇-玩法反馈/接入说明）。
  Object.assign(FAILURE_MOTION.water, {
    resultMs: WATER_FX.resultMs, durationMs: WATER_FX.durationMs,
    sound: { key: 'water-splash', atMs: WATER_FX.soundMs },
    pose: WATER_FX.pose, effects: []
  });
  return motionPack;
}

module.exports = { applyMotionPatches, PACE_SOUNDS };
  };
  __modules["core/index.js"] = function (module, exports, __require) {
'use strict';
// 纯逻辑入口（无 DOM / 无渲染 / 无音频）：把各玩法域与运行状态机装到同一个 S 上。
// 浏览器由 src/game.js 调用；Node 测试也可以只 require 这个文件，得到同一套规则。
const constants = __require("core/constants.js");
const water = __require("core/water.js");
const rail = __require("core/rail.js");
const rng = __require("core/rng.js");
const util = __require("core/util.js");
const terrain = __require("core/terrain.js");
const traffic = __require("core/traffic.js");
const planner = __require("core/planner.js");
const runtime = __require("core/runtime.js");
const motionPatch = __require("core/motion-patch.js");

class MemoryStorage {
  constructor(initial = {}) { this._map = new Map(Object.entries(initial)); }
  getItem(k) { return this._map.has(k) ? this._map.get(k) : null; }
  setItem(k, v) { this._map.set(k, String(v)); }
  removeItem(k) { this._map.delete(k); }
}
const memoryStorage = new MemoryStorage();

function defaultStorage() {
  try { if (typeof localStorage !== 'undefined' && localStorage) return localStorage; } catch {}
  return memoryStorage;
}

// 核心在无界面环境里也会调用这些回调（由 audio/ui 在浏览器里安装）；默认空实现方便 Node 单测。
const HOOKS = ['showPanel', 'syncHud', 'setVersusModeUi', 'notify', 'resetRoundAudio', 'duckBgm',
  'hideRecordCelebration', 'hideRecordMarker', 'pulseRecordHud', 'showRecordCelebration', 'playSound',
  'showCountdownDigit', 'hideCountdown', 'hideTutorialStatus', 'fadeOutPolice', 'ensureDeferredGameAssets',
  'clearVersusUi', 'hideRoundStartScreens', 'clearRecordPop', 'updateScoreUi', 'hideNotice'];

function createCore({ motionPack, storage } = {}) {
  if (!motionPack) throw new Error('createCore 需要 motionPack（window.__LIROAD_MOTION__）');
  const store = storage || defaultStorage();
  motionPatch.applyMotionPatches(motionPack);
  let best = 0, tutorialDone = false;
  try { best = Math.max(0, Number(store.getItem(constants.recordKey)) || 0); } catch {}
  try { tutorialDone = store.getItem(constants.tutorialKey) === 'done'; } catch {}
  const cameras = [{ x: 0, y: 0 }, { x: 0, y: 0 }];
  const S = {
    storage: store,
    motion: motionPack.motion, audioPack: motionPack.audio,
    config: { pitch: 53, zoom: 1, oblique: true, grid: false, input: 'gesture' },
    best, tutorialDone,
    runSeed: 0, terrain: null, obstacleCursor: 0, obstacleStats: null, rowCache: null,
    cameras, camera: cameras[0], game: null,
    versus: runtime.versusDefaults(),
    panel: '', titleOpen: true, transition: null, countdownShown: '', recordMarkerPrior: -1,
    accumulator: 0, lastFrame: null,
    wipeSvg: null, wipeLoadPromise: null, startPreparing: false,
    view: { baseUnit: 0 }, art: { sprites: {} }, sprites: new Map(), sceneTime: 0, dirty: true, uiScale: 1,
    ...constants
  };
  for (const name of HOOKS) if (!S[name]) S[name] = () => {};
  Object.assign(S, water, rail, rng, util);

  terrain.installTerrain(S);
  // 规划器用一参数版本（内部从 S 取 terrainRow）。
  S.nextRailInReach = y => rail.nextRailInReach(y, S.terrainRow);
  traffic.installTraffic(S);
  planner.installPlanner(S);
  runtime.installRuntime(S, motionPack);

  // 诊断/测试用：44-<seed36> 同图复现（界面不提供地图码入口）。
  S.loadMap = code => {
    if (typeof code !== 'string') return false;
    const match = /^44-([0-9A-Za-z]+)$/.exec(code.trim());
    if (!match || match[1].charAt(0) === '0') return false;
    const seed = parseInt(match[1], 36);
    if (!Number.isFinite(seed) || seed < 1 || seed > 4294967295) return false;
    S.buildTerrain(seed);
    S.start(false, true);
    return true;
  };
  return S;
}

module.exports = { createCore, defaultStorage, MemoryStorage, memoryStorage, HOOKS, motionPatch };
  };
  __modules["render/canvas.js"] = function (module, exports, __require) {
﻿'use strict';
// 唯一的主画布与 2D 上下文（渲染层共用）。
const canvas = document.getElementById('scene');
const ctx = canvas.getContext('2d', {alpha: false});
ctx.imageSmoothingQuality = 'high';
module.exports = { canvas, ctx };
  };
  __modules["dom.js"] = function (module, exports, __require) {
﻿'use strict';
// 最小的 DOM 取元素助手；渲染 / 界面 / 音频的 DOM 访问都从这里拿。
const $ = id => document.getElementById(id);
module.exports = { $ };
  };
  __modules["render/view.js"] = function (module, exports, __require) {
'use strict';
// 渲染 · 视口/投影：configureView / setProjection / screen / resize。
const { canvas } = __require("render/canvas.js");
const { clamp, radians, sampleKeys } = __require("core/util.js");
const { $ } = __require("dom.js");

function installView(S) {
  S.singleView = {}; S.versusViews = [{}, {}]; S.view = S.singleView;
  S.screenWidth = 1; S.screenHeight = 1; S.screenDpr = 1; S.uiScale = 1;
  const { motion } = S;

  function subject() { return S.game; }
// 视口与投影：单屏 / 双人左右半屏，各自的镜头与屏幕映射。
function withVersusView(index, fn) {
  const prev = S.view;
  S.view = S.versusViews[index];
  try { return fn(); }
  finally { S.view = prev; }
}
// V11 每局开场 680 ms：镜头先向前多带一点，再平滑收回；角色同时做压缩—弹起的落位动作。
function introActive() {
  return !!(S.game && !S.game.ended && S.game.time * 1000 < S.motion.intro.durationMs);
}
function introLeadCells() {
  return introActive() ? sampleKeys(S.motion.intro.cameraLeadCells, S.game.time * 1000)[0] || 0 : 0;
}
function viewpoint() {
  if (introActive()) {
    const lead = introLeadCells();
    if (lead) return {x: S.camera.x, y: S.camera.y + lead};
  }
  return S.camera;
}
function configureView(target, width, height, dpr, offsetX, dual) { const config = S.config;
  const elevation = radians(S.config.pitch);
  const yaw = radians(S.config.oblique ? 12 : 0);
  target.width = width;
  target.height = height;
  target.dpr = dpr;
  target.offsetX = offsetX;
  target.c = Math.cos(yaw);
  target.s = Math.sin(yaw);
  target.rise = Math.sin(elevation);
  target.lift = Math.cos(elevation);
  const landscape = width > height;
  const scale = dual
    ? Math.min(height / 7.7, width / 9.6)
    : Math.min(height / 7.7, width / (landscape ? 13.9 : 10.6));
  target.unit = scale * S.config.zoom;
  target.baseUnit = target.unit;
  target.anchorX = width * (dual ? .5 : (S.config.oblique ? .535 : .5));
  if (dual) target.anchorY = height * .722;
  else anchorHeight(target);
  const resolution = 32 * Math.ceil(clamp(scale * target.dpr * 1.45, 120, 224) / 32);
  const key = [S.config.pitch, S.config.oblique, resolution].join('-');
  if (target.key !== key) {
    S.sprites.clear();
    target.key = key;
    target.resolution = resolution;
  }
  target.rowHeight = target.unit * target.c * target.rise;
  target.baseRowHeight = target.rowHeight;
  return target;
}

function setProjection() {
  configureView(S.singleView, S.screenWidth, S.screenHeight, S.screenDpr, 0, false);
  configureView(S.versusViews[0], S.screenWidth / 2, S.screenHeight, S.screenDpr, 0, true);
  configureView(S.versusViews[1], S.screenWidth / 2, S.screenHeight, S.screenDpr, S.screenWidth / 2, true);
  $('angleNote').textContent = {41:'低机位', 53:'均衡', 65:'高俯视'}[S.config.pitch];
  $('scaleNote').textContent = Math.round(S.config.zoom * 100) + '%';
  updateMeasurement();
}
function placeInspector() {
  if (S.panel !== 'inspector') return;
  // Dock on the other side if the widest view of the hat would meet the panel.
  // Calculate once when opening so that the controls don't jump during comparison.
  const actor = subject();
  const x = screen(actor.x, actor.y).x;
  const safeRadius = S.view.unit / S.config.zoom * 1.03;
  const available = S.view.width - $('inspector').offsetWidth - 28;
  $('overlay').classList.toggle('dockLeft', x > S.view.width / 2 && x + safeRadius > available);
}
function screen(x, y, z = 0) {
  const eye = viewpoint();
  const dx = x - eye.x, dy = y - eye.y;
  return {
    x: S.view.anchorX + S.view.unit * (dx * S.view.c - dy * S.view.s),
    y: S.view.anchorY - S.view.unit * ((dx * S.view.s + dy * S.view.c) * S.view.rise + z * S.view.lift)
  };
}
function updateMeasurement() {
  if (!S.game) return;
  const actor = subject();
  const feet = screen(actor.x, actor.y);
  const ahead = Math.min(feet.y / S.view.rowHeight, feet.x / (S.view.unit * S.view.s));
  $('measurement').textContent = '正前方 ' + ahead.toFixed(1) + ' 格  ·  行距 ' + Math.round(S.view.rowHeight) + ' px';
}
// The touch buttons need room below the feet throughout the final warning.
function anchorHeight(target = S.view) {
  const button = clamp(Math.min(target.width,target.height) * .074, 45, 74);
  const extra = S.config.input === 'buttons' && S.game && !S.game.demo
    ? Math.max(0, button + 18 - target.height * .022) : 0;
  target.anchorY = target.height * (target.width > target.height ? .722 : .69) - extra;
}
function resize() {
  const bounds = canvas.getBoundingClientRect();
  S.screenWidth = Math.max(1, bounds.width);
  S.screenHeight = Math.max(1, bounds.height);
  S.screenDpr = Math.min(window.devicePixelRatio || 1, 2, 2400 / Math.max(S.screenWidth, S.screenHeight));
  canvas.width = Math.round(S.screenWidth * S.screenDpr);
  canvas.height = Math.round(S.screenHeight * S.screenDpr);
  updateUiScale(S.screenWidth, S.screenHeight);
  setProjection();
  placeInspector();
  S.layoutTitle();
  S.dirty = true;
}
// V12 车机三档（#554）：1920×1080 为设计基准，更高的 3K/6K 屏不只放大画布，UI 也按同一比例
// 放大（--ui-scale 1–2.2）；手机/低分辨率保持 1，不缩小。6144×1728 与 3072×1728 →1.6；2880×1620→1.5。

function updateUiScale(width, height) {
  S.uiScale = clamp(Math.min(width / 1920, height / 1080), 1, 2.2);
  document.documentElement.style.setProperty('--ui-scale', String(+S.uiScale.toFixed(4)));
  return S.uiScale;
}
function modelPoint(x, y, z) {
  const front = -(x * S.view.s + y * S.view.c);
  return {
    x: x * S.view.c - y * S.view.s,
    y: front * S.view.rise - z * S.view.lift,
    depth: front * S.view.lift + z * S.view.rise
  };
}
function faceColor(color, strength) {
  const tint = parseInt(color.slice(1), 16);
  const red = Math.round((tint >> 16) * strength);
  const green = Math.round(((tint >> 8) & 255) * strength);
  const blue = Math.round((tint & 255) * (.66 * strength + .34));
  return (255 << 24) | (blue << 16) | (green << 8) | red;
}

  Object.assign(S, { withVersusView, introActive, introLeadCells, viewpoint, configureView, setProjection,
    placeInspector, screen, updateMeasurement, anchorHeight, resize, updateUiScale, subject,
    modelPoint, faceColor }); // V15.1：矢量兜底 drawModel/bakeModel 也需要这两个投影函数在 S 上
}

module.exports = { installView };
  };
  __modules["render/assets.js"] = function (module, exports, __require) {
'use strict';
// 美术资源加载 + 像素图标：标题/场景图片分批加载（核心 52 件齐了可开局），贴图按需烘成 4×4 格 patch。
// 状态挂在 S.art* 上，渲染/诊断直接读取；本模块会创建 Image 对象，只在浏览器加载。
const { $ } = __require("dom.js");
const { ctx } = __require("render/canvas.js");

function installAssets(S) {
  S.art = window.__LIROAD_ART__;
  if (!S.art) throw new Error('缺少美术数据 assets/data/art.*.js');
  S.artImages = new Map(); S.artPatches = new Map(); S.artFailures = new Set(); S.artMode = 'loading';
  S.artEntries = []; S.artState = new Map(); S.loadLog = []; S.loadOrder = 0;
  S.audioLoadLogged = new Set(); S.artLoadPromise = null; S.dirty = true;
  if (S.startPreparing === undefined) S.startPreparing = false;
  const motion = S.motion;

  const icons = {
    camera: [
      '.....#######....','....#########...','.##############.','################',
      '#######...######','#####.......##oo','#####..###..####','####..#####..###',
      '####..#####..###','####..#####..###','#####..###..####','#####.......####',
      '#######...######','.##############.'
    ],
    cup: [
      '...##########...','...#yyyyyyyo#...','####ywwyyyyo####','#yy#ywyyyyyo#yy#',
      '#y.#yyyyyyyo#.y#','#y.#yyyyyyyo#.y#','#yy#yyyyyyyo#yy#','.###oyyyyyyo###.',
      '...##oyyyyo##...','....##oooo##....','.....##oo##.....','......#yo#......',
      '....###yo###....','....#yyyyyo#....','...##########...','...#oooooooo#...'
    ],
    pause: Array(12).fill('..#####..#####..'),
    expand: [
      '######....######','######....######','##............##','##............##',
      '##............##','##............##','................','................',
      '................','................','##............##','##............##',
      '##............##','##............##','######....######','######....######'
    ],
    hand: [
      '...yy.yyy.yy....','....y.....y.....','..y...www...y...','......www.......',
      '......www.......','......www.......','......wwwwww....','......wwwwwwww..',
      '..www.wwwwwwwww.','...wwwwwwwwwwww.','....wwwwwwwwwww.','.....wwwwwwwwww.',
      '......wwwwwwww..','......wwwwwwww..','.......wwwwww...','.......wwwwww...'
    ],
    move: [
      '.......yy.......','......yyyy......','.....yyyyyy.....','.......ww.......',
      '.......ww.......','..y....ww....y..','.yy....ww....yy.','yyywwwwwwwwwwyyy',
      'yyywwwwwwwwwwyyy','.yy....ww....yy.','..y....ww....y..','.......ww.......',
      '.......ww.......','.....yyyyyy.....','......yyyy......','.......yy.......'
    ],
    sound: [
      '................','.....##.........','....###...##....','...####..#..#...',
      '..#####..#...#..','..#####.#....#..','..#####.#....#..','..#####.#....#..',
      '..#####.#....#..','..#####.#....#..','..#####.#....#..','..#####..#...#..',
      '...####..#..#...','....###...##....','.....##.........','................'
    ]
  };
  for (const icon of document.querySelectorAll('[data-icon]')) {
    const lines = icons[icon.dataset.icon];
    const palette = {w:'#fffdec', y:'#ffda55', o:'#e89625', '#': icon.dataset.icon === 'cup' ? '#a76825' : '#204346'};
    icon.width = icon.height = 16;
    const ink = icon.getContext('2d');
    lines.forEach((line, y) => {
      for (let x = 0; x < line.length; x++) {
        if (line[x] === '.') continue;
        ink.fillStyle = palette[line[x]];
        ink.fillRect(x, y + (16 - lines.length) / 2, 1, 1);
      }
    });
  }

  // V5 ART · 暖阳玩具镇. V12 起贴图改为独立的带内容哈希的静态文件，按阶段加载：
  // 首屏只等标题素材；“开始游戏”时才加载当前场景的全部贴图。

  if (!S.art) throw new Error('缺少美术数据 assets/data/art.*.js');
  // V11.4（g-group#515）：#505 的 −10° 把充电桩整体带歪了。按整张透明轮廓的主轴实测，
  // 原图略向右倾 1.5°，这次只往左修 1.5° 让机身竖直（默认镜头下 followLaneTilt 修正量是 0°）；
  // 保留 #505 确认的放大 36%；占格与碰撞不变。

  if (S.art.sprites.charger) {
    S.art.sprites.charger.screenRotationDegrees = S.CHARGER_FIT.screenRotationDegrees;
    S.art.sprites.charger.screenWidthCells *= S.CHARGER_FIT.screenWidthScale;
  }

  // V11.2：四张 MEGA 暖白灯带已由正式美术包烘焙到贴图里（assets/v11.2-暖阳玩具镇），
  // 取消 V11.1 运行时的车鼻 alpha 遮罩（旧遮罩同时保留为 V11.1 留档），直接使用原图。

  for (const [name, def] of Object.entries(S.art.sprites)) S.artEntries.push(['sprite:' + name, def.src]);
  for (const [name, def] of Object.entries(S.art.tiles)) S.artEntries.push(['tile:' + name, def.src]);
  S.artEntries.push(['motion:atlas', motion.atlas.src]);
  S.artEntries.push(['actor:sheepRush', motion.actors.sheepRush.src]);
  // V13：游戏美术交付的落水序列帧与历史最高彩带，和场景图一起在点击“开始游戏”后按需加载。
  if (S.art.feedback && S.art.feedback.waterImpact) S.artEntries.push(['feedback:waterImpact', S.art.feedback.waterImpact.src]);
  if (S.art.feedback && S.art.feedback.recordRibbon) S.artEntries.push(['feedback:recordRibbon', S.art.feedback.recordRibbon.src]);
  // V14：分批加载。开局必需 = 小理/全部地面/车流/铁路/浮冰/预警/招牌动作；装饰与低频庆祝不阻塞开局。
  const ART_OPTIONAL_KEYS = new Set([
    'sprite:oak', 'sprite:lime', 'sprite:peach', 'sprite:pine', 'sprite:flowers', 'sprite:hedge',
    'sprite:fence', 'sprite:post', 'sprite:sign', 'sprite:house-coral', 'sprite:house-blue',
    'sprite:charger', 'feedback:recordRibbon', 'sprite:li-winner-blue', 'sprite:li-winner-orange'
  ]);
  const OPENING_ART_KEYS = new Set([
    'sprite:li-up', 'sprite:li-down', 'sprite:li-left', 'sprite:li-right',
    'sprite:li-flat-side', 'sprite:li-flat-rear',
    'tile:asphalt', 'tile:grass', 'tile:curb', 'tile:walkway', 'tile:rail-bed', 'tile:rail-sleepers',
    'tile:rail-steel', 'tile:water-bank', 'tile:water-ripples', 'tile:water-surface', 'tile:water-rapids',
    'motion:atlas', 'actor:sheepRush',
    // V15.2 首页加载条的小汽车复用正式车辆贴图，和首页图一起最先加载。
    'sprite:i6-blue-right'
  ]);
  S.artCoreEntries = S.artEntries.filter(([key]) => !ART_OPTIONAL_KEYS.has(key));

  function logLoad(kind, name, stage) {
    S.loadLog.push({order: ++S.loadOrder, atMs: +performance.now().toFixed(1), kind, name, stage});
    if (S.loadLog.length > 260) S.loadLog.shift();
  }
  function artStageOf(key) {
    return OPENING_ART_KEYS.has(key) ? 'opening' : (ART_OPTIONAL_KEYS.has(key) ? 'background' : 'gameplay');
  }
  function updatePreparingLabel() {
    if (typeof S.startPreparing === 'undefined' || !S.startPreparing) return;
    const button = $('startGameBtn');
    if (!button) return;
    const done = S.artCoreEntries.filter(([key]) => S.artImages.has(key) || S.artFailures.has(key)).length;
    button.textContent = done >= S.artCoreEntries.length ? '准备开场…' : '加载场景 ' + Math.round(done / S.artCoreEntries.length * 100) + '%';
  }
  function loadArtEntry(entry, stage) {
    const [key, src] = entry;
    if (S.artImages.has(key)) return Promise.resolve(true);
    if (S.artFailures.has(key)) return Promise.resolve(false);
    if (S.artState.has(key)) return S.artState.get(key);
    logLoad('art', key, stage || artStageOf(key));
    const tracked = !!(S.boot && S.boot.items[key]);
    const promise = S.loadRetryableImage(key, src, tracked ? {} : { attempts: 2 }).then(image => {
      if (image) {
        S.artImages.set(key, image);
        // 复用首页 DOM：li-down 同时是吉祥物；i6-blue-right 是进度条上的小汽车。
        if (key === 'sprite:li-down') {
          const mascot = $('titleMascot');
          if (mascot && mascot.src !== image.src) mascot.src = image.src;
        } else if (key === 'sprite:i6-blue-right') {
          const car = $('loadingCar');
          if (car) car.src = image.src;
        }
      } else {
        S.artFailures.add(key);
        if (key === 'sprite:i6-blue-right') {
          const car = $('loadingCar');
          if (car) car.hidden = true;
        }
      }
      checkArt();
      if (S.loadingSettle && tracked) {
        S.loadingSettle(key, !!image, { error: image ? null : 'image-failed' });
      }
      updatePreparingLabel();
      return !!image;
    }).catch(error => {
      S.artFailures.add(key);
      checkArt();
      if (S.loadingSettle && tracked) S.loadingSettle(key, false, { error: String(error) });
      updatePreparingLabel();
      return false;
    });
    S.artState.set(key, promise);
    return promise;
  }
  function checkArt() {
    if (S.artMode !== 'loading') return;
    // 只要开局必需集到齐就可以进入游戏；装饰类缺席时已有逐件矢量兜底，稍后图片到了自然替换。
    if (!S.artCoreEntries.every(([key]) => S.artImages.has(key) || S.artFailures.has(key))) return;
    // 核心素材有损坏时仍沿用整套 V4.1 矢量兜底，避免半美化状态。
    S.artMode = S.artCoreEntries.some(([key]) => S.artFailures.has(key)) ? 'fallback' : 'v5';
    document.documentElement.dataset.liroadArt = S.artMode;
    S.dirty = true;
  }

  function ensureGameArt() {
    if (S.artMode !== 'loading') return Promise.resolve(S.artMode);
    if (S.artLoadPromise) return S.artLoadPromise;
    S.artLoadPromise = Promise.all(S.artCoreEntries.map(entry => loadArtEntry(entry))).then(() => {
      checkArt();
      return S.artMode;
    });
    return S.artLoadPromise;
  }
  // Each ground texture is baked once into a 512px patch holding 4×4 world units of
  // repeats (4×4 tiles at period 1, 8×8 at period 0.5). Rows then blit those patches as
  // plain images, so tiling stays in world coordinates without per-frame pattern shaders
  // under the skewed camera transform (slow in software, and far slower on some GPUs).
  const ART_PATCH_WORLD = 4;
  const ART_PATCH_PX = 512;
  function artPatch(name, period) {
    const key = name + '|' + period;
    let patch = S.artPatches.get(key);
    if (!patch) {
      patch = document.createElement('canvas');
      patch.width = patch.height = ART_PATCH_PX;
      const ink = patch.getContext('2d');
      ink.imageSmoothingQuality = 'high';
      const reps = Math.round(ART_PATCH_WORLD / period);
      const cell = ART_PATCH_PX / reps;
      const tile = S.artImages.get('tile:' + name);
      for (let row = 0; row < reps; row++)
        for (let col = 0; col < reps; col++) ink.drawImage(tile, col * cell, row * cell, cell, cell);
      S.artPatches.set(key, patch);
    }
    return patch;
  }
  function textured(name, x, y, width, height, period = 1, originX = 0, originY = 0) {
    const patch = artPatch(name, period);
    const firstX = originX + Math.floor((x - originX + 1e-9) / ART_PATCH_WORLD) * ART_PATCH_WORLD;
    const firstY = originY + Math.floor((y - originY + 1e-9) / ART_PATCH_WORLD) * ART_PATCH_WORLD;
    ctx.save();
    ctx.beginPath();
    ctx.rect(x, y, width, height);
    ctx.clip();
    for (let ty = firstY; ty < y + height - 1e-9; ty += ART_PATCH_WORLD) {
      for (let tx = firstX; tx < x + width - 1e-9; tx += ART_PATCH_WORLD) {
        ctx.drawImage(patch, tx, ty, ART_PATCH_WORLD, ART_PATCH_WORLD);
      }
    }
    ctx.restore();
  }

  Object.assign(S, { logLoad, artStageOf, updatePreparingLabel, loadArtEntry, checkArt, ensureGameArt, artPatch,
    textured, artEntries: S.artEntries, artCoreEntries: S.artCoreEntries, ART_OPTIONAL_KEYS, OPENING_ART_KEYS });
}

module.exports = { installAssets };
  };
  __modules["render/scene.js"] = function (module, exports, __require) {
'use strict';
// 渲染 · 场景：把当前游戏状态画出来（地形/车流/浮冰/火车/角色/失败演出/彩带）。
// 只读 S 上的状态；不推进时钟、不改判定。
const { ctx, canvas } = __require("render/canvas.js");
const { clamp, smooth, wrap, radians, sampleKeys } = __require("core/util.js");
const { $ } = __require("dom.js");

function installScene(S) {
  if (!S.sprites) S.sprites = new Map();
  if (S.seenParkTypes === undefined) S.seenParkTypes = new Set();
  if (S.recordMarkerPrior === undefined) S.recordMarkerPrior = -1;

  // Project a complete 3D box model once per view. A per-pixel depth test keeps
  // intersecting parts (hat, cab, wheels) ordered even when the camera changes.
  function bakeModel(boxes) {
    const resolution = S.view.resolution;
    const faces = [];
    let left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity;
    function face(origin, u, v, color) {
      faces.push({origin, u, v, color});
      left = Math.min(left, origin.x + Math.min(u.x, 0) + Math.min(v.x, 0));
      right = Math.max(right, origin.x + Math.max(u.x, 0) + Math.max(v.x, 0));
      top = Math.min(top, origin.y + Math.min(u.y, 0) + Math.min(v.y, 0));
      bottom = Math.max(bottom, origin.y + Math.max(u.y, 0) + Math.max(v.y, 0));
    }
    for (const [x, y, z, w, d, h, color] of boxes) {
      const origin = S.modelPoint(x - w / 2, y - d / 2, z);
      const u = S.modelPoint(w, 0, 0);
      const v = S.modelPoint(0, d, 0);
      const up = S.modelPoint(0, 0, h);
      face(S.modelPoint(x - w / 2, y - d / 2, z + h), u, v, S.faceColor(color, 1));
      face(origin, u, up, S.faceColor(color, .81));
      if (S.view.s > 0) face(origin, v, up, S.faceColor(color, .68));
    }
    const buffer = document.createElement('canvas');
    const w = buffer.width = Math.ceil((right - left) * resolution) + 2;
    const h = buffer.height = Math.ceil((bottom - top) * resolution) + 2;
    left -= 1 / resolution;
    top -= 1 / resolution;
    const surface = buffer.getContext('2d');
    const rgba = surface.createImageData(w, h);
    const pixels = new Uint32Array(rgba.data.buffer);
    const depths = new Float32Array(w * h).fill(-Infinity);
    for (const {origin, u, v, color} of faces) {
      const inv = 1 / (resolution * (u.x * v.y - u.y * v.x));
      const ox = (origin.x - left) * resolution - .5;
      const oy = (origin.y - top) * resolution - .5;
      const x0 = Math.max(0, Math.floor(ox + resolution * (Math.min(0, u.x) + Math.min(0, v.x))));
      const x1 = Math.min(w, Math.ceil(ox + resolution * (Math.max(0, u.x) + Math.max(0, v.x))) + 1);
      const y0 = Math.max(0, Math.floor(oy + resolution * (Math.min(0, u.y) + Math.min(0, v.y))));
      const y1 = Math.min(h, Math.ceil(oy + resolution * (Math.max(0, u.y) + Math.max(0, v.y))) + 1);
      for (let py = y0; py < y1; py++) {
        const dy = py - oy;
        for (let px = x0; px < x1; px++) {
          const dx = px - ox;
          const a = (dx * v.y - dy * v.x) * inv;
          const b = (dy * u.x - dx * u.y) * inv;
          if (a < -1e-6 || a > 1.000001 || b < -1e-6 || b > 1.000001) continue;
          const depth = origin.depth + a * u.depth + b * v.depth;
          const index = py * w + px;
          if (depth >= depths[index] - .00001) {
            depths[index] = depth;
            pixels[index] = color;
          }
        }
      }
    }
    surface.putImageData(rgba, 0, 0);
    return {buffer, left, top, width: w / resolution, height: h / resolution};
  }
  function drawModel(name, position, build, stretch = 1) {
    if (!S.sprites.has(name)) S.sprites.set(name, bakeModel(build()));
    const model = S.sprites.get(name);
    const u = S.view.unit;
    ctx.drawImage(model.buffer, position.x + model.left * u, position.y + model.top * u * stretch,
      model.width * u, model.height * u * stretch);
  }

  // Model units are fractions of a ground cell. A box uses its base height and
  // its centre on the ground, so contact points do not change with the artwork.
  function littleLi(facing) {
    const pieces = [];
    function box(x, y, z, w, d, h, color) {
      if (facing === 'up') pieces.push([-x, -y, z, w, d, h, color]);
      else if (facing === 'left') pieces.push([y, -x, z, d, w, h, color]);
      else if (facing === 'right') pieces.push([-y, x, z, d, w, h, color]);
      else pieces.push([x, y, z, w, d, h, color]);
    }
    function tier(z, w, d, h, cut, color) {
      box(0, 0, z, w, d - 2 * cut, h, color);
      box(0, 0, z, w - 2 * cut, d, h, color);
    }
    tier(.015, .48, .43, .085, .065, '#e4ebed');
    tier(.085, .62, .56, .15, .075, '#f1f7fa');
    tier(.17, .71, .64, .31, .08, '#fffffa');
    tier(.45, .64, .56, .16, .078, '#fffbed');
    for (const sign of [-1, 1]) {
      box(sign * .39, -.115, .09, .14, .15, .18, '#eef6fc');
      box(sign * .385, -.115, .155, .17, .17, .09, '#fffdf6');
      box(sign * .135, -.33, .235, .086, .045, .19, '#343038');
      box(sign * .135, -.336, .265, .117, .04, .128, '#372832');
      box(sign * .135 - .012, -.359, .365, .041, .012, .044, '#fffcde');
      box(sign * .235, -.316, .218, .078, .022, .04, '#fca881');
    }
    tier(.56, .89, .68, .068, .094, '#ad5224');
    tier(.617, .94, .69, .045, .097, '#eb9a42');
    for (const sign of [-1, 1]) {
      box(sign * .433, .002, .65, .113, .49, .085, '#da7a2c');
      box(sign * .481, .016, .713, .064, .416, .099, '#f2a03c');
    }
    tier(.648, .607, .534, .183, .066, '#c56e2e');
    tier(.672, .62, .55, .082, .069, '#76391f');
    box(0, -.287, .677, .11, .035, .074, '#ffce54');
    tier(.821, .53, .445, .092, .064, '#e49543');
    box(-.172, .007, .90, .116, .282, .056, '#f0a54d');
    box(.172, .007, .90, .116, .282, .056, '#e59944');
    box(0, .136, .90, .3, .081, .045, '#ed9e48');
    box(0, -.015, .91, .217, .21, .012, '#bd6c30');
    return pieces;
  }
  function vehicle(kind, dir) {
    const {length, color, van} = S.cars[kind];
    const parts = [];
    const half = length / 2;
    const glass = '#253b50';
    const tint = '#355773';
    const dark = '#1e2a40';
    function box(x, y, z, w, d, h, shade) {
      parts.push([x * dir, y, z, w, d, h, shade]);
    }
    box(0, 0, .098, length - .105, .731, .18, dark);
    box(0, 0, .168, length - .044, .777, .213, color);
    box(0, 0, .186, length, .624, .176, color);
    box(0, 0, .346, length - .12, .734, .074, color);
    for (const end of [-1, 1]) {
      const axle = end * (half - (van ? .45 : .37));
      for (const side of [-1, 1]) {
        box(axle, side * .368, .048, .324, .093, .221, dark);
        box(axle, side * .367, .009, .239, .096, .298, dark);
        box(axle, side * .417, .079, .161, .018, .161, '#aebfc9');
        box(axle, side * .429, .118, .084, .016, .08, '#58687c');
      }
    }
    // The long carrier has a stepped, tapered nose and continuous wraparound glazing.
    if (van) {
      box(-.198, 0, .407, length - .55, .716, .228, glass);
      box(-.265, 0, .601, length - .77, .687, .102, '#233848');
      box(-.31, 0, .686, length - .9, .626, .044, color);
      box(-.47, 0, .73, 1.015, .532, .012, '#385367');
      box(.44, 0, .695, .25, .58, .022, '#344c62');
      for (let step = 0; step < 4; step++) {
        box(.603 + step * .116, 0, .414, .135, .657 - .022 * step, .279 - .059 * step, tint);
      }
      box(1.107, 0, .393, .257, .631, .073, color);
      box(-half + .091, 0, .382, .129, .711, .296, color);
      box(-half + .02, 0, .377, .044, .568, .244, glass);
      box(-half + .023, 0, .32, .058, .64, .055, '#ff5151');
    } else {
      box(-.092, 0, .396, 1.36, .708, .207, glass);
      box(-.134, 0, .535, 1.165, .672, .129, glass);
      box(-.159, 0, .648, 1.113, .685, .064, color);
      box(-.159, 0, .708, 1.025, .616, .032, color);
      box(-.156, 0, .743, .748, .503, .008, tint);
      box(.438, 0, .566, .126, .644, .075, tint);
      box(.583, 0, .409, .106, .645, .112, tint);
      box(-.736, 0, .38, .122, .655, .213, color);
      box(-half + .096, 0, .36, .09, .607, .162, glass);
      box(-half + .027, 0, .29, .067, .678, .058, '#f7463d');
    }
    for (const side of [-1, 1]) {
      box(-.19, side * .357, .49, .046, .019, .158, dark);
      box(.185, side * .391, .316, .109, .015, .027, '#8093a0');
      box(.468, side * .39, .418, .112, .084, .061, color);
      box(half - .017, side * .227, .25, .052, .102, .081, '#f8fdff');
      box(-half + .094, side * .38, .296, .138, .018, .046, '#ff493e');
    }
    box(half - .034, 0, .365, .064, .642, .041, '#fffbd6');
    box(half - .014, 0, .163, .046, .451, .056, '#33455a');
    box(-half + .011, 0, .198, .028, .159, .063, '#6ab990');
    return parts;
  }

  function parkModel(type) {
    const parts = [];
    const box = (...piece) => parts.push(piece);
    // Preserve the view across the verge, even at the lowest comparison angle.
    if (type.startsWith('low-') || type.startsWith('mid-')) {
      const [sx, sy, sz] = type.startsWith('low-') ? [.84, .44, .28] : [.94, .86, .65];
      return parkModel(type.slice(4)).map(([x,y,z,w,d,h,color]) =>
        [x*sx, y*sy, z*sz, w*sx, d*sy, h*sz, color]);
    }
    if (type === 'flowers' || type === 'hedge') {
      if (type === 'flowers') {
        box(0, 0, .008, .97, .72, .17, '#ae6440');
        box(0, 0, .14, .99, .76, .09, '#eeab67');
        box(0, 0, .215, .89, .66, .04, '#99543b');
      }
      const base = type === 'flowers' ? .216 : .006;
      box(0, 0, base, .87, .59, .188, '#32955a');
      box(-.18, -.044, base + .1, .48, .46, .15, '#55b44f');
      box(.215, .06, base + .115, .36, .42, .19, '#76c74b');
      for (let i = 0; i < 6; i++) {
        const x = i % 3 * .286 - .295;
        const y = i < 3 ? -.172 : .145;
        box(x, y, base + .23, .14, .133, .098 + (i % 2) * .035,
          (type === 'flowers' ? ['#ff6844', '#fff5c5', '#ffc229'] : ['#9bdd46', '#f5ed62', '#a1df57'])[i % 3]);
      }
      return parts;
    }
    if (type === 'fence') {
      for (const x of [-.30, 0, .30]) {
        box(x, 0, 0, .18, .123, .48, '#fff7d6');
        box(x, 0, .48, .131, .117, .04, '#fffce6');
      }
      box(0, .06, .15, 1.02, .1, .105, '#dfc695');
      box(0, .06, .32, 1.02, .1, .1, '#e8d6ab');
      return parts;
    }
    if (type === 'post') {
      box(0, 0, 0, .22, .215, .068, '#4d6163');
      box(0, 0, .065, .129, .125, .285, '#fff7d3');
      box(0, 0, .229, .137, .128, .081, '#f59842');
      box(0, 0, .344, .14, .134, .052, '#fffef2');
      return parts;
    }
    if (type === 'sign') {
      for (const x of [-.62, .62]) {
        box(x, 0, 0, .123, .128, .75, '#89513b');
        box(x, 0, 0, .25, .24, .14, '#dfd0a5');
      }
      box(0, 0, .39, 2.15, .176, .78, '#fff2c5');
      box(0, -.086, .439, 2.046, .077, .678, '#0a887a');
      const letters = [
        '10001001110011101110110',
        '10000001001010101010101',
        '10001001110010101110101',
        '10001001010010101010101',
        '11101001001011101010110'
      ];
      letters.forEach((line, i) => {
        for (let j = 0; j < line.length; j++) {
          if (line[j] === '1') box((j - 11) * .079, -.14, .966 - .114 * i, .081, .045, .115, j < 5 ? '#ffde60' : '#fff5d7');
        }
      });
      return parts;
    }
    box(0, 0, 0, .26, .255, 1.12, '#825332');
    box(-.064, .024, .04, .245, .26, .25, '#aa7044');
    if (type === 'pine') {
      box(0, 0, .42, 1.03, .795, .388, '#207456');
      box(0, 0, .435, .829, 1.023, .38, '#248760');
      box(0, 0, .788, .84, .78, .409, '#249661');
      box(0, 0, 1.18, .69, .662, .365, '#39ac64');
      box(0, 0, 1.53, .445, .46, .338, '#5bc56c');
      box(0, 0, 1.85, .245, .249, .237, '#8ed661');
    } else {
      const colors = {
        peach: ['#ce564b','#ee755f','#ff9a78','#ffbc91'],
        lime: ['#509436','#79b939','#9bce44','#c6e867'],
        oak: ['#26845b','#3faa53','#65c450','#97dc5e']
      }[type];
      if (!colors) return parts;
      box(-.06, 0, .574, .971, .875, .612, colors[0]);
      box(.024, 0, .797, 1.208, .814, .65, colors[1]);
      box(-.066, -.031, .869, .797, 1.151, .545, colors[1]);
      box(-.122, .055, 1.244, .891, .923, .419, colors[2]);
      box(.382, .118, 1.09, .465, .64, .477, colors[2]);
      box(-.16, .143, 1.576, .58, .495, .197, colors[3]);
      box(-.376, -.298, 1.398, .381, .316, .163, colors[2]);
      box(.419, -.363, .784, .43, .376, .32, colors[0]);
    }
    return parts;
  }


  function tile(color, x, y, width, height) {
    ctx.fillStyle = color;
    ctx.fillRect(x, y, width, height);
  }
  function laneArrow(x, y, dir) {
    ctx.fillStyle = '#c8d5dc';
    ctx.beginPath();
    ctx.moveTo(x - .406 * dir, y - .061);
    ctx.lineTo(x + .065 * dir, y - .061);
    ctx.lineTo(x + .065 * dir, y - .202);
    ctx.lineTo(x + .423 * dir, y);
    ctx.lineTo(x + .065 * dir, y + .202);
    ctx.lineTo(x + .065 * dir, y + .061);
    ctx.lineTo(x - .406 * dir, y + .061);
    ctx.closePath();
    ctx.fill();
  }
  function drawStreet(row, left, right) {
    if (S.artMode === 'v5') return drawStreetArt(row, left, right);
    const {y, lane} = row;
    const bottom = y - .5;
    tile(y % 2 ? '#525e74' : '#56637a', left, bottom - .009, right - left, 1.018);
    const adjacent = S.isRoad(y + 1);
    if (!S.isRoad(y - 1)) {
      tile('#384657', left, bottom, right - left, .079);
      tile('#f8edc6', left, bottom + .093, right - left, .032);
    }
    if (!adjacent) {
      tile('#3e495d', left, y + .427, right - left, .073);
      tile('#fbefca', left, y + .358, right - left, .033);
    }
    for (let i = left; i < right; i++) {
      if (adjacent) tile('#f6f4da', i + .03, y + .45, .54, .05);
      if (wrap(i, 4) === 0) {
        tile('#ffffff0d', i, y - .23, .58, .036);
        tile('#19283516', i + .83, y + .18, .41, .033);
      }
    }
    for (const side of [-1, 1]) {
      laneArrow(side * 4.56, y, lane.dir);
      laneArrow(side * 10.18, y, lane.dir);
    }
  }
  function drawLawn(y, left, right) {
    if (S.artMode === 'v5') return drawLawnArt(y, left, right);
    const bottom = y - .5;
    tile(y % 2 ? '#a7d66c' : '#b1dc74', left, bottom - .008, right - left, 1.016);
    const above = S.isRoad(y + 1);
    const below = S.isRoad(y - 1);
    for (let x = left; x <= right; x++) {
      // Tie the texture to actual columns, including when the left edge scrolls.
      const hash = Math.imul((x + 807) ^ Math.imul(y, 1877), 2733017) >>> 0;
      const x0 = x - .5;
      if (x % 2 === 0) tile('#eeff8f14', x0, bottom, 1, 1);
      if (above) {
        tile('#698f54', x0, y + .352, 1.012, .164);
        tile('#f5eacd', x0 + .011, y + .384, .977, .127);
      }
      if (below) {
        tile('#71835e', x0, bottom, 1.013, .158);
        tile('#fff1cc', x0 + .012, bottom - .073, .976, .17);
      }
      // V11.2：不再给起步区铺任何特殊地砖 / 颜色；所有安全区同一套草地。
      const gx = x + ((hash >>> 5) % 68) / 100 - .35;
      const gy = y + ((hash >>> 11) % 49) / 100 - .26;
      tile('#80bb554f', gx, gy, .117, .07);
      tile('#83bc574d', gx + .13, gy + .072, .063, .054);
      if (hash % 5 === 1) {
        tile('#e0f4879c', gx - .116, gy + .12, .087, .07);
        tile('#fbffb452', gx + .142, gy - .032, .059, .052);
      }
      if (hash % 6 === 0 && Math.abs(x) >= 2) {
        tile('#72af50', gx - .03, gy - .034, .192, .084);
        tile(hash % 4 ? '#fff5dc' : '#ffdc43', gx, gy, .107, .103);
        tile('#fff9db', gx + .168, gy + .122, .066, .066);
      }
    }
  }

  // ---- V5 暖阳玩具镇 ground ----
  // Asphalt, grass, kerb and walkway are real textures laid in the same world-space
  // transform as before. Lane arrows, dashes and lawn cell lines stay vector, tied to
  // the integer grid so they can never drift from lane centres or collision cells.
  const lawnTints = [
    'rgba(255,250,170,0)', 'rgba(255,250,170,.022)', 'rgba(255,248,160,.04)',
    'rgba(30,70,12,.018)', 'rgba(30,70,12,.036)'
  ];
  function drawStreetArt(row, left, right) {
    const {y, lane} = row;
    const bottom = y - .5, top = y + .5, kerb = .125;
    S.textured('asphalt', left, bottom - .009, right - left, 1.018, 1, .5, .5);
    if (y % 2) tile('rgba(18,22,38,.035)', left, bottom - .009, right - left, 1.018);
    if (!S.isRoad(y - 1)) {
      // near (bottom) kerb: soft contact shade on the asphalt, lit top edge, dark outer lip
      tile('rgba(16,25,38,.24)', left, bottom + kerb, right - left, .09);
      S.textured('curb', left, bottom, right - left, kerb, .5, .5, .5);
      tile('rgba(255,246,220,.45)', left, bottom + kerb - .014, right - left, .014);
      tile('rgba(70,55,38,.28)', left, bottom - .02, right - left, .02);
    }
    if (!S.isRoad(y + 1)) {
      tile('rgba(16,25,38,.20)', left, top - kerb - .085, right - left, .085);
      S.textured('curb', left, top - kerb, right - left, kerb, .5, .5, .5);
      tile('rgba(255,247,225,.48)', left, top - .015, right - left, .015);
    }
    if (S.isRoad(y + 1)) {
      for (let i = Math.floor(left); i < right; i++) {
        tile('#f4ead0', i + .03, top - .05, .54, .05);
      }
    }
    for (const side of [-1, 1]) {
      laneArrow(side * 4.56, y, lane.dir);
      laneArrow(side * 10.18, y, lane.dir);
    }
  }
  function drawLawnArt(y, left, right) {
    const bottom = y - .5;
    const start = S.isRoad(y - 1) ? bottom : bottom - .008;
    S.textured('grass', left, start, right - left, 1.016, 1, .5, .5);
    for (let x = Math.floor(left); x <= Math.ceil(right); x++) {
      const x0 = x - .5;
      const hash = Math.imul((x + 807) ^ Math.imul(y, 1877), 2733017) >>> 0;
      // Mown checker tint with a little per-cell variation to break up repetition.
      if (((x % 2) + 2) % 2 === 0) tile('rgba(255,255,190,.05)', x0, bottom, 1, 1.008);
      tile(lawnTints[hash % lawnTints.length], x0, bottom, 1, 1.008);
      // V11.2：起步区不铺特殊地砖、不画区别色，和普通安全区一致。
      // A quiet cell line keeps the hop grid readable without the debug guide overlay.
      tile('rgba(70,116,31,.20)', x0, bottom, .012, 1.008);
      tile('rgba(70,116,31,.16)', x0, bottom, 1, .012);
      tile('rgba(250,255,180,.18)', x0 + .012, bottom + .012, .008, .984);
      tile('rgba(250,255,180,.14)', x0 + .012, bottom + .012, .976, .008);
    }
  }

  // ---- V10 正式美术：铁路/水路/浮冰/预警灯/火车（assets/v9-暖阳玩具镇，14 张；3 张冰川本版不接入） ----
  // 清单的 anchorPx / screenWidthCells / screenRotationDegrees / followLaneTilt 决定锚点与倾角。
  // 原来的矢量地形保留为全部贴图解码失败时的兜底（artMode !== 'v5'）。
  function artSprite(name, x, y, opts = {}) {
    const def = S.art.sprites[name], image = S.artImages.get('sprite:' + name);
    if (!def || !image) return false;
    const scale = S.view.unit * def.screenWidthCells / def.sizePx[0] * (opts.scale || 1);
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(radians(def.screenRotationDegrees || 0) + (opts.tilt ? laneTiltDelta() : 0) + (opts.rotation || 0));
    ctx.drawImage(image, -def.anchorPx[0] * scale, -def.anchorPx[1] * scale,
      def.sizePx[0] * scale, def.sizePx[1] * scale);
    ctx.restore();
    return true;
  }
  function drawWaterBank(boundaryY, flip, left, right) {
    // 水面 tile 2×2 格；岸边横条也宽 2 格、深 0.34 格，锚点 edgeAnchorYCells 是交界线到 PNG 顶边。
    const def = S.art.tiles['water-bank'], image = S.artImages.get('tile:water-bank');
    if (!def || !image) return;
    const depth = def.tileCells[1], anchor = def.edgeAnchorYCells;
    for (let x = Math.floor(left / 2) * 2 - 2; x < right + 2; x += 2) {
      ctx.save();
      if (!flip) {
        ctx.translate(x, boundaryY - anchor);
        ctx.drawImage(image, 0, 0, 2, depth);
      } else {
        ctx.translate(x, boundaryY + anchor);
        ctx.scale(1, -1);
        ctx.drawImage(image, 0, 0, 2, depth);
      }
      ctx.restore();
    }
  }
  function drawRail(row, left, right, time) {
    if (S.artMode === 'v5') {
      // 道床 → 枕木 → 钢轨，三层同世界起点横向逐格重复（1×1 格一层）。
      for (const name of ['rail-bed', 'rail-sleepers', 'rail-steel']) {
        S.textured(name, left, row.y - .5, right - left, 1, 1, 0, 0);
      }
      return;
    }
    const y = row.y;
    const phase = S.railPhase(row.rail, time);
    tile(y % 2 ? '#414753' : '#464d59', left, y - .5, right - left, 1.012);
    tile('#343b47', left, y - .438, right - left, .876);
    for (let x = Math.floor(left) - 1; x < right + 1; x += .56) {
      tile('#6d5548', x + .05, y - .335, .15, .67);
      tile('#927362', x + .05, y - .335, .043, .67);
    }
    tile('#aebbc8', left, y - .225, right - left, .062);
    tile('#dce8f1', left, y - .225, right - left, .017);
    tile('#7a8794', left, y + .16, right - left, .062);
    if (S.railRed(phase)) {
      tile('rgba(255,88,64,.72)', left, y - .497, right - left, .052);
      tile('rgba(255,88,64,.72)', left, y + .445, right - left, .052);
    } else {
      tile('rgba(255,239,183,.48)', left, y - .497, right - left, .03);
    }
  }
  function drawWater(row, left, right) {
    if (S.artMode === 'v5') {
      const y = row.y, bottom = y - .5;
      S.textured('water-surface', left, bottom, right - left, 1, 2, 0, 0);
      // 水纹叠层缓慢横向流动；origin 平移 0–2 格循环，patch 缓存不受影响。
      S.textured('water-ripples', left, bottom, right - left, 1, 2, (S.sceneTime * .16) % 2, 0);
      if (!S.isWater(y - 1)) drawWaterBank(y - .5, false, left, right);
      if (!S.isWater(y + 1)) drawWaterBank(y + .5, true, left, right);
      drawRapids(y, left, right);
      return;
    }
    const y = row.y;
    tile(y % 2 ? '#319dd8' : '#3da8e1', left, y - .5, right - left, 1.016);
    for (let x = Math.floor(left); x < right; x++) {
      const hash = Math.imul((x + 311) ^ Math.imul(y, 917), 7541) >>> 0;
      const sway = Math.sin(S.sceneTime * 1.7 + x * .8 + y * .47) * .14;
      tile('rgba(255,255,255,.25)', x + .15 + (hash % 35) / 100 + sway, y + .14, .3, .085);
      tile('rgba(255,255,255,.17)', x + .54 + (hash % 23) / 100 - sway, y - .16, .23, .07);
      tile('rgba(4,77,136,.22)', x + .3, y - .35, .34, .065);
    }
    if (!S.isWater(y - 1)) {
      tile('rgba(218,248,255,.75)', left, y - .495, right - left, .075);
      tile('rgba(255,255,255,.4)', left, y - .42, right - left, .035);
    }
    if (!S.isWater(y + 1)) {
      tile('rgba(218,248,255,.62)', left, y + .435, right - left, .065);
    }
    drawRapids(y, left, right);
  }
  // V12 急流：2×1 格的无缝浪花贴图（默认向右，左边界镜像），只铺在实际触发边界 |x|=4.5 以外，
  // 叠在水面上、浮冰下面；流动相位用 sceneTime（暂停/结算冻结规则与场景一致）。
  function drawRapids(y, left, right) {
    const image = S.artImages.get('tile:water-rapids');
    const inner = S.RAPIDS.bandInner, outer = S.RAPIDS.bandOuter;
    const travel = wrap(S.sceneTime * S.RAPIDS.flowSpeed, 2);
    for (const side of [-1, 1]) {
      if (side > 0 ? right < inner : left > -inner) continue;
      ctx.save();
      ctx.beginPath();
      ctx.rect(side > 0 ? inner : -outer, y - .5, outer - inner, 1.012);
      ctx.clip();
      if (side < 0) ctx.scale(-1, 1);
      // 比普通水纹更醒目的钴青暗流底 + 快速向外移动的白色浪线。
      const undertow = ctx.createLinearGradient(inner, 0, outer, 0);
      undertow.addColorStop(0, 'rgba(203,248,255,0)');
      undertow.addColorStop(.18, 'rgba(125,225,247,.18)');
      undertow.addColorStop(.58, 'rgba(23,123,169,.30)');
      undertow.addColorStop(1, 'rgba(4,72,118,.44)');
      ctx.fillStyle = undertow;
      ctx.fillRect(inner, y - .5, outer - inner, 1.012);
      if (image) {
        for (let x = inner + travel - 2; x < outer; x += 2) {
          ctx.drawImage(image, x, y - .5, 2, 1);
        }
      } else {
        // 贴图失败时的矢量兜底：仍看得出边界白色浪尖。
        ctx.fillStyle = 'rgba(225,251,255,.58)';
        for (let i = 0; i < 9; i++) {
          const px = inner + wrap(i * .21 + S.sceneTime * 1.7, 1.75);
          const py = y - .5 + ((i * .37 + y * .19) % 1) * 1;
          ctx.beginPath();
          ctx.ellipse(px, py, .28 + (i % 3) * .1, .05 + (i % 2) * .02, -.12, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      ctx.lineCap = 'round';
      for (let i = 0; i < 8; i++) {
        const phase = wrap(S.sceneTime * (1.55 + (i % 3) * .24) + i * .137 + y * .317, 1);
        const fx = inner + .06 + phase * (outer - inner - .72);
        const fy = y + (((i * .43 + y * .191) % 1) - .5) * .86;
        const len = .24 + .13 * ((i % 4) / 3) + phase * .12;
        ctx.globalAlpha = .34 + .5 * (1 - phase);
        ctx.strokeStyle = i % 3 === 1 ? '#bff1ff' : '#f2feff';
        ctx.lineWidth = .026 + .012 * (i % 3);
        ctx.beginPath();
        ctx.moveTo(fx, fy);
        ctx.quadraticCurveTo(fx + len * .5, fy - .08 - .05 * (i % 2), fx + len, fy + .015 * Math.sin(i * 1.7));
        ctx.stroke();
      }
      ctx.fillStyle = '#f5feff';
      for (let i = 0; i < 5; i++) {
        const phase = wrap(S.sceneTime * 2.3 + i * .213 + y * .271, 1);
        ctx.globalAlpha = .55 * (1 - phase);
        ctx.beginPath();
        ctx.arc(inner + .16 + phase * (outer - inner - .25), y + (((i * .37 + y * .23) % 1) - .5) * .8,
          .022 + .012 * (i % 3), 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }
  }
  function iceModel(len) {
    const w = len * .94;
    return [
      [0, 0, .012, w, .77, .13, '#bfe3f6'],
      [0, -.012, .12, w * .97, .73, .085, '#eefaff'],
      [0, .03, .205, w * .79, .5, .026, '#ffffff'],
      [0, .02, .055, w * .988, .755, .022, '#d9f1fe']
    ];
  }
  function trainModel() {
    const L = S.RAIL.length;
    const parts = [
      [0, 0, .07, L, .62, .54, '#2c73d2'],
      [0, 0, .61, L * .98, .58, .04, '#6cacff'],
      [0, 0, .15, L * .955, .648, .095, '#1e509f'],
      [L / 2 - .035, 0, .27, .085, .54, .22, '#fff4a7'],
      [-L / 2 + .035, 0, .27, .085, .54, .22, '#ffb04a']
    ];
    const windowCount = Math.round(5 * L / 7.2);
    for (let i = 0; i < windowCount; i++) {
      parts.push([(i - (windowCount - 1) / 2) * 1.33, 0, .39, .66, .652, .115, '#c6e8ff']);
    }
    return parts;
  }
  function drawTrainItem(item) {
    if (S.artMode !== 'v5') { drawModel('train', item.position, trainModel); return; }
    // V10.2：火车长度 = 3 × 7.2 = 21.6 格，不新增美术：把原有「车头 + 车厢」贴图
    // 沿轨道每 2.4 格直接叠加一节，共 9 节。引擎始终在行进方向最前端（dir>0 最右、dir<0 最左），
    // 其余 8 节用同一张车厢贴图（相当于把原 3 节组合重复铺满 3 倍长度）。
    const count = Math.round(S.RAIL.length / S.RAIL.carStep);
    for (let i = 0; i < count; i++) {
      const offset = (i - (count - 1) / 2) * S.RAIL.carStep;
      const engine = item.dir > 0 ? i === count - 1 : i === 0;
      const name = engine ? (item.dir > 0 ? 'train-engine-right' : 'train-engine-left') : 'train-carriage';
      const position = S.screen(item.x + offset, item.y);
      artSprite(name, position.x, position.y, {tilt: true});
    }
  }
  // V11.3：踩上浮冰时下沉、左右摇晃，并在水面荡开两圈涟漪；它只是画面反馈。
  function drawFloeRipple(item, mood) {
    const age = (S.game.time - mood.pressAt) * 1000;
    if (age < 0 || age > 900) return;
    const unit = S.view.unit, p = item.position;
    ctx.save();
    for (let ring = 0; ring < 2; ring++) {
      const t = clamp((age - ring * 100) / 760, 0, 1);
      if (t <= 0 || t >= 1) continue;
      const rx = unit * (item.w * .5 + .1 + .3 * Math.pow(t, .68));
      ctx.globalAlpha = (1 - t) * (ring ? .34 : .62);
      ctx.strokeStyle = '#e8fbff';
      ctx.lineWidth = Math.max(1.5, unit * (.024 - .012 * t));
      ctx.beginPath();
      ctx.ellipse(p.x, p.y + unit * .04, rx, rx * S.view.rise, 0, 0, Math.PI * 2);
      ctx.stroke();
    }
    // 落冰溅起的水珠：只在刚踩下时出现，很快落下。
    const drop = clamp(age / 430, 0, 1);
    if (drop < 1) {
      ctx.globalAlpha = (1 - drop) * .86;
      ctx.fillStyle = '#effcff';
      for (let i = 0; i < 5; i++) {
        const side = i % 2 ? 1 : -1;
        const bx = p.x + side * unit * (item.w * .32 + i * .07);
        const by = p.y - unit * (.06 + .36 * drop - .38 * drop * drop + (i % 3) * .05);
        ctx.beginPath();
        ctx.arc(bx + unit * .04 * Math.sin(i * 2.1), by, unit * (.026 - i * .002), 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();
  }
  // V12：急流甩出时浮冰身后的白色拖尾、飞溅水珠；全部在屏幕坐标内画，随浮冰一起离开。
  function drawSweepWake(item, ms, side) {
    const p = item.position, u = S.view.unit;
    const k = clamp(ms / S.RAPIDS.durationMs, 0, 1);
    ctx.save();
    ctx.globalAlpha = .7 * (1 - k);
    ctx.strokeStyle = '#ecfdff';
    ctx.lineCap = 'round';
    for (let i = 0; i < 5; i++) {
      const yy = p.y + (i - 2) * .13 * u + (i % 2 ? .02 : -.02) * u;
      const x0 = p.x - side * u * (item.w * .42 + .4 + i * .065);
      ctx.lineWidth = Math.max(1.5, u * (.04 - i * .004));
      ctx.beginPath();
      ctx.moveTo(x0, yy);
      ctx.lineTo(x0 - side * u * (.5 + i * .09 + k * .35), yy + u * .025 * side);
      ctx.stroke();
    }
    ctx.fillStyle = '#f4feff';
    for (let i = 0; i < 7; i++) {
      const rise = Math.sin(clamp(k * 2.2 + i * .13, 0, 1) * Math.PI);
      const dx = -(item.w * .45 + .14 + i * .13 + k * .5) * u;
      const dy = -(i % 3) * .08 * u - (.24 + (i % 2) * .13) * u * rise;
      ctx.globalAlpha = .8 * (1 - k);
      ctx.beginPath();
      ctx.arc(p.x + side * dx, p.y + dy, Math.max(1.2, u * (.028 - (i % 3) * .005)), 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }
  function drawIceItem(item) {
    const swept = !!(item.sweep && S.game && S.game.failure === 'carried');
    if (S.artMode !== 'v5') {
      const p = S.screen(item.x, item.y);
      const mood = swept ? S.game.floeMoods && S.game.floeMoods.get(item.floeY + ':' + item.floeIndex) : null;
      if (swept) drawSweepWake({position: p, w: item.w}, (S.game.time - S.game.endTime) * 1000, S.game.sweep.side);
      drawModel('ice-' + item.w, p, () => iceModel(item.w));
      return;
    }
    const mood = S.game && S.game.floeMoods && item.floeY !== undefined
      ? S.game.floeMoods.get(item.floeY + ':' + item.floeIndex) : null;
    let sink = mood ? mood.sink : 0, roll = mood ? mood.roll : 0;
    if (mood && mood.standing) { // 水波托着的轻微起伏，只有站上去才有
      sink += .006 * Math.sin(S.game.time * 2.3 + item.floeIndex * 1.7);
      roll += .008 * Math.sin(S.game.time * 1.8 + item.floeIndex * .9);
    }
    if (swept) {
      const ms = (S.game.time - S.game.endTime) * 1000;
      drawSweepWake(item, ms, S.game.sweep.side);
      roll += S.game.sweep.side * Math.min(.2, ms / 420 * .29);
    }
    artSprite('floe-' + item.w, item.position.x,
      item.position.y + S.view.unit * S.view.lift * sink, {tilt: true, rotation: roll});
    if (mood) drawFloeRipple(item, mood);
  }
  // V15.1 新石墩：正式美术 sprite 'rock-step-v151' 就绪时用其清单锚点/画面宽度；贴图缺失时只画浅灰平顶矢量兜底。
  function drawRockItem(item) {
    if (S.artMode === 'v5' && S.art.sprites['rock-step-v151'] && S.artImages.get('sprite:rock-step-v151')) {
      artSprite('rock-step-v151', item.position.x, item.position.y, {tilt: true});
      return;
    }
    drawModel('rock-step-fallback', item.position, () => [
      [0, 0, .015, .9, .74, .16, '#9aa7ab'],
      [0, -.01, .17, .8, .66, .1, '#c6d2d3'],
      [0, .01, .26, .62, .48, .035, '#eef5f2'],
      [0, -.19, .22, .5, .12, .06, '#f4fbf8']
    ]);
  }
  function drawSignal(item, actor) {
    const p = item.position, u = S.view.unit;
    const phase = S.railPhase(item.rail, actor.time);
    if (S.artMode === 'v5') {
      const name = S.railRed(phase) ? 'rail-signal-warning' : 'rail-signal-normal';
      artSprite(name, p.x, p.y, {tilt: false});
      // 过车时显示路口占用状态。
      if (S.railRed(phase)) {
        const pulse = .55 + .45 * (.5 + .5 * Math.cos(S.sceneTime * 15));
        const def = S.art.sprites[name];
        const k = u * def.screenWidthCells / def.sizePx[0];
        // 红灯灯罩中心在 108×212 原图的约 (54, 76) px（锚点 (54, 169)）。
        const gx = p.x + (54 - def.anchorPx[0]) * k, gy = p.y + (76 - def.anchorPx[1]) * k;
        ctx.save();
        const glow = ctx.createRadialGradient(gx, gy, 0, gx, gy, u * .55);
        glow.addColorStop(0, 'rgba(255,120,78,' + (.42 * pulse) + ')');
        glow.addColorStop(.45, 'rgba(255,72,50,' + (.22 * pulse) + ')');
        glow.addColorStop(1, 'rgba(255,60,44,0)');
        ctx.fillStyle = glow;
        ctx.beginPath(); ctx.arc(gx, gy, u * .55, 0, Math.PI * 2); ctx.fill();
        ctx.restore();
      }
      return;
    }
    const hot = S.railRed(phase);
    const pulse = hot ? (.62 + .38 * (.5 + .5 * Math.cos(S.sceneTime * 18))) : 0;
    ctx.save();
    ctx.fillStyle = '#26333d';
    ctx.fillRect(p.x - .05 * u, p.y - 1.32 * u, .1 * u, 1.3 * u);
    ctx.fillStyle = '#0f1a21';
    ctx.fillRect(p.x - .29 * u, p.y - 1.84 * u, .58 * u, .84 * u);
    ctx.strokeStyle = hot ? '#fff2a5' : '#91a3aa';
    ctx.lineWidth = .045 * u;
    ctx.strokeRect(p.x - .29 * u, p.y - 1.84 * u, .58 * u, .84 * u);
    if (hot) {
      const glow = ctx.createRadialGradient(p.x, p.y - 1.64 * u, .02 * u, p.x, p.y - 1.64 * u, 1.05 * u);
      glow.addColorStop(0, 'rgba(255,235,140,' + (.72 * pulse) + ')');
      glow.addColorStop(.34, 'rgba(255,79,58,' + (.65 * pulse) + ')');
      glow.addColorStop(1, 'rgba(255,60,44,0)');
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(p.x, p.y - 1.64 * u, 1.05 * u, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#ff3b2f';
      ctx.beginPath();
      ctx.arc(p.x, p.y - 1.64 * u, .195 * u, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = 'rgba(255,244,200,' + (.75 * pulse) + ')';
      ctx.beginPath();
      ctx.arc(p.x - .055 * u, p.y - 1.7 * u, .07 * u, 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.fillStyle = '#4a2a2b';
      ctx.beginPath();
      ctx.arc(p.x, p.y - 1.64 * u, .17 * u, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = hot ? '#4a2a2b' : '#54d27c';
    ctx.beginPath();
    ctx.arc(p.x, p.y - 1.24 * u, .105 * u, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
  function drawSplash(item) {
    const p = item.position, u = S.view.unit;
    ctx.save();
    ctx.lineWidth = Math.max(2, .042 * u);
    for (const [rx, ry, alpha] of [[.5, .24, .95], [.86, .4, .7], [1.25, .54, .42]]) {
      ctx.globalAlpha = alpha;
      ctx.strokeStyle = '#f4fdff';
      ctx.beginPath();
      ctx.ellipse(p.x, p.y, rx * u, ry * u, 0, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
    ctx.fillStyle = '#e8fbff';
    for (const [dx, dy, r] of [[-.47, -.62, .075], [.33, -.86, .06], [.6, -.48, .05], [-.08, -1.02, .055]]) {
      ctx.beginPath();
      ctx.arc(p.x + dx * u, p.y + dy * u, r * u, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  function collectObjects(bounds, actor) {
    const items = [];
    const {near, far, left, right} = bounds;
    // 双人时两个镜头的可见范围不同；共享行缓存不能按某一边的视野裁掉，否则会把另一边的车流重置。
    if (!S.versus.active) for (const key of S.rowCache.keys()) {
      if (key < near - 3 || key > far + 3) S.rowCache.delete(key);
    }
    for (let y = near; y <= far; y++) {
      const row = S.getRow(y);
      if (row.type === 'road') {
        const lane = row.lane;
        drawStreet(row, left, right);
        const centers = S.laneAt(lane, actor.time);
        for (let i = 0; i < S.LANE.slots; i++) {
          if (centers[i] < -1e8) continue;
          const center = S.laneX(lane, centers[i]);
          // 车从入口驶入、从出口驶离；周期副本只用于覆盖镜头两侧的远处路段。
          const first = Math.ceil((left - 2 - center) / lane.length);
          for (let x = center + first * lane.length; x < right + 2; x += lane.length) {
            items.push({x, y, type:'car', kind:lane.kinds[i], dir:lane.dir});
          }
        }
      } else if (row.type === 'rail') {
        drawRail(row, left, right, actor.time);
        for (const side of [-1, 1]) {
          items.push({x: side * 5.08, y, type: 'signal', rail: row.rail, side, sortKey: y + .015});
        }
        const phase = S.railPhase(row.rail, actor.time);
        if (phase.phase === 'train') {
          items.push({x: phase.center, y, type: 'train', dir: phase.cycle.dir, sortKey: y + .02});
        }
      } else if (row.type === 'water') {
        drawWater(row, left, right);
        // V15：冰在急流带内按流相位加速（正常区位置与原版一致）；用同一个 waterFloeInstances 计算视觉位置。
        for (const inst of S.waterFloeInstances(row.water, actor.time, left - 2, right + 2)) {
          const floeIndex = inst.i;
          if (actor.failure === 'carried' && actor.sweep &&
              actor.sweep.y === y && actor.sweep.floeIndex === floeIndex) continue; // 这一块被急流单独甩出
          if (inst.center + inst.len / 2 < left - 1 || inst.center - inst.len / 2 > right + 1) continue;
          items.push({x: inst.center, y, type: 'ice', w: inst.len,
            floeY: y, floeIndex, sortKey: y + .02});
        }
        // V15.1：石墩行整行没有浮冰（floes=[]）；1–3 个独立石墩逐个绘制，玩家始终在最上。
        if (row.water.rocks) for (const rock of row.water.rocks) {
          items.push({x: rock.x, y, type: 'rock', sortKey: y + .017});
        }
      } else {
        drawLawn(y, left, right);
        items.push(...row.edges);
        for (const ob of row.obstacles) items.push({x: ob.x, y, type: ob.type, obstacle: true});
      }
    }
    // V11.2：侧面撞击的扁平小理贴在车身上（后画，盖在车上）；车头撞击的扁平小理
    // 留在地板上，sortKey 比同排车略高 → 先画，让车从它上面开过去。
    if (!(actor.stuck && actor.stuck.done)) {
      items.push({x:actor.x, y:actor.y, type:'li',
        sortKey: actor.failure === 'pace' ? -Infinity
          : actor.stuck ? (actor.stuck.mode === 'front' ? actor.y + .02 : actor.y - .012) : undefined});
      // V12：被急流带走的浮冰与玩家共用加速轨迹，仍画在玩家脚下（sortKey 略高于 li）。
      if (actor.failure === 'carried' && actor.sweep) {
        items.push({x: actor.x + actor.sweep.offsetX, y: actor.sweep.y, type: 'ice', w: actor.sweep.len,
          floeY: actor.sweep.y, floeIndex: actor.sweep.floeIndex, sweep: true, sortKey: actor.sweep.y + .02});
      }
    }
    const visible = [];
    for (const item of items) {
      const position = S.screen(item.x, item.y);
      // V10.2：长列车 21.6 格，中心可能已经出画但车身还有一大段在画内（玩家正黏在车上）。
      // 若仍按中心点视口裁切，整列车会突然消失、玩家看起来悬空；列车一律交给画布裁剪。
      if (item.type !== 'train' && (position.x < -S.view.unit * 1.65 || position.x > S.view.width + S.view.unit * 1.65 ||
          position.y < -S.view.unit * 1.58 || position.y > S.view.height + S.view.unit * 2.9)) continue;
      item.position = position;
      visible.push(item);
    }
    return visible;
  }
  function drawGuideGrid(near, far, actor) {
    const edge = S.world.edge + .5;
    ctx.lineWidth = 1.5 / S.view.unit;
    ctx.strokeStyle = '#fffdf1a1';
    ctx.beginPath();
    for (let x = -edge; x <= edge; x++) {
      ctx.moveTo(x, near - .5);
      ctx.lineTo(x, far + .5);
    }
    for (let y = near; y <= far; y++) {
      ctx.moveTo(-edge, y - .5);
      ctx.lineTo(edge, y - .5);
    }
    ctx.stroke();
    ctx.strokeStyle = '#fff4a1';
    ctx.lineWidth = .046;
    const h = actor.hop;
    const x = h ? h.toX : actor.x;
    const y = h ? h.toY : actor.y;
    ctx.strokeRect(x - .48, y - .48, .96, .96);
  }
  function castShadow(item, actor) {
    const {x, y, type} = item;
    if (type === 'ice') {
      const w = item.w;
      tile('rgba(8,62,108,.32)', x - w * .48 + .05, y - .31, w * .96, .65);
      tile('rgba(8,62,108,.2)', x - w * .38 + .09, y - .25, w * .8, .54);
      return;
    }
    if (type === 'train') {
      tile('rgba(4,19,40,.36)', x - S.RAIL.length / 2 + .12, y - .44, S.RAIL.length, .82);
      return;
    }
    if (type === 'signal') {
      tile('rgba(8,29,38,.26)', x - .12, y - .08, .4, .2);
      return;
    }
    if (type === 'splash' || type === 'rock') return; // 石墩贴图自带水线底座与接触暗部，不能再落到 generic 矩形地面影
    if (S.artMode === 'v5' && type === 'car') {
      const len = S.cars[item.kind].length;
      groundShadow(x + .07, y - .03, len * .59, .46, .36);
      return;
    }
    if (S.artMode === 'v5' && type === 'li') {
      if (actor.failure === 'pace' && (actor.time - actor.endTime) * 1000 >= S.PACE_V11_3.holdEndMs) return;
      // V10.2：黏在车顶时不画脚下的落点光圈/地面影（人已跟车离开原位，光圈会像残留在地面上）。
      if (actor.stuck && !actor.stuck.done) return;
      groundShadow(x + .07, y - .074, .47, .37, .38);
      ctx.lineWidth = .052;
      ctx.strokeStyle = actor.ended ? '#ff6d47' : '#fffdce';
      ctx.beginPath();
      ctx.ellipse(x, y, .468, .448, 0, 0, Math.PI * 2);
      ctx.stroke();
      return;
    }
    if (S.artMode === 'v5' && castParkArtShadow(item)) return;
    if (type.startsWith('house-')) return;
    if (type === 'car') {
      const len = S.cars[item.kind].length;
      tile('#16273866', x - len / 2 + .08, y - .476, len + .075, .852);
      tile('#14233355', x - len / 2 + .026, y - .394, len - .056, .785);
    } else if (type === 'li') {
      ctx.fillStyle = '#24434477';
      ctx.beginPath();
      ctx.ellipse(x + .07, y - .074, .399, .316, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.lineWidth = .052;
      ctx.strokeStyle = actor.ended ? '#ff6d47' : '#fffdce';
      ctx.beginPath();
      ctx.ellipse(x, y, .468, .448, 0, 0, Math.PI * 2);
      ctx.stroke();
    } else if (type === 'pine' || type === 'oak' || type === 'peach' || type === 'lime') {
      tile('#17494033', x - .1, y - .91, 1.03, 1.08);
      tile('#1f5a4140', x - .223, y - .312, .64, .556);
    } else if (type === 'post') {
      tile('#27554144', x - .09, y - .212, .31, .306);
    } else if (type === 'sign') {
      tile('#52433345', x - .82, y - .548, 2.15, .43);
    } else {
      tile('#29563847', x - .38, y - .452, .999, type === 'fence' ? .32 : .72);
    }
  }

  function drawPlayer(item, actor) {
    if (S.artMode === 'v5') return drawPlayerArt(item, actor);
    const t = actor.hop ? actor.hop.progress : 0;
    const jump = .32 * 4 * t * (1 - t);
    const bob = actor.ended ? 0 : .018 * Math.sin(S.sceneTime * 3.7);
    const squash = Math.max(0, 1 - (actor.time - actor.lastHop) / .087);
    const position = S.screen(item.x, item.y, jump + bob + .03 + stuckRideLift(actor));
    const look = actor.facing;
    drawModel('li-' + look, position, () => littleLi(look), 1 - .113 * squash);
    if (!actor.started) {
      const size = S.view.unit * .064;
      const x = position.x - 3.5 * size;
      const y = position.y - S.view.unit * 1.29 + Math.sin(S.sceneTime * 4) * size * .55;
      for (let i = 0; i < 4; i++) {
        tile('#925224', x + i * size, y + (i + .54) * size, (7 - 2 * i) * size, 1.1 * size);
        tile('#ffdb4d', x + i * size, y + i * size, (7 - 2 * i) * size, 1.04 * size);
      }
    }
  }

  // ---- V5 暖阳玩具镇 sprites ----
  // Anchors, display widths and rotations come from the art pack manifest. Rotations
  // are calibrated for the default 53° / 12° camera; the lane tilt is corrected when
  // the camera inspector changes yaw or pitch.
  const defaultRoadTilt = -Math.atan2(Math.sin(radians(12)) * Math.sin(radians(53)), Math.cos(radians(12)));
  // 黑金 L9 两向图的近侧轮心连线并不水平。以实测轮心差纠偏，仍跟随镜头角度。
  const wheelAlignedTilt = {
    'l9-black-left': defaultRoadTilt - Math.atan2(-5.6, 205.6),
    'l9-black-right': defaultRoadTilt - Math.atan2(.5, 208.2)
  };
  function laneTiltDelta() {
    return -Math.atan2(S.view.s * S.view.rise, S.view.c) - defaultRoadTilt;
  }
  function groundShadow(x, y, rx, ry, strength) {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(rx, ry);
    const shade = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
    shade.addColorStop(0, 'rgba(19,31,38,' + strength + ')');
    shade.addColorStop(.48, 'rgba(19,31,38,' + (strength * .9) + ')');
    shade.addColorStop(.78, 'rgba(19,31,38,' + (strength * .42) + ')');
    shade.addColorStop(1, 'rgba(19,31,38,0)');
    ctx.fillStyle = shade;
    ctx.beginPath();
    ctx.arc(0, 0, 1, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
  // ---- V6 第二批街景：接入清单里的树、花坛、绿篱、围栏、路桩、镇牌和两款小屋 ----
  // 贴图以地面锚点定位；low-/mid- 树型继续用同一个 PNG，只按清单缩放画面。
  function parkArtInfo(type) {
    let name = type, variant = null;
    if (type.startsWith('low-') || type.startsWith('mid-')) {
      variant = type.startsWith('low-') ? 'low-' : 'mid-';
      name = type.slice(4);
    }
    const def = S.art.sprites[name];
    if (!def) return null;
    const image = S.artImages.get('sprite:' + name);
    if (!image) return null;
    const variants = S.art.treeVariants;
    const applied = variant && variants && variants.appliesTo.indexOf(name) >= 0 ? variants[variant] : null;
    return {name, def, image, screenScale: applied ? applied.screenScale : null, shadowScale: applied ? applied.shadowScale : null};
  }
  function drawParkArt(item) {
    const info = parkArtInfo(item.type);
    if (!info) return false;
    const {def, image, screenScale} = info;
    const base = S.view.unit * def.screenWidthCells / def.sizePx[0];
    const sx = base * (screenScale ? screenScale[0] : 1);
    const sy = base * (screenScale ? screenScale[1] : 1);
    ctx.save();
    ctx.translate(item.position.x, item.position.y);
    ctx.rotate(radians(def.screenRotationDegrees) + (def.followLaneTilt ? laneTiltDelta() : 0));
    ctx.drawImage(image, -def.anchorPx[0] * sx, -def.anchorPx[1] * sy,
      def.sizePx[0] * sx, def.sizePx[1] * sy);
    ctx.restore();
    S.seenParkTypes.add(item.type);
    return true;
  }
  function castParkArtShadow(item) {
    const info = parkArtInfo(item.type);
    if (!info || !info.def.shadow) return false;
    const shadow = info.def.shadow;
    const scale = info.shadowScale || [1, 1];
    groundShadow(item.x + shadow.offsetCells[0], item.y + shadow.offsetCells[1],
      shadow.radiusCells[0] * scale[0], shadow.radiusCells[1] * scale[1], shadow.strength);
    return true;
  }
  function drawCarArt(item) {
    // V10 车型外观：art.vehicles[kind].left/right → 对应双向贴图；大卡车、警车同表。
    const vehicleDef = S.art.vehicles && S.art.vehicles[item.kind];
    const name = vehicleDef ? vehicleDef[item.dir > 0 ? 'right' : 'left'] : null;
    const def = name ? S.art.sprites[name] : null;
    const image = name ? S.artImages.get('sprite:' + name) : null;
    if (!def || !image) return false;
    const scale = S.view.unit * def.screenWidthCells / def.sizePx[0];
    ctx.save();
    ctx.translate(item.position.x, item.position.y);
    ctx.rotate((wheelAlignedTilt[name] ?? radians(def.screenRotationDegrees)) + laneTiltDelta());
    ctx.drawImage(image, -def.anchorPx[0] * scale, -def.anchorPx[1] * scale,
      def.sizePx[0] * scale, def.sizePx[1] * scale);
    if (item.kind === 'police' && def.beaconPx) {
      // 红蓝警灯交替亮：在原图的灯罩像素坐标上叠一层随场景时钟 6Hz 交替的柔光。
      const phase = S.policeLightPhase();
      const lit = phase === 0 ? def.beaconPx.red : def.beaconPx.blue;
      const rgb = phase === 0 ? '255,58,46' : '40,144,255';
      const x = (lit[0] - def.anchorPx[0]) * scale, y = (lit[1] - def.anchorPx[1]) * scale;
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      const glow = ctx.createRadialGradient(x, y, 0, x, y, scale * 42);
      glow.addColorStop(0, 'rgba(' + rgb + ',1)');
      glow.addColorStop(.26, 'rgba(' + rgb + ',.66)');
      glow.addColorStop(1, 'rgba(' + rgb + ',0)');
      ctx.fillStyle = glow;
      ctx.beginPath(); ctx.arc(x, y, scale * 42, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,.78)';
      ctx.beginPath(); ctx.ellipse(x, y, scale * 9, scale * 5, 0, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
    }
    ctx.restore();
    return true;
  }
  // V10.2：黏车时把玩家抬到车顶——按该车贴图「锚点以上的高度」换算成高度 z；
  // 相机俯角变化时仍按 view.lift 还原，玩家不会陷进车身。
  function stuckRideLift(actor) {
    const stuck = actor.stuck;
    if (!stuck || stuck.done) return 0;
    if (stuck.type === 'car' && stuck.mode !== 'roof') return 0; // V11.2 贴车身 / 趴地板不再抬到车顶
    let def = null;
    if (stuck.type === 'car' && S.art.vehicles) {
      const vehicleDef = S.art.vehicles[stuck.kind];
      const name = vehicleDef ? vehicleDef[stuck.dir > 0 ? 'right' : 'left'] : null;
      def = name ? S.art.sprites[name] : null;
    } else if (stuck.type === 'train') def = S.art.sprites['train-carriage'];
    if (!def || !def.sizePx || !def.sizePx[0]) return 0;
    // 车图带约 -9.6° 的斜向旋转，屋顶线在车身中部比贴图最高点低约三成；
    // 取 .72 让脚正好落在「车身中段」的屋顶线上，而不是悬在最高点上方。
    return def.anchorPx[1] * def.screenWidthCells / def.sizePx[0] * .72 / Math.max(.05, S.view.lift);
  }
  // V11 动作图集（motion-atlas.png 的 8 块 128×128）一律在屏幕坐标里按锚点绘制。
  function drawAtlasFrame(name, px, py, scale = 1, rotationDegrees = 0, opacity = 1, mirrored = false) {
    const image = S.artImages.get('motion:atlas');
    const def = S.motion.atlas.frames[name];
    if (!image || !def || opacity <= 0) return;
    const factor = S.view.unit * def.screenWidthCells / def.rectPx[2] * scale;
    ctx.save();
    ctx.globalAlpha = opacity;
    ctx.translate(px, py);
    if (rotationDegrees) ctx.rotate(radians(rotationDegrees));
    if (mirrored) ctx.scale(-1, 1);
    ctx.drawImage(image, def.rectPx[0], def.rectPx[1], def.rectPx[2], def.rectPx[3],
      -def.anchorPx[0] * factor, -def.anchorPx[1] * factor,
      def.rectPx[2] * factor, def.rectPx[3] * factor);
    ctx.restore();
  }
  // ---- V13 落水演出：美术 water-impact 18 帧序列（背层→角色→前层）+ 线性姿态（见顶部 WATER_FX） ----
  function waterPoseAt(ms) {
    const keys = S.WATER_FX.pose;
    if (ms < 0 || ms > keys[keys.length - 1][0]) return null; // 270ms 后角色已被水面完全盖住
    if (ms <= keys[0][0]) return keys[0].slice(1);
    for (let i = 1; i < keys.length; i++) {
      if (ms <= keys[i][0]) {
        const a = keys[i - 1], b = keys[i];
        const t = (ms - a[0]) / (b[0] - a[0]); // 美术接入说明：pose 用线性插值
        return b.slice(1).map((value, j) => a[j + 1] + (value - a[j + 1]) * t);
      }
    }
    return keys[keys.length - 1].slice(1);
  }
  function drawWaterFx(actor, layer) {
    const ms = (actor.time - actor.endTime) * 1000;
    if (ms < 0 || ms >= S.WATER_FX.durationMs) return;
    const fx = S.art.feedback && S.art.feedback.waterImpact;
    const image = S.artImages.get('feedback:waterImpact');
    if (!fx || !image) return;
    const frame = Math.floor(ms / fx.frameMs);
    if (frame < 0 || frame >= fx.framesPerLayer) return;
    const col = frame % fx.columns;
    const row = Math.floor(frame / fx.columns) + (layer === 'below' ? fx.layerRowOffsets.back : fx.layerRowOffsets.front);
    const u = S.view.unit, p = S.screen(actor.x, actor.y);
    const baseY = p.y + u * .02; // 与角色裁切基准一致：落点水面线
    const factor = u * fx.screenWidthCells / fx.frameSizePx[0];
    ctx.drawImage(image, col * fx.frameSizePx[0], row * fx.frameSizePx[1], fx.frameSizePx[0], fx.frameSizePx[1],
      p.x - fx.anchorPx[0] * factor, baseY - fx.anchorPx[1] * factor,
      fx.frameSizePx[0] * factor, fx.frameSizePx[1] * factor);
  }
  function drawWaterVictim(item, actor, ms) {
    const pose = waterPoseAt(ms);
    if (!pose) return;
    const [down, sx, sy, rot] = pose;
    const def = S.art.sprites['li-' + actor.facing];
    const image = S.artImages.get('sprite:li-' + actor.facing);
    if (!def || !image) return;
    const u = S.view.unit, p = S.screen(item.x, item.y);
    const baseY = p.y + u * .02;
    // 斜视角里的水面不是水平线：沿投影后该行水面的斜率裁切，水面以下的身体被遮掉，
    // 显示出来的是“被水吞没”，不再把整只小理缩成小点。
    const slope = -(S.view.s * S.view.rise) / S.view.c;
    const at = x => baseY + slope * (x - p.x);
    ctx.save();
    ctx.beginPath(); ctx.moveTo(0, at(0)); ctx.lineTo(S.view.width, at(S.view.width));
    ctx.lineTo(S.view.width, 0); ctx.lineTo(0, 0); ctx.closePath(); ctx.clip();
    const scale = u * def.screenWidthCells / def.sizePx[0];
    ctx.translate(p.x, baseY + down * u);
    ctx.rotate(radians(rot)); ctx.scale(sx, sy);
    ctx.drawImage(image, -def.anchorPx[0] * scale, -def.anchorPx[1] * scale,
      def.sizePx[0] * scale, def.sizePx[1] * scale);
    ctx.restore();
  }
  function outlineEllipse(px, py, rx, ry, color, width) {
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.beginPath();
    ctx.ellipse(px, py, rx, ry, -.11, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }
  function drawFailureEffects(actor, layer) {
    if (!actor.ended) return;
    if (actor.failure === 'water') { drawWaterFx(actor, layer); return; }
    const spec = S.FAILURE_MOTION[actor.failure];
    if (!spec) return;
    if (actor.stuck && actor.stuck.done) return;
    const ms = (actor.time - actor.endTime) * 1000;
    const anchor = S.screen(actor.x, actor.y, actor.stuck ? stuckRideLift(actor) : 0);
    const unit = S.view.unit;
    for (const effect of spec.effects || []) {
      if (effect.layer !== layer || ms < effect.startMs || ms > effect.endMs) continue;
      const t = clamp((ms - effect.startMs) / (effect.endMs - effect.startMs), 0, 1);
      const scale = effect.scale[0] + (effect.scale[1] - effect.scale[0]) * t;
      const strength = Math.min(1, .62 + t * 4, (1 - t) * 3);
      drawAtlasFrame(effect.frame, anchor.x + effect.offsetCells[0] * unit,
        anchor.y + effect.offsetCells[1] * unit, scale, 0, strength);
    }
  }
  // 停留超时（V11.2）：秒表(0–198ms) → 250ms 新羊放大入画 → 660ms 撞上 → 受力慢镜到 1200ms
  // → 小理旋着飞出、羊同时加速冲出；1880ms 前小理完全出画，1960ms 露结算，2010ms 收尾。
  function drawPaceRush(actor) {
    if (!actor.ended || actor.failure !== 'pace') return;
    const rush = S.FAILURE_MOTION.pace.rush;
    const holdEnd = rush.holdEndMs ?? rush.contactMs;
    const ms = (actor.time - actor.endTime) * 1000;
    if (ms < rush.startMs || ms > rush.sheepExitMs) return;
    const unit = S.view.unit;
    const anchor = S.screen(actor.x, actor.y);
    const contactX = anchor.x + rush.sheepFootOffsetCells[0] * unit;
    const contactY = anchor.y + rush.sheepFootOffsetCells[1] * unit;
    let sx;
    if (ms <= rush.contactMs) {
      const k = clamp((ms - rush.startMs) / (rush.contactMs - rush.startMs), 0, 1);
      sx = rush.startViewportX * S.view.width + (contactX - rush.startViewportX * S.view.width) * k;
    } else if (ms <= holdEnd) {
      sx = contactX; // 撞到后的短暂停顿：整只羊停在撞点
    } else {
      const k = clamp((ms - holdEnd) / (rush.sheepExitMs - holdEnd), 0, 1);
      sx = contactX + (rush.exitViewportX * S.view.width - contactX) * k * k;
    }
    const image = S.artImages.get('actor:sheepRush');
    const sheet = S.motion.actors.sheepRush;
    if (!image) return;
    drawAtlasFrame(rush.trailFrame, sx - unit * 1.05, contactY - unit * .58, 1, 0, .4);
    groundShadow(sx - unit * .08, contactY - unit * .025, unit * .87, unit * .125, .24);
    // 正式接入口径：冲刺段轮播前两帧（蹬地、腾空），撞上及撞停固定用低头撞击帧。
    const contactFrame = sheet.contactFrameIndex ?? Math.max(0, sheet.framesPx.length - 1);
    const runFrames = Math.max(1, contactFrame);
    const frame = ms < rush.contactMs
      ? Math.floor(Math.max(0, ms - rush.startMs) / sheet.frameDurationMs) % runFrames
      : contactFrame;
    const rect = sheet.framesPx[frame];
    const factor = unit * sheet.screenWidthCells * S.PACE_V11_3.sheepScale / rect[2];
    ctx.save();
    ctx.translate(sx, contactY);
    ctx.drawImage(image, rect[0], rect[1], rect[2], rect[3],
      -sheet.anchorPx[0] * factor, -sheet.anchorPx[1] * factor, rect[2] * factor, rect[3] * factor);
    ctx.restore();
  }
  // V11.2 撞击瞬间的“力度”层：暖白闪光、两圈冲击波、16 道短促放射线；全在屏幕坐标。
  function drawPaceImpact(actor) {
    if (!actor.ended || actor.failure !== 'pace') return;
    const P = S.PACE_V11_3;
    const ms = (actor.time - actor.endTime) * 1000;
    if (ms < P.contactMs || ms > P.contactMs + P.ringMs + 60) return;
    const unit = S.view.unit;
    const anchor = S.screen(actor.x, actor.y);
    const cx = anchor.x + unit * P.hitX, cy = anchor.y + unit * P.hitY;
    const since = ms - P.contactMs;
    const t = clamp(since / P.ringMs, 0, 1);
    if (since <= P.flashMs) {
      const f = 1 - since / P.flashMs;
      ctx.save();
      ctx.fillStyle = 'rgba(255,248,218,' + (.46 * f * f) + ')';
      ctx.fillRect(0, 0, S.view.width, S.view.height);
      ctx.restore();
    }
    ctx.save();
    for (let i = 0; i < 2; i++) {
      const ti = clamp(t * 1.25 - i * .22, 0, 1);
      if (ti <= 0 || ti >= 1) continue;
      const rad = unit * (.2 + 1.3 * Math.pow(ti, .58));
      ctx.globalAlpha = (1 - ti) * (i ? .5 : .92);
      ctx.strokeStyle = i ? '#ffd66f' : '#fff9e3';
      ctx.lineWidth = Math.max(1.5, unit * (.038 * (1 - ti) + .006));
      ctx.beginPath();
      ctx.ellipse(cx, cy, rad, rad * .64, 0, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.globalAlpha = Math.max(0, 1 - t) * .75;
    ctx.strokeStyle = '#fff6cf';
    ctx.lineCap = 'round';
    for (let i = 0; i < 16; i++) {
      const ang = (i / 16) * Math.PI * 2 + (i % 2) * .09;
      const outer = unit * (.72 + .9 * Math.pow(t, .5)) * (i % 2 ? .78 : 1);
      const inner = outer - unit * (.09 + .26 * (1 - t)) * (i % 3 ? 1 : .7);
      ctx.lineWidth = Math.max(1.4, unit * .022);
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(ang) * inner, cy + Math.sin(ang) * inner * .68);
      ctx.lineTo(cx + Math.cos(ang) * outer, cy + Math.sin(ang) * outer * .68);
      ctx.stroke();
    }
    ctx.restore();
  }
  // ---- V13（g-group#573 第 6 条）：历史最高彩带 + 理想同学庆祝（素材与时间轴来自游戏美术）----
  // 彩带按 screen(-4.5, recordY) → screen(4.5, recordY) 拉伸旋转贴地，中心对齐素材第 20 像素；
  // 在地形之后、车辆和浮冰之前绘制。标签用 DOM 以保字体清晰；庆祝用美术交付的 1.26s 样式。
  function recordLineInfo(actor) {
    const record = actor && actor.record;
    if (!record || record.priorBest <= 0 || actor.demo || actor.tutorial) return null;
    const sinceTie = record.tiedAt === null ? null : (actor.time - record.tiedAt) * 1000;
    const sinceBreak = record.brokenAt === null ? null : (actor.time - record.brokenAt) * 1000;
    return {record, lineY: record.priorBest, sinceTie, sinceBreak};
  }
  function drawRecordRibbon(actor) {
    const info = recordLineInfo(actor);
    if (!info) return;
    const {record, lineY, sinceBreak} = info;
    if (record.broken && sinceBreak !== null && sinceBreak >= S.RECORD_FX.splitMs) return;
    const fx = S.art.feedback && S.art.feedback.recordRibbon;
    const image = S.artImages.get('feedback:recordRibbon');
    const u = S.view.unit;
    const a = S.screen(-S.RECORD_FX.lineHalfWidth, lineY), b = S.screen(S.RECORD_FX.lineHalfWidth, lineY);
    if (Math.max(a.x, b.x) < -u * 2 || Math.min(a.x, b.x) > S.view.width + u * 2 ||
        Math.max(a.y, b.y) < -u * 1.5 || Math.min(a.y, b.y) > S.view.height + u * 1.5) return;
    const angle = Math.atan2(b.y - a.y, b.x - a.x), length = Math.hypot(b.x - a.x, b.y - a.y);
    const height = S.RECORD_FX.screenHeightCells * u;
    ctx.save();
    ctx.setTransform(S.view.dpr, 0, 0, S.view.dpr, 0, 0); // 本段在屏幕 CSS 像素里按接入口径旋转贴地
    ctx.translate(a.x, a.y); ctx.rotate(angle);
    let glow = 0;
    if (record.tied) {
      const age = info.sinceTie === null ? 9999 : info.sinceTie;
      glow = age >= 0 && age < S.RECORD_FX.tieMs ? 1 - age / S.RECORD_FX.tieMs : .30;
    }
    if (glow > 0) {
      const band = ctx.createLinearGradient(0, 0, length, 0);
      band.addColorStop(0, 'rgba(255,214,97,0)'); band.addColorStop(.13, 'rgba(255,222,116,.76)');
      band.addColorStop(.5, 'rgba(255,247,196,.95)'); band.addColorStop(.87, 'rgba(255,222,116,.76)');
      band.addColorStop(1, 'rgba(255,214,97,0)');
      ctx.globalAlpha = .28 + .5 * glow; ctx.fillStyle = band;
      ctx.fillRect(-length * .02, -height * .95, length * 1.04, height * 1.9);
      ctx.globalAlpha = 1;
    }
    if (image && fx) {
      const w = fx.sizePx[0], h = fx.sizePx[1], cy = fx.centerlinePx * (height / h);
      if (record.broken && sinceBreak !== null) {
        // 彩带被冲破：从玩家越线时的通道向两侧拉开，然后淡出。
        const p = clamp(sinceBreak / S.RECORD_FX.splitMs, 0, 1);
        const ease = 1 - Math.pow(1 - p, 2);
        const frac = clamp(((record.splitX ?? 0) + S.RECORD_FX.lineHalfWidth) / (2 * S.RECORD_FX.lineHalfWidth), .08, .92);
        const cut = w * frac, shift = ease * length * .10;
        ctx.globalAlpha = Math.max(0, 1 - p * p);
        ctx.drawImage(image, 0, 0, cut, h, -shift, -cy, cut * length / w, height);
        ctx.drawImage(image, cut, 0, w - cut, h, cut * length / w + shift, -cy, (w - cut) * length / w, height);
        ctx.globalAlpha = 1;
      } else {
        ctx.drawImage(image, 0, -cy, length, height);
      }
    } else {
      // 素材加载失败时的矢量兜底：仍是细金带，不依赖网络。
      ctx.lineCap = 'round'; ctx.strokeStyle = '#e5a036'; ctx.lineWidth = height * .5;
      ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(length, 0); ctx.stroke();
      ctx.strokeStyle = '#ffe696'; ctx.lineWidth = height * .24;
      ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(length, 0); ctx.stroke();
    }
    ctx.restore();
  }
  function hideRecordMarker() {
    const el = $('recordMarker');
    if (el) el.hidden = true;
  }
  function updateRecordMarker(actor) {
    const el = $('recordMarker');
    if (!el) return;
    const info = recordLineInfo(actor);
    if (!info || S.panel || (info.record.broken && info.sinceBreak !== null)) { el.hidden = true; return; }
    const u = S.view.unit;
    const anchor = S.screen(1.85, info.lineY);
    if (anchor.y < -u * .8 || anchor.y > S.view.height + u * .9) { el.hidden = true; return; }
    if (S.recordMarkerPrior !== info.record.priorBest) {
      S.recordMarkerPrior = info.record.priorBest;
      el.textContent = '历史最高 ' + info.record.priorBest + ' 步';
    }
    el.hidden = false;
    const reached = info.record.tied ? 'true' : 'false';
    if (el.dataset.reached !== reached) el.dataset.reached = reached;
    const w = el.offsetWidth || 120, h = el.offsetHeight || 30;
    const margin = Math.max(8, u * .12);
    el.style.left = clamp(anchor.x, margin + w / 2, S.view.width - margin - w / 2).toFixed(1) + 'px';
    el.style.top = Math.max(margin + h, anchor.y - u * .03).toFixed(1) + 'px';
  }
  // 教学手势：屏幕坐标的手指以 950 ms 为周期从箭头处滑出一段；地面落点圈/地钉标出目标格。
  function drawTutorialGuide(actor) {
    if (!S.inTutorial() || S.game.tutorial.phase !== 'practice') return;
    const direction = S.tutorialGuidance();
    if (!direction) return;
    const unit = S.view.unit;
    const foot = S.screen(actor.x, actor.y);
    const screenDirection = {up: [0, -1, 0], down: [0, 1, 180], left: [-1, 0, -90], right: [1, 0, 90]};
    const [dx, dy, heading] = screenDirection[direction];
    if (actor.hop) return;
    const target = S.screen(Math.round(actor.x) + S.vectors[direction][0], Math.round(actor.y) + S.vectors[direction][1]);
    drawAtlasFrame('route-stud', target.x, target.y, .88, 0, 1);
    outlineEllipse(target.x, target.y, unit * .30, unit * .19, '#fff0a7', Math.max(2, unit * .029));
    const gesture = S.TUT.gesture;
    const phase = wrap((S.game.time - S.game.tutorial.gestureEpoch) * 1000, gesture.periodMs);
    const step = smooth(clamp((phase - gesture.touchMs) / (gesture.swipeUntilMs - gesture.touchMs), 0, 1));
    const opacity = phase <= gesture.swipeUntilMs ? 1
      : clamp((gesture.fadeUntilMs - phase) / (gesture.fadeUntilMs - gesture.swipeUntilMs), 0, 1);
    const arrowX = foot.x + clamp(unit * .95, 42, 90);
    const arrowY = foot.y - clamp(unit * 1.37, 63, 143);
    const distance = clamp(unit * gesture.distanceCells, gesture.minimumCssPixels, 74);
    drawAtlasFrame('tutorial-arrow', arrowX + dx * distance * .43, arrowY + dy * distance * .43, 1, heading, .94);
    if (opacity > 0) {
      const px = arrowX + dx * distance * step;
      const py = arrowY + dy * distance * step;
      outlineEllipse(px, py, Math.max(9, unit * .19), Math.max(8, unit * .17), '#fff5bc', Math.max(2, unit * .027));
      drawAtlasFrame('tutorial-hand', px, py, 1, 0, opacity);
    }
  }
  // ---- V12 撞车后的压扁小理：侧撞随车贴门（li-flat-side），背撞留在地板（li-flat-rear） ----
  // 两张图在接触时就使用，按碰撞瞬间做一次很短的挤压回弹；侧撞按来车方向镜像受力点。
  function drawTrafficVictim(item, actor, ms) {
    const stuck = actor.stuck;
    const unit = S.view.unit;
    const side = stuck.mode === 'side';
    const name = side ? 'li-flat-side' : 'li-flat-rear';
    const def = S.art.sprites[name], image = S.artImages.get('sprite:' + name);
    if (!def || !image) return;
    const hit = Math.exp(-ms / 70);
    const wobble = Math.exp(-ms / 150) * Math.sin(ms / 52);
    const sx = 1 + hit * S.TRAFFIC_FX.impactWiden - wobble * S.TRAFFIC_FX.impactWiden * .3;
    const sy = 1 - hit * S.TRAFFIC_FX.impactSquash + wobble * S.TRAFFIC_FX.impactSquash * .45;
    // 车图锚点在两轮之间。把接触处收进近侧车门，尤其避免撞到车尾时半个身子悬在外面。
    // 只改画面位置，保留实际碰撞点和同一辆车的运动轨迹。
    const room = Math.max(0, S.cars[stuck.kind].length / 2 - .84);
    const slide = side ? (clamp(stuck.offset, -room, room) - stuck.offset) * smooth(clamp(ms / 90, 0, 1)) : 0;
    const p = S.screen(item.x + slide, item.y);
    const mirror = side && stuck.dir < 0 ? -1 : 1; // 默认图是左边受力；来车从右向左时镜像
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.rotate(defaultRoadTilt + laneTiltDelta());
    if (side) {
      ctx.translate(0, -unit * .018);
    } else {
      ctx.fillStyle = 'rgba(15,29,38,.24)';
      ctx.beginPath();
      ctx.ellipse(0, unit * .015, unit * .44 * sx, unit * .075, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    const scale = unit * def.screenWidthCells / def.sizePx[0];
    ctx.scale(mirror * sx, sy);
    ctx.drawImage(image, -def.anchorPx[0] * scale, -def.anchorPx[1] * scale,
      def.sizePx[0] * scale, def.sizePx[1] * scale);
    ctx.restore();
  }
  function roundRectPath(x, y, w, h, r) {
    const rr = Math.min(r, Math.abs(w) / 2, Math.abs(h) / 2);
    ctx.beginPath();
    ctx.moveTo(x + rr, y);
    ctx.lineTo(x + w - rr, y); ctx.quadraticCurveTo(x + w, y, x + w, y + rr);
    ctx.lineTo(x + w, y + h - rr); ctx.quadraticCurveTo(x + w, y + h, x + w - rr, y + h);
    ctx.lineTo(x + rr, y + h); ctx.quadraticCurveTo(x, y + h, x, y + h - rr);
    ctx.lineTo(x, y + rr); ctx.quadraticCurveTo(x, y, x + rr, y);
    ctx.closePath();
  }
  // 双人模式：给同一只小理的帽带换上蓝/橙队伍色，既不改精灵也不复制资源；随跳跃、挤压一起变换。
  function drawVersusAccessory(actor, def, scale) {
    const palette = S.VERSUS.players[actor.versusIndex];
    if (!palette || actor.ended) return;
    const centerX = (-def.anchorPx[0] + def.sizePx[0] * .5) * scale;
    const centerY = (-def.anchorPx[1] + def.sizePx[1] * .335) * scale;
    const width = def.sizePx[0] * scale * .55;
    const height = def.sizePx[1] * scale * .14;
    const inset = Math.max(.7, scale * 2.2);
    ctx.save();
    ctx.fillStyle = palette.dark;
    roundRectPath(centerX - width / 2, centerY - height / 2, width, height, height / 2);
    ctx.fill();
    ctx.fillStyle = palette.accent;
    roundRectPath(centerX - width / 2 + inset, centerY - height / 2 + inset,
      width - inset * 2, height - inset * 2, Math.max(1, height / 2 - inset));
    ctx.fill();
    ctx.fillStyle = '#fff9dd';
    ctx.beginPath();
    ctx.arc(centerX, centerY, Math.max(1.2, height * .21), 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
  function drawPlayerArt(item, actor) {
    if (actor.ended && actor.failure === 'traffic' && actor.stuck && actor.stuck.mode) {
      drawTrafficVictim(item, actor, (actor.time - actor.endTime) * 1000);
      return;
    }
    if (actor.ended && actor.failure === 'water') {
      drawWaterVictim(item, actor, (actor.time - actor.endTime) * 1000);
      return;
    }
    const t = actor.hop ? actor.hop.progress : 0;
    const jump = .32 * 4 * t * (1 - t);
    const bob = actor.ended ? 0 : .018 * Math.sin(S.sceneTime * 3.7);
    const squash = Math.max(0, 1 - (actor.time - actor.lastHop) / .087);
    const unit = S.view.unit;
    const riding = !!(actor.stuck && !actor.stuck.done);
    const lift = actor.stuck ? stuckRideLift(actor) : 0;
    let position = S.screen(item.x, item.y, jump + bob + .03 + lift);
    const bumped = Math.max(0, 1 - (actor.time - (actor.bumped ?? -1)) / .22);
    if (bumped > 0 && !actor.ended) position.x += Math.sin(bumped * 20) * unit * bumped * .07;
    // 听见羊叫时转向左前方，撞击特写能同时看见两张脸。
    const startled = actor.failure === 'pace' && (actor.time - actor.endTime) * 1000 >= S.PACE_V11_3.enterMs;
    const name = 'li-' + (startled ? 'down' : actor.facing);
    const def = S.art.sprites[name];
    const image = S.artImages.get('sprite:' + name);
    const scale = unit * def.screenWidthCells / def.sizePx[0];
    const failSpec = actor.ended ? S.FAILURE_MOTION[actor.failure] : null;
    const failMs = actor.ended ? (actor.time - actor.endTime) * 1000 : 0;
    let dxCells = 0, dyCells = 0, sx = 1, sy = 1, rot = 0, alpha = 1, mirror = 1;
    let clipWater = null, skip = false;
    if (failSpec) {
      // 失败动作锚点：车顶/火车顶带 stuckRideLift，其余是地面、冰边或水面。
      position = S.screen(item.x, item.y, lift);
      const pose = S.sampleKeys(failSpec.pose, Math.min(failMs, failSpec.durationMs));
      [dxCells, dyCells, sx, sy, rot, alpha] = pose;
      if (failSpec.anchor === 'carRoof' || failSpec.anchor === 'trainRoof') {
        mirror = actor.stuck && actor.stuck.dir < 0 ? -1 : 1; // 正向横偏/旋转随来车方向镜像
      }
      if (actor.failure === 'carried' && actor.sweep) mirror = actor.sweep.side;
      if (actor.failure === 'water') clipWater = S.screen(item.x, item.y).y + unit * .035;
      if (actor.failure === 'pace' && failMs >= (S.FAILURE_MOTION.pace.rush.flyStartMs ?? S.FAILURE_MOTION.pace.rush.contactMs)) {
        const rush = S.FAILURE_MOTION.pace.rush;
        if (failMs >= rush.playerExitMs) skip = true;
        else {
          const anchor = S.screen(item.x, item.y);
          const launch = S.sampleKeys(failSpec.pose, rush.flyStartMs);
          const startX = anchor.x + launch[0] * unit;
          const startY = anchor.y + launch[1] * unit;
          const k = clamp((failMs - rush.flyStartMs) / (rush.playerExitMs - rush.flyStartMs), 0, 1);
          const travel = Math.max(rush.playerMinTravelCells, (S.view.width - startX) / unit + 1.4);
          position = {x: startX, y: startY};
          dxCells = travel * k;
          dyCells = -4 * rush.playerApexCells * k * (1 - k);
          rot = launch[4] + (rush.playerSpinDegrees - launch[4]) * k;
          sx = 1; sy = 1; alpha = 1; mirror = 1;
        }
      }
    } else if (S.introActive()) {
      [dxCells, dyCells, sx, sy, rot, alpha] = S.sampleKeys(S.motion.intro.pose, actor.time * 1000);
    } else {
      sy = 1 - .113 * squash;
    }
    if (skip) return;
    ctx.save();
    if (clipWater !== null) { ctx.beginPath(); ctx.rect(0, 0, S.view.width, clipWater); ctx.clip(); }
    ctx.globalAlpha = alpha;
    ctx.translate(position.x + dxCells * unit * mirror, position.y + dyCells * unit);
    ctx.rotate(radians(def.screenRotationDegrees + rot * mirror));
    ctx.scale(sx, sy);
    ctx.drawImage(image, -def.anchorPx[0] * scale, -def.anchorPx[1] * scale,
      def.sizePx[0] * scale, def.sizePx[1] * scale);
    drawVersusAccessory(actor, def, scale);
    ctx.restore();
    if (!actor.started && !actor.tutorial && !actor.ended) {
      const size = unit * .064;
      const x = position.x + dxCells * unit * mirror - 3.5 * size;
      const y = position.y + dyCells * unit - unit * 1.29 + Math.sin(S.sceneTime * 4) * size * .55;
      for (let i = 0; i < 4; i++) {
        tile('#925224', x + i * size, y + (i + .54) * size, (7 - 2 * i) * size, 1.1 * size);
        tile('#ffdb4d', x + i * size, y + i * size, (7 - 2 * i) * size, 1.04 * size);
      }
    }
  }
  function drawScene() {
    const {width, height, dpr, unit, c, s, rise} = S.view;
    const offsetX = Math.round((S.view.offsetX || 0) * dpr);
    // 双人分屏时，每个半屏先在画布上裁出自己的那块再画；所有 screen() 坐标仍从半屏左上角起算。
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.beginPath();
    ctx.rect(Math.round((S.view.offsetX || 0) * dpr), 0, Math.round(width * dpr), Math.round(height * dpr));
    ctx.clip();
    ctx.setTransform(dpr, 0, 0, dpr, offsetX, 0);
    if (S.artMode === 'loading') {
      ctx.fillStyle = '#a8cf66';
      ctx.fillRect(0, 0, width, height);
      ctx.restore();
      return;
    }
    const actor = S.subject(), eye = S.viewpoint();
    const originRow = Math.floor(eye.y);
    const center = S.screen(0, originRow);
    const dx = Math.max(S.view.anchorX, width - S.view.anchorX) / unit;
    const dy = S.view.anchorY / (unit * rise);
    const rear = (height - S.view.anchorY) / (unit * rise);
    const extent = c * dx + s * Math.max(dy, rear) + 2;
    const bounds = {
      left: Math.floor(eye.x - extent), right: Math.ceil(eye.x + extent),
      near: Math.floor(eye.y - rear * c - dx * s) - 4,
      far: Math.ceil(eye.y + dy * c + dx * s) + 2
    };
    ctx.fillStyle = '#a4d469';
    ctx.fillRect(0, 0, width, height);
    // V15 撞车轻震：撞车声触发后 150ms、约 5px 峰值、快速衰减；相机/逻辑坐标不动，只平移这一 actor 的绘制。
    // 双人分屏时 drawVersusScene 对每个 actor 各调一次 drawScene，自然只有被撞那半屏震。
    if (actor && actor.shake) {
      const sh = actor.shake, ms = (actor.time - sh.start) * 1000;
      if (ms >= 0 && ms < sh.durationMs) {
        const fall = Math.pow(1 - ms / sh.durationMs, 1.6);
        ctx.translate(Math.sin(ms * .11) * sh.amplitudePx * fall,
          Math.sin(ms * .17 + .7) * sh.amplitudePx * .62 * fall);
      }
    }
    ctx.save();
    ctx.transform(unit * c, -unit * s * rise, -unit * s, -unit * c * rise, center.x, center.y);
    ctx.translate(0, -originRow);
    const items = collectObjects(bounds, actor);
    if (S.config.grid) drawGuideGrid(bounds.near, bounds.far, actor);
    for (const item of items) castShadow(item, actor);
    ctx.restore();
    drawRecordRibbon(actor); // 在车辆/浮冰之前、地面之后
    items.sort((a,b) => (b.sortKey ?? b.y) - (a.sortKey ?? a.y) || b.x - a.x);
    let belowDrawn = false;
    for (const item of items) {
      if (item.type === 'li') {
        if (!belowDrawn) { drawFailureEffects(actor, 'below'); belowDrawn = true; }
        drawPlayer(item, actor);
      }
      else if (item.type === 'car') {
        if (S.artMode === 'v5') drawCarArt(item);
        else drawModel(item.kind + item.dir, item.position, () => vehicle(item.kind, item.dir));
      } else if (item.type === 'ice') {
        drawIceItem(item);
      } else if (item.type === 'rock') {
        drawRockItem(item);
      } else if (item.type === 'train') {
        drawTrainItem(item);
      } else if (item.type === 'signal') {
        drawSignal(item, actor);
      } else if (item.type === 'splash') {
        continue;
      } else if (S.artMode === 'v5') {
        // 可选装饰（树、花坛、小屋、充电桩）尚未解码完成时，本帧先略过它，下一帧到位即出现。
        // 不能退回 parkModel：它没有 house-*/charger 分支，会因取不到色表而抛异常并中断整条 rAF。
        drawParkArt(item);
      } else {
        if (item.type.startsWith('house-')) continue;
        drawModel(item.type, item.position, () => parkModel(item.type));
      }
    }
    if (!belowDrawn) drawFailureEffects(actor, 'below');
    drawPaceRush(actor);
    drawFailureEffects(actor, 'above');
    drawTutorialGuide(actor);
    drawPaceImpact(actor);
    updateRecordMarker(actor);
    ctx.restore();
  }
  function drawVersusScene() {
    ctx.setTransform(S.screenDpr, 0, 0, S.screenDpr, 0, 0);
    ctx.fillStyle = '#a4d469';
    ctx.fillRect(0, 0, S.screenWidth, S.screenHeight);
    for (let index = 0; index < 2; index++) {
      S.withActorState(index, () => S.withVersusView(index, () => drawScene()));
    }
  }

  Object.assign(S, { drawScene, drawVersusScene, hideRecordMarker, laneTiltDelta });
}

module.exports = { installScene };
  };
  __modules["core/engine-audio.js"] = function (module, exports, __require) {
'use strict';
// V15 引擎/警笛的声音规则（纯函数，不碰 DOM）：按与玩家的相对距离给循环声部调音量。
// 单一声部管理在 audio.js：每种声部只保留最靠近的一辆（不会多车叠加）；铁路预警铃响时再乘 duckFactor。
const ENGINE_AUDIO = Object.freeze({
  gain: Object.freeze({police: .50, truck: .78}), // V15.2：卡车全距离增益统一 ×1.5（.52→.78），警车不变
  near: Object.freeze({police: 1.5, truck: 1.8}),   // 格；≤near 满音量
  far: Object.freeze({police: 8.0, truck: 8.5}),    // 格；≥far 听不到
  duckFactor: .5                                    // 铁路预警期间让位
});

// 平滑 (smoothstep) 距离曲线：远=0 → 靠近渐强 → near 内达到 1 → 驶离原路减弱回 0。
function engineGainAt(kind, distance) {
  const near = ENGINE_AUDIO.near[kind], far = ENGINE_AUDIO.far[kind];
  if (!(near > 0) || !(far > near)) return 0;
  if (distance <= near) return 1;
  if (distance >= far) return 0;
  const t = (far - distance) / (far - near);
  return t * t * (3 - 2 * t);
}

module.exports = { ENGINE_AUDIO, engineGainAt };
  };
  __modules["audio.js"] = function (module, exports, __require) {
'use strict';
// 音频：BGM / 音效 / 警笛的加载、解锁、混音与按游戏时钟触发的音效事件（火车铃、过车、警笛）。
// 只读 S 上的状态（game/terrain/rowCache/view）；所有浏览器音频 API 都收在这个文件里。
const { $ } = __require("dom.js");
const { clamp } = __require("core/util.js");
const { ENGINE_AUDIO, engineGainAt } = __require("core/engine-audio.js");

function installAudio(S) {
  const motion = S.motion;
  const audioPack = S.audioPack;
  // 音频分级：BGM 最先发请求；high 是开局最常用的跳跃/预警/碰撞，other 随后，
  // low 的破纪录两段仍等首次开局才加载。它们都不阻塞首页按钮，也不计入进度权重。
  const AUDIO_TIERS = Object.freeze({
    bgm: ['bgm'],
    high: ['hop', 'rail-bell', 'train-pass', 'traffic-hit'],
    other: ['ice-step', 'water-splash', 'police', 'truck-engine', 'pace-tick', 'sheep-baa', 'sheep-hit', 'rapids-sweep'],
    low: ['record-line', 'record-break']
  });
  const AUDIO_TIER_BY_NAME = {};
  for (const [tier, names] of Object.entries(AUDIO_TIERS)) for (const name of names) AUDIO_TIER_BY_NAME[name] = tier;
  const audioStageOf = name => {
    const tier = AUDIO_TIER_BY_NAME[name];
    if (tier === 'bgm') return 'p2-bgm';
    if (tier === 'high') return 'p2-urgent';
    if (tier === 'other') return 'p3-other';
    return 'p3-deferred';
  };

  // ---- V11 音频：点击「开始游戏」解锁 AudioContext；8 段音频全部随离线页内嵌 ----
  // BGM 整段循环、较低增益铺底；铁路预警/过车时暂降约 4 dB；界面静音控制主增益。
  // 预警/过车/警笛都是可见区事件：按时间轴逐拍触发，暂停或离开前台时随游戏时钟一起停，
  // 不会在恢复时把漏掉的拍子一次性补播。
  const sound = {
    ctx: null, master: null, bgmGain: null, bgmSource: null, unlocked: false, muted: false,
    buffers: new Map(), loading: new Map(), decoding: null, decoded: false, decodeErrors: [],
    counts: {}, log: [], railWhistles: new Set(), trainPlayed: new Set(), police: null,
    bgmStarted: false, bgmStartCount: 0, bgmStartContextTime: null, duckUntil: 0, engineDuckUntil: 0,
    sourceStarts: 0, sfx: new Set()
  };
  try { sound.muted = S.storage.getItem('liroad-muted-v1') === '1'; } catch {}
  // V12：音频不再以 data: URI 内嵌，也不在点击开始后一口气解码全部。改成按 URL 取文件，
  // 首次需要时解码；实际会触发的 11 段在解锁后并行预取。
  // 直接双击 file:// 时 fetch 会被 Chrome 的 CORS 拦下：此时按段懒载 fallbackSrc（独立 JS
  // 文件里的 base64，仅文件协议/取文件失败才请求），绕开 fetch 仍用 WebAudio 正常解码。
  const audioFallbackLoads = new Map();
  function loadAudioFallback(name) {
    const cache = window.__LIROAD_AUDIO_BYTES__;
    if (cache && cache[name]) return Promise.resolve(cache[name]);
    if (audioFallbackLoads.has(name)) return audioFallbackLoads.get(name);
    const entry = S.audioPack[name], target = entry && entry.fallbackSrc;
    if (!target) return Promise.resolve(null);
    const loading = new Promise(resolve => {
      const script = document.createElement('script');
      script.src = target;
      script.onload = () => resolve((window.__LIROAD_AUDIO_BYTES__ || {})[name] || null);
      script.onerror = () => { audioFallbackLoads.delete(name); resolve(null); };
      document.head.appendChild(script);
    });
    audioFallbackLoads.set(name, loading);
    return loading;
  }
  function audioBytesFromBase64(text) {
    const raw = atob(text), bytes = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
    return bytes.buffer;
  }
  const audioBytesLoads = new Map();
  // V14：先只下载字节，不依赖 AudioContext 是否已被浏览器解锁；BGM 用 high priority 排在最前。
  function prefetchAudioBytes(name, priority) {
    if (audioBytesLoads.has(name)) return audioBytesLoads.get(name);
    const entry = S.audioPack[name];
    if (!entry) return Promise.resolve(null);
    if (!S.audioLoadLogged.has(name)) {
      S.audioLoadLogged.add(name);
      S.logLoad('audio', name, audioStageOf(name));
    }
    const loading = (async () => {
      try {
        if (location.protocol === 'file:') {
          const packed = await loadAudioFallback(name);
          return packed ? audioBytesFromBase64(packed) : null;
        }
        const tuning = (S.boot && S.boot.tuning) || {};
        const attempts = Math.max(1, Number(tuning.audioAttempts) || 2);
        const timeoutMs = Math.max(100, Number(tuning.audioTimeoutMs) || 12000);
        const baseDelay = Math.max(0, Number(tuning.audioRetryDelayMs) || 350);
        for (let attempt = 1; attempt <= attempts; attempt++) {
          const controller = typeof AbortController === 'function' ? new AbortController() : null;
          const timer = setTimeout(() => { if (controller) controller.abort(); }, timeoutMs);
          try {
            const init = controller ? { signal: controller.signal } : {};
            if (priority === 'high') init.priority = 'high';
            const response = await fetch(entry.src, init);
            if (!response.ok) throw new Error('HTTP ' + response.status);
            const bytes = await response.arrayBuffer();
            clearTimeout(timer);
            return bytes;
          } catch (networkError) {
            clearTimeout(timer);
            if (attempt < attempts) {
              if (typeof S.logLoad === 'function') S.logLoad('retry', 'audio:' + name, 'network#' + attempt);
              await new Promise(resolve => setTimeout(resolve, baseDelay * attempt));
            }
          }
        }
        // 重试用尽后仍保留原有离线兜底脚本；失败只影响声音，不阻塞首页或开局。
        const packed = await loadAudioFallback(name);
        return packed ? audioBytesFromBase64(packed) : null;
      } catch { return null; }
    })();
    audioBytesLoads.set(name, loading);
    return loading;
  }
  function ensureAudioContext() {
    if (sound.ctx) return sound.ctx;
    const AudioCtor = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtor) return null;
    try {
      sound.ctx = new AudioCtor();
      sound.master = sound.ctx.createGain();
      sound.master.gain.value = sound.muted ? 0 : 1;
      sound.master.connect(sound.ctx.destination);
      sound.bgmGain = sound.ctx.createGain();
      sound.bgmGain.gain.value = 0;
      sound.bgmGain.connect(sound.master);
      // unlocked 只表示「浏览器允许这页出声」；真实是否发声还看 state/currentTime/增益。
      sound.ctx.onstatechange = () => {
        if (sound.ctx && sound.ctx.state === 'running') sound.unlocked = true;
      };
      if (sound.ctx.state === 'running') sound.unlocked = true;
    } catch { sound.ctx = null; return null; }
    return sound.ctx;
  }
  function loadAudioBuffer(name) {
    if (sound.buffers.has(name)) return Promise.resolve(sound.buffers.get(name));
    if (sound.loading.has(name)) return sound.loading.get(name);
    const entry = S.audioPack[name];
    if (!entry) return Promise.resolve(null);
    const promise = (async () => {
      try {
        const ctx = ensureAudioContext();
        if (!ctx) throw new Error('AudioContext 不可用');
        let bytes = await prefetchAudioBytes(name);
        if (!bytes) throw new Error('音频不可用：' + name);
        const buffer = await ctx.decodeAudioData(bytes.slice(0));
        sound.buffers.set(name, buffer);
        if (Object.keys(S.audioPack).every(key => sound.buffers.has(key) || sound.decodeErrors.includes(key))) {
          sound.decoded = Object.keys(S.audioPack).every(key => sound.buffers.has(key));
        }
        if (name === 'bgm') startBgm();
        return buffer;
      } catch (error) {
        if (!sound.decodeErrors.includes(name)) sound.decodeErrors.push(name);
        return null;
      } finally {
        sound.loading.delete(name);
      }
    })();
    sound.loading.set(name, promise);
    return promise;
  }
  function unlockAudio() {
    ensureAudioContext();
    if (!sound.ctx) return;
    sound.unlocked = true;
    if (sound.ctx.state === 'suspended') {
      try { const pending = sound.ctx.resume(); if (pending && typeof pending.catch === 'function') pending.catch(() => {}); } catch {}
    }
    if (sound.buffers.has('bgm')) startBgm();
    else loadAudioBuffer('bgm').then(startBgm);
  }
  // V15.1：浏览器自动播放被拦时，不进平台绕过；任何首次**可信**手势都尝试恢复（含首页空白、键盘）。
  // 监听用 capture + passive，不 preventDefault / stopPropagation，不影响按钮与游戏输入。
  // #747 修订：静音控件（含其子 canvas）必须先尊重静音。此手势不在这里抢跑 resume，
  // 留给按钮 onclick=toggleSound 先写 muted / masterGain=0，再由 toggleSound 按需解锁。
  function soundToggleTarget(event) {
    const target = event && event.target;
    return !!(target && typeof target.closest === 'function' && target.closest('#soundBtn, #titleSoundBtn'));
  }
  function soundToggleKey(event) {
    return !!event && (event.key === ' ' || event.key === 'Spacebar' || event.key === 'Enter');
  }
  let soundToggleGesture = false;
  function audioGesture(event) {
    if (event && event.isTrusted === false) return;
    const type = event && event.type;
    if (type === 'pointerdown' || type === 'touchstart' || type === 'keydown') {
      soundToggleGesture = soundToggleTarget(event) && (type !== 'keydown' || soundToggleKey(event));
      if (soundToggleGesture) return; // 先静音（或先取消静音）再按需解锁
    } else if (soundToggleGesture && (type === 'pointerup' || type === 'touchend' || type === 'keyup' || type === 'click')) {
      // 按住鼠标/触摸到释放、键盘 Space 的 keyup 才激活 click：这一串都不能抢在 click 前恢复 context。
      if (type === 'click') soundToggleGesture = false;
      return;
    }
    unlockAudio();
  }
  for (const eventName of ['pointerdown', 'pointerup', 'touchstart', 'touchend', 'keydown', 'click']) {
    window.addEventListener(eventName, audioGesture, {capture: true, passive: eventName !== 'keydown'});
  }
  function decodeAllAudio() {
    if (sound.decoding) return sound.decoding;
    const names = Object.keys(S.audioPack);
    sound.decoding = Promise.all(names.map(name => loadAudioBuffer(name))).then(() => {
      sound.decoded = names.every(name => sound.buffers.has(name));
      startBgm();
    });
    return sound.decoding;
  }
  // 兼容旧调用：只确保 BGM 与高频音效，不再把 12 段常用音效一起提前塞进首屏。
  let stagedAudioPromise = null;
  function ensureStagedAudio() {
    if (stagedAudioPromise) return stagedAudioPromise;
    stagedAudioPromise = Promise.all(['bgm', ...AUDIO_TIERS.high].map(name => loadAudioBuffer(name))).then(() => true);
    return stagedAudioPromise;
  }
  let deferredAudioPromise = null;
  function loadDeferredAudio() {
    if (deferredAudioPromise) return deferredAudioPromise;
    const afterBgm = typeof S.ensureBgmPriority === 'function' ? S.ensureBgmPriority() : S.bgmPriorityPromise;
    deferredAudioPromise = Promise.resolve(afterBgm).then(() =>
      Promise.all(['record-line', 'record-break'].map(name => loadAudioBuffer(name)))).then(() => {
      sound.decoded = Object.keys(S.audioPack).every(name => sound.buffers.has(name));
      return true;
    });
    return deferredAudioPromise;
  }
  let deferredAssetsStarted = false;
  function ensureDeferredGameAssets() {
    if (deferredAssetsStarted) return;
    deferredAssetsStarted = true;
    for (const entry of S.artEntries) {
      if (S.ART_OPTIONAL_KEYS.has(entry[0])) S.loadArtEntry(entry, 'background');
    }
    loadDeferredAudio();
  }
  function drawLoadState() {
    // 状态只在诊断读取时汇总；此处无需额外 DOM，仅保留一个轻量钩子便于测试与后续埋点。
    const marker = document.documentElement;
    if (marker && marker.dataset) marker.dataset.liroadLoad = S.artMode === 'loading' ? 'core' : S.artMode;
  }
  function startBgm() {
    if (!sound.ctx || sound.bgmSource || !sound.buffers.has('bgm')) return;
    const ctx = sound.ctx, entry = S.audioPack.bgm;
    const source = ctx.createBufferSource();
    source.buffer = sound.buffers.get('bgm');
    source.loop = entry.loop !== false;
    source.connect(sound.bgmGain);
    const now = ctx.currentTime;
    sound.bgmGain.gain.cancelScheduledValues(now);
    sound.bgmGain.gain.setValueAtTime(0, now);
    sound.bgmGain.gain.linearRampToValueAtTime(entry.gain, now + .8);
    source.start();
    sound.bgmSource = source;
    sound.bgmStarted = true;
    sound.bgmStartCount++;
    sound.bgmStartContextTime = now;
    // V15.1：解码完成立即尝试让真实 context 跑起来。允许自动播的环境直接就有声；
    // 被平台策略拦下时 state 仍是 suspended（不绕过），等首次可信手势/键盘的 capture 监听恢复。
    if (ctx.state === 'suspended') {
      try {
        const pending = ctx.resume();
        if (pending && typeof pending.then === 'function') pending.then(() => {
          if (sound.ctx && sound.ctx.state === 'running') sound.unlocked = true;
        }).catch(() => {});
      } catch {}
    } else if (ctx.state === 'running') sound.unlocked = true;
  }
  function duckBgm(durationMs) {
    if (!sound.ctx || !sound.bgmGain) return;
    const now = sound.ctx.currentTime, base = S.audioPack.bgm.gain;
    const until = Math.max(now + durationMs / 1000, sound.duckUntil || 0);
    sound.duckUntil = until;
    const gain = sound.bgmGain.gain;
    try {
      gain.cancelScheduledValues(now);
      gain.setValueAtTime(gain.value, now);
      gain.linearRampToValueAtTime(base * .63, now + .04); // −4 dB
      gain.setValueAtTime(base * .63, until);
      gain.linearRampToValueAtTime(base, until + .25);
    } catch {}
  }
  function playSound(name, options = {}) {
    const entry = S.audioPack[name];
    if (!entry) return;
    const pan = options.pan !== undefined ? options.pan
      : (S.versus.active && S.game && Number.isInteger(S.game.versusIndex) ? (S.game.versusIndex === 0 ? -.32 : .32) : 0);
    sound.counts[name] = (sound.counts[name] || 0) + 1;
    sound.log.push({name, t: S.game ? +S.game.time.toFixed(3) : null, pan: +pan.toFixed(2)});
    if (sound.log.length > 240) sound.log.splice(0, 120);
    if (gameplayAudioBlocked()) return;
    if (!sound.ctx || !sound.unlocked || sound.muted) return;
    const buffer = sound.buffers.get(name);
    if (!buffer) { loadAudioBuffer(name); return; }
    try {
      const ctx = sound.ctx;
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      const gain = ctx.createGain();
      gain.gain.value = entry.gain * (options.gain ?? 1);
      source.connect(gain);
      if (pan && typeof ctx.createStereoPanner === 'function') {
        const panner = ctx.createStereoPanner();
        panner.pan.value = clamp(pan, -1, 1);
        gain.connect(panner);
        panner.connect(sound.master);
      } else gain.connect(sound.master);
      source.start();
      sound.sfx.add(source);
      source.onended = () => sound.sfx.delete(source);
      sound.sourceStarts++;
    } catch {}
  }
  function syncSoundUi() {
    for (const id of ['soundBtn', 'titleSoundBtn']) {
      const button = $(id);
      if (!button) continue;
      button.setAttribute('aria-pressed', String(sound.muted));
      button.setAttribute('aria-label', sound.muted ? '打开声音' : '关闭声音');
    }
  }
  function toggleSound() {
    sound.muted = !sound.muted;
    try { S.storage.setItem('liroad-muted-v1', sound.muted ? '1' : '0'); } catch {}
    ensureAudioContext();
    if (sound.ctx && sound.master) {
      const now = sound.ctx.currentTime;
      sound.master.gain.cancelScheduledValues(now);
      // 必须先让静音落地再 resume（首按静音若用 15ms 的 target 淡出，suspended→running 的头几毫秒会漏声）。
      // 静音用当前时刻的硬 0；取消静音仍沿用原来的短淡入。
      if (sound.muted) sound.master.gain.setValueAtTime(0, now);
      else sound.master.gain.setTargetAtTime(1, now, .015);
    }
    // 首次点静音按钮也算可信手势：上面已把 muted/masterGain 置为静音后，这里才解锁 context 并确保 BGM 声源已建。
    if (sound.ctx) {
      sound.unlocked = true;
      if (sound.ctx.state === 'suspended') {
        try { const pending = sound.ctx.resume(); if (pending && typeof pending.catch === 'function') pending.catch(() => {}); } catch {}
      }
    }
    if (sound.buffers.has('bgm')) startBgm();
    syncSoundUi();
  }
  function gameplayAudioBlocked() {
    return !!document.hidden || !!S.titleOpen || !!S.transition ||
      S.panel === 'pausePanel' || S.panel === 'inspector' || S.panel === 'exitConfirm';
  }
  function stopGameplaySfx() {
    stopPoliceSound();
    for (const source of sound.sfx) {
      try { source.onended = null; source.stop(); } catch {}
    }
    sound.sfx.clear();
  }
  function syncAudioSuspension() {
    // V15.1：暂停/面板不再 suspend AudioContext（那会把 BGM 一起停）；只停游戏/车流音效，
    // BGM 那条 loop 由 bgmSource 独占持续，状态切换不重播。若此前未获手势，等可信手势再 resume。
    if (!sound.ctx) return;
    if (gameplayAudioBlocked()) stopGameplaySfx();
    if (sound.unlocked && sound.ctx.state === 'suspended') {
      try { const pending = sound.ctx.resume(); if (pending && typeof pending.catch === 'function') pending.catch(() => {}); } catch {}
    }
  }
  // ---- V15 引擎/警笛：按相对距离实时调音量（远弱→近强→驶离变弱）；每类只保留一个循环声部（最靠近玩家的那辆），
  // 多辆同过不会叠加；铁路预警铃响时再临时压低（engineDuckUntil），避免盖住预警；暂停由音频上下文挂起、静音由主增益 0。
  function engineDuckFactor() {
    const ctx = sound.ctx;
    return ctx && ctx.currentTime < (sound.engineDuckUntil || 0) ? ENGINE_AUDIO.duckFactor : 1;
  }
  function stopEngineVoice(kind) {
    const node = sound[kind];
    sound[kind] = null;
    if (node && node.source) { try { node.source.stop(); } catch {} }
  }
  function stopPoliceSound() { stopEngineVoice('police'); stopEngineVoice('truck'); }
  function fadeOutEngineVoice(kind) {
    const node = sound[kind];
    sound[kind] = null;
    if (!node || !node.source || !node.gain || !sound.ctx) return;
    const now = sound.ctx.currentTime;
    try {
      node.gain.gain.cancelScheduledValues(now);
      node.gain.gain.setValueAtTime(node.gain.gain.value, now);
      node.gain.gain.linearRampToValueAtTime(.0001, now + .16);
      node.source.stop(now + .19);
    } catch {}
  }
  function fadeOutPolice() { fadeOutEngineVoice('police'); fadeOutEngineVoice('truck'); }
  function updateEngineVoice(kind, chosen) {
    let node = sound[kind];
    if (!chosen) { if (node) fadeOutEngineVoice(kind); return; }
    const target = ENGINE_AUDIO.gain[kind] * engineGainAt(kind, chosen.dist) * engineDuckFactor();
    if (!node) {
      node = sound[kind] = {key: chosen.key, source: null, gain: null, target: 0};
      sound.counts[kind] = (sound.counts[kind] || 0) + 1;
      sound.log.push({name: kind, t: S.game ? +S.game.time.toFixed(3) : null});
      if (sound.log.length > 240) sound.log.splice(0, 120);
    }
    node.key = chosen.key;
    node.dist = chosen.dist; // 只读诊断：用于核对实际 truck target 是否 = gain × engineGainAt(dist) × duck
    if (!node.source) {
      if (!sound.ctx || sound.muted) return;
      // 声部 kind：police / truck；音频包名：police / truck-engine（不是 truck）。
      const bufferName = kind === 'truck' ? 'truck-engine' : 'police';
      const buffer = sound.buffers.get(bufferName);
      if (!buffer) { loadAudioBuffer(bufferName); return; }
      try {
        const ctx = sound.ctx;
        const source = ctx.createBufferSource();
        source.buffer = buffer;
        source.loop = true;
        const gain = ctx.createGain();
        gain.gain.setValueAtTime(.0001, ctx.currentTime);
        source.connect(gain);
        gain.connect(sound.master);
        source.start(ctx.currentTime);
        node.source = source;
        node.gain = gain;
        sound.sourceStarts++;
      } catch {}
    }
    node.target = target;
    if (node.gain) {
      try { node.gain.gain.setTargetAtTime(Math.max(.0001, target), sound.ctx.currentTime, .06); } catch {}
    }
  }
  // 按当前 actor 的视野/位置列出某类车（police / truck）与玩家的屏幕相对距离（折算成格子）。
  // 双人时由 policeAudioTick 在两名玩家各自的 view 下依次调用并取并集里最近的一辆。
  function visibleEngineVehicles(kind) {
    const out = [];
    if (!S.view.width || !S.view.unit) return out;
    const playerScreen = S.screen(S.game.x, S.game.y);
    for (const row of S.rowCache.values()) {
      const lane = row.lane;
      if (!lane || lane.kind !== kind) continue;
      const at = S.laneAt(lane, S.game.time);
      for (let i = 0; i < S.LANE.slots; i++) {
        if (lane.kinds[i] !== kind || at[i] < -1e8) continue;
        const center = S.laneX(lane, at[i]);
        let bestDist = Infinity;
        for (let copies = -2; copies <= 2; copies++) {
          const sx = S.screen(center + copies * lane.length, lane.y).x;
          const d = Math.abs(sx - playerScreen.x);
          if (d < bestDist) bestDist = d;
        }
        const horizontal = bestDist / S.view.unit;
        out.push({key: kind + ':' + lane.y + ':' + i,
          dist: Math.sqrt(horizontal * horizontal + (lane.y - S.game.y) * (lane.y - S.game.y)), y: lane.y});
      }
    }
    return out;
  }
  function visiblePoliceCars() { return visibleEngineVehicles('police'); }
  function policeAudioTick() {
    for (const kind of ['police', 'truck']) {
      let vehicles;
      if (S.versus.active) {
        vehicles = [];
        for (let index = 0; index < 2; index++) {
          S.withActorState(index, () => S.withVersusView(index, () => { vehicles.push(...visibleEngineVehicles(kind)); }));
        }
      } else vehicles = visibleEngineVehicles(kind);
      let chosen = null;
      for (const item of vehicles) if (!chosen || item.dist < chosen.dist) chosen = item;
      updateEngineVoice(kind, chosen);
    }
  }
  function railRowOnScreen(y) {
    if (!S.view.height || !S.view.unit) return Math.abs(y - S.game.y) <= 4;
    const p = S.screen(0, y);
    return p.y > -S.view.unit * .5 && p.y < S.view.height + S.view.unit * .5;
  }
  function trainOnScreen(center, y) {
    if (!S.view.width || !S.view.unit) return Math.abs(center) < S.RAIL.length + 16;
    const half = S.view.unit * (S.RAIL.length / 2) * S.view.c;
    const x = S.screen(center, y).x;
    return x + half > -S.view.unit * .3 && x - half < S.view.width + S.view.unit * .3;
  }
  function resetRoundAudio() {
    stopGameplaySfx(); // 新一局清掉上一局残留音效（不动 BGM）
    sound.railWhistles.clear();
    sound.trainPlayed.clear();
  }
  // 每个固定步长 update 之后调用：按当前 game.time / 视野触发声音；同一事件只触发一次。
  function audioTick(includePolice = true) {
    if (!S.game) return;
    // 双人时某一名玩家阵亡不应把共享的引擎/警笛声一起掐掉（另一名还在玩）：交给 policeAudioTick
    // 用两人视野的并集重新挑最近的声部；单人结束则立即淡出（旧的 V14 这里会在双人复活期抖动重建声部）。
    if (S.game.ended) { if (!S.versus.active && (sound.police || sound.truck)) fadeOutPolice(); return; }
    const y0 = Math.round(S.game.y);
    for (let y = Math.max(0, y0 - S.RAIL.approach); S.game.started && y <= y0 + S.RAIL.approach; y++) {
      const row = S.terrainRow(y);
      if (!row || row.type !== 'rail') continue;
      const rail = row.rail;
      // V11.3（g-group#505）：预警改播邓发财给的「火车预警铃.mp3」（音量调低）；仍只响一次，无倒计时 HUD。
      if (rail.triggerAt !== null && !sound.railWhistles.has(rail.triggerAt)) {
        sound.railWhistles.add(rail.triggerAt);
        playSound('rail-bell', {pan: rail.dir > 0 ? .16 : -.16});
        duckBgm(1500);
        sound.engineDuckUntil = (sound.ctx ? sound.ctx.currentTime : 0) + 1.5; // V15：预警时引擎/警笛让位
      }
      if (railRowOnScreen(y)) {
        const ph = S.railPhase(rail, S.game.time);
        if (ph.phase === 'train') {
          const key = y + ':' + ph.cycle.warnStart + ':' + ph.index;
        if (!sound.trainPlayed.has(key) && trainOnScreen(ph.center, y)) {
          sound.trainPlayed.add(key);
          const behind = y < y0;
          playSound('train-pass', {pan: ph.dir > 0 ? .45 : -.45, gain: behind ? .25 : 1});
          if (!behind) duckBgm(880);
        }
        }
      }
    }
    if (includePolice) policeAudioTick();
  }


  S.sound = sound;
  Object.assign(S, {
    loadAudioFallback, audioBytesFromBase64, prefetchAudioBytes, ensureAudioContext, loadAudioBuffer, unlockAudio,
    decodeAllAudio, ensureStagedAudio, loadDeferredAudio, ensureDeferredGameAssets, AUDIO_TIERS,
    drawLoadState, startBgm, duckBgm, playSound, syncSoundUi, toggleSound, syncAudioSuspension, stopPoliceSound,
    fadeOutPolice, visiblePoliceCars, visibleEngineVehicles, policeAudioTick, engineGainAt, railRowOnScreen, trainOnScreen,
    resetRoundAudio, audioTick
  });
}

module.exports = { installAudio };
  };
  __modules["loading.js"] = function (module, exports, __require) {
'use strict';
// 首页启动加载：加权进度、按优先级持续调度、重试/无进展提示/手动重载与就绪闸门。
// 按钮出现前必须完成：首页三张图 + 全部开局核心图 + 单人过场脚本（实际失败且重试用尽时按现有兜底继续）。
// 音频、装饰不进入 progress 权重，也不会阻塞按钮出现；BGM 仍最先发起，其他声音按级别随后加载。
const { $ } = __require("dom.js");

const DEFAULT_TUNING = Object.freeze({
  concurrency: 6,
  imageAttempts: 3,
  wipeAttempts: 3,
  imageTimeoutMs: 8000,
  wipeTimeoutMs: 8000,
  retryDelayMs: 250,
  slowAfterMs: 4000,
  reloadAfterFailures: 2,
  audioAttempts: 2,
  audioTimeoutMs: 12000,
  audioRetryDelayMs: 350
});

const EMPTY_IMAGE = 'data:image/gif;base64,R0lGODlhAQABAAAAACw=';

function installLoading(S) {
  const overrides = (typeof window !== 'undefined' && window.__LIROAD_LOADING_TUNING__) || {};
  const tuning = Object.assign({}, DEFAULT_TUNING, overrides);
  const weights = (S.motion && S.motion.loadingWeights) || {};
  const boot = S.boot = {
    state: 'loading', ready: false, startedAt: null, readyAt: null, readyLatencyMs: null,
    totalWeight: 0, settledWeight: 0, target: 0, displayed: 0, percent: 0,
    failedAttempts: 0, retries: 0, finalFailures: [], slow: false, slowSince: null,
    lastProgressAt: null, reloadVisible: false, reloadClicks: 0, loaderHidden: false,
    tuning, items: {}, order: [], titleSrc: {}
  };
  const actions = $('titleActions');
  const loader = $('titleLoading');
  const fill = $('loadingFill');
  const bar = $('loadingBar');
  const percent = $('loadingPercent');
  const reloadBtn = $('reloadBtn');
  const normalText = $('loadingTitleNormal');
  const slowText = $('loadingTitleSlow');
  let started = false, pipelinePromise = null, lastTickAt = 0, active = 0;
  let bgmStartPromise = null;
  const carKey = 'sprite:i6-blue-right';

  const now = () => performance.now();

  function startBgmAudio() {
    if (bgmStartPromise) return bgmStartPromise;
    // 首页四件（背景/头图/字标/小理）落定后才发 BGM 请求：先把带宽让给首页，BGM 仍是第一个音频。
    S.prefetchAudioBytes('bgm', 'high');
    bgmStartPromise = Promise.resolve(S.loadAudioBuffer('bgm'));
    S.bgmPriorityPromise = bgmStartPromise;
    return bgmStartPromise;
  }

  function register(key, phase) {
    if (boot.items[key]) return;
    const weight = Number(weights[key]);
    if (!(weight > 0)) throw new Error('缺少加载权重：' + key);
    boot.items[key] = {
      key, phase, weight, status: 'pending', attempts: 0,
      startedAt: null, settledAt: null, lastAttemptAt: null, lastError: null
    };
    boot.order.push(key);
    boot.totalWeight += weight;
  }

  // 首页三图与开局核心图共同构成“完整首页 + 可开局”，过场脚本也要一起就绪。
  register('title:background', 'home');
  register('title:head', 'home');
  register('title:lockup', 'home');
  for (const [key] of S.artCoreEntries) register(key, S.artStageOf(key) === 'opening' ? 'home' : 'gameplay');
  register('wipe', 'transition');

  function setProgressVisual(value) {
    const p = Math.max(0, Math.min(1, value));
    boot.displayed = p;
    const pct = boot.ready ? 100 : Math.min(99, Math.floor(p * 100 + 1e-7));
    boot.percent = pct;
    if (actions) actions.style.setProperty('--load-p', p.toFixed(4));
    if (fill) fill.style.transform = 'scaleX(' + p.toFixed(4) + ')';
    if (percent) percent.textContent = pct + '%';
    if (bar) {
      bar.setAttribute('aria-valuenow', String(pct));
      bar.setAttribute('aria-valuetext', '正在准备玩具小镇… ' + pct + '%');
    }
  }

  function setSlow(slow) {
    if (boot.slow === slow) return;
    boot.slow = slow;
    boot.slowSince = slow ? +now().toFixed(1) : null;
    if (normalText) normalText.hidden = slow;
    if (slowText) slowText.hidden = !slow;
    if (typeof S.logLoad === 'function') S.logLoad('status', 'slow-hint', slow ? 'shown' : 'hidden');
  }

  function updateReloadVisibility() {
    const visible = boot.finalFailures.length > 0 ||
      (boot.failedAttempts >= tuning.reloadAfterFailures && !boot.ready);
    boot.reloadVisible = !!visible;
    if (reloadBtn) reloadBtn.hidden = !visible;
  }

  function attemptFailed(key, reason, attempt, willRetry) {
    const item = boot.items[key];
    if (!item) return;
    item.lastError = reason;
    boot.failedAttempts++;
    if (willRetry) boot.retries++;
    if (typeof S.logLoad === 'function') {
      S.logLoad('retry', key, reason + '#' + attempt + (willRetry ? ' → retry' : ' final'));
    }
    updateReloadVisibility();
  }

  function loadingSettle(key, ok, info = {}) {
    const item = boot.items[key];
    if (!item || item.status === 'done' || item.status === 'failed') return;
    item.status = ok ? 'done' : 'failed';
    item.settledAt = +now().toFixed(1);
    if (info.attempts) item.attempts = info.attempts;
    if (info.error) item.lastError = info.error;
    if (!ok) {
      boot.finalFailures.push(key);
      if (!item.lastError) item.lastError = 'failed';
    }
    let settled = 0;
    let allSettled = true;
    for (const keyName of boot.order) {
      const state = boot.items[keyName].status;
      if (state === 'done' || state === 'failed') settled += boot.items[keyName].weight;
      else allSettled = false;
    }
    boot.settledWeight = settled;
    const target = boot.totalWeight ? Math.min(1, settled / boot.totalWeight) : 1;
    if (target > boot.target) {
      boot.target = target;
      boot.lastProgressAt = now();
      if (boot.slow) setSlow(false);
    }
    if (typeof S.logLoad === 'function') S.logLoad('settled', key, ok ? 'done' : 'failed');
    if (!boot.homeSettled) {
      const homeKeys = ['title:background', 'title:head', 'title:lockup', 'sprite:li-down'];
      if (homeKeys.every(homeKey => {
        const status = boot.items[homeKey].status;
        return status === 'done' || status === 'failed';
      })) {
        boot.homeSettled = true;
        boot.homeSettledAt = +now().toFixed(1);
        startBgmAudio();
      }
    }
    updateReloadVisibility();
    if (allSettled) maybeFinish();
  }

  function maybeFinish() {
    if (boot.ready) return;
    if (!boot.order.every(key => {
      const status = boot.items[key].status;
      return status === 'done' || status === 'failed';
    })) return;
    if (S.artMode === 'loading') return;
    finishReady();
  }

  function finishReady() {
    if (boot.ready) return;
    boot.ready = true;
    boot.state = 'ready';
    boot.readyAt = +now().toFixed(1);
    boot.readyLatencyMs = +(boot.readyAt - (boot.startedAt || boot.readyAt)).toFixed(1);
    boot.target = 1;
    startBgmAudio();
    setSlow(false);
    setProgressVisual(1);
    if (actions) {
      actions.dataset.state = 'ready';
      actions.setAttribute('aria-busy', 'false');
      actions.classList.add('buttons-enter');
      setTimeout(() => actions.classList.remove('buttons-enter'), 650);
    }
    for (const id of ['startGameBtn', 'versusBtn']) {
      const button = $(id);
      if (button) button.disabled = false;
    }
    if (loader) loader.setAttribute('aria-hidden', 'true');
    updateReloadVisibility();
    const headSrc = boot.titleSrc['title:head'] || S.motion.title.head.src;
    const lockupSrc = boot.titleSrc['title:lockup'] || S.motion.title.lockup.src;
    const resultLogo = $('resultLogo'), resultHead = $('resultHead'), recordMascot = $('recordMascot');
    if (resultLogo) resultLogo.src = lockupSrc;
    if (resultHead) resultHead.src = headSrc;
    if (recordMascot) recordMascot.src = headSrc;
    if (typeof S.logLoad === 'function') S.logLoad('ready', 'title', 'ready');
    document.documentElement.dataset.liroadBoot = 'ready';
    const reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    setTimeout(() => {
      if (loader) loader.hidden = true;
      boot.loaderHidden = true;
    }, reduced ? 0 : 300);
  }

  function retryUrl(src, attempt) {
    if (attempt <= 1 || location.protocol === 'file:') return src;
    return src + (src.includes('?') ? '&' : '?') + 'liroadRetry=' + attempt;
  }

  function loadRetryableImage(key, src, options = {}) {
    const tracked = !!boot.items[key];
    const attempts = Math.max(1, Number(options.attempts ?? (tracked ? tuning.imageAttempts : 2)));
    const timeoutMs = Math.max(50, Number(options.timeoutMs ?? tuning.imageTimeoutMs));
    return new Promise(resolve => {
      let attempt = 0;
      const run = () => {
        attempt++;
        const item = boot.items[key];
        if (item) {
          item.status = attempt === 1 ? 'loading' : 'retrying';
          item.attempts = attempt;
          if (!item.startedAt) item.startedAt = +now().toFixed(1);
          item.lastAttemptAt = +now().toFixed(1);
        }
        const image = new Image();
        image.decoding = 'async';
        let done = false;
        const timer = setTimeout(() => finish(false, 'timeout'), timeoutMs);
        const finish = (ok, reason) => {
          if (done) return;
          done = true;
          clearTimeout(timer);
          image.onload = null;
          image.onerror = null;
          if (ok) { resolve(image); return; }
          try { image.src = EMPTY_IMAGE; } catch {}
          if (item) attemptFailed(key, reason, attempt, attempt < attempts);
          if (attempt < attempts) {
            setTimeout(run, Math.max(0, tuning.retryDelayMs * attempt));
          } else {
            resolve(null);
          }
        };
        image.onload = () => finish(true, 'ok');
        image.onerror = () => finish(false, 'network');
        image.src = retryUrl(src, attempt);
      };
      run();
    });
  }

  function loadTitleImage(key, elementId, src) {
    if (typeof S.logLoad === 'function') S.logLoad('art', key, 'title');
    return loadRetryableImage(key, src).then(image => {
      if (!image) {
        loadingSettle(key, false, { error: 'image-failed' });
        return false;
      }
      const element = $(elementId);
      if (!element) {
        loadingSettle(key, false, { error: 'missing-element' });
        return false;
      }
      boot.titleSrc[key] = image.src;
      return new Promise(resolve => {
        let done = false;
        const timer = setTimeout(() => finish(false), Math.max(1000, tuning.imageTimeoutMs));
        const finish = ok => {
          if (done) return;
          done = true;
          clearTimeout(timer);
          element.onload = null;
          element.onerror = null;
          loadingSettle(key, ok, { error: ok ? null : 'dom-image-failed' });
          resolve(ok);
        };
        element.onload = () => finish(true);
        element.onerror = () => finish(false);
        if (element.complete && element.naturalWidth > 0 && element.src === image.src) finish(true);
        else element.src = image.src;
      });
    });
  }

  function updateLoadingUi(timestamp) {
    if (boot.ready) return;
    const t = typeof timestamp === 'number' ? timestamp : now();
    if (boot.target > boot.displayed) {
      const dt = lastTickAt ? Math.min(250, Math.max(0, t - lastTickAt)) : 16;
      const next = boot.displayed + (boot.target - boot.displayed) * (1 - Math.exp(-dt / 90));
      setProgressVisual(boot.target - next < 0.0015 ? boot.target : next);
    }
    lastTickAt = t;
    const slow = !!boot.lastProgressAt && now() - boot.lastProgressAt >= tuning.slowAfterMs;
    if (slow !== boot.slow) setSlow(slow);
  }

  function handleReload() {
    boot.reloadClicks++;
    if (typeof S.logLoad === 'function') S.logLoad('reload', 'manual', 'requested');
    location.reload();
  }

  if (actions) {
    actions.dataset.state = 'loading';
    actions.setAttribute('aria-busy', 'true');
    actions.style.setProperty('--load-p', '0');
  }
  for (const id of ['startGameBtn', 'versusBtn']) {
    const button = $(id);
    if (button) button.disabled = true;
  }
  if (loader) loader.hidden = false;
  if (reloadBtn) {
    reloadBtn.hidden = true;
    reloadBtn.onclick = handleReload;
  }
  if (normalText) normalText.hidden = false;
  if (slowText) slowText.hidden = true;
  boot.lastProgressAt = now();
  setProgressVisual(0);

  function jobPriorityForArt(key) {
    // P0 只放完整首页必需的四件与进度条小汽车；其余核心图排 P1，有空槽立即开始（不设整批等待）。
    return key === 'sprite:li-down' || key === carKey ? 0 : 1;
  }

  S.startStagedAssetLoading = function startStagedAssetLoading() {
    if (started) return pipelinePromise;
    started = true;
    S.assetsPipelineStarted = true;
    boot.startedAt = +now().toFixed(1);
    boot.lastProgressAt = now();

    const jobs = [];
    let serial = 0;
    const add = (priority, order, label, run) => jobs.push({ priority, order, seq: serial++, label, run });

    add(0, 0, 'title:background', () => loadTitleImage('title:background', 'titleBg', S.motion.title.background.src));
    add(0, 1, 'title:head', () => loadTitleImage('title:head', 'titleHead', S.motion.title.head.src));
    add(0, 2, 'title:lockup', () => loadTitleImage('title:lockup', 'titleLockup', S.motion.title.lockup.src));

    const core = S.artCoreEntries.slice();
    const homeRank = key => key === 'sprite:li-down' ? 0 : (key === carKey ? 1 : 10);
    core.sort((a, b) => {
      const pa = jobPriorityForArt(a[0]), pb = jobPriorityForArt(b[0]);
      if (pa !== pb) return pa - pb;
      if (pa === 0) return homeRank(a[0]) - homeRank(b[0]);
      return 0;
    });
    for (let index = 0; index < core.length; index++) {
      const entry = core[index];
      const priority = jobPriorityForArt(entry[0]);
      add(priority, 20 + index, entry[0], () => S.loadArtEntry(entry, S.artStageOf(entry[0])));
    }

    add(1, 0, 'wipe', async () => {
      if (typeof S.logLoad === 'function') S.logLoad('art', 'wipe', 'transition');
      const ok = await S.loadWipe();
      loadingSettle('wipe', !!ok, { error: ok ? null : 'wipe-failed' });
      return ok;
    });

    const audioHigh = (S.AUDIO_TIERS && S.AUDIO_TIERS.high) || [];
    for (const name of audioHigh) add(2, serial, 'audio:' + name, async () => {
      await startBgmAudio(); // 等 BGM 先完成再开其他音效，守住 BGM 的优先位。
      return S.loadAudioBuffer(name);
    });

    // P3：装饰图、其余常用音效之后才排队；它们与进度、可点时刻无关。
    const optionalArt = S.artEntries.filter(([key]) => S.ART_OPTIONAL_KEYS.has(key) && key !== 'feedback:recordRibbon');
    for (const entry of optionalArt) add(3, serial, entry[0], () => S.loadArtEntry(entry, 'background'));
    const audioOther = (S.AUDIO_TIERS && S.AUDIO_TIERS.other) || [];
    for (const name of audioOther) add(3, serial, 'audio:' + name, async () => {
      await startBgmAudio();
      return S.loadAudioBuffer(name);
    });

    jobs.sort((a, b) => a.priority - b.priority || a.order - b.order || a.seq - b.seq);
    let cursor = 0;
    pipelinePromise = new Promise(resolveAll => {
      const pump = () => {
        while (active < tuning.concurrency && cursor < jobs.length) {
          const job = jobs[cursor++];
          active++;
          Promise.resolve().then(job.run).catch(error => {
            if (boot.items[job.label]) loadingSettle(job.label, false, { error: String(error) });
            if (typeof S.logLoad === 'function') S.logLoad('error', job.label, String(error));
          }).finally(() => {
            active--;
            pump();
          });
        }
        if (cursor >= jobs.length && active === 0) {
          boot.queueDone = true;
          resolveAll(true);
        }
      };
      pump();
    });
    return pipelinePromise;
  };

  S.loadingSettle = loadingSettle;
  S.loadingAttemptFailed = attemptFailed;
  S.loadRetryableImage = loadRetryableImage;
  S.retryUrl = retryUrl;
  S.updateLoadingUi = updateLoadingUi;
  S.bootMaybeFinish = maybeFinish;
  S.bootTuning = tuning;
  S.ensureBgmPriority = startBgmAudio;
}

module.exports = { installLoading, DEFAULT_TUNING };
  };
  __modules["ui.js"] = function (module, exports, __require) {
'use strict';
// 界面层：标题/过场/双人备战、HUD、暂停/结算面板、记录庆祝、键盘与多点触控输入。
// 只读 S 上的状态，并安装核心要用的界面回调（notify / syncHud / showPanel / showCountdownDigit …）。
const { $ } = __require("dom.js");
const { canvas } = __require("render/canvas.js");

function installUi(S) {
  let gesture = null;
  const gestures = new Map();

  // ---- 倒计时 / 教学 HUD ----
  function showCountdownDigit(n) {
    S.countdownShown = String(n);
    $('countdownNumber').textContent = S.countdownShown;
    $('countdown').hidden = false;
    const span = $('countdownNumber');
    span.style.animation = 'none';
    void span.offsetWidth;
    span.style.animation = '';
  }
  function hideCountdown() {
    $('countdown').hidden = true;
    $('countdownNumber').textContent = '';
    S.countdownShown = '';
  }
  function hideTutorialStatus() { $('tutorialStatus').hidden = true; }

  // V11.2：不强制走推荐路线。从当前位置寻找距离最近的路口格（任意列、world.start 行）。
  function updateTutorialHud() {
    const chip = $('tutorialStatus');
    if (!S.inTutorial()) { chip.hidden = true; return; }
    const t = S.game.tutorial;
    if (t.phase !== 'practice') { chip.hidden = true; return; }
    chip.hidden = false;
    const markup = '新手练习 · 已走 <b>' + t.practiceMoves + ' 步</b>';
    if (chip.dataset.markup !== markup) { chip.innerHTML = markup; chip.dataset.markup = markup; }
    const spans = $('hint').querySelectorAll('span');
    if (spans.length < 2) return;
    const first = '新手练习 · 已走 ' + t.practiceMoves + ' 步';
    const blocked = t.blockedAt !== null && (S.game.time - t.blockedAt) * 1000 < 1000;
    const dir = S.tutorialGuidance();
    const second = blocked ? '前面有障碍，换个方向' : (dir ? S.TUTORIAL_LABELS[dir] : '继续向前');
    if (spans[0].textContent !== first) spans[0].textContent = first;
    if (spans[1].textContent !== second) spans[1].textContent = second;
  }

  // ---- V11 首进标题页 + 900 ms 内联 SVG 过场 ----
  // ---- V11 首进标题页 + 900 ms 内联 SVG 过场 ----
  // 标题页每次打开都先出现；「开始游戏」解锁音频后按 localStorage 的首学记录进入
  // 十格教学或直接起跑。重开/换图/重播教学都走同一段从左向右揭开的三层路带。
  function installWipeMarkup(text) {
    const host = $('wipe');
    host.innerHTML = text;
    // V12 的过场 SVG 以 data-asset 引用小理头与字标；运行时把相对 href 改成构建后的带哈希地址。
    for (const node of host.querySelectorAll('[data-asset]')) {
      const name = node.getAttribute('data-asset');
      if (name === 'title-head') node.setAttribute('href', S.motion.title.head.src);
      else if (name === 'title-lockup') node.setAttribute('href', S.motion.title.lockup.src);
    }
    S.wipeSvg = host.querySelector('svg');
    if (S.wipeSvg) {
      try { S.wipeSvg.pauseAnimations(); S.wipeSvg.setCurrentTime(0); } catch {}
    }
  }
  // V12：174 KB 的过场 SVG 从首屏剥离成按需脚本。标题出现后空闲时预取；
  // 若用户点得很快，startFromTitle 会等它到位，不会丢过场。
  function loadWipe() {
    if (S.wipeSvg) return Promise.resolve(true);
    if (S.motion.title.roundWipe.svg.svgText) {
      installWipeMarkup(S.motion.title.roundWipe.svg.svgText);
      return Promise.resolve(!!S.wipeSvg);
    }
    if (S.wipeLoadPromise) return S.wipeLoadPromise;
    const target = S.motion.title.roundWipe.svg.scriptSrc;
    if (!target) {
      S.wipeLoadPromise = Promise.resolve(false);
      return S.wipeLoadPromise;
    }
    const tuning = (S.boot && S.boot.tuning) || {};
    const attempts = Math.max(1, Number(tuning.wipeAttempts) || 3);
    const timeoutMs = Math.max(50, Number(tuning.wipeTimeoutMs) || 8000);
    const baseDelay = Math.max(0, Number(tuning.retryDelayMs) || 250);
    S.wipeLoadPromise = new Promise(resolve => {
      let attempt = 0;
      const run = () => {
        attempt++;
        const item = S.boot && S.boot.items && S.boot.items.wipe;
        if (item) {
          item.status = attempt === 1 ? 'loading' : 'retrying';
          item.attempts = attempt;
          if (!item.startedAt) item.startedAt = +performance.now().toFixed(1);
          item.lastAttemptAt = +performance.now().toFixed(1);
        }
        const script = document.createElement('script');
        let done = false;
        const timer = setTimeout(() => finish(false, 'timeout'), timeoutMs);
        const finish = (ok, reason) => {
          if (done) return;
          done = true;
          clearTimeout(timer);
          script.onload = null;
          script.onerror = null;
          if (ok) { resolve(true); return; }
          script.remove();
          if (item && typeof S.loadingAttemptFailed === 'function') {
            S.loadingAttemptFailed('wipe', reason, attempt, attempt < attempts);
          }
          if (attempt < attempts) setTimeout(run, Math.max(0, baseDelay * attempt));
          else resolve(false);
        };
        script.onload = () => {
          installWipeMarkup(window.__LIROAD_WIPE_SVG__ || '');
          try { delete window.__LIROAD_WIPE_SVG__; } catch {}
          if (S.wipeSvg) finish(true, 'ok');
          else finish(false, 'empty');
        };
        script.onerror = () => finish(false, 'network');
        script.src = typeof S.retryUrl === 'function' ? S.retryUrl(target, attempt) : target;
        document.head.appendChild(script);
      };
      run();
    });
    return S.wipeLoadPromise;
  }
  function preloadWipeWhenIdle() {
    const kick = () => { if (S.titleOpen) loadWipe(); };
    if (typeof window.requestIdleCallback === 'function') window.requestIdleCallback(kick, {timeout: 1500});
    else setTimeout(kick, 900);
  }
  function initV11Ui() {
    $('titleBg').src = S.motion.title.background.src;
    $('titleHead').src = S.motion.title.head.src;
    $('titleLockup').src = S.motion.title.lockup.src;
    $('titleMascot').src = S.art.sprites['li-down'].src;
    initRecordUi();
    initVersusUi();
    S.syncSoundUi();
    layoutTitle();
  }
  function layoutTitle() {
    const w = window.innerWidth || S.view.width || 1;
    const h = window.innerHeight || S.view.height || 1;
    const fe = S.motion.title.firstEntry;
    const scale = S.uiScale;
    const lock = $('titleLockup'), head = $('titleHead'), mascot = $('titleMascot');
    const actions = $('titleActions');
    const shadow = $('titleMascotShadow');
    const cy = h * fe.logoCenter[1];
    let logoW = Math.min(w * fe.logoWidthRatio, fe.logoMaxWidthPx * scale);
    let logoH = logoW * 262 / 844;
    let logoLeft = w * fe.logoCenter[0] - logoW / 2;
    let logoTop = cy - logoH / 2;
    const headW = Math.min(w * fe.headWidthRatio, fe.headMaxWidthPx * scale);
    const headH = headW * 676 / 768;
    head.style.width = headW + 'px'; head.style.height = headH + 'px';
    head.style.left = (w * fe.headCenter[0] - headW / 2) + 'px';
    head.style.top = (h * fe.headCenter[1] - headH / 2) + 'px';
    head.style.transform = 'rotate(' + fe.headTiltDegrees + 'deg)';
    const def = S.art.sprites['li-down'];
    const mw = Math.min(w * fe.mascot.widthRatio, fe.mascot.maxWidthPx * scale);
    const ms = mw / def.sizePx[0];
    mascot.style.width = mw + 'px'; mascot.style.height = (def.sizePx[1] * ms) + 'px';
    mascot.style.left = (w * fe.mascot.foot[0] - def.anchorPx[0] * ms) + 'px';
    mascot.style.top = (h * fe.mascot.foot[1] - def.anchorPx[1] * ms) + 'px';
    mascot.style.transform = 'rotate(' + (def.screenRotationDegrees || 0) + 'deg)';
    // V15.1：小理短跳的软影贴在同一块地面（脚点），宽度随小理尺寸；跳动时阴影缩小/变淡由 CSS 同步。
    if (shadow) {
      const footX = w * fe.mascot.foot[0], footY = h * fe.mascot.foot[1];
      const sw = mw * .72, sh = mw * .16;
      shadow.style.width = sw + 'px'; shadow.style.height = sh + 'px';
      shadow.style.left = (footX - sw / 2) + 'px'; shadow.style.top = (footY - sh * .35) + 'px';
    }
    // 先量双入口按钮组的真实高度（按内容自适应），再确保与字标至少 12px 间隔。
    actions.style.top = '0px';
    const gapPx = fe.minLogoButtonGapPx * scale;
    const bh = Math.max(fe.buttonMinSizePx[1] * scale, actions.offsetHeight || 0);
    let top = Math.max(h * fe.buttonCenter[1] - bh / 2, logoTop + logoH + gapPx);
    if (top + bh > h - 6 * scale) {
      // 超宽/很矮的横屏：只缩字标，仍保留 gap 与完整按钮。
      const maxH = Math.max(40 * scale, 2 * (h - 6 * scale - bh - gapPx - cy));
      logoH = Math.min(logoH, maxH);
      logoW = logoH * 844 / 262;
      logoLeft = w * fe.logoCenter[0] - logoW / 2;
      logoTop = cy - logoH / 2;
      top = Math.max(h * fe.buttonCenter[1] - bh / 2, logoTop + logoH + gapPx);
      top = Math.min(top, h - 6 * scale - bh);
    }
    lock.style.width = logoW + 'px'; lock.style.height = logoH + 'px';
    lock.style.left = logoLeft + 'px'; lock.style.top = logoTop + 'px';
    // V15.1：按钮组跟着字标中心（而非死居中屏幕），给右侧小理让位；窄屏夹在视口内。
    const aw = actions.offsetWidth || 0;
    let ax = w * fe.buttonCenter[0];
    ax = Math.max(aw / 2 + 8, Math.min(w - aw / 2 - 8, ax));
    // 若仍与右侧小理相碰（如窄竖屏），优先把按钮组整体挪到小理下方；放不下再向左让。
    const mascotLeft = w * fe.mascot.foot[0] - def.anchorPx[0] * ms;
    const mascotTop = h * fe.mascot.foot[1] - def.anchorPx[1] * ms;
    const mascotRight = mascotLeft + mw, mascotBottom = mascotTop + def.sizePx[1] * ms;
    let groupLeft = ax - aw / 2, groupRight = ax + aw / 2;
    const overlapsMascot = !(groupRight <= mascotLeft || groupLeft >= mascotRight ||
      top + bh <= mascotTop || top >= mascotBottom);
    if (overlapsMascot) {
      const below = mascotBottom + 8 * scale;
      if (below + bh <= h - 6 * scale) top = Math.max(top, below);
      else {
        const alt = Math.max(aw / 2 + 8, Math.min(ax, mascotLeft - 8 * scale - aw / 2));
        if (alt - aw / 2 >= 8) ax = alt;
      }
    }
    actions.style.top = top + 'px';
    actions.style.left = ax + 'px';
  }
  function setWipeTime(ms) {
    if (!S.wipeSvg) return;
    S.wipeSvg.pauseAnimations();
    S.wipeSvg.setCurrentTime(ms / 1000);
  }
  function beginSceneTransition(action) {
    if (S.transition) return;
    S.transition = {action, startWall: performance.now(), elapsed: 0, swapped: false};
    $('wipe').hidden = false;
    setWipeTime(0);
    S.lastFrame = null;
    S.accumulator = 0;
    gesture = null;
  }
  function advanceTransition(now) {
    if (!S.transition) return;
    const wipe = S.motion.title.roundWipe;
    const elapsed = Math.max(0, now - S.transition.startWall);
    S.transition.elapsed = Math.min(wipe.durationMs, elapsed);
    setWipeTime(S.transition.elapsed);
    if (!S.transition.swapped && elapsed >= wipe.sceneSwapMs) {
      S.transition.swapped = true;
      const action = S.transition.action;
      if (S.titleOpen) { S.titleOpen = false; $('titleScreen').hidden = true; }
      if (action === 'tutorial') S.start(false, true, true);
      else if (action === 'same') S.start(false, true);
      else S.start(false);
      S.lastFrame = null;
    }
    if (elapsed >= wipe.durationMs) {
      S.transition = null;
      $('wipe').hidden = true;
      setWipeTime(0);
      S.dirty = true;
    }
  }
  function startFromTitle() {
    if (S.transition || !S.titleOpen || S.startPreparing) return;
    if (S.boot && !S.boot.ready) return;
    if (S.artMode === 'loading') return;
    S.unlockAudio();
    const action = S.tutorialDone ? 'new' : 'tutorial';
    // 按钮只在所有开局门槛资源 settled 且 artMode/过场就绪后出现；点击时不再触发任何网络等待。
    beginSceneTransition(action);
  }
  $('startGameBtn').onclick = startFromTitle;
  function updateVersusReadyUi() {
    for (let index = 0; index < 2; index++) {
      const button = $('readyP' + (index + 1) + 'Btn');
      if (!button) continue;
      button.setAttribute('aria-pressed', String(S.versus.ready[index]));
      button.textContent = S.versus.ready[index] ? '✓ 已准备' : '我准备好了';
    }
    const status = $('readyStatus');
    if (!status) return;
    const both = S.versus.ready[0] && S.versus.ready[1];
    status.textContent = both ? '双方都准备好了，马上开始！'
      : (S.versus.ready[0] ? '玩家一已就绪，等待玩家二'
        : (S.versus.ready[1] ? '玩家二已就绪，等待玩家一' : '双方都准备好后开始'));
  }
  function enterVersusReady() {
    if (S.startPreparing || S.transition) return;
    if (S.boot && !S.boot.ready) return;
    if (S.artMode === 'loading') return;
    S.unlockAudio();
    if (S.versus.readyTimer) clearTimeout(S.versus.readyTimer);
    S.versus.readyTimer = null;
    S.versus.active = true;
    S.versus.phase = 'ready';
    S.versus.ready = [false, false];
    S.versus.actors = [];
    S.versus.elapsed = 0;
    S.versus.countdownLeft = 0;
    S.versus.countdownResume = false;
    S.versus.countdownShown = '';
    S.versus.result = null;
    S.titleOpen = true;
    S.transition = null;
    const title = $('titleScreen'), ready = $('versusReady');
    if (title) title.hidden = true;
    if (ready) ready.hidden = false;
    hideCountdown();
    hideRecordCelebration();
    S.hideRecordMarker();
    setVersusModeUi();
    showPanel('');
    updateVersusReadyUi();
    S.lastFrame = null;
    S.accumulator = 0;
    gesture = null;
    gestures.clear();
    S.dirty = true;
  }
  function markVersusReady(index) {
    if (!S.versus.active || S.versus.phase !== 'ready' || S.versus.ready[index]) return;
    S.versus.ready[index] = true;
    updateVersusReadyUi();
    if (!(S.versus.ready[0] && S.versus.ready[1]) || S.versus.readyTimer) return;
    S.versus.readyTimer = setTimeout(async () => {
      S.versus.readyTimer = null;
      if (!(S.versus.active && S.versus.phase === 'ready' && S.versus.ready[0] && S.versus.ready[1])) return;
      if (S.artMode === 'loading') {
        const status = $('readyStatus');
        if (status) status.textContent = '正在准备场景…';
        try { await S.ensureGameArt(); } catch {}
      }
      if (S.versus.active && S.versus.phase === 'ready' && S.versus.ready[0] && S.versus.ready[1]) S.startVersusRound(true);
    }, S.VERSUS.readyDelayMs);
  }
  function returnToTitle() {
    if (S.versus.readyTimer) clearTimeout(S.versus.readyTimer);
    S.versus.readyTimer = null;
    S.versus.active = false;
    S.versus.phase = 'idle';
    S.versus.actors = [];
    S.versus.ready = [false, false];
    S.versus.elapsed = 0;
    S.versus.countdownLeft = 0;
    S.versus.result = null;
    S.resetRoundAudio();
    S.stopPoliceSound();
    hideCountdown();
    hideRecordCelebration();
    S.hideRecordMarker();
    showPanel('');
    setVersusModeUi();
    const title = $('titleScreen'), ready = $('versusReady'), wipe = $('wipe');
    if (ready) ready.hidden = true;
    if (title) title.hidden = false;
    if (wipe) { wipe.hidden = true; setWipeTime(0); }
    S.titleOpen = true;
    S.transition = null;
    S.syncAudioSuspension(); // V15.1：回首页停掉残留的游戏/车流音效；BGM 不受影响、不重播
    gesture = null;
    gestures.clear();
    S.lastFrame = null;
    S.accumulator = 0;
    S.sceneTime = 0;
    layoutTitle();
    S.dirty = true;
    syncHud();
  }
  function initVersusUi() {
    const ready = $('versusReady');
    if (ready) ready.style.backgroundImage = 'url("' + S.motion.title.background.src + '")';
    updateVersusReadyUi();
  }


  // ---- HUD / 面板 / 记录庆祝 / 输入 ----
  let noticeTimer;
  function notify(message) {
    if (S.versus.active) return;
    clearTimeout(noticeTimer);
    $('notice').textContent = message;
    $('notice').hidden = false;
    noticeTimer = setTimeout(() => { $('notice').hidden = true; }, 1450);
  }
  const warning = $('pressure');
  function updateWarning() {
    const left = S.secondsLeft();
    const show = !S.panel && S.game.started && !S.game.ended && left <= S.pace.warn;
    if (warning.hidden === show) warning.hidden = !show;
    if (show) {
      const label = (Math.ceil(left * 10) / 10).toFixed(1) + ' 秒';
      if ($('remaining').textContent !== label) $('remaining').textContent = label;
      $('timeLeft').style.transform = 'scaleX(' + left / S.pace.warn + ')';
    }
    updateTutorialHud();
  }
  function syncHud() {
    if (S.versus.active) { syncVersusHud(); return; }
    const demo = $('demoBtn');
    const tutorialUi = S.inTutorial();
    const tutorialPractice = tutorialUi && S.game.tutorial.phase === 'practice';
    demo.hidden = !!S.panel || tutorialUi || (S.game.started && !S.game.demo);
    demo.classList.toggle('active', S.game.demo);
    demo.querySelector('span').textContent = S.game.demo ? '结束试走' : '自动试走';
    const protecting = !tutorialUi && !S.game.started && !S.game.demo;
    $('hint').hidden = !!S.panel || (tutorialPractice ? false : (S.game.started || S.game.demo || S.config.input === 'buttons' || tutorialUi));
    const hintSpans = $('hint').querySelectorAll('span');
    if (!tutorialUi && hintSpans.length >= 2) {
      hintSpans[0].textContent = '点按前进';
      hintSpans[1].textContent = protecting
        ? (Math.round(S.game.y) === -1 ? '再走一格开始计时' : '向前走两格开始计时') : '滑动换向';
    }
    $('moves').hidden = !!S.panel || S.game.demo || tutorialUi || S.config.input !== 'buttons';
    $('viewBtn').setAttribute('aria-expanded', String(S.panel === 'inspector'));
    for (const group of document.querySelectorAll('[data-setting]')) {
      const value = S.config[group.dataset.setting];
      for (const button of group.querySelectorAll('button')) {
        button.setAttribute('aria-pressed', String(button.dataset.value === String(value)));
      }
    }
    $('inputNote').textContent = '向前走两格开始计时。听到汽笛要避开轨道，跳到新的一行才会续时。踩浮冰时脚底圆环中心要在冰面内。';
    $('resumeBtn').textContent = S.game.demo ? '继续试走' : '继续游戏';
    $('applyView').textContent = S.game.ended && S.game.resultShown ? '返回结算' : '继续';
    $('oblique').checked = S.config.oblique;
    $('grid').checked = S.config.grid;
    $('rank').textContent = '全程随机';
    updateWarning();
    updateTutorialHud();
  }
  function setVersusModeUi() {
    if (document.body) document.body.classList.toggle('versus', S.versus.active);
    if (document.documentElement && document.documentElement.dataset) {
      document.documentElement.dataset.liroadMode = S.versus.active ? 'versus' : 'single';
    }
    const showRoundHud = S.versus.active && !S.titleOpen && S.versus.phase !== 'ready' && S.versus.phase !== 'idle';
    for (const id of ['versusHud', 'versusDivider']) {
      const el = $(id);
      if (el) el.hidden = !showRoundHud;
    }
  }
  function syncVersusHud() {
    setVersusModeUi();
    if (!S.versus.active) return;
    const a = S.versus.actors[0], b = S.versus.actors[1];
    const p1 = a ? Math.max(0, a.farthest) : 0;
    const p2 = b ? Math.max(0, b.farthest) : 0;
    const set = (id, value) => {
      const el = $(id);
      if (el && el.textContent !== String(value)) el.textContent = String(value);
    };
    set('versusP1Score', p1);
    set('versusP2Score', p2);
    const rawLeft = Math.max(0, S.VERSUS.durationSec - Math.min(S.VERSUS.durationSec, S.versus.elapsed));
    const seconds = Math.max(0, Math.ceil(rawLeft - 1e-7));
    set('versusTimer', String(Math.floor(seconds / 60)).padStart(2, '0') + ':' + String(seconds % 60).padStart(2, '0'));
    const timer = $('versusTimer');
    if (timer && timer.classList) timer.classList.toggle('urgent',
      !S.panel && S.versus.phase === 'playing' && rawLeft <= 10 + 1e-7);
    const diff = p1 - p2;
    const lead = $('versusLead');
    if (lead) {
      const text = diff === 0 ? '平局' : (diff > 0 ? '蓝方领先 ' + diff + ' 行' : '橙方领先 ' + -diff + ' 行');
      if (lead.textContent !== text) lead.textContent = text;
      lead.dataset.leader = diff === 0 ? 'tie' : (diff > 0 ? 'blue' : 'orange');
    }
    for (const [index, actor] of [[0, a], [1, b]]) {
      const note = $('versusP' + (index + 1) + 'State');
      const card = $('versusP' + (index + 1) + 'Card');
      const text = actor && actor.ended && S.versus.phase === 'playing' ? '复活中' : '';
      if (note && note.textContent !== text) note.textContent = text;
      if (card && card.classList) card.classList.toggle('down', !!text);
    }
    if (S.versus.phase === 'result') renderVersusResult();
  }
  function renderVersusResult() {
    const result = S.versus.result;
    const title = $('versusResultTitle');
    if (!result || !title) return;
    title.textContent = result.winner === 'tie' ? '平局！' : (result.winner === 0 ? '蓝方获胜！' : '橙方获胜！');
    title.dataset.winner = result.winner === 0 ? 'blue' : (result.winner === 1 ? 'orange' : 'tie');
    $('versusResult').dataset.winner = title.dataset.winner;
    // V15：只在胜方计分板后探头显示对应帽带的小理；平局都不显示；无正式素材时保持隐藏（不拿占位冒充）。
    for (const [id, key, side] of [['versusWinnerBlue', 'li-winner-blue', 0], ['versusWinnerOrange', 'li-winner-orange', 1]]) {
      const img = $(id);
      if (!img) continue;
      const def = S.art && S.art.sprites && S.art.sprites[key];
      const show = result.winner === side && !!(def && def.src);
      if (show) {
        if (img.getAttribute('src') !== def.src) img.src = def.src;
        if (img.hidden || !img.classList.contains('show')) {
          img.hidden = false; img.classList.remove('show'); void img.offsetWidth; img.classList.add('show');
        }
      } else { img.hidden = true; img.classList.remove('show'); }
    }
    const p1 = $('versusResultP1'), p2 = $('versusResultP2'), text = $('versusResultText');
    if (p1) p1.textContent = String(result.p1);
    if (p2) p2.textContent = String(result.p2);
    if (text) text.textContent = result.winner === 'tie'
      ? '两位小理都到达了第 ' + result.p1 + ' 行，势均力敌！'
      : (result.winner === 0 ? '玩家一' : '玩家二') + ' 领先 ' + result.diff + ' 行';
  }
  // ---- V13：破纪录庆祝（游戏美术交付样式，游戏时钟控制在 1.26s 后收起；暂停/结算立即收起） ----
  let recordCelebrationLive = false;
  function pulseRecordHud() {
    const el = $('best');
    if (!el || !el.classList) return;
    el.classList.remove('record-pop');
    void el.offsetWidth;
    el.classList.add('record-pop');
  }
  function hideRecordCelebration() {
    recordCelebrationLive = false;
    const el = $('recordCelebration');
    if (el) el.hidden = true;
  }
  function initRecordUi() {
    // 庆祝头图沿用开场 loading 过的 motion.title.head（768×676 透明小理/理想同学头图）。
    // 实际 src 由 loading.finishReady 在首页就绪后设置，避免首屏重复请求同一张大头图。
  }
  function showRecordCelebration() {
    const record = S.game && S.game.record;
    if (!record) return;
    const el = $('recordCelebration');
    if (!el) return;
    // 追平提示在 1.45s 后自然消失；若玩家马上冲破，提前收起，别和庆祝条叠在一起。
    clearTimeout(noticeTimer);
    const notice = $('notice');
    if (notice) notice.hidden = true;
    el.hidden = false;
    // 重新触发美术 CSS 的 1.26s 入场（隐藏→显示本身会重置；再强制一次 reflow 保证复玩也播）。
    el.style.animation = 'none'; void el.offsetWidth; el.style.animation = '';
    recordCelebrationLive = true;
    pulseRecordHud();
    S.playSound('record-break');
    S.duckBgm(1400);
  }
  function syncRecordCelebration() {
    if (!recordCelebrationLive) return;
    const record = S.game && S.game.record;
    if (!record || S.panel === 'result' || S.game.resultShown ||
        (S.game.time - record.brokenAt) * 1000 >= S.RECORD_FX.celebrateMs) hideRecordCelebration();
  }
  function showPanel(name) {
    hideRecordCelebration();
    S.hideRecordMarker();
    S.panel = name;
    if (S.view.height && !S.versus.active) S.anchorHeight();
    if (gesture && canvas.hasPointerCapture(gesture.id)) canvas.releasePointerCapture(gesture.id);
    gesture = null;
    for (const g of gestures.values()) if (canvas.hasPointerCapture(g.id)) canvas.releasePointerCapture(g.id);
    gestures.clear();
    $('overlay').hidden = !name;
    $('overlay').classList.toggle('inspect', name === 'inspector');
    $('overlay').classList.toggle('ended', name === 'result');
    $('overlay').classList.toggle('versus-ended', name === 'versusResult');
    for (const id of ['inspector', 'pausePanel', 'result', 'versusResult', 'exitConfirm']) $(id).hidden = name !== id;
    if (name === 'result') {
      const detail = S.FAILURE_TEXT[S.game.failure] || S.FAILURE_TEXT.traffic;
      $('resultTitle').textContent = detail.title;
      $('resultText').textContent = '本局 ' + S.game.farthest + ' 步　·　最佳 ' + S.best + ' 步';
      $('resultCause').textContent = detail.cause;
    }
    if (name === 'versusResult') renderVersusResult();
    if (name === 'exitConfirm') {
      $('exitText').textContent = S.versus.active
        ? '确定返回首页？本局比赛成绩不会保存。'
        : '确定返回首页？本局步数与当前进度不会保存。';
    }
    if (name === 'inspector') {
      $('inspector').scrollTop = 0;
      S.placeInspector();
      S.updateMeasurement();
    }
    $('notice').hidden = true;
    syncHud();
    S.lastFrame = null;
    S.dirty = true;
    S.syncAudioSuspension();
    // 正常单人结算后通知独立的排行榜模块（异步提交，不等待）；它不会改 S.panel / S.game。
    if (name === 'result' && S.leaderboard && typeof S.leaderboard.onResultShown === 'function') {
      try { S.leaderboard.onResultShown(); }
      catch (error) { try { console.warn('[leaderboard] 结算通知失败：' + (error && error.message || error)); } catch {} }
    }
  }
  function exitPanel() {
    if (S.panel === 'exitConfirm') { showPanel('pausePanel'); return; }
    if (S.panel === 'pausePanel') { resumeFromPause(); return; }
    if (S.panel === 'result') { showPanel('result'); return; }
    if (S.panel === 'versusResult') { showPanel('versusResult'); return; }
    if (S.panel === 'inspector' && S.versus.active) { showPanel(''); return; }
    showPanel(S.game.ended && S.game.resultShown ? 'result' : '');
  }
  function resumeFromPause() {
    if (S.versus.active) {
      if (S.versus.phase === 'result') { showPanel('versusResult'); return; }
      if (S.versus.phase === 'playing' || S.versus.phase === 'countdown') {
        S.versus.phase = 'countdown';
        S.versus.countdownLeft = S.VERSUS.countdownMs;
        S.versus.countdownResume = true;
        S.versus.countdownShown = '3';
        S.versus.lastTickSecond = null;
        showPanel('');
        showCountdownDigit(3);
        S.lastFrame = null;
        S.accumulator = 0;
        return;
      }
      showPanel('');
      return;
    }
    showPanel(S.game.ended && S.game.resultShown ? 'result' : '');
  }
  function changeCamera() {
    S.setProjection();
    syncHud();
    S.dirty = true;
  }
  $('defaults').onclick = () => {
    Object.assign(S.config, {pitch:53, zoom:1, oblique:true, grid:false});
    changeCamera();
  };
  $('oblique').onchange = event => { S.config.oblique = event.target.checked; changeCamera(); };
  $('grid').onchange = event => { S.config.grid = event.target.checked; changeCamera(); };
  for (const group of document.querySelectorAll('[data-setting]')) {
    group.addEventListener('click', event => {
      const button = event.target.closest('button');
      if (!button) return;
      const field = group.dataset.setting;
      const raw = button.dataset.value;
      if (String(S.config[field]) === raw) return;
      if (field === 'pitch' || field === 'zoom') {
        S.config[field] = Number(raw);
        changeCamera();
      } else {
        S.config.input = raw;
        syncHud();
      }
    });
  }
  function controlsOpen() { return !S.titleOpen && !S.transition; }
  $('viewBtn').onclick = () => { if (controlsOpen() && !S.versus.active) showPanel('inspector'); };
  $('closeView').onclick = $('applyView').onclick = $('resumeBtn').onclick = exitPanel;
  $('pauseBtn').onclick = () => { if (controlsOpen() && !(S.versus.active && S.versus.phase === 'result')) showPanel('pausePanel'); };
  // V11.2：地图码入口与展示全部去掉。结算只留大黄按钮「再来一局」，随机换新图。
  // V13（g-group#573）：暂停页不再提供同图重试 / 换一局 / 自动试走三个按钮，只保留操作方式、说明与继续游戏。
  $('againBtn').onclick = () => beginSceneTransition('new');
  $('tutorialBtn').onclick = () => beginSceneTransition('tutorial');
  $('soundBtn').onclick = S.toggleSound;
  $('titleSoundBtn').onclick = S.toggleSound;
  $('demoBtn').onclick = () => S.start(!S.game.demo, true);
  $('restartBtn').onclick = () => {
    if (S.panel !== 'pausePanel') return;
    if (S.versus.active) {
      if (S.versus.phase === 'result') return;
      S.startVersusRound(false);
    } else {
      const wasTutorial = S.inTutorial();
      showPanel('');
      beginSceneTransition(wasTutorial ? 'tutorial' : 'same');
    }
  };
  $('homeBtn').onclick = () => { if (S.panel === 'pausePanel') showPanel('exitConfirm'); };
  $('exitCancelBtn').onclick = () => { if (S.panel === 'exitConfirm') showPanel('pausePanel'); };
  $('exitHomeBtn').onclick = returnToTitle;
  $('versusBtn').onclick = () => enterVersusReady();
  $('readyP1Btn').onclick = () => markVersusReady(0);
  $('readyP2Btn').onclick = () => markVersusReady(1);
  $('readyBackBtn').onclick = returnToTitle;
  $('versusAgainBtn').onclick = () => enterVersusReady();
  $('versusHomeBtn').onclick = returnToTitle;
  $('overlay').onclick = event => {
    if (event.target !== $('overlay')) return;
    if (S.panel === 'result' || S.panel === 'versusResult') return;
    exitPanel();
  };

  // 全屏：局内工具栏与首页右上角（静音左侧）共用同一套切换逻辑和状态。
  const fullButtons = [$('fullBtn'), $('titleFullBtn')].filter(Boolean);
  const fullscreenSupported = typeof document.documentElement.requestFullscreen === 'function' &&
    document.fullscreenEnabled !== false && typeof document.exitFullscreen === 'function';
  function syncFullscreenUi() {
    const active = !!document.fullscreenElement;
    for (const button of fullButtons) {
      button.hidden = !fullscreenSupported;
      button.setAttribute('aria-label', active ? '退出全屏' : '全屏');
      button.setAttribute('aria-pressed', String(active));
      button.dataset.fullscreen = active ? 'on' : 'off';
    }
  }
  async function toggleFullscreen() {
    if (!fullscreenSupported) { notify('当前浏览器无法切换全屏'); return; }
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await document.documentElement.requestFullscreen();
    } catch { notify('当前浏览器无法切换全屏'); }
    syncFullscreenUi();
  }
  for (const button of fullButtons) button.onclick = toggleFullscreen;
  document.addEventListener('fullscreenchange', () => {
    syncFullscreenUi();
    S.resize();
  });
  syncFullscreenUi();
  canvas.addEventListener('contextmenu', event => event.preventDefault());
  // 手势由画布的 Pointer Events 处理。阻止浏览器把连续滑动当成惯性滚动，
  // 否则紧接着点工具栏时，Chrome 可能只发 touchend，吞掉按钮的第一次 click。
  canvas.addEventListener('touchstart', event => {
    if (event.cancelable) event.preventDefault();
  }, {passive: false});
  canvas.addEventListener('pointerdown', event => {
    if (S.panel || S.titleOpen || S.transition || event.button !== 0) return;
    if (S.versus.active) {
      if (S.versus.phase !== 'playing' || !S.versus.actors.length) return;
      event.preventDefault();
      const player = event.clientX < S.screenWidth / 2 ? 0 : 1;
      gestures.set(event.pointerId, {id: event.pointerId, x: event.clientX, y: event.clientY, player});
      canvas.setPointerCapture(event.pointerId);
      return;
    }
    if (S.game.demo || !event.isPrimary) return;
    if (S.config.input === 'buttons' && !S.inTutorial()) return;
    event.preventDefault();
    gesture = {id: event.pointerId, x: event.clientX, y: event.clientY};
    canvas.setPointerCapture(event.pointerId);
  });
  canvas.addEventListener('pointerup', event => {
    if (S.versus.active) {
      const activeGesture = gestures.get(event.pointerId);
      if (!activeGesture) return;
      event.preventDefault();
      gestures.delete(event.pointerId);
      const dx = event.clientX - activeGesture.x, dy = event.clientY - activeGesture.y;
      const travel = Math.max(Math.abs(dx), Math.abs(dy));
      let direction;
      if (travel < 24) direction = 'up';
      else direction = Math.abs(dx) > Math.abs(dy) ? (dx < 0 ? 'left' : 'right') : (dy < 0 ? 'up' : 'down');
      S.withActorState(activeGesture.player, () => S.move(direction));
      return;
    }
    if (!gesture || event.pointerId !== gesture.id) return;
    event.preventDefault();
    const dx = event.clientX - gesture.x;
    const dy = event.clientY - gesture.y;
    gesture = null;
    const travel = Math.max(Math.abs(dx), Math.abs(dy));
    // 教学按实际滑动方向移动，允许自由绕行。
    if (S.inTutorial()) {
      if (travel < 24) return;
      if (Math.abs(dx) > Math.abs(dy)) S.move(dx < 0 ? 'left' : 'right');
      else S.move(dy < 0 ? 'up' : 'down');
    } else if (travel < 24) S.move('up');
    else if (S.config.input === 'gesture') {
      if (Math.abs(dx) > Math.abs(dy)) S.move(dx < 0 ? 'left' : 'right');
      else S.move(dy < 0 ? 'up' : 'down');
    }
  });
  canvas.addEventListener('lostpointercapture', event => {
    if (gesture && event.pointerId === gesture.id) gesture = null;
    gestures.delete(event.pointerId);
  });
  for (const button of document.querySelectorAll('[data-move]')) {
    button.onclick = () => S.move(button.dataset.move);
  }
  const keyMoves = {ArrowUp:'up', ArrowDown:'down', ArrowLeft:'left', ArrowRight:'right', ' ':'up'};
  const versusKeyMoves = {
    w: [0, 'up'], s: [0, 'down'], a: [0, 'left'], d: [0, 'right'],
    ArrowUp: [1, 'up'], ArrowDown: [1, 'down'], ArrowLeft: [1, 'left'], ArrowRight: [1, 'right']
  };
  document.addEventListener('keydown', event => {
    if (event.ctrlKey || event.altKey || event.metaKey || event.repeat) return;
    // 排行榜弹层打开时，键盘（方向键/回车/Esc/空格）由弹层自己处理，不能误触游戏操作。
    if (S.leaderboard && typeof S.leaderboard.isOpen === 'function' && S.leaderboard.isOpen()) return;
    if (S.versus.active && S.versus.phase === 'ready') {
      if (event.key === 'a' || event.key === 'A') { event.preventDefault(); markVersusReady(0); }
      else if (event.key === 'l' || event.key === 'L') { event.preventDefault(); markVersusReady(1); }
      return;
    }
    if (S.titleOpen || S.transition) return;
    if (event.key === 'Escape' || event.key === 'p' || event.key === 'P') {
      if (S.panel) exitPanel();
      else if (!(S.versus.active && S.versus.phase === 'result')) showPanel('pausePanel');
      return;
    }
    if (event.key === 'v' || event.key === 'V') {
      if (S.versus.active) return;
      if (S.panel === 'inspector') exitPanel();
      else if (S.panel !== 'pausePanel') showPanel('inspector');
      return;
    }
    if (S.panel === 'result' && (event.key === 'Enter' || event.key === ' ') && document.activeElement === document.body) {
      event.preventDefault();
      beginSceneTransition('new');
      return;
    }
    if (S.versus.active) {
      if (S.panel || S.versus.phase !== 'playing') return;
      const action = versusKeyMoves[event.key];
      if (!action) return;
      event.preventDefault();
      S.withActorState(action[0], () => S.move(action[1]));
      return;
    }
    if (!S.panel && !S.game.demo && Object.hasOwnProperty.call(keyMoves, event.key)) {
      if (event.key === ' ' && event.target instanceof HTMLButtonElement) return;
      event.preventDefault();
      S.move(keyMoves[event.key]);
    }
  });
  document.addEventListener('visibilitychange', () => {
    const inRound = S.versus.active
      ? (S.versus.phase === 'playing' || S.versus.phase === 'countdown')
      : S.game.started;
    if (document.hidden && inRound && !S.panel && !S.transition && !S.titleOpen) showPanel('pausePanel');
    S.lastFrame = null;
    gesture = null;
    gestures.clear();
    S.syncAudioSuspension();
  });
  window.addEventListener('resize', S.resize);
  window.addEventListener('orientationchange', () => setTimeout(S.resize, 80));
  if (window.visualViewport) window.visualViewport.addEventListener('resize', S.resize);

  // ---- 新的界面回调（核心只调用这些，不直接碰 DOM） ----
  function updateScoreUi() {
    const score = $('score'); if (score) score.textContent = String(S.game ? S.game.farthest : 0);
    const bestEl = $('best'); if (bestEl) bestEl.textContent = String(S.best);
  }
  function clearRecordPop() {
    const el = $('best'); if (el && el.classList) el.classList.remove('record-pop');
  }
  function hideNotice() { const el = $('notice'); if (el) el.hidden = true; }
  function hideRoundStartScreens() {
    const title = $('titleScreen'), ready = $('versusReady'), wipe = $('wipe');
    if (title) title.hidden = true;
    if (ready) ready.hidden = true;
    if (wipe) wipe.hidden = true;
  }
  function clearVersusUi() {
    if (document.body) document.body.classList.remove('versus');
    if (document.documentElement && document.documentElement.dataset) document.documentElement.dataset.liroadMode = 'single';
    for (const id of ['versusReady', 'versusHud', 'versusDivider']) { const el = $(id); if (el) el.hidden = true; }
  }

  Object.assign(S, {
    updateScoreUi, clearRecordPop, hideNotice, hideRoundStartScreens, clearVersusUi,
    syncHud, setVersusModeUi, syncVersusHud, renderVersusResult, syncRecordCelebration,
    showPanel, notify, updateWarning, updateTutorialHud, showCountdownDigit, hideCountdown, hideTutorialStatus,
    pulseRecordHud, hideRecordCelebration, showRecordCelebration, initRecordUi,
    advanceTransition, beginSceneTransition, setWipeTime, loadWipe, initV11Ui, layoutTitle,
    enterVersusReady, markVersusReady, returnToTitle, startFromTitle, updateVersusReadyUi, initVersusUi, exitPanel,
    resumeFromPause, changeCamera, controlsOpen
  });

  // 初始 HUD 数字（对应旧脚本顶部的 best 渲染）。
  if ($('best')) $('best').textContent = String(S.best);
}

module.exports = { installUi };
  };
  __modules["leaderboard/config.js"] = function (module, exports, __require) {
'use strict';
// 排行榜独立配置（#1111 批准的 GitHub Pages 公共榜单缓存方案）。
// 正式默认值只有两个公开地址，不含任何密钥：
//   endpoint     —— 腾讯云 CloudBase HTTP 网关（只用于登记昵称、提交成绩）
//                  https://.../liroad-rank
//   boardBaseUrl —— GitHub Pages 上的公共排行榜静态文件目录（只读，不消耗腾讯云额度）
//                  https://coxcaifa.github.io/LiRoad/leaderboard
// 前端查看总榜/周榜只读 boardBaseUrl 下的 all.json / week.json；不再为看榜访问腾讯云。
// 测试注入 window.__LIROAD_LEADERBOARD__ 覆盖；false 直接关闭全部排行榜入口。
const PRODUCTION_ENDPOINT = 'https://magnetic-wolf-d8gz45w4o0d552914-1532210660.ap-shanghai.app.tcloudbase.com/liroad-rank';
const PRODUCTION_BOARD_BASE_URL = 'https://coxcaifa.github.io/LiRoad/leaderboard';
const DEFAULT_TIMEOUT_MS = 3000;
const DEFAULT_BOARD_CACHE_MS = 15 * 60 * 1000;

const DEFAULT_CONFIG = Object.freeze({
  enabled: true,
  endpoint: PRODUCTION_ENDPOINT,
  boardBaseUrl: PRODUCTION_BOARD_BASE_URL,
  timeoutMs: DEFAULT_TIMEOUT_MS,
  boardCacheMs: DEFAULT_BOARD_CACHE_MS
});

function normalizeEndpoint(raw) {
  if (typeof raw !== 'string') return '';
  let value = raw.trim();
  if (!value) return '';
  while (value.endsWith('/')) value = value.slice(0, -1);
  return value;
}

function resolveConfig(raw) {
  if (raw === false) {
    return Object.freeze({enabled: false, endpoint: '', boardBaseUrl: '', timeoutMs: DEFAULT_TIMEOUT_MS, boardCacheMs: DEFAULT_BOARD_CACHE_MS});
  }
  if (raw === undefined || raw === true) return DEFAULT_CONFIG;
  const input = raw && typeof raw === 'object' ? raw : {};
  const timeout = Number(input.timeoutMs);
  const timeoutMs = Number.isFinite(timeout)
    ? Math.min(30000, Math.max(100, Math.round(timeout)))
    : DEFAULT_TIMEOUT_MS;
  const cache = Number(input.boardCacheMs);
  const boardCacheMs = Number.isFinite(cache)
    ? Math.min(24 * 60 * 60 * 1000, Math.max(0, Math.round(cache)))
    : DEFAULT_BOARD_CACHE_MS;
  return Object.freeze({
    enabled: input.enabled !== false,
    endpoint: input.endpoint === undefined ? PRODUCTION_ENDPOINT : normalizeEndpoint(input.endpoint),
    boardBaseUrl: input.boardBaseUrl === undefined ? PRODUCTION_BOARD_BASE_URL : normalizeEndpoint(input.boardBaseUrl),
    timeoutMs,
    boardCacheMs
  });
}

function readRuntimeConfig(scope) {
  const root = scope || (typeof globalThis !== 'undefined' ? globalThis : {});
  return resolveConfig(root.__LIROAD_LEADERBOARD__);
}

module.exports = {
  DEFAULT_CONFIG, DEFAULT_TIMEOUT_MS, DEFAULT_BOARD_CACHE_MS, PRODUCTION_ENDPOINT, PRODUCTION_BOARD_BASE_URL,
  resolveConfig, readRuntimeConfig, normalizeEndpoint
};
  };
  __modules["leaderboard/api.js"] = function (module, exports, __require) {
'use strict';
// 排行榜 HTTP 适配层：页面只依赖这里的 register / getLeaderboard / submitScore。
// 不依赖游戏状态、不自动重试、不打印请求内容（尤其是 Authorization 凭证）。
// 接口契约（v1）：
//   POST {endpoint}/v1/players     {nickname} -> 201 {playerId, credential, nickname}
//                                  409 {error:'nickname_taken'} / 400 {error:'invalid_nickname'}
//   GET  {endpoint}/v1/leaderboard [Authorization: Bearer <credential>]
//        -> 200 {weekKey, boards:{all:{entries:[{rank,nickname,score}],self}, week:{...}}}
//   POST {endpoint}/v1/scores      Authorization: Bearer <credential>
//        {roundId, score, durationMs, gameVersion, mode:'single'}
//        -> 201/200 {roundId, duplicate, personal:{all:{rank,score}, week:{rank,score}}}
const DEFAULT_TIMEOUT_MS = 3000;

class LeaderboardApiError extends Error {
  constructor(code, message, details) {
    super(message || code);
    this.name = 'LeaderboardApiError';
    this.code = code;
    if (details && typeof details === 'object') Object.assign(this, details);
  }
}

function nonEmptyString(value, max) {
  return typeof value === 'string' && value.length > 0 && value.length <= (max || 1000);
}

function parseScope(value, label) {
  if (!value || typeof value !== 'object' || !Array.isArray(value.entries)) {
    throw new LeaderboardApiError('bad_response', label + ' 榜单格式错误');
  }
  if (!Object.prototype.hasOwnProperty.call(value, 'self')) {
    throw new LeaderboardApiError('bad_response', label + ' 榜单缺少 self');
  }
  const entries = value.entries.map(item => {
    if (!item || typeof item !== 'object' ||
        !Number.isInteger(item.rank) || item.rank < 1 ||
        !nonEmptyString(item.nickname, 40) ||
        !Number.isFinite(item.score) || item.score < 0) {
      throw new LeaderboardApiError('bad_response', label + ' 榜单条目格式错误');
    }
    return {rank: item.rank, nickname: item.nickname, score: item.score};
  });
  let self = null;
  if (value.self !== null) {
    const item = value.self;
    if (!item || typeof item !== 'object' || !nonEmptyString(item.nickname, 40)) {
      throw new LeaderboardApiError('bad_response', label + ' 个人排名格式错误');
    }
    const rankOk = item.rank === null || (Number.isInteger(item.rank) && item.rank >= 1);
    const scoreOk = item.score === null || (Number.isFinite(item.score) && item.score >= 0);
    if (!rankOk || !scoreOk || ((item.rank === null) !== (item.score === null))) {
      throw new LeaderboardApiError('bad_response', label + ' 个人排名数值错误');
    }
    self = {rank: item.rank, nickname: item.nickname, score: item.score};
  }
  return {entries, self};
}

function parseBoardPayload(payload) {
  if (!payload || typeof payload !== 'object' || !payload.boards || typeof payload.boards !== 'object') {
    throw new LeaderboardApiError('bad_response', '排行榜数据格式错误');
  }
  return {
    weekKey: typeof payload.weekKey === 'string' ? payload.weekKey : '',
    boards: {
      all: parseScope(payload.boards.all, '总榜'),
      week: parseScope(payload.boards.week, '周榜')
    }
  };
}

function parsePersonal(value, label) {
  if (!value || typeof value !== 'object') throw new LeaderboardApiError('bad_response', label + ' 个人成绩格式错误');
  const rankOk = value.rank === null || (Number.isInteger(value.rank) && value.rank >= 1);
  const scoreOk = value.score === null || (Number.isFinite(value.score) && value.score >= 0);
  if (!rankOk || !scoreOk) throw new LeaderboardApiError('bad_response', label + ' 个人成绩数值错误');
  return {rank: value.rank, score: value.score};
}

function parseSubmitPayload(payload) {
  if (!payload || typeof payload !== 'object' || !nonEmptyString(payload.roundId, 64) ||
      !payload.personal || typeof payload.personal !== 'object') {
    throw new LeaderboardApiError('bad_response', '成绩提交返回格式错误');
  }
  return {
    roundId: payload.roundId,
    duplicate: !!payload.duplicate,
    personal: {
      all: parsePersonal(payload.personal.all, '总榜'),
      week: parsePersonal(payload.personal.week, '周榜')
    }
  };
}

function createApi(options) {
  const input = options || {};
  const endpoint = typeof input.endpoint === 'string' ? input.endpoint.replace(/\/+$/, '') : '';
  const timeoutNumber = Number(input.timeoutMs);
  const timeoutMs = Number.isFinite(timeoutNumber) && timeoutNumber > 0 ? timeoutNumber : DEFAULT_TIMEOUT_MS;
  const fetchImpl = input.fetchImpl || (typeof fetch === 'function' ? fetch.bind(globalThis) : null);

  async function request(path, opts) {
    const options = opts || {};
    if (!endpoint) throw new LeaderboardApiError('not_configured', '排行榜服务尚未接通');
    if (typeof fetchImpl !== 'function') throw new LeaderboardApiError('unsupported', '当前环境不支持网络请求');
    const controller = new AbortController();
    let timedOut = false;
    let externallyAborted = false;
    const external = options.signal || null;
    const timer = setTimeout(() => { timedOut = true; try { controller.abort(); } catch {} }, timeoutMs);
    const onExternalAbort = () => { externallyAborted = true; try { controller.abort(); } catch {} };
    if (external) {
      if (external.aborted) { clearTimeout(timer); throw new LeaderboardApiError('aborted', '请求已取消'); }
      external.addEventListener('abort', onExternalAbort, {once: true});
    }
    const transport = () => {
      if (timedOut) return new LeaderboardApiError('timeout', '排行榜请求超时');
      if (externallyAborted || (external && external.aborted)) return new LeaderboardApiError('aborted', '请求已取消');
      return new LeaderboardApiError('network', '网络连接失败');
    };
    try {
      const headers = {'Accept': 'application/json'};
      if (options.credential) headers['Authorization'] = 'Bearer ' + options.credential;
      if (options.body !== undefined) headers['Content-Type'] = 'application/json';
      let response;
      try {
        response = await fetchImpl(endpoint + path, {
          method: options.method || 'GET',
          headers,
          body: options.body === undefined ? undefined : JSON.stringify(options.body),
          signal: controller.signal,
          cache: 'no-store',
          credentials: 'omit',
          mode: 'cors'
        });
      } catch (error) {
        if (timedOut || externallyAborted) throw transport();
        throw new LeaderboardApiError('network', '网络连接失败', {cause: String(error && error.message || error)});
      }
      let payload = null;
      let parsed = false;
      try { payload = await response.json(); parsed = true; } catch (error) {
        if (timedOut || externallyAborted) throw transport();
      }
      if (timedOut || externallyAborted) throw transport();
      if (!response.ok) {
        const serverError = parsed && payload && typeof payload.error === 'string' ? payload.error : '';
        if (response.status === 409) {
          const code = serverError === 'round_conflict' ? 'round_conflict' : 'nickname_taken';
          throw new LeaderboardApiError(code, code === 'round_conflict' ? '对局编号冲突' : '昵称已被登记', {status: 409});
        }
        if (response.status === 401) throw new LeaderboardApiError('unauthorized', '匿名身份无效', {status: 401});
        if (response.status === 429) throw new LeaderboardApiError('rate_limited', '操作过于频繁', {status: 429});
        if (response.status === 400 || response.status === 422) {
          const allowed = ['invalid_nickname', 'invalid_round', 'invalid_score', 'invalid_mode', 'invalid_request'];
          const code = allowed.includes(serverError) ? serverError : 'bad_request';
          throw new LeaderboardApiError(code, '请求校验失败', {status: response.status});
        }
        if (response.status >= 500) throw new LeaderboardApiError('server', '排行榜服务暂时不可用', {status: response.status});
        throw new LeaderboardApiError('http', '排行榜请求失败', {status: response.status});
      }
      if (!parsed) throw new LeaderboardApiError('bad_response', '排行榜返回内容无法解析');
      return payload;
    } finally {
      clearTimeout(timer);
      if (external) external.removeEventListener('abort', onExternalAbort);
    }
  }

  async function register(nickname, opts) {
    const payload = await request('/v1/players', {
      method: 'POST', body: {nickname}, signal: opts && opts.signal
    });
    if (!payload || typeof payload !== 'object' ||
        !nonEmptyString(payload.playerId, 128) || !nonEmptyString(payload.credential, 512) ||
        !nonEmptyString(payload.nickname, 40)) {
      throw new LeaderboardApiError('bad_response', '登记返回格式错误');
    }
    return {playerId: payload.playerId, credential: payload.credential, nickname: payload.nickname};
  }

  async function getLeaderboard(identity, opts) {
    const payload = await request('/v1/leaderboard', {
      signal: opts && opts.signal,
      credential: identity && identity.credential
    });
    return parseBoardPayload(payload);
  }

  async function submitScore(round, identity, opts) {
    if (!identity || !identity.credential) throw new LeaderboardApiError('unauthorized', '还没有登记昵称');
    if (!round || typeof round !== 'object') throw new LeaderboardApiError('invalid_score', '成绩数据缺失');
    const payload = await request('/v1/scores', {
      method: 'POST',
      credential: identity.credential,
      signal: opts && opts.signal,
      body: {
        roundId: round.roundId, score: round.score, durationMs: round.durationMs,
        gameVersion: round.gameVersion, mode: 'single'
      }
    });
    const result = parseSubmitPayload(payload);
    if (result.roundId !== round.roundId) throw new LeaderboardApiError('bad_response', '成绩提交返回编号不符');
    return result;
  }

  return {
    endpoint, timeoutMs, configured: !!endpoint && typeof fetchImpl === 'function',
    register, getLeaderboard, submitScore
  };
}

module.exports = {
  LeaderboardApiError, createApi, parseBoardPayload, parseSubmitPayload, DEFAULT_TIMEOUT_MS
};
  };
  __modules["leaderboard/storage.js"] = function (module, exports, __require) {
'use strict';
// 排行榜自己的本地数据（#1111 方案后都在车机本地，不消耗腾讯云额度）：
//   identity    —— 只在云端登记成功之后保存 { playerId, credential, nickname }。
//                  绝不根据昵称缓存“已占名”；本地缓存被云端否认也不能继续当作已登记。
//   pending     —— 只有“本周第一局”或“刷新个人本周最高分”的成绩才进入待上传队列（roundId 为服务端去重键），上限 20 条。
//   weekly      —— 本周本机最高成绩 + 本周已上传/已入队的最高分（用于判断是否需要上传）。
//   self        —— 最近一次成绩提交成功后服务端返回的本人最新总榜/周榜名次（查看公共榜单时直接显示）。
//   board-cache —— 最近一次从 GitHub Pages 读到的公共榜单（读取缓存在 public-board.js 内使用）。
const IDENTITY_KEY = 'liroad.leaderboard.identity.v1';
const PENDING_KEY = 'liroad.leaderboard.pending.v1';
const WEEKLY_KEY = 'liroad.leaderboard.weekly.v1';
const SELF_KEY = 'liroad.leaderboard.self.v1';
const BOARD_CACHE_KEY = 'liroad.leaderboard.board-cache.v1';
const MAX_PENDING = 20;
const ROUND_ID = /^[A-Za-z0-9_-]{16,64}$/;
const WEEK_KEY = /^\d{4}-\d{2}-\d{2}$/;

function isIdentity(value) {
  return !!value && typeof value === 'object' &&
    typeof value.playerId === 'string' && value.playerId.length > 0 && value.playerId.length <= 128 &&
    typeof value.credential === 'string' && value.credential.length > 0 && value.credential.length <= 512 &&
    typeof value.nickname === 'string' && value.nickname.length > 0 && value.nickname.length <= 40;
}

function pickIdentity(value) {
  return {playerId: value.playerId, credential: value.credential, nickname: value.nickname};
}

function isPendingScore(value) {
  return !!value && typeof value === 'object' &&
    typeof value.roundId === 'string' && ROUND_ID.test(value.roundId) &&
    Number.isInteger(value.score) && value.score >= 0 &&
    Number.isInteger(value.durationMs) && value.durationMs >= 0 &&
    typeof value.gameVersion === 'string' && value.gameVersion.length > 0 && value.gameVersion.length <= 32 &&
    Number.isFinite(value.completedAt);
}

function pickPending(value) {
  return {
    roundId: value.roundId, score: value.score, durationMs: value.durationMs,
    gameVersion: value.gameVersion, completedAt: value.completedAt
  };
}

function defaultStorage() {
  try { return typeof localStorage !== 'undefined' ? localStorage : null; } catch { return null; }
}

function createIdentityStore(storage) {
  const explicit = storage !== undefined;
  let memory = null;
  const getStore = () => explicit ? storage : defaultStorage();
  function read() {
    if (memory) return pickIdentity(memory);
    let raw = null;
    try { const store = getStore(); raw = store ? store.getItem(IDENTITY_KEY) : null; } catch { raw = null; }
    if (!raw) return null;
    try {
      const value = JSON.parse(raw);
      if (!isIdentity(value)) return null;
      memory = pickIdentity(value);
      return pickIdentity(memory);
    } catch { return null; }
  }
  function save(identity) {
    if (!isIdentity(identity)) throw new TypeError('invalid leaderboard identity');
    memory = pickIdentity(identity);
    try { const store = getStore(); if (store) store.setItem(IDENTITY_KEY, JSON.stringify(memory)); } catch {}
    return pickIdentity(memory);
  }
  function clear() {
    memory = null;
    try { const store = getStore(); if (store) store.removeItem(IDENTITY_KEY); } catch {}
  }
  return {read, save, clear};
}

function createPendingStore(storage) {
  const explicit = storage !== undefined;
  let cache = null;
  const getStore = () => explicit ? storage : defaultStorage();
  function load() {
    if (cache) return cache.map(pickPending);
    let raw = null;
    try { const store = getStore(); raw = store ? store.getItem(PENDING_KEY) : null; } catch { raw = null; }
    if (raw) {
      try {
        const parsed = JSON.parse(raw);
        cache = Array.isArray(parsed) ? parsed.filter(isPendingScore).slice(-MAX_PENDING).map(pickPending) : [];
      } catch { cache = []; }
    } else cache = [];
    return cache.map(pickPending);
  }
  function persist(list) {
    cache = list.slice(-MAX_PENDING).map(pickPending);
    try { const store = getStore(); if (store) store.setItem(PENDING_KEY, JSON.stringify(cache)); } catch {}
  }
  function add(record) {
    if (!isPendingScore(record)) throw new TypeError('invalid pending score');
    const list = load();
    if (list.some(item => item.roundId === record.roundId)) return false;
    list.push(pickPending(record));
    persist(list);
    return true;
  }
  function remove(roundId) {
    const list = load();
    const next = list.filter(item => item.roundId !== roundId);
    if (next.length === list.length) return false;
    persist(next);
    return true;
  }
  function clear() { persist([]); }
  return {list: load, add, remove, clear};
}

// ---------- 周纪录 / 上传规则（#1111） ----------
// 纯函数，便于单测；存储读写由 createProgressStore 封装。
function emptyProgress(weekKey) {
  return {weekKey, bestRound: null, uploadedScore: null};
}
function cloneRound(value) {
  return {roundId: value.roundId, score: value.score, durationMs: value.durationMs,
    gameVersion: value.gameVersion, completedAt: value.completedAt};
}
function cloneProgress(value) {
  return {weekKey: value.weekKey, bestRound: value.bestRound ? cloneRound(value.bestRound) : null,
    uploadedScore: value.uploadedScore === null || value.uploadedScore === undefined ? null : value.uploadedScore};
}
function normalizeProgress(value, weekKey) {
  if (!value || typeof value !== 'object' || value.weekKey !== weekKey) return emptyProgress(weekKey);
  const bestRound = isPendingScore(value.bestRound) ? cloneRound(value.bestRound) : null;
  const uploadedScore = Number.isInteger(value.uploadedScore) && value.uploadedScore >= 0 ? value.uploadedScore : null;
  return {weekKey, bestRound, uploadedScore};
}
// 一局正常单人成绩结算：总是更新本周本机最高分；只有已登记、且本周还没有已上传成绩或本局严格高于已上传最高分时才上传。
function recordLocalScore(progress, round, hasIdentity) {
  if (!isPendingScore(round)) throw new TypeError('invalid round');
  const state = cloneProgress(progress);
  if (!state.bestRound || round.score > state.bestRound.score) state.bestRound = cloneRound(round);
  let shouldUpload = false;
  if (hasIdentity && (state.uploadedScore === null || round.score > state.uploadedScore)) {
    state.uploadedScore = round.score;
    shouldUpload = true;
  }
  return {progress: state, shouldUpload};
}
// 登记成功（或重新登记）后：本周本机最高分还没上传过，就补传这一局。
function recordRegistered(progress) {
  const state = cloneProgress(progress);
  if (!state.bestRound) return {progress: state, round: null};
  if (state.uploadedScore !== null && state.bestRound.score <= state.uploadedScore) return {progress: state, round: null};
  state.uploadedScore = state.bestRound.score;
  return {progress: state, round: cloneRound(state.bestRound)};
}
// 提交成功：服务端返回的本周个人最高分是权威基线，取本局分数、服务端分数、原基线的最大值。
function recordServerWeekScore(progress, serverScore, submittedScore) {
  const state = cloneProgress(progress);
  let best = state.uploadedScore;
  for (const value of [serverScore, submittedScore]) {
    if (Number.isInteger(value) && value >= 0 && (best === null || value > best)) best = value;
  }
  state.uploadedScore = best;
  return state;
}
// 云端明确拒绝凭证（401）：身份要清掉，上传基线也清掉，重新登记后本周最佳可以补传。
function recordUnauthorized(progress) {
  return {weekKey: progress.weekKey, bestRound: progress.bestRound ? cloneRound(progress.bestRound) : null, uploadedScore: null};
}

function createProgressStore(storage) {
  const explicit = storage !== undefined;
  let memory = null;
  const getStore = () => explicit ? storage : defaultStorage();
  function read(weekKey) {
    let raw = null;
    try { const store = getStore(); raw = store ? store.getItem(WEEKLY_KEY) : null; } catch { raw = null; }
    let parsed = null;
    if (raw) { try { parsed = JSON.parse(raw); } catch { parsed = null; } }
    if (parsed === null && memory) parsed = memory;
    const state = normalizeProgress(parsed, weekKey);
    memory = cloneProgress(state);
    return cloneProgress(state);
  }
  function save(progress) {
    memory = cloneProgress(progress);
    try { const store = getStore(); if (store) store.setItem(WEEKLY_KEY, JSON.stringify(memory)); } catch {}
    return cloneProgress(memory);
  }
  function clear() {
    memory = null;
    try { const store = getStore(); if (store) store.removeItem(WEEKLY_KEY); } catch {}
  }
  return {read, save, clear};
}

// ---------- 最近一次提交成功后的本人名次快照 ----------
function isRankPair(value) {
  if (!value || typeof value !== 'object') return false;
  const rankOk = value.rank === null || (Number.isInteger(value.rank) && value.rank >= 1);
  const scoreOk = value.score === null || (Number.isFinite(value.score) && value.score >= 0);
  return rankOk && scoreOk && ((value.rank === null) === (value.score === null));
}
function isSelfSnapshot(value) {
  return !!value && typeof value === 'object' &&
    typeof value.weekKey === 'string' && WEEK_KEY.test(value.weekKey) &&
    typeof value.nickname === 'string' && value.nickname.length > 0 && value.nickname.length <= 40 &&
    isRankPair(value.all) && isRankPair(value.week) && Number.isFinite(value.updatedAt);
}
function pickSelfSnapshot(value) {
  return {
    weekKey: value.weekKey, nickname: value.nickname,
    all: {rank: value.all.rank, score: value.all.score},
    week: {rank: value.week.rank, score: value.week.score},
    updatedAt: value.updatedAt
  };
}
function createSelfStore(storage) {
  const explicit = storage !== undefined;
  let memory = null;
  const getStore = () => explicit ? storage : defaultStorage();
  function read() {
    let raw = null;
    try { const store = getStore(); raw = store ? store.getItem(SELF_KEY) : null; } catch { raw = null; }
    if (raw) {
      try {
        const parsed = JSON.parse(raw);
        if (isSelfSnapshot(parsed)) { memory = pickSelfSnapshot(parsed); return pickSelfSnapshot(memory); }
      } catch {}
    }
    return memory ? pickSelfSnapshot(memory) : null;
  }
  function save(snapshot) {
    if (!isSelfSnapshot(snapshot)) throw new TypeError('invalid self snapshot');
    memory = pickSelfSnapshot(snapshot);
    try { const store = getStore(); if (store) store.setItem(SELF_KEY, JSON.stringify(memory)); } catch {}
    return pickSelfSnapshot(memory);
  }
  function clear() {
    memory = null;
    try { const store = getStore(); if (store) store.removeItem(SELF_KEY); } catch {}
  }
  return {read, save, clear};
}

module.exports = {
  IDENTITY_KEY, PENDING_KEY, WEEKLY_KEY, SELF_KEY, BOARD_CACHE_KEY, MAX_PENDING, ROUND_ID, WEEK_KEY,
  isIdentity, isPendingScore, isRankPair, isSelfSnapshot,
  createIdentityStore, createPendingStore, createProgressStore, createSelfStore,
  emptyProgress, normalizeProgress, recordLocalScore, recordRegistered, recordServerWeekScore, recordUnauthorized
};
  };
  __modules["leaderboard/week.js"] = function (module, exports, __require) {
'use strict';
// 周榜按中国标准时间（UTC+8，无夏令时）的周一开始。
// 与 backend/functions/liroad-rank/src/week.js 同一口径；返回周一日期 YYYY-MM-DD。
const CST_OFFSET_MS = 8 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

function pad2(value) { return String(value).padStart(2, '0'); }

function weekKeyFor(date) {
  const input = date instanceof Date ? date : new Date(date);
  const shifted = new Date(input.getTime() + CST_OFFSET_MS);
  const sinceMonday = (shifted.getUTCDay() + 6) % 7; // Sun=0 → 6, Mon=1 → 0
  const monday = new Date(shifted.getTime() - sinceMonday * DAY_MS);
  return monday.getUTCFullYear() + '-' + pad2(monday.getUTCMonth() + 1) + '-' + pad2(monday.getUTCDate());
}

module.exports = {weekKeyFor};
  };
  __modules["leaderboard/public-board.js"] = function (module, exports, __require) {
'use strict';
// 公共排行榜读取（#1111）：只访问 GitHub Pages 上的静态文件
//   {boardBaseUrl}/all.json   总榜
//   {boardBaseUrl}/week.json  本周榜
// 不访问腾讯云、不带任何身份凭证；文件里只有公开的昵称、分数、排名。
// 车机本地缓存最近一次成功读取的榜单：默认 15 分钟内重复打开榜单不联网；
// 超过缓存时间会重新读取，网络失败时回退到上次缓存并标记 stale=true。
const {BOARD_CACHE_KEY} = __require("leaderboard/storage.js");
const {weekKeyFor} = __require("leaderboard/week.js");

const WEEK_KEY = /^\d{4}-\d{2}-\d{2}$/;

class BoardFetchError extends Error {
  constructor(code, message, details) {
    super(message || code);
    this.name = 'BoardFetchError';
    this.code = code;
    if (details && typeof details === 'object') Object.assign(this, details);
  }
}

function nonEmptyString(value, max) {
  return typeof value === 'string' && value.length > 0 && value.length <= (max || 1000);
}

function parseEntries(value, label) {
  if (!Array.isArray(value)) throw new BoardFetchError('bad_response', label + ' 榜单格式错误');
  if (value.length > 100) throw new BoardFetchError('bad_response', label + ' 榜单条目过多');
  let previousRank = 0;
  return value.map(item => {
    if (!item || typeof item !== 'object' ||
        !Number.isInteger(item.rank) || item.rank !== previousRank + 1 ||
        !nonEmptyString(item.nickname, 40) ||
        !Number.isFinite(item.score) || item.score < 0) {
      throw new BoardFetchError('bad_response', label + ' 榜单条目格式错误');
    }
    previousRank = item.rank;
    return {rank: item.rank, nickname: item.nickname, score: item.score};
  });
}

function parseBoardFile(payload, scope, label) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new BoardFetchError('bad_response', label + ' 榜单数据格式错误');
  }
  if (payload.scope !== scope) throw new BoardFetchError('bad_response', label + ' 榜单范围不符');
  // 只有周榜需要 weekKey；总榜 all.json 按发布格式没有 weekKey（允许缺失，出现则必须合法）。
  let weekKey = '';
  if (scope === 'week') {
    if (typeof payload.weekKey !== 'string' || !WEEK_KEY.test(payload.weekKey)) {
      throw new BoardFetchError('bad_response', label + ' 榜单缺少周键');
    }
    weekKey = payload.weekKey;
  } else if (payload.weekKey !== undefined && payload.weekKey !== '') {
    if (typeof payload.weekKey !== 'string' || !WEEK_KEY.test(payload.weekKey)) {
      throw new BoardFetchError('bad_response', label + ' 榜单周键格式错误');
    }
    weekKey = payload.weekKey;
  }
  return {
    scope,
    weekKey,
    generatedAt: typeof payload.generatedAt === 'string' ? payload.generatedAt : '',
    publishedAt: typeof payload.publishedAt === 'string' ? payload.publishedAt : '',
    entries: parseEntries(payload.entries, label)
  };
}

function buildResult(files, currentWeekKey, source, stale) {
  const weekStale = files.week.weekKey !== currentWeekKey;
  return {
    weekKey: currentWeekKey,
    weekFileKey: files.week.weekKey,
    weekStale,
    boards: {
      all: {entries: files.all.entries.map(item => ({...item}))},
      week: {entries: weekStale ? [] : files.week.entries.map(item => ({...item}))}
    },
    source,
    stale: !!stale,
    generatedAt: files.all.generatedAt || files.week.generatedAt || ''
  };
}

function defaultStorage() {
  try { return typeof localStorage !== 'undefined' ? localStorage : null; } catch { return null; }
}

function createPublicBoardClient(options) {
  const input = options || {};
  const baseUrl = typeof input.baseUrl === 'string' ? input.baseUrl.replace(/\/+$/, '') : '';
  const timeoutNumber = Number(input.timeoutMs);
  const timeoutMs = Number.isFinite(timeoutNumber) && timeoutNumber > 0 ? timeoutNumber : 3000;
  const cacheNumber = Number(input.cacheTtlMs);
  const cacheTtlMs = Number.isFinite(cacheNumber) && cacheNumber >= 0 ? cacheNumber : 15 * 60 * 1000;
  const fetchImpl = input.fetchImpl || (typeof fetch === 'function' ? fetch.bind(globalThis) : null);
  const clock = typeof input.clock === 'function' ? input.clock : () => Date.now();
  const explicitStorage = input.storage !== undefined;
  const getStore = () => explicitStorage ? input.storage : defaultStorage();
  let memoryCache = null;
  let memoryOnly = false;

  function readCache() {
    if (!memoryOnly) {
      try {
        const store = getStore();
        if (store) {
          const raw = store.getItem(BOARD_CACHE_KEY);
          if (!raw) { memoryCache = null; return null; }
          try {
            const parsed = JSON.parse(raw);
            if (parsed && typeof parsed === 'object' && Number.isFinite(parsed.savedAt)) {
              const all = parseBoardFile(parsed.all, 'all', '总榜');
              const week = parseBoardFile(parsed.week, 'week', '周榜');
              memoryCache = {savedAt: parsed.savedAt, all, week};
              return memoryCache;
            }
          } catch {}
          memoryCache = null;
          return null;
        }
      } catch { memoryOnly = true; }
    }
    return memoryCache;
  }

  function writeCache(files) {
    memoryCache = {
      savedAt: clock(),
      all: {...files.all, entries: files.all.entries.map(item => ({...item}))},
      week: {...files.week, entries: files.week.entries.map(item => ({...item}))}
    };
    if (memoryOnly) return;
    try {
      const store = getStore();
      if (store) store.setItem(BOARD_CACHE_KEY, JSON.stringify(memoryCache));
    } catch { memoryOnly = true; }
  }

  function clearCache() {
    memoryCache = null;
    try { const store = getStore(); if (store) store.removeItem(BOARD_CACHE_KEY); } catch {}
  }

  async function fetchJson(url, signal) {
    if (typeof fetchImpl !== 'function') throw new BoardFetchError('not_configured', '当前环境不支持网络请求');
    const controller = new AbortController();
    let timedOut = false;
    let externallyAborted = false;
    const external = signal || null;
    const timer = setTimeout(() => { timedOut = true; try { controller.abort(); } catch {} }, timeoutMs);
    const onExternalAbort = () => { externallyAborted = true; try { controller.abort(); } catch {} };
    if (external) {
      if (external.aborted) { clearTimeout(timer); throw new BoardFetchError('aborted', '请求已取消'); }
      external.addEventListener('abort', onExternalAbort, {once: true});
    }
    const transport = () => {
      if (externallyAborted || (external && external.aborted)) return new BoardFetchError('aborted', '请求已取消');
      if (timedOut) return new BoardFetchError('timeout', '排行榜加载超时');
      return new BoardFetchError('network', '网络连接失败');
    };
    try {
      let response;
      try {
        response = await fetchImpl(url, {
          method: 'GET',
          headers: {'Accept': 'application/json'},
          signal: controller.signal,
          cache: 'no-store',
          credentials: 'omit',
          mode: 'cors'
        });
      } catch (error) {
        if (timedOut || externallyAborted) throw transport();
        throw new BoardFetchError('network', '网络连接失败');
      }
      let payload = null;
      let parsed = false;
      try { payload = await response.json(); parsed = true; } catch (error) {
        if (timedOut || externallyAborted) throw transport();
      }
      if (timedOut || externallyAborted) throw transport();
      if (!response.ok) throw new BoardFetchError('http', '排行榜请求失败', {status: response.status});
      if (!parsed) throw new BoardFetchError('bad_response', '排行榜返回内容无法解析');
      return payload;
    } finally {
      clearTimeout(timer);
      if (external) external.removeEventListener('abort', onExternalAbort);
    }
  }

  async function fetchFiles(signal) {
    const [allPayload, weekPayload] = await Promise.all([
      fetchJson(baseUrl + '/all.json', signal),
      fetchJson(baseUrl + '/week.json', signal)
    ]);
    return {
      savedAt: clock(),
      all: parseBoardFile(allPayload, 'all', '总榜'),
      week: parseBoardFile(weekPayload, 'week', '周榜')
    };
  }

  async function getBoards(opts) {
    const options = opts || {};
    if (!baseUrl || typeof fetchImpl !== 'function') {
      throw new BoardFetchError('not_configured', '排行榜服务尚未接通');
    }
    const nowMs = clock();
    const cached = readCache();
    const fresh = cached && nowMs >= cached.savedAt && nowMs - cached.savedAt <= cacheTtlMs;
    if (!options.force && fresh) {
      return buildResult(cached, weekKeyFor(new Date(nowMs)), 'cache', false);
    }
    try {
      const files = await fetchFiles(options.signal);
      writeCache(files);
      return buildResult(files, weekKeyFor(new Date(clock())), 'network', false);
    } catch (error) {
      if (error && error.code === 'aborted') throw error;
      if (cached) return buildResult(cached, weekKeyFor(new Date(clock())), 'cache', true);
      throw error;
    }
  }

  return {
    configured: !!baseUrl && typeof fetchImpl === 'function',
    baseUrl, timeoutMs, cacheTtlMs,
    getBoards, readCache, clearCache
  };
}

module.exports = {
  BoardFetchError, createPublicBoardClient, parseBoardFile, parseEntries, buildResult, WEEK_KEY
};
  };
  __modules["leaderboard/nickname.js"] = function (module, exports, __require) {
'use strict';
// 昵称展示形式与校验（与云端同一口径，但最终唯一性和权属只由服务端裁决）。
// 规则（#1013）：2–10 个字符；仅中文、英文、数字；不允许空白和特殊字符；
// 英文大小写视为相同、全角半角先统一（NFKC），例如 LiRoad = liroad = ＬｉＲｏａｄ。
const NICKNAME_MIN = 2;
const NICKNAME_MAX = 10;
const NICKNAME_BODY = /^[0-9A-Za-z\u3400-\u4dbf\u4e00-\u9fff]+$/u;

function validateNickname(raw) {
  if (typeof raw !== 'string' || raw.length === 0) {
    return {ok: false, reason: 'empty', message: '请输入昵称'};
  }
  const normalized = typeof raw.normalize === 'function' ? raw.normalize('NFKC') : raw;
  const chars = Array.from(normalized);
  if (chars.length < NICKNAME_MIN || chars.length > NICKNAME_MAX) {
    return {ok: false, reason: 'length', message: '昵称需要 2–10 个字符'};
  }
  if (!NICKNAME_BODY.test(normalized)) {
    return {ok: false, reason: 'characters', message: '昵称只能使用中文、英文或数字，不能有空格或符号'};
  }
  return {ok: true, nickname: normalized, key: normalized.toLowerCase()};
}

module.exports = { NICKNAME_MIN, NICKNAME_MAX, validateNickname };
  };
  __modules["leaderboard/ui.js"] = function (module, exports, __require) {
'use strict';
// 排行榜界面与成绩同步（#1111 GitHub Pages 公共榜单缓存方案）。
//  · 看榜：只读 GitHub Pages 的静态文件 all.json / week.json（可走本地缓存），不访问腾讯云。
//  · 成绩：只有“本周第一局有效成绩”或“刷新个人本周最高分”才上传；未破纪录的成绩只留本机。
//  · 网络异常时暂存待上传队列，联网/回到页面/下次结算时自动补传。
//  · 提交成功后服务端返回本人最新总榜/周榜名次，立即显示；公共榜单约每 30 分钟合并发布一次。
//  · 只有本文件的点击/结算回调会触发网络请求；不改 S.panel / S.titleOpen / S.game，
//    所以查榜、登记、提交失败或迟到都不会阻塞开局、结算与再来一局。
const { $ } = __require("dom.js");
const { validateNickname } = __require("leaderboard/nickname.js");
const { weekKeyFor } = __require("leaderboard/week.js");
const {
  recordLocalScore, recordRegistered, recordServerWeekScore, recordUnauthorized
} = __require("leaderboard/storage.js");

const GAME_VERSION = 'V15.2';
const TABS = ['all', 'week'];

function newRoundId() {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return 'r-' + crypto.randomUUID();
  } catch {}
  let hex = '';
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
      const bytes = new Uint8Array(16);
      crypto.getRandomValues(bytes);
      for (const byte of bytes) hex += byte.toString(16).padStart(2, '0');
    }
  } catch {}
  if (!hex) {
    for (let i = 0; i < 8; i++) hex += Math.floor(Math.random() * 0x100000000).toString(16).padStart(8, '0');
  }
  return 'r-' + Date.now().toString(36) + '-' + hex.slice(0, 32);
}

function registerErrorMessage(error) {
  const code = error && error.code;
  if (code === 'nickname_taken') return '这个昵称已经被登记了，请换一个试试';
  if (code === 'invalid_nickname') return '昵称只能使用 2–10 个中文、英文或数字，请修改后再试';
  if (code === 'rate_limited') return '操作有点频繁，请稍后再试';
  if (code === 'timeout') return '登记请求超时，还没有确认登记成功，请稍后重试';
  if (code === 'network') return '网络连接失败，还没有确认登记成功，请检查网络后重试';
  if (code === 'not_configured') return '排行榜服务尚未接通，暂时不能登记昵称';
  if (code === 'server' || code === 'bad_response' || code === 'http') return '排行榜服务暂时不可用，还没有确认登记成功，请稍后重试';
  return '登记没有成功，请稍后再试';
}

function boardErrorMessage(error) {
  const code = error && error.code;
  if (code === 'timeout') return '排行榜加载超时，请稍后重试';
  if (code === 'network') return '网络连接失败，暂时无法查看排行榜';
  if (code === 'not_configured') return '排行榜服务尚未接通，暂时无法查看排名';
  return '排行榜暂时不可用，请稍后重试';
}

function installLeaderboardUi(S, deps) {
  const { config, api, board, identityStore, pendingStore, progressStore, selfStore } = deps;
  const clock = typeof deps.clock === 'function' ? deps.clock : () => Date.now();
  const layer = $('leaderboardLayer');
  const panel = $('leaderboardPanel');
  const titleRankBtn = $('titleRankBtn');
  const resultRankBtn = $('resultRankBtn');
  if (!layer || !panel || !titleRankBtn || !resultRankBtn) return null;

  const state = {
    open: false, session: 0, source: '', opener: null,
    identity: null, identityEpoch: 0,
    boards: null, weekKey: '', weekFileKey: '', weekStale: false,
    boardState: 'idle', boardError: '', boardSource: '', boardStale: false, generatedAt: '',
    activeTab: 'all',
    registering: false, formError: '', justRegistered: false,
    boardAbort: null, registerAbort: null
  };
  const resultState = {game: null, roundId: '', status: '', code: '', rank: null, weekRank: null};
  let lastSettledGame = null;
  let flushChain = null;

  const tabAll = $('lbTabAll');
  const tabWeek = $('lbTabWeek');
  const list = $('lbList');
  const listRegion = $('lbListRegion');
  const statusEl = $('lbStatus');
  const emptyEl = $('lbEmpty');
  const retryBtn = $('lbRetryBtn');
  const columnsEl = $('lbColumns');
  const selfEl = $('lbSelf');
  const selfName = $('lbSelfName');
  const selfRank = $('lbSelfRank');
  const selfScore = $('lbSelfScore');
  const formEl = $('lbForm');
  const inputEl = $('lbNickname');
  const registerBtn = $('lbRegisterBtn');
  const formMsg = $('lbFormMsg');
  const subtitle = $('lbSubtitle');

  function isCurrent(session) { return state.open && state.session === session; }
  function currentWeekKey() { return weekKeyFor(new Date(clock())); }

  function renderTabs() {
    for (const tab of TABS) {
      const button = tab === 'all' ? tabAll : tabWeek;
      if (!button) continue;
      const active = state.activeTab === tab;
      button.setAttribute('aria-selected', String(active));
      button.tabIndex = active ? 0 : -1;
      button.classList.toggle('is-active', active);
    }
    if (listRegion) listRegion.setAttribute('aria-labelledby', state.activeTab === 'all' ? 'lbTabAll' : 'lbTabWeek');
    if (subtitle) {
      subtitle.textContent = state.activeTab === 'all'
        ? '每位玩家只保留最高步数'
        : '本周内每位玩家的最高步数';
    }
  }

  function renderBoardStatus() {
    if (!statusEl) return;
    let text = '';
    if (state.boardState === 'loading' || state.boardState === 'idle') {
      text = state.boards ? '正在刷新排行榜…' : '正在加载排行榜…';
    } else if (state.boardState === 'error') {
      text = boardErrorMessage({code: state.boardError});
    } else if (state.boardState === 'unconfigured') {
      text = '排行榜服务尚未接通，暂时无法查看排名';
    } else if (state.boardState === 'ok') {
      text = state.boardStale
        ? '网络不稳定，显示上次缓存的排行榜'
        : '公共排行榜约每 30 分钟更新，本人名次在提交后立即显示';
    }
    statusEl.textContent = text;
    statusEl.hidden = !text;
    statusEl.dataset.state = state.boardState;
    const canRetry = state.boardState === 'error' && board.configured;
    if (retryBtn) retryBtn.hidden = !canRetry;
    if (listRegion) listRegion.setAttribute('aria-busy', String(state.boardState === 'loading' || state.boardState === 'idle'));
  }

  function activeEntries() {
    const scope = state.boards ? state.boards[state.activeTab] : null;
    return scope && Array.isArray(scope.entries) ? scope.entries : [];
  }

  function renderList() {
    if (!list) return;
    const entries = activeEntries();
    const identity = state.identity;
    const fragment = document.createDocumentFragment();
    for (const entry of entries) {
      const row = document.createElement('li');
      row.className = 'lb-row';
      row.dataset.rank = String(entry.rank);
      if (identity && entry.nickname === identity.nickname) row.classList.add('is-self');
      const rank = document.createElement('span');
      rank.className = 'lb-rank';
      rank.textContent = String(entry.rank);
      const name = document.createElement('span');
      name.className = 'lb-name';
      name.textContent = entry.nickname;
      const score = document.createElement('span');
      score.className = 'lb-score';
      const value = document.createElement('strong');
      value.textContent = String(entry.score);
      const unit = document.createElement('span');
      unit.className = 'lb-unit';
      unit.textContent = '步';
      score.appendChild(value);
      score.appendChild(unit);
      row.appendChild(rank);
      row.appendChild(name);
      row.appendChild(score);
      fragment.appendChild(row);
    }
    list.replaceChildren(fragment);
    const empty = state.boardState === 'ok' && state.boards && entries.length === 0;
    if (emptyEl) emptyEl.hidden = !empty;
    if (columnsEl) columnsEl.hidden = entries.length === 0;
  }

  function selfPairForTab(tab) {
    const snapshot = selfStore.read();
    if (!snapshot) return null;
    if (tab === 'all') return snapshot.all;
    return snapshot.weekKey === currentWeekKey() ? snapshot.week : null;
  }

  function displayedSelf() {
    const identity = state.identity;
    if (!identity) return null;
    const entries = activeEntries();
    const publicEntry = entries.find(entry => entry.nickname === identity.nickname);
    if (publicEntry) return {rank: publicEntry.rank, nickname: identity.nickname, score: publicEntry.score};
    const pair = selfPairForTab(state.activeTab);
    if (pair && pair.rank !== null && pair.rank !== undefined) {
      return {rank: pair.rank, nickname: identity.nickname, score: pair.score};
    }
    return null;
  }

  function renderSelf() {
    if (!selfEl) return;
    const identity = state.identity;
    if (!identity) { selfEl.hidden = true; return; }
    selfEl.hidden = false;
    if (selfName) selfName.textContent = identity.nickname;
    let meta = '';
    let scoreText = '';
    const loading = state.boardState === 'loading' || state.boardState === 'idle';
    const failed = state.boardState === 'error' || state.boardState === 'unconfigured';
    const own = displayedSelf();
    if (loading) {
      meta = state.justRegistered ? '登记成功，正在更新排名…' : '正在加载排行榜…';
    } else if (failed) {
      if (own) { meta = '第 ' + own.rank + ' 名'; scoreText = own.score !== null && own.score !== undefined ? own.score + ' 步' : ''; }
      else meta = state.justRegistered ? '登记成功，排名暂时无法更新' : '排名暂时无法更新';
    } else if (own) {
      meta = '第 ' + own.rank + ' 名';
      scoreText = own.score !== null && own.score !== undefined ? own.score + ' 步' : '';
    } else if (pendingStore.list().length > 0) {
      meta = '成绩待同步，稍后更新名次';
    } else {
      meta = '暂未上榜';
    }
    if (selfRank) selfRank.textContent = meta;
    if (selfScore) selfScore.textContent = scoreText;
    selfEl.dataset.board = state.activeTab;
  }

  function renderForm() {
    if (!formEl) return;
    const show = !!api.configured && !state.identity;
    formEl.hidden = !show;
    if (registerBtn) {
      registerBtn.disabled = state.registering;
      registerBtn.textContent = state.registering ? '登记中…' : '登记昵称';
    }
    if (inputEl) inputEl.disabled = state.registering;
    if (formMsg) {
      formMsg.textContent = state.formError || '';
      formMsg.hidden = !state.formError;
    }
  }

  function renderAll() {
    renderTabs();
    renderBoardStatus();
    renderList();
    renderSelf();
    renderForm();
  }

  function updateResultStatusDom() {
    const el = $('resultRankStatus');
    if (!el) return;
    if (!config.enabled || !api.configured || !resultState.game || resultState.game !== S.game) {
      el.hidden = true;
      return;
    }
    let text = '';
    if (resultState.status === 'unregistered') text = '登记昵称后，本周最高分即可上榜';
    else if (resultState.status === 'pending') text = '成绩待同步，网络恢复后会自动补传';
    else if (resultState.status === 'submitting') text = '正在提交成绩…';
    else if (resultState.status === 'ok') {
      text = resultState.rank ? '成绩已提交 · 总榜第 ' + resultState.rank + ' 名' : '成绩已提交';
      if (resultState.weekRank) text += ' · 周榜第 ' + resultState.weekRank + ' 名';
    } else if (resultState.status === 'local') text = '未刷新本周最高分，本局只保存在本机';
    else if (resultState.status === 'failed') text = '本局成绩未计入排行榜';
    el.textContent = text;
    el.dataset.state = resultState.status;
    el.hidden = !text;
  }

  // ---------- 公共榜单加载：只读 GitHub Pages 静态文件（可走车机本地缓存） ----------
  async function loadBoard(force) {
    if (!board.configured) {
      state.boardState = 'unconfigured';
      state.boardError = '';
      renderAll();
      return;
    }
    const session = state.session;
    if (state.boardAbort) { try { state.boardAbort.abort(); } catch {} }
    const abort = new AbortController();
    state.boardAbort = abort;
    state.boardState = 'loading';
    state.boardError = '';
    renderAll();
    try {
      const data = await board.getBoards({signal: abort.signal, force: !!force});
      if (!isCurrent(session) || state.boardAbort !== abort) return;
      state.boardAbort = null;
      state.boards = data.boards;
      state.weekKey = data.weekKey || '';
      state.weekFileKey = data.weekFileKey || '';
      state.weekStale = !!data.weekStale;
      state.boardSource = data.source || '';
      state.boardStale = !!data.stale;
      state.generatedAt = data.generatedAt || '';
      state.boardState = 'ok';
      renderAll();
    } catch (error) {
      if (!isCurrent(session) || state.boardAbort !== abort) return;
      state.boardAbort = null;
      if (error && error.code === 'aborted') return;
      state.boardError = (error && error.code) || 'network';
      state.boardState = 'error';
      renderAll();
    }
  }

  // ---------- 成绩提交流水线（只在达标成绩入队/登记成功后启动，从不被开局/重玩等待） ----------
  function markCurrent(round) {
    if (!round || resultState.roundId !== round.roundId || resultState.game !== S.game) return false;
    return true;
  }

  function refreshResultAfterFlush() {
    if (!resultState.roundId || resultState.game !== S.game) return;
    const identity = identityStore.read();
    if (!identity) {
      if (resultState.status !== 'failed' && resultState.status !== 'local') resultState.status = 'unregistered';
      resultState.rank = null;
      resultState.weekRank = null;
      updateResultStatusDom();
      return;
    }
    if (resultState.status === 'submitting' || resultState.status === 'pending' || resultState.status === 'unregistered') {
      const stillQueued = pendingStore.list().some(item => item.roundId === resultState.roundId);
      if (stillQueued) {
        resultState.status = 'pending';
      } else {
        const snapshot = selfStore.read();
        if (snapshot && snapshot.all && snapshot.all.rank !== null && snapshot.all.rank !== undefined) {
          resultState.status = 'ok';
          resultState.rank = snapshot.all.rank;
          resultState.weekRank = snapshot.week.rank;
        } else if (resultState.status === 'unregistered') {
          resultState.status = 'local';
        } else if (resultState.status === 'submitting') {
          resultState.status = 'local';
        }
      }
      updateResultStatusDom();
    }
  }

  function flushScores() {
    if (flushChain) return flushChain;
    flushChain = (async () => {
      try {
        while (true) {
          const identity = identityStore.read();
          if (!identity) break;
          const pending = pendingStore.list();
          if (!pending.length) break;
          const round = pending[0];
          if (markCurrent(round) && resultState.status !== 'ok' && resultState.status !== 'failed' && resultState.status !== 'local') {
            resultState.status = 'submitting';
            updateResultStatusDom();
          }
          let outcome = null;
          let stop = false;
          let changed = false;
          try {
            const response = await api.submitScore(round, identity);
            pendingStore.remove(round.roundId);
            const nowMs = clock();
            const weekKey = weekKeyFor(new Date(nowMs));
            try {
              selfStore.save({
                weekKey, nickname: identity.nickname,
                all: response.personal.all, week: response.personal.week, updatedAt: nowMs
              });
            } catch {}
            try {
              const progress = progressStore.read(weekKey);
              progressStore.save(recordServerWeekScore(progress,
                response.personal.week && response.personal.week.score, round.score));
            } catch {}
            outcome = {status: 'ok', rank: response.personal.all.rank, weekRank: response.personal.week.rank, code: ''};
            changed = true;
          } catch (error) {
            const code = (error && error.code) || 'network';
            if (code === 'network' || code === 'timeout' || code === 'server' || code === 'rate_limited') {
              outcome = {status: 'pending', code};
              stop = true;
            } else if (code === 'unauthorized') {
              // 云端明确拒绝这份凭证：清掉本地身份与上传基线，重新登记后本周最佳可以补传。
              pendingStore.remove(round.roundId);
              identityStore.clear();
              selfStore.clear();
              try {
                const weekKey = weekKeyFor(new Date(clock()));
                const progress = progressStore.read(weekKey);
                progressStore.save(recordUnauthorized(progress));
              } catch {}
              if (state.identity) { state.identity = null; state.identityEpoch++; }
              outcome = {status: 'unregistered', code};
              changed = true;
            } else {
              // 4xx/校验失败等永久性问题：丢弃这一局，避免队列卡死；不影响本地成绩。
              pendingStore.remove(round.roundId);
              outcome = {status: 'failed', code};
              changed = true;
            }
          }
          if (markCurrent(round)) {
            resultState.status = outcome.status;
            resultState.code = outcome.code || '';
            resultState.rank = outcome.status === 'ok' ? outcome.rank : null;
            resultState.weekRank = outcome.status === 'ok' ? outcome.weekRank : null;
            updateResultStatusDom();
          }
          if (changed && state.open) renderAll();
          if (stop) break;
        }
      } finally {
        flushChain = null;
      }
      refreshResultAfterFlush();
      if (state.open) renderAll();
    })();
    return flushChain;
  }

  function retryPending() {
    if (!config.enabled) return;
    if (identityStore.read() && pendingStore.list().length > 0) void flushScores();
  }

  // 由 ui.js 的 showPanel('result') 调用。只处理正常单人（非教学/试走/双人/测试场景）。
  function onResultShown() {
    if (!config.enabled) return;
    if (!api.configured) { updateResultStatusDom(); return; }
    const game = S.game;
    if (!game || S.versus.active || !game.ended || !game.resultShown) return;
    if (game.demo || game.tutorial) return;
    if (typeof S.inTutorial === 'function' && S.inTutorial()) return;
    if (S.devScenario && S.devScenario.name) return;
    if (lastSettledGame === game) { updateResultStatusDom(); return; }
    lastSettledGame = game;
    const nowMs = clock();
    const score = Math.max(0, Math.floor(Number(game.farthest) || 0));
    const startedAt = Number.isFinite(game.startedAt) ? game.startedAt : 0;
    const endedAt = Number.isFinite(game.endTime) ? game.endTime : game.time;
    const durationMs = Math.max(0, Math.round((endedAt - startedAt) * 1000));
    const round = {roundId: newRoundId(), score, durationMs, gameVersion: GAME_VERSION, completedAt: nowMs};
    const identity = identityStore.read();
    let decision = {shouldUpload: false};
    try {
      const weekKey = weekKeyFor(new Date(nowMs));
      const progress = progressStore.read(weekKey);
      decision = recordLocalScore(progress, round, !!identity);
      progressStore.save(decision.progress);
    } catch {}
    resultState.game = game;
    resultState.roundId = round.roundId;
    resultState.code = '';
    resultState.rank = null;
    resultState.weekRank = null;
    if (decision.shouldUpload) {
      try { pendingStore.add(round); } catch {}
      resultState.status = identity ? 'pending' : 'unregistered';
      updateResultStatusDom();
      if (identity) void flushScores();
    } else {
      resultState.status = identity ? 'local' : 'unregistered';
      updateResultStatusDom();
    }
  }

  // ---------- 打开 / 关闭对话框（不改游戏状态） ----------
  function focusable() {
    return Array.from(panel.querySelectorAll('button:not([disabled]), input:not([disabled]), [href], [tabindex]:not([tabindex="-1"])'))
      .filter(node => !node.hidden && !node.closest('[hidden]'));
  }

  function onKeyDown(event) {
    if (!state.open) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      close();
      return;
    }
    if (event.key === 'Tab') {
      const nodes = focusable();
      if (!nodes.length) { event.preventDefault(); panel.focus(); return; }
      const first = nodes[0], last = nodes[nodes.length - 1];
      const active = document.activeElement;
      if (event.shiftKey) {
        if (active === first || !panel.contains(active)) { event.preventDefault(); last.focus(); }
      } else if (active === last || !panel.contains(active)) {
        event.preventDefault(); first.focus();
      }
    }
  }

  function switchTab(tab) {
    if (!TABS.includes(tab) || state.activeTab === tab) return;
    state.activeTab = tab;
    renderTabs();
    renderList();
    renderSelf();
  }

  function open(source, opener) {
    if (!config.enabled || state.open) return false;
    state.session++;
    state.open = true;
    state.source = source;
    state.opener = opener || null;
    state.identity = identityStore.read();
    state.identityEpoch++;
    state.boards = null;
    state.weekKey = '';
    state.weekFileKey = '';
    state.weekStale = false;
    state.boardSource = '';
    state.boardStale = false;
    state.generatedAt = '';
    state.boardState = 'idle';
    state.boardError = '';
    state.activeTab = 'all';
    state.registering = false;
    state.formError = '';
    state.justRegistered = false;
    state.boardAbort = null;
    state.registerAbort = null;
    if (inputEl) inputEl.value = '';
    if (formMsg) formMsg.textContent = '';
    layer.hidden = false;
    document.body.classList.add('leaderboard-open');
    renderAll();
    const closeBtn = $('lbCloseBtn');
    if (closeBtn) { try { closeBtn.focus({preventScroll: true}); } catch { closeBtn.focus(); } }
    if (!board.configured) {
      state.boardState = 'unconfigured';
      renderAll();
    } else {
      void loadBoard(false);
    }
    return true;
  }

  function close() {
    if (!state.open) return;
    state.session++;
    state.open = false;
    if (state.boardAbort) { try { state.boardAbort.abort(); } catch {} state.boardAbort = null; }
    if (state.registerAbort) { try { state.registerAbort.abort(); } catch {} state.registerAbort = null; }
    state.registering = false;
    layer.hidden = true;
    document.body.classList.remove('leaderboard-open');
    const opener = state.opener;
    state.opener = null;
    if (opener && document.contains(opener) && !opener.hidden) {
      try { opener.focus({preventScroll: true}); } catch { try { opener.focus(); } catch {} }
    }
  }

  async function handleSubmit(event) {
    if (event) event.preventDefault();
    if (state.registering) return;
    if (!api.configured) {
      state.formError = '排行榜服务尚未接通，暂时不能登记昵称';
      renderForm();
      return;
    }
    if (!inputEl) return;
    const checked = validateNickname(inputEl.value);
    if (!checked.ok) {
      state.formError = checked.message;
      renderForm();
      try { inputEl.focus(); } catch {}
      return;
    }
    const session = state.session;
    state.registering = true;
    state.formError = '';
    renderForm();
    const abort = new AbortController();
    state.registerAbort = abort;
    try {
      const identity = await api.register(checked.nickname, {signal: abort.signal});
      if (!isCurrent(session)) return;
      state.registerAbort = null;
      state.registering = false;
      state.formError = '';
      state.identity = identityStore.save(identity);
      state.identityEpoch++;
      state.justRegistered = true;
      if (inputEl) inputEl.value = '';
      // 本周本机最高分还没上传过：登记成功后自动补传这一局。
      let toUpload = null;
      try {
        const weekKey = weekKeyFor(new Date(clock()));
        const progress = progressStore.read(weekKey);
        const decision = recordRegistered(progress);
        progressStore.save(decision.progress);
        if (decision.round) {
          pendingStore.add(decision.round);
          toUpload = decision.round;
        }
      } catch {}
      if (toUpload && resultState.roundId === toUpload.roundId && resultState.game === S.game && resultState.status === 'unregistered') {
        resultState.status = 'pending';
        updateResultStatusDom();
      }
      renderAll();
      void (async () => {
        await flushScores();
        if (isCurrent(session)) void loadBoard(false);
      })();
    } catch (error) {
      if (!isCurrent(session)) return;
      state.registerAbort = null;
      state.registering = false;
      if (error && error.code === 'aborted') { renderForm(); return; }
      state.formError = registerErrorMessage(error);
      renderForm();
      try { if (inputEl) inputEl.focus(); } catch {}
    }
  }

  titleRankBtn.addEventListener('click', () => {
    if (state.open) return;
    if (!S.titleOpen || S.transition) return;
    open('title', titleRankBtn);
  });
  resultRankBtn.addEventListener('click', () => {
    if (state.open) return;
    if (S.versus.active || S.panel !== 'result') return;
    if (!S.game || !S.game.ended || !S.game.resultShown) return;
    open('result', resultRankBtn);
  });
  $('lbCloseBtn').addEventListener('click', close);
  layer.addEventListener('click', event => { if (event.target === layer) close(); });
  if (retryBtn) retryBtn.addEventListener('click', () => { if (state.boardState !== 'loading') void loadBoard(true); });
  if (tabAll) tabAll.addEventListener('click', () => switchTab('all'));
  if (tabWeek) tabWeek.addEventListener('click', () => switchTab('week'));
  for (const button of [tabAll, tabWeek]) {
    if (!button) continue;
    button.addEventListener('keydown', event => {
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
      event.preventDefault();
      const next = state.activeTab === 'all' ? 'week' : 'all';
      switchTab(next);
      const target = next === 'all' ? tabAll : tabWeek;
      if (target) target.focus();
    });
  }
  if (formEl) formEl.addEventListener('submit', handleSubmit);
  if (inputEl) inputEl.addEventListener('input', () => {
    if (!state.formError) return;
    state.formError = '';
    renderForm();
  });
  document.addEventListener('keydown', onKeyDown);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && state.open) close();
    else if (!document.hidden) retryPending();
  });
  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener('online', () => {
      retryPending();
      if (state.open && board.configured) void loadBoard(true);
    });
  }
  // 上次离线时留下的待补传成绩：页面启动后自动重试（没有待传记录时不发任何请求）。
  setTimeout(() => { try { retryPending(); } catch {} }, 0);

  function snapshot() {
    const identity = state.identity || identityStore.read();
    const entries = activeEntries();
    let self = null;
    if (identity) {
      const publicEntry = entries.find(entry => entry.nickname === identity.nickname);
      if (publicEntry) self = {rank: publicEntry.rank, nickname: identity.nickname, score: publicEntry.score};
      else {
        const pair = selfPairForTab(state.activeTab);
        if (pair && pair.rank !== null) self = {rank: pair.rank, nickname: identity.nickname, score: pair.score};
      }
    }
    const weekKey = currentWeekKey();
    let weekly = null;
    try {
      const progress = progressStore.read(weekKey);
      weekly = {
        weekKey, best: progress.bestRound ? progress.bestRound.score : null,
        uploadedScore: progress.uploadedScore
      };
    } catch {}
    const snapshotSelf = identity ? selfStore.read() : null;
    return {
      enabled: true, configured: !!api.configured, endpoint: api.endpoint || '',
      boardBaseUrl: board.baseUrl || '', boardConfigured: !!board.configured,
      open: state.open, source: state.source,
      boardState: state.boardState, boardError: state.boardError || null, activeTab: state.activeTab,
      weekKey: state.weekKey || '', weekFileKey: state.weekFileKey || '', weekStale: !!state.weekStale,
      boardSource: state.boardSource || '', boardStale: !!state.boardStale, generatedAt: state.generatedAt || '',
      entries: entries.map(item => ({rank: item.rank, nickname: item.nickname, score: item.score})),
      self,
      identity: identity ? {playerId: identity.playerId, nickname: identity.nickname} : null,
      hasPending: pendingStore.list().length,
      weekly,
      selfSnapshot: snapshotSelf ? {
        weekKey: snapshotSelf.weekKey,
        all: {rank: snapshotSelf.all.rank, score: snapshotSelf.all.score},
        week: {rank: snapshotSelf.week.rank, score: snapshotSelf.week.score}
      } : null,
      registering: state.registering,
      formError: state.formError || '',
      lastRound: resultState.roundId
        ? {roundId: resultState.roundId, status: resultState.status, rank: resultState.rank,
          weekRank: resultState.weekRank, code: resultState.code || ''}
        : null
    };
  }

  return {enabled: true, configured: !!api.configured, isOpen: () => state.open, open, close, onResultShown, snapshot, retryPending};
}

module.exports = { installLeaderboardUi, newRoundId, registerErrorMessage, boardErrorMessage };
  };
  __modules["leaderboard/index.js"] = function (module, exports, __require) {
'use strict';
// 排行榜模块入口：单独组装 config / api / public-board / storage / ui（#1111）。
// 游戏其它部分只通过 S.leaderboard.isOpen() 和结算回调与它打交道；
// 这个模块初始化失败或接口不可用时，只隐藏排行入口，不会阻断游戏启动。
const { readRuntimeConfig, resolveConfig } = __require("leaderboard/config.js");
const { createApi } = __require("leaderboard/api.js");
const { createPublicBoardClient } = __require("leaderboard/public-board.js");
const { createIdentityStore, createPendingStore, createProgressStore, createSelfStore } = __require("leaderboard/storage.js");
const { installLeaderboardUi } = __require("leaderboard/ui.js");

function hide(id) {
  const element = typeof document !== 'undefined' ? document.getElementById(id) : null;
  if (element) element.hidden = true;
}

function disabledHandle() {
  return Object.freeze({
    enabled: false, configured: false, isOpen: () => false, open: () => false, close: () => {},
    onResultShown: () => {}, snapshot: () => ({enabled: false, configured: false, open: false})
  });
}

function installLeaderboard(S, options) {
  const opts = options || {};
  let config;
  try { config = opts.config ? resolveConfig(opts.config) : readRuntimeConfig(); }
  catch { config = resolveConfig(undefined); }
  if (!config.enabled) {
    for (const id of ['titleRankBtn', 'resultRankBtn', 'resultRankStatus']) hide(id);
    S.leaderboard = disabledHandle();
    return S.leaderboard;
  }
  try {
    const api = createApi({endpoint: config.endpoint, timeoutMs: config.timeoutMs, fetchImpl: opts.fetchImpl});
    const board = createPublicBoardClient({
      baseUrl: config.boardBaseUrl, timeoutMs: config.timeoutMs,
      cacheTtlMs: config.boardCacheMs, fetchImpl: opts.fetchImpl, storage: opts.storage, clock: opts.clock
    });
    const identityStore = createIdentityStore(opts.storage);
    const pendingStore = createPendingStore(opts.storage);
    const progressStore = createProgressStore(opts.storage);
    const selfStore = createSelfStore(opts.storage);
    const ui = installLeaderboardUi(S, {config, api, board, identityStore, pendingStore, progressStore, selfStore, clock: opts.clock});
    if (!ui) {
      for (const id of ['titleRankBtn', 'resultRankBtn', 'resultRankStatus']) hide(id);
      S.leaderboard = disabledHandle();
      return S.leaderboard;
    }
    S.leaderboard = ui;
    return ui;
  } catch (error) {
    try { console.warn('[leaderboard] 初始化失败，已隐藏排行入口：' + (error && error.message || error)); } catch {}
    for (const id of ['titleRankBtn', 'resultRankBtn', 'resultRankStatus']) hide(id);
    S.leaderboard = disabledHandle();
    return S.leaderboard;
  }
}

module.exports = { installLeaderboard };
  };
  __modules["diagnostics.js"] = function (module, exports, __require) {
'use strict';
// 只读诊断（window.__liroadV5）：供离线试玩检查读取状态，不参与任何玩法。
const { $ } = __require("dom.js");

function installDiagnostics(S) {
  const { WATER, RAPIDS, RAIL, OBSTACLE, POLICE, TRAFFIC, LANE, VEHICLE_MODELS, cars, VERSUS, TUT,
    FAILURE_MOTION, motion, CHARGER_FIT, RECORD_FX, WATER_FX, PACE_V11_3, world, TUTORIAL_TOP, TUTORIAL_SHIFT,
    mapCode, loadMap, buildTerrain, startVersusRound, trafficAt, paceViewLead, paceExitLead, secondsLeft,
    laneTiltDelta, railPhase, terrainRow, roadDir, laneAt, laneX, tutorialGuidance, introActive, introLeadCells,
    trafficResultMs, pace, TERRAIN_WEIGHTS, CHAIN, SAFE, inTutorial } = S;

  window.__liroadV5 = Object.freeze({
    version: 'V15.2',
    get art() { return S.artMode; },
    get assets() {
      const coreDone = S.artCoreEntries.filter(([key]) => S.artImages.has(key) || S.artFailures.has(key)).length;
      return {loaded: S.artImages.size, total: S.artEntries.length, failed: Array.from(S.artFailures),
        coreDone, coreTotal: S.artCoreEntries.length,
        coreFailed: S.artCoreEntries.filter(([key]) => S.artFailures.has(key)).map(([key]) => key),
        corePending: S.artCoreEntries.filter(([key]) => !S.artImages.has(key) && !S.artFailures.has(key)).map(([key]) => key),
        keys: [...S.artImages.keys()], pending: S.artEntries.map(([key]) => key).filter(key => !S.artImages.has(key) && !S.artFailures.has(key))};
    },
    get loading() {
      const order = S.loadLog.map(item => ({...item}));
      const boot = S.boot ? {
        state: S.boot.state, ready: S.boot.ready, startedAt: S.boot.startedAt, readyAt: S.boot.readyAt,
        readyLatencyMs: S.boot.readyLatencyMs, totalWeight: S.boot.totalWeight, settledWeight: S.boot.settledWeight,
        target: +S.boot.target.toFixed(4), displayed: +S.boot.displayed.toFixed(4), percent: S.boot.percent,
        failedAttempts: S.boot.failedAttempts, retries: S.boot.retries,
        finalFailures: S.boot.finalFailures.slice(), slow: S.boot.slow, slowSince: S.boot.slowSince,
        lastProgressAt: S.boot.lastProgressAt, reloadVisible: S.boot.reloadVisible, reloadClicks: S.boot.reloadClicks,
        loaderHidden: S.boot.loaderHidden, queueDone: !!S.boot.queueDone, tuning: {...S.boot.tuning},
        items: Object.fromEntries(S.boot.order.map(key => [key, {...S.boot.items[key]}]))
      } : null;
      return {started: !!S.assetsPipelineStarted, log: order,
        audioStartOrder: order.filter(item => item.kind === 'audio').map(item => item.name),
        firstLoad: order.length ? order[0] : null,
        firstAudio: order.find(item => item.kind === 'audio') || null,
        audioBytesStarted: [...S.sound.loading.keys()], audioBuffers: [...S.sound.buffers.keys()],
        decoded: S.sound.decoded, bgmStarted: S.sound.bgmStarted,
        stage: S.artMode === 'loading' ? 'core' : (S.artMode === 'v5' ? 'playable' : S.artMode),
        audioTiers: S.AUDIO_TIERS || null, boot};
    },
    get streetscape() { return Array.from(S.seenParkTypes).sort(); },
    get mapCode() { return mapCode(); },
    // 仅供测试复现固定地图；界面已没有地图码入口，也不向玩家展示地图码。
    loadMap(code) { return loadMap(code); },
    loadVersusMap(code) {
      if (!S.versus.active || typeof code !== 'string') return false;
      const match = /^44-([0-9A-Za-z]+)$/.exec(code.trim());
      if (!match || match[1].charAt(0) === '0') return false;
      const seed = parseInt(match[1], 36);
      if (!Number.isFinite(seed) || seed < 1 || seed > 4294967295) return false;
      buildTerrain(seed);
      startVersusRound(false);
      return true;
    },
    // 只读诊断：给定未来时刻某格是否有车（供自动测“等车空隙”用，不改变玩法）。
    trafficAt(x, y, time) { return trafficAt(x, y, typeof time === 'number' ? time : S.game.time); },
    get input() { return S.config.input; },
    get pace() { return {limit: pace.limit, seconds: pace.seconds, warn: pace.warn, left: secondsLeft(),
      viewLead: +paceViewLead().toFixed(4), viewTargetY: +(S.game.y + paceViewLead()).toFixed(4),
      exitLead: +paceExitLead().toFixed(4)}; },
    get floeMoods() {
      return [...S.game.floeMoods].map(([key, mood]) => ({key,
        sink: +mood.sink.toFixed(4), roll: +mood.roll.toFixed(4), standing: mood.standing}));
    },
    get chargerFit() {
      const d = S.art.sprites.charger;
      return {screenWidthCells: +d.screenWidthCells.toFixed(4), screenRotationDegrees: d.screenRotationDegrees,
        scale: CHARGER_FIT.screenWidthScale, followLaneTilt: !!d.followLaneTilt,
        displayRotationDegrees: +(d.screenRotationDegrees + (d.followLaneTilt ? laneTiltDelta() * 180 / Math.PI : 0)).toFixed(4)};
    },
    get rules() {
      return {
        mapPrefix: '44-', chainChance: CHAIN.chance, safeOneChance: SAFE.one,
        terrainWeights: TERRAIN_WEIGHTS.map(([kind, weight]) => ({kind, weight})),
        water: {...WATER}, rapids: {...RAPIDS}, rail: {...RAIL}, obstacle: {...OBSTACLE}, police: {...POLICE},
        traffic: {...TRAFFIC}, lane: {slots: LANE.slots, initial: LANE.initial, step: LANE.step},
        models: Object.fromEntries(Object.entries(VEHICLE_MODELS).map(([k, v]) => [k, {...v}])),
        vehicles: Object.fromEntries(Object.entries(cars).map(([k, v]) => [k, {model: v.model, length: v.length}]))
      };
    },
    get obstacleStats() { return JSON.parse(JSON.stringify(S.obstacleStats)); },
    // 只读地形快照：当前行前后 36 行，供实机检查核对地形、障碍、铁路相位、水路参数。
    get terrain() {
      const list = [];
      const from = Math.max(0, Math.floor(S.game.y) - 1);
      const to = Math.floor(S.game.y) + 36;
      for (let y = from; y <= to; y++) {
        const row = terrainRow(y);
        if (!row) continue;
        const item = {y, type: row.type, seg: row.seg, obstacles: (row.obstacles || []).map(o => ({x: o.x, type: o.type}))};
        if (row.type === 'road') item.dir = roadDir(y);
        if (row.type === 'water') item.water = {dir: row.water.dir, speed: row.water.speed,
          floes: row.water.floes.map(f => ({start: f.start, len: f.len})),
          rocks: (row.water.rocks || []).map(r => ({x: r.x}))};
        if (row.type === 'rail') {
          const ph = railPhase(row.rail, S.game.time);
          const r = row.rail;
          item.phase = ph.phase; item.state = ph.state;
          item.left = Number.isFinite(ph.left) ? +ph.left.toFixed(4) : null;
          item.triggerAt = r.triggerAt === null ? null : +r.triggerAt.toFixed(4);
          item.warnStart = r.warnStart === null ? null : +r.warnStart.toFixed(4);
          item.passStart = r.passStart === null ? null : +r.passStart.toFixed(4);
          item.passEnd = r.passEnd === null ? null : +r.passEnd.toFixed(4);
          item.dir = r.dir; item.pass = +r.pass.toFixed(4); item.lead = +r.lead.toFixed(4);
        item.center = ph.phase === 'train' ? +ph.center.toFixed(4) : null;
        item.red = S.railRed(ph); // V15：warning 亮，train / done / idle 不亮
        item.count = 1; item.trainIndex = ph.phase === 'train' ? 0 : -1;
          item.trains = r.triggerAt === null ? [] : [{index: 0, start: +r.passStart.toFixed(4),
            end: +r.passEnd.toFixed(4), pass: +r.pass.toFixed(4), dir: r.dir}];
        }
        list.push(item);
      }
      return list;
    },
    get segments() {
      return S.terrain.segments.filter(s => s.start + s.length >= Math.floor(S.game.y) - 1 && s.start <= Math.floor(S.game.y) + 36)
        .map(s => ({index: s.index, type: s.type, start: s.start, length: s.length, wide: !!s.wide, mixed: !!s.mixed,
          adjacentSpeedGap: s.type === 'water' ? !!s.adjacentSpeedGap : undefined,
          validated: s.type === 'water' ? !!s.validated : undefined, fallback: s.type === 'water' ? !!s.fallback : undefined,
          obstacleMotif: s.obstacleMotif || null,
          obstacles: s.type === 'safe' ? (s.obstacles || []).map(o => ({x: o.x, y: o.y, type: o.type})) : []}));
    },
    get waterState() {
      const y = Math.round(S.game.y);
      const row = terrainRow(y);
      if (!row || row.type !== 'water') return null;
      return {y, x: S.game.x, dir: row.water.dir, speed: row.water.speed, floes: row.water.floes,
        rocks: (row.water.rocks || []).map(r => ({x: r.x})),
        rock: (row.water.rocks && row.water.rocks[0]) || null};
    },
    // 只读车流快照：行缓存中每条车道在当前时刻的各车位置、实际速度、目标速度。
    get traffic() {
      const time = S.game.time;
      const lanes = [];
      for (const row of S.rowCache.values()) {
        if (!row.lane) continue;
        const lane = row.lane;
        const at = laneAt(lane, time);
        const before = laneAt(lane, Math.max(0, time - 0.1));
        const vehicles = [];
        for (let i = 0; i < LANE.slots; i++) {
          if (at[i] < -1e8) continue;
          const prior = before[i] > -1e8 && before[i] <= at[i] ? before[i] : at[i];
          vehicles.push({kind: lane.kinds[i], model: cars[lane.kinds[i]].model, length: lane.lens[i],
            x: laneX(lane, at[i]), s: at[i], desired: lane.desired[i],
            speed: (at[i] - prior) / (time > 0.1 ? 0.1 : Math.max(.001, time || .001))});
        }
        lanes.push({y: row.y, dir: lane.dir, kind: lane.kind, desiredSpeed: lane.desiredSpeed, length: lane.length, speedScale: lane.speedScale,
          fastestNormal: lane.fastestNormal, gapMin: lane.gapMin, gapSpread: lane.gapSpread, vehicles,
          police: lane.police ? {speed: lane.police.speed, factor: POLICE.factor} : null});
      }
      return lanes;
    },
    get view() {
      return {width: S.view.width, height: S.view.height, dpr: S.view.dpr, unit: S.view.unit,
        baseUnit: S.view.baseUnit, c: S.view.c, s: S.view.s, rise: S.view.rise, lift: S.view.lift,
        anchorX: S.view.anchorX, anchorY: S.view.anchorY, pitch: S.config.pitch, zoom: S.config.zoom, oblique: S.config.oblique,
        uiScale: +S.uiScale.toFixed(4)};
    },
    get game() {
      return {x: S.game.x, y: S.game.y, facing: S.game.facing, started: S.game.started, demo: S.game.demo,
        protection: !S.game.started && !inTutorial() && !S.game.ended,
        ended: S.game.ended, time: S.game.time, farthest: S.game.farthest, failure: S.game.failure,
        line: S.game.line, hop: S.game.hop ? {progress: S.game.hop.progress} : null, bumped: S.game.bumped,
        endTime: S.game.endTime, startedAt: S.game.startedAt,
        resultShown: !!S.game.resultShown, failureSoundPlayed: !!S.game.failureSoundPlayed,
        tutorial: S.game.tutorial ? {phase: S.game.tutorial.phase, moves: [...S.game.tutorial.moves],
          stage: S.game.tutorial.stage, blockedAt: S.game.tutorial.blockedAt, reachedAt: S.game.tutorial.reachedAt,
          gestureEpoch: S.game.tutorial.gestureEpoch, practiceMoves: S.game.tutorial.practiceMoves} : null,
        stuck: S.game.stuck ? {type: S.game.stuck.type, y: S.game.stuck.y, kind: S.game.stuck.kind || null,
          slot: S.game.stuck.slot ?? null, dir: S.game.stuck.dir, offset: +S.game.stuck.offset.toFixed(4),
          hitTime: S.game.stuck.hitTime, done: !!S.game.stuck.done, mode: S.game.stuck.mode || null,
          passed: !!S.game.stuck.passed, clearAt: S.game.stuck.clearAt ?? null} : null,
        sweep: S.game.sweep ? {y: S.game.sweep.y, floeIndex: S.game.sweep.floeIndex, len: S.game.sweep.len,
          offsetX: +S.game.sweep.offsetX.toFixed(4), side: S.game.sweep.side, startX: +S.game.sweep.startX.toFixed(4),
          hitTime: +S.game.sweep.hitTime.toFixed(4)} : null,
        shake: S.game.shake ? {start: +S.game.shake.start.toFixed(4), durationMs: S.game.shake.durationMs,
          amplitudePx: S.game.shake.amplitudePx} : null};
    },
    get versus() {
      const snapshot = actor => actor ? {
        x: +actor.x.toFixed(4), y: +actor.y.toFixed(4), time: +actor.time.toFixed(4),
        facing: actor.facing, started: actor.started, ended: actor.ended, failure: actor.failure,
        farthest: actor.farthest, line: +actor.line.toFixed(4),
        checkpoint: {x: actor.checkpoint.x, y: actor.checkpoint.y},
        respawns: actor.respawns, respawnedAt: actor.respawnedAt,
        hop: actor.hop ? {progress: +actor.hop.progress.toFixed(4), toX: actor.hop.toX, toY: actor.hop.toY} : null,
        stuck: actor.stuck ? {type: actor.stuck.type, mode: actor.stuck.mode || null} : null,
        sweep: actor.sweep ? {side: actor.sweep.side} : null,
        camera: {x: +S.cameras[actor.versusIndex].x.toFixed(4), y: +S.cameras[actor.versusIndex].y.toFixed(4)}
      } : null;
      return {active: S.versus.active, phase: S.versus.phase, ready: S.versus.ready.slice(), elapsed: +S.versus.elapsed.toFixed(4),
        remainingMs: Math.max(0, Math.round((VERSUS.durationSec - S.versus.elapsed) * 1000)),
        countdownLeft: +S.versus.countdownLeft.toFixed(1), countdownResume: S.versus.countdownResume,
        round: S.versus.round, actors: S.versus.actors.map(snapshot),
        result: S.versus.result ? {...S.versus.result} : null,
        views: S.versusViews.map(v => ({width: v.width, height: v.height, offsetX: v.offsetX, unit: +v.unit.toFixed(4),
          anchorX: +v.anchorX.toFixed(2), anchorY: +v.anchorY.toFixed(2)})),
        hud: {timer: $('versusTimer').textContent, urgent: $('versusTimer').classList.contains('urgent'),
          lead: $('versusLead').textContent, p1: $('versusP1Score').textContent, p2: $('versusP2Score').textContent,
          visible: !$('versusHud').hidden, p1State: $('versusP1State').textContent, p2State: $('versusP2State').textContent}};
    },
    get record() {
      const r = S.game && S.game.record;
      if (!r) return null;
      const el = $('recordCelebration');
      const marker = $('recordMarker');
      return {priorBest: r.priorBest, tied: r.tied, tiedAt: r.tiedAt, broken: r.broken,
        brokenAt: r.brokenAt, splitX: r.splitX ?? null, celebrationVisible: !!(el && !el.hidden),
        celebrationText: el ? el.innerText.replace(/\s+/g, ' ').trim() : '',
        markerVisible: !!(marker && !marker.hidden), markerText: marker ? marker.textContent : '',
        markerReached: !!(marker && marker.dataset.reached === 'true'), lineY: r.priorBest};
    },
    get waterFx() {
      return {resultMs: WATER_FX.resultMs, durationMs: WATER_FX.durationMs, soundMs: WATER_FX.soundMs,
        frameMs: WATER_FX.frameMs, framesPerLayer: WATER_FX.framesPerLayer, columns: WATER_FX.columns,
        frameSizePx: WATER_FX.frameSizePx.slice(), anchorPx: WATER_FX.anchorPx.slice(),
        screenWidthCells: WATER_FX.screenWidthCells, layerRowOffsets: {...WATER_FX.layerRowOffsets},
        pose: WATER_FX.pose.map(row => row.slice())};
    },
    get recordFx() { return {...RECORD_FX}; },
    get camera() { return {x: S.camera.x, y: S.camera.y}; },
    get world() { return {...world}; },
    get paceShot() {
      const shot = S.game.paceShot;
    const z = S.view.baseUnit ? S.view.unit / S.view.baseUnit : 1;
      return shot ? {fromX: shot.fromX, fromY: shot.fromY, toX: shot.toX, toY: shot.toY,
        cameraX: S.camera.x, cameraY: S.camera.y, zoom: +z.toFixed(4), sheepScale: PACE_V11_3.sheepScale,
        cameraMs: PACE_V11_3.cameraMs, turnDelayMs: PACE_V11_3.turnDelayMs,
        contactMs: PACE_V11_3.contactMs, holdEndMs: PACE_V11_3.holdEndMs,
        enterMs: PACE_V11_3.enterMs, sheepExitMs: PACE_V11_3.sheepExitMs,
        playerExitMs: PACE_V11_3.playerExitMs, resultMs: PACE_V11_3.resultMs,
        durationMs: PACE_V11_3.durationMs} : null;
    },
    get panel() { return S.panel; },
    get leaderboard() { return S.leaderboard && typeof S.leaderboard.snapshot === 'function' ? S.leaderboard.snapshot() : null; },
    get title() {
      const rect = element => { const r = element.getBoundingClientRect();
        return {x: +r.x.toFixed(1), y: +r.y.toFixed(1), width: +r.width.toFixed(1), height: +r.height.toFixed(1),
          top: +r.top.toFixed(1), bottom: +r.bottom.toFixed(1), left: +r.left.toFixed(1), right: +r.right.toFixed(1)}; };
      const lockup = rect($('titleLockup')), button = rect($('startGameBtn'));
      const versusButton = rect($('versusBtn')), actions = rect($('titleActions'));
      const loadingEl = $('titleLoading');
      const loadingStyle = loadingEl ? getComputedStyle(loadingEl) : null;
      const startBtn = $('startGameBtn'), versusBtn = $('versusBtn');
      return {open: S.titleOpen, completed: S.tutorialDone, ready: !!(S.boot && S.boot.ready),
        loading: !!(S.boot && !S.boot.ready), loadingVisible: !!(loadingEl && !loadingEl.hidden && loadingStyle &&
          loadingStyle.visibility !== 'hidden' && Number(loadingStyle.opacity) > 0.01),
        loadingText: $('loadingTitle') ? (($('loadingTitleSlow') && !$('loadingTitleSlow').hidden)
          ? $('loadingTitleSlow').textContent : ($('loadingTitleNormal') ? $('loadingTitleNormal').textContent : '')) : '',
        progressText: $('loadingPercent') ? $('loadingPercent').textContent : '',
        progressNow: $('loadingBar') ? $('loadingBar').getAttribute('aria-valuenow') : null,
        progressValue: S.boot ? S.boot.displayed : null,
        buttonDisabled: !!(startBtn && startBtn.disabled), versusDisabled: !!(versusBtn && versusBtn.disabled),
        buttonVisibility: startBtn ? getComputedStyle(startBtn).visibility : null,
        background: rect($('titleBg')), head: rect($('titleHead')),
        lockup, mascot: rect($('titleMascot')), button, versusButton, actions, gapPx: +(button.top - lockup.bottom).toFixed(2),
        buttonLabel: $('startGameBtn').textContent, versusLabel: $('versusBtn').textContent, stage: rect($('titleScreen')),
        backgroundFit: getComputedStyle($('titleBg')).objectFit};
    },
    get wipe() {
      let svgTime = null;
      try { svgTime = S.wipeSvg && typeof S.wipeSvg.getCurrentTime === 'function' ? S.wipeSvg.getCurrentTime() : null; } catch {}
      return {active: !!S.transition, elapsedMs: S.transition ? +S.transition.elapsed.toFixed(1) : 0,
        swapped: S.transition ? !!S.transition.swapped : false, action: S.transition ? S.transition.action : null,
        hidden: $('wipe').hidden, hasSvg: !!S.wipeSvg, svgTime: svgTime === null ? null : +svgTime.toFixed(3)};
    },
    get tutorial() {
      if (!S.game.tutorial) return null;
      const t = S.game.tutorial;
      return {phase: t.phase, moves: [...t.moves], stage: t.stage, practiceMoves: t.practiceMoves,
        blockedAt: t.blockedAt, reachedAt: t.reachedAt, gestureEpoch: t.gestureEpoch,
        spawn: [TUT.spawn[0], TUT.spawn[1] + TUTORIAL_SHIFT], top: TUTORIAL_TOP, startY: world.start,
        direction: tutorialGuidance(), countdownNumber: S.countdownShown,
        countdownSpentMs: t.reachedAt === null ? null : +((S.game.time - t.reachedAt) * 1000).toFixed(1),
        countdownRemainingMs: t.reachedAt === null ? null : Math.max(0, +(TUT.countdownMs - (S.game.time - t.reachedAt) * 1000).toFixed(1)),
        completed: S.tutorialDone};
    },
    get motion() {
      const spec = FAILURE_MOTION[S.game.failure] || null;
      return {introMs: +Math.min(S.game.time * 1000, motion.intro.durationMs).toFixed(1), introActive: introActive(),
        introLeadCells: +introLeadCells().toFixed(4),
        failure: S.game.failure || null, elapsedMs: S.game.endTime === null ? 0 : +((S.game.time - S.game.endTime) * 1000).toFixed(1),
        durationMs: spec ? spec.durationMs : null,
        resultMs: !spec ? null : (S.game.failure === 'traffic' ? (Number.isFinite(trafficResultMs()) ? +trafficResultMs().toFixed(1) : null) : spec.resultMs),
        resultShown: !!S.game.resultShown, failureSoundPlayed: !!S.game.failureSoundPlayed,
        extraSounds: S.game.extraSounds ? [...S.game.extraSounds] : []};
    },
    get audio() {
      const ctx = S.sound.ctx;
      const bgmBuffer = S.sound.buffers && S.sound.buffers.get('bgm');
      const bgmDuration = bgmBuffer ? +bgmBuffer.duration.toFixed(3) : null;
      let bgmProgressSec = null;
      if (ctx && S.sound.bgmSource && Number.isFinite(S.sound.bgmStartContextTime)) {
        const elapsed = ctx.currentTime - S.sound.bgmStartContextTime;
        if (elapsed >= 0 && bgmDuration) bgmProgressSec = +(elapsed % bgmDuration).toFixed(3);
      }
      return {unlocked: S.sound.unlocked, state: S.sound.ctx ? S.sound.ctx.state : null, muted: S.sound.muted,
        decoded: S.sound.decoded, buffers: [...S.sound.buffers.keys()], decodeErrors: S.sound.decodeErrors.slice(),
        loading: [...S.sound.loading.keys()],
        counts: {...S.sound.counts}, sourceStarts: S.sound.sourceStarts, bgmStarted: S.sound.bgmStarted,
        // V15.1 真实出声诊断：上下文状态/时钟、BGM 源起点与缓冲内进度、是否 audible。
        bgmStartCount: S.sound.bgmStartCount || 0,
        bgmContextState: ctx ? ctx.state : null,
        bgmContextTime: ctx ? +ctx.currentTime.toFixed(3) : null,
        bgmStartContextTime: Number.isFinite(S.sound.bgmStartContextTime) ? +S.sound.bgmStartContextTime.toFixed(3) : null,
        bgmDurationSec: bgmDuration, bgmProgressSec, bgmLoop: S.sound.bgmSource ? !!S.sound.bgmSource.loop : null,
        bgmAudible: !!(ctx && ctx.state === 'running' && S.sound.bgmSource && !S.sound.muted
          && S.sound.bgmGain && S.sound.bgmGain.gain.value > .001),
        sfxActive: S.sound.sfx ? S.sound.sfx.size : 0,
        bgmGain: S.sound.bgmGain ? +S.sound.bgmGain.gain.value.toFixed(4) : null,
        masterGain: S.sound.master ? +S.sound.master.gain.value.toFixed(4) : null,
        policeKey: S.sound.police ? S.sound.police.key : null,
        truckKey: S.sound.truck ? S.sound.truck.key : null,
        policeGain: S.sound.police && S.sound.police.gain ? +S.sound.police.gain.gain.value.toFixed(4) : null,
        truckGain: S.sound.truck && S.sound.truck.gain ? +S.sound.truck.gain.gain.value.toFixed(4) : null,
        truckTarget: S.sound.truck ? +S.sound.truck.target.toFixed(4) : null,
        truckDistance: S.sound.truck && Number.isFinite(S.sound.truck.dist) ? +S.sound.truck.dist.toFixed(4) : null,
        truckDucked: !!(S.sound.ctx && S.sound.ctx.currentTime < (S.sound.engineDuckUntil || 0)),
        engineDuckUntil: +(S.sound.engineDuckUntil || 0).toFixed(2), log: S.sound.log.slice(-50)};
    },
    get policeLights() {
      const phase = Math.floor(S.sceneTime * POLICE.flashHz) % 2;
      return {phase, red: phase === 0, blue: phase === 1, hz: POLICE.flashHz, time: S.sceneTime};
    }
  });
}

module.exports = { installDiagnostics };
  };
  __modules["dev-scenarios.js"] = function (module, exports, __require) {
'use strict';
// 开发 / 测试专用「场景直达」：只有 URL 带 ?scenario=<name> 才生效，正常游戏不显示任何入口。
// 支持：versus-result（双人结算）、rail-warning（火车预警）、crash（撞车）、water（水路）。
// 默认进入后冻结在指定的可复现画面（方便截图 / 自动化断言），按空格、回车或任意点按后继续跑真实规则；
// 也可带 &play=1 直接不冻结。场景状态全部是正常玩法状态，不修改规则/数值。
const { $ } = __require("dom.js");

const SCENARIOS = {
  'versus-result': { label: '双人结算', frozen: false, build: S => buildVersusResult(S) },
  'versus-result-orange': { label: '双人结算（橙方胜）', frozen: false, build: S => buildVersusResult(S, 'orange') },
  'versus-result-tie': { label: '双人结算（平局）', frozen: false, build: S => buildVersusResult(S, 'tie') },
  'rail-warning': { label: '火车预警', frozen: true, build: buildRailWarning },
  'crash': { label: '撞车', frozen: true, build: buildCrash },
  'water': { label: '水路', frozen: true, build: buildWater },
  'water-rock': { label: '水路 · 平顶石墩', frozen: true, build: buildWaterRock },
  'truck-audio': { label: '卡车声部音量', frozen: true, build: buildTruckAudio },
  'truck-audio-duck': { label: '卡车声部音量（铁路预警避让）', frozen: true, build: buildTruckAudioDuck }
};

function hideTitle(S) {
  S.titleOpen = false;
  S.transition = null;
  S.hideRoundStartScreens();
}

function buildVersusResult(S, variant = 'blue') {
  S.buildTerrain(2);
  S.versus.active = true;
  S.versus.phase = 'ready';
  S.versus.ready = [false, false];
  S.versus.actors = [];
  S.versus.elapsed = 0;
  S.versus.result = null;
  S.startVersusRound(false);
  const v = S.versus;
  v.phase = 'result';
  v.elapsed = S.VERSUS.durationSec;
  v.endedAt = Date.now();
  const scores = variant === 'orange' ? [30, 36] : variant === 'tie' ? [28, 28] : [36, 32];
  v.actors[0].farthest = scores[0];
  v.actors[1].farthest = scores[1];
  v.result = variant === 'tie'
    ? {p1: scores[0], p2: scores[1], winner: 'tie', diff: 0}
    : {p1: scores[0], p2: scores[1], winner: variant === 'orange' ? 1 : 0, diff: Math.abs(scores[0] - scores[1])};
  S.hideCountdown();
  S.showPanel('versusResult');
  S.syncVersusHud();
  return {phase: v.phase, result: {...v.result}};
}

function buildRailWarning(S) {
  // V15.2 final：seed 28 的 y=0 安全区、y=1 铁路（预排首轨，lead≈2.04s）。正常落地触发后取预警中段。
  S.buildTerrain(28);
  S.start(false, true);
  hideTitle(S);
  S.game.started = true; S.game.startedAt = 0; S.game.time = 0;
  S.game.x = 0; S.game.y = 0; S.game.line = 0;
  S.camera.x = 0; S.camera.y = 0;
  S.updateRailTriggers();
  const rail = S.terrain.rows[1].rail;
  S.game.time = rail.triggerAt + rail.lead * .5;
  S.camera.x = 0; S.camera.y = 0;
  S.audioTick(); // 与正常 update 时钟走到这一帧一样：记录/播放 rail-bell
  S.syncHud();
  return {railY: 1, triggerAt: rail.triggerAt, warnEndsAt: rail.passStart, time: S.game.time};
}

function buildCrash(S) {
  // V15.2 final 预排地形：seed 3 的 y=1 马路，在 t=3.5s 时 x=0 正被 i6-blue 的车头撞到（正常交通判定，可复现）。
  S.buildTerrain(3);
  S.start(false, true);
  hideTitle(S);
  S.game.started = true; S.game.startedAt = 0; S.game.time = 3.5;
  S.game.x = 0; S.game.y = 1; S.game.line = 1; S.game.farthest = 1;
  S.camera.x = 0; S.camera.y = 1;
  S.finish('traffic');
  S.syncHud();
  return {failure: S.game.failure, stuck: S.game.stuck && {type: S.game.stuck.type, mode: S.game.stuck.mode}};
}

function buildTruckAudio(S) {
  // V15.2 final 预排地形：seed 4 的 y=51 是大卡车行；t=0 最近一辆在 x≈-0.53 格。
  // 玩家站邻接的 y=52（安全区，不会被撞）：屏幕折算距离≈1.13 格 < near 1.8 → 满增益。
  // 只用于验证实际引擎声部 target/gain；前方4格内没有铁路，不触发预警 duck。
  S.buildTerrain(4);
  S.start(false, true);
  hideTitle(S);
  S.game.started = true; S.game.startedAt = 0; S.game.time = 0;
  S.game.x = 0; S.game.y = 52; S.game.line = 52; S.game.farthest = 52;
  S.camera.x = 0; S.camera.y = 52;
  S.syncHud();
  return {truckY: 51};
}

function buildTruckAudioDuck(S) {
  // V15.2 final 预排地形：seed 3 的 y=71 大卡车（t=0 最近 x≈1.08，distance≈1.45）；玩家站 y=72 安全区，
  // 前方 y=73 是铁路（在 approach 4 内），
  // 首帧 updateRailTriggers 触发预警 → sound.engineDuckUntil = now + 1.5s；用于核对实际 truck target 是否 ×0.5。
  S.buildTerrain(3);
  S.start(false, true);
  hideTitle(S);
  S.game.started = true; S.game.startedAt = 0; S.game.time = 0;
  S.game.x = 0; S.game.y = 72; S.game.line = 72; S.game.farthest = 72;
  S.camera.x = 0; S.camera.y = 72;
  S.updateRailTriggers(); // 与真实落地同一调用：把 y=73 铁路在当前时刻 arm（不直接改 rail 状态）
  S.syncHud();
  return {truckY: 71, railY: 73};
}

function buildWater(S) {
  // V15 seed 11：y=0 安全，y=1..3 水路（1–4 行宽段）。落在第一行的一块浮冰上（t=0，x=0 有支撑）。
  S.buildTerrain(11);
  S.start(false, true);
  hideTitle(S);
  S.game.started = true; S.game.startedAt = 0; S.game.time = 0;
  S.game.x = 0; S.game.y = 1; S.game.line = 1; S.game.farthest = 1;
  S.camera.x = 0; S.camera.y = 1;
  const row = S.terrainRow(1);
  const sup = S.waterSupport(row.water, 0, 0, 0);
  if (sup.hit) S.pressFloe(1, sup.i, 0);
  S.syncHud();
  return {waterY: 1, support: sup};
}

function buildWaterRock(S) {
  // V15.2 final 预排地形 seed 1：y=10..13 四行水路（start 10），第 2 行（y=11，index 1）整行无浮冰，
  // 只有 [-1,0,1] 三个相邻并排石墩（22.5% 命中、外三列禁放）。上方 y=12 是正常浮冰。
  S.buildTerrain(1);
  S.start(false, true);
  hideTitle(S);
  const seg = S.terrain.segments.find(s => s.start === 10 && s.type === 'water' && s.rockCount === 3);
  const y = seg.start + seg.rockRow, x = seg.rockXs[1]; // 中间石墩，镜头里一眼看到三墩
  S.game.started = true; S.game.startedAt = 0; S.game.time = 0;
  S.game.x = x; S.game.y = y; S.game.line = y; S.game.farthest = y;
  S.camera.x = x * .78; S.camera.y = y;
  S.syncHud();
  return {waterY: y, x, rocks: seg.rockXs.slice(), rockCount: seg.rockCount, length: seg.length};
}

function installScenarios(S) {
  const state = {name: null, frozen: false, info: null};
  S.devScenario = state;

  function release() {
    if (!state.frozen) return false;
    state.frozen = false;
    S.lastFrame = null;
    S.accumulator = 0;
    const notice = $('notice');
    if (notice) notice.hidden = true;
    S.dirty = true;
    return true;
  }
  S.releaseScenario = release;

  function apply(name, options = {}) {
    if (!Object.prototype.hasOwnProperty.call(SCENARIOS, name)) {
      console.warn('未知的直达场景：' + name + '（可选：' + Object.keys(SCENARIOS).join(' / ') + '）');
      return false;
    }
    const def = SCENARIOS[name];
    state.name = name;
    state.info = def.build(S) || null;
    state.frozen = def.frozen && options.play !== true;
    if (state.frozen) {
      S.lastFrame = null;
      S.accumulator = 0;
      const notice = $('notice');
      if (notice) {
        notice.textContent = '场景直达 · ' + def.label + ' — 按空格、回车或点按继续';
        notice.hidden = false;
      }
    }
    S.ensureDeferredGameAssets();
    S.dirty = true;
    document.documentElement.dataset.liroadScenario = name;
    window.__liroadDev = {name, release, scenarios: Object.keys(SCENARIOS)};
    return true;
  }
  S.applyScenario = apply;

  // 启动时读取 ?scenario=...；没有参数就完全是正常游戏。
  S.applyUrlScenario = () => {
    let name = null, play = false;
    try {
      const params = new URLSearchParams(location.search);
      name = params.get('scenario');
      play = params.get('play') === '1';
    } catch {}
    if (!name) return false;
    return apply(name, {play});
  };

  window.addEventListener('keydown', event => {
    if (state.frozen && (event.key === ' ' || event.key === 'Enter')) {
      event.preventDefault();
      event.stopImmediatePropagation();
      release();
    }
  }, true);
  window.addEventListener('pointerdown', event => {
    if (state.frozen) {
      event.preventDefault();
      event.stopImmediatePropagation();
      release();
    }
  }, true);
}

module.exports = {installScenarios, SCENARIOS};
  };
  __modules["game.js"] = function (module, exports, __require) {
'use strict';
// 《小理过马路》启动与调度入口（重构后 game.js 只负责这里）：
//   core/      玩法规则 + 一局的状态机（无 DOM / 无渲染 / 无音频）
//   render/    视口投影、美术资源加载、场景绘制
//   audio.js   音频加载、混音与随游戏时钟触发的音效
//   ui.js      标题/过场/备战、HUD、面板、输入
//   diagnostics.js  只读诊断 window.__liroadV5
// 这里只做三件事：按顺序组装模块、按固定步长推进时钟、把当前状态交给渲染层画出来。
const { createCore } = __require("core/index.js");
const { installView } = __require("render/view.js");
const { installAssets } = __require("render/assets.js");
const { installScene } = __require("render/scene.js");
const { installAudio } = __require("audio.js");
const { installLoading } = __require("loading.js");
const { installUi } = __require("ui.js");
const { installLeaderboard } = __require("leaderboard/index.js");
const { installDiagnostics } = __require("diagnostics.js");
const { installScenarios } = __require("dev-scenarios.js");
const { clamp } = __require("core/util.js");

const S = createCore({ motionPack: window.__LIROAD_MOTION__ });

installView(S);
installAssets(S);
installScene(S);
installAudio(S);
installLoading(S);
installUi(S);
installLeaderboard(S);
installDiagnostics(S);
installScenarios(S);

// 固定 1/120 秒步长追赶；即使前台浏览器掉帧也不会改变玩法结果。
// 标题页、过场换场前、暂停/镜头对照面板时不累计时间。
function advanceClock(timestamp) {
  // 开发 / 测试场景直达：冻结在指定画面等查看/截图；按空格或点按后 S.devScenario.frozen=false 继续真实时钟。
  if (S.devScenario && S.devScenario.frozen) { S.lastFrame = timestamp; return 0; }
  if (S.titleOpen || (S.transition && !S.transition.swapped)) { S.lastFrame = timestamp; return 0; }
  const delta = S.lastFrame === null ? 0 : clamp((timestamp - S.lastFrame) / 1000, 0, S.pace.seconds + .5);
  S.lastFrame = Math.max(timestamp, S.lastFrame ?? timestamp);
  // V10.2：开局前（站在起点未动）和结算后（result 面板）场景继续走；暂停 / 镜头对照仍冻结。
  const running = !S.panel || S.panel === 'result' || S.panel === 'versusResult';
  if (running) {
    S.accumulator += delta;
    while (S.accumulator + 1e-10 >= S.world.tick && (!S.panel || S.panel === 'result' || S.panel === 'versusResult')) {
      S.accumulator -= S.world.tick;
      if (S.versus.active) {
        S.updateVersusTick(S.world.tick);
        if (S.versus.phase === 'playing') {
          for (let index = 0; index < 2; index++) {
            S.withActorState(index, () => S.withVersusView(index, () => S.audioTick(false)));
          }
          // 共享的警笛只查一次左右视野并集，避免每个固定步长重复扫描/重建节点。
          S.policeAudioTick();
        }
      } else {
        S.update(S.world.tick);
        S.audioTick();
      }
    }
  }
  return delta;
}

function frame(timestamp) {
  S.updateLoadingUi(timestamp);
  S.advanceTransition(timestamp);
  const delta = advanceClock(timestamp);
  S.syncRecordCelebration();
  // V10.2：开局前与结算后场景继续动（车流、浮冰、警灯）；暂停 / 镜头对照仍冻结。
  const animating = !S.titleOpen && (!S.panel || S.panel === 'result' || S.panel === 'versusResult');
  if (animating) S.sceneTime += delta;
  if (!S.titleOpen && (S.dirty || animating)) {
    if (S.versus.active) {
      S.syncVersusHud();
      S.drawVersusScene();
    } else {
      S.updateWarning();
      S.drawScene();
    }
    S.dirty = false;
  }
  requestAnimationFrame(frame);
}

S.start();
S.resize();
S.initV11Ui();
S.startStagedAssetLoading();
S.applyUrlScenario(); // 仅 ?scenario=... 时生效；正常打开页面不改变任何状态
requestAnimationFrame(frame);
  };
  __require('game.js');
})();
