/*
変数・処理	役割
SURFACE_HEIGHT	ケチャップの立体感
SURFACE_GLOSS	光沢の強さ
SURFACE_SHININESS	光沢の鋭さ
reach	周囲の形状から受ける影響範囲
pixels[p] 付近のRGB	ケチャップ本体の色
POOL_GROWTH	長押しで溜まる量
POOL_DURATION_MS	ケチャップが溜まる速度
SURFACE_WIDTH	質感の計算解像度・処理負荷
*/


"use strict";

// ========================================
// 要素の取得・描画用Canvas
// ========================================
const omuriceImage =
  document.getElementById("omuriceImage");

const ketchupCanvas =
  document.getElementById("ketchupCanvas");

const clearButton =
  document.getElementById("clearButton");

const drawModeButton =
  document.getElementById("drawModeButton");

const eraseModeButton =
  document.getElementById("eraseModeButton");

const brushSizeInput =
  document.getElementById("brushSize");

const brushSizeValue =
  document.getElementById("brushSizeValue");

const ctx = ketchupCanvas.getContext("2d");

// ケチャップの形を作るCanvas
const maskCanvas = document.createElement("canvas");
const maskCtx = maskCanvas.getContext("2d");

// 光沢を作るCanvas
const highlightCanvas = document.createElement("canvas");
const highlightCtx = highlightCanvas.getContext("2d");

const saveButton = document.getElementById("saveButton");

// ========================================
// 調整用パラメータ
// ========================================
const REFERENCE_WIDTH = 720;

// ケチャップ本体の色
const KETCHUP_COLOR = "#bc3520";

// 光沢の色
const HIGHLIGHT_COLOR =
  "rgba(255, 167, 120, 0.62)";

// 光沢の幅
const HIGHLIGHT_OFFSET = 1.5;

// 長押し設定
const POOL_DELAY_MS = 140;
const POOL_DURATION_MS = 1600;
const POOL_GROWTH = 1;

// 速度による線幅変化を滑らかにする
const SPEED_SMOOTHING = 0.14;

// ========================================
// 描画データ
// ========================================
const strokes = [];

let currentStroke = null;
let currentPointerId = null;

let drawMode = "draw";
let brushSize = Number(brushSizeInput?.value || 7);

let canvasWidth = 0;
let canvasHeight = 0;

let smoothedSpeed = 250;
let lastInputTime = 0;
let lastMovementTime = 0;

let activePool = null;

let animationFrameId = null;
let renderFrameId = null;

// ========================================
// 共通処理
// ========================================
function Clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function GetPosition(event) {
  const rect = ketchupCanvas.getBoundingClientRect();

  return {
    x: Clamp(
      (event.clientX - rect.left) / rect.width,
      0,
      1
    ),
    y: Clamp(
      (event.clientY - rect.top) / rect.height,
      0,
      1
    )
  };
}

function GetLineWidth() {
  return brushSize *
    (canvasWidth / REFERENCE_WIDTH);
}

// ========================================
// 線の太さを計算
// ========================================
function GetRadiusRatio(speed, mode = drawMode) {

  // 拭き取りモード
  if (mode === "erase") {
    return Math.max(14, brushSize * 1.8)
      / (2 * REFERENCE_WIDTH);
  }

  // 速度による変動は控えめにする
  const scale = Clamp(
    1.08 - speed / 4500,
    0.86,
    1.08
  );

  return brushSize * scale
    / (2 * REFERENCE_WIDTH);
}

// ========================================
// 点の描画
// ========================================

// 円を描くのは、線の端・単発クリック・
// 長押しで溜まった箇所だけ
function DrawDot(
  point,
  radius = GetLineWidth() / 2
) {
  maskCtx.beginPath();

  maskCtx.arc(
    point.x * canvasWidth,
    point.y * canvasHeight,
    Math.max(0.1, radius),
    0,
    Math.PI * 2
  );

  maskCtx.fill();
}

// ========================================
// 描画点の保存
// ========================================
function DrawSegment(
  start,
  end,
  mode = drawMode,
  recordPoints = null
) {
  if (recordPoints) {
    recordPoints.push(end);
  }
}

// ========================================
// 滑らかな曲線の計算
// ========================================

// Catmull-Rom曲線
function CatmullRom(p0, p1, p2, p3, t) {

  const t2 = t * t;
  const t3 = t2 * t;

  return 0.5 * (
    2 * p1 +
    (-p0 + p2) * t +
    (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 +
    (-p0 + 3 * p1 - 3 * p2 + p3) * t3
  );
}

// ========================================
// ケチャップを帯状に描画
// ========================================

// ========================================
// 滑らかな曲線を作る
// ========================================
function BuildStrokePath(
  points,
  offsetX = 0,
  offsetY = 0
) {
  const path = new Path2D();

  if (!points.length) return path;

  path.moveTo(
    points[0].x * canvasWidth + offsetX,
    points[0].y * canvasHeight + offsetY
  );

  for (let i = 0; i < points.length - 1; i++) {

    const p0 = points[Math.max(0, i - 1)];
    const p1 = points[i];
    const p2 = points[i + 1];
    const p3 = points[Math.min(points.length - 1, i + 2)];

    path.bezierCurveTo(
      (p1.x + (p2.x - p0.x) / 6) * canvasWidth + offsetX,
      (p1.y + (p2.y - p0.y) / 6) * canvasHeight + offsetY,
      (p2.x - (p3.x - p1.x) / 6) * canvasWidth + offsetX,
      (p2.y - (p3.y - p1.y) / 6) * canvasHeight + offsetY,
      p2.x * canvasWidth + offsetX,
      p2.y * canvasHeight + offsetY
    );
  }

  return path;
}

// ========================================
// 形を作るCanvasに描画する
// ========================================
function StrokePath(
  path,
  lineWidth,
  color = "white"
) {

  // 修正：ctxではなくmaskCtxを使用する
  maskCtx.save();

  maskCtx.strokeStyle = color;
  maskCtx.lineWidth = lineWidth;
  maskCtx.lineCap = "round";
  maskCtx.lineJoin = "round";

  maskCtx.stroke(path);

  maskCtx.restore();
}

// ========================================
// ケチャップの形を描く
// ========================================
function DrawRibbon(stroke) {

  const points = stroke.points;

  if (!points.length) return;

  const first = points[0];

  const radius = Math.max(
    0.1,
    first.r * canvasWidth
  );

  // 単発クリックの場合
  if (points.length === 1) {
    DrawDot(first, radius);
    return;
  }

  // 滑らかな1本の線として描く
  StrokePath(
    BuildStrokePath(points),
    radius * 2
  );
}

// ========================================
// ケチャップの内側に陰影を付ける
// ========================================
function PaintKetchupEdge(dx, dy, blur, color) {

  const pixelScale =
    ketchupCanvas.width / canvasWidth;

  highlightCtx.clearRect(
    0, 0,
    canvasWidth, canvasHeight
  );

  highlightCtx.save();

  // ケチャップの形をコピー
  highlightCtx.drawImage(
    maskCanvas,
    0, 0,
    canvasWidth, canvasHeight
  );

  // ぼかしを使用して柔らかい陰影を作る
  highlightCtx.globalCompositeOperation =
    "destination-out";

  highlightCtx.filter =
    `blur(${blur * pixelScale}px)`;

  highlightCtx.drawImage(
    maskCanvas,
    dx, dy,
    canvasWidth, canvasHeight
  );

  highlightCtx.filter = "none";

  // 陰影・光沢の色を付ける
  highlightCtx.globalCompositeOperation =
    "source-in";

  highlightCtx.fillStyle = color;

  highlightCtx.fillRect(
    0, 0,
    canvasWidth, canvasHeight
  );

  highlightCtx.restore();

  // ケチャップ本体の内側だけに合成
  ctx.save();

  ctx.globalCompositeOperation =
    "source-atop";

  ctx.drawImage(
    highlightCanvas,
    0, 0,
    canvasWidth, canvasHeight
  );

  ctx.restore();
}

// ========================================
// ケチャップ表面にツヤを付ける
// ========================================
function PaintKetchupGloss(scale) {
  const pixelScale =
    ketchupCanvas.width / canvasWidth;

  // 光沢の幅★
  const inset = 1.3 * scale;

  highlightCtx.clearRect(
    0, 0,
    canvasWidth, canvasHeight
  );

  highlightCtx.save();

  // ケチャップ形状をコピー
  highlightCtx.drawImage(
    maskCanvas,
    0, 0,
    canvasWidth, canvasHeight
  );

  // 内側だけ残す
  highlightCtx.globalCompositeOperation =
    "destination-in";

  for (const [dx, dy] of [
    [inset, 0],
    [-inset, 0],
    [0, inset],
    [0, -inset]
  ]) {
    highlightCtx.drawImage(
      maskCanvas,
      dx, dy,
      canvasWidth, canvasHeight
    );
  }

  // 光沢色
  highlightCtx.globalCompositeOperation =
    "source-in";

  highlightCtx.fillStyle = "rgba(255, 218, 180, 1.0)";

  highlightCtx.fillRect(
    0, 0,
    canvasWidth, canvasHeight
  );

  highlightCtx.restore();

  // 本体へ合成
  ctx.save();

  ctx.globalCompositeOperation =
    "source-atop";

  // 1回目：広めの柔らかい光沢★
  ctx.globalAlpha = 0.92;
  ctx.filter =
    `blur(${1.4 * scale * pixelScale}px)`;

  ctx.drawImage(
    highlightCanvas,
    -0.9 * scale,
    -0.9 * scale,
    canvasWidth,
    canvasHeight
  );

  // 2回目：細めの強い光沢
  ctx.globalAlpha = 0.36;
  ctx.filter =
    `blur(${0.35 * scale * pixelScale}px)`;

  ctx.drawImage(
    highlightCanvas,
    -0.25 * scale,
    -0.25 * scale,
    canvasWidth,
    canvasHeight
  );

  ctx.restore();
}

// ========================================
// ケチャップの描画・質感合成
// ========================================
// ========================================
// ケチャップの疑似3D表現・調整パラメータ
// ========================================

// 質感を計算する解像度
const SURFACE_WIDTH = 960;

// ケチャップの盛り上がり
const SURFACE_HEIGHT = 1.4;

// 光沢の強さ
const SURFACE_GLOSS = 1.2;

// 光沢の鋭さ
const SURFACE_SHININESS = 30;

// 質感計算用の内部Canvas
const surfaceCanvas = document.createElement("canvas");

const surfaceCtx = surfaceCanvas.getContext("2d", {
  willReadFrequently: true
});

let surfaceBuffers = null;

// ========================================
// 高さマップからケチャップの質感を作る
// ========================================
function PaintKetchupSurface() {

  // 処理解像度を制限して負荷を抑える
  const ratio = Math.min(
    SURFACE_WIDTH / canvasWidth,
    Math.sqrt(600000 / (canvasWidth * canvasHeight))
  );

  const w = Math.max(
    1, Math.round(canvasWidth * ratio)
  );

  const h = Math.max(
    1, Math.round(canvasHeight * ratio)
  );

  const W = w + 2;
  const H = h + 2;
  const n = W * H;

  // 計算用データを確保
  if (
    surfaceCanvas.width !== W ||
    surfaceCanvas.height !== H ||
    !surfaceBuffers
  ) {

    surfaceCanvas.width = W;
    surfaceCanvas.height = H;

    surfaceBuffers = {
      distance: new Float32Array(n),
      temp: new Float32Array(n),
      height: new Float32Array(n),
      radius: new Float32Array(n)
    };
  }

  const {
    distance,
    temp,
    height,
    radius
  } = surfaceBuffers;

  // ========================================
  // 1. ケチャップの形を読み込む
  // ========================================

  surfaceCtx.clearRect(0, 0, W, H);

  surfaceCtx.drawImage(
    maskCanvas, 1, 1, w, h
  );

  const image = surfaceCtx.getImageData(
    0, 0, W, H
  );

  const pixels = image.data;

  // ========================================
  // 2. 輪郭からの距離を計算
  // ========================================

  for (let i = 0; i < n; i++) {

    distance[i] =
      pixels[i * 4 + 3] >= 128
        ? 10000
        : 0;
  }

  const diagonal = Math.SQRT2;

  // 左上から右下へ計算
  for (let y = 1; y <= h; y++) {

    for (let x = 1; x <= w; x++) {

      const i = y * W + x;

      if (distance[i] === 0) continue;

      distance[i] = Math.min(
        distance[i],
        distance[i - 1] + 1,
        distance[i - W] + 1,
        distance[i - W - 1] + diagonal,
        distance[i - W + 1] + diagonal
      );
    }
  }

  // 右下から左上へ計算
  for (let y = h; y >= 1; y--) {

    for (let x = w; x >= 1; x--) {

      const i = y * W + x;

      if (distance[i] === 0) continue;

      distance[i] = Math.min(
        distance[i],
        distance[i + 1] + 1,
        distance[i + W] + 1,
        distance[i + W - 1] + diagonal,
        distance[i + W + 1] + diagonal
      );
    }
  }

  // ========================================
  // 3. 丸みのある断面を作る
  // ========================================

  const reach = 5;//★

  // 横方向の近傍最大値
  for (let y = 0; y < H; y++) {

    const row = y * W;

    for (let x = 0; x < W; x++) {

      if (distance[row + x] === 0) {
        temp[row + x] = 0;
        continue;
      }

      let best = 0;

      for (
        let k = Math.max(0, x - reach);
        k <= Math.min(W - 1, x + reach);
        k++
      ) {

        best = Math.max(
          best,
          distance[row + k]
        );
      }

      temp[row + x] = best;
    }
  }

  // 縦方向の近傍最大値
  for (let y = 1; y <= h; y++) {

    for (let x = 1; x <= w; x++) {

      const i = y * W + x;

      radius[i] = 0;

      if (distance[i] === 0) continue;

      let best = 0;

      for (
        let k = Math.max(0, y - reach);
        k <= Math.min(H - 1, y + reach);
        k++
      ) {

        best = Math.max(
          best,
          temp[k * W + x]
        );
      }

      const d = Math.max(
        0, distance[i] - 0.5
      );

      const r = Math.max(
        d, best - 0.5
      );

      // ケチャップの丸い断面
      radius[i] = Math.sqrt(
        d * (2 * r - d)
      );
    }
  }

  // ========================================
  // 4. 高さを滑らかにする
  // ========================================

  // 横方向の平滑化
  for (let y = 0; y < H; y++) {

    const row = y * W;

    for (let x = 0; x < W; x++) {

      const i = row + x;

      temp[i] = (
        radius[row + Math.max(0, x - 2)] +
        4 * radius[row + Math.max(0, x - 1)] +
        6 * radius[i] +
        4 * radius[row + Math.min(W - 1, x + 1)] +
        radius[row + Math.min(W - 1, x + 2)]
      ) / 16;
    }
  }

  // 縦方向の平滑化
  for (let y = 0; y < H; y++) {

    for (let x = 0; x < W; x++) {

      const i = y * W + x;

      height[i] = (
        temp[Math.max(0, y - 2) * W + x] +
        4 * temp[Math.max(0, y - 1) * W + x] +
        6 * temp[i] +
        4 * temp[Math.min(H - 1, y + 1) * W + x] +
        temp[Math.min(H - 1, y + 2) * W + x]
      ) / 16;
    }
  }

  // ========================================
  // 5. 光と反射を計算する
  // ========================================

  for (let y = 1; y <= h; y++) {

    for (let x = 1; x <= w; x++) {

      const i = y * W + x;
      const p = i * 4;

      // ケチャップが存在しない場所は無視
      if (pixels[p + 3] === 0) continue;

      // 表面の傾きを取得
      let nx =
        (height[i - 1] - height[i + 1])
        * SURFACE_HEIGHT * 0.5;

      let ny =
        (height[i - W] - height[i + W])
        * SURFACE_HEIGHT * 0.5;

      // 法線ベクトルを正規化
      const len = Math.hypot(nx, ny, 1);

      nx /= len;
      ny /= len;

      const nz = 1 / len;

      // ----------------------------------------
      // 拡散反射：表面の丸みと陰影
      // ----------------------------------------
      const diffuse = Math.max(
        0,
        -0.42 * nx
        - 0.48 * ny
        + 0.77 * nz
      );

      // ----------------------------------------
      // 鏡面反射：濡れたケチャップの光沢
      // ----------------------------------------
      const reflection = Math.max(
        0,
        -0.18 * nx
        - 0.22 * ny
        + 0.959 * nz
      );

      // 平坦な表面に発生する反射光の基準値
      const flatReflection = Math.pow(
        0.959,
        SURFACE_SHININESS
      );

      // 強い反射光だけを抽出
      const specular =
        SURFACE_GLOSS *
        Clamp(
          (
            Math.pow(reflection, SURFACE_SHININESS)
            - flatReflection
          ) / (1 - flatReflection),
          0,
          1
        );

      const shade =
        0.55 + diffuse * 0.66;

      // RGBに陰影と光沢を反映★
      pixels[p] =
        185 * shade + 110 * specular;

      pixels[p + 1] =
        45 * shade + 210 * specular;

      pixels[p + 2] =
        32 * shade + 200 * specular;

      // 透明度は変更しない
    }
  }

  // ========================================
  // 6. 計算結果を画面へ反映
  // ========================================

  surfaceCtx.putImageData(
    image, 0, 0
  );

  ctx.clearRect(
    0, 0,
    canvasWidth,
    canvasHeight
  );

  ctx.drawImage(
    surfaceCanvas,
    1, 1, w, h,
    0, 0,
    canvasWidth,
    canvasHeight
  );
}

// ========================================
// ケチャップの描画・質感合成
// ========================================
function RenderKetchup() {

  if (!canvasWidth || !canvasHeight) return;

  // 描画用マスクを初期化
  maskCtx.clearRect(
    0, 0,
    canvasWidth,
    canvasHeight
  );

  // 描画履歴からケチャップの形を復元
  for (const stroke of strokes) {

    maskCtx.save();

    maskCtx.globalCompositeOperation =
      stroke.mode === "erase"
        ? "destination-out"
        : "source-over";

    maskCtx.fillStyle = "white";

    // 滑らかな線
    DrawRibbon(stroke);

    // 長押しによるケチャップの溜まり
    if (stroke.mode === "draw") {

      for (const pool of stroke.pools) {

        DrawDot(
          pool,
          pool.r * canvasWidth
        );
      }
    }

    maskCtx.restore();
  }

  // 描画履歴がなければ全消去
  if (strokes.length === 0) {

    ctx.clearRect(
      0, 0,
      canvasWidth,
      canvasHeight
    );

    return;
  }

  // 新しい疑似3D質感を適用
  PaintKetchupSurface();
}


// ========================================
// 描画更新
// ========================================
function RequestRender() {

  if (renderFrameId !== null) {
    return;
  }

  renderFrameId = requestAnimationFrame(() => {

    renderFrameId = null;

    RenderKetchup();
  });
}

function RedrawAll() {
  RequestRender();
}

// ========================================
// Canvasサイズ調整
// ========================================
function ResizeCanvas() {

  const rect =
    omuriceImage.getBoundingClientRect();

  if (!rect.width || !rect.height) {
    return;
  }

  canvasWidth = rect.width;
  canvasHeight = rect.height;

  ketchupCanvas.style.width =
    `${canvasWidth}px`;

  ketchupCanvas.style.height =
    `${canvasHeight}px`;

  const dpr = Math.min(
    window.devicePixelRatio || 1,
    2
  );

  for (const canvas of [
    ketchupCanvas,
    maskCanvas,
    highlightCanvas
  ]) {

    canvas.width =
      Math.round(canvasWidth * dpr);

    canvas.height =
      Math.round(canvasHeight * dpr);
  }

  for (const context of [
    ctx,
    maskCtx,
    highlightCtx
  ]) {

    context.setTransform(
      dpr, 0, 0, dpr, 0, 0
    );
  }

  RedrawAll();
}

// ========================================
// 長押しでケチャップを溜める
// ========================================
function AnimatePooling(now) {

  if (
    currentPointerId === null ||
    !currentStroke
  ) {

    animationFrameId = null;
    return;
  }

  if (currentStroke.mode === "draw") {

    const idleTime = now - lastMovementTime;

    if (idleTime >= POOL_DELAY_MS) {

      const progress = Clamp(
        (idleTime - POOL_DELAY_MS) /
        POOL_DURATION_MS,
        0,
        1
      );

      const last = currentStroke.points[
        currentStroke.points.length - 1
      ];

      if (!activePool) {

        activePool = {
          x: last.x,
          y: last.y,
          r: currentStroke.holdBaseRadius
        };

        currentStroke.pools.push(activePool);
      }

      const target =
        currentStroke.holdBaseRadius *
        (1 + progress * POOL_GROWTH);

      if (target > activePool.r + 0.00002) {

        activePool.r = target;

        RequestRender();
      }
    }
  }

  animationFrameId =
    requestAnimationFrame(AnimatePooling);
}

// ========================================
// 描画開始
// ========================================
ketchupCanvas.addEventListener(
  "pointerdown",
  (event) => {

    if (currentPointerId !== null) {
      return;
    }

    if (
      event.pointerType === "mouse" &&
      event.button !== 0
    ) {
      return;
    }

    event.preventDefault();

    currentPointerId = event.pointerId;

    ketchupCanvas.setPointerCapture(
      event.pointerId
    );

    const position = GetPosition(event);

    const radius = GetRadiusRatio(
      250,
      drawMode
    );

    currentStroke = {
      mode: drawMode,
      points: [{
        ...position,
        r: radius
      }],
      pools: [],
      holdBaseRadius: radius
    };

    strokes.push(currentStroke);

    smoothedSpeed = 250;
    activePool = null;

    lastInputTime = performance.now();
    lastMovementTime = lastInputTime;

    RequestRender();

    animationFrameId =
      requestAnimationFrame(AnimatePooling);
  }
);

// ========================================
// 描画中
// ========================================
ketchupCanvas.addEventListener(
  "pointermove",
  (event) => {

    if (
      event.pointerId !== currentPointerId ||
      !currentStroke
    ) {
      return;
    }

    event.preventDefault();

    const position = GetPosition(event);

    const previous = currentStroke.points[
      currentStroke.points.length - 1
    ];

    const distance = Math.hypot(
      (position.x - previous.x) * canvasWidth,
      (position.y - previous.y) * canvasHeight
    );

    if (distance < 1.2) {
      return;
    }

    const now = performance.now();

    const seconds = Math.max(
      (now - lastInputTime) / 1000,
      0.001
    );

    const speed = distance / seconds;

    // 速度変化を滑らかに
    smoothedSpeed +=
      (speed - smoothedSpeed) *
      SPEED_SMOOTHING;

    const targetRadius = GetRadiusRatio(
      smoothedSpeed,
      currentStroke.mode
    );

    // 急激な線幅変化を防止
    const smoothing = Clamp(
      distance / 20,
      0.08,
      0.55
    );

    const radius =
      previous.r +
      (targetRadius - previous.r) * smoothing;

    const next = {
      ...position,
      r: radius
    };

    DrawSegment(
      previous,
      next,
      currentStroke.mode,
      currentStroke.points
    );

    currentStroke.holdBaseRadius = radius;

    activePool = null;

    lastMovementTime = now;
    lastInputTime = now;

    RequestRender();
  }
);

// ========================================
// 描画終了
// ========================================
function EndDrawing(event) {

  if (event.pointerId !== currentPointerId) {
    return;
  }

  currentPointerId = null;
  currentStroke = null;
  activePool = null;

  if (animationFrameId !== null) {

    cancelAnimationFrame(animationFrameId);

    animationFrameId = null;
  }
}

ketchupCanvas.addEventListener(
  "pointerup",
  EndDrawing
);

ketchupCanvas.addEventListener(
  "pointercancel",
  EndDrawing
);

ketchupCanvas.addEventListener(
  "lostpointercapture",
  EndDrawing
);

// ========================================
// 描画・拭き取りモード
// ========================================
function SetMode(mode) {

  drawMode = mode;

  drawModeButton?.classList.toggle(
    "active",
    mode === "draw"
  );

  eraseModeButton?.classList.toggle(
    "active",
    mode === "erase"
  );

  drawModeButton?.setAttribute(
    "aria-pressed",
    String(mode === "draw")
  );

  eraseModeButton?.setAttribute(
    "aria-pressed",
    String(mode === "erase")
  );
}

drawModeButton?.addEventListener(
  "click",
  () => SetMode("draw")
);

eraseModeButton?.addEventListener(
  "click",
  () => SetMode("erase")
);

// ========================================
// 太さ変更
// ========================================
brushSizeInput?.addEventListener(
  "input",
  () => {

    brushSize = Number(
      brushSizeInput.value
    );

    if (brushSizeValue) {

      brushSizeValue.textContent =
        String(brushSize);
    }
  }
);

// ========================================
// 描き直し
// ========================================
// ========================================
// 描き直し（全消去・確認ポップアップ）
// ========================================
clearButton.addEventListener(
  "click",
  () => {

    // 描画履歴がなければ何もしない
    if (strokes.length === 0) {
      return;
    }

    // 確認ポップアップを表示
    const isConfirmed = window.confirm(
      "最初から描きなおしますか？\n\n" +
      "※消したお絵かきは元に戻せません。"
    );

    // キャンセルされた場合は処理終了
    if (!isConfirmed) {
      return;
    }

    // 描画中であれば終了する
    if (currentPointerId !== null) {

      const pointerId = currentPointerId;

      EndDrawing({ pointerId });

      if (
        ketchupCanvas.hasPointerCapture(pointerId)
      ) {

        ketchupCanvas.releasePointerCapture(
          pointerId
        );
      }
    }

    // 描画履歴をすべて削除
    strokes.length = 0;

    // 画面を再描画
    RedrawAll();
  }
);

function SaveArtwork() {
  if (!omuriceImage || !ketchupCanvas) {
    return;
  }

  const exportCanvas = document.createElement("canvas");
  const exportCtx = exportCanvas.getContext("2d");

  // 表示中のキャンバスと同じ解像度で出力
  exportCanvas.width = ketchupCanvas.width;
  exportCanvas.height = ketchupCanvas.height;

  // 元画像を先に描画
  exportCtx.drawImage(
    omuriceImage,
    0,
    0,
    exportCanvas.width,
    exportCanvas.height
  );

  // ケチャップ描画レイヤーを重ねる
  exportCtx.drawImage(
    ketchupCanvas,
    0,
    0,
    exportCanvas.width,
    exportCanvas.height
  );

  const now = new Date();
  const fileName =
    `omurice-art-${now.getFullYear()}`
    + `${String(now.getMonth() + 1).padStart(2, "0")}`
    + `${String(now.getDate()).padStart(2, "0")}-`
    + `${String(now.getHours()).padStart(2, "0")}`
    + `${String(now.getMinutes()).padStart(2, "0")}`
    + `${String(now.getSeconds()).padStart(2, "0")}.png`;

  const link = document.createElement("a");
  link.href = exportCanvas.toDataURL("image/png");
  link.download = fileName;
  link.click();
}

//保存ボタン
saveButton.addEventListener("click", SaveArtwork);

// ========================================
// 初期化
// ========================================
SetMode("draw");

if (brushSizeValue) {
  brushSizeValue.textContent =
    String(brushSize);
}

const resizeObserver =
  new ResizeObserver(ResizeCanvas);

resizeObserver.observe(omuriceImage);

window.addEventListener(
  "resize",
  ResizeCanvas
);

if (omuriceImage.complete) {

  ResizeCanvas();

} else {

  omuriceImage.addEventListener(
    "load",
    ResizeCanvas
  );
}


// ========================================
// メイドさんの採点結果画面
// ========================================

// 画面・ボタンの取得
const drawingScreen =
  document.getElementById("drawingScreen");

const resultScreen =
  document.getElementById("resultScreen");

const gradeButton =
  document.getElementById("gradeButton");

const retryButton =
  document.getElementById("retryButton");

const supportButton =
  document.getElementById("supportButton");

const resultImage =
  document.getElementById("resultImage");

const scoreValue =
  document.getElementById("scoreValue");

const maidComment =
  document.getElementById("maidComment");

// ========================================
// 作者応援リンク
// ========================================

// 後ほど作者のXプロフィールのURLを設定する
const SUPPORT_URL = "https://x.com/DQX_kame";

// ========================================
// 完成画像の作成
// ========================================
function CreateResultImage() {

  // 最新のケチャップ描画を反映する
  RenderKetchup();

  // 写真とケチャップを合成するCanvas
  const resultCanvas =
    document.createElement("canvas");

  const resultCtx =
    resultCanvas.getContext("2d");

  resultCanvas.width = ketchupCanvas.width;
  resultCanvas.height = ketchupCanvas.height;

  // オムライス写真
  resultCtx.drawImage(
    omuriceImage,
    0,
    0,
    resultCanvas.width,
    resultCanvas.height
  );

  // ケチャップ
  resultCtx.drawImage(
    ketchupCanvas,
    0,
    0,
    resultCanvas.width,
    resultCanvas.height
  );

  // PNG画像として返す
  return resultCanvas.toDataURL("image/png");
}


// ========================================
// 採点設定（調整用パラメータ）
// ========================================

const GRADING_CONFIG = {

  // 採点用の画像解像度
  resolution: 256,

  /* ----------------------------------------
  // ① ケチャップの使用量★
  パラメータ	役割
maxPenalty	最大減点数
idealMin	減点されない最低使用量
idealMax	減点されない最大使用量
maxRatio	描きすぎによる最大減点に達する使用量
   ----------------------------------------*/
  amount: {

    // 最大減点
    maxPenalty: 40,

    // 適量の下限：写真全体の1%
    idealMin: 0.05,

    // 適量の上限：写真全体の4%
    idealMax: 0.15,

    // 写真全体の15%以上で最大減点
    maxRatio: 0.20
  },

  /* ----------------------------------------
  // ② オムライス上の描画範囲★
  パラメータ	役割
columns	横方向の分割数
rows	縦方向の分割数
fullScoreRatio	減点されなくなる描画範囲
minPaintRatio	各エリアを使用したと認める最低描画割合
   ----------------------------------------*/
  coverage: {

    // 最大減点
    maxPenalty: 30,

    // お皿を横5・縦3に分割
    columns: 5,
    rows: 3,

    // 50%以上のエリアを使用すれば減点なし
    fullScoreRatio: 0.40,

    // エリアとして認める最低面積
    minCellAreaRatio: 0.20,

    // エリア内で必要なケチャップの割合
    minPaintRatio: 0.008
  },

  // ----------------------------------------
  // ③ お皿からのはみ出し★
  // ----------------------------------------
  outside: {

    // 最大減点
    maxPenalty: 20,

    // はみ出し20%以上で最大減点
    maxPenaltyRatio: 0.20
  },

  // ----------------------------------------
  // ④ メイドさんのランダム採点
  // ----------------------------------------
  random: [

    // 減点と抽選確率
    { penalty: 0, weight: 10 },
    { penalty: 1, weight: 25 },
    { penalty: 4, weight: 40 },
    { penalty: 7, weight: 20 },
    { penalty: 10, weight: 5 }
  ]
};

// ========================================
// 写真ごとの採点範囲
// ========================================

// 座標は写真の左上を [0, 0]
// 右下を [100, 100] とする百分率

const GRADING_AREAS = {

  // お皿の輪郭
  plate: [
    [52, 7],
    [65, 9],
    [77, 15],
    [88, 26],
    [95, 39],
    [98, 51],
    [95, 65],
    [89, 77],
    [78, 87],
    [64, 94],
    [51, 96],
    [37, 94],
    [24, 88],
    [13, 79],
    [5, 66],
    [2, 52],
    [5, 39],
    [13, 27],
    [24, 16],
    [37, 9]
  ],

  // オムライス本体の輪郭
  omurice: [
    [21, 45],
    [25, 41],
    [32, 37],
    [40, 35],
    [49, 35],
    [58, 36],
    [66, 38],
    [71, 39],
    [72, 45],
    [71, 53],
    [69, 59],
    [63, 61],
    [53, 62],
    [43, 61],
    [33, 60],
    [23, 59],
    [21, 53]
  ]
};

// ========================================
// 採点用マスクを作成
// ========================================

function CreateGradingMask(points, size) {

  const canvas = document.createElement("canvas");

  canvas.width = size;
  canvas.height = size;

  const context = canvas.getContext("2d", {
    willReadFrequently: true
  });

  context.fillStyle = "white";
  context.beginPath();

  points.forEach(([x, y], index) => {

    const px = x / 100 * size;
    const py = y / 100 * size;

    if (index === 0) {

      context.moveTo(px, py);

    } else {

      context.lineTo(px, py);
    }
  });

  context.closePath();
  context.fill();

  return context.getImageData(
    0, 0, size, size
  ).data;
}

// ========================================
// メイドさんのランダム減点
// ========================================

function GetMaidRandomPenalty() {

  const candidates = GRADING_CONFIG.random;

  // 確率の合計
  const totalWeight = candidates.reduce(
    (sum, item) => sum + item.weight,
    0
  );

  if (totalWeight <= 0) {
    return 0;
  }

  let random = Math.random() * totalWeight;

  for (const item of candidates) {

    random -= item.weight;

    if (random < 0) {
      return item.penalty;
    }
  }

  return 0;
}

// ========================================
// メイドさんのコメント
// ========================================

// ========================================
// メイドさんのコメント
// ========================================
function GetMaidComment(score) {

  let comments = [];

  // 100点
  if (score === 100) {

    comments = [
      "満点です！おめでとうございます！これは歴史に残るオムライスですね♡"
    ];

    // 90～99点
  } else if (score >= 90) {

    comments = [
      "とってもお上手です！もうプロのメイドさんですね♡",
      "素晴らしいです！萌えが溢れるオムライスですね♡",
      "食べるのがもったいないくらい素敵です♡"
    ];

    // 80～89点
  } else if (score >= 80) {

    comments = [
      "萌えがたっぷりの素敵なオムライスですね♡",
      "素敵なお絵描きです！萌え萌えきゅん♡",
      "なんて可愛いオムライスなんでしょう♡"
    ];

    // 70～79点
  } else if (score >= 70) {

    comments = [
      "とても可愛いですね！もう十分メイドさんレベルです♡",
      "ご主人様、お嬢様に喜んでもらえるオムライスですね♡"
    ];

    // 60～69点
  } else if (score >= 60) {

    comments = [
      "上手に描けましたね！ケチャップの量を調整できるとバッチリです♡",
      "いい感じですね！もう少し工夫すると高得点を狙えそうです♡"
    ];

    // 40～59点
  } else if (score >= 40) {

    comments = [
      "これは…個性的なお絵描きですね♡",
      "次はきっと上手に描けますよ！応援しています♡",
      "独創的ですね！芸術の才能があるかもしれません♡"
    ];

    // 1～39点
  } else if (score > 0) {

    comments = [
      "大丈夫ですよ！たくさんお絵描きして練習しましょうね♡",
      "ちょっと！？お皿からケチャップがはみ出てませんか！？"
    ];

    // 0点
  } else {

    comments = [
      "一緒にお絵かきしてみましょう♡"
    ];
  }

  // セリフをランダムで1つ選択
  const randomIndex =
    Math.floor(Math.random() * comments.length);

  return comments[randomIndex];
}

// ========================================
// お絵描きの採点処理
// ========================================


// ========================================
// お絵描きの採点処理
// ========================================

function EvaluateArtwork() {

  const config = GRADING_CONFIG;
  const size = config.resolution;

  // ----------------------------------------
  // 1. ケチャップの描画マスクを取得
  // ----------------------------------------

  const evaluationCanvas =
    document.createElement("canvas");

  evaluationCanvas.width = size;
  evaluationCanvas.height = size;

  const evaluationCtx =
    evaluationCanvas.getContext("2d", {
      willReadFrequently: true
    });

  evaluationCtx.drawImage(
    maskCanvas,
    0, 0, size, size
  );

  const ketchupData =
    evaluationCtx.getImageData(
      0, 0, size, size
    ).data;

  // お皿の判定マスク
  // オムライス本体のマスクは使用しない
  const plateData = CreateGradingMask(
    GRADING_AREAS.plate,
    size
  );

  // 写真全体のピクセル数
  const totalPixels = size * size;

  // ----------------------------------------
  // 2. ピクセル数を集計する
  // ----------------------------------------

  let platePixels = 0;
  let totalPainted = 0;
  let paintedOnPlate = 0;
  let paintedOutside = 0;

  let minX = size;
  let minY = size;
  let maxX = -1;
  let maxY = -1;

  for (let y = 0; y < size; y++) {

    for (let x = 0; x < size; x++) {

      const index = (y * size + x) * 4;

      const isPainted =
        ketchupData[index + 3] >= 128;

      const isPlate =
        plateData[index + 3] >= 128;

      // お皿全体の面積と範囲を取得
      if (isPlate) {

        platePixels++;

        minX = Math.min(minX, x);
        minY = Math.min(minY, y);
        maxX = Math.max(maxX, x);
        maxY = Math.max(maxY, y);
      }

      if (!isPainted) {
        continue;
      }

      // 写真全体のケチャップ使用面積
      totalPainted++;

      if (isPlate) {

        // お皿の上に描いた面積
        paintedOnPlate++;

      } else {

        // お皿からはみ出した面積
        paintedOutside++;
      }
    }
  }

  // 未描画の場合は0点
  if (totalPainted === 0) {

    return {
      score: 0,
      comment:
        "あら？お絵描きを忘れてますよ"
    };
  }

  // 採点範囲の設定ミスを検知
  if (platePixels === 0) {

    console.error(
      "お皿の採点範囲が設定されていません。"
    );

    return {
      score: 0,
      comment: "採点できませんでした。"
    };
  }

  // ----------------------------------------
  // 3. 評価項目① ケチャップの使用量
  // ----------------------------------------

  // 変更：写真全体に対する使用量
  const amountRatio =
    totalPainted / totalPixels;

  const amount = config.amount;

  let amountPenalty = 0;

  // ケチャップが少なすぎる場合
  if (amountRatio < amount.idealMin) {

    amountPenalty =
      amount.maxPenalty *
      (1 - amountRatio / amount.idealMin);

    // ケチャップが多すぎる場合
  } else if (amountRatio > amount.idealMax) {

    amountPenalty =
      amount.maxPenalty *
      Clamp(
        (amountRatio - amount.idealMax) /
        (amount.maxRatio - amount.idealMax),
        0,
        1
      );
  }

  // ----------------------------------------
  // 4. 評価項目② お皿全体の描画範囲
  // ----------------------------------------

  const coverage = config.coverage;

  const columns = coverage.columns;
  const rows = coverage.rows;

  const cellCount = columns * rows;

  const cellArea =
    new Uint32Array(cellCount);

  const cellPainted =
    new Uint32Array(cellCount);

  // お皿全体を囲む長方形
  const width = maxX - minX + 1;
  const height = maxY - minY + 1;

  for (let y = minY; y <= maxY; y++) {

    for (let x = minX; x <= maxX; x++) {

      const index = (y * size + x) * 4;

      // お皿の外は描画範囲の評価対象外
      if (plateData[index + 3] < 128) {
        continue;
      }

      // どのエリアに属しているか
      const column = Math.min(
        columns - 1,
        Math.floor(
          (x - minX) / width * columns
        )
      );

      const row = Math.min(
        rows - 1,
        Math.floor(
          (y - minY) / height * rows
        )
      );

      const cellIndex =
        row * columns + column;

      cellArea[cellIndex]++;

      if (ketchupData[index + 3] >= 128) {

        cellPainted[cellIndex]++;
      }
    }
  }

  let validCells = 0;
  let paintedCells = 0;

  // お皿の端にある極端に小さいエリアを除外
  const minCellArea =
    (width * height / cellCount) *
    coverage.minCellAreaRatio;

  for (let i = 0; i < cellCount; i++) {

    if (
      cellArea[i] === 0 ||
      cellArea[i] < minCellArea
    ) {
      continue;
    }

    validCells++;

    // エリアを使用したと認める最低描画量
    const requiredPaint = Math.max(
      2,
      Math.ceil(
        cellArea[i] * coverage.minPaintRatio
      )
    );

    if (cellPainted[i] >= requiredPaint) {

      paintedCells++;
    }
  }

  // お皿全体で使用したエリアの割合
  const coverageRatio =
    validCells > 0
      ? paintedCells / validCells
      : 0;

  const coveragePenalty =
    coverage.maxPenalty *
    (
      1 - Clamp(
        coverageRatio / coverage.fullScoreRatio,
        0,
        1
      )
    );

  // ----------------------------------------
  // 5. 評価項目③ お皿からのはみ出し
  // ----------------------------------------

  // 全ケチャップに対するはみ出し割合
  const outsideRatio =
    paintedOutside / totalPainted;

  const outsidePenalty =
    config.outside.maxPenalty *
    Clamp(
      outsideRatio /
      config.outside.maxPenaltyRatio,
      0,
      1
    );

  // ----------------------------------------
  // 6. 基本点の計算
  // ----------------------------------------

  const amountDeduction =
    Math.ceil(amountPenalty);

  const coverageDeduction =
    Math.ceil(coveragePenalty);

  const outsideDeduction =
    Math.ceil(outsidePenalty);

  const baseScore = Math.max(
    0,
    100
    - amountDeduction
    - coverageDeduction
    - outsideDeduction
  );

  // ----------------------------------------
  // 7. 評価項目④ ランダム採点
  // ----------------------------------------

  const randomPenalty =
    GetMaidRandomPenalty();

  const score = Clamp(
    baseScore - randomPenalty,
    0,
    100
  );

  // ----------------------------------------
  // 8. 開発者向けの採点結果
  // ----------------------------------------

  console.table({

    "ケチャップ使用量（写真全体）":
      (amountRatio * 100).toFixed(2) + "%",

    "お皿上のケチャップ面積":
      (paintedOnPlate / platePixels * 100)
        .toFixed(2) + "%",

    "使用エリア数":
      `${paintedCells} / ${validCells}`,

    "描画範囲":
      (coverageRatio * 100).toFixed(2) + "%",

    "はみ出し割合":
      (outsideRatio * 100).toFixed(2) + "%",

    "使用量の減点":
      amountDeduction,

    "描画範囲の減点":
      coverageDeduction,

    "はみ出しの減点":
      outsideDeduction,

    "基本点":
      baseScore,

    "メイドさんのランダム減点":
      randomPenalty,

    "最終得点":
      score
  });

  // ----------------------------------------
  // 9. 採点結果を返す
  // ----------------------------------------

  return {
    score: score,
    comment: GetMaidComment(score)
  };
}



// ========================================
// 採点結果画面を表示
// ========================================
function ShowResultScreen() {

  // 画像が読み込まれていなければ中断
  if (!omuriceImage.complete ||
    !omuriceImage.naturalWidth ||
    !canvasWidth ||
    !canvasHeight) {
    return;
  }

  // 完成したオムライス画像を表示
  resultImage.src = CreateResultImage();

  // 採点結果
  const { score, comment } = EvaluateArtwork();

  scoreValue.textContent = String(score);
  maidComment.textContent = comment;

  // お絵描き画面を非表示
  drawingScreen.hidden = true;

  // 採点結果画面を表示
  resultScreen.hidden = false;

  // 画面の先頭へ移動
  window.scrollTo(0, 0);
}

// ========================================
// お絵描き画面へ戻る
// ========================================
function ShowDrawingScreen() {

  resultScreen.hidden = true;
  drawingScreen.hidden = false;

  // 不要になった完成画像を解放
  resultImage.removeAttribute("src");

  // Canvasのサイズを再調整
  ResizeCanvas();

  window.scrollTo(0, 0);
}

// ========================================
// 採点ボタン
// ========================================
gradeButton.addEventListener(
  "click",
  ShowResultScreen
);

// ========================================
// 描き直すボタン
// ========================================
retryButton.addEventListener(
  "click",
  () => {

    // 既存の全消去処理を使用する
    // 確認ポップアップもそのまま利用する
    clearButton.click();

    // キャンセルされた場合は
    // 採点結果画面のままにする
    if (strokes.length > 0) {
      return;
    }

    // お絵描き画面に戻る
    ShowDrawingScreen();

    // 描画モードに戻す
    SetMode("draw");
  }
);

// ========================================
// 作者応援ボタン
// ========================================

// URLが設定されたらボタンを有効にする
supportButton.disabled = !SUPPORT_URL;

supportButton.addEventListener(
  "click",
  () => {

    if (!SUPPORT_URL) {
      return;
    }

    window.open(
      SUPPORT_URL,
      "_blank",
      "noopener,noreferrer"
    );
  }
);

// ========================================
// 開発用：採点範囲の確認
// ========================================

function PreviewGradingAreas() {

  // 既に表示されていれば非表示にする
  const existing = document.getElementById(
    "gradingPreview"
  );

  if (existing) {

    existing.remove();
    return;
  }

  const preview = document.createElement("canvas");

  preview.id = "gradingPreview";

  preview.width = 720;
  preview.height = 720;

  // 写真の上に重ねて表示
  Object.assign(preview.style, {
    position: "absolute",
    inset: "0",
    width: "100%",
    height: "100%",
    pointerEvents: "none",
    zIndex: "10"
  });

  const previewCtx = preview.getContext("2d");

  function DrawArea(points, fill, border) {

    previewCtx.beginPath();

    points.forEach(([x, y], index) => {

      const px = x / 100 * preview.width;
      const py = y / 100 * preview.height;

      if (index === 0) {

        previewCtx.moveTo(px, py);

      } else {

        previewCtx.lineTo(px, py);
      }
    });

    previewCtx.closePath();

    previewCtx.fillStyle = fill;
    previewCtx.fill();

    previewCtx.strokeStyle = border;
    previewCtx.lineWidth = 3;
    previewCtx.stroke();
  }

  // 青色：お皿の採点範囲
  DrawArea(
    GRADING_AREAS.plate,
    "rgba(0, 130, 255, 0.12)",
    "#0082ff"
  );

  // 緑色：オムライスの採点範囲
  /*DrawArea(
    GRADING_AREAS.omurice,
    "rgba(0, 255, 80, 0.25)",
    "#00bb44"
  );*/

  ketchupCanvas.parentElement.appendChild(preview);
}


// ========================================
// オムライス選択画面
// ========================================

const selectionScreen =
  document.getElementById("selectionScreen");

const omuriceList =
  document.getElementById("omuriceList");

const selectionStatus =
  document.getElementById("selectionStatus");

const backToSelectionButton =
  document.getElementById("backToSelectionButton");

const resultBackToSelectionButton =
  document.getElementById("resultBackToSelectionButton");

// ========================================
// オムライスの登録データ
// ========================================

const OMURICE_LIST = [

  // ----------------------------------------
  // オムライスA
  // ----------------------------------------
  {
    id: "A",

    name: "オムライスA",

    // 正式な写真
    image: "./assets/オムライスA.png",

    // メイドさんのイラスト（後ほど追加）
    maidImage: "./assets/メイド服A.png",

    // ハート型のお皿の判定範囲
    plate: [
      [84.2, 11.0],
      [76.2, 6.9],
      [68.1, 6.1],
      [60.8, 7.5],
      [49.1, 12.0],
      [37.1, 7.2],
      [29.5, 6.6],
      [19.0, 9.8],
      [11.1, 16.8],
      [5.4, 28.0],
      [4.1, 39.4],
      [6.2, 49.0],
      [11.8, 60.0],
      [6.1, 65.5],
      [5.4, 68.6],
      [11.1, 75.3],
      [11.4, 82.2],
      [18.1, 86.1],
      [20.8, 92.1],
      [24.0, 93.2],
      [28.3, 92.5],
      [45.5, 84.9],
      [49.5, 86.8],
      [55.7, 85.6],
      [68.7, 92.0],
      [74.8, 93.1],
      [78.2, 91.4],
      [80.8, 85.6],
      [87.3, 82.3],
      [87.9, 75.4],
      [93.7, 68.9],
      [93.1, 65.6],
      [87.6, 59.7],
      [94.0, 46.3],
      [95.5, 33.4],
      [91.4, 19.8]
    ]
  },

  {
    // ----------------------------------------
    // オムライスB
    // ----------------------------------------
    id: "B",

    name: "オムライスB",

    // 正式な写真
    image: "./assets/オムライスB.png",

    // メイドさんのイラスト（後ほど追加）
    maidImage: "./assets/メイド服B.png",

    // 丸皿の判定範囲
    plate: [
      [50.0, 4.1],
      [61.9, 5.7],
      [72.9, 10.4],
      [82.3, 17.7],
      [89.5, 27.2],
      [94.1, 38.2],
      [95.6, 50.0],
      [94.0, 61.8],
      [89.4, 72.7],
      [82.1, 82.1],
      [72.8, 89.5],
      [61.8, 94.2],
      [50.0, 95.7],
      [38.1, 94.3],
      [27.2, 89.5],
      [17.9, 82.1],
      [10.5, 72.8],
      [5.9, 61.8],
      [4.3, 50.0],
      [5.9, 38.2],
      [10.5, 27.2],
      [17.7, 17.7],
      [27.1, 10.4],
      [38.1, 5.6]
    ]
  },
  {
    // ----------------------------------------
    // オムライスC
    // ----------------------------------------
    id: "C",

    name: "オムライスC",

    // 正式な写真
    image: "./assets/オムライスC.png",

    // メイドさん画像（あとで追加）
    maidImage: "./assets/メイド服C.png",

    // お皿の判定範囲
    // 今回は楕円皿なので、楕円ベースで設定
    plate: [
      // 上側：左端から右端へ
      [-0.6, 41.0],
      [2.4, 36.2],
      [6.5, 31.8],
      [10.7, 27.9],
      [14.9, 25.1],
      [19.0, 22.4],
      [23.2, 20.7],
      [27.4, 19.0],
      [31.5, 17.6],
      [35.7, 16.5],
      [39.9, 15.7],
      [44.0, 15.1],
      [48.2, 15.1],
      [52.4, 15.1],
      [56.5, 14.9],
      [60.7, 15.4],
      [64.9, 16.2],
      [69.0, 17.1],
      [73.2, 18.8],
      [77.4, 20.3],
      [81.5, 22.5],
      [85.7, 25.1],
      [89.9, 28.2],
      [94.0, 32.2],
      [98.2, 37.6],
      [100.8, 41.0],

      // 右側：画像の外側を通過
      [104.0, 52.0],

      // 下側：右端から左端へ
      [101.3, 59.4],
      [98.2, 64.0],
      [94.0, 69.0],
      [89.9, 72.4],
      [85.7, 75.7],
      [81.5, 77.8],
      [77.4, 80.0],
      [73.2, 81.5],
      [69.0, 82.9],
      [64.9, 84.3],
      [60.7, 85.1],
      [56.5, 86.0],
      [52.4, 86.0],
      [48.2, 86.0],
      [44.0, 85.7],
      [39.9, 85.1],
      [35.7, 84.9],
      [31.5, 84.0],
      [27.4, 83.2],
      [23.2, 81.7],
      [19.0, 79.6],
      [14.9, 76.8],
      [10.7, 74.0],
      [6.5, 70.7],
      [2.4, 65.4],
      [-1.8, 60.7],

      // 左側：画像の外側を通過
      [-3.0, 52.0]
    ]
  }
];

// 現在選択しているオムライス
let currentOmurice = null;

// 選択処理の二重実行防止
let isSelectingOmurice = false;

// ========================================
// 選択可能かどうかを判定
// ========================================

function IsOmuriceReady(item) {

  // 写真とお皿の座標が必要
  return Boolean(
    item.image &&
    Array.isArray(item.plate) &&
    item.plate.length >= 3
  );
}

// ========================================
// オムライス選択画面の生成
// ========================================

function RenderOmuriceList() {

  // 一覧を初期化
  omuriceList.replaceChildren();

  for (const item of OMURICE_LIST) {

    const isReady = IsOmuriceReady(item);

    // ----------------------------------------
    // カードの作成
    // ----------------------------------------

    const card = document.createElement("div");

    card.className = "omurice-card";

    // ----------------------------------------
    // オムライス写真
    // ----------------------------------------

    if (item.image) {

      const image = document.createElement("img");

      image.className = "omurice-thumbnail";
      image.alt = item.name;
      image.src = item.image;
      image.draggable = false;

      card.appendChild(image);

    } else {

      const placeholder =
        document.createElement("div");

      placeholder.className =
        "omurice-thumbnail-placeholder";

      placeholder.textContent = "Coming Soon";

      card.appendChild(placeholder);
    }

    // ----------------------------------------
    // オムライス名
    // ----------------------------------------

    const name = document.createElement("p");

    name.className = "omurice-card-name";
    name.textContent = item.name;

    card.appendChild(name);

    // ----------------------------------------
    // 選択ボタン
    // ----------------------------------------

    const button =
      document.createElement("button");

    button.type = "button";

    button.className =
      "omurice-select-button";

    button.textContent =
      isReady ? "お絵描きする" : "準備中";

    button.disabled = !isReady;

    button.addEventListener(
      "click",
      () => SelectOmurice(item)
    );

    card.appendChild(button);

    // 一覧へカードを追加
    omuriceList.appendChild(card);
  }
}

// ========================================
// オムライス選択処理
// ========================================

async function SelectOmurice(item) {

  // 選択不可・処理中の場合は中断
  if (
    !IsOmuriceReady(item) ||
    isSelectingOmurice
  ) {
    return;
  }

  isSelectingOmurice = true;

  selectionStatus.textContent =
    "オムライスを準備しています…";

  omuriceList.setAttribute(
    "aria-busy", "true"
  );

  try {

    // ----------------------------------------
    // オムライス写真を切り替える
    // ----------------------------------------

    omuriceImage.src = item.image;

    // 写真の読み込みが終わるまで待機
    await omuriceImage.decode();

    if (!omuriceImage.naturalWidth) {

      throw new Error(
        "写真を読み込めませんでした。"
      );
    }

    // ----------------------------------------
    // 選択データ・採点範囲の切り替え
    // ----------------------------------------

    currentOmurice = item;

    GRADING_AREAS.plate = item.plate;

    // 古い採点範囲のプレビューを削除
    document.getElementById(
      "gradingPreview"
    )?.remove();

    // ----------------------------------------
    // 描画状態の初期化
    // ----------------------------------------

    strokes.length = 0;

    SetMode("draw");

    resultImage.removeAttribute("src");

    // ----------------------------------------
    // お絵描き画面に切り替える
    // ----------------------------------------

    selectionScreen.hidden = true;
    resultScreen.hidden = true;
    drawingScreen.hidden = false;

    // 写真に合わせてCanvasを再設定
    ResizeCanvas();

    // ケチャップを初期状態にする
    RenderKetchup();

    selectionStatus.textContent = "";

    window.scrollTo(0, 0);

    // 開発用
    console.log(
      "選択したオムライス:",
      currentOmurice.name
    );

  } catch (error) {

    console.error(error);

    selectionStatus.textContent =
      "写真を読み込めませんでした。もう一度お試しください。";

  } finally {

    isSelectingOmurice = false;

    omuriceList.removeAttribute(
      "aria-busy"
    );
  }
}

// ========================================
// オムライス選択画面に戻る
// ========================================

function ShowSelectionScreen() {

  // 描画履歴がある場合
  if (strokes.length > 0) {

    // 既存の確認ポップアップ付き
    // 全消去処理を再利用する
    clearButton.click();

    // キャンセルされた場合は中断
    if (strokes.length > 0) {
      return;
    }
  }

  // 採点範囲のプレビューを削除
  document.getElementById(
    "gradingPreview"
  )?.remove();

  // 画面の切り替え
  drawingScreen.hidden = true;
  resultScreen.hidden = true;
  selectionScreen.hidden = false;

  // 選択状態を初期化
  currentOmurice = null;

  resultImage.removeAttribute("src");

  selectionStatus.textContent = "";

  window.scrollTo(0, 0);
}

// ========================================
// 戻るボタンのイベント登録
// ========================================

backToSelectionButton.addEventListener(
  "click",
  ShowSelectionScreen
);

resultBackToSelectionButton.addEventListener(
  "click",
  ShowSelectionScreen
);

// ========================================
// ゲーム開始時の初期化
// ========================================

// オムライス一覧を作成
RenderOmuriceList();

// 選択画面を最初に表示
ShowSelectionScreen();



function UpdateMaidIllustration() {

  const maidImage = document.getElementById("maidImageDisplay");
  const maidPlaceholder = document.getElementById("maidPlaceholder");
  const omuriceImage = document.getElementById("omuriceImage");

  if (!maidImage || !maidPlaceholder || !omuriceImage) {
    return;
  }

  // 現在選択しているオムライスを画像パスから取得
  const selectedOmurice = OMURICE_LIST.find(item =>
    new URL(item.image, document.baseURI).href === omuriceImage.src
  );

  maidImage.hidden = true;
  maidPlaceholder.hidden = false;

  if (!selectedOmurice?.maidImage) {
    return;
  }

  maidImage.onload = () => {
    maidImage.hidden = false;
    maidPlaceholder.hidden = true;
  };

  maidImage.onerror = () => {
    maidImage.hidden = true;
    maidPlaceholder.hidden = false;
    console.error("メイド画像を読み込めません:", maidImage.src);
  };

  maidImage.src = selectedOmurice.maidImage;
}

// 採点ボタンを押したときにイラストを更新
document.getElementById("gradeButton")?.addEventListener(
  "click",
  UpdateMaidIllustration
);
