//mydesignnew  –  "FLASH KERALAM" style poster  (title on top, FULL photo below)
//   black top with small date + WHITE lead-in lines + BIG YELLOW headline lines
//   the news photo is shown COMPLETE (never cropped) right under the title,
//   a blurred copy of the same photo fills the spare space around it
//   light-blue rounded footer tab
//   + AD STRIP below the poster (image / video banner / local fallback video)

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
const FONT_FILE = path.join(__dirname, "../fonts/AnekMalayalam_SemiCondensed-Bold.ttf");
if (fs.existsSync(FONT_FILE)) {
  GlobalFonts.registerFromPath(FONT_FILE, "Malayalam");
  GlobalFonts.registerFromPath(FONT_FILE, "English");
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
// POSTER SIZE
// ═══════════════════════════════════════════════════════════════
const W = 1080;
const H = 1412;

// Ad strip (sits BELOW the poster)
const DEFAULT_AD_H = 180;
const MAX_AD_H     = 320;

// ═══════════════════════════════════════════════════════════════
// DESIGN  –  title on top, FULL photo below
//
//   ┌──────────────────────────────┐
//   │ 08.11.2026                   │  date
//   │   white lead-in line 1       │  ┐ first meaningful part
//   │   white lead-in line 2       │  ┘ (cause / setup)
//   │   YELLOW BIG line 3          │  ┐ second meaningful part
//   │   YELLOW BIG line 4          │  ┘ (main outcome)
//   │ ┌──────────────────────────┐ │
//   │ │   WHOLE PHOTO (no crop)  │ │  blurred copy fills the spare space
//   │ └──────────────────────────┘ │
//   │     ▕ light-blue tab ▏       │
//   ├──────────────────────────────┤
//   │        AD STRIP              │
//   └──────────────────────────────┘
// ═══════════════════════════════════════════════════════════════

const BG_HEX = "#050505";
const BG_RGB = "5,5,5";
const WHITE  = "#ffffff";
const YELLOW = "#ffd400";
const RED    = "#e4000f";
const BLACK  = "#111111";

// Photo fit:  "contain" = the WHOLE photo is shown (default)
//             "cover"   = old look: photo fills the lower part and is cropped
const PHOTO_FIT = String(process.env.PHOTO_FIT || "contain").toLowerCase();

// "cover" mode only (photo at the bottom, black fades out downwards)
const FADE_START    = Math.round(H * 0.36);
const FADE_END      = Math.round(H * 0.60);
const DEFAULT_FOCUS = { x: 0.5, y: 0.35 };

// "contain" mode
const PHOTO_GAP       = 8;     // space between the title and the photo
const PHOTO_FEATHER_T = 40;    // soft top edge of the photo (px)
const PHOTO_FEATHER_B = 30;    // soft bottom edge of the photo (px)

// Title area (top)
const TITLE_TOP        = Math.round(H * 0.085);   // below the date
const TITLE_BOTTOM     = Math.round(H * 0.52);    // with a photo: title ends here at the latest
const TITLE_BOTTOM_NOPHOTO = Math.round(H * 0.85);
const TEXT_MAX_W  = Math.round(W * 0.95);
const SIZE_MAX    = 140;                      // yellow (big) lines
const TEXT_MIN    = 30;
const SMALL_SCALE = 0.72;                     // white lead lines = yellow size × this
const LINE_H      = 1.10;
const MAX_LINES   = 7;
const BOLD_STROKE = 0.020;                    // extra weight = size × this

// Local split (used when Gemini gives no direction): the white part gets about
// this share of the words, cut at the best punctuation boundary near it
const LEAD_SHARE = 0.55;

// Footer tab
const FOOTER_H = Math.round(H * 0.049);

const BRAND_NAME = process.env.BRAND_NAME || "FLASH KERALAM";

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
//   loadPhotoSet → { img, blur }   img = the photo, blur = darkened blurred copy
//   loadPhoto    → img only        (kept for other files that import it)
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

async function loadPhotoSet(src) {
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

    const img = await loadImage(buf);

    // blurred + darkened copy (background around the full photo)
    let blur = null;
    try {
      const blurBuf = await sharp(buf, { failOn: "none" })
        .resize({ width: 400 })
        .blur(14)
        .modulate({ brightness: 0.55 })
        .jpeg({ quality: 80 })
        .toBuffer();
      blur = await loadImage(blurBuf);
    } catch (e) {
      console.warn("[Poster] blurred background skipped:", e.message);
    }

    return { img, blur };
  } catch (e1) {
    try {
      return { img: await loadImage(src), blur: null };   // last resort
    } catch (e2) {
      console.warn("[Poster] photo failed:", e1.message, "|", e2.message);
      return null;
    }
  }
}

async function loadPhoto(src) {
  const set = await loadPhotoSet(src);
  return set ? set.img : null;
}

// ═══════════════════════════════════════════════════════════════
// AD STRIP  –  height + text helpers
// ═══════════════════════════════════════════════════════════════

function computeAdHeight(adImg) {
  if (!adImg) return DEFAULT_AD_H;
  const naturalH = Math.round((adImg.height / adImg.width) * W);
  return Math.min(MAX_AD_H, Math.max(DEFAULT_AD_H, naturalH));
}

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
// AD STRIP  (unchanged)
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
// PHOTO
// ═══════════════════════════════════════════════════════════════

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

// gentle shade behind the footer tab
function drawFooterShade(ctx, footerTop) {
  const b = ctx.createLinearGradient(0, footerTop - 160, 0, H);
  b.addColorStop(0, "rgba(0,0,0,0)");
  b.addColorStop(1, "rgba(0,0,0,0.45)");
  ctx.fillStyle = b;
  ctx.fillRect(0, footerTop - 160, W, H - footerTop + 160);
}

// ── "contain": the WHOLE photo, nothing is cropped ────────────
//   boxTop     = where the photo area starts (just under the title)
//   footerTop  = the photo never goes below this line
function drawPhotoContain(ctx, set, boxTop, footerTop) {
  const img    = set.img;
  const availH = Math.max(120, footerTop - boxTop);

  // 1. blurred, darkened copy of the photo fills the whole lower part
  if (set.blur) {
    drawCover(ctx, set.blur, 0, boxTop, W, H - boxTop, { x: 0.5, y: 0.5 });
  } else {
    ctx.fillStyle = "#0b0b0b";
    ctx.fillRect(0, boxTop, W, H - boxTop);
  }

  // blurred part fades in from the black top
  const tf = ctx.createLinearGradient(0, boxTop, 0, boxTop + 140);
  tf.addColorStop(0, `rgba(${BG_RGB},1)`);
  tf.addColorStop(1, `rgba(${BG_RGB},0)`);
  ctx.fillStyle = tf;
  ctx.fillRect(0, boxTop, W, 140);

  // 2. the full photo, fitted inside W × availH (no crop)
  const scale = Math.min(W / img.width, availH / img.height);
  const dw = Math.max(1, Math.round(img.width  * scale));
  const dh = Math.max(1, Math.round(img.height * scale));
  const dx = Math.round((W - dw) / 2);
  const dy = Math.round(boxTop + (availH - dh) * 0.3);

  const off  = createCanvas(dw, dh);
  const octx = off.getContext("2d");
  octx.drawImage(img, 0, 0, dw, dh);

  // soft top / bottom edges
  octx.globalCompositeOperation = "destination-in";
  const fT = Math.min(PHOTO_FEATHER_T, dh * 0.10) / dh;
  const fB = Math.min(PHOTO_FEATHER_B, dh * 0.08) / dh;
  const v = octx.createLinearGradient(0, 0, 0, dh);
  v.addColorStop(0,      "rgba(0,0,0,0)");
  v.addColorStop(fT,     "rgba(0,0,0,1)");
  v.addColorStop(1 - fB, "rgba(0,0,0,1)");
  v.addColorStop(1,      "rgba(0,0,0,0)");
  octx.fillStyle = v;
  octx.fillRect(0, 0, dw, dh);

  // soft side edges when the photo is narrower than the poster (portrait photos)
  if (dw < W - 4) {
    const fS = Math.min(48, dw * 0.08) / dw;
    const hg = octx.createLinearGradient(0, 0, dw, 0);
    hg.addColorStop(0,      "rgba(0,0,0,0)");
    hg.addColorStop(fS,     "rgba(0,0,0,1)");
    hg.addColorStop(1 - fS, "rgba(0,0,0,1)");
    hg.addColorStop(1,      "rgba(0,0,0,0)");
    octx.fillStyle = hg;
    octx.fillRect(0, 0, dw, dh);
  }

  ctx.drawImage(off, dx, dy);

  drawFooterShade(ctx, footerTop);
}

// ── "cover": photo fills the lower part (cropped), black fades out downwards ──
function drawPhotoCover(ctx, img, focus, footerTop) {
  drawCover(ctx, img, 0, FADE_START, W, H - FADE_START, focus);

  const f = ctx.createLinearGradient(0, FADE_START, 0, FADE_END);
  f.addColorStop(0.00, `rgba(${BG_RGB},1)`);
  f.addColorStop(0.20, `rgba(${BG_RGB},0.94)`);
  f.addColorStop(0.40, `rgba(${BG_RGB},0.72)`);
  f.addColorStop(0.60, `rgba(${BG_RGB},0.40)`);
  f.addColorStop(0.80, `rgba(${BG_RGB},0.14)`);
  f.addColorStop(1.00, `rgba(${BG_RGB},0)`);
  ctx.fillStyle = f;
  ctx.fillRect(0, FADE_START - 1, W, FADE_END - FADE_START + 2);

  drawFooterShade(ctx, footerTop);
}

// ═══════════════════════════════════════════════════════════════
// DATE  –  small white text, top-left
//   newsItem.showDate false → hidden
//   newsItem.date           text (default: today, DD.MM.YYYY)
// ═══════════════════════════════════════════════════════════════

function drawDate(ctx, newsItem) {
  if (newsItem.showDate === false) return;
  const text = String(newsItem.date || todayDate());

  ctx.save();
  ctx.textAlign    = "left";
  ctx.textBaseline = "alphabetic";
  ctx.font         = `32px ${FONT}`;
  ctx.fillStyle    = "rgba(255,255,255,0.85)";
  ctx.fillText(text, 40, 62);
  ctx.restore();
}

// ═══════════════════════════════════════════════════════════════
// TITLE
//
//   The title is split into TWO MEANINGFUL PARTS, read top → bottom:
//     WHITE (small, top)  = lead-in clause  (cause / setup / first sentence)
//     YELLOW (BIG, below) = main outcome    (punchline of the story)
//
//   Where the split comes from (first match wins):
//     1. newsItem.direction   { leadLines (or subLines), headLines } from the art director
//                             → leadLines = white lines, headLines = yellow lines
//     2. newsItem.titleLines  forced lines. Each entry: string or {text, color}
//     3. a "|" in the title   "white part | yellow part"
//     4. punctuation          the title is cut after a ; : . ! ? (or a comma) near
//                             the middle, so both parts read as full clauses
//     5. otherwise            wrapped automatically; first half of the lines white
//
//   newsItem.uppercase    upper-case everything (English posts)
// ═══════════════════════════════════════════════════════════════

const STRONG_END = /[;:.!?…]["”’')\]]*$/;
const WEAK_END   = /,["”’')\]]*$/;

// Cut the words after a punctuation mark near LEAD_SHARE. Returns
// { lead:[words], head:[words] } or null when there is no good boundary.
function splitByPunctuation(words) {
  const n = words.length;
  if (n < 5) return null;

  let best = null;
  for (let i = 1; i <= n - 3; i++) {                 // words[0..i] = white part
    const leftN  = i + 1;
    const rightN = n - leftN;
    if (leftN < 2 || rightN < 2) continue;

    const w = words[i];
    const penalty = STRONG_END.test(w) ? 0 : WEAK_END.test(w) ? 0.07 : null;
    if (penalty === null) continue;

    const dist  = Math.abs(leftN / n - LEAD_SHARE);
    if (dist > 0.30) continue;

    const score = dist + penalty;
    if (!best || score < best.score) best = { score, at: leftN };
  }
  if (!best) return null;
  return { lead: words.slice(0, best.at), head: words.slice(best.at) };
}

function buildSpec(newsItem) {
  const up = newsItem.uppercase === true;
  const c  = (s) => cleanText(s, up);

  let fixed = null;

  // 1) lines chosen by the art director  (white lead-in first, then yellow headline)
  const d = newsItem.direction;
  if (d && Array.isArray(d.headLines) && d.headLines.length) {
    const lead = Array.isArray(d.leadLines) ? d.leadLines : (Array.isArray(d.subLines) ? d.subLines : []);
    fixed = [
      ...lead.map((t) => ({ t: c(t), color: "white" })),
      ...d.headLines.map((t) => ({ t: c(t), color: "yellow" })),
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

  const raw = String(newsItem.title ?? "");

  // 3) "white part | yellow part"
  if (raw.includes("|")) {
    const cut  = raw.indexOf("|");
    const lead = wordsOf(c(raw.slice(0, cut)));
    const head = wordsOf(c(raw.slice(cut + 1).replace(/\|/g, " ")));
    if (head.length) return { parts: { lead: lead.length ? lead : [], head } };
    if (lead.length) return { parts: { lead: [], head: lead } };
    return null;
  }

  const text = c(raw);
  if (!text) return null;
  const words = wordsOf(text);

  // 4) cut at a punctuation boundary → two meaningful clauses
  const split = splitByPunctuation(words);
  if (split) return { parts: split };

  // 5) plain title: wrapped automatically
  return { words };
}

// greedy wrap, then narrow the width while the line count stays the same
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

const isWhite = (color) => String(color || "").toLowerCase() === "white";
const isBlack = (color) => String(color || "").toLowerCase() === "black";
// small lines = white / black lead lines; everything else is a big headline line
const isSmall = (color) => isWhite(color) || isBlack(color);

function assignColors(lines) {
  // explicit colours on any line → keep them, others default to yellow
  if (lines.some((l) => l.color)) {
    lines.forEach((l) => { if (!l.color) l.color = "yellow"; });
    return;
  }
  const whiteCount = Math.floor(lines.length / 2);
  lines.forEach((l, i) => { l.color = i < whiteCount ? "white" : "yellow"; });
}

function layoutTitle(ctx, spec, availH) {
  let fallback = null;

  for (let S = SIZE_MAX; S >= TEXT_MIN; S -= 2) {
    const smallS = Math.max(20, Math.round(S * SMALL_SCALE));

    let lines;
    if (spec.fixed) {
      lines = spec.fixed.map((l) => ({ ...l }));
    } else if (spec.parts) {
      // each part is wrapped at ITS OWN size, so both blocks fill the width
      const leadLines = spec.parts.lead.length
        ? wrapBalanced(ctx, spec.parts.lead, smallS, TEXT_MAX_W) : [];
      const headLines = wrapBalanced(ctx, spec.parts.head, S, TEXT_MAX_W);
      lines = [
        ...leadLines.map((t) => ({ t, color: "white" })),
        ...headLines.map((t) => ({ t, color: "yellow" })),
      ];
    } else {
      lines = wrapBalanced(ctx, spec.words, Math.round((S + smallS) / 2), TEXT_MAX_W).map((t) => ({ t }));
    }

    assignColors(lines);

    let ok = lines.length <= MAX_LINES;
    let total = 0;
    for (const l of lines) {
      l.size = isSmall(l.color) ? smallS : S;
      l.lh   = Math.round(l.size * LINE_H);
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
  const c = String(color || "").toLowerCase();
  if (c === "red")    return RED;
  if (c === "black")  return BLACK;
  if (c === "white")  return WHITE;
  if (c === "yellow") return YELLOW;
  return color;
}

function drawLine(ctx, ln, base) {
  ctx.font = `${ln.size}px ${FONT}`;
  const fill = fillFor(ln.color);

  ctx.save();
  // soft dark shadow so text stays readable
  ctx.shadowColor   = "rgba(0,0,0,0.55)";
  ctx.shadowBlur    = 8;
  ctx.shadowOffsetY = 2;

  // extra weight (same-colour stroke)
  const w = ln.size * BOLD_STROKE;
  if (w > 0.5) {
    ctx.lineWidth   = w;
    ctx.strokeStyle = fill;
    ctx.strokeText(ln.t, W / 2, base);
  }

  ctx.fillStyle = fill;
  ctx.fillText(ln.t, W / 2, base);
  ctx.restore();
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
// FOOTER  –  light-blue tab at the bottom edge (rounded top corners)
//   newsItem.showFooter  false → no footer
//   newsItem.footerText  text in the tab (default brandName / credit / BRAND_NAME)
// ═══════════════════════════════════════════════════════════════

function drawFooter(ctx, newsItem, footerH) {
  if (!footerH) return;
  const text = String(newsItem.footerText || newsItem.brandName || newsItem.credit || BRAND_NAME || "").trim();

  ctx.save();
  ctx.textAlign    = "center";
  ctx.textBaseline = "alphabetic";

  let size = 34;
  const maxTextW = W * 0.80 - 80;
  let tw = textW(ctx, text, size);
  if (tw > maxTextW) { size = Math.max(18, Math.floor(size * maxTextW / tw)); tw = textW(ctx, text, size); }

  const barW = clamp(Math.max(tw + 120, W * 0.65), W * 0.50, W * 0.92);
  const barX = Math.round((W - barW) / 2);
  const barY = H - footerH;

  // keep the tab inside the poster area (the ad strip starts at y = H)
  ctx.beginPath();
  ctx.rect(0, 0, W, H);
  ctx.clip();

  // extends past the poster bottom so only the top corners look rounded
  const g = ctx.createLinearGradient(0, barY, 0, H);
  g.addColorStop(0, "#3db4f7");
  g.addColorStop(1, "#1f98e8");
  ctx.fillStyle = g;
  rrect(ctx, barX, barY, barW, footerH + 40, 24);
  ctx.fill();

  if (text) {
    ctx.font      = `${size}px ${FONT}`;
    ctx.fillStyle = WHITE;
    ctx.fillText(text, W / 2, barY + footerH / 2 + size * 0.34 + 2);
  }
  ctx.restore();
}

// ═══════════════════════════════════════════════════════════════
// MAIN
//
//   newsItem options:
//     title / titleLines / uppercase / direction      (see TITLE)
//     image            news photo (url / path / data-URI / Buffer); images[0] also works
//     photoFit         "contain" (default) = whole photo, never cropped
//                      "cover"             = photo fills the lower part (cropped, uses focus)
//     focus {x,y}      only for photoFit "cover": point that must stay visible (0..1)
//     showPhoto false  no photo (plain black poster with the caption only)
//     showDate / date                                 (see DATE)
//     showFooter / footerText                         (see FOOTER)
//     adBannerUrl, adResourceType ("image" | "video") (AD STRIP, below the poster)
// ═══════════════════════════════════════════════════════════════

async function createNewsPoster(newsItem) {

  // ── Ad pipeline ─────────────────────────────────────────────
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

  const canvasH = liveAdVideoUrl ? H : H + actualAdH;
  console.log(`[Canvas] poster=${H}px  adStrip=${actualAdH}px  liveVideoAd=${!!liveAdVideoUrl}  canvasH=${canvasH}px`);

  const canvas = createCanvas(W, canvasH);
  const ctx    = canvas.getContext("2d");

  // ── Poster ──────────────────────────────────────────────────

  // photo
  const src = (Array.isArray(newsItem.images) && newsItem.images.find(Boolean)) || newsItem.image || null;
  let photoSet = null;
  if (newsItem.showPhoto !== false && src) photoSet = await loadPhotoSet(src);
  const hasPhoto = !!photoSet;

  const fit = String(newsItem.photoFit || PHOTO_FIT).toLowerCase() === "cover" ? "cover" : "contain";

  const f = newsItem.focus || (newsItem.direction && newsItem.direction.focus) || DEFAULT_FOCUS;
  const focus = {
    x: clamp(Number(f.x) || DEFAULT_FOCUS.x, 0, 1),
    y: clamp(Number(f.y) || DEFAULT_FOCUS.y, 0, 1),
  };

  const footerH   = newsItem.showFooter === false ? 0 : FOOTER_H;
  const footerTop = H - footerH;

  // 1. black background (poster area only)
  ctx.fillStyle = BG_HEX;
  ctx.fillRect(0, 0, W, H);

  // 2. title layout first – in "contain" mode the photo sits right under the title
  const spec = buildSpec(newsItem);
  let layout   = null;
  let titleTop = TITLE_TOP;
  if (spec) {
    const areaTop    = hasPhoto ? TITLE_TOP : Math.round(H * 0.15);
    const areaBottom = hasPhoto ? TITLE_BOTTOM : TITLE_BOTTOM_NOPHOTO;
    const availH     = Math.max(200, areaBottom - areaTop);
    layout           = layoutTitle(ctx, spec, availH);
    const slack      = Math.max(0, Math.round((availH - layout.total) / 2));
    // "contain": title sits near the top so the photo gets the room; otherwise centred
    titleTop = areaTop + (hasPhoto && fit === "contain" ? Math.min(slack, 20) : slack);
  }
  const titleBottom = layout ? titleTop + layout.total : TITLE_TOP;

  // 3. photo
  if (hasPhoto) {
    if (fit === "contain") {
      const boxTop = clamp(titleBottom + PHOTO_GAP, TITLE_TOP, Math.round(H * 0.75));
      drawPhotoContain(ctx, photoSet, boxTop, footerTop);
    } else {
      drawPhotoCover(ctx, photoSet.img, focus, footerTop);
    }
  }

  // 4. date + title on top
  drawDate(ctx, newsItem);
  if (layout) drawTitle(ctx, layout, titleTop);

  // 5. footer tab
  drawFooter(ctx, newsItem, footerH);

  // ── Reset ───────────────────────────────────────────────────
  ctx.textAlign    = "left";
  ctx.textBaseline = "alphabetic";

  // ── Ad strip (static, below the poster) ─────────────────────
  if (!liveAdVideoUrl) {
    drawAdStrip(ctx, adImg, H, actualAdH);
  }

  const buffer = await canvasToBuffer(canvas, "image/png");
  return { type: "image", buffer, liveAdVideoUrl, adH: actualAdH };
}

module.exports = { createNewsPoster, toNodeBuffer, loadPhoto };
