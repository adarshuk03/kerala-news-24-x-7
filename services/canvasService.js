const { createCanvas, GlobalFonts, loadImage } = require("@napi-rs/canvas");
const path = require("path");
const fs   = require("fs");

// ── Font: ONLY AnekMalayalam_SemiCondensed-Bold.ttf ───────────
// Put the file in  server/fonts/AnekMalayalam_SemiCondensed-Bold.ttf
const FONT_FILE = path.join(__dirname, "../fonts/AnekMalayalam_SemiCondensed-Bold.ttf");
if (fs.existsSync(FONT_FILE)) {
  GlobalFonts.registerFromPath(FONT_FILE, "Malayalam");
  console.log("[Fonts] using", path.basename(FONT_FILE));
} else {
  console.error("❌ AnekMalayalam_SemiCondensed-Bold.ttf not found in server/fonts");
}
const FONT = "Malayalam, sans-serif";

// Optional channel logo (PNG with transparency). Put it in server/assets/logo.png
const LOGO_FILE = path.join(__dirname, "../assets/logo.png");

// ═══════════════════════════════════════════════════════════════
// POSTER SIZE  (taller than 4:5 → more room for the photos)
//   1080 × 1620 = 2:3.  Make it taller still by raising H (e.g. 1700).
// ═══════════════════════════════════════════════════════════════
const W = 1080;
const H = 1620;

// ═══════════════════════════════════════════════════════════════
// DESIGN  –  "Split"   (copy of the 4BLAZE reference)
//
//   ┌───────────────┬──────────────┐
//   │  PHOTO 1      │   PHOTO 2    │  top band      (2 photos side by side)
//   │ ░░░░░░░░░░ fade to black ░░░░│
//   │   white  line 1              │
//   │   white  line 2              │  title – centred, black background
//   │   YELLOW line 3  (bigger)    │
//   │   white  line 4              │
//   │ ░░░░░░░░░░ fade from black ░░│
//   │  PHOTO 3      │   PHOTO 4    │  bottom band   (2 photos side by side)
//   │          [ LOGO ]            │  small logo, bottom centre
//   └───────────────┴──────────────┘
// ═══════════════════════════════════════════════════════════════

const BG      = "#000000";
const WHITE   = "#ffffff";
const YELLOW  = "#ffd60a";
const CRIMSON = "#e0152b";

// Photo bands
const TOP_H        = Math.round(H * 0.38);    // bottom edge of the top band
const BOTTOM_Y     = Math.round(H * 0.645);   // top edge of the bottom band
const TOP_SPLIT    = 0.478;                   // left photo width share, top band
const BOTTOM_SPLIT = 0.5;                     // left photo width share, bottom band
const GAP          = 6;                       // gap between two photos
const FADE_TOP     = 80;                      // black fade at the bottom of the top band
const FADE_BOTTOM  = 100;                     // black fade at the top of the bottom band
const FOCUS_TOP    = { x: 0.5, y: 0.30 };
const FOCUS_BOTTOM = { x: 0.5, y: 0.40 };
// when ONE news photo is used for both bands: top shows its upper part, bottom its lower part
const SAME_FOCUS_TOP    = { x: 0.5, y: 0.22 };
const SAME_FOCUS_BOTTOM = { x: 0.5, y: 0.78 };

// Title
const TEXT_MAX_W   = Math.round(W * 0.98);
const SIZE_MAX     = 160;
const TEXT_MIN     = 30;
const SMALL_SCALE  = 0.84;    // small lines (1st, 3rd, 5th…) = big line size × 0.84; big lines are 2nd, 4th, 6th…
const LINE_H       = 1.18;
const MAX_LINES    = 6;
const TEXT_PAD_TOP = 40;      // title area starts this much above the bottom of the top band
const TEXT_PAD_BOT = 30;      // …and ends this much below the top of the bottom band

const BRAND_NAME = process.env.BRAND_NAME || "KERALA NEWS 24X7";

// ═══════════════════════════════════════════════════════════════
// HELPERS
// ═══════════════════════════════════════════════════════════════

function toNodeBuffer(data) {
  if (Buffer.isBuffer(data))       return data;
  if (data instanceof ArrayBuffer) return Buffer.from(data);
  if (ArrayBuffer.isView(data))    return Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  throw new TypeError(`toNodeBuffer: unsupported type ${Object.prototype.toString.call(data)}`);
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

function setSpacing(ctx, px) {
  try { ctx.letterSpacing = `${px}px`; } catch { /* older canvas builds */ }
}

function cleanText(s, upper) {
  const t = String(s ?? "").replace(/\*\*/g, "").replace(/\s+/g, " ").trim();
  return upper ? t.toUpperCase() : t;
}

const wordsOf = (s) => String(s).split(" ").filter(Boolean);

// ═══════════════════════════════════════════════════════════════
// PHOTO LOADING  (robust: any format, redirects, bad headers)
//   url / file path / data-URI / Buffer  →  normalised JPEG  →  canvas image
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
      const sharp = require("sharp");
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

// loads a list, keeps focus points aligned with the photos that really loaded
async function loadList(sources, focuses, defFocus) {
  const out = await Promise.all(
    sources.map(async (s, i) => {
      const img = await loadPhoto(s);
      if (!img) return null;
      const f = (focuses && focuses[i]) || defFocus;
      return {
        img,
        focus: {
          x: clamp(Number(f.x) || defFocus.x, 0, 1),
          y: clamp(Number(f.y) || defFocus.y, 0, 1),
        },
      };
    })
  );
  return out.filter(Boolean);
}

// ═══════════════════════════════════════════════════════════════
// PHOTO BANDS
// ═══════════════════════════════════════════════════════════════

// cover-fit; the focus point (0..1) of the photo is kept in view
function drawCover(ctx, item, x, y, w, h) {
  const { img, focus } = item;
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

// 1 photo = full width · 2 photos = side by side · 3 photos = 1 left + 2 stacked right
function drawBand(ctx, items, y, h, leftFrac) {
  if (!items.length) return;
  if (items.length === 1) {
    drawCover(ctx, items[0], 0, y, W, h);
    return;
  }
  const lw = Math.round((W - GAP) * leftFrac);
  const rx = lw + GAP;
  const rw = W - rx;
  if (items.length === 2) {
    drawCover(ctx, items[0], 0,  y, lw, h);
    drawCover(ctx, items[1], rx, y, rw, h);
  } else {
    const hh = Math.floor((h - GAP) / 2);
    drawCover(ctx, items[0], 0,  y,            lw, h);
    drawCover(ctx, items[1], rx, y,            rw, hh);
    drawCover(ctx, items[2], rx, y + hh + GAP, rw, h - hh - GAP);
  }
}

// black gradient strip: a0 at y0, a1 at y1
function fadeStrip(ctx, y0, y1, a0, a1) {
  const g = ctx.createLinearGradient(0, y0, 0, y1);
  g.addColorStop(0,    `rgba(0,0,0,${a0})`);
  g.addColorStop(0.5,  `rgba(0,0,0,${(a0 + a1) / 2})`);
  g.addColorStop(1,    `rgba(0,0,0,${a1})`);
  ctx.fillStyle = g;
  ctx.fillRect(0, Math.min(y0, y1), W, Math.abs(y1 - y0));
}

// ═══════════════════════════════════════════════════════════════
// TITLE
//
//   newsItem.title        headline text (auto wrapped, balanced)
//   newsItem.titleLines   force the lines. Each entry: string or {text, color}
//                         color: "white" | "yellow" | any css colour
//   newsItem.yellowLine   index of the yellow line (default: second from last)
//   newsItem.uppercase    upper-case everything (English posts)
//   newsItem.direction    { headLines, subLines } from the art director – joined into lines
//
//   Look: sizes alternate  small / BIG / small / BIG …  (centred, soft black shadow)
//         colours: white lines + one yellow line (yellowLine index, default second from last)
// ═══════════════════════════════════════════════════════════════

function buildSpec(newsItem) {
  const up = newsItem.uppercase === true;
  const c  = (s) => cleanText(s, up);

  // 1) lines chosen by the art director
  const d = newsItem.direction;
  if (d && Array.isArray(d.headLines) && d.headLines.length) {
    const lines = [...d.headLines, ...(Array.isArray(d.subLines) ? d.subLines : [])]
      .map((t) => ({ t: c(t) }))
      .filter((l) => l.t)
      .slice(0, MAX_LINES);
    if (lines.length) return { fixed: lines };
  }

  // 2) lines forced by the caller
  if (Array.isArray(newsItem.titleLines) && newsItem.titleLines.length) {
    const lines = newsItem.titleLines
      .map((x) => {
        if (typeof x === "string") return { t: c(x) };
        if (x && typeof x === "object") return { t: c(x.text), color: x.color };
        return { t: "" };
      })
      .filter((l) => l.t)
      .slice(0, MAX_LINES);
    if (lines.length) return { fixed: lines };
  }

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

const textW = (ctx, t, size) => {
  ctx.font = `${size}px ${FONT}`;
  return ctx.measureText(t).width;
};

// which line is yellow?  explicit colours win; otherwise one line (second from last)
function pickColors(lines, yellowLine) {
  const hasColor = lines.some((l) => l.color);
  if (hasColor) {
    lines.forEach((l) => { if (!l.color) l.color = "white"; });
    return;
  }
  const n = lines.length;
  let yi = Number.isInteger(yellowLine) ? yellowLine : (n >= 3 ? n - 2 : 0);
  yi = clamp(yi, 0, n - 1);
  lines.forEach((l, i) => { l.color = i === yi ? "yellow" : "white"; });
}

function layoutTitle(ctx, spec, availH, yellowLine) {
  let fallback = null;

  for (let S = SIZE_MAX; S >= TEXT_MIN; S -= 2) {
    const lines = spec.fixed
      ? spec.fixed.map((l) => ({ ...l }))
      : wrapBalanced(ctx, spec.words, S, TEXT_MAX_W).map((t) => ({ t }));

    pickColors(lines, yellowLine);

    // alternating sizes: line 1 small, line 2 big, line 3 small, line 4 big …
    let ok = lines.length <= MAX_LINES;
    let total = 0;
    lines.forEach((l, i) => {
      const big = i % 2 === 1;
      l.size = big ? S : Math.round(S * SMALL_SCALE);
      l.lh   = Math.round(l.size * LINE_H);
      if (textW(ctx, l.t, l.size) > TEXT_MAX_W + 1) ok = false;
      total += l.lh;
    });

    const layout = { lines, total, S };
    fallback = layout;
    if (ok && total <= availH) return layout;
  }
  return fallback || { lines: [], total: 0, S: TEXT_MIN };
}

// ── drawing ──────────────────────────────────────────────────

function fillFor(color) {
  const k = String(color || "white").toLowerCase();
  if (k === "yellow") return YELLOW;
  if (k === "white")  return WHITE;
  return color;
}

function drawLine(ctx, ln, base) {
  ctx.font = `${ln.size}px ${FONT}`;
  const fill = fillFor(ln.color);

  // soft drop shadow + a little extra weight from a thin same-colour stroke
  ctx.save();
  ctx.shadowColor   = "rgba(0,0,0,0.75)";
  ctx.shadowBlur    = Math.round(ln.size * 0.14);
  ctx.shadowOffsetY = Math.round(ln.size * 0.04);
  ctx.lineWidth     = Math.max(1.2, ln.size * 0.02);
  ctx.strokeStyle   = fill;
  ctx.strokeText(ln.t, W / 2, base);
  ctx.restore();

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
// LOGO  –  small channel mark, bottom centre (over the bottom photos)
//   newsItem.logo       image (url / path / data-URI / Buffer); default server/assets/logo.png
//   newsItem.showLogo   false → no logo
//   newsItem.logoPos    { x, y }  centre as fraction of the poster (default 0.47 / 0.93)
//   newsItem.logoWidth  px width of an image logo (default 190)
//   without an image → a small badge with the channel name is drawn
// ═══════════════════════════════════════════════════════════════

async function drawLogo(ctx, newsItem) {
  if (newsItem.showLogo === false) return;

  const pos = newsItem.logoPos || {};
  const cx  = W * clamp(Number(pos.x) || 0.47, 0, 1);
  const cy  = H * clamp(Number(pos.y) || 0.93, 0, 1);

  // image logo
  let src = newsItem.logo || null;
  if (!src && fs.existsSync(LOGO_FILE)) src = LOGO_FILE;
  if (src) {
    const img = await loadPhoto(src);
    if (img) {
      const lw = Number(newsItem.logoWidth) || 190;
      const lh = Math.round(lw * img.height / img.width);
      ctx.save();
      ctx.shadowColor = "rgba(0,0,0,0.6)";
      ctx.shadowBlur  = 10;
      ctx.drawImage(img, Math.round(cx - lw / 2), Math.round(cy - lh / 2), lw, lh);
      ctx.restore();
      return;
    }
  }

  // text badge
  const name = String(newsItem.brandName || newsItem.credit || BRAND_NAME || "").trim();
  if (!name) return;

  ctx.save();
  ctx.font = `26px ${FONT}`;
  setSpacing(ctx, 1.5);
  const tw = ctx.measureText(name).width;
  const w = Math.round(tw + 44), h = 46;
  const x = Math.round(cx - w / 2), y = Math.round(cy - h / 2);

  ctx.shadowColor = "rgba(0,0,0,0.6)";
  ctx.shadowBlur  = 12;
  rrect(ctx, x, y, w, h, 8);
  ctx.fillStyle = "rgba(10,10,14,0.88)";
  ctx.fill();
  ctx.shadowColor = "transparent";

  ctx.lineWidth   = 1.4;
  ctx.strokeStyle = "rgba(255,255,255,0.75)";
  ctx.stroke();

  // red strip under the name
  ctx.fillStyle = CRIMSON;
  ctx.fillRect(x + 14, y + h - 9, w - 28, 4);

  ctx.textAlign    = "center";
  ctx.textBaseline = "alphabetic";
  ctx.fillStyle    = WHITE;
  ctx.fillText(name, cx, y + 28);
  setSpacing(ctx, 0);
  ctx.restore();
}

// ═══════════════════════════════════════════════════════════════
// TOP BANNER  –  "BIG | BREAKING"  (full poster width, edge to edge)
//   newsItem.showBanner    false → no banner
//   newsItem.bannerLeft    yellow word   (default "BIG")
//   newsItem.bannerRight   white word    (default "BREAKING")
//   newsItem.bannerY       top offset px (default 0)
//   newsItem.bannerHeight  px            (default 150)
// ═══════════════════════════════════════════════════════════════

function drawBanner(ctx, newsItem) {
  if (newsItem.showBanner === false) return;
  const left  = cleanText(newsItem.bannerLeft  ?? "BIG", true);
  const right = cleanText(newsItem.bannerRight ?? "BREAKING", true);
  if (!left && !right) return;

  const BH = Number(newsItem.bannerHeight) || 150;
  const Y  = Number.isFinite(Number(newsItem.bannerY)) ? Number(newsItem.bannerY) : 0;

  const both   = !!(left && right);
  const leftW  = both ? Math.round(W * 0.296) : (left ? W : 0);   // dark box ≈ 30 % of the width
  const rightX = leftW;
  const rightW = W - leftW;

  // tall letters; each word is then stretched sideways to fill its box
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
// MAIN
//
//   newsItem options:
//     title / titleLines / yellowLine / uppercase / direction   (see TITLE)
//     images        1–4 photos, distributed automatically:
//                     1 → the SAME photo top and bottom (upper part / lower part)
//                         (sameImage: false → top only)
//                     2 → 1 top, 1 bottom
//                     3 → 2 top, 1 bottom
//                     4 → 2 top, 2 bottom
//     image         single photo (same as images: [image])
//     topImages     force the photos of the top band    (1–3)
//     bottomImages  force the photos of the bottom band (1–3)
//     focuses       [{x,y}, …] focus point per photo, order: top photos then bottom photos
//     showPhoto false  no photos (black poster with title only)
//     showBanner / bannerLeft / bannerRight / bannerY            (see TOP BANNER)
//     logo / showLogo / logoPos / logoWidth / brandName     (see LOGO)
// ═══════════════════════════════════════════════════════════════

async function createNewsPoster(newsItem) {
  const canvas = createCanvas(W, H);
  const ctx    = canvas.getContext("2d");

  // ── which photo goes where ──
  const all = [];
  if (Array.isArray(newsItem.images)) all.push(...newsItem.images.filter(Boolean));
  if (!all.length && newsItem.image) all.push(newsItem.image);

  let topSrc = [], botSrc = [];
  if (newsItem.showPhoto !== false) {
    if (newsItem.topImages || newsItem.bottomImages) {
      topSrc = (newsItem.topImages    || []).filter(Boolean).slice(0, 3);
      botSrc = (newsItem.bottomImages || []).filter(Boolean).slice(0, 3);
    } else if (all.length === 1) {
      topSrc = all.slice(0, 1);
      if (newsItem.sameImage !== false) botSrc = all.slice(0, 1);   // same photo up and down
    } else if (all.length === 2) {
      topSrc = [all[0]];
      botSrc = [all[1]];
    } else if (all.length === 3) {
      topSrc = all.slice(0, 2);
      botSrc = all.slice(2, 3);
    } else if (all.length >= 4) {
      topSrc = all.slice(0, 2);
      botSrc = all.slice(2, 4);
    }
  }

  const fAll = Array.isArray(newsItem.focuses) ? newsItem.focuses : [];
  let topIt, botIt;
  if (topSrc.length === 1 && botSrc.length === 1 && topSrc[0] === botSrc[0]) {
    // one photo used twice: load once, show upper part on top and lower part at the bottom
    const one = await loadList(topSrc, [], SAME_FOCUS_TOP);
    const mk = (f, def) => ({
      img: one.length ? one[0].img : null,
      focus: { x: clamp(Number(f && f.x) || def.x, 0, 1), y: clamp(Number(f && f.y) || def.y, 0, 1) },
    });
    topIt = one.length ? [mk(fAll[0], SAME_FOCUS_TOP)]    : [];
    botIt = one.length ? [mk(fAll[1], SAME_FOCUS_BOTTOM)] : [];
  } else {
    topIt = await loadList(topSrc, fAll.slice(0, topSrc.length), FOCUS_TOP);
    botIt = await loadList(botSrc, fAll.slice(topSrc.length), FOCUS_BOTTOM);
  }

  const hasTop = topIt.length > 0;
  const hasBot = botIt.length > 0;

  // ── 1. black background ──
  ctx.fillStyle = BG;
  ctx.fillRect(0, 0, W, H);

  // ── 2. photo bands ──
  if (hasTop) {
    drawBand(ctx, topIt, 0, TOP_H, TOP_SPLIT);
    fadeStrip(ctx, TOP_H - FADE_TOP, TOP_H + 1, 0, 1);          // fade into black
  }
  if (hasBot) {
    drawBand(ctx, botIt, BOTTOM_Y, H - BOTTOM_Y, BOTTOM_SPLIT);
    fadeStrip(ctx, BOTTOM_Y - 1, BOTTOM_Y + FADE_BOTTOM, 1, 0); // fade out of black
  }

  // ── 3. title – centred between the two bands ──
  const spec = buildSpec(newsItem);
  if (spec) {
    const areaTop    = hasTop ? TOP_H - TEXT_PAD_TOP : 120;
    const areaBottom = hasBot ? BOTTOM_Y + TEXT_PAD_BOT : H - 60;
    const availH     = Math.max(200, areaBottom - areaTop);
    const layout     = layoutTitle(ctx, spec, availH, newsItem.yellowLine);
    const top        = areaTop + Math.max(0, Math.round((availH - layout.total) / 2));
    drawTitle(ctx, layout, top);
  }

  // ── 4. top banner + logo ──
  drawBanner(ctx, newsItem);
  await drawLogo(ctx, newsItem);

  ctx.textAlign    = "left";
  ctx.textBaseline = "alphabetic";

  const buffer = await canvasToBuffer(canvas, "image/png");
  return { type: "image", buffer, liveAdVideoUrl: null, adH: 0 };
}

module.exports = { createNewsPoster, toNodeBuffer, loadPhoto };
