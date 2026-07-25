(() => {
  "use strict";

  // ═══════════════════════════════════════════════════════════════════════════
  // Bitcoin Fee Rain — live fees drive rain intensity + sound
  // ═══════════════════════════════════════════════════════════════════════════

  const canvas = document.getElementById("rain-canvas");
  const ctx = canvas.getContext("2d");
  const cloudsCanvas = document.getElementById("clouds-canvas");
  const cloudsCtx = cloudsCanvas.getContext("2d");
  const lightningCanvas = document.getElementById("lightning-canvas");
  const lightningCtx = lightningCanvas.getContext("2d");
  const lightningEl = document.getElementById("lightning");
  const skyGradientEl = document.getElementById("sky-gradient");
  const skySceneEl = document.querySelector(".sky-scene");
  const skyMistEl = document.getElementById("sky-mist");
  const skyHorizonEl = document.getElementById("sky-horizon");
  const soundBtn = document.getElementById("sound-btn");
  const soundIcon = document.getElementById("sound-icon");
  const tapHint = document.getElementById("tap-hint");
  const simPanel = document.getElementById("sim-panel");
  const simToggle = document.getElementById("sim-toggle");
  const simBody = document.getElementById("sim-body");
  const simFeeSlider = document.getElementById("sim-fee");
  const simFeeValue = document.getElementById("sim-fee-value");
  const simLevel = document.getElementById("sim-level");
  const simSource = document.getElementById("sim-source");

  // ——— Config ———
  const FEES_API = "https://mempool.space/api/v1/fees/recommended";
  const HEIGHT_API = "https://mempool.space/api/blocks/tip/height";
  const POLL_MS = 30_000;
  const FALLBACK_FEE = 5; // dry/sunny default if fee API is unreachable
  const MA_WINDOW = 5;
  /** Bitcoin subsidy halves every 210,000 blocks */
  const HALVING_INTERVAL = 210_000;
  /** Horizontal sun margins (fraction of width) so the disc stays fully on-screen */
  const SUN_X_MARGIN_L = 0.08;
  const SUN_X_MARGIN_R = 0.08;

  // ——— Simulation state ———
  let simulationEnabled = false;
  let simulatedFee = Number(simFeeSlider.value) || FALLBACK_FEE;

  // ═══════════════════════════════════════════════════════════════════════════
  // 1) Fee → intensity profile
  //    < 10 sat/vB  → sunny (no rain, sun, birds)
  //    10 sat/vB    → same light rain as the old 1 sat/vB baseline
  //    10 → 100     → ramps to max (old 1 → 100 curve remapped onto this range)
  //    100+ sat/vB  → max rain / storm (unchanged ceiling)
  // ═══════════════════════════════════════════════════════════════════════════

  const LIGHTNING_MAX_MS = 15_000; // never wait more than 15s between strikes
  const RAIN_START_FEE = 10; // rain begins here
  const MAX_INTENSITY_FEE = 100; // hard ceiling for rain / sound / lightning

  /**
   * Map real fee → internal rain curve used by the old 1–100 profile:
   *   fee < 10  → 0 (dry / sunny)
   *   fee = 10  → 1  (old light-rain baseline)
   *   fee = 100 → 100 (same max as before)
   */
  function feeToRainCurve(fee) {
    const raw = Math.max(0, Number(fee) || 0);
    if (raw < RAIN_START_FEE) return 0;
    const capped = Math.min(MAX_INTENSITY_FEE, raw);
    const span = MAX_INTENSITY_FEE - RAIN_START_FEE; // 90
    return 1 + ((capped - RAIN_START_FEE) / span) * 99;
  }

  function mapFeeToProfile(fee) {
    const raw = Math.max(0, Number(fee) || 0);

    // ——— Sunny day: no rain below the start threshold ———
    if (raw < RAIN_START_FEE) {
      return {
        label: "Sunny",
        dropCount: 0,
        speedMin: 5.5,
        speedMax: 11,
        lenMin: 11,
        lenMax: 18,
        thicknessMin: 0.9,
        thicknessMax: 1.5,
        opacityMin: 0.3,
        opacityMax: 0.5,
        windBase: 0.22,
        windVar: 0.28,
        splashChance: 0,
        lightningEnabled: false,
        lightningMinMs: 2_500,
        lightningMaxMs: LIGHTNING_MAX_MS,
        lightningBurst: 1,
        thunderGain: 0,
        chaos: false,
        soundGain: 0, // silence rain bed completely; birds play separately
        soundBright: 750,
        soundLowpass: 2100,
        soundLfo: 0, // must be 0 — LFO is summed into rain gain and would leak noise
        sunny: true,
      };
    }

    // Remapped curve: real 10→100 behaves like old 1→100
    const f = feeToRainCurve(raw);

    const band = (lo, hi, t0, t1) => {
      if (hi === Infinity) return t1;
      const t = Math.min(1, Math.max(0, (f - lo) / (hi - lo)));
      return t0 + (t1 - t0) * t;
    };

    if (f < 50) {
      return {
        label: f < 20 ? "Light rain" : "Heavy rain",
        dropCount: Math.round(band(1, 50, 240, 580)),
        speedMin: band(1, 50, 5.5, 11),
        speedMax: band(1, 50, 11, 20),
        lenMin: 11,
        lenMax: band(1, 50, 18, 25),
        thicknessMin: 0.9,
        thicknessMax: band(1, 50, 1.5, 1.95),
        opacityMin: 0.3,
        opacityMax: band(1, 50, 0.5, 0.58),
        windBase: band(1, 50, 0.45, 1.4),
        windVar: band(1, 50, 0.5, 1.2),
        splashChance: band(1, 50, 0.18, 0.4),
        lightningEnabled: false,
        lightningMinMs: 2_500,
        lightningMaxMs: LIGHTNING_MAX_MS,
        lightningBurst: 1,
        thunderGain: 0.7,
        chaos: false,
        soundGain: band(1, 50, 0.1, 0.26),
        soundBright: band(1, 50, 750, 1150),
        soundLowpass: band(1, 50, 2100, 2900),
        soundLfo: band(1, 50, 0.02, 0.04),
        sunny: false,
      };
    }

    // Curve 50–100 (real fees ~55–100+): same max storm as before at 100
    return {
      label: f >= 100 ? "Max storm" : "Storm",
      dropCount: Math.round(band(50, 100, 580, 860)),
      speedMin: band(50, 100, 11, 15),
      speedMax: band(50, 100, 20, 28),
      lenMin: 13,
      lenMax: 28,
      thicknessMin: 1.05,
      thicknessMax: 2.15,
      opacityMin: 0.36,
      opacityMax: 0.62,
      windBase: band(50, 100, 1.4, 2.5),
      windVar: band(50, 100, 1.2, 1.9),
      splashChance: band(50, 100, 0.4, 0.58),
      lightningEnabled: f >= 80,
      lightningMinMs: band(80, 100, 2_800, 1_800),
      lightningMaxMs: LIGHTNING_MAX_MS,
      lightningBurst: 1,
      thunderGain: 0.85,
      chaos: false,
      soundGain: band(50, 100, 0.26, 0.36),
      soundBright: band(50, 100, 1150, 1500),
      soundLowpass: band(50, 100, 2900, 3500),
      soundLfo: band(50, 100, 0.04, 0.055),
      sunny: false,
    };
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // 2) Moving average (last 5 samples)
  // ═══════════════════════════════════════════════════════════════════════════

  const feeHistory = [];
  let smoothedFee = FALLBACK_FEE;

  function pushFeeSample(rawFee) {
    feeHistory.push(rawFee);
    if (feeHistory.length > MA_WINDOW) feeHistory.shift();
    smoothedFee = feeHistory.reduce((a, b) => a + b, 0) / feeHistory.length;
    return smoothedFee;
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // 3) Fetch fees + tip height
  // ═══════════════════════════════════════════════════════════════════════════

  async function fetchBitcoinFee() {
    try {
      const res = await fetch(FEES_API, {
        method: "GET",
        cache: "no-store",
        headers: { Accept: "application/json" },
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);

      const data = await res.json();
      const fee =
        typeof data.fastestFee === "number"
          ? data.fastestFee
          : typeof data.halfHourFee === "number"
            ? data.halfHourFee
            : null;

      if (fee === null || !Number.isFinite(fee) || fee < 0) {
        throw new Error("Invalid fee payload");
      }
      return { fee, error: false };
    } catch (err) {
      console.warn("[fees] fetch failed, using fallback:", err.message || err);
      return { fee: FALLBACK_FEE, error: true };
    }
  }

  /**
   * Blocks until the next subsidy halving at tip height h.
   * At a exact halving height (h % 210k === 0) the next epoch is a full 210k away.
   * Example: h=209_999 → 1 remaining; h=210_000 → 210_000 remaining.
   */
  function blocksUntilNextHalving(tipHeight) {
    const h = Math.max(0, Math.floor(Number(tipHeight) || 0));
    const intoEpoch = h % HALVING_INTERVAL;
    return intoEpoch === 0 ? HALVING_INTERVAL : HALVING_INTERVAL - intoEpoch;
  }

  /**
   * Map blocks remaining → sun path progress 0…1.
   * 210_000 remaining → 0 (far left); 1 remaining → 1 (far right).
   */
  function remainingToSunProgress(remaining) {
    const r = Math.max(1, Math.min(HALVING_INTERVAL, Number(remaining) || HALVING_INTERVAL));
    return (HALVING_INTERVAL - r) / (HALVING_INTERVAL - 1);
  }

  async function fetchBlockHeight() {
    try {
      const res = await fetch(HEIGHT_API, {
        method: "GET",
        cache: "no-store",
        headers: { Accept: "application/json" },
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      const height = typeof data === "number" ? data : Number(data);
      if (!Number.isFinite(height) || height < 0) {
        throw new Error("Invalid height payload");
      }
      return { height, error: false };
    } catch (err) {
      console.warn("[height] fetch failed:", err.message || err);
      return { height: null, error: true };
    }
  }

  /** Live tip height / halving countdown (null until first successful poll) */
  let tipHeight = null;
  let blocksRemainingToHalving = HALVING_INTERVAL;
  /** Target 0…1 sun path from chain height; drawn value eases toward it */
  let sunProgressTarget = 0;
  let sunProgress = 0;
  let sunProgressInitialized = false;

  // ═══════════════════════════════════════════════════════════════════════════
  // 4) Rain engine
  // ═══════════════════════════════════════════════════════════════════════════

  let width = 0;
  let height = 0;
  let dpr = 1;
  const drops = [];
  let rainRunning = false;

  let profile = mapFeeToProfile(FALLBACK_FEE);
  let wind = profile.windBase;
  let targetDropCount = profile.dropCount;
  let lightningEnabled = profile.lightningEnabled;
  let lightningMinMs = profile.lightningMinMs;
  let lightningMaxMs = profile.lightningMaxMs;
  let lightningBurst = profile.lightningBurst || 1;
  let thunderGainLevel = profile.thunderGain || 0.4;
  let chaosMode = !!profile.chaos;
  let splashChance = profile.splashChance;

  function sizeCanvas(el, context) {
    el.width = Math.floor(width * dpr);
    el.height = Math.floor(height * dpr);
    el.style.width = width + "px";
    el.style.height = height + "px";
    context.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function resize() {
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    width = window.innerWidth;
    height = window.innerHeight;
    sizeCanvas(canvas, ctx);
    sizeCanvas(cloudsCanvas, cloudsCtx);
    sizeCanvas(lightningCanvas, lightningCtx);
    if (clouds.length === 0) seedClouds();
    else layoutCloudsOnResize();
  }

  function rand(min, max) {
    return min + Math.random() * (max - min);
  }

  function makeDrop() {
    return {
      x: Math.random() * (width + 80) - 40,
      y: Math.random() * height - height,
      len: rand(profile.lenMin, profile.lenMax),
      speed: rand(profile.speedMin, profile.speedMax),
      thickness: rand(profile.thicknessMin, profile.thicknessMax),
      opacity: rand(profile.opacityMin, profile.opacityMax),
    };
  }

  function reconcileDropCount() {
    const target = Math.max(0, Math.round(targetDropCount));
    while (drops.length < target) drops.push(makeDrop());
    while (drops.length > target) drops.pop();
  }

  const skyOverlayEl = document.getElementById("sky-overlay");

  // Peak fog density = what the old curve produced at 75 sat/vB
  const FOG_PEAK = Math.pow(75 / MAX_INTENSITY_FEE, 0.85);

  /** Storm blend 0–1 for sky / cloud color ramps */
  let stormT = 0;
  /** True when fee is below rain start — birds / dry mode */
  let sunnyMode = false;
  /** 1 = full sunny palette, 0 = full rain/storm palette (continuous, no 9→10 jump) */
  let sunnyBlend = 1;
  /**
   * Sun visibility 0–1: full through ~9 sat/vB, then eases out until gone at 25.
   */
  let sunOpacity = 1;
  const SUN_FADE_START = 9; // full opacity at and below this fee
  const SUN_FADE_END = 25; // completely gone at and above this fee
  /** Whole sky ambience bus level (beds + wind + accents scale) */
  let ambientVolume = 1;
  /** Shared flash boost applied to clouds when lightning hits (0–1) */
  let cloudFlash = 0;
  let cloudFlashDecay = 0;

  /** Linear sun fade: 1 at ≤9 sat/vB → 0 at ≥25 sat/vB */
  function feeToSunOpacity(fee) {
    const f = Math.max(0, Number(fee) || 0);
    if (f <= SUN_FADE_START) return 1;
    if (f >= SUN_FADE_END) return 0;
    const t = (f - SUN_FADE_START) / (SUN_FADE_END - SUN_FADE_START);
    const s = t * t * (3 - 2 * t);
    return 1 - s;
  }

  /**
   * Continuous sunny→overcast blend for sky colors.
   * Full sunny through low fees; eases across ~5–22 so 9→10 is not a hard snap.
   */
  function feeToSunnyBlend(fee) {
    const f = Math.max(0, Number(fee) || 0);
    if (f <= 5) return 1;
    if (f >= 22) return 0;
    const t = (f - 5) / (22 - 5);
    const s = t * t * (3 - 2 * t);
    return 1 - s;
  }

  /**
   * Whole ambient/sky nature volume:
   *   1 sat/vB → 100%
   *   9 sat/vB → 10%
   *   ≥10     → 0% (rain takes over)
   */
  function feeToAmbientVolume(fee) {
    const f = Math.max(0, Number(fee) || 0);
    if (f >= RAIN_START_FEE) return 0;
    if (f <= 1) return 1;
    if (f <= 9) {
      // Linear 1→9 maps 1.0→0.1
      return 1 - ((f - 1) / 8) * 0.9;
    }
    // 9→10: finish the fade 10%→0
    return 0.1 * (1 - (f - 9) / (RAIN_START_FEE - 9));
  }

  /**
   * Fog density 0–FOG_PEAK from fee.
   * Soft pre-haze from ~7 so the sky doesn’t pop dry→wet at 10.
   */
  function feeToFogAmount(fee) {
    const raw = Math.max(0, Number(fee) || 0);
    if (raw < 7) return 0;
    if (raw < RAIN_START_FEE) {
      // 7→10: gentle haze into first rain
      return ((raw - 7) / (RAIN_START_FEE - 7)) * 0.1;
    }
    const curve = feeToRainCurve(fee);
    if (curve <= 0) return 0;
    const t = curve / MAX_INTENSITY_FEE;
    return Math.pow(t, 0.85) * FOG_PEAK;
  }

  function feeToStormT(fee) {
    const raw = Math.max(0, Number(fee) || 0);
    // Soft pre-storm darkening before rain so palette doesn’t jump at 10
    if (raw < RAIN_START_FEE) {
      if (raw <= 5) return 0;
      return ((raw - 5) / (RAIN_START_FEE - 5)) * 0.06;
    }
    const curve = feeToRainCurve(fee);
    if (curve <= 0) return 0;
    return Math.pow(curve / MAX_INTENSITY_FEE, 0.75);
  }

  /** Linear interpolate channel 0–255 */
  function lerpByte(a, b, t) {
    return Math.round(a + (b - a) * t);
  }

  function rgb(r, g, b) {
    return `rgb(${r}, ${g}, ${b})`;
  }

  /**
   * Sky gradient: continuous sunny azure → rain blue → storm grey.
   * No hard switch at 9/10 — sunnyBlend crossfades palettes.
   */
  function applySkyAtmosphere(fee) {
    const raw = Math.max(0, Number(fee) || 0);
    sunnyMode = raw < RAIN_START_FEE;
    sunnyBlend = feeToSunnyBlend(raw);
    sunOpacity = feeToSunOpacity(raw);
    ambientVolume = feeToAmbientVolume(raw);
    stormT = feeToStormT(fee);
    const amount = feeToFogAmount(fee);
    const amountStr = amount.toFixed(3);
    const t = stormT;
    const b = sunnyBlend; // 1 sunny → 0 rain/storm

    // Pure sunny anchors
    const sTop = [48, 140, 220];
    const sMid = [92, 178, 236];
    const sBot = [168, 214, 246];
    // Rain / storm anchors at current stormT
    const rTop = [
      lerpByte(74, 18, t),
      lerpByte(122, 24, t),
      lerpByte(181, 38, t),
    ];
    const rMid = [
      lerpByte(106, 32, t),
      lerpByte(155, 40, t),
      lerpByte(200, 52, t),
    ];
    const rBot = [
      lerpByte(142, 48, t),
      lerpByte(184, 58, t),
      lerpByte(212, 68, t),
    ];

    const top = rgb(
      lerpByte(rTop[0], sTop[0], b),
      lerpByte(rTop[1], sTop[1], b),
      lerpByte(rTop[2], sTop[2], b)
    );
    const mid = rgb(
      lerpByte(rMid[0], sMid[0], b),
      lerpByte(rMid[1], sMid[1], b),
      lerpByte(rMid[2], sMid[2], b)
    );
    const bot = rgb(
      lerpByte(rBot[0], sBot[0], b),
      lerpByte(rBot[1], sBot[1], b),
      lerpByte(rBot[2], sBot[2], b)
    );

    if (skyGradientEl) {
      skyGradientEl.style.setProperty("--sky-top", top);
      skyGradientEl.style.setProperty("--sky-mid", mid);
      skyGradientEl.style.setProperty("--sky-bot", bot);
      // Direct background so browsers that don't interpolate CSS vars still ease
      skyGradientEl.style.background = `linear-gradient(180deg, ${top} 0%, ${mid} 42%, ${bot} 100%)`;
    }
    if (skySceneEl) {
      skySceneEl.style.setProperty("--sky-t", t.toFixed(3));
      skySceneEl.style.setProperty("--sunny-blend", b.toFixed(3));
      skySceneEl.style.background = mid;
      skySceneEl.classList.toggle("is-sunny", b > 0.4);
    }
    if (skyMistEl) {
      skyMistEl.style.setProperty("--fog-amount", amountStr);
    }
    if (skyHorizonEl) {
      skyHorizonEl.style.setProperty("--sky-t", t.toFixed(3));
      skyHorizonEl.style.setProperty("--sunny-blend", b.toFixed(3));
    }
    if (skyOverlayEl) {
      skyOverlayEl.style.setProperty("--fog-amount", amountStr);
      skyOverlayEl.style.setProperty("--sunny-blend", b.toFixed(3));
    }

    document.body.classList.toggle("sunny-mode", b > 0.4);
    applyAmbientVolumeLevel(ambientVolume);
  }

  function applyFog(fee) {
    applySkyAtmosphere(fee);
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // 4b) Animated clouds — layered cumulus banks (soft volume, not cartoon circles)
  // ═══════════════════════════════════════════════════════════════════════════

  const clouds = [];
  const CLOUD_COUNT = 10;
  let cloudsRunning = false;

  /**
   * Build an organic cumulus: wide flat base + irregular upper billows.
   * Puffs are elongated ellipses (rx/ry), densely packed so they read as one mass.
   */
  function makeCloud(i) {
    const layer = i % 3; // 0 far, 1 mid, 2 near
    const depth = layer === 0 ? 0.32 : layer === 1 ? 0.62 : 1;
    const span = (140 + Math.random() * 180) * (0.55 + depth * 0.55);
    const bodyH = span * (0.32 + Math.random() * 0.12);
    const puffs = [];

    // Wide low base plate (flat-bottom cumulus look)
    const baseCount = 4 + Math.floor(Math.random() * 3);
    for (let b = 0; b < baseCount; b++) {
      const t = baseCount === 1 ? 0.5 : b / (baseCount - 1);
      puffs.push({
        ox: (t - 0.5) * span * 0.92 + (Math.random() - 0.5) * span * 0.08,
        oy: bodyH * (0.12 + Math.random() * 0.1),
        rx: span * (0.22 + Math.random() * 0.14),
        ry: bodyH * (0.38 + Math.random() * 0.2),
        rot: (Math.random() - 0.5) * 0.25,
        dens: 0.55 + Math.random() * 0.25,
        lit: 0.15 + Math.random() * 0.2, // mostly shaded base
      });
    }

    // Mid body mass — fills the volume so you don't see separate circles
    const midCount = 6 + Math.floor(Math.random() * 5);
    for (let m = 0; m < midCount; m++) {
      puffs.push({
        ox: (Math.random() - 0.5) * span * 0.85,
        oy: (Math.random() - 0.55) * bodyH * 0.55,
        rx: span * (0.14 + Math.random() * 0.16),
        ry: bodyH * (0.35 + Math.random() * 0.35),
        rot: (Math.random() - 0.5) * 0.55,
        dens: 0.45 + Math.random() * 0.4,
        lit: 0.25 + Math.random() * 0.35,
      });
    }

    // Upper billows along the top ridge
    const topCount = 5 + Math.floor(Math.random() * 5);
    for (let t = 0; t < topCount; t++) {
      const u = topCount === 1 ? 0.5 : t / (topCount - 1);
      puffs.push({
        ox: (u - 0.5) * span * 0.78 + (Math.random() - 0.5) * span * 0.1,
        oy: -bodyH * (0.28 + Math.random() * 0.35),
        rx: span * (0.12 + Math.random() * 0.12),
        ry: bodyH * (0.4 + Math.random() * 0.35),
        rot: (Math.random() - 0.5) * 0.4,
        dens: 0.4 + Math.random() * 0.4,
        lit: 0.55 + Math.random() * 0.4, // catch sky light
      });
    }

    // A few wispy edge scraps for irregular silhouette
    const wisps = 2 + Math.floor(Math.random() * 3);
    for (let w = 0; w < wisps; w++) {
      puffs.push({
        ox: (Math.random() < 0.5 ? -1 : 1) * span * (0.38 + Math.random() * 0.2),
        oy: (Math.random() - 0.4) * bodyH * 0.5,
        rx: span * (0.08 + Math.random() * 0.1),
        ry: bodyH * (0.22 + Math.random() * 0.25),
        rot: (Math.random() - 0.5) * 0.9,
        dens: 0.2 + Math.random() * 0.25,
        lit: 0.35 + Math.random() * 0.3,
      });
    }

    const yFrac = 0.05 + Math.random() * 0.36;

    return {
      x: Math.random() * (width + 280) - 140,
      yFrac,
      y: height * yFrac,
      baseY: height * yFrac,
      scale: 0.7 + depth * 0.5 + Math.random() * 0.18,
      depth,
      layer,
      speedMul: 0.12 + depth * 0.5 + Math.random() * 0.12,
      wobble: Math.random() * Math.PI * 2,
      wobbleSpeed: 0.12 + Math.random() * 0.22,
      puffs,
      width: span,
      height: bodyH,
      rainBias: 0.5 + Math.random() * 0.5,
    };
  }

  function seedClouds() {
    clouds.length = 0;
    if (width <= 0 || height <= 0) return;
    for (let i = 0; i < CLOUD_COUNT; i++) {
      clouds.push(makeCloud(i));
    }
  }

  function layoutCloudsOnResize() {
    for (let i = 0; i < clouds.length; i++) {
      const c = clouds[i];
      c.baseY = height * c.yFrac;
      c.y = c.baseY;
      if (c.x > width + 150) c.x = width * Math.random();
    }
  }

  /**
   * Palette for one cloud: highlight / mid / shadow.
   * Fair weather = cool soft greys (not pure white). Storm = heavy slate.
   */
  function cloudPalette(depth, flash) {
    const t = Math.min(1, stormT);
    // Nearer clouds a touch brighter; storm pulls everything darker
    const d = 0.85 + depth * 0.15;
    const storm = t * (0.55 + depth * 0.35);

    let hi = {
      r: lerpByte(236, 92, storm),
      g: lerpByte(240, 98, storm),
      b: lerpByte(248, 110, storm),
    };
    let mid = {
      r: lerpByte(198, 58, storm),
      g: lerpByte(206, 64, storm),
      b: lerpByte(218, 74, storm),
    };
    let lo = {
      r: lerpByte(148, 32, storm),
      g: lerpByte(160, 38, storm),
      b: lerpByte(178, 48, storm),
    };

    // Depth: distant clouds cooler / lower contrast
    if (depth < 0.5) {
      const cool = 1 - depth * 2;
      hi = {
        r: lerpByte(hi.r, 186, cool * 0.35),
        g: lerpByte(hi.g, 198, cool * 0.35),
        b: lerpByte(hi.b, 218, cool * 0.35),
      };
      mid = {
        r: lerpByte(mid.r, 160, cool * 0.3),
        g: lerpByte(mid.g, 172, cool * 0.3),
        b: lerpByte(mid.b, 192, cool * 0.3),
      };
    }

    if (flash > 0) {
      const f = flash * d;
      hi = {
        r: lerpByte(hi.r, 245, f),
        g: lerpByte(hi.g, 248, f),
        b: lerpByte(hi.b, 255, f),
      };
      mid = {
        r: lerpByte(mid.r, 220, f * 0.85),
        g: lerpByte(mid.g, 228, f * 0.85),
        b: lerpByte(mid.b, 245, f * 0.85),
      };
      lo = {
        r: lerpByte(lo.r, 170, f * 0.5),
        g: lerpByte(lo.g, 180, f * 0.5),
        b: lerpByte(lo.b, 200, f * 0.5),
      };
    }

    return { hi, mid, lo };
  }

  function mixRgb(a, b, t) {
    return {
      r: lerpByte(a.r, b.r, t),
      g: lerpByte(a.g, b.g, t),
      b: lerpByte(a.b, b.b, t),
    };
  }

  function drawSoftEllipse(ox, oy, rx, ry, rot, color, coreA, edgeA) {
    cloudsCtx.save();
    cloudsCtx.translate(ox, oy);
    cloudsCtx.rotate(rot);
    cloudsCtx.scale(1, ry / Math.max(0.001, rx));
    const r = rx;
    const grd = cloudsCtx.createRadialGradient(0, 0, r * 0.08, 0, 0, r);
    grd.addColorStop(0, `rgba(${color.r}, ${color.g}, ${color.b}, ${coreA})`);
    grd.addColorStop(0.45, `rgba(${color.r}, ${color.g}, ${color.b}, ${coreA * 0.85})`);
    grd.addColorStop(0.75, `rgba(${color.r}, ${color.g}, ${color.b}, ${edgeA * 0.55})`);
    grd.addColorStop(1, `rgba(${color.r}, ${color.g}, ${color.b}, 0)`);
    cloudsCtx.fillStyle = grd;
    cloudsCtx.beginPath();
    cloudsCtx.arc(0, 0, r, 0, Math.PI * 2);
    cloudsCtx.fill();
    cloudsCtx.restore();
  }

  /**
   * Realistic sun: white-hot disc + atmospheric scattering (no cartoon rays).
   * Opacity follows fee: full ≤9 sat/vB, fades smoothly, gone ≥25 sat/vB.
   * Horizontal position tracks blocks remaining until the next halving:
   *   210k remaining → far left; 1 remaining → far right (progressive).
   */
  function drawSun(time) {
    if (sunOpacity <= 0.004 || width <= 0 || height <= 0) return;

    // Ease toward live progress so block updates feel continuous, not jumpy
    sunProgress += (sunProgressTarget - sunProgress) * 0.04;
    if (Math.abs(sunProgressTarget - sunProgress) < 0.00005) {
      sunProgress = sunProgressTarget;
    }

    const xMin = width * SUN_X_MARGIN_L;
    const xMax = width * (1 - SUN_X_MARGIN_R);
    const sx = xMin + sunProgress * (xMax - xMin);
    const sy = height * 0.14;
    const r = Math.min(width, height) * 0.042;
    // Very subtle shimmer (atmospheric scintillation), not a cartoon pulse
    const shimmer = 1 + Math.sin(time * 0.7) * 0.008;

    cloudsCtx.save();
    // Overall sun/glow visibility driven by fee ramp (9 → 25)
    cloudsCtx.globalAlpha = sunOpacity;
    cloudsCtx.globalCompositeOperation = "lighter";

    // 1) Wide sky wash — warm light scattered across the upper sky
    const skyWash = cloudsCtx.createRadialGradient(sx, sy, r * 0.5, sx, sy, r * 9);
    skyWash.addColorStop(0, "rgba(255, 248, 230, 0.22)");
    skyWash.addColorStop(0.25, "rgba(255, 236, 190, 0.1)");
    skyWash.addColorStop(0.55, "rgba(200, 220, 255, 0.04)");
    skyWash.addColorStop(1, "rgba(180, 210, 255, 0)");
    cloudsCtx.fillStyle = skyWash;
    cloudsCtx.beginPath();
    cloudsCtx.arc(sx, sy, r * 9, 0, Math.PI * 2);
    cloudsCtx.fill();

    // 2) Soft aureole (corona / forward scatter)
    const aureole = cloudsCtx.createRadialGradient(sx, sy, r * 0.6, sx, sy, r * 3.8);
    aureole.addColorStop(0, "rgba(255, 250, 235, 0.55)");
    aureole.addColorStop(0.35, "rgba(255, 236, 180, 0.28)");
    aureole.addColorStop(0.7, "rgba(255, 210, 120, 0.08)");
    aureole.addColorStop(1, "rgba(255, 200, 100, 0)");
    cloudsCtx.fillStyle = aureole;
    cloudsCtx.beginPath();
    cloudsCtx.arc(sx, sy, r * 3.8, 0, Math.PI * 2);
    cloudsCtx.fill();

    // 3) Tight glare ring just outside the disc
    const glare = cloudsCtx.createRadialGradient(sx, sy, r * 0.85, sx, sy, r * 1.65);
    glare.addColorStop(0, "rgba(255, 255, 250, 0.75)");
    glare.addColorStop(0.45, "rgba(255, 245, 210, 0.35)");
    glare.addColorStop(1, "rgba(255, 230, 160, 0)");
    cloudsCtx.fillStyle = glare;
    cloudsCtx.beginPath();
    cloudsCtx.arc(sx, sy, r * 1.65, 0, Math.PI * 2);
    cloudsCtx.fill();

    cloudsCtx.globalCompositeOperation = "source-over";

    // 4) Solar disc — overexposed white core fading to pale gold at the limb
    const discR = r * shimmer;
    const disc = cloudsCtx.createRadialGradient(
      sx - discR * 0.12,
      sy - discR * 0.12,
      0,
      sx,
      sy,
      discR
    );
    disc.addColorStop(0, "rgba(255, 255, 255, 1)");
    disc.addColorStop(0.35, "rgba(255, 253, 245, 1)");
    disc.addColorStop(0.7, "rgba(255, 244, 210, 0.98)");
    disc.addColorStop(0.9, "rgba(255, 228, 160, 0.95)");
    disc.addColorStop(1, "rgba(255, 210, 120, 0.55)");
    cloudsCtx.beginPath();
    cloudsCtx.fillStyle = disc;
    cloudsCtx.arc(sx, sy, discR, 0, Math.PI * 2);
    cloudsCtx.fill();

    // 5) Hot specular core (camera/eye bloom)
    const core = cloudsCtx.createRadialGradient(sx, sy, 0, sx, sy, discR * 0.45);
    core.addColorStop(0, "rgba(255, 255, 255, 0.95)");
    core.addColorStop(0.5, "rgba(255, 255, 255, 0.35)");
    core.addColorStop(1, "rgba(255, 255, 255, 0)");
    cloudsCtx.beginPath();
    cloudsCtx.fillStyle = core;
    cloudsCtx.arc(sx, sy, discR * 0.45, 0, Math.PI * 2);
    cloudsCtx.fill();

    cloudsCtx.restore();
  }

  function drawCloud(c, time, flash) {
    const bob = Math.sin(time * c.wobbleSpeed + c.wobble) * (2 + c.depth * 3);
    const cx = c.x;
    const cy = c.y + bob;
    const pal = cloudPalette(c.depth, flash);
    // Sunny blend: lighter open sky → fuller mass as fees rise (continuous)
    const sunnyFade = 0.55 + (1 - sunnyBlend) * 0.45;
    const bodyAlpha = (0.55 + c.depth * 0.35 + stormT * 0.08) * sunnyFade;

    cloudsCtx.save();
    cloudsCtx.translate(cx, cy);
    cloudsCtx.scale(c.scale, c.scale * 0.88);
    cloudsCtx.globalAlpha = Math.min(0.97, bodyAlpha);

    // 1) Soft ambient volume — one wide soft plate (unifies the mass)
    drawSoftEllipse(
      0,
      c.height * 0.06,
      c.width * 0.48,
      c.height * 0.42,
      0,
      pal.mid,
      0.55,
      0.2
    );
    drawSoftEllipse(
      0,
      c.height * 0.14,
      c.width * 0.4,
      c.height * 0.28,
      0,
      pal.lo,
      0.4,
      0.12
    );

    // 2) Main puffs — density-weighted mid/lo mix (no pure white discs)
    for (let i = 0; i < c.puffs.length; i++) {
      const p = c.puffs[i];
      const tone = mixRgb(pal.lo, pal.mid, 0.35 + p.lit * 0.4);
      const coreA = (0.35 + p.dens * 0.45) * (0.75 + c.depth * 0.25);
      const edgeA = coreA * 0.35;
      drawSoftEllipse(p.ox, p.oy, p.rx, p.ry, p.rot, tone, coreA, edgeA);
    }

    // 3) Sky-lit upper ridge (subtle, cool highlight — not cartoon white)
    for (let i = 0; i < c.puffs.length; i++) {
      const p = c.puffs[i];
      if (p.lit < 0.45 || p.oy > 0) continue;
      const hiTone = mixRgb(pal.mid, pal.hi, 0.45 + p.lit * 0.4);
      drawSoftEllipse(
        p.ox - p.rx * 0.08,
        p.oy - p.ry * 0.12,
        p.rx * 0.72,
        p.ry * 0.65,
        p.rot * 0.6,
        hiTone,
        0.22 + p.lit * 0.2,
        0.06
      );
    }

    // 4) Rain-laden belly shade (storm) + gentle fair-weather underside
    const belly = 0.12 + stormT * 0.45 * c.depth;
    cloudsCtx.globalAlpha = Math.min(0.85, bodyAlpha * belly);
    drawSoftEllipse(
      0,
      c.height * 0.22,
      c.width * 0.42,
      c.height * 0.26,
      0,
      pal.lo,
      0.55,
      0.1
    );

    cloudsCtx.restore();
  }

  function updateAndDrawClouds(time) {
    if (width <= 0) return;
    cloudsCtx.clearRect(0, 0, width, height);

    // Sun sits behind the cloud layer on clear days
    drawSun(time);

    // Decay lightning flash on clouds
    if (cloudFlash > 0) {
      cloudFlash = Math.max(0, cloudFlash - cloudFlashDecay);
    }

    // Sort far → near for paint order
    const sorted = clouds.slice().sort((a, b) => a.depth - b.depth);

    // Drift: rain wind pushes clouds; gentler breeze when still sunny
    const windPush = wind * 0.35;
    const baseDrift =
      0.08 + (1 - sunnyBlend) * 0.04 + stormT * 0.25;

    for (let i = 0; i < sorted.length; i++) {
      const c = sorted[i];
      // Open sky when sunnyBlend is high — thin out dense near clouds
      if (sunnyBlend > 0.55 && c.depth > 0.85 && i % 2 === 0) continue;

      c.x += (baseDrift + windPush) * c.speedMul;

      // Slow vertical weave with storm gustiness
      c.y = c.baseY + Math.sin(time * 0.15 + c.wobble) * (2 + stormT * 6);

      // Wrap around screen
      const margin = c.width * c.scale + 40;
      if (c.x > width + margin) {
        c.x = -margin;
        c.yFrac = 0.04 + Math.random() * 0.38;
        c.baseY = height * c.yFrac;
        c.y = c.baseY;
      } else if (c.x < -margin - 80) {
        c.x = width + margin * 0.5;
      }

      // Clouds near a recent bolt get a bit more flash
      const localFlash = cloudFlash * (0.55 + c.depth * 0.45);
      drawCloud(c, time, localFlash);
    }
  }

  function startClouds() {
    if (cloudsRunning) return;
    cloudsRunning = true;
    if (clouds.length === 0) seedClouds();
    function loop(now) {
      updateAndDrawClouds(now * 0.001);
      requestAnimationFrame(loop);
    }
    requestAnimationFrame(loop);
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // 4c) Lightning bolts — fork from storm clouds, light them up
  // ═══════════════════════════════════════════════════════════════════════════

  let boltPaths = []; // active { segments, life, maxLife, width, glow }
  let boltAnimRunning = false;

  function pickStormCloud() {
    // Prefer denser (nearer / darker) clouds in the upper band
    const candidates = clouds.filter((c) => c.depth >= 0.5 && c.y < height * 0.45);
    const pool = candidates.length ? candidates : clouds;
    if (!pool.length) return null;
    return pool[Math.floor(Math.random() * pool.length)];
  }

  function buildBoltPath(startX, startY) {
    const segments = [{ x: startX, y: startY }];
    let x = startX;
    let y = startY;
    const targetY = height * (0.55 + Math.random() * 0.35);
    const sway = (Math.random() - 0.5) * 40;

    while (y < targetY) {
      const step = 14 + Math.random() * 28;
      y += step;
      x += sway * 0.15 + (Math.random() - 0.5) * 48;
      segments.push({ x, y });

      // Occasional fork
      if (Math.random() < 0.22 && y > startY + 40) {
        const fork = [{ x, y }];
        let fx = x;
        let fy = y;
        const forkLen = 2 + Math.floor(Math.random() * 4);
        const forkDir = Math.random() < 0.5 ? -1 : 1;
        for (let f = 0; f < forkLen; f++) {
          fy += 12 + Math.random() * 20;
          fx += forkDir * (18 + Math.random() * 30) + (Math.random() - 0.5) * 12;
          fork.push({ x: fx, y: fy });
        }
        segments._forks = segments._forks || [];
        segments._forks.push(fork);
      }
    }
    return segments;
  }

  function spawnBolt() {
    const cloud = pickStormCloud();
    let sx;
    let sy;
    if (cloud) {
      sx = cloud.x + (Math.random() - 0.5) * cloud.width * cloud.scale * 0.5;
      sy = cloud.y + cloud.height * cloud.scale * 0.35;
    } else {
      sx = width * (0.15 + Math.random() * 0.7);
      sy = height * (0.08 + Math.random() * 0.15);
    }

    const path = buildBoltPath(sx, sy);
    boltPaths.push({
      segments: path,
      forks: path._forks || [],
      life: 1,
      maxLife: 1,
      width: 1.5 + Math.random() * 2.2,
      glow: 8 + Math.random() * 14,
    });

    // Illuminate clouds near strike origin
    cloudFlash = Math.min(1, cloudFlash + 0.85);
    cloudFlashDecay = 0.04 + Math.random() * 0.03;
  }

  function strokeBolt(path, width, alpha, glow) {
    if (!path || path.length < 2) return;
    lightningCtx.save();
    lightningCtx.globalCompositeOperation = "lighter";
    lightningCtx.lineCap = "round";
    lightningCtx.lineJoin = "round";

    // Soft glow
    lightningCtx.strokeStyle = `rgba(180, 210, 255, ${0.25 * alpha})`;
    lightningCtx.lineWidth = width + glow;
    lightningCtx.shadowColor = "rgba(200, 225, 255, 0.9)";
    lightningCtx.shadowBlur = glow * 1.5;
    lightningCtx.beginPath();
    lightningCtx.moveTo(path[0].x, path[0].y);
    for (let i = 1; i < path.length; i++) {
      lightningCtx.lineTo(path[i].x, path[i].y);
    }
    lightningCtx.stroke();

    // Core
    lightningCtx.shadowBlur = glow * 0.4;
    lightningCtx.strokeStyle = `rgba(240, 248, 255, ${0.95 * alpha})`;
    lightningCtx.lineWidth = width;
    lightningCtx.beginPath();
    lightningCtx.moveTo(path[0].x, path[0].y);
    for (let i = 1; i < path.length; i++) {
      lightningCtx.lineTo(path[i].x, path[i].y);
    }
    lightningCtx.stroke();

    // Hot white center
    lightningCtx.strokeStyle = `rgba(255, 255, 255, ${0.9 * alpha})`;
    lightningCtx.lineWidth = Math.max(0.6, width * 0.35);
    lightningCtx.shadowBlur = 0;
    lightningCtx.beginPath();
    lightningCtx.moveTo(path[0].x, path[0].y);
    for (let i = 1; i < path.length; i++) {
      lightningCtx.lineTo(path[i].x, path[i].y);
    }
    lightningCtx.stroke();
    lightningCtx.restore();
  }

  function drawBolts() {
    lightningCtx.clearRect(0, 0, width, height);
    if (boltPaths.length === 0) return;

    for (let i = boltPaths.length - 1; i >= 0; i--) {
      const b = boltPaths[i];
      const alpha = Math.pow(b.life, 0.6);
      strokeBolt(b.segments, b.width, alpha, b.glow);
      for (let f = 0; f < b.forks.length; f++) {
        strokeBolt(b.forks[f], b.width * 0.55, alpha * 0.85, b.glow * 0.7);
      }
      b.life -= 0.08 + Math.random() * 0.06;
      if (b.life <= 0) boltPaths.splice(i, 1);
    }
  }

  function ensureBoltLoop() {
    if (boltAnimRunning) return;
    boltAnimRunning = true;
    function loop() {
      drawBolts();
      if (boltPaths.length > 0 || cloudFlash > 0.01) {
        requestAnimationFrame(loop);
      } else {
        lightningCtx.clearRect(0, 0, width, height);
        boltAnimRunning = false;
      }
    }
    requestAnimationFrame(loop);
  }

  /**
   * updateRainIntensity(fee)
   * Particles + wind + lightning + rain sound + fog / sunny sky.
   */
  function updateRainIntensity(fee) {
    profile = mapFeeToProfile(fee);
    targetDropCount = profile.dropCount;
    wind = profile.windBase + (Math.random() - 0.5) * profile.windVar;
    splashChance = profile.splashChance;
    lightningEnabled = profile.lightningEnabled;
    lightningMinMs = profile.lightningMinMs;
    lightningMaxMs = profile.lightningMaxMs;
    lightningBurst = profile.lightningBurst || 1;
    thunderGainLevel = profile.thunderGain || 0.4;
    chaosMode = !!profile.chaos;
    document.body.classList.toggle("chaos-mode", chaosMode);
    // sunny-mode / sky blend driven continuously by applySkyAtmosphere(fee)

    for (let i = 0; i < drops.length; i++) {
      const d = drops[i];
      d.speed = rand(profile.speedMin, profile.speedMax);
      d.len = rand(profile.lenMin, profile.lenMax);
      d.thickness = rand(profile.thicknessMin, profile.thicknessMax);
      d.opacity = rand(profile.opacityMin, profile.opacityMax);
    }

    reconcileDropCount();
    applySoundIntensity(profile);
    applyFog(fee);
    setBirdsEnabled(!!profile.sunny && soundOn);
  }

  function recycleDrop(d) {
    // As the sky loads up, many drops fall out of cloud undersides
    if (
      stormT > 0.12 &&
      clouds.length > 0 &&
      Math.random() < 0.4 + stormT * 0.4
    ) {
      const c = clouds[Math.floor(Math.random() * clouds.length)];
      d.x = c.x + (Math.random() - 0.5) * c.width * c.scale * 1.1;
      d.y = c.y + c.height * c.scale * 0.35 + Math.random() * 28;
    } else {
      d.y = -20 - Math.random() * 40;
      d.x = Math.random() * (width + 80) - 40;
    }
    d.len = rand(profile.lenMin, profile.lenMax);
    d.speed = rand(profile.speedMin, profile.speedMax);
    d.thickness = rand(profile.thicknessMin, profile.thicknessMax);
    d.opacity = rand(profile.opacityMin, profile.opacityMax);
  }

  function drawRain() {
    ctx.clearRect(0, 0, width, height);

    // No atmospheric rain mist on sunny dry days
    if (targetDropCount > 0) {
      const mist =
        0.012 +
        Math.min(0.12, targetDropCount / 9000) +
        stormT * 0.04 +
        cloudFlash * 0.03;
      const mistR = lerpByte(150, 90, stormT);
      const mistG = lerpByte(165, 105, stormT);
      const mistB = lerpByte(190, 125, stormT);
      ctx.fillStyle = `rgba(${mistR}, ${mistG}, ${mistB}, ${mist})`;
      ctx.fillRect(0, 0, width, height);
    }

    const n = drops.length;
    for (let i = 0; i < n; i++) {
      const d = drops[i];
      d.y += d.speed;
      d.x += wind + d.speed * 0.08;

      if (d.y > height + 20 || d.x > width + 40 || d.x < -40) {
        recycleDrop(d);
      }

      const x2 = d.x + wind * 1.8;
      const y2 = d.y + d.len;

      const grad = ctx.createLinearGradient(d.x, d.y, x2, y2);
      grad.addColorStop(0, "rgba(200, 220, 255, 0)");
      grad.addColorStop(0.4, `rgba(210, 225, 255, ${d.opacity})`);
      grad.addColorStop(1, `rgba(230, 240, 255, ${d.opacity * 0.35})`);

      ctx.beginPath();
      ctx.strokeStyle = grad;
      ctx.lineWidth = d.thickness;
      ctx.lineCap = "round";
      ctx.moveTo(d.x, d.y);
      ctx.lineTo(x2, y2);
      ctx.stroke();
    }

    if (Math.random() < splashChance) {
      const splashN = 2 + Math.floor(splashChance * 6);
      for (let s = 0; s < splashN; s++) {
        const sx = Math.random() * width;
        const sy = height - 4 - Math.random() * 30;
        ctx.beginPath();
        ctx.fillStyle = `rgba(200, 220, 255, ${0.12 + Math.random() * 0.28})`;
        ctx.arc(sx, sy, 0.8 + Math.random() * 1.2, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    requestAnimationFrame(drawRain);
  }

  function startRain() {
    if (rainRunning) return;
    rainRunning = true;
    resize();
    reconcileDropCount();
    drawRain();
  }

  setInterval(() => {
    const chaosMul = chaosMode ? 2.5 : 1;
    wind =
      profile.windBase +
      (Math.random() - 0.5) * profile.windVar * 2 * chaosMul;
  }, 1800);

  function singleFlash(durationMs, withBolt) {
    lightningEl.classList.add("flash");
    if (chaosMode) lightningEl.classList.add("flash-chaos");
    if (withBolt !== false) {
      spawnBolt();
      // Occasional double bolt from neighboring cloud
      if (Math.random() < 0.35 + stormT * 0.25) {
        setTimeout(() => spawnBolt(), 30 + Math.random() * 50);
      }
      ensureBoltLoop();
    }
    setTimeout(() => {
      lightningEl.classList.remove("flash");
      lightningEl.classList.remove("flash-chaos");
    }, durationMs);
  }

  function flashLightning() {
    if (!rainRunning || !lightningEnabled) return;

    const bursts = Math.max(1, lightningBurst | 0);
    for (let i = 0; i < bursts; i++) {
      const delay = i * (chaosMode ? 40 + Math.random() * 80 : 70 + Math.random() * 140);
      setTimeout(() => {
        singleFlash(chaosMode ? 50 + Math.random() * 80 : 40 + Math.random() * 40, true);
      }, delay);
    }

    // Extra delayed after-flashes in electrical / chaos
    if (bursts >= 2 && Math.random() < 0.7) {
      setTimeout(() => singleFlash(30 + Math.random() * 40, true), 200 + Math.random() * 300);
    }

    // Thunder accompanies the flash (slight delay feels natural)
    playThunder(thunderGainLevel, chaosMode);
  }

  function scheduleLightning() {
    // Always respect 5s maximum gap when lightning is active
    let minMs = Math.max(200, lightningMinMs);
    let maxMs = Math.min(LIGHTNING_MAX_MS, Math.max(minMs, lightningMaxMs));
    if (!lightningEnabled) {
      // Idle poll until lightning turns on with fee changes
      minMs = 1000;
      maxMs = 2000;
    }
    const delay = rand(minMs, maxMs);
    setTimeout(() => {
      flashLightning();
      scheduleLightning();
    }, delay);
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // 5) Fee poll loop
  // ═══════════════════════════════════════════════════════════════════════════

  let pollTimer = 0;

  function applyHalvingSunFromHeight(height) {
    if (height == null || !Number.isFinite(height)) return;
    tipHeight = height;
    blocksRemainingToHalving = blocksUntilNextHalving(height);
    sunProgressTarget = remainingToSunProgress(blocksRemainingToHalving);
    // Snap on first known height so the sun starts in the right place
    if (!sunProgressInitialized) {
      sunProgress = sunProgressTarget;
      sunProgressInitialized = true;
    }
  }

  async function refreshFees() {
    // Tip height always updates sun path (independent of fee simulation)
    const heightResult = await fetchBlockHeight();
    if (!heightResult.error && heightResult.height != null) {
      applyHalvingSunFromHeight(heightResult.height);
    }

    // Live network only drives rain when simulation is off
    if (simulationEnabled) {
      updateSimSourceUI();
      return;
    }

    const { fee } = await fetchBitcoinFee();
    const avg = pushFeeSample(fee);
    updateRainIntensity(avg);
    // Keep sim slider parked on the live fee so enabling sim starts there
    seedSimSliderFromLiveFee();
    updateSimSourceUI();
  }

  function startFeePolling() {
    refreshFees();
    clearInterval(pollTimer);
    pollTimer = setInterval(refreshFees, POLL_MS);
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // 5b) Fee simulation UI — override live fees to preview intensity
  // ═══════════════════════════════════════════════════════════════════════════

  /** Display label for sim fee: 100 shows as "100+" (max intensity). */
  function formatSimFeeLabel(fee) {
    const f = Math.max(1, Math.min(100, Number(fee) || 1));
    return f >= 100 ? "100+" : String(f);
  }

  /** Current live fee clamped to the sim slider range (1–100). */
  function getLiveFeeForSim() {
    const fee = feeHistory.length > 0 ? smoothedFee : FALLBACK_FEE;
    return Math.max(1, Math.min(100, Math.round(fee)));
  }

  /**
   * Park the sim controls on the current live fee without applying intensity.
   * Used while sim is off so turning it on starts at the real rate.
   */
  function seedSimSliderFromLiveFee() {
    if (simulationEnabled) return;
    const fee = getLiveFeeForSim();
    simulatedFee = fee;
    simFeeSlider.value = String(fee);
    simFeeValue.textContent = formatSimFeeLabel(fee);
    simLevel.textContent = mapFeeToProfile(fee).label;
  }

  function updateSimSourceUI() {
    if (simulationEnabled) {
      simSource.textContent = `Sim · ${formatSimFeeLabel(simulatedFee)} sat/vB`;
      simPanel.classList.add("sim-on");
    } else {
      const shown =
        feeHistory.length > 0
          ? Math.round(smoothedFee * 10) / 10
          : FALLBACK_FEE;
      simSource.textContent = `Live · ${shown} sat/vB`;
      simPanel.classList.remove("sim-on");
    }
  }

  function applySimulatedFee() {
    simulatedFee = Math.max(1, Math.min(100, Number(simFeeSlider.value) || 1));
    simFeeSlider.value = String(simulatedFee);
    simFeeValue.textContent = formatSimFeeLabel(simulatedFee);
    const p = mapFeeToProfile(simulatedFee);
    simLevel.textContent = p.label;
    updateSimSourceUI();

    if (simulationEnabled) {
      // Skip moving average so slider response is immediate
      updateRainIntensity(simulatedFee);
    }
  }

  function setSimulationEnabled(on) {
    simulationEnabled = Boolean(on);
    simToggle.setAttribute("aria-pressed", simulationEnabled ? "true" : "false");
    simToggle.textContent = simulationEnabled ? "On" : "Off";
    simBody.hidden = !simulationEnabled;
    simPanel.classList.toggle("sim-on", simulationEnabled);

    if (simulationEnabled) {
      // Start the slider at the current live fee, not a fixed default
      const live = getLiveFeeForSim();
      simFeeSlider.value = String(live);
      applySimulatedFee();
    } else {
      // Resume real-time path immediately
      seedSimSliderFromLiveFee();
      updateSimSourceUI();
      refreshFees();
    }
  }

  simToggle.addEventListener("click", (e) => {
    e.stopPropagation();
    setSimulationEnabled(!simulationEnabled);
  });

  simFeeSlider.addEventListener("input", (e) => {
    e.stopPropagation();
    applySimulatedFee();
  });

  simPanel.querySelectorAll(".sim-presets button").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      simFeeSlider.value = btn.getAttribute("data-fee") || "10";
      applySimulatedFee();
    });
  });

  // Keep panel interactions from starting/stopping the experience by accident
  simPanel.addEventListener("click", (e) => e.stopPropagation());
  simPanel.addEventListener("touchstart", (e) => e.stopPropagation(), {
    passive: true,
  });

  // Init sim labels
  applySimulatedFee();
  setSimulationEnabled(false);

  // ═══════════════════════════════════════════════════════════════════════════
  // 6) Rain sound — volume & brightness follow intensity
  // ═══════════════════════════════════════════════════════════════════════════

  let audioCtx = null;
  let pageMasterGain = null; // full-page mute bus (rain + thunder)
  let masterGain = null;     // rain wet level under pageMasterGain
  let filterNode = null;
  let lowpassNode = null;
  let lfoGain = null;
  let noiseSource = null;
  let soundOn = false;
  let targetSoundGain = profile.soundGain;
  /** Active HTMLAudio thunder clips (for full mute / stop) */
  const activeThunderHtml = new Set();

  // ── Real thunder library (Mixkit royalty-free SFX) ─────────────────────────
  // At least 5 distinct samples; pick randomly so lightning never repeats the same hit.
  // Source: https://mixkit.co/free-sound-effects/thunder/  (Mixkit License)
  const THUNDER_SAMPLES = [
    "sounds/fast-thunder-impact.mp3",
    "sounds/big-thunder-rumble.mp3",
    "sounds/strong-close-thunder.mp3",
    "sounds/cinematic-impact-thunder.mp3",
    "sounds/thunder-deep-rumble.mp3",
    "sounds/cinematic-thunder-hit.mp3",
    "sounds/distant-thunder-explosion.mp3",
    "sounds/distant-thunder.mp3",
    "sounds/close-explosion-thunder.mp3",
  ];

  /** Decoded AudioBuffers for low-latency Web Audio playback */
  const thunderBuffers = [];
  let thunderLoadPromise = null;
  let lastThunderIndex = -1;

  function loadThunderLibrary() {
    if (thunderLoadPromise) return thunderLoadPromise;
    thunderLoadPromise = (async () => {
      // Need AudioContext to decode
      setupAudio();
      const results = await Promise.all(
        THUNDER_SAMPLES.map(async (path) => {
          try {
            const res = await fetch(path);
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            const arr = await res.arrayBuffer();
            const buf = await audioCtx.decodeAudioData(arr.slice(0));
            return buf;
          } catch (err) {
            console.warn("[thunder] failed to load", path, err.message || err);
            return null;
          }
        })
      );
      thunderBuffers.length = 0;
      for (const b of results) {
        if (b) thunderBuffers.push(b);
      }
      console.info(`[thunder] loaded ${thunderBuffers.length}/${THUNDER_SAMPLES.length} library samples`);
    })();
    return thunderLoadPromise;
  }

  function pickThunderPath() {
    if (THUNDER_SAMPLES.length === 0) return null;
    if (THUNDER_SAMPLES.length === 1) return THUNDER_SAMPLES[0];
    let i = Math.floor(Math.random() * THUNDER_SAMPLES.length);
    if (i === lastThunderIndex) {
      i = (i + 1 + Math.floor(Math.random() * (THUNDER_SAMPLES.length - 1))) % THUNDER_SAMPLES.length;
    }
    lastThunderIndex = i;
    return THUNDER_SAMPLES[i];
  }

  function stopAllThunderHtml() {
    activeThunderHtml.forEach((a) => {
      try {
        a.pause();
        a.currentTime = 0;
        a.src = "";
      } catch (_) {
        /* ignore */
      }
    });
    activeThunderHtml.clear();
  }

  /** HTMLAudio fallback (works under file:// when fetch/decode is blocked) */
  function playThunderHtml(path, vol, delayMs) {
    const run = () => {
      if (!soundOn) return;
      const a = new Audio(path);
      a.volume = Math.min(1, Math.max(0, vol));
      a.playbackRate = 0.94 + Math.random() * 0.12;
      activeThunderHtml.add(a);
      const cleanup = () => activeThunderHtml.delete(a);
      a.addEventListener("ended", cleanup);
      a.addEventListener("error", cleanup);
      a.play().catch((err) => {
        cleanup();
        console.warn("[thunder] play failed", path, err);
      });
    };
    if (delayMs > 0) setTimeout(run, delayMs);
    else run();
  }

  /**
   * Play a random real thunder sample from the Mixkit library.
   * Routes through pageMasterGain so mute silences everything.
   */
  function playThunder(volumeScale = 0.85, chaos = false) {
    if (!soundOn) return;
    setupAudio();
    if (audioCtx && audioCtx.state === "suspended") {
      audioCtx.resume().catch(() => {});
    }

    const baseVol = Math.min(1, Math.max(0.45, (volumeScale || 0.85) * 0.98));

    const playDecoded = (buf, vol, whenOffset) => {
      if (!buf || !audioCtx || !pageMasterGain || !soundOn) return;
      const src = audioCtx.createBufferSource();
      src.buffer = buf;
      src.playbackRate.value = 0.92 + Math.random() * 0.16;

      const g = audioCtx.createGain();
      const now = audioCtx.currentTime + (whenOffset || 0);
      const peak = Math.min(1.0, vol);
      g.gain.setValueAtTime(0.001, now);
      g.gain.exponentialRampToValueAtTime(peak, now + 0.01);
      const fadeAt = now + Math.max(0.4, buf.duration - 0.35);
      g.gain.setValueAtTime(peak, fadeAt);
      g.gain.exponentialRampToValueAtTime(0.001, now + buf.duration);

      if (audioCtx.createStereoPanner) {
        const pan = audioCtx.createStereoPanner();
        pan.pan.value = -0.55 + Math.random() * 1.1;
        src.connect(g);
        g.connect(pan);
        pan.connect(pageMasterGain);
      } else {
        src.connect(g);
        g.connect(pageMasterGain);
      }
      src.start(now);
      src.stop(now + buf.duration + 0.05);
    };

    const startWithBuffers = () => {
      if (!soundOn) return;
      let i = Math.floor(Math.random() * thunderBuffers.length);
      if (i === lastThunderIndex && thunderBuffers.length > 1) {
        i = (i + 1) % thunderBuffers.length;
      }
      lastThunderIndex = i;
      playDecoded(thunderBuffers[i], chaos ? Math.min(1, baseVol * 1.05) : baseVol, 0.02);
      if (chaos || Math.random() < 0.4) {
        const j = (i + 1 + Math.floor(Math.random() * Math.max(1, thunderBuffers.length - 1))) % thunderBuffers.length;
        playDecoded(thunderBuffers[j], baseVol * 0.65, 0.15 + Math.random() * 0.3);
      }
    };

    const startWithHtml = () => {
      if (!soundOn) return;
      const path = pickThunderPath();
      if (!path) return;
      playThunderHtml(path, baseVol, 30);
      if (chaos || Math.random() < 0.4) {
        const path2 = pickThunderPath();
        if (path2) playThunderHtml(path2, baseVol * 0.65, 180 + Math.random() * 250);
      }
    };

    if (thunderBuffers.length > 0) {
      startWithBuffers();
      return;
    }

    loadThunderLibrary().then(() => {
      if (!soundOn) return;
      if (thunderBuffers.length > 0) startWithBuffers();
      else startWithHtml();
    });
  }

  // ── Sunny sky nature ambience (fee < 10)
  // Continuous looping beds (birds + wind) with soft crossfades — never cut mid-clip.
  // Short accent chirps always play to completion. Mixkit License.
  // https://mixkit.co/free-sound-effects/bird/  ·  wind / nature
  let birdsActive = false;
  let ambientRotateTimer = 0;
  let accentTimer = 0;
  let lastAmbientIndex = -1;
  let lastAccentIndex = -1;

  /** Long continuous sky / nature beds (looped, crossfaded) */
  const AMBIENT_BED_PATHS = [
    "sounds/ambient-morning-birds.mp3",
    "sounds/ambient-forest-birds.mp3",
    "sounds/ambient-morning-singing.mp3",
    "sounds/ambient-forest-loop.mp3",
    "sounds/ambient-windy-forest.mp3",
    "sounds/ambient-european-forest.mp3",
    "sounds/ambient-morning-garden.mp3",
    "sounds/ambient-spring-forest.mp3",
    "sounds/ambient-forest-singing.mp3",
  ];
  const AMBIENT_WIND_PATH = "sounds/ambient-wind-blowing.mp3";

  /** Short calls only — always allowed to finish naturally */
  const ACCENT_PATHS = [
    { path: "sounds/accent-calling-chirp.mp3", vol: 0.28 },
    { path: "sounds/accent-tropical-squeak.mp3", vol: 0.26 },
    { path: "sounds/accent-double-chirp.mp3", vol: 0.28 },
    { path: "sounds/accent-melodic-chirp.mp3", vol: 0.26 },
    { path: "sounds/accent-forest-short.mp3", vol: 0.24 },
    { path: "sounds/accent-little-birds.mp3", vol: 0.22 },
  ];

  const ambientBedBuffers = []; // AudioBuffer[]
  let windBuffer = null;
  const accentBuffers = []; // { buffer, vol }[]
  let skyLoadPromise = null;

  // Web Audio graph for continuous sky bed
  let ambientBus = null; // master bus for all sky nature → pageMasterGain
  let bedGainA = null;
  let bedGainB = null;
  let windGain = null;
  let bedSourceA = null;
  let bedSourceB = null;
  let windSource = null;
  let bedSlot = 0; // which gain is currently active (0=A, 1=B)
  let ambientHtml = null; // HTMLAudio fallback loop
  let windHtml = null;
  const accentHtmlActive = new Set();

  const BED_LEVEL = 0.34;
  const WIND_LEVEL = 0.14;
  const CROSSFADE_SEC = 5.5;
  const BED_ROTATE_MIN_MS = 55_000;
  const BED_ROTATE_MAX_MS = 95_000;

  /**
   * Scale entire sky nature bus (beds + wind). Accents read ambientVolume too.
   * Fee 1 → full, fee 9 → 10%, fee ≥10 → silence.
   */
  function applyAmbientVolumeLevel(level) {
    const L = Math.max(0, Math.min(1, Number(level) || 0));
    ambientVolume = L;

    if (audioCtx && ambientBus) {
      const now = audioCtx.currentTime;
      const target = L <= 0.0005 ? 0.0001 : L;
      ambientBus.gain.cancelScheduledValues(now);
      const cur = Math.max(0.0001, ambientBus.gain.value || 0.0001);
      ambientBus.gain.setValueAtTime(cur, now);
      // Gentle ramp so fee slider / live polls don't click
      ambientBus.gain.exponentialRampToValueAtTime(target, now + 0.9);
    }

    if (ambientHtml) {
      try {
        ambientHtml.volume = Math.min(1, BED_LEVEL * L);
      } catch (_) {
        /* ignore */
      }
    }
    if (windHtml) {
      try {
        windHtml.volume = Math.min(1, WIND_LEVEL * 0.9 * L);
      } catch (_) {
        /* ignore */
      }
    }
  }

  function ensureSkyAudioGraph() {
    setupAudio();
    if (!audioCtx || !pageMasterGain) return;
    if (ambientBus) return;

    ambientBus = audioCtx.createGain();
    ambientBus.gain.value = 0;
    ambientBus.connect(pageMasterGain);

    bedGainA = audioCtx.createGain();
    bedGainA.gain.value = 0;
    bedGainA.connect(ambientBus);

    bedGainB = audioCtx.createGain();
    bedGainB.gain.value = 0;
    bedGainB.connect(ambientBus);

    windGain = audioCtx.createGain();
    windGain.gain.value = 0;
    windGain.connect(ambientBus);
  }

  async function decodeSample(path) {
    const res = await fetch(path);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const arr = await res.arrayBuffer();
    return audioCtx.decodeAudioData(arr.slice(0));
  }

  function loadBirdLibrary() {
    if (skyLoadPromise) return skyLoadPromise;
    skyLoadPromise = (async () => {
      setupAudio();
      ensureSkyAudioGraph();

      const bedResults = await Promise.all(
        AMBIENT_BED_PATHS.map(async (path) => {
          try {
            return await decodeSample(path);
          } catch (err) {
            console.warn("[sky] bed failed", path, err.message || err);
            return null;
          }
        })
      );
      ambientBedBuffers.length = 0;
      for (const b of bedResults) if (b) ambientBedBuffers.push(b);

      try {
        windBuffer = await decodeSample(AMBIENT_WIND_PATH);
      } catch (err) {
        console.warn("[sky] wind failed", err.message || err);
        windBuffer = null;
      }

      const accentResults = await Promise.all(
        ACCENT_PATHS.map(async (sample) => {
          try {
            const buffer = await decodeSample(sample.path);
            return { buffer, vol: sample.vol, path: sample.path };
          } catch (err) {
            console.warn("[sky] accent failed", sample.path, err.message || err);
            return null;
          }
        })
      );
      accentBuffers.length = 0;
      for (const a of accentResults) if (a) accentBuffers.push(a);

      console.info(
        `[sky] beds ${ambientBedBuffers.length}/${AMBIENT_BED_PATHS.length}, ` +
          `wind ${windBuffer ? 1 : 0}, accents ${accentBuffers.length}/${ACCENT_PATHS.length}`
      );
    })();
    return skyLoadPromise;
  }

  function startLoopSource(buffer, gainNode, rate) {
    if (!buffer || !gainNode || !audioCtx) return null;
    const src = audioCtx.createBufferSource();
    src.buffer = buffer;
    src.loop = true;
    src.loopStart = 0;
    src.loopEnd = buffer.duration;
    src.playbackRate.value = rate || 1;
    src.connect(gainNode);
    src.start();
    return src;
  }

  function stopSourceSafe(src) {
    if (!src) return;
    try {
      src.stop();
    } catch (_) {
      /* already stopped */
    }
    try {
      src.disconnect();
    } catch (_) {
      /* ignore */
    }
  }

  function pickAmbientIndex() {
    const n = ambientBedBuffers.length;
    if (n <= 0) return -1;
    if (n === 1) return 0;
    let i = Math.floor(Math.random() * n);
    if (i === lastAmbientIndex) i = (i + 1) % n;
    lastAmbientIndex = i;
    return i;
  }

  /** Crossfade to a new ambient bed (or start the first one). Never hard-cuts. */
  function crossfadeToBed(bufferIndex, isInitial) {
    if (!audioCtx || !ambientBus || ambientBedBuffers.length === 0) return;
    const buf = ambientBedBuffers[bufferIndex];
    if (!buf) return;

    const now = audioCtx.currentTime;
    const fade = isInitial ? 2.8 : CROSSFADE_SEC;
    const nextSlot = bedSlot === 0 ? 1 : 0;
    const nextGain = nextSlot === 0 ? bedGainA : bedGainB;
    const prevGain = bedSlot === 0 ? bedGainA : bedGainB;
    const prevSource = bedSlot === 0 ? bedSourceA : bedSourceB;

    // Start new loop under silence, then fade in
    const rate = 0.97 + Math.random() * 0.06;
    const nextSrc = startLoopSource(buf, nextGain, rate);
    nextGain.gain.cancelScheduledValues(now);
    nextGain.gain.setValueAtTime(0.0001, now);
    nextGain.gain.exponentialRampToValueAtTime(BED_LEVEL, now + fade);

    if (prevSource) {
      prevGain.gain.cancelScheduledValues(now);
      const cur = Math.max(0.0001, prevGain.gain.value || BED_LEVEL);
      prevGain.gain.setValueAtTime(cur, now);
      prevGain.gain.exponentialRampToValueAtTime(0.0001, now + fade);
      // Let the old bed finish the crossfade before stopping (no mid-clip chop)
      const oldSrc = prevSource;
      setTimeout(() => {
        stopSourceSafe(oldSrc);
      }, (fade + 0.35) * 1000);
    }

    if (nextSlot === 0) bedSourceA = nextSrc;
    else bedSourceB = nextSrc;
    bedSlot = nextSlot;
  }

  function startWindLayer() {
    if (!audioCtx || !windGain) return;
    const now = audioCtx.currentTime;
    if (windBuffer) {
      stopSourceSafe(windSource);
      windSource = startLoopSource(windBuffer, windGain, 0.95 + Math.random() * 0.08);
      windGain.gain.cancelScheduledValues(now);
      windGain.gain.setValueAtTime(0.0001, now);
      windGain.gain.exponentialRampToValueAtTime(WIND_LEVEL, now + 3.5);
    }
  }

  function scheduleAmbientRotate() {
    clearTimeout(ambientRotateTimer);
    if (!birdsActive || !soundOn) return;
    const delay =
      BED_ROTATE_MIN_MS + Math.random() * (BED_ROTATE_MAX_MS - BED_ROTATE_MIN_MS);
    ambientRotateTimer = setTimeout(() => {
      if (!birdsActive || !soundOn) return;
      const i = pickAmbientIndex();
      if (i >= 0) crossfadeToBed(i, false);
      scheduleAmbientRotate();
    }, delay);
  }

  /** Short accent — plays entire buffer, soft edges only (never truncated). */
  function playAccentChirp() {
    if (!birdsActive || !soundOn || !audioCtx || !pageMasterGain) return;
    if (accentBuffers.length === 0) return;
    // Follow overall ambient fade (near-silent at 9 sat/vB)
    if (ambientVolume < 0.04) return;

    let i = Math.floor(Math.random() * accentBuffers.length);
    if (i === lastAccentIndex && accentBuffers.length > 1) {
      i = (i + 1) % accentBuffers.length;
    }
    lastAccentIndex = i;
    const entry = accentBuffers[i];
    const buf = entry.buffer;
    const now = audioCtx.currentTime;
    const dur = buf.duration;

    const src = audioCtx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = 0.96 + Math.random() * 0.08;

    const g = audioCtx.createGain();
    // Level is relative; ambientBus gain already applies fee volume (1→100%, 9→10%)
    const peak = Math.min(0.4, entry.vol * (0.9 + Math.random() * 0.25));
    const dest = ambientBus || pageMasterGain;
    g.gain.setValueAtTime(0.0001, now);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0001, peak), now + 0.08);
    const fadeAt = now + Math.max(0.15, dur - 0.2);
    g.gain.setValueAtTime(Math.max(0.0001, peak), fadeAt);
    g.gain.exponentialRampToValueAtTime(0.0001, now + dur);

    if (audioCtx.createStereoPanner) {
      const pan = audioCtx.createStereoPanner();
      pan.pan.value = -0.65 + Math.random() * 1.3;
      src.connect(g);
      g.connect(pan);
      pan.connect(dest);
    } else {
      src.connect(g);
      g.connect(dest);
    }

    try {
      src.start(now);
      src.stop(now + dur + 0.05);
    } catch (err) {
      console.warn("[sky] accent start failed", err);
    }
  }

  function scheduleAccentChirps() {
    clearTimeout(accentTimer);
    if (!birdsActive || !soundOn) return;
    // Occasional full chirps on top of the continuous bed (not the main sound)
    const delay = 14000 + Math.random() * 22000;
    accentTimer = setTimeout(() => {
      if (!birdsActive || !soundOn) return;
      playAccentChirp();
      if (Math.random() < 0.25) {
        setTimeout(() => {
          if (birdsActive && soundOn) playAccentChirp();
        }, 2500 + Math.random() * 4000);
      }
      scheduleAccentChirps();
    }, delay);
  }

  // ——— HTMLAudio fallbacks (file://) — loop full tracks, fade volume ———
  function fadeHtmlVolume(audio, to, ms) {
    if (!audio) return;
    const from = audio.volume;
    const steps = Math.max(8, Math.floor(ms / 50));
    let step = 0;
    const id = setInterval(() => {
      step += 1;
      const t = step / steps;
      audio.volume = Math.max(0, Math.min(1, from + (to - from) * t));
      if (step >= steps) clearInterval(id);
    }, 50);
  }

  function startAmbientHtmlFallback() {
    stopAmbientHtmlFallback(false);
    const vol = Math.max(0, Math.min(1, ambientVolume));
    const path =
      AMBIENT_BED_PATHS[Math.floor(Math.random() * AMBIENT_BED_PATHS.length)];
    ambientHtml = new Audio(path);
    ambientHtml.loop = true;
    ambientHtml.volume = 0;
    ambientHtml.play().catch((err) => console.warn("[sky] ambient html", err));
    fadeHtmlVolume(ambientHtml, BED_LEVEL * vol, 2800);

    windHtml = new Audio(AMBIENT_WIND_PATH);
    windHtml.loop = true;
    windHtml.volume = 0;
    windHtml.play().catch(() => {});
    fadeHtmlVolume(windHtml, WIND_LEVEL * 0.9 * vol, 3500);
  }

  function stopAmbientHtmlFallback(hard) {
    const stopOne = (a) => {
      if (!a) return;
      if (hard) {
        try {
          a.pause();
          a.src = "";
        } catch (_) {
          /* ignore */
        }
        return;
      }
      fadeHtmlVolume(a, 0, 2200);
      setTimeout(() => {
        try {
          a.pause();
          a.src = "";
        } catch (_) {
          /* ignore */
        }
      }, 2400);
    };
    stopOne(ambientHtml);
    stopOne(windHtml);
    ambientHtml = null;
    windHtml = null;
  }

  function stopAllBirdHtml() {
    stopAmbientHtmlFallback(true);
    accentHtmlActive.forEach((a) => {
      try {
        a.pause();
        a.src = "";
      } catch (_) {
        /* ignore */
      }
    });
    accentHtmlActive.clear();
  }

  function fadeOutSkyBeds(ms) {
    if (!audioCtx || !ambientBus) return;
    const now = audioCtx.currentTime;
    const fade = (ms || 2500) / 1000;
    ambientBus.gain.cancelScheduledValues(now);
    const cur = Math.max(0.0001, ambientBus.gain.value || 1);
    ambientBus.gain.setValueAtTime(cur, now);
    ambientBus.gain.exponentialRampToValueAtTime(0.0001, now + fade);

    setTimeout(() => {
      stopSourceSafe(bedSourceA);
      stopSourceSafe(bedSourceB);
      stopSourceSafe(windSource);
      bedSourceA = bedSourceB = windSource = null;
      if (bedGainA) bedGainA.gain.setValueAtTime(0, audioCtx.currentTime);
      if (bedGainB) bedGainB.gain.setValueAtTime(0, audioCtx.currentTime);
      if (windGain) windGain.gain.setValueAtTime(0, audioCtx.currentTime);
    }, fade * 1000 + 80);
  }

  function startSkyAmbience() {
    if (!soundOn || !birdsActive) return;
    ensureSkyAudioGraph();
    if (audioCtx && audioCtx.state === "suspended") {
      audioCtx.resume().catch(() => {});
    }

    const begin = () => {
      if (!birdsActive || !soundOn) return;

      if (ambientBedBuffers.length > 0) {
        const now = audioCtx.currentTime;
        const vol = Math.max(0.0001, ambientVolume || feeToAmbientVolume(1));
        ambientBus.gain.cancelScheduledValues(now);
        ambientBus.gain.setValueAtTime(0.0001, now);
        // Open bus to current fee-scaled level (1 sat = full, 9 sat = 10%)
        ambientBus.gain.exponentialRampToValueAtTime(vol, now + 2.2);

        const i = pickAmbientIndex();
        crossfadeToBed(i < 0 ? 0 : i, true);
        startWindLayer();
        scheduleAmbientRotate();
        scheduleAccentChirps();
      } else {
        // Decode failed (often file://) — loop full MP3s instead
        startAmbientHtmlFallback();
      }
    };

    if (ambientBedBuffers.length > 0 || windBuffer) {
      begin();
    } else {
      loadBirdLibrary().then(begin);
    }
  }

  function stopSkyAmbience() {
    clearTimeout(ambientRotateTimer);
    clearTimeout(accentTimer);
    ambientRotateTimer = 0;
    accentTimer = 0;
    fadeOutSkyBeds(2800);
    stopAmbientHtmlFallback(false);
  }

  function setBirdsEnabled(on) {
    const want = Boolean(on) && soundOn;
    if (want === birdsActive) {
      if (want && !bedSourceA && !bedSourceB && !ambientHtml) {
        startSkyAmbience();
      }
      return;
    }
    birdsActive = want;
    if (!birdsActive) {
      stopSkyAmbience();
      return;
    }
    loadBirdLibrary().then(() => {
      if (birdsActive && soundOn) startSkyAmbience();
    });
  }

  function createNoiseBuffer(actx, seconds = 2) {
    const sampleRate = actx.sampleRate;
    const length = sampleRate * seconds;
    const buffer = actx.createBuffer(2, length, sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const data = buffer.getChannelData(ch);
      for (let i = 0; i < length; i++) {
        data[i] = (Math.random() * 2 - 1) * 0.55;
      }
    }
    for (let ch = 0; ch < 2; ch++) {
      const data = buffer.getChannelData(ch);
      let last = 0;
      for (let i = 0; i < length; i++) {
        last = (last + data[i]) * 0.5;
        data[i] = last * 1.4;
      }
    }
    return buffer;
  }

  function setupAudio() {
    if (audioCtx) return;
    const AC = window.AudioContext || window.webkitAudioContext;
    audioCtx = new AC();

    // Full-page mute: everything (rain + thunder) feeds this
    pageMasterGain = audioCtx.createGain();
    pageMasterGain.gain.value = 0;
    pageMasterGain.connect(audioCtx.destination);

    // Rain wet level (modulated by fee intensity + LFO)
    // IMPORTANT: LFO is summed into masterGain.gain — if LFO > 0 while base is 0,
    // rain noise still leaks. Sunny mode must keep both at 0.
    masterGain = audioCtx.createGain();
    masterGain.gain.value = 0;
    masterGain.connect(pageMasterGain);

    filterNode = audioCtx.createBiquadFilter();
    filterNode.type = "bandpass";
    filterNode.frequency.value = profile.soundBright;
    filterNode.Q.value = 0.45;

    lowpassNode = audioCtx.createBiquadFilter();
    lowpassNode.type = "lowpass";
    lowpassNode.frequency.value = profile.soundLowpass;

    const highpass = audioCtx.createBiquadFilter();
    highpass.type = "highpass";
    highpass.frequency.value = 200;

    noiseSource = audioCtx.createBufferSource();
    noiseSource.buffer = createNoiseBuffer(audioCtx, 3);
    noiseSource.loop = true;

    const lfo = audioCtx.createOscillator();
    lfo.type = "sine";
    lfo.frequency.value = 0.12;
    lfoGain = audioCtx.createGain();
    lfoGain.gain.value =
      profile.sunny || profile.soundGain <= 0 ? 0 : profile.soundLfo;
    lfo.connect(lfoGain);
    lfoGain.connect(masterGain.gain);

    noiseSource.connect(highpass);
    highpass.connect(filterNode);
    filterNode.connect(lowpassNode);
    lowpassNode.connect(masterGain);

    noiseSource.start();
    lfo.start();
  }

  /**
   * Match rain audio to current fee intensity (soft ramp).
   * Sunny / fee < 10: hard-mute the rain bus (LFO was still leaking noise at gain 0).
   */
  function applySoundIntensity(p) {
    const rainSilent = !!(p && (p.sunny || (p.soundGain != null && p.soundGain <= 0)));
    targetSoundGain = rainSilent ? 0 : p.soundGain;
    if (!audioCtx || !masterGain) return;

    const now = audioCtx.currentTime;
    const ramp = 1.2;

    if (rainSilent) {
      // LFO is summed into masterGain.gain — must zero it or rain still bleeds through
      if (lfoGain) {
        lfoGain.gain.cancelScheduledValues(now);
        lfoGain.gain.setValueAtTime(0, now);
      }
      masterGain.gain.cancelScheduledValues(now);
      masterGain.gain.setValueAtTime(0, now);
      return;
    }

    if (filterNode) {
      filterNode.frequency.cancelScheduledValues(now);
      filterNode.frequency.setValueAtTime(filterNode.frequency.value, now);
      filterNode.frequency.linearRampToValueAtTime(p.soundBright, now + ramp);
    }
    if (lowpassNode) {
      lowpassNode.frequency.cancelScheduledValues(now);
      lowpassNode.frequency.setValueAtTime(lowpassNode.frequency.value, now);
      lowpassNode.frequency.linearRampToValueAtTime(p.soundLowpass, now + ramp);
    }
    if (lfoGain) {
      lfoGain.gain.cancelScheduledValues(now);
      lfoGain.gain.setValueAtTime(lfoGain.gain.value, now);
      lfoGain.gain.linearRampToValueAtTime(p.soundLfo, now + ramp);
    }

    if (soundOn) {
      masterGain.gain.cancelScheduledValues(now);
      // Keep LFO modulation room: set base, LFO still adds small wobble
      masterGain.gain.setValueAtTime(masterGain.gain.value, now);
      masterGain.gain.linearRampToValueAtTime(targetSoundGain, now + ramp);
    }
  }

  async function startSound() {
    setupAudio();
    if (audioCtx.state === "suspended") await audioCtx.resume();
    // Preload real Mixkit thunder + bird libraries (non-blocking if already loading)
    loadThunderLibrary();
    loadBirdLibrary();
    soundOn = true;
    // Mute rain BEFORE opening the page bus so sunny days never spit noise
    applySoundIntensity(profile);
    const now = audioCtx.currentTime;
    pageMasterGain.gain.cancelScheduledValues(now);
    pageMasterGain.gain.setValueAtTime(pageMasterGain.gain.value, now);
    pageMasterGain.gain.linearRampToValueAtTime(1, now + 0.25);
    if (!profile.sunny && targetSoundGain > 0) {
      masterGain.gain.cancelScheduledValues(now);
      masterGain.gain.setValueAtTime(0, now);
      masterGain.gain.linearRampToValueAtTime(targetSoundGain, now + 1.2);
    }
    setBirdsEnabled(!!profile.sunny);
    updateSoundUI();
  }

  function stopSound() {
    // Flag first so in-flight thunder callbacks / HTMLAudio refuse to play
    soundOn = false;
    setBirdsEnabled(false);
    stopAllThunderHtml();
    stopAllBirdHtml();
    if (!audioCtx || !pageMasterGain) {
      updateSoundUI();
      return;
    }
    const now = audioCtx.currentTime;
    // Hard silence the entire page (rain + thunder + birds)
    pageMasterGain.gain.cancelScheduledValues(now);
    pageMasterGain.gain.setValueAtTime(pageMasterGain.gain.value, now);
    pageMasterGain.gain.linearRampToValueAtTime(0, now + 0.15);
    if (masterGain) {
      masterGain.gain.cancelScheduledValues(now);
      masterGain.gain.setValueAtTime(masterGain.gain.value, now);
      masterGain.gain.linearRampToValueAtTime(0, now + 0.15);
    }
    updateSoundUI();
  }

  function toggleSound() {
    if (soundOn) stopSound();
    else startSound();
  }

  function updateSoundUI() {
    soundBtn.setAttribute("aria-pressed", soundOn ? "true" : "false");
    soundBtn.title = soundOn ? "Mute all sound" : "Unmute sound";
    soundIcon.textContent = soundOn ? "🔊" : "🔇";
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // 7) Boot
  // ═══════════════════════════════════════════════════════════════════════════

  let started = false;

  function startExperience() {
    if (started) return;
    started = true;
    tapHint.classList.add("hidden");
    startClouds();
    startRain();
    startSound();
    scheduleLightning();
    if (simulationEnabled) {
      updateRainIntensity(simulatedFee);
    } else {
      updateRainIntensity(smoothedFee);
    }
  }

  tapHint.addEventListener("click", startExperience);
  tapHint.addEventListener(
    "touchstart",
    (e) => {
      e.preventDefault();
      startExperience();
    },
    { passive: false }
  );

  soundBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    if (!started) {
      startExperience();
      return;
    }
    toggleSound();
  });

  window.addEventListener("resize", () => {
    resize();
  });

  // Seed sky + fog to match fallback / last known fee before first poll paints
  applyFog(FALLBACK_FEE);
  startFeePolling();
  resize();
  // Clouds drift even before tap (visual only; rain/audio wait for gesture)
  startClouds();
})();
