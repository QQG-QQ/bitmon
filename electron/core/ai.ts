import {
  AiConfig,
  dominantAxis,
  Ecology,
  EcologyAxis,
  EvolutionOutcome,
  LegacyTrait,
  Skill,
  SkillEffectKind,
  SkillModifier,
  SkillTrigger,
  StaticMetrics,
} from "./types";
import { BodyPlan, pixelizeRgbaBitmap, upscaleSpriteToPngBuffer } from "./pixel";
import { stagePowerBudget, stageSkillSlots, validateAndClampSkills } from "./skills";

export type ImageDecoder = (buf: Buffer) => { width: number; height: number; rgba: Uint8Array };
export type SvgRasterizer = (safeSvg: string) => Promise<{ width: number; height: number; rgba: Uint8Array }>;

export interface MutationSeed {
  nonce: string;
  bodyPlan: BodyPlan;
  archetypeCn: string;
  archetypeHint: string;
  quirk: string;
  outcome: EvolutionOutcome;
  rareBadges: EvolutionOutcome[];
  shiny: boolean;
  subFlavors: string[];
  parentArchetype: string;
  parentVisualSummary: string;
  parentPalette: string[];
  lineageMarks: string[];
  existingNames: string[];
  distillSummary?: string;
  organHints?: string[];
}

export interface AiConceptOutput {
  speciesName: string;
  loreText: string;
  visualPrompt: string;
  skills: Skill[];
}

export async function requestAiConcept(
  cfg: AiConfig,
  stage: number,
  parentName: string,
  ecology: Ecology,
  metrics: StaticMetrics,
  diet: Record<string, number>,
  legacyTraits: LegacyTrait[],
  mutation: MutationSeed
): Promise<AiConceptOutput> {
  if (!cfg.enabled || !cfg.textApiKey.trim()) {
    throw new Error("未配置文本 AI Key");
  }

  const skillCount = 1;
  const budget = stagePowerBudget(stage);
  const dom = dominantAxis(ecology);
  const dietDesc = Object.entries(diet).map(([k, v]) => `.${k}x${v}`);
  const legacyDesc = legacyTraits.map((t) => t.label);
  const avoidNames = mutation.existingNames.slice(-16);

  const systemPrompt =
    "You design highly diverse, unpredictable evolving retro digital monsters (like Digimon branching evolutions). Return STRICT JSON only without markdown fences.";
  const userPrompt = [
    `Design a Stage ${stage} evolved digital monster with strong biological/mechanical divergence.`,
    `Evolution random seed: ${mutation.nonce}`,
    `Mandatory completely-random creature archetype for THIS stage: ${mutation.archetypeHint} (body_plan=${mutation.bodyPlan}). Fuse the eaten file data flavors & ecology directly into this creature body as armor, organs, patterns, and weapons!`,
    `Unique random mutation quirk: ${mutation.quirk}`,
    `Evolution event type: ${mutation.outcome.toUpperCase()}`,
    mutation.distillSummary ? `Condensed data distillation summary: ${mutation.distillSummary}` : "",
    mutation.organHints && mutation.organHints.length > 0
      ? `Manifested Data Organs to fuse into the monster design: ${mutation.organHints.join("; ")}`
      : "", 
    mutation.rareBadges.length >= 2
      ? `DOUBLE-RARE ASCENDED BLOODLINE (${mutation.rareBadges.join(" + ").toUpperCase()}): This legendary evolution stacks TWO rare traits together — fuse both rare visual themes into an awe-inspiring apex design!`
      : "",
    mutation.outcome === "failed"
      ? "FAILED EVOLUTION EVENT: Like classic Digimon Numemon/Sukamon, the data compilation hilariously misfired! Design a goofy, comical, derpy failed-evolution mascot (trash/slime/glitched goofy joke creature) with funny witty Chinese name & lore."
      : mutation.outcome === "glitch"
        ? "GLITCH CORRUPTION EVENT: Severe bit-flip distortion! Design an unstable high-contrast neon glitch/error beast with jagged pixelated corruption energy."
        : mutation.outcome === "overclock"
          ? "OVERCLOCK DARK EVOLUTION: Excessive complex data caused a dark berserk overdrive! Design a menacing dark-crimson high-voltage cyber armor evolution."
          : mutation.outcome === "ancient"
            ? "ANCIENT RELIC AWAKENING: Old archival disk files awakened ancient golden circuit runes & mythological relic motifs."
            : mutation.outcome === "miracle"
              ? "MIRACLE GOLDEN EVOLUTION: Ultra-rare radiant platinum-and-gold celestial evolution with sacred light aura!"
              : mutation.outcome === "chimera"
                ? "CHIMERA HYBRID EVOLUTION: Forcefully fuses ancestral devolved legacy traits with contrasting new data ecology into a dramatic dual-nature hybrid!"
                : mutation.outcome === "shiny"
                  ? "RARE SHINY VARIANT: Keep the bloodline structure but shift into an unexpected rare luminous contrast color palette!"
                  : "Standard bloodline evolution.",
    `Parent form (previous stage): ${parentName} (archetype: ${mutation.parentArchetype || "digital egg"})`,
    `Parent visual appearance: ${mutation.parentVisualSummary || "cute glowing digital egg"}`,
    `Parent core palette hex colors: ${JSON.stringify(mutation.parentPalette.slice(0, 4))}`,
    `Inherited ancestral visual marks to carry forward: ${JSON.stringify(mutation.lineageMarks)}`,
    `LINEAGE CONTINUITY RULE: Do NOT make a totally unrelated creature! Even as the silhouette evolves into the new random archetype (${mutation.archetypeHint}), you MUST keep recognizable family resemblance to "${parentName}": inherit 40%-55% of its core color palette AND visibly retain/upgrade 1-2 iconic traits from the parent or ancestral marks (such as its core gem, horns, eye glow, armor pattern, wings, or tail motif), while making it clearly more mature and complex for Stage ${stage}.`,
    `STRICT NAMING RULE: Every evolution stage MUST have a completely NEW, distinct species name (like Digimon: stage 1 cute baby name -> stage 2 rookie -> stage 3 fierce beast -> stage 4 armored ultimate -> stage 5 godlike mega). NEVER reuse or slightly modify "${parentName}" or any name in: ${JSON.stringify(avoidNames)}`,
    `Dominant ecology: ${dom}, Vector: SYS=${ecology.sys.toFixed(2)}, SCR=${ecology.scr.toFixed(2)}, DOC=${ecology.doc.toFixed(2)}, MED=${ecology.med.toFixed(2)}, ENT=${ecology.ent.toFixed(2)}, GLT=${ecology.glt.toFixed(2)}`,
    `File diet eaten: ${JSON.stringify(dietDesc)}`,
    `Fine-grained data sub-flavors absorbed: ${JSON.stringify(mutation.subFlavors)}`,
    `Entropy: ${metrics.entropy.toFixed(2)}/8.0, Complexity: ${metrics.complexity.toFixed(2)}, Relic: ${metrics.isRelic}`,
    `Safe concept keywords: ${JSON.stringify(metrics.safeKeywords)}`,
    `Legacy inherited traits: ${JSON.stringify(legacyDesc)}`,
    `Required NEW skills to learn for this evolution: 1 (return exactly 1 fresh skill object in skills array), Total stage budget: ${budget}`,
    "Allowed triggers: ON_BATTLE_START, ON_TURN_START, ON_ATTACK, ON_HIT, ON_LOW_HP, ON_ENEMY_SKILL",
    "Allowed effect_kind: DMG_FLAT, DMG_PIERCE, SHIELD, HEAL, THORNS, BUFF_STAT, DEBUFF_STAT, DOT_CORRUPT, STEAL_SPEED, INJECT_JUNK, STUN_FREEZE, SILENCE_MUTE, SHATTER_DEF, BLIND_NOISE, LEECH_DRAIN (encourage tactical debuffs/controls on enemy!)",
    "Allowed modifier (optional): MULTI_HIT, SCALE_ENTROPY, ECHO_ONCE, CLEANSE",
    "Return JSON with keys:",
    "- species_name: creative, fresh Chinese+geek monster name (4-12 chars), distinct from avoid list",
    "- lore_text: witty Chinese pokedex text referencing the eaten files and mutation quirk (20-65 chars)",
    "- visual_prompt: vivid English description of a FULL-BODY standing monster seen from head to feet/tail/wings (whole body completely inside view, dynamic standing pose, armor, limbs, eyes, inherited colors & new archetype). Describe ONLY the creature itself.",
    "- skills: array of objects {name, description, axis, trigger, cooldown, effect_kind, effect_value, modifier}",
  ].join("\n");

  const controller = new AbortController();
  const timer: ReturnType<typeof setTimeout> | null = null;
  let rawText = "";

  try {
    if (cfg.textProvider === "gemini") {
      const base = cfg.textBaseUrl.replace(/\/+$/, "");
      const cleanModel = cfg.textModel.trim().replace(/^models\//i, "");
      const url = `${base}/models/${encodeURIComponent(cleanModel)}:generateContent?key=${encodeURIComponent(cfg.textApiKey.trim())}`;
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({
          contents: [{ parts: [{ text: `${systemPrompt}\n\n${userPrompt}` }] }],
          generationConfig: { responseMimeType: "application/json", temperature: 1.0 },
        }),
      });
      if (!res.ok) {
        const txt = (await res.text().catch(() => "")).slice(0, 140);
        throw new Error(`Gemini 文本状态 ${res.status}: ${txt}`);
      }
      const json: any = await res.json();
      rawText = json?.candidates?.[0]?.content?.parts?.[0]?.text || "";
    } else {
      const base = cfg.textBaseUrl.replace(/\/+$/, "");
      const makeReq = (withJsonFmt: boolean) => {
        const body: Record<string, unknown> = {
          model: cfg.textModel.trim(),
          temperature: 0.9,
          messages: [
            { role: "system", content: systemPrompt },
            { role: "user", content: userPrompt },
          ],
        };
        if (withJsonFmt) body.response_format = { type: "json_object" };
        return fetch(`${base}/chat/completions`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${cfg.textApiKey.trim()}`,
          },
          signal: controller.signal,
          body: JSON.stringify(body),
        });
      };
      let res = await makeReq(true);
      if (res.status === 400) {
        res = await makeReq(false);
      }
      if (!res.ok) {
        const txt = (await res.text().catch(() => "")).slice(0, 140);
        throw new Error(`文本接口状态 ${res.status}: ${txt}`);
      }
      const json: any = await res.json();
      rawText = json?.choices?.[0]?.message?.content || "";
    }
  } finally {
    if (timer) clearTimeout(timer);
  }

  const parsed = JSON.parse(extractJsonObject(rawText));
  const speciesName = String(parsed?.species_name || "").trim();
  if (!speciesName) throw new Error("AI 未返回有效物种名");

  const loreText =
    String(parsed?.lore_text || "").trim() || `吸收大量 ${dom} 数据并发生随机变异的未知数码生命体。`;
  const visualPrompt =
    String(parsed?.visual_prompt || "").trim() ||
    `cute retro 16-bit digital pixel monster, ${mutation.archetypeHint}, ${mutation.quirk}`;

  const rawSkills = Array.isArray(parsed?.skills) ? parsed.skills : [];
  const mapped: Skill[] = rawSkills.map((rs: any, i: number) => ({
    id: `ai_${stage}_${i}`,
    name: String(rs?.name || `${dom}协议`).trim().slice(0, 20),
    description: String(rs?.description || "由投喂数据涌现的动态能力。").trim().slice(0, 80),
    axis: normalizeAxis(rs?.axis, dom),
    trigger: normalizeTrigger(rs?.trigger),
    cooldown: Number(rs?.cooldown) || 2,
    effects: [{ kind: normalizeEffect(rs?.effect_kind), value: Number(rs?.effect_value) || 14 + stage * 5 }],
    modifiers: normalizeModifier(rs?.modifier),
    budgetCost: 0,
  }));

  return {
    speciesName: speciesName.slice(0, 24),
    loreText: loreText.slice(0, 120),
    visualPrompt,
    skills: validateAndClampSkills(stage, mapped),
  };
}

export async function requestAiPixelSprite(
  cfg: AiConfig,
  stage: number,
  visualPrompt: string,
  decoder: ImageDecoder,
  parentSpriteB64?: string
): Promise<{ spriteB64: string; palette: string[] }> {
  if (!cfg.enabled || !cfg.imageEnabled || !cfg.imageApiKey.trim()) {
    throw new Error("未启用生图 API");
  }

  const lockedPrompt =
    "Full-body standing monster character design from head to feet, entire body completely visible including legs feet wings and tail, zoomed out small centered figure with generous empty pure solid white background all around, clean crisp cel-shaded digital monster art style like Digimon or Pokemon concept art, vibrant colors: " +
    visualPrompt;

  const controller = new AbortController();
  const timer: ReturnType<typeof setTimeout> | null = null;
  let imgBuf: Buffer;

  try {
    if (cfg.imageProvider === "gemini") {
      const base = cfg.imageBaseUrl.replace(/\/+$/, "");
      const cleanImgModel = cfg.imageModel.trim().replace(/^models\//i, "");
      const url = `${base}/models/${encodeURIComponent(cleanImgModel)}:generateContent?key=${encodeURIComponent(cfg.imageApiKey.trim())}`;
      const parts: any[] = [{ text: lockedPrompt }];
      if (parentSpriteB64) {
        const refBuf = upscaleSpriteToPngBuffer(parentSpriteB64, 8);
        if (refBuf) {
          parts.push({ inline_data: { mime_type: "image/png", data: refBuf.toString("base64") } });
        }
      }
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({
          contents: [{ parts }],
          generationConfig: { responseModalities: ["IMAGE"] },
        }),
      });
      if (!res.ok) {
        const txt = (await res.text().catch(() => "")).slice(0, 140);
        throw new Error(`Gemini 生图状态 ${res.status}: ${txt}`);
      }
      const json: any = await res.json();
      const respParts = json?.candidates?.[0]?.content?.parts || [];
      const found = respParts.find((p: any) => p?.inlineData?.data || p?.inline_data?.data);
      const b64 = found?.inlineData?.data || found?.inline_data?.data;
      if (!b64) throw new Error("Gemini 响应缺少图片数据");
      imgBuf = Buffer.from(b64, "base64");
    } else {
      const base = cfg.imageBaseUrl.replace(/\/+$/, "");
      const lowBase = base.toLowerCase();
      const isSiliconFlow = lowBase.includes("siliconflow");
      const isOfficialOpenAi = lowBase.includes("api.openai.com");
      const randSeed = Math.floor(Math.random() * 2_000_000_000);
      const reqBody = isSiliconFlow
        ? {
            model: cfg.imageModel.trim(),
            prompt: lockedPrompt,
            negative_prompt:
              "headshot, portrait, close-up, bust, upper body, cropped, cut off, avatar, icon, badge, emblem, frame, border, box, square frame, corner brackets, UI, card, window, pedestal, floor shadow, scenery, background pattern, text, watermark, signature, grid, multiple characters, dark background",
            image_size: "1024x1024",
            num_inference_steps: 20,
            seed: randSeed,
          }
        : isOfficialOpenAi
          ? {
              model: cfg.imageModel.trim(),
              prompt: lockedPrompt,
              size: "1024x1024",
              response_format: "b64_json",
            }
          : {
              model: cfg.imageModel.trim(),
              prompt: lockedPrompt,
              size: "1024x1024",
            };
      const res = await fetch(`${base}/images/generations`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${cfg.imageApiKey.trim()}`,
        },
        signal: controller.signal,
        body: JSON.stringify(reqBody),
      });
      if (!res.ok) {
        const txt = (await res.text().catch(() => "")).slice(0, 140);
        throw new Error(`生图状态 ${res.status}: ${txt}`);
      }
      const json: any = await res.json();
      const first = json?.data?.[0] || json?.images?.[0];
      if (first?.b64_json) {
        imgBuf = Buffer.from(first.b64_json, "base64");
      } else if (first?.url) {
        const dl = await fetch(first.url, { signal: controller.signal });
        if (!dl.ok) throw new Error(`下载生成图片失败: ${dl.status}`);
        imgBuf = Buffer.from(await dl.arrayBuffer());
      } else {
        throw new Error("生图接口未返回图片数据");
      }
    }
  } finally {
    if (timer) clearTimeout(timer);
  }

  const decoded = decoder(imgBuf);
  return pixelizeRgbaBitmap(decoded.rgba, decoded.width, decoded.height, stage);
}

function extractJsonObject(raw: string): string {
  const s = raw.indexOf("{");
  const e = raw.lastIndexOf("}");
  if (s === -1 || e <= s) throw new Error("响应中未找到有效 JSON 对象");
  return raw.slice(s, e + 1);
}

function normalizeAxis(v: unknown, fallback: EcologyAxis): EcologyAxis {
  const up = String(v || "").trim().toUpperCase();
  if (up === "SYS" || up === "SCR" || up === "DOC" || up === "MED" || up === "ENT" || up === "GLT") {
    return up;
  }
  return fallback;
}

function normalizeTrigger(v: unknown): SkillTrigger {
  const up = String(v || "").trim().toUpperCase();
  const valid: SkillTrigger[] = ["ON_BATTLE_START", "ON_TURN_START", "ON_ATTACK", "ON_HIT", "ON_LOW_HP", "ON_ENEMY_SKILL"];
  return valid.includes(up as SkillTrigger) ? (up as SkillTrigger) : "ON_ATTACK";
}

function normalizeEffect(v: unknown): SkillEffectKind {
  const up = String(v || "").trim().toUpperCase();
  const valid: SkillEffectKind[] = [
    "DMG_FLAT", "DMG_PIERCE", "SHIELD", "HEAL", "THORNS",
    "BUFF_STAT", "DEBUFF_STAT", "DOT_CORRUPT", "STEAL_SPEED", "INJECT_JUNK", "STUN_FREEZE", "SILENCE_MUTE", "SHATTER_DEF", "BLIND_NOISE", "LEECH_DRAIN",
  ];
  return valid.includes(up as SkillEffectKind) ? (up as SkillEffectKind) : "DMG_FLAT";
}

function normalizeModifier(v: unknown): SkillModifier[] {
  const up = String(v || "").trim().toUpperCase();
  const valid: SkillModifier[] = ["MULTI_HIT", "SCALE_ENTROPY", "ECHO_ONCE", "CLEANSE"];
  return valid.includes(up as SkillModifier) ? [up as SkillModifier] : [];
}

export async function testTextConnection(cfg: AiConfig): Promise<string> {
  if (!cfg.textApiKey.trim()) throw new Error("请先填写文本 API Key");
  if (!cfg.textBaseUrl.trim() || !cfg.textModel.trim()) throw new Error("请先填写 Base URL 和模型名称");
  const controller = new AbortController();
  const timer: ReturnType<typeof setTimeout> | null = null;
  try {
    if (cfg.textProvider === "gemini") {
      const base = cfg.textBaseUrl.replace(/\/+$/, "");
      const cleanModel = cfg.textModel.trim().replace(/^models\//i, "");
      const url = `${base}/models/${encodeURIComponent(cleanModel)}:generateContent?key=${encodeURIComponent(cfg.textApiKey.trim())}`;
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({ contents: [{ parts: [{ text: "Reply OK only." }] }] }),
      });
      if (!res.ok) {
        const txt = (await res.text().catch(() => "")).slice(0, 140);
        throw new Error(`HTTP ${res.status}: ${txt}`);
      }
      return `✅ Gemini 文本接口连通成功（${cleanModel}）`;
    } else {
      const base = cfg.textBaseUrl.replace(/\/+$/, "");
      const res = await fetch(`${base}/chat/completions`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${cfg.textApiKey.trim()}`,
        },
        signal: controller.signal,
        body: JSON.stringify({
          model: cfg.textModel.trim(),
          max_tokens: 8,
          messages: [{ role: "user", content: "Reply OK only." }],
        }),
      });
      if (!res.ok) {
        const txt = (await res.text().catch(() => "")).slice(0, 140);
        throw new Error(`HTTP ${res.status}: ${txt}`);
      }
      return `✅ 文本接口连通成功（${cfg.textModel.trim()}）`;
    }
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function requestAiSvgPixelSprite(
  cfg: AiConfig,
  stage: number,
  speciesName: string,
  visualPrompt: string,
  mutation: MutationSeed,
  rasterizer: SvgRasterizer
): Promise<{ spriteB64: string; palette: string[] }> {
  if (!cfg.enabled || !cfg.textApiKey.trim()) {
    throw new Error("未配置 AI Key");
  }

  const systemPrompt =
    "You are a master 16-bit monster sprite & SVG illustrator. Output ONLY a single valid transparent-background <svg viewBox=\"0 0 256 256\" xmlns=\"http://www.w3.org/2000/svg\">...</svg> with NO markdown fences and NO explanation.";
  const userPrompt = [
    `Draw a detailed, vibrant, game-ready standalone digital monster sprite in SVG (viewBox="0 0 256 256").`,
    `Monster name: ${speciesName} (Stage ${stage}/5, evolution event: ${mutation.outcome}, rare badges: ${mutation.rareBadges.join("+") || "none"})`,
    `Creature design: ${visualPrompt}`,
    `New stage archetype: ${mutation.archetypeHint}, Quirk: ${mutation.quirk}`,
    `Previous stage parent: ${mutation.parentArchetype || "egg"} — ${mutation.parentVisualSummary || "origin egg"}`,
    `Ancestral traits to visibly KEEP & UPGRADE: ${JSON.stringify(mutation.lineageMarks)}`,
    `STRICT FAMILY RESEMBLANCE: Must clearly look like an evolved form of the previous stage! Reuse 50% of parent palette colors ${JSON.stringify(mutation.parentPalette.slice(0, 4))} and visually carry over & upgrade at least 2 signature motifs (horns/wings/core/armor/eye color) from the parent.`,
    "STRICT SVG RULES:",
    "1. TRANSPARENT BACKGROUND ONLY: NEVER draw any background rectangle, box, frame, card, border, shadow floor, or text.",
    "2. Keep the entire monster tightly centered inside x:26..230, y:26..230 with a dynamic, readable 3/4 or heroic silhouette.",
    "3. Keep SVG compact and fast (16 to 30 crisp shapes, under 45 lines total) using <path>, <polygon>, <ellipse>, <circle> for: back wings/tail -> shaded torso & armor -> limbs/weapons -> head/helmet & glowing eyes with dark pupils & white highlights -> energy core.",
    "4. Use bold, dark outline strokes (stroke=\"#111827\" stroke-width=\"4\" stroke-linejoin=\"round\") and strong 3-tone shading so it looks awesome when quantized to crisp 64x64 pixel art!",
    "5. NO <script>, NO <foreignObject>, NO external URLs, NO <text> tags.",
  ].join("\n");

  const controller = new AbortController();
  const timer: ReturnType<typeof setTimeout> | null = null;
  let raw = "";

  try {
    if (cfg.textProvider === "gemini") {
      const base = cfg.textBaseUrl.replace(/\/+$/, "");
      const cleanModel = cfg.textModel.trim().replace(/^models\//i, "");
      const url = `${base}/models/${encodeURIComponent(cleanModel)}:generateContent?key=${encodeURIComponent(cfg.textApiKey.trim())}`;
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({
          contents: [{ parts: [{ text: `${systemPrompt}\n\n${userPrompt}` }] }],
          generationConfig: { temperature: 0.9 },
        }),
      });
      if (!res.ok) {
        const txt = (await res.text().catch(() => "")).slice(0, 140);
        throw new Error(`SVG 生图状态 ${res.status}: ${txt}`);
      }
      const json: any = await res.json();
      raw = json?.candidates?.[0]?.content?.parts?.[0]?.text || "";
    } else {
      const base = cfg.textBaseUrl.replace(/\/+$/, "");
      const res = await fetch(`${base}/chat/completions`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${cfg.textApiKey.trim()}`,
        },
        signal: controller.signal,
        body: JSON.stringify({
          model: cfg.textModel.trim(),
          temperature: 0.9,
          messages: [
            { role: "system", content: systemPrompt },
            { role: "user", content: userPrompt },
          ],
        }),
      });
      if (!res.ok) {
        const txt = (await res.text().catch(() => "")).slice(0, 140);
        throw new Error(`代码生图状态 ${res.status}: ${txt}`);
      }
      const json: any = await res.json();
      raw = json?.choices?.[0]?.message?.content || "";
    }
  } finally {
    if (timer) clearTimeout(timer);
  }

  const safeSvg = sanitizeSvgSnippet(raw);
  const decoded = await rasterizer(safeSvg);
  return pixelizeRgbaBitmap(decoded.rgba, decoded.width, decoded.height, stage);
}

export function sanitizeSvgSnippet(raw: string): string {
  const start = raw.search(/<svg\b/i);
  const end = raw.toLowerCase().lastIndexOf("</svg>");
  if (start === -1 || end === -1 || end <= start) {
    throw new Error("模型未返回有效 SVG 图形代码");
  }
  let svg = raw.slice(start, end + 6);
  svg = svg.replace(/<script[\s\S]*?<\/script>/gi, "");
  svg = svg.replace(/<foreignObject[\s\S]*?<\/foreignObject>/gi, "");
  svg = svg.replace(/<(iframe|object|embed|image|use|text|style)[\s\S]*?(\/?>|<\/\1>)/gi, "");
  svg = svg.replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, "");
  svg = svg.replace(/(javascript:|https?:\/\/|data:)/gi, "");
  svg = svg.replace(/<svg\b[^>]*>/i, (tag) => {
    const vbMatch = tag.match(/viewBox\s*=\s*["']([^"']+)["']/i);
    const vb = vbMatch ? vbMatch[1] : "0 0 256 256";
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${vb}" width="256" height="256">`;
  });
  return svg;
}

export async function fetchAvailableModels(cfg: AiConfig): Promise<{ textModels: string[]; imageModels: string[] }> {
  if (!cfg.textBaseUrl.trim()) throw new Error("请先填写 Base URL");
  if (!cfg.textApiKey.trim()) throw new Error("请先填写 API Key");

  const controller = new AbortController();
  const timer: ReturnType<typeof setTimeout> | null = null;
  const allIds: string[] = [];

  try {
    if (cfg.textProvider === "gemini") {
      const base = cfg.textBaseUrl.replace(/\/+$/, "");
      const url = `${base}/models?key=${encodeURIComponent(cfg.textApiKey.trim())}`;
      const res = await fetch(url, { signal: controller.signal });
      if (!res.ok) {
        const txt = (await res.text().catch(() => "")).slice(0, 140);
        throw new Error(`HTTP ${res.status}: ${txt}`);
      }
      const json: any = await res.json();
      const arr = Array.isArray(json?.models) ? json.models : [];
      for (const m of arr) {
        const rawName = String(m?.name || "").replace(/^models\//i, "").trim();
        if (!rawName || /embedding|aqa|text-bison/i.test(rawName)) continue;
        allIds.push(rawName);
      }
    } else {
      const base = cfg.textBaseUrl.replace(/\/+$/, "");
      const res = await fetch(`${base}/models`, {
        headers: { Authorization: `Bearer ${cfg.textApiKey.trim()}` },
        signal: controller.signal,
      });
      if (!res.ok) {
        const txt = (await res.text().catch(() => "")).slice(0, 140);
        throw new Error(`HTTP ${res.status}: ${txt}`);
      }
      const json: any = await res.json();
      const arr = Array.isArray(json?.data) ? json.data : Array.isArray(json?.models) ? json.models : [];
      for (const m of arr) {
        const id = String(m?.id || m?.name || "").trim();
        if (!id || /embedding|whisper|tts|rerank|moderation|bge-/i.test(id)) continue;
        allIds.push(id);
      }
    }
  } finally {
    if (timer) clearTimeout(timer);
  }

  const unique = [...new Set(allIds)].sort((a, b) => a.localeCompare(b));
  const imgRegex = /(image|imagen|flux|kolors|cogview|dall-e|midjourney|seedream|sdxl|stable-diffusion|wanx|recraft|ideogram|janus)/i;
  const imageModels = unique.filter((id) => imgRegex.test(id));
  const textModels = unique.filter((id) => !imgRegex.test(id));
  return {
    textModels: textModels.length > 0 ? textModels : unique,
    imageModels,
  };
}
