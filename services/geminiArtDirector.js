// ═══════════════════════════════════════════════════════════════
// GEMINI TYPESETTER  (geminiArtDirector.js)
//
// The title is NEVER rewritten or shortened. Every word stays exactly as written.
//
// For the "Flash Keralam" news poster (black top with the title, photo below)
// Gemini decides:
//
//   1. LAYOUT  where the title splits into two MEANINGFUL parts, read top → bottom:
//                WHITE part (top)    = lead-in clause (cause / setup / first sentence)
//                YELLOW part (below) = the BIG headline (main outcome / punchline)
//              and where each part breaks into lines.
//   2. FOCUS   the point of the photo that must stay visible when cropped.
//
// SAFETY: Gemini answers with NUMBERS ONLY (word counts per line).
// The text is always rebuilt from your own title words, so nothing Gemini
// types can ever reach the poster. If the numbers are invalid (or Gemini is
// unavailable) the poster uses its own safe local logic.
//
// getDirection() returns null on ANY problem. It never throws.
//
// USE:
//   const direction = await getDirection(newsItem);
//   const poster    = await createNewsPoster({ ...newsItem, direction });
//
// RESULT:
//   { leadLines:[...white], headLines:[...yellow], subLines:[...white (alias)],
//     leadText, headText, subText, focus:{x,y}, rewritten:true }
//
// ENV:
//   GEMINI_API_KEY            one key, or several separated by commas
//   GEMINI_DIRECTOR_ENABLED   "false" switches Gemini off completely
//   GEMINI_DIRECTOR_LAYOUT    "false" = Gemini may not choose the white/yellow split
//   GEMINI_DIRECTOR_MODELS    default "gemini-3.5-flash-lite,gemini-3.1-flash-lite,gemini-2.5-flash,gemini-3.8-flash"
//   GEMINI_DIRECTOR_TIMEOUT_MS  per request, default 30000
//   GEMINI_DIRECTOR_TOTAL_MS    all models together, default 75000
//   GEMINI_DIRECTOR_SEND_IMAGE  "false" = text only (no photo focus)
// ═══════════════════════════════════════════════════════════════

const crypto = require("crypto");
const fs     = require("fs");
try { require("dotenv").config(); } catch { /* dotenv optional here */ }

const API_BASE = "https://generativelanguage.googleapis.com/v1beta/models";

// Layout limits (they only shape line breaks; the words never change).
const LEAD_MAX_LINES = 3;   // white block (top)
const HEAD_MAX_LINES = 4;   // yellow block (below)
const LINE_MAX_WORDS = 4;
const LINE_MAX_CHARS = 30;  // a multi-word line longer than this is rejected
const TOTAL_BUDGET_MS = Number(process.env.GEMINI_DIRECTOR_TOTAL_MS) || 75000;

// ── Config helpers ───────────────────────────────────────────
function getKeys() {
  return (process.env.GEMINI_API_KEY || "")
    .split(",")
    .map((k) => k.trim())
    .filter((k) => k && !/PASTE_YOUR_KEY/i.test(k));
}

function getModels() {
  const list = (process.env.GEMINI_DIRECTOR_MODELS ||
    "gemini-3.5-flash-lite,gemini-3.1-flash-lite,gemini-2.5-flash,gemini-3.8-flash")
    .split(",").map((m) => m.trim()).filter(Boolean);
  return list.length ? list : ["gemini-3.5-flash-lite"];
}

function isEnabled() {
  return process.env.GEMINI_DIRECTOR_ENABLED !== "false" && getKeys().length > 0;
}

// ── Cool-downs: stop hammering a key/model that is rate-limited ──
const cooldownUntil = new Map(); // "key|model" -> epoch ms
const deadModels    = new Map(); // model -> epoch ms (404 / unsupported)

function pairAvailable(key, model) {
  const now = Date.now();
  return (cooldownUntil.get(`${key}|${model}`) || 0) <= now &&
         (deadModels.get(model) || 0) <= now;
}

function parseRetryMs(errBody, headers) {
  try {
    for (const d of errBody?.error?.details || []) {
      if (d.retryDelay) {
        const s = parseFloat(String(d.retryDelay).replace("s", ""));
        if (!Number.isNaN(s)) return Math.ceil(s * 1000);
      }
    }
  } catch { /* ignore */ }
  const ra = headers?.get?.("retry-after");
  if (ra && !Number.isNaN(Number(ra))) return Number(ra) * 1000;
  return null;
}

function isRateLimit(status, body) {
  const msg = String(body?.error?.message || "").toLowerCase();
  const st  = String(body?.error?.status  || "");
  return status === 429 || st === "RESOURCE_EXHAUSTED" ||
         msg.includes("quota") || msg.includes("rate limit");
}

// Pause / skip a key or model after an error
function noteError(e, key, model) {
  if (e.rateLimited) {
    // Short per-minute limit → wait what Google says; otherwise assume daily quota
    const wait = e.retryMs && e.retryMs <= 10 * 60 * 1000 ? e.retryMs + 1000 : 30 * 60 * 1000;
    cooldownUntil.set(`${key}|${model}`, Date.now() + wait);
    console.warn(`[Director] Rate limit on ${model} — paused ${Math.round(wait / 1000)}s`);
  } else if (e.status === 500 || e.status === 502 || e.status === 503 || e.status === 504) {
    // Google is overloaded (not a key problem): pause this model briefly, try the next
    cooldownUntil.set(`${key}|${model}`, Date.now() + 20 * 1000);
    console.warn(`[Director] ${model} overloaded (${e.status}) — trying next model`);
  } else if (e.status === 404 || e.status === 400) {
    // Model not available / request shape not supported → skip this model for a while
    deadModels.set(model, Date.now() + 10 * 60 * 1000);
    console.warn(`[Director] ${model} unavailable: ${e.message}`);
  } else {
    console.warn(`[Director] ${model} failed: ${e.message} — trying next model`);
  }
}

// ── Small result cache (same title + photo + mode = same direction) ──
const CACHE_MAX = 300;
const cache = new Map();

function cacheGet(k) { return cache.get(k) || null; }
function cacheSet(k, v) {
  if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value);
  cache.set(k, v);
}

// ── Input helpers ────────────────────────────────────────────
function getTitleText(newsItem) {
  if (Array.isArray(newsItem.titleLines) && newsItem.titleLines.length) {
    return newsItem.titleLines
      .map((l) => (typeof l === "string" ? l : l?.text))
      .filter(Boolean).join(" ").replace(/\s+/g, " ").trim();
  }
  return String(newsItem.title || "").replace(/\s+/g, " ").trim();
}

// True when the caller supplies the lower text themselves
function hasExplicitSub(newsItem) {
  const s = newsItem.subtitle || newsItem.subTitleLines;
  return Array.isArray(s) ? s.some(Boolean) : Boolean(s && String(s).trim());
}

// May Gemini choose the white/yellow split + line breaks?
// Not when the caller already decided (subtitle, fixed titleLines, "|" in the title).
function layoutAllowed(newsItem) {
  if (process.env.GEMINI_DIRECTOR_LAYOUT === "false") return false;
  if (newsItem.aiRewrite === false || newsItem.autoTiers === false) return false;
  if (hasExplicitSub(newsItem)) return false;
  if (Array.isArray(newsItem.titleLines) && newsItem.titleLines.length) return false;
  if (String(newsItem.title || "").includes("|")) return false;
  return true;
}

async function loadImageBuffer(image) {
  if (Buffer.isBuffer(image)) return image;
  if (typeof image !== "string") throw new Error("unsupported image input");
  if (image.startsWith("data:")) {
    return Buffer.from(image.slice(image.indexOf(",") + 1), "base64");
  }
  if (/^https?:\/\//i.test(image)) {
    const res = await fetch(image, {
      redirect: "follow",
      signal:   AbortSignal.timeout(10000),
      headers:  { "User-Agent": "Mozilla/5.0 (compatible; NewsPoster/1.0)" },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status} fetching news image`);
    return Buffer.from(await res.arrayBuffer());
  }
  return fs.readFileSync(String(image).replace(/^file:\/\//i, ""));
}

// Small JPEG for the model (cheap + fast)
async function prepareImage(image) {
  const sharp = require("sharp");
  const raw = await loadImageBuffer(image);
  return sharp(raw, { failOn: "none" })
    .rotate()
    .resize({ width: 640, height: 640, fit: "inside", withoutEnlargement: true })
    .jpeg({ quality: 78 })
    .toBuffer();
}

// ── Prompt + schema ──────────────────────────────────────────
// modes = { layout:boolean, focus:boolean }
function buildPrompt({ title, titleTokens, photoRatio, modes }) {
  const numbered = titleTokens.map((w, i) => `${i + 1}. ${w}`).join("\n");
  const total = titleTokens.length;

  const lines = [
    "You are the TYPESETTER of a Malayalam (Kerala) news channel's social-media posters.",
    "You do NOT write or edit news and you never output any title words. You only answer with NUMBERS that say how the given words are split and broken into lines.",
  ];

  if (modes.layout) {
    lines.push(
      "Poster layout: a black news poster with the photo in the lower half. The headline sits at the top, centred, in two blocks that are read from top to bottom:",
      "   1. WHITE block (TOP) = the LEAD-IN: the first, smaller part of the title (the setup, the cause, the claim, the first sentence). 1 to 3 lines.",
      "   2. YELLOW block (BELOW) = the BIG HEADLINE: the key outcome, the punchline or the main result of the story, which the viewer must notice first. 2 to 4 lines, with larger letters.",
      "The title is read straight through from the first white word to the last yellow word, so both blocks together must read as ONE title in the original order.",
      "IMPORTANT: each line is centred and scaled to fit the poster width. Malayalam words are long, so a white line holds 2 to 4 words and a yellow line 1 to 3 words (at most 30 characters per line)."
    );
  }

  lines.push(
    "",
    "STORY TITLE:",
    title,
    "",
    `THE TITLE AS ${total} NUMBERED WORDS (in order):`,
    numbered,
    "",
    "Do:"
  );

  let n = 1;

  if (modes.layout) {
    lines.push(
      `${n++}. SPLIT THE TITLE BY MEANING into two consecutive parts:`,
      "   - WHITE part = the FIRST words of the list: the lead-in (cause, setup, first clause or first sentence).",
      "   - YELLOW part = ALL the remaining words: the main outcome / punchline that the story is about. It is usually 35% to 55% of the words and has at least 2 words.",
      "   - BOTH parts must be MEANINGFUL on their own: each is a complete clause or sentence, never a dangling fragment (do not leave a verb without its subject or a connector word at the end).",
      "   - Cut exactly where the first thought is FINISHED and the next thought STARTS. Typical boundaries: after a ; or : or . or ? or !, after a comma that closes a full clause, at the end of a quotation, or where a verb phrase closes and a new subject or result begins.",
      "   - Decide by MEANING only. Do NOT cut by length. Never cut inside a name, a number, a quotation, or between a noun and the word that describes it.",
      "   - Only if the title is very short (5 words or fewer) or truly ONE indivisible thought, put ALL words in the YELLOW part and leave the WHITE part empty.",
      `${n++}. BREAK each part into LINES:`,
      "   - WHITE part: 1 or 2 lines (3 at most for a very long title). YELLOW part: 2 or 3 lines (4 at most for a very long title). The WHOLE poster should have 6 lines or fewer.",
      `   - 1 to ${LINE_MAX_WORDS} words per line. Aim for lines of about 14 to 28 characters, and make all lines of a block about EQUAL in width.`,
      "   - Break at natural phrase boundaries (a noun with its describing word, a verb with its object, an opening quote mark with the word it belongs to). Never end a line on a lone connector word. Keep a number with the word it counts (for example \"1000 രൂപ\" stays together).",
      "HOW TO ANSWER the layout (NUMBERS ONLY, never words):",
      "   - leadLineWordCounts = for each WHITE line from top to bottom, how many words it contains (empty list if there is no white part).",
      "   - headLineWordCounts = for each YELLOW line from top to bottom, how many words it contains.",
      `   - ALL numbers together must add up to exactly ${total}, because every word is used once, in order: the white lines take words 1, 2, 3 ... first and the yellow lines take the words after them.`,
      "   - Example for a 9-word title: leadLineWordCounts [3,2], headLineWordCounts [2,2]  (3+2+2+2 = 9)."
    );
  }

  if (modes.focus) {
    lines.push(
      `${n++}. focusX / focusY: where the main subject of the attached photo is (face, person, vehicle, key object), as fractions of the photo from the top-left corner (0 to 1). The photo fills the lower part of the poster as a block of about ${photoRatio}:1 (width:height) and is cropped to that shape. Pick the point that must stay clearly visible; faces should be kept. If the subject is centred, use 0.5 and 0.5.`
    );
  }

  lines.push("", "Return only the JSON object.");
  return lines.join("\n");
}

function buildSchema(modes) {
  const properties = {};
  const required = [];

  if (modes.focus) {
    properties.focusX = { type: "number" };
    properties.focusY = { type: "number" };
    required.push("focusX", "focusY");
  }
  if (modes.layout) {
    properties.leadLineWordCounts = { type: "array", items: { type: "integer" } };
    properties.headLineWordCounts = { type: "array", items: { type: "integer" } };
    required.push("leadLineWordCounts", "headLineWordCounts");
  }
  return { type: "object", properties, required };
}

// ── One request ──────────────────────────────────────────────
async function callGemini(key, model, prompt, imgBuf, schema, timeoutOverride) {
  const timeoutMs = timeoutOverride || Number(process.env.GEMINI_DIRECTOR_TIMEOUT_MS) || 30000;

  const parts = [{ text: prompt }];
  if (imgBuf) {
    parts.push({ inline_data: { mime_type: "image/jpeg", data: imgBuf.toString("base64") } });
  }

  const generationConfig = {
    temperature: 0.2, // typesetting needs accuracy, not creativity
    // Gemini 3.x models always think and thinking counts as output, so give them room
    maxOutputTokens: /gemini-2\.5/.test(model) ? 2000 : 4000,
    responseMimeType: "application/json",
    responseSchema: schema,
  };
  // 2.5 models "think" by default; this is a small task, so switch it off
  if (/gemini-2\.5/.test(model)) generationConfig.thinkingConfig = { thinkingBudget: 0 };

  const res = await fetch(`${API_BASE}/${model}:generateContent`, {
    method:  "POST",
    headers: { "Content-Type": "application/json", "x-goog-api-key": key },
    body:    JSON.stringify({ contents: [{ role: "user", parts }], generationConfig }),
    signal:  AbortSignal.timeout(timeoutMs),
  });

  let json = null;
  try { json = await res.json(); } catch { /* non-JSON body */ }

  if (!res.ok) {
    const err = new Error(`Gemini HTTP ${res.status}: ${json?.error?.message || res.statusText}`);
    err.status      = res.status;
    err.rateLimited = isRateLimit(res.status, json);
    err.retryMs     = parseRetryMs(json, res.headers);
    throw err;
  }

  const text = (json?.candidates?.[0]?.content?.parts || [])
    .map((p) => p.text || "").join("").trim();
  if (!text) {
    const reason = json?.promptFeedback?.blockReason || json?.candidates?.[0]?.finishReason || "empty response";
    throw new Error(`Gemini returned no text (${reason})`);
  }
  return text;
}

// ═══════════════════════════════════════════════════════════════
// VALIDATION  (the title must come back word for word)
// ═══════════════════════════════════════════════════════════════

const clamp01  = (n) => Math.min(1, Math.max(0, n));
const tokensOf = (text) => String(text).split(/\s+/).filter(Boolean);

// A number must never be cut by a line break
const badNumberCut = (line) => /\d,$/.test(line) || /^,\d/.test(line);

// The model answers with word COUNTS per line. The lines are cut from the
// ORIGINAL title words, so no word can ever change. Returns
// {leadLines, headLines} or null.
//   lead = WHITE lines (first words, top)   head = YELLOW lines (remaining words)
function rebuildFromCounts(leadC, headC, titleTokens) {
  if (!Array.isArray(leadC) || !Array.isArray(headC)) return null;
  const toInts = (arr) => arr.map((n) => Math.round(Number(n)));
  const lead = toInts(leadC);
  const head = toInts(headC);
  if (!head.length) return null;
  if (lead.length > LEAD_MAX_LINES || head.length > HEAD_MAX_LINES) return null;

  const all = [...lead, ...head];
  if (all.some((c) => !Number.isFinite(c) || c < 1 || c > LINE_MAX_WORDS)) return null;
  if (all.reduce((a, b) => a + b, 0) !== titleTokens.length) return null;

  let pos = 0;
  const rebuilt = all.map((c) => {
    const line = titleTokens.slice(pos, pos + c).join(" ");
    pos += c;
    return line;
  });

  if (rebuilt.some(badNumberCut)) return null;
  if (rebuilt.some((l) => tokensOf(l).length > 1 && Array.from(l).length > LINE_MAX_CHARS)) return null;

  const leadLines = rebuilt.slice(0, lead.length);
  const headLines = rebuilt.slice(lead.length);

  if (leadLines.length) {
    const leadWords = leadLines.join(" ").split(" ").length;
    const headWords = headLines.join(" ").split(" ").length;
    if (leadWords < 2 || headWords < 2) return null;
  }
  return { leadLines, headLines };
}

function sanitize(raw, titleTokens, modes) {
  let obj;
  try {
    obj = JSON.parse(String(raw).replace(/```json|```/gi, "").trim());
  } catch {
    return null;
  }
  if (!obj || typeof obj !== "object") return null;

  const out = {};

  if (modes.focus) {
    const fx = Number(obj.focusX), fy = Number(obj.focusY);
    if (Number.isFinite(fx) && Number.isFinite(fy)) {
      out.focus = { x: clamp01(fx), y: clamp01(fy) };
    }
  }

  if (modes.layout) {
    const r = rebuildFromCounts(obj.leadLineWordCounts, obj.headLineWordCounts, titleTokens);
    if (r) {
      out.leadLines = r.leadLines;
      out.headLines = r.headLines;
    }
  }

  return Object.keys(out).length ? out : null;
}

// Does this plan contain everything that was asked for?
function isComplete(p, modes) {
  if (!p) return false;
  if (modes.layout && !p.headLines) return false;
  return true;
}

// ═══════════════════════════════════════════════════════════════
// MAIN
// ═══════════════════════════════════════════════════════════════

/**
 * Ask Gemini how to typeset the title (white lead-in / yellow headline split,
 * line breaks, photo focus). The title words are never changed.
 *
 * @param {object} newsItem  same object that goes to createNewsPoster
 * @param {object} [opts]
 * @param {string}  [opts.photoRatio="1.2"]  shape of the photo block (width:height)
 * @param {boolean} [opts.layout]     false = do not ask for the white/yellow split
 *                                    (default: allowed unless the item/env forbids it)
 * @param {boolean} [opts.focus=true]       false = do not ask for the photo focus
 * @param {boolean} [opts.sendImage=true]   false = never send the photo
 * @param {number}  [opts.totalMs]    time budget for all models together
 * @param {number}  [opts.timeoutMs]  time limit for one request
 * @returns {Promise<null | {
 *   focus?: {x:number, y:number},
 *   leadLines?: string[], headLines?: string[], subLines?: string[]|null,
 *   leadText?: string, headText?: string, subText?: string, rewritten?: boolean,
 * }>}
 */
async function getDirection(newsItem, opts = {}) {
  try {
    if (!isEnabled() || newsItem.aiDirector === false) return null;

    const photoRatio = opts.photoRatio || "1.2";
    const title = getTitleText(newsItem);
    if (!title) return null;

    const titleTokens = tokensOf(title);

    const wantLayout = opts.layout === false ? false : layoutAllowed(newsItem);
    const wantFocus  = opts.focus !== false;

    // Photo (optional, used for the crop focus)
    let imgBuf = null;
    if (wantFocus && opts.sendImage !== false &&
        process.env.GEMINI_DIRECTOR_SEND_IMAGE !== "false" && newsItem.image) {
      try {
        imgBuf = await prepareImage(newsItem.image);
      } catch (e) {
        console.warn("[Director] Photo not sent (focus stays centred):", e.message);
      }
    }

    const modes = { layout: wantLayout, focus: !!imgBuf };

    // Nothing to ask for
    if (!modes.layout && !modes.focus) return null;

    const totalBudget = Number(opts.totalMs) || TOTAL_BUDGET_MS;

    // "v16-flash-split" = prompt version. Change it to redo cached titles.
    const modeKey  = `${modes.layout ? "L" : "-"}${modes.focus ? "F" : "-"}`;
    const cacheKey = crypto.createHash("sha1")
      .update("v16-flash-split|").update(title).update("|").update(modeKey)
      .update("|").update(imgBuf ? crypto.createHash("sha1").update(imgBuf).digest("hex") : "no-img")
      .digest("hex");

    let plan = cacheGet(cacheKey);
    if (!plan) {
      const prompt = buildPrompt({ title, titleTokens, photoRatio, modes });
      const schema = buildSchema(modes);
      const keys   = getKeys();
      const models = getModels();

      let best = null; // usable partial answer (e.g. photo focus only)
      const startedAt = Date.now();

      outer:
      for (const model of models) {
        for (const key of keys) {
          if (!pairAvailable(key, model)) continue;
          if (Date.now() - startedAt > totalBudget) break outer;
          try {
            // up to 2 tries per model: the 2nd try tells the model what went wrong
            let p = null;
            for (let attempt = 0; attempt < 2 && !isComplete(p, modes); attempt++) {
              if (attempt > 0 && Date.now() - startedAt > totalBudget) break;
              const retryNote =
                `\n\nYour previous answer was rejected. Check: all numbers must be whole numbers; ` +
                `each line holds 1 to ${LINE_MAX_WORDS} words; the white part has at most ${LEAD_MAX_LINES} lines and the yellow part at most ${HEAD_MAX_LINES}; ` +
                `the white lines must hold at least 2 words and the yellow lines at least 2 words (or the white list must be empty); ` +
                `ALL line word counts (white + yellow) must add up to exactly ${titleTokens.length}.`;
              const pr = attempt === 0 ? prompt : prompt + retryNote;
              const text = await callGemini(key, model, pr, imgBuf, schema, opts.timeoutMs);
              p = sanitize(text, titleTokens, modes);
            }

            if (isComplete(p, modes)) {
              plan = p;
              console.log(`[Director] ✅ ${model}: white=${p.leadLines ? p.leadLines.length : 0} lines, yellow=${p.headLines ? p.headLines.length : 0} lines, focus=${p.focus ? "ai" : "centre"}`);
              cacheSet(cacheKey, plan);
              break outer;
            }

            if (p && !best) best = p;
            console.warn(`[Director] ${model}: ${p ? "answer failed the word-for-word check" : "unusable answer"} — trying next`);
          } catch (e) {
            noteError(e, key, model);
            if (e.rateLimited) continue;   // next key
            continue outer;                // next model
          }
        }
      }

      if (!plan && best) plan = best; // partial; the poster fills the rest itself
    }

    if (!plan) {
      console.warn("[Director] No direction available — using the local logic");
      return null;
    }

    const result = {};
    if (plan.focus) result.focus = plan.focus;

    if (plan.headLines) {
      const lead = plan.leadLines && plan.leadLines.length ? plan.leadLines : null;
      result.rewritten = true;
      result.leadLines = lead;                 // WHITE lines (top)
      result.headLines = plan.headLines;       // YELLOW lines (below)
      result.subLines  = lead;                 // alias of leadLines (older code)
      result.leadText  = (lead || []).join(" ");
      result.headText  = plan.headLines.join(" ");
      result.subText   = result.leadText;      // alias of leadText (older code)
    }

    return Object.keys(result).length ? result : null;
  } catch (e) {
    console.warn("[Director] Crashed, using the local logic:", e.message);
    return null;
  }
}

module.exports = {
  getDirection,
  isEnabled,
  // exported for tests
  _internal: { sanitize, rebuildFromCounts, tokensOf },
};
