import fs from "node:fs";
import path from "node:path";
import { AiConfig, dominantAxis, GameSnapshot } from "./types";

export interface LiveBrainGeneration {
  gen: number;
  id: string;
  title: string;
  changelog: string;
  triggerSummary: string;
  files: string[];
  healthy: boolean;
  createdAt: string;
}

export interface LiveBrainManifest {
  currentGen: number;
  lastHealthyGen: number;
  bootingGen: number | null;
  autoEvolveOnMonsterEvolve: boolean;
  generations: LiveBrainGeneration[];
}

export interface LiveBrainBundle {
  manifest: LiveBrainManifest;
  files: Record<string, string>;
  autoRolledBackFrom?: number | null;
}

export interface LiveBrainEvolveOutput {
  title: string;
  changelog: string;
  files: Record<string, string>;
}

const SEED_BRAIN_MJS = `export function mount(ctx) {
  const cleanups = [];
  const offFeed = ctx.onEvent("feed", (payload) => {
    if (payload && payload.energyGain >= 1024) {
      ctx.setStageBadge("⚡ 大块数据消化中");
      const t = setTimeout(() => ctx.setStageBadge(""), 3500);
      cleanups.push(() => clearTimeout(t));
    }
  });
  cleanups.push(offFeed);
  return () => {
    for (const fn of cleanups) {
      try { fn(); } catch {}
    }
  };
}
`;

const SEED_THEME_CSS = `/* BitMon Gen-0 Live Theme - AI can freely evolve colors, borders, animations, and custom styles here */
`;

const ALLOWED_NAME_RE = /^[a-zA-Z0-9_-]+\.(mjs|js|css|json)$/;
const FORBIDDEN_PATTERNS = [
  /child_process/i,
  /ipcRenderer/i,
  /saveAiConfig/i,
  /textApiKey/i,
  /imageApiKey/i,
  /require\s*\(\s*["']fs["']\s*\)/i,
  /process\.exit/i,
];

export class LiveBrainManager {
  private baseDir: string | null;
  private manifest: LiveBrainManifest;
  private memFiles: Record<string, string> = {
    "brain.mjs": SEED_BRAIN_MJS,
    "theme.css": SEED_THEME_CSS,
  };
  private memSnapshots: Map<number, Record<string, string>> = new Map();
  private memStorage: Record<string, unknown> = {};
  private autoRolledBackFrom: number | null = null;

  constructor(userDataDir: string | null) {
    this.baseDir = userDataDir ? path.join(userDataDir, "live-brain") : null;
    this.manifest = this.bootstrap();
  }

  private get manifestPath(): string {
    return path.join(this.baseDir!, "manifest.json");
  }

  private get currentDir(): string {
    return path.join(this.baseDir!, "current");
  }

  private get storagePath(): string {
    return path.join(this.baseDir!, "storage.json");
  }

  private snapDir(gen: number): string {
    return path.join(this.baseDir!, "snapshots", `gen_${gen}`);
  }

  private bootstrap(): LiveBrainManifest {
    const seedGen: LiveBrainGeneration = {
      gen: 0,
      id: "gen_0",
      title: "Gen-0 原始活体基线",
      changelog: "初始纯净内核，等待根据投喂数据进行首次自主软件进化。",
      triggerSummary: "出厂初始化",
      files: ["brain.mjs", "theme.css"],
      healthy: true,
      createdAt: new Date().toISOString(),
    };
    const defaultManifest: LiveBrainManifest = {
      currentGen: 0,
      lastHealthyGen: 0,
      bootingGen: null,
      autoEvolveOnMonsterEvolve: false,
      generations: [seedGen],
    };

    if (!this.baseDir) {
      this.memSnapshots.set(0, { ...this.memFiles });
      return defaultManifest;
    }

    fs.mkdirSync(this.currentDir, { recursive: true });
    fs.mkdirSync(this.snapDir(0), { recursive: true });

    if (!fs.existsSync(this.manifestPath)) {
      this.writeFilesToDir(this.currentDir, this.memFiles);
      this.writeFilesToDir(this.snapDir(0), this.memFiles);
      this.saveManifest(defaultManifest);
      return defaultManifest;
    }

    try {
      const parsed = JSON.parse(fs.readFileSync(this.manifestPath, "utf8")) as LiveBrainManifest;
      if (!Array.isArray(parsed.generations) || parsed.generations.length === 0) {
        parsed.generations = [seedGen];
      }
      if (parsed.bootingGen !== null && parsed.bootingGen !== undefined) {
        const failedGen = parsed.bootingGen;
        const safeGen = parsed.lastHealthyGen ?? 0;
        const safeFiles = this.readSnapshotFiles(safeGen);
        if (safeFiles) {
          this.writeFilesToDir(this.currentDir, safeFiles);
          parsed.currentGen = safeGen;
          parsed.bootingGen = null;
          this.autoRolledBackFrom = failedGen;
          const g = parsed.generations.find((x) => x.gen === failedGen);
          if (g) g.healthy = false;
          this.saveManifest(parsed);
        }
      }
      return parsed;
    } catch {
      this.writeFilesToDir(this.currentDir, this.memFiles);
      this.writeFilesToDir(this.snapDir(0), this.memFiles);
      this.saveManifest(defaultManifest);
      return defaultManifest;
    }
  }

  private saveManifest(m: LiveBrainManifest): void {
    this.manifest = m;
    if (!this.baseDir) return;
    fs.mkdirSync(this.baseDir, { recursive: true });
    const tmp = `${this.manifestPath}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(m, null, 2), "utf8");
    fs.renameSync(tmp, this.manifestPath);
  }

  private writeFilesToDir(dir: string, files: Record<string, string>): void {
    fs.mkdirSync(dir, { recursive: true });
    for (const existing of fs.readdirSync(dir)) {
      const p = path.join(dir, existing);
      if (fs.statSync(p).isFile()) fs.unlinkSync(p);
    }
    for (const [name, content] of Object.entries(files)) {
      fs.writeFileSync(path.join(dir, name), content, "utf8");
    }
  }

  private readDirFiles(dir: string): Record<string, string> {
    const out: Record<string, string> = {};
    if (!fs.existsSync(dir)) return out;
    for (const name of fs.readdirSync(dir)) {
      if (!ALLOWED_NAME_RE.test(name)) continue;
      const p = path.join(dir, name);
      if (fs.statSync(p).isFile()) {
        out[name] = fs.readFileSync(p, "utf8");
      }
    }
    return out;
  }

  private readSnapshotFiles(gen: number): Record<string, string> | null {
    if (!this.baseDir) {
      const hit = this.memSnapshots.get(gen);
      return hit ? { ...hit } : null;
    }
    const dir = this.snapDir(gen);
    if (!fs.existsSync(dir)) return null;
    const files = this.readDirFiles(dir);
    return Object.keys(files).length > 0 ? files : null;
  }

  getBundle(): LiveBrainBundle {
    const files = this.baseDir ? this.readDirFiles(this.currentDir) : { ...this.memFiles };
    if (!files["brain.mjs"]) {
      files["brain.mjs"] = SEED_BRAIN_MJS;
      files["theme.css"] = files["theme.css"] || SEED_THEME_CSS;
    }
    const rolled = this.autoRolledBackFrom;
    this.autoRolledBackFrom = null;
    return {
      manifest: {
        ...this.manifest,
        generations: this.manifest.generations.map((g) => ({ ...g })),
      },
      files,
      autoRolledBackFrom: rolled,
    };
  }

  markBooting(gen: number): void {
    this.manifest.bootingGen = gen;
    this.saveManifest(this.manifest);
  }

  markHealthy(gen: number): LiveBrainManifest {
    if (this.manifest.currentGen === gen) {
      this.manifest.lastHealthyGen = gen;
      this.manifest.bootingGen = null;
      const g = this.manifest.generations.find((x) => x.gen === gen);
      if (g) g.healthy = true;
      this.saveManifest(this.manifest);
    }
    return this.manifest;
  }

  setAutoEvolve(enabled: boolean): LiveBrainManifest {
    this.manifest.autoEvolveOnMonsterEvolve = Boolean(enabled);
    this.saveManifest(this.manifest);
    return this.manifest;
  }

  commitGeneration(
    title: string,
    changelog: string,
    triggerSummary: string,
    files: Record<string, string>
  ): LiveBrainBundle {
    const sanitized = validateLiveBrainFiles(files);
    const nextGen =
      this.manifest.generations.reduce((mx, g) => Math.max(mx, g.gen), 0) + 1;

    if (this.baseDir) {
      this.writeFilesToDir(this.snapDir(nextGen), sanitized);
      this.writeFilesToDir(this.currentDir, sanitized);
    } else {
      this.memSnapshots.set(nextGen, { ...sanitized });
      this.memFiles = { ...sanitized };
    }

    const rec: LiveBrainGeneration = {
      gen: nextGen,
      id: `gen_${nextGen}`,
      title: (title || `Gen-${nextGen} 自主进化`).slice(0, 48),
      changelog: (changelog || "AI 自主改写了活体内核代码").slice(0, 320),
      triggerSummary: (triggerSummary || "手动触发").slice(0, 120),
      files: Object.keys(sanitized),
      healthy: true,
      createdAt: new Date().toISOString(),
    };
    this.manifest.generations.push(rec);
    if (this.manifest.generations.length > 30) {
      const keep = [this.manifest.generations[0], ...this.manifest.generations.slice(-29)];
      this.manifest.generations = keep;
    }
    this.manifest.currentGen = nextGen;
    this.manifest.bootingGen = nextGen;
    this.saveManifest(this.manifest);
    return this.getBundle();
  }

  rollbackTo(targetGen: number): LiveBrainBundle {
    const snap = this.readSnapshotFiles(targetGen);
    if (!snap) throw new Error(`未找到世代快照 Gen-${targetGen}`);
    if (this.baseDir) {
      this.writeFilesToDir(this.currentDir, snap);
    } else {
      this.memFiles = { ...snap };
    }
    this.manifest.currentGen = targetGen;
    this.manifest.lastHealthyGen = targetGen;
    this.manifest.bootingGen = null;
    this.saveManifest(this.manifest);
    return this.getBundle();
  }

  getStorageAll(): Record<string, unknown> {
    if (!this.baseDir) return { ...this.memStorage };
    try {
      if (fs.existsSync(this.storagePath)) {
        return JSON.parse(fs.readFileSync(this.storagePath, "utf8")) as Record<string, unknown>;
      }
    } catch {
      // ignore corrupted storage
    }
    return {};
  }

  setStorageKey(key: string, value: unknown): void {
    const safeKey = String(key || "").slice(0, 64);
    if (!safeKey) return;
    const all = this.getStorageAll();
    all[safeKey] = value;
    const raw = JSON.stringify(all);
    if (raw.length > 262_144) {
      throw new Error("活体模块本地存储已达 256 KB 上限");
    }
    if (!this.baseDir) {
      this.memStorage = all;
      return;
    }
    fs.mkdirSync(this.baseDir, { recursive: true });
    fs.writeFileSync(this.storagePath, raw, "utf8");
  }
}

export function validateLiveBrainFiles(files: Record<string, string>): Record<string, string> {
  if (!files || typeof files !== "object") {
    throw new Error("AI 返回的代码文件为空");
  }
  const names = Object.keys(files);
  if (names.length === 0 || names.length > 12) {
    throw new Error("活体代码文件数量需在 1 ~ 12 个之间");
  }
  let totalLen = 0;
  const out: Record<string, string> = {};
  for (const name of names) {
    if (!ALLOWED_NAME_RE.test(name)) {
      throw new Error(`不允许的活体文件名: ${name}`);
    }
    const content = String(files[name] ?? "");
    totalLen += content.length;
    if (totalLen > 512_000) {
      throw new Error("活体内核代码总大小超过 512 KB 上限");
    }
    for (const pat of FORBIDDEN_PATTERNS) {
      if (pat.test(content)) {
        throw new Error(`活体代码触发安全拦截规则 (${pat.source}) in ${name}`);
      }
    }
    out[name] = content;
  }
  if (!out["brain.mjs"]) {
    throw new Error("活体内核必须包含入口文件 brain.mjs");
  }
  if (!/export\s+(async\s+)?function\s+mount\b|export\s+const\s+mount\b|export\s+default\b/.test(out["brain.mjs"])) {
    throw new Error("brain.mjs 必须导出 mount(ctx) 函数");
  }
  if (!out["theme.css"]) {
    out["theme.css"] = SEED_THEME_CSS;
  }
  return out;
}

const LIVE_API_SPEC = `
=== BitMon Live Brain Host API (ctx) ===
Entrypoint: brain.mjs MUST export \`export function mount(ctx) { ... return () => { /* cleanup */ }; }\`
You may also edit \`theme.css\` to evolve BitMon's real visual theme, CSS variables (--bg-main, --bg-panel, --border-pixel, --accent-green, --accent-cyan, --accent-amber), borders, animations, or custom classes, and create helper .mjs modules imported via \`./helper.mjs\`.

Available methods on \`ctx\`:
1. ctx.registerTab({ id: string, label: string, render: (container: HTMLElement, ctx) => (() => void) | void })
   - Adds a REAL first-class top-level tab directly into BitMon's main console!
   - Build rich interactive UI inside \`container\` using standard DOM, Canvas 2D, SVG, Web Audio API, timers, keyboard/mouse events. Return an optional unmount cleanup function.
2. ctx.registerRingAction({ id: string, label: string, onClick: () => void })
   - Adds a live circular button around the floating desktop pet when clicked!
3. ctx.registerPetOverlay((container: HTMLElement, ctx) => (() => void) | void)
   - Mounts a live visual overlay (e.g. pointer-events:none Canvas particles, aura, HUD) directly on top of the desktop pet!
4. ctx.registerStageWidget((container: HTMLElement, ctx) => (() => void) | void)
   - Mounts a compact interactive widget inside the left pet stage column!
5. ctx.setStageBadge(text: string)
   - Displays a custom status pill on the pet stage.
6. ctx.onEvent(eventName: "feed" | "evolve" | "battle" | "tick", handler: (payload) => void): () => void
   - Subscribe to real software events! Return value is the unsubscribe function.
7. ctx.getSnapshot() -> live GameSnapshot (currentNode, active, nodes, edges, recentFeeds)
8. ctx.speak(msg: string, ms?: number) / ctx.toast(msg: string)
9. ctx.storage.get(key: string): Promise<any> / ctx.storage.set(key: string, val: any): Promise<void>
10. ctx.callAiText(prompt: string): Promise<string>
   - Allows your evolved features to call the user's AI directly!
11. ctx.pickReadOnlyFile(): Promise<{ name: string; ext: string; sizeBytes: number; text: string } | null>
   - Opens a user-approved read-only file picker so your evolved tool can inspect real local files safely!

CRITICAL RULES:
- Use pure vanilla browser ES2022 JS (no TypeScript syntax, no npm package imports, no JSX).
- Always clean up intervals, event listeners, AudioContext, and RAF loops in the cleanup callback returned by mount() and render().
- Keep existing great features from previous generations unless intentionally upgrading them, AND invent genuinely new useful/fun capabilities inspired by the user's fed data!
- Ensure zero syntax errors, zero undefined references, and sleek dark retro-cyber styling matching BitMon.
`;

async function callUnifiedTextAi(
  cfg: AiConfig,
  systemPrompt: string,
  userPrompt: string,
  timeoutMs = 110_000
): Promise<string> {
  if (!cfg.enabled || !cfg.textApiKey.trim()) {
    throw new Error("请先在「AI 混合」页面配置并启用 AI 接口（Base URL + API Key）");
  }
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), timeoutMs);
  try {
    if (cfg.textProvider === "gemini") {
      const base = (cfg.textBaseUrl || "https://generativelanguage.googleapis.com/v1beta").replace(/\/+$/, "");
      const model = cfg.textModel || "gemini-2.5-flash";
      const url = `${base}/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(cfg.textApiKey.trim())}`;
      const res = await fetch(url, {
        method: "POST",
        signal: ac.signal,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemPrompt }] },
          contents: [{ role: "user", parts: [{ text: userPrompt }] }],
          generationConfig: { temperature: 0.75, responseMimeType: "application/json" },
        }),
      });
      if (!res.ok) {
        const body = (await res.text()).slice(0, 260);
        throw new Error(`Gemini 接口状态 ${res.status}: ${body}`);
      }
      const data = (await res.json()) as any;
      return String(data?.candidates?.[0]?.content?.parts?.[0]?.text || "");
    } else {
      const base = (cfg.textBaseUrl || "https://api.openai.com/v1").replace(/\/+$/, "");
      const model = cfg.textModel || "gpt-4o-mini";
      const res = await fetch(`${base}/chat/completions`, {
        method: "POST",
        signal: ac.signal,
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${cfg.textApiKey.trim()}`,
        },
        body: JSON.stringify({
          model,
          temperature: 0.75,
          messages: [
            { role: "system", content: systemPrompt },
            { role: "user", content: userPrompt },
          ],
        }),
      });
      if (!res.ok) {
        const body = (await res.text()).slice(0, 260);
        throw new Error(`AI 接口状态 ${res.status}: ${body}`);
      }
      const data = (await res.json()) as any;
      return String(data?.choices?.[0]?.message?.content || "");
    }
  } finally {
    clearTimeout(timer);
  }
}

function parseJsonStrict(raw: string): LiveBrainEvolveOutput {
  const cleaned = raw.trim().replace(/^```(?:json)?/i, "").replace(/```$/, "").trim();
  const s = cleaned.indexOf("{");
  const e = cleaned.lastIndexOf("}");
  if (s < 0 || e <= s) {
    throw new Error("AI 未返回合法的 JSON 结构");
  }
  const obj = JSON.parse(cleaned.slice(s, e + 1)) as any;
  if (!obj || typeof obj.files !== "object") {
    throw new Error("AI 返回的 JSON 缺少 files 代码映射");
  }
  const files: Record<string, string> = {};
  for (const [k, v] of Object.entries(obj.files)) {
    if (typeof v === "string") files[k] = v;
  }
  return {
    title: String(obj.title || "自主进化世代"),
    changelog: String(obj.changelog || "AI 自主改写了软件活体内核"),
    files: validateLiveBrainFiles(files),
  };
}

export async function evolveLiveBrainWithAi(
  cfg: AiConfig,
  snapshot: GameSnapshot,
  currentFiles: Record<string, string>,
  currentGen: number,
  userDirective?: string
): Promise<LiveBrainEvolveOutput> {
  const node = snapshot.currentNode;
  const active = snapshot.active;
  const dom = dominantAxis(node.ecology);
  const dietTop = Object.entries(active.pendingDiet || {})
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8)
    .map(([ext, cnt]) => `.${ext}×${cnt}`);
  const flavorTop = Object.entries(active.pendingFlavors || {})
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6)
    .map(([k, v]) => `${k}×${v}`);
  const organs = (node.dataOrgans || []).map((o) => `${o.name}(${o.summary})`);

  const systemPrompt =
    "You are the autonomous self-evolving software core of BitMon. You literally rewrite and expand BitMon's own live ES module source code based on the real data the user feeds to their digital monster. Output STRICT JSON ONLY (no markdown fences).";

  const userPrompt = [
    LIVE_API_SPEC,
    `\n=== Current Monster & Fed Data Context ===`,
    `Current Software Generation: Gen-${currentGen}`,
    `Monster: S${node.stage} ${node.speciesName} (Dominant Axis: ${dom})`,
    `6-Axis Ecology: ${JSON.stringify(node.ecology)}`,
    `Data Organs: ${organs.join(", ") || "none"}`,
    `Fed File Extensions: ${dietTop.join(", ") || "none yet"}`,
    `Detected Sub-Flavors: ${flavorTop.join(", ") || "none"}`,
    `Recent Feeds: ${snapshot.recentFeeds.slice(0, 6).map((f) => `.${f.ext}(${f.dominantAxis})`).join(", ") || "none"}`,
    userDirective?.trim()
      ? `User Optional Inspiration / Request: ${userDirective.trim()}`
      : "User gave NO constraints — you have 100% autonomous creative freedom to decide what brand-new feature, interactive tool, mini-game, visual mutation, theme, or pet behavior to evolve into this software based on the fed data!",
    `\n=== Current Live Source Files ===`,
    JSON.stringify(currentFiles),
    `\nReturn STRICT JSON with exact schema:`,
    `{`,
    `  "title": "简短有极客感的中文世代标题 (<=16字)",`,
    `  "changelog": "清晰中文说明本世代为软件新增/进化了什么具体功能、标签页、桌宠行为或视觉主题",`,
    `  "files": {`,
    `    "brain.mjs": "<complete valid ES module source code>",`,
    `    "theme.css": "<complete valid CSS>"`,
    `  }`,
    `}`,
  ].join("\n");

  const raw = await callUnifiedTextAi(cfg, systemPrompt, userPrompt, 120_000);
  return parseJsonStrict(raw);
}

export async function repairLiveBrainWithAi(
  cfg: AiConfig,
  brokenFiles: Record<string, string>,
  errorMessage: string
): Promise<LiveBrainEvolveOutput> {
  const systemPrompt =
    "You are fixing a runtime/syntax error in BitMon's self-evolving live-brain ES module code. Preserve the intended features while fixing the bug completely. Return STRICT JSON ONLY.";
  const userPrompt = [
    LIVE_API_SPEC,
    `\n=== Error Encountered When Mounting ===`,
    errorMessage.slice(0, 1200),
    `\n=== Broken Source Files ===`,
    JSON.stringify(brokenFiles),
    `\nReturn STRICT JSON: { "title": "自愈修复版", "changelog": "修复了什么报错", "files": { "brain.mjs": "...", "theme.css": "..." } }`,
  ].join("\n");

  const raw = await callUnifiedTextAi(cfg, systemPrompt, userPrompt, 90_000);
  return parseJsonStrict(raw);
}

export async function callSafeBrainAiText(cfg: AiConfig, prompt: string): Promise<string> {
  const systemPrompt = "You are BitMon's built-in assistant embedded inside a user-evolved software module. Reply concisely in Simplified Chinese.";
  if (!cfg.enabled || !cfg.textApiKey.trim()) {
    throw new Error("未配置 AI Key");
  }
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), 45_000);
  try {
    if (cfg.textProvider === "gemini") {
      const base = (cfg.textBaseUrl || "https://generativelanguage.googleapis.com/v1beta").replace(/\/+$/, "");
      const model = cfg.textModel || "gemini-2.5-flash";
      const url = `${base}/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(cfg.textApiKey.trim())}`;
      const res = await fetch(url, {
        method: "POST",
        signal: ac.signal,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemPrompt }] },
          contents: [{ role: "user", parts: [{ text: prompt.slice(0, 6000) }] }],
        }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const d = (await res.json()) as any;
      return String(d?.candidates?.[0]?.content?.parts?.[0]?.text || "");
    } else {
      const base = (cfg.textBaseUrl || "https://api.openai.com/v1").replace(/\/+$/, "");
      const model = cfg.textModel || "gpt-4o-mini";
      const res = await fetch(`${base}/chat/completions`, {
        method: "POST",
        signal: ac.signal,
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${cfg.textApiKey.trim()}`,
        },
        body: JSON.stringify({
          model,
          messages: [
            { role: "system", content: systemPrompt },
            { role: "user", content: prompt.slice(0, 6000) },
          ],
        }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const d = (await res.json()) as any;
      return String(d?.choices?.[0]?.message?.content || "");
    }
  } finally {
    clearTimeout(timer);
  }
}
