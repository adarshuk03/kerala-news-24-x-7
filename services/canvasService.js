//mydesignnew  –  Manorama-style: BIG BREAKING banner + photo on top (fades to white),
//                HUGE bold red title lines, black sub lines, cyan footer bar (no logo)
//                + AD STRIP at the BOTTOM of the poster (image / video banner / local fallback video)

const { createCanvas, GlobalFonts, loadImage } = require("@napi-rs/canvas");
const path  = require("path");
const sharp = require("sharp");
const fs    = require("fs");
const os    = require("os");

// ── fluent-ffmpeg + ffmpeg-static for frame extraction (ad video) ──
let ffmpeg;
try {
  ffmpeg = require("fluent-ffmpeg");
  const ffmpegPath  = require("ffmpeg-static");
  const ffprobePath = require("ffprobe-static").path;

  if (ffmpegPath && fs.existsSync(ffmpegPath)) {
    ffmpeg.setFfmpegPath(ffmpegPath);
  } else {
    console.error("❌ ffmpeg binary missing:", ffmpegPath);
  }

  if (ffprobePath && fs.existsSync(ffprobePath)) {
    ffmpeg.setFfprobePath(ffprobePath);
  } else {
    console.error("❌ ffprobe binary missing:", ffprobePath);
  }
} catch (err) {
  console.error("[Video] fluent-ffmpeg setup failed:", err.message);
  ffmpeg = null;
}

// ── Font: ONLY AnekMalayalam_SemiCondensed-Bold.ttf ───────────
// Put the file in  server/fonts/AnekMalayalam_SemiCondensed-Bold.ttf
const FONT_FILE = path.join(__dirname, "../fonts/AnekMalayalam_SemiCondensed-Bold.ttf");
if (fs.existsSync(FONT_FILE)) {
  GlobalFonts.registerFromPath(FONT_FILE, "Malayalam");
  GlobalFonts.registerFromPath(FONT_FILE, "English");      // used by the ad strip text
  console.log("[Fonts] using", path.basename(FONT_FILE));
} else {
  console.error("❌ AnekMalayalam_SemiCondensed-Bold.ttf not found in server/fonts");
}
const FONT = "Malayalam, sans-serif";

// ── Asset paths ──────────────────────────────────────────────
const FALLBACK_VIDEO_PATH =
  process.env.FALLBACK_VIDEO ||
  path.join(__dirname, "../assets/ad_fallback.mp4");

// ═══════════════════════════════════════════════════════════════
// POSTER SIZE  (unchanged)
// ═══════════════════════════════════════════════════════════════
const W = 1080;
const H = 1412;

// Ad strip (sits BELOW the poster)
const DEFAULT_AD_H = 180;
const MAX_AD_H     = 320;

// ═══════════════════════════════════════════════════════════════
// DESIGN  –  "Manorama Music" style  (no logo)
//
//   ┌──────────────────────────────┐
//   │ BIG │ BREAKING               │  full-width banner (kept)
//   │ 02.12.2026                   │  date over the photo
//   │                              │
//   │        FULL-WIDTH PHOTO      │
//   │ ░░░░ fade into white ░░░░░░░ │
//   │  RED  HUGE BOLD title 1      │
//   │  RED  HUGE BOLD title 2      │
//   │   black sub line 3           │
//   │   black sub line 4           │
//   │     ▕ cyan footer bar ▏      │
//   ├──────────────────────────────┤
//   │        AD STRIP              │  image / video banner / fallback video  ← BOTTOM
//   └──────────────────────────────┘
// ═══════════════════════════════════════════════════════════════

const BG_RGB  = "246,246,246";
const BG      = `rgb(${BG_RGB})`;
const WHITE   = "#ffffff";
const RED     = "#e4000f";
const BLACK   = "#111111";
const YELLOW  = "#ffd500";

// Photo + fade
const BANNER_H      = Math.round(H * 0.11);   // BIG BREAKING banner height
const FADE_START    = Math.round(H * 0.46);   // photo is clear down to here
const FADE_END      = Math.round(H * 0.62);   // photo is fully faded into the background here
const DEFAULT_FOCUS = { x: 0.5, y: 0.35 };

// Title area
const TITLE_TOP        = Math.round(H * 0.49);  // title may start on the faded part of the photo
const TITLE_BOTTOM_GAP = 30;                    // space between the last title line and the footer
const TEXT_MAX_W  = Math.round(W * 0.985);      // lines may use almost the full width
const SIZE_MAX    = 260;
const TEXT_MIN    = 30;
const SMALL_SCALE = 0.80;                       // black / white lines = red size × 0.80
const LINE_H      = 1.08;
const MAX_LINES   = 7;
const BOLD_STROKE  = 0.020;                     // red lines: extra weight = size × this
const BLACK_STROKE = 0.0;                       // black lines: extra weight (0 = plain Bold; try 0.015)
const RIM_STROKE   = 0.120;                     // white outline around red letters = size × this

// Footer
const FOOTER_H    = 80;

const BRAND_NAME  = process.env.BRAND_NAME || "KERALA NEWS 24X7";

// ═══════════════════════════════════════════════════════════════
// HELPERS
// ═══════════════════════════════════════════════════════════════

function toNodeBuffer(data) {
  if (Buffer.isBuffer(data))       return data;
  if (data instanceof ArrayBuffer) return Buffer.from(data);
  if (ArrayBuffer.isView(data))    return Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  throw new TypeError(`toNodeBuffer: unsupported type ${Object.prototype.toString.call(data)}`);
}

async function fetchBuffer(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status} fetching ${url}`);
  return toNodeBuffer(await res.arrayBuffer());
}

async function fetchAsJpegBuffer(url) {
  const raw = await fetchBuffer(url);
  return toNodeBuffer(await sharp(raw).jpeg().toBuffer());
}

async function canvasToBuffer(canvas, mime = "image/png") {
  const result = canvas.toBuffer(mime);
  return Buffer.isBuffer(result) ? result : toNodeBuffer(await result);
}

const clamp = (n, a, b) => Math.min(b, Math.max(a, n));

function rrect(ctx, x, y, w, h, r) {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y,     x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x,     y + h, rr);
  ctx.arcTo(x,     y + h, x,     y,     rr);
  ctx.arcTo(x,     y,     x + w, y,     rr);
  ctx.closePath();
}

function cleanText(s, upper) {
  const t = String(s ?? "").replace(/\*\*/g, "").replace(/\s+/g, " ").trim();
  return upper ? t.toUpperCase() : t;
}

const wordsOf = (s) => String(s).split(" ").filter(Boolean);

const textW = (ctx, t, size) => {
  ctx.font = `${size}px ${FONT}`;
  return ctx.measureText(t).width;
};

function todayDate() {
  try {
    return new Date()
      .toLocaleDateString("en-GB", { timeZone: "Asia/Kolkata", day: "2-digit", month: "2-digit", year: "numeric" })
      .replace(/\//g, ".");
  } catch {
    const d = new Date();
    const p = (n) => String(n).padStart(2, "0");
    return `${p(d.getDate())}.${p(d.getMonth() + 1)}.${d.getFullYear()}`;
  }
}

// ═══════════════════════════════════════════════════════════════
// PHOTO LOADING  (robust: any format, redirects, bad headers)
// ═══════════════════════════════════════════════════════════════

async function sourceToBuffer(src) {
  if (Buffer.isBuffer(src)) return src;
  if (src instanceof ArrayBuffer || ArrayBuffer.isView(src)) return toNodeBuffer(src);
  if (typeof src !== "string") throw new Error("unsupported image input");

  if (src.startsWith("data:")) {
    return Buffer.from(src.slice(src.indexOf(",") + 1), "base64");
  }
  if (/^https?:\/\//i.test(src)) {
    const res = await fetch(src, {
      redirect: "follow",
      signal:   AbortSignal.timeout(15000),
      headers: {
        "User-Agent": "Mozilla/5.0 (compatible; NewsPoster/1.0)",
        "Accept":     "image/avif,image/webp,image/apng,image/*,*/*;q=0.8",
      },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const type = String(res.headers.get("content-type") || "");
    if (/text\/html/i.test(type)) throw new Error("URL returned a web page, not an image");
    return Buffer.from(await res.arrayBuffer());
  }
  return fs.readFileSync(src.replace(/^file:\/\//i, ""));
}

async function loadPhoto(src) {
  try {
    const raw = await sourceToBuffer(src);
    let buf = raw;
    try {
      buf = await sharp(raw, { failOn: "none" })
        .rotate()
        .resize({ width: 2200, height: 2200, fit: "inside", withoutEnlargement: true })
        .jpeg({ quality: 92 })
        .toBuffer();
    } catch (e) {
      console.warn("[Poster] sharp normalise skipped:", e.message);
    }
    return await loadImage(buf);
  } catch (e1) {
    try {
      return await loadImage(src);          // last resort: let canvas try by itself
    } catch (e2) {
      console.warn("[Poster] photo failed:", e1.message, "|", e2.message);
      return null;
    }
  }
}

// ═══════════════════════════════════════════════════════════════
// AD STRIP  –  height + text helpers
// ═══════════════════════════════════════════════════════════════

function computeAdHeight(adImg) {
  if (!adImg) return DEFAULT_AD_H;
  const naturalH = Math.round((adImg.height / adImg.width) * W);
  return Math.min(MAX_AD_H, Math.max(DEFAULT_AD_H, naturalH));
}

// Stroke thickness (ad strip text only)
const MALAYALAM_BOLD_W = 0.012;

function fillTextBold(ctx, text, x, y, fontSize, extraWidth = 0) {
  const lineWidth = Math.max(0, fontSize * MALAYALAM_BOLD_W + extraWidth);
  ctx.save();
  if (lineWidth > 0.01) {
    ctx.lineJoin    = "round";
    ctx.miterLimit  = 2;
    ctx.lineWidth   = lineWidth;
    ctx.strokeStyle = ctx.fillStyle;
    ctx.strokeText(text, x, y);
  }
  ctx.fillText(text, x, y);
  ctx.restore();
}

// ═══════════════════════════════════════════════════════════════
// VIDEO FRAME EXTRACTION
// ═══════════════════════════════════════════════════════════════

function extractVideoFrame(videoPath, atSecond = 1) {
  return new Promise((resolve) => {
    if (!ffmpeg) {
      console.warn("[Video] fluent-ffmpeg not available — skipping frame extract");
      return resolve(null);
    }

    if (!fs.existsSync(videoPath)) {
      console.warn("[Video] File not found:", videoPath);
      return resolve(null);
    }

    try {
      const stat = fs.statSync(videoPath);
      if (stat.size === 0) {
        console.warn("[Video] File is zero bytes:", videoPath);
        return resolve(null);
      }
    } catch (e) {
      console.warn("[Video] Could not stat file:", videoPath, e.message);
      return resolve(null);
    }

    const tmpFile = path.join(os.tmpdir(), `ad_frame_${Date.now()}.png`);
    let settled = false;

    const finish = (value) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };

    const timer = setTimeout(() => {
      console.error("[Video] Frame extraction timed out:", videoPath);
      fs.unlink(tmpFile, () => {});
      finish(null);
    }, 15000);

    ffmpeg(videoPath)
      .on("error", (err) => {
        clearTimeout(timer);
        console.error("[Video] Frame extraction failed:", err.message);
        fs.unlink(tmpFile, () => {});
        finish(null);
      })
      .on("end", async () => {
        clearTimeout(timer);
        try {
          if (!fs.existsSync(tmpFile)) {
            console.error("[Video] Expected frame file was never written:", tmpFile);
            return finish(null);
          }
          const raw     = fs.readFileSync(tmpFile);
          const jpegBuf = toNodeBuffer(await sharp(raw).jpeg().toBuffer());
          fs.unlink(tmpFile, () => {});
          finish(jpegBuf);
        } catch (e) {
          console.error("[Video] Sharp conversion failed:", e.message);
          fs.unlink(tmpFile, () => {});
          finish(null);
        }
      })
      .screenshots({
        timestamps: [atSecond],
        filename:   path.basename(tmpFile),
        folder:     path.dirname(tmpFile),
        size:       `${W}x?`,
      });
  });
}

// ═══════════════════════════════════════════════════════════════
// AD STRIP  (same as the other poster file; drawn at yOffset = H → bottom)
// ═══════════════════════════════════════════════════════════════

function drawAdStrip(ctx, adImg, yOffset, adH) {

  ctx.fillStyle = "#000000";
  ctx.fillRect(0, yOffset, W, adH);

  if (adImg) {
    const scale = Math.max(W / adImg.width, adH / adImg.height);
    const drawW = adImg.width  * scale;
    const drawH = adImg.height * scale;
    const drawX = (W - drawW) / 2;
    const drawY = yOffset + (adH - drawH) / 2;

    ctx.save();
    ctx.beginPath();
    ctx.rect(0, yOffset, W, adH);
    ctx.clip();
    ctx.drawImage(adImg, drawX, drawY, drawW, drawH);
    ctx.restore();

    const lineGrad = ctx.createLinearGradient(0, 0, W, 0);
    lineGrad.addColorStop(0,   "rgba(255,180,0,0)");
    lineGrad.addColorStop(0.2, "rgba(255,180,0,0.8)");
    lineGrad.addColorStop(0.8, "rgba(255,180,0,0.8)");
    lineGrad.addColorStop(1,   "rgba(255,180,0,0)");
    ctx.fillStyle = lineGrad;
    ctx.fillRect(0, yOffset, W, 3);

    return;
  }

  const bg = ctx.createLinearGradient(0, yOffset, 0, yOffset + adH);
  bg.addColorStop(0, "#0d1b4b");
  bg.addColorStop(1, "#091230");
  ctx.fillStyle = bg;
  ctx.fillRect(0, yOffset, W, adH);

  const lineGrad = ctx.createLinearGradient(0, 0, W, 0);
  lineGrad.addColorStop(0,   "rgba(255,180,0,0)");
  lineGrad.addColorStop(0.2, "rgba(255,180,0,1)");
  lineGrad.addColorStop(0.8, "rgba(255,180,0,1)");
  lineGrad.addColorStop(1,   "rgba(255,180,0,0)");

  ctx.fillStyle = lineGrad;
  ctx.fillRect(0, yOffset, W, 3);

  ctx.save();
  ctx.globalAlpha = 0.06;
  ctx.fillStyle   = "#ffffff";
  for (let x = 40; x < W; x += 60) {
    for (let y = yOffset + 20; y < yOffset + adH - 20; y += 40) {
      ctx.beginPath();
      ctx.arc(x, y, 2, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.restore();

  ctx.save();
  ctx.font         = "bold 52px English";
  ctx.fillStyle    = "rgba(255,200,60,0.22)";
  ctx.textAlign    = "center";
  ctx.textBaseline = "middle";
  ctx.fillText("📢", W / 2, yOffset + adH / 2 - 8);
  ctx.restore();

  const line1    = "ADVERTISE WITH US";
  const line2    = "Send us a message";
  const LINE_GAP = 58;
  const midY     = yOffset + adH / 2;

  ctx.save();
  ctx.textAlign    = "center";
  ctx.textBaseline = "middle";
  ctx.shadowColor  = "rgba(0,0,0,0.8)";
  ctx.shadowBlur   = 14;

  ctx.font      = "42px Malayalam, English";
  ctx.fillStyle = "rgba(255,255,255,0.92)";
  fillTextBold(ctx, line1, W / 2, midY - LINE_GAP / 2, 42);

  const goldGrad = ctx.createLinearGradient(0, midY, 0, midY + 50);
  goldGrad.addColorStop(0, "#ffe566");
  goldGrad.addColorStop(1, "#ffaa00");

  ctx.font      = "44px Malayalam, English";
  ctx.fillStyle = goldGrad;
  fillTextBold(ctx, line2, W / 2, midY + LINE_GAP / 2, 44);

  ctx.restore();

  ctx.fillStyle = lineGrad;
  ctx.fillRect(0, yOffset + adH - 3, W, 3);
}

// ═══════════════════════════════════════════════════════════════
// PHOTO  –  top of the poster (under the banner), fades into white
// ═══════════════════════════════════════════════════════════════

// cover-fit; the focus point (0..1) of the photo is kept in view
function drawCover(ctx, img, x, y, w, h, focus = DEFAULT_FOCUS) {
  const scale = Math.max(w / img.width, h / img.height);
  const dw = img.width  * scale;
  const dh = img.height * scale;
  const dx = x + clamp(w / 2 - focus.x * dw, w - dw, 0);
  const dy = y + clamp(h / 2 - focus.y * dh, h - dh, 0);

  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, w, h);
  ctx.clip();
  ctx.drawImage(img, dx, dy, dw, dh);
  ctx.restore();
}

function drawPhoto(ctx, img, focus, top) {
  // photo runs from just under the banner down to where it has fully faded
  drawCover(ctx, img, 0, top, W, FADE_END - top, focus);

  // soft dark shade under the banner so the date stays readable
  const s = ctx.createLinearGradient(0, top, 0, top + 130);
  s.addColorStop(0, "rgba(0,0,0,0.38)");
  s.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = s;
  ctx.fillRect(0, top, W, 130);

  // smooth (eased) fade: clear at FADE_START → 100 % background at FADE_END
  const f = ctx.createLinearGradient(0, FADE_START, 0, FADE_END);
  f.addColorStop(0.00, `rgba(${BG_RGB},0)`);
  f.addColorStop(0.20, `rgba(${BG_RGB},0.10)`);
  f.addColorStop(0.40, `rgba(${BG_RGB},0.34)`);
  f.addColorStop(0.60, `rgba(${BG_RGB},0.66)`);
  f.addColorStop(0.80, `rgba(${BG_RGB},0.92)`);
  f.addColorStop(1.00, `rgba(${BG_RGB},1)`);
  ctx.fillStyle = f;
  ctx.fillRect(0, FADE_START, W, FADE_END - FADE_START + 2);
}

// ═══════════════════════════════════════════════════════════════
// TOP BANNER  –  "BIG | BREAKING"  (full poster width, edge to edge)  — KEPT
//   newsItem.showBanner    false → no banner
//   newsItem.bannerLeft    yellow word   (default "BIG")
//   newsItem.bannerRight   white word    (default "BREAKING")
//   newsItem.bannerHeight  px            (default 11 % of the poster height)
// ═══════════════════════════════════════════════════════════════

function drawBanner(ctx, newsItem, BH) {
  const left  = cleanText(newsItem.bannerLeft  ?? "BIG", true);
  const right = cleanText(newsItem.bannerRight ?? "BREAKING", true);
  if (!left && !right) return;

  const Y = 0;
  const both   = !!(left && right);
  const leftW  = both ? Math.round(W * 0.296) : (left ? W : 0);
  const rightX = leftW;
  const rightW = W - leftW;

  const size = Math.round(BH * 0.80);
  const w1 = left  ? textW(ctx, left,  size) : 1;
  const w2 = right ? textW(ctx, right, size) : 1;
  const sx1 = left  ? clamp(((both ? leftW  : W) * (both ? 0.72 : 0.90)) / w1, 0.85, 2.4) : 1;
  const sx2 = right ? clamp(((both ? rightW : W) * 0.90) / w2, 0.85, 2.4) : 1;

  ctx.save();

  // left box: near-black with a faint warm glow at the bottom
  if (leftW > 0) {
    const g = ctx.createLinearGradient(0, 0, leftW, 0);
    g.addColorStop(0, "#070707");
    g.addColorStop(1, "#2b1a0c");
    ctx.fillStyle = g;
    ctx.fillRect(0, Y, leftW, BH);
    const glow = ctx.createRadialGradient(leftW * 0.6, Y + BH, 4, leftW * 0.6, Y + BH, BH * 1.1);
    glow.addColorStop(0, "rgba(255,150,30,0.30)");
    glow.addColorStop(1, "rgba(255,150,30,0)");
    ctx.fillStyle = glow;
    ctx.fillRect(0, Y, leftW, BH);
  }

  // right box: red → orange
  if (rightW > 0) {
    const g = ctx.createLinearGradient(rightX, Y, W, Y + BH);
    g.addColorStop(0.0, "#f2262a");
    g.addColorStop(0.6, "#ff4a14");
    g.addColorStop(1.0, "#ff8a1a");
    ctx.fillStyle = g;
    ctx.fillRect(rightX, Y, rightW, BH);
    const sheen = ctx.createLinearGradient(0, Y, 0, Y + BH);
    sheen.addColorStop(0, "rgba(255,255,255,0.12)");
    sheen.addColorStop(0.5, "rgba(255,255,255,0)");
    ctx.fillStyle = sheen;
    ctx.fillRect(rightX, Y, rightW, BH);
  }

  // words
  ctx.textAlign    = "center";
  ctx.textBaseline = "alphabetic";
  ctx.lineJoin     = "round";
  ctx.font         = `${size}px ${FONT}`;
  const base = Y + BH / 2 + size * 0.34;
  const word = (t, cx, sx, color) => {
    ctx.save();
    ctx.translate(cx, base);
    ctx.scale(sx, 1);
    ctx.shadowColor   = "rgba(0,0,0,0.30)";
    ctx.shadowBlur    = 6;
    ctx.shadowOffsetY = 2;
    ctx.lineWidth     = Math.max(2, size * 0.05);
    ctx.strokeStyle   = color;
    ctx.fillStyle     = color;
    ctx.strokeText(t, 0, 0);
    ctx.fillText(t, 0, 0);
    ctx.restore();
  };
  if (left)  word(left,  both ? leftW / 2 : W / 2, sx1, "#ffd60a");
  if (right) word(right, both ? rightX + rightW / 2 : W / 2, sx2, WHITE);
  ctx.restore();
}

// ═══════════════════════════════════════════════════════════════
// DATE  –  small white text over the photo, top-left
//   newsItem.showDate false → hidden
//   newsItem.date           text (default: today, DD.MM.YYYY)
// ═══════════════════════════════════════════════════════════════

function drawDate(ctx, newsItem, top, hasPhoto) {
  if (newsItem.showDate === false) return;
  const text = String(newsItem.date || todayDate());

  ctx.save();
  ctx.textAlign    = "left";
  ctx.textBaseline = "alphabetic";
  ctx.font         = `34px ${FONT}`;
  if (hasPhoto) {
    ctx.shadowColor = "rgba(0,0,0,0.55)";
    ctx.shadowBlur  = 8;
    ctx.fillStyle   = WHITE;
  } else {
    ctx.fillStyle   = "#555555";
  }
  ctx.fillText(text, 34, top + 54);
  ctx.restore();
}

// ═══════════════════════════════════════════════════════════════
// TITLE
//
//   newsItem.title         headline text (auto wrapped into balanced lines)
//   newsItem.titleLines    force the lines. Each entry: string or {text, color}
//                          color: "red" | "black" | "white" | "yellow" | any css colour
//   newsItem.redLines      array of line indexes that are red (0-based) – overrides the default
//   newsItem.uppercase     upper-case everything (English posts)
//   newsItem.direction     { headLines, subLines } from the art director
//                          → headLines = big RED, subLines = smaller BLACK
//
//   Default: first half of the lines red (big), the rest black (smaller)
//     1 line → R     2 lines → R K     3 lines → R R K     4 lines → R R K K
// ═══════════════════════════════════════════════════════════════

function defaultRed(n) {
  const redCount = Math.max(1, Math.ceil(n / 2));
  return Array.from({ length: n }, (_, i) => i < redCount);
}

function buildSpec(newsItem) {
  const up = newsItem.uppercase === true;
  const c  = (s) => cleanText(s, up);

  let fixed = null;

  // 1) lines chosen by the art director
  const d = newsItem.direction;
  if (d && Array.isArray(d.headLines) && d.headLines.length) {
    fixed = [
      ...d.headLines.map((t) => ({ t: c(t), color: "red" })),
      ...(Array.isArray(d.subLines) ? d.subLines : []).map((t) => ({ t: c(t), color: "black" })),
    ].filter((l) => l.t);
  }

  // 2) lines forced by the caller
  if (!fixed && Array.isArray(newsItem.titleLines) && newsItem.titleLines.length) {
    fixed = newsItem.titleLines
      .map((x) => {
        if (typeof x === "string") return { t: c(x) };
        if (x && typeof x === "object") return { t: c(x.text), color: x.color };
        return { t: "" };
      })
      .filter((l) => l.t);
  }

  if (fixed && fixed.length) return { fixed: fixed.slice(0, MAX_LINES) };

  // 3) plain title: wrapped automatically
  const text = c(newsItem.title);
  if (!text) return null;
  return { words: wordsOf(text) };
}

// greedy wrap, then narrow the width as long as the line count stays the same
// → lines of nearly equal width
function wrapBalanced(ctx, words, size, maxW) {
  if (!words.length) return [];
  ctx.font = `${size}px ${FONT}`;
  const space = ctx.measureText(" ").width;
  const wlen  = words.map((w) => ctx.measureText(w).width);

  const greedy = (limit) => {
    const lines = [];
    let cur = [words[0]], w = wlen[0];
    for (let i = 1; i < words.length; i++) {
      if (w + space + wlen[i] > limit) {
        lines.push(cur.join(" "));
        cur = [words[i]];
        w = wlen[i];
      } else {
        cur.push(words[i]);
        w += space + wlen[i];
      }
    }
    lines.push(cur.join(" "));
    return lines;
  };

  let best = greedy(maxW);
  const n = best.length;
  if (n < 2) return best;

  let lo = maxW * 0.45, hi = maxW;
  for (let i = 0; i < 14; i++) {
    const mid = (lo + hi) / 2;
    const l = greedy(mid);
    if (l.length <= n) { best = l; hi = mid; } else { lo = mid; }
  }
  return best;
}

const isRed    = (color) => String(color || "").toLowerCase() === "red";
const isBlack  = (color) => String(color || "").toLowerCase() === "black";
const isWhite  = (color) => String(color || "").toLowerCase() === "white";
const isYellow = (color) => String(color || "").toLowerCase() === "yellow";
// smaller lines = everything that is not a big red/yellow headline line
const isSmall  = (color) => isBlack(color) || isWhite(color);

function assignColors(lines, redLines) {
  // explicit colours on any line → keep them, others default to red
  if (lines.some((l) => l.color)) {
    lines.forEach((l) => { if (!l.color) l.color = "red"; });
    return;
  }
  const flags = Array.isArray(redLines)
    ? lines.map((_, i) => redLines.includes(i))
    : defaultRed(lines.length);
  lines.forEach((l, i) => { l.color = flags[i] ? "red" : "black"; });
}

function layoutTitle(ctx, spec, availH, redLines) {
  let fallback = null;

  for (let S = SIZE_MAX; S >= TEXT_MIN; S -= 2) {
    const smallS = Math.max(20, Math.round(S * SMALL_SCALE));

    // auto text is wrapped at a size between the two so both kinds of line fit
    const lines = spec.fixed
      ? spec.fixed.map((l) => ({ ...l }))
      : wrapBalanced(ctx, spec.words, Math.round((S + smallS) / 2), TEXT_MAX_W).map((t) => ({ t }));

    assignColors(lines, redLines);

    let ok = lines.length <= MAX_LINES;
    let total = 0;
    for (const l of lines) {
      l.size = isSmall(l.color) ? smallS : S;
      l.lh   = Math.round(l.size * LINE_H);
      // the extra bold stroke widens each line a little → keep room for it
      if (textW(ctx, l.t, l.size) + l.size * BOLD_STROKE > TEXT_MAX_W + 1) ok = false;
      total += l.lh;
    }

    const layout = { lines, total, S };
    fallback = layout;
    if (ok && total <= availH) return layout;
  }
  return fallback || { lines: [], total: 0, S: TEXT_MIN };
}

// ── drawing ──────────────────────────────────────────────────

function fillFor(color) {
  if (isRed(color))    return RED;
  if (isBlack(color))  return BLACK;
  if (isWhite(color))  return WHITE;
  if (isYellow(color)) return YELLOW;
  return color;
}

function drawLine(ctx, ln, base) {
  ctx.font = `${ln.size}px ${FONT}`;
  const fill  = fillFor(ln.color);
  const black = isBlack(ln.color);

  // 1) light outline → clean edge where the text crosses the photo (thinner for black lines)
  ctx.save();
  ctx.lineWidth   = Math.max(3, ln.size * (black ? 0.05 : RIM_STROKE));
  ctx.strokeStyle = "rgba(255,255,255,0.95)";
  ctx.strokeText(ln.t, W / 2, base);
  ctx.restore();

  // 2) same-colour stroke → extra weight (black lines use the lower value)
  const w = ln.size * (black ? BLACK_STROKE : BOLD_STROKE);
  if (w > 0.5) {
    ctx.save();
    ctx.lineWidth   = w;
    ctx.strokeStyle = fill;
    ctx.strokeText(ln.t, W / 2, base);
    ctx.restore();
  }

  // 3) the fill itself
  ctx.fillStyle = fill;
  ctx.fillText(ln.t, W / 2, base);
}

function drawTitle(ctx, layout, top) {
  ctx.save();
  ctx.textAlign    = "center";
  ctx.textBaseline = "alphabetic";
  ctx.lineJoin     = "round";
  ctx.miterLimit   = 2;

  let y = top;
  for (const ln of layout.lines) {
    drawLine(ctx, ln, y + ln.lh / 2 + ln.size * 0.33);
    y += ln.lh;
  }
  ctx.restore();
}

// ═══════════════════════════════════════════════════════════════
// FOOTER  –  cyan bar at the bottom edge of the poster (rounded top corners)
//   newsItem.showFooter  false → no footer
//   newsItem.footerText  text in the bar (default brandName / credit / BRAND_NAME)
// ═══════════════════════════════════════════════════════════════

function drawFooter(ctx, newsItem, footerH) {
  if (!footerH) return;
  const text = String(newsItem.footerText || newsItem.brandName || newsItem.credit || BRAND_NAME || "").trim();

  ctx.save();
  ctx.textAlign    = "center";
  ctx.textBaseline = "alphabetic";

  let size = 40;
  const maxTextW = W * 0.86 - 90;
  let tw = textW(ctx, text, size);
  if (tw > maxTextW) { size = Math.max(20, Math.floor(size * maxTextW / tw)); tw = textW(ctx, text, size); }

  const barW = clamp(tw + 90, W * 0.52, W * 0.92);
  const barX = Math.round((W - barW) / 2);
  const barY = H - footerH;

  // keep the bar inside the poster area (the ad strip starts at y = H)
  ctx.beginPath();
  ctx.rect(0, 0, W, H);
  ctx.clip();

  // extends past the poster bottom so only the top corners look rounded
  const g = ctx.createLinearGradient(0, barY, 0, H);
  g.addColorStop(0, "#1cc6ff");
  g.addColorStop(1, "#0aaeea");
  ctx.fillStyle = g;
  rrect(ctx, barX, barY, barW, footerH + 40, 22);
  ctx.fill();

  if (text) {
    ctx.font      = `${size}px ${FONT}`;
    ctx.fillStyle = WHITE;
    ctx.fillText(text, W / 2, barY + footerH / 2 + size * 0.34 + 4);
  }
  ctx.restore();
}

// ═══════════════════════════════════════════════════════════════
// MAIN
//
//   newsItem options:
//     title / titleLines / redLines / uppercase / direction      (see TITLE)
//     image            news photo (url / path / data-URI / Buffer); images[0] also works
//     focus {x,y}      point of the photo that must stay visible (0..1)
//     showPhoto false  no photo (plain light poster with the caption only)
//     showBanner / bannerLeft / bannerRight / bannerHeight        (see TOP BANNER)
//     showDate / date                                             (see DATE)
//     showFooter / footerText                                     (see FOOTER)
//     adBannerUrl, adResourceType ("image" | "video")             (AD STRIP, BELOW the poster)
// ═══════════════════════════════════════════════════════════════

async function createNewsPoster(newsItem) {

  // ── Ad pipeline (same as the other poster file) ─────────────
  const hasAdUrl  = Boolean(newsItem.adBannerUrl);
  const isVideoAd = newsItem.adResourceType === "video";
  let   adImg     = null;
  let   actualAdH = DEFAULT_AD_H;
  let   liveAdVideoUrl = null;

  if (hasAdUrl && !isVideoAd) {
    try {
      console.log("[Ad] Loading image banner:", newsItem.adBannerUrl);
      const jpegBuf = await fetchAsJpegBuffer(newsItem.adBannerUrl);
      adImg         = await loadImage(jpegBuf);
      actualAdH     = computeAdHeight(adImg);
      console.log(`[Ad] Image banner loaded: ${adImg.width}x${adImg.height}px, strip: ${actualAdH}px`);
    } catch (err) {
      console.error("[Ad] Image banner load failed:", err.message);
    }
  }

  if (!adImg && hasAdUrl && isVideoAd) {
    let tmpVidPath = null;
    try {
      console.log("[Ad] Probing video banner dimensions:", newsItem.adBannerUrl);
      tmpVidPath     = path.join(os.tmpdir(), `ad_video_${Date.now()}.mp4`);
      const vidBuf   = await fetchBuffer(newsItem.adBannerUrl);
      fs.writeFileSync(tmpVidPath, vidBuf);

      const frameBuf = await extractVideoFrame(tmpVidPath, 1);
      if (frameBuf) {
        const probeImg = await loadImage(frameBuf);
        actualAdH      = computeAdHeight(probeImg);
        console.log(`[Ad] Video banner probed: ${probeImg.width}x${probeImg.height}px, strip: ${actualAdH}px`);
      } else {
        console.warn("[Ad] Video banner probe returned null — using default height");
      }
      liveAdVideoUrl = newsItem.adBannerUrl;
    } catch (err) {
      console.error("[Ad] Video banner probe failed:", err.message);
      liveAdVideoUrl = newsItem.adBannerUrl;
    } finally {
      if (tmpVidPath) {
        try { fs.unlinkSync(tmpVidPath); } catch { /* ignore */ }
      }
    }
  }

  if (!adImg && !liveAdVideoUrl) {
    console.log("[Ad] Using local video fallback (live composite):", FALLBACK_VIDEO_PATH);
    try {
      const frameBuf = await extractVideoFrame(FALLBACK_VIDEO_PATH, 1);
      if (frameBuf) {
        const probeImg = await loadImage(frameBuf);
        actualAdH      = computeAdHeight(probeImg);
        console.log(`[Ad] Local fallback probed: ${probeImg.width}x${probeImg.height}px, strip: ${actualAdH}px`);
      } else {
        console.warn("[Ad] Local fallback probe returned null — using default height");
        actualAdH = DEFAULT_AD_H;
      }
      liveAdVideoUrl = FALLBACK_VIDEO_PATH;
    } catch (err) {
      console.error("[Ad] Local fallback error:", err.message);
      actualAdH = DEFAULT_AD_H;
    }
  }

  // with a live video ad the strip is added later (video composite, ad at the BOTTOM) → canvas = poster only
  // with a static ad the strip is drawn here at the bottom → canvas = poster + strip
  const canvasH = liveAdVideoUrl ? H : H + actualAdH;
  console.log(`[Canvas] poster=${H}px  adStrip=${actualAdH}px (bottom)  liveVideoAd=${!!liveAdVideoUrl}  canvasH=${canvasH}px`);

  const canvas = createCanvas(W, canvasH);
  const ctx    = canvas.getContext("2d");

  // ── Poster ──────────────────────────────────────────────────

  // photo
  const src = (Array.isArray(newsItem.images) && newsItem.images.find(Boolean)) || newsItem.image || null;
  let photo = null;
  if (newsItem.showPhoto !== false && src) photo = await loadPhoto(src);
  const hasPhoto = !!photo;

  const f = newsItem.focus || (newsItem.direction && newsItem.direction.focus) || DEFAULT_FOCUS;
  const focus = {
    x: clamp(Number(f.x) || DEFAULT_FOCUS.x, 0, 1),
    y: clamp(Number(f.y) || DEFAULT_FOCUS.y, 0, 1),
  };

  // banner height (0 = no banner)
  const bannerH   = newsItem.showBanner === false ? 0 : (Number(newsItem.bannerHeight) || BANNER_H);
  const footerH   = newsItem.showFooter === false ? 0 : FOOTER_H;
  const footerTop = H - footerH;

  // 1. light background (poster area only)
  ctx.fillStyle = BG;
  ctx.fillRect(0, 0, W, H);

  // 2. photo under the banner, fading into the background
  if (hasPhoto) drawPhoto(ctx, photo, focus, bannerH);

  // 3. banner + date
  if (bannerH) drawBanner(ctx, newsItem, bannerH);
  drawDate(ctx, newsItem, bannerH, hasPhoto);

  // 4. title – HUGE bold red lines, lighter black lines, down to the footer
  const spec = buildSpec(newsItem);
  if (spec) {
    const areaTop    = hasPhoto ? Math.max(TITLE_TOP, bannerH + 40) : bannerH + 60;
    const areaBottom = footerTop - TITLE_BOTTOM_GAP;
    const availH     = Math.max(200, areaBottom - areaTop);
    const layout     = layoutTitle(ctx, spec, availH, newsItem.redLines);
    const top        = areaTop + Math.max(0, Math.round((availH - layout.total) / 2));
    drawTitle(ctx, layout, top);
  }

  // 5. footer bar
  drawFooter(ctx, newsItem, footerH);

  // ── Reset ───────────────────────────────────────────────────
  ctx.textAlign    = "left";
  ctx.textBaseline = "alphabetic";

  // ── Ad strip (static, BELOW the poster) ─────────────────────
  if (!liveAdVideoUrl) {
    drawAdStrip(ctx, adImg, H, actualAdH);
  }

  const buffer = await canvasToBuffer(canvas, "image/png");
  return { type: "image", buffer, liveAdVideoUrl, adH: actualAdH, adPosition: "bottom" };
}

module.exports = { createNewsPoster, toNodeBuffer, loadPhoto };
