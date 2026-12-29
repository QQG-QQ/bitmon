import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { AiConfig, dominantAxis, GameSnapshot } from "./types";
import type { BitMonEngine, EngineHooks } from "./engine";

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
  unrestrictedMode: boolean;
  evolutionStyle?: "incremental" | "radical";
  generations: LiveBrainGeneration[];
}

export interface LiveBrainMainStatus {
  mountedGen: number;
  ok: boolean;
  error: string | null;
  ipcChannels: string[];
  hookCount: number;
  childWindowCount: number;
}

export interface LiveBrainBundle {
  manifest: LiveBrainManifest;
  files: Record<string, string>;
  mainStatus: LiveBrainMainStatus;
  autoRolledBackFrom?: number | null;
}

export interface LiveBrainEvolveOutput {
  title: string;
  changelog: string;
  files: Record<string, string>;
}

export interface MainBrainHost {
  electron: any;
  getMainWindow: () => any;
  engine: BitMonEngine;
  dataDir: string;
  unrestrictedMode: boolean;
  registerIpc: (channel: string, handler: (...args: any[]) => any) => void;
  registerEngineHook: <K extends keyof EngineHooks>(name: K, fn: NonNullable<EngineHooks[K]>) => () => void;
  createChildWindow: (opts: Record<string, any>, htmlOrUrl?: string) => any;
  log: (msg: string) => void;
}

const SEED_MAIN_BRAIN_MJS = `// BitMon Gen-0 Main-Process Live Brain (Node.js + Electron Main)
export async function mountMain(host) {
  const cleanups = [];
  host.registerIpc("ping", () => ({
    ok: true,
    gen: "main-live",
    platform: process.platform,
    uptimeSec: Math.round(process.uptime()),
  }));
  return () => {
    for (const fn of cleanups) {
      try { fn(); } catch {}
    }
  };
}
`;

const SEED_BRAIN_MJS = `// BitMon Gen-0 Renderer Live Brain (Browser ES2022)
export function mount(ctx) {
  const cleanups = [];
  const offFeed = ctx.onEvent("feed", (payload) => {
    if (payload && payload.energyGain >= 1024) {
      ctx.setStageBadge("⚡ 大块数据浓缩中");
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

const SEED_THEME_CSS = `/* BitMon Gen-0 Live Theme */\n`;

const SAFE_REL_FILE_RE = /^[a-zA-Z0-9._-]+(?:\/[a-zA-Z0-9._-]+)*$/;
const RESTRICTED_PATTERNS = [/child_process/i, /process\.exit/i, /rmSync\s*\(/i, /unlinkSync\s*\(/i];
const nativeDynamicImport = new Function("u", "return import(u)") as (u: string) => Promise<any>;

export class LiveBrainManager {
  private rootDir: string | null;
  private activeMonsterId = "default";
  private manifest: LiveBrainManifest;
  private memScopes: Map<
    string,
    {
      manifest: LiveBrainManifest;
      files: Record<string, string>;
      snapshots: Map<number, Record<string, string>>;
      storage: Record<string, unknown>;
    }
  > = new Map();
  private autoRolledBackFrom: number | null = null;

  private mainCleanup: (() => void | Promise<void>) | null = null;
  private customIpcHandlers: Map<string, (...args: any[]) => any> = new Map();
  private engineHookUnsubs: Array<() => void> = [];
  private childWindows: any[] = [];
  private mainStatus: LiveBrainMainStatus = {
    mountedGen: -1,
    ok: true,
    error: null,
    ipcChannels: [],
    hookCount: 0,
    childWindowCount: 0,
  };

  constructor(userDataDir: string | null, initialMonsterId = "default") {
    this.rootDir = userDataDir ? path.join(userDataDir, "live-brain") : null;
    this.activeMonsterId = sanitizeScopeId(initialMonsterId);
    this.migrateLegacySingleScopeIfNeeded();
    this.manifest = this.bootstrapScope(this.activeMonsterId);
  }

  private get baseDir(): string | null {
    return this.rootDir ? path.join(this.rootDir, "monsters", this.activeMonsterId) : null;
  }

  private scopeDir(monsterId: string): string {
    return path.join(this.rootDir!, "monsters", sanitizeScopeId(monsterId));
  }

  private get manifestPath(): string { return path.join(this.baseDir!, "manifest.json"); }
  get currentDir(): string { return path.join(this.baseDir!, "current"); }
  get dataDir(): string {
    const dir = this.baseDir ? path.join(this.baseDir, "data") : path.join(process.cwd(), ".live-brain-data");
    if (this.baseDir) fs.mkdirSync(dir, { recursive: true });
    return dir;
  }
  private get storagePath(): string { return path.join(this.baseDir!, "storage.json"); }
  private snapDir(gen: number): string { return path.join(this.baseDir!, "snapshots", `gen_${gen}`); }

  getActiveMonsterId(): string {
    return this.activeMonsterId;
  }

  private migrateLegacySingleScopeIfNeeded(): void {
    if (!this.rootDir) return;
    const legacyManifest = path.join(this.rootDir, "manifest.json");
    const targetDir = this.scopeDir(this.activeMonsterId);
    if (!fs.existsSync(legacyManifest) || fs.existsSync(path.join(targetDir, "manifest.json"))) return;
    fs.mkdirSync(targetDir, { recursive: true });
    for (const item of ["manifest.json", "storage.json", "current", "snapshots", "data"]) {
      const src = path.join(this.rootDir, item);
      const dst = path.join(targetDir, item);
      if (fs.existsSync(src) && !fs.existsSync(dst)) {
        try { fs.renameSync(src, dst); } catch { /* ignore */ }
      }
    }
  }

  private makeSeedFiles(): Record<string, string> {
    return {
      "main-brain.mjs": SEED_MAIN_BRAIN_MJS,
      "brain.mjs": SEED_BRAIN_MJS,
      "theme.css": SEED_THEME_CSS,
    };
  }

  private makeDefaultManifest(): LiveBrainManifest {
    return {
      currentGen: 0,
      lastHealthyGen: 0,
      bootingGen: null,
      autoEvolveOnMonsterEvolve: false,
      unrestrictedMode: true,
      evolutionStyle: "incremental",
      generations: [
        {
          gen: 0,
          id: "gen_0",
          title: "Gen-0 专属活体基线",
          changelog: "该怪兽的独立双端活体初始内核，后续自主进化出的能力仅归该怪兽血脉独享。",
          triggerSummary: "出厂初始化",
          files: ["main-brain.mjs", "brain.mjs", "theme.css"],
          healthy: true,
          createdAt: new Date().toISOString(),
        },
      ],
    };
  }

  private ensureMemScope(monsterId: string) {
    const id = sanitizeScopeId(monsterId);
    let sc = this.memScopes.get(id);
    if (!sc) {
      const files = this.makeSeedFiles();
      const snapshots = new Map<number, Record<string, string>>();
      snapshots.set(0, { ...files });
      sc = { manifest: this.makeDefaultManifest(), files, snapshots, storage: {} };
      this.memScopes.set(id, sc);
    }
    return sc;
  }

  private bootstrapScope(monsterId: string): LiveBrainManifest {
    const id = sanitizeScopeId(monsterId);
    this.activeMonsterId = id;
    if (!this.rootDir) {
      return this.ensureMemScope(id).manifest;
    }

    const dir = this.scopeDir(id);
    const curDir = path.join(dir, "current");
    const s0Dir = path.join(dir, "snapshots", "gen_0");
    const dDir = path.join(dir, "data");
    const mPath = path.join(dir, "manifest.json");
    fs.mkdirSync(curDir, { recursive: true });
    fs.mkdirSync(s0Dir, { recursive: true });
    fs.mkdirSync(dDir, { recursive: true });

    if (!fs.existsSync(mPath)) {
      const seed = this.makeSeedFiles();
      const def = this.makeDefaultManifest();
      this.writeFilesToDir(curDir, seed);
      this.writeFilesToDir(s0Dir, seed);
      this.saveManifest(def);
      return def;
    }

    try {
      const parsed = JSON.parse(fs.readFileSync(mPath, "utf8")) as LiveBrainManifest;
      if (typeof parsed.unrestrictedMode !== "boolean") parsed.unrestrictedMode = true;
      if (parsed.evolutionStyle !== "incremental" && parsed.evolutionStyle !== "radical") parsed.evolutionStyle = "incremental";
      if (!Array.isArray(parsed.generations) || parsed.generations.length === 0) {
        parsed.generations = this.makeDefaultManifest().generations;
      }
      if (parsed.bootingGen !== null && parsed.bootingGen !== undefined) {
        const failedGen = parsed.bootingGen;
        const safeGen = parsed.lastHealthyGen ?? 0;
        const safeFiles = this.readSnapshotFiles(safeGen);
        if (safeFiles) {
          this.writeFilesToDir(curDir, safeFiles);
          parsed.currentGen = safeGen;
          parsed.bootingGen = null;
          this.autoRolledBackFrom = failedGen;
          const g = parsed.generations.find((x) => x.gen === failedGen);
          if (g) g.healthy = false;
          this.saveManifest(parsed);
        }
      }
      const cur = this.readDirFiles(curDir);
      if (!cur["main-brain.mjs"]) {
        cur["main-brain.mjs"] = SEED_MAIN_BRAIN_MJS;
        this.writeFilesToDir(curDir, cur);
      }
      return parsed;
    } catch {
      const seed = this.makeSeedFiles();
      const def = this.makeDefaultManifest();
      this.writeFilesToDir(curDir, seed);
      this.writeFilesToDir(s0Dir, seed);
      this.saveManifest(def);
      return def;
    }
  }

  setActiveMonster(monsterId: string): LiveBrainBundle {
    const clean = sanitizeScopeId(monsterId);
    if (clean !== this.activeMonsterId) {
      this.manifest = this.bootstrapScope(clean);
    }
    return this.getBundle();
  }

  inheritFromParent(parentMonsterId: string, childMonsterId: string, parentName = "父形态"): void {
    const pId = sanitizeScopeId(parentMonsterId);
    const cId = sanitizeScopeId(childMonsterId);
    if (pId === cId) return;

    if (!this.rootDir) {
      const pSc = this.ensureMemScope(pId);
      const childFiles = { ...pSc.files };
      const snapshots = new Map<number, Record<string, string>>();
      snapshots.set(0, { ...childFiles });
      const inheritedManifest: LiveBrainManifest = {
        currentGen: 0,
        lastHealthyGen: 0,
        bootingGen: null,
        autoEvolveOnMonsterEvolve: pSc.manifest.autoEvolveOnMonsterEvolve,
        unrestrictedMode: pSc.manifest.unrestrictedMode,
        evolutionStyle: pSc.manifest.evolutionStyle || "incremental",
        generations: [
          {
            gen: 0,
            id: "gen_0",
            title: pSc.manifest.currentGen > 0 ? `Gen-0 继承自【${parentName}】` : "Gen-0 专属活体基线",
            changelog:
              pSc.manifest.currentGen > 0
                ? `完整继承父形态（Gen-${pSc.manifest.currentGen}）自主演变出的全部软件能力，且与其他怪兽完全隔离。`
                : "该怪兽的独立双端活体初始内核，后续自主进化出的能力仅归该怪兽血脉独享。",
            triggerSummary: `血脉继承 (${parentName})`,
            files: Object.keys(childFiles),
            healthy: true,
            createdAt: new Date().toISOString(),
          },
        ],
      };
      this.memScopes.set(cId, {
        manifest: inheritedManifest,
        files: childFiles,
        snapshots,
        storage: { ...pSc.storage },
      });
      return;
    }

    const pDir = this.scopeDir(pId);
    const cDir = this.scopeDir(cId);
    if (fs.existsSync(path.join(cDir, "manifest.json"))) return;
    const pCurDir = path.join(pDir, "current");
    const parentFiles = fs.existsSync(pCurDir) ? this.readDirFiles(pCurDir) : this.makeSeedFiles();
    if (!parentFiles["main-brain.mjs"]) parentFiles["main-brain.mjs"] = SEED_MAIN_BRAIN_MJS;
    if (!parentFiles["brain.mjs"]) parentFiles["brain.mjs"] = SEED_BRAIN_MJS;
    if (parentFiles["theme.css"] === undefined) parentFiles["theme.css"] = SEED_THEME_CSS;

    let parentManifest: LiveBrainManifest | null = null;
    try {
      const pmPath = path.join(pDir, "manifest.json");
      if (fs.existsSync(pmPath)) parentManifest = JSON.parse(fs.readFileSync(pmPath, "utf8"));
    } catch { /* ignore */ }

    const inheritedGen = parentManifest?.currentGen ?? 0;
    const childManifest: LiveBrainManifest = {
      currentGen: 0,
      lastHealthyGen: 0,
      bootingGen: null,
      autoEvolveOnMonsterEvolve: parentManifest?.autoEvolveOnMonsterEvolve ?? false,
      unrestrictedMode: parentManifest?.unrestrictedMode ?? true,
      evolutionStyle: parentManifest?.evolutionStyle ?? "incremental",
      generations: [
        {
          gen: 0,
          id: "gen_0",
          title: inheritedGen > 0 ? `Gen-0 继承自【${parentName}】` : "Gen-0 专属活体基线",
          changelog:
            inheritedGen > 0
              ? `完整继承父形态（Gen-${inheritedGen}）自主演变出的全部软件能力，且与其他怪兽完全隔离。`
              : "该怪兽的独立双端活体初始内核，后续自主进化出的能力仅归该怪兽血脉独享。",
          triggerSummary: `血脉继承 (${parentName})`,
          files: Object.keys(parentFiles),
          healthy: true,
          createdAt: new Date().toISOString(),
        },
      ],
    };

    fs.mkdirSync(path.join(cDir, "data"), { recursive: true });
    this.writeFilesToDir(path.join(cDir, "current"), parentFiles);
    this.writeFilesToDir(path.join(cDir, "snapshots", "gen_0"), parentFiles);
    const pStore = path.join(pDir, "storage.json");
    if (fs.existsSync(pStore)) {
      try { fs.copyFileSync(pStore, path.join(cDir, "storage.json")); } catch { /* ignore */ }
    }
    fs.writeFileSync(path.join(cDir, "manifest.json"), JSON.stringify(childManifest, null, 2), "utf8");
  }

  private saveManifest(m: LiveBrainManifest): void {
    this.manifest = m;
    if (!this.baseDir) {
      this.ensureMemScope(this.activeMonsterId).manifest = m;
      return;
    }
    fs.mkdirSync(this.baseDir, { recursive: true });
    const tmp = `${this.manifestPath}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(m, null, 2), "utf8");
    fs.renameSync(tmp, this.manifestPath);
  }

  private writeFilesToDir(dir: string, files: Record<string, string>): void {
    if (fs.existsSync(dir)) fs.rmSync(dir, { recursive: true, force: true });
    fs.mkdirSync(dir, { recursive: true });
    for (const [rel, content] of Object.entries(files)) {
      const full = path.join(dir, rel);
      fs.mkdirSync(path.dirname(full), { recursive: true });
      fs.writeFileSync(full, content, "utf8");
    }
  }

  private readDirFiles(dir: string, prefix = ""): Record<string, string> {
    const out: Record<string, string> = {};
    if (!fs.existsSync(dir)) return out;
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const rel = prefix ? `${prefix}/${ent.name}` : ent.name;
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) Object.assign(out, this.readDirFiles(full, rel));
      else if (ent.isFile() && SAFE_REL_FILE_RE.test(rel)) out[rel] = fs.readFileSync(full, "utf8");
    }
    return out;
  }

  private readSnapshotFiles(gen: number): Record<string, string> | null {
    if (!this.baseDir) {
      const hit = this.ensureMemScope(this.activeMonsterId).snapshots.get(gen);
      return hit ? { ...hit } : null;
    }
    const dir = this.snapDir(gen);
    if (!fs.existsSync(dir)) return null;
    const files = this.readDirFiles(dir);
    return Object.keys(files).length > 0 ? files : null;
  }

  getBundle(): LiveBrainBundle {
    const files = this.baseDir
      ? this.readDirFiles(this.currentDir)
      : { ...this.ensureMemScope(this.activeMonsterId).files };
    if (!files["main-brain.mjs"]) files["main-brain.mjs"] = SEED_MAIN_BRAIN_MJS;
    if (!files["brain.mjs"]) files["brain.mjs"] = SEED_BRAIN_MJS;
    if (files["theme.css"] === undefined) files["theme.css"] = SEED_THEME_CSS;
    const rolled = this.autoRolledBackFrom;
    this.autoRolledBackFrom = null;
    return {
      manifest: { ...this.manifest, generations: this.manifest.generations.map((g) => ({ ...g })) },
      files,
      mainStatus: { ...this.mainStatus, ipcChannels: [...this.mainStatus.ipcChannels] },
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

  setUnrestrictedMode(enabled: boolean): LiveBrainManifest {
    this.manifest.unrestrictedMode = Boolean(enabled);
    this.saveManifest(this.manifest);
    return this.manifest;
  }

  setEvolutionStyle(style: "incremental" | "radical"): LiveBrainManifest {
    this.manifest.evolutionStyle = style === "radical" ? "radical" : "incremental";
    this.saveManifest(this.manifest);
    return this.manifest;
  }

  commitGeneration(title: string, changelog: string, triggerSummary: string, files: Record<string, string>): LiveBrainBundle {
    const sanitized = validateLiveBrainFiles(files, this.manifest.unrestrictedMode);
    const nextGen = this.manifest.generations.reduce((mx, g) => Math.max(mx, g.gen), 0) + 1;
    if (this.baseDir) {
      this.writeFilesToDir(this.snapDir(nextGen), sanitized);
      this.writeFilesToDir(this.currentDir, sanitized);
    } else {
      const sc = this.ensureMemScope(this.activeMonsterId);
      sc.snapshots.set(nextGen, { ...sanitized });
      sc.files = { ...sanitized };
    }
    const rec: LiveBrainGeneration = {
      gen: nextGen,
      id: `gen_${nextGen}`,
      title: (title || `Gen-${nextGen} 自主进化`).slice(0, 120),
      changelog: (changelog || "AI 自主改写了前后端双活体代码").slice(0, 2000),
      triggerSummary: (triggerSummary || "手动触发").slice(0, 140),
      files: Object.keys(sanitized),
      healthy: true,
      createdAt: new Date().toISOString(),
    };
    this.manifest.generations.push(rec);
    if (this.manifest.generations.length > 50) {
      this.manifest.generations = [this.manifest.generations[0], ...this.manifest.generations.slice(-49)];
    }
    this.manifest.currentGen = nextGen;
    this.manifest.bootingGen = nextGen;
    this.saveManifest(this.manifest);
    return this.getBundle();
  }

  rollbackTo(targetGen: number): LiveBrainBundle {
    const snap = this.readSnapshotFiles(targetGen);
    if (!snap) throw new Error(`未找到世代快照 Gen-${targetGen}`);
    if (!snap["main-brain.mjs"]) snap["main-brain.mjs"] = SEED_MAIN_BRAIN_MJS;
    if (this.baseDir) this.writeFilesToDir(this.currentDir, snap);
    else this.ensureMemScope(this.activeMonsterId).files = { ...snap };
    this.manifest.currentGen = targetGen;
    this.manifest.lastHealthyGen = targetGen;
    this.manifest.bootingGen = null;
    this.saveManifest(this.manifest);
    return this.getBundle();
  }

  async unmountMainBrain(): Promise<void> {
    if (this.mainCleanup) {
      try { await this.mainCleanup(); } catch { /* ignore */ }
      this.mainCleanup = null;
    }
    for (const unsub of this.engineHookUnsubs) {
      try { unsub(); } catch { /* ignore */ }
    }
    this.engineHookUnsubs = [];
    this.customIpcHandlers.clear();
    for (const w of this.childWindows) {
      try { if (w && !w.isDestroyed?.()) w.close(); } catch { /* ignore */ }
    }
    this.childWindows = [];
  }

  async mountMainBrain(engine: BitMonEngine, electronMod: any, getMainWindow: () => any): Promise<LiveBrainMainStatus> {
    await this.unmountMainBrain();
    const gen = this.manifest.currentGen;
    const files = this.baseDir
      ? this.readDirFiles(this.currentDir)
      : { ...this.ensureMemScope(this.activeMonsterId).files };
    const entryCode = files["main-brain.mjs"] || SEED_MAIN_BRAIN_MJS;

    const host: MainBrainHost = {
      electron: electronMod,
      getMainWindow,
      engine,
      dataDir: this.dataDir,
      unrestrictedMode: this.manifest.unrestrictedMode,
      registerIpc: (channel: string, handler: (...args: any[]) => any) => {
        const clean = String(channel || "").trim();
        if (clean && typeof handler === "function") this.customIpcHandlers.set(clean, handler);
      },
      registerEngineHook: (name, fn) => {
        const unsub = engine.registerHook(name, fn);
        this.engineHookUnsubs.push(unsub);
        return unsub;
      },
      createChildWindow: (opts: Record<string, any>, htmlOrUrl?: string) => {
        if (!electronMod?.BrowserWindow) throw new Error("当前环境不支持 BrowserWindow");
        const win = new electronMod.BrowserWindow({ width: 480, height: 360, backgroundColor: "#0b111c", ...opts });
        this.childWindows.push(win);
        if (htmlOrUrl) {
          if (/^https?:\/\//i.test(htmlOrUrl)) void win.loadURL(htmlOrUrl);
          else void win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(htmlOrUrl)}`);
        }
        return win;
      },
      log: (msg: string) => console.log(`[live-brain:${this.activeMonsterId} Gen-${gen}] ${msg}`),
    };

    try {
      let mod: any;
      if (this.baseDir) {
        const entryPath = path.join(this.currentDir, "main-brain.mjs");
        if (!fs.existsSync(entryPath)) fs.writeFileSync(entryPath, entryCode, "utf8");
        mod = await nativeDynamicImport(`${pathToFileURL(entryPath).href}?m=${this.activeMonsterId}&gen=${gen}&t=${Date.now()}`);
      } else {
        mod = await nativeDynamicImport(`data:text/javascript;base64,${Buffer.from(entryCode, "utf8").toString("base64")}`);
      }
      const mountFn = typeof mod.mountMain === "function" ? mod.mountMain : typeof mod.default === "function" ? mod.default : null;
      if (!mountFn) throw new Error("main-brain.mjs 必须导出 mountMain(host) 函数");
      const cleanup = await mountFn(host);
      if (typeof cleanup === "function") this.mainCleanup = cleanup;
      this.mainStatus = {
        mountedGen: gen,
        ok: true,
        error: null,
        ipcChannels: Array.from(this.customIpcHandlers.keys()),
        hookCount: this.engineHookUnsubs.length,
        childWindowCount: this.childWindows.length,
      };
      return this.mainStatus;
    } catch (err: any) {
      await this.unmountMainBrain();
      this.mainStatus = {
        mountedGen: gen,
        ok: false,
        error: err?.stack || err?.message || String(err),
        ipcChannels: [],
        hookCount: 0,
        childWindowCount: 0,
      };
      return this.mainStatus;
    }
  }

  async invokeCustomIpc(channel: string, args: any[]): Promise<any> {
    const fn = this.customIpcHandlers.get(String(channel || "").trim());
    if (!fn) throw new Error(`未找到主进程活体接口: ${channel}`);
    return await fn(...(Array.isArray(args) ? args : []));
  }

  getStorageAll(): Record<string, unknown> {
    if (!this.baseDir) return { ...this.ensureMemScope(this.activeMonsterId).storage };
    try {
      if (fs.existsSync(this.storagePath)) return JSON.parse(fs.readFileSync(this.storagePath, "utf8"));
    } catch { /* ignore */ }
    return {};
  }

  setStorageKey(key: string, value: unknown): void {
    const safeKey = String(key || "").slice(0, 128);
    if (!safeKey) return;
    const all = this.getStorageAll();
    all[safeKey] = value;
    if (!this.baseDir) {
      this.ensureMemScope(this.activeMonsterId).storage = all;
      return;
    }
    fs.mkdirSync(this.baseDir, { recursive: true });
    fs.writeFileSync(this.storagePath, JSON.stringify(all), "utf8");
  }
}

function sanitizeScopeId(id: string): string {
  const s = String(id || "default").replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 120);
  return s || "default";
}

export function resolvePosixRel(fromFile: string, specifier: string): string {
  const dir = fromFile.includes("/") ? fromFile.slice(0, fromFile.lastIndexOf("/")) : "";
  const joined = dir ? `${dir}/${specifier}` : specifier;
  return path.posix.normalize(joined).replace(/^\.\//, "");
}

export function validateLiveBrainFiles(
  files: Record<string, string>,
  unrestrictedMode = true,
  fallbackExisting?: Record<string, string>
): Record<string, string> {
  if (!files || typeof files !== "object") throw new Error("AI 返回的代码文件为空");
  const names = Object.keys(files);
  if (names.length === 0) throw new Error("活体代码至少需要包含 1 个文件");
  const out: Record<string, string> = {};
  for (const rawName of names) {
    const name = rawName.replace(/\\/g, "/").replace(/^\.\//, "");
    if (!name || name.startsWith("/") || name.split("/").some((seg) => seg === "" || seg === "." || seg === "..") || !SAFE_REL_FILE_RE.test(name)) {
      throw new Error(`不允许的活体相对路径: ${rawName}`);
    }
    const val = files[rawName];
    if (val === null || val === undefined) continue;
    const content = String(val);
    if (!unrestrictedMode) {
      for (const pat of RESTRICTED_PATTERNS) {
        if (pat.test(content)) throw new Error(`受限模式安全拦截 (${pat.source}) in ${name}`);
      }
    }
    out[name] = content;
  }
  if (!out["main-brain.mjs"]) out["main-brain.mjs"] = fallbackExisting?.["main-brain.mjs"] || SEED_MAIN_BRAIN_MJS;
  if (!out["brain.mjs"]) out["brain.mjs"] = fallbackExisting?.["brain.mjs"] || SEED_BRAIN_MJS;
  if (out["theme.css"] === undefined) out["theme.css"] = fallbackExisting?.["theme.css"] ?? SEED_THEME_CSS;

  if (!/export\s+(async\s+)?function\s+mountMain\b|export\s+const\s+mountMain\b|export\s+default\b/.test(out["main-brain.mjs"])) {
    throw new Error("main-brain.mjs 必须导出 mountMain(host) 函数");
  }
  if (!/export\s+(async\s+)?function\s+mount\b|export\s+const\s+mount\b|export\s+default\b/.test(out["brain.mjs"])) {
    throw new Error("brain.mjs 必须导出 mount(ctx) 函数");
  }

  // Resolve ./ and ../ imports relative to each file's directory; auto-carry-over from previous gen if AI omitted unchanged sub-file
  const relImportRe = /(?:from\s+|import\s*\(\s*)["'](\.\.?\/[^"']+\.(?:mjs|js))["']/g;
  for (const [fname, content] of Object.entries({ ...out })) {
    if (!/\.(mjs|js)$/.test(fname) || fname === "main-brain.mjs") continue;
    let m: RegExpExecArray | null;
    relImportRe.lastIndex = 0;
    while ((m = relImportRe.exec(content)) !== null) {
      const resolved = resolvePosixRel(fname, m[1]);
      if (!out[resolved]) {
        if (fallbackExisting && fallbackExisting[resolved]) {
          out[resolved] = fallbackExisting[resolved];
        } else {
          throw new Error(`模块 ${fname} 引用了 ${m[1]}（解析为 ${resolved}），但 files 中缺少该文件`);
        }
      }
    }
  }
  return out;
}

const DUAL_LIVE_API_SPEC = `
=== BitMon Tier-3 UNRESTRICTED Dual-Process Live Brain Architecture ===
You have FULL freedom across BOTH Electron Main Process (Node.js) AND Renderer UI (Browser ES2022). NO tab limits, NO storage caps, NO feature blacklist!

1. \`main-brain.mjs\` (Runs LIVE in Electron Node.js Main Process as native ES Module):
   - Export \`export async function mountMain(host) { ... return () => {}; }\`
   - May import ANY Node built-in (\`node:fs\`, \`node:os\`, \`node:path\`, \`node:child_process\`, \`node:http\`, \`node:crypto\`, etc.).
   - \`host.engine\`: live BitMonEngine (\`getLiveDb()\`, \`persistNow()\`, \`snapshot()\`).
   - \`host.registerEngineHook(name, fn)\`: intercept & mutate core rules!
     Hooks: "beforeFeed"(digest,active), "afterFeed"(res,active,node), "beforeEvolve"(ctx), "afterEvolve"(res), "beforeBattle"(left,right), "afterBattle"(res), "onTickLife"(snap).
   - \`host.registerIpc(channel, async (...args) => result)\`: expose any backend capability to renderer \`ctx.invokeMain(channel, ...args)\`.
   - \`host.createChildWindow(opts, htmlOrUrl)\`: spawn independent desktop windows.
   - \`host.electron\`: full Electron module; \`host.dataDir\`: unlimited persistent data directory.

2. \`brain.mjs\` (Runs LIVE in Renderer as native ES Module):
   - Export \`export function mount(ctx) { ... return () => {}; }\`
   - \`ctx.invokeMain(channel, ...args)\`: call custom IPC from \`main-brain.mjs\`.
   - \`ctx.registerTab({ id, label, render(container, ctx) })\`: unlimited tabs.
   - \`ctx.takeoverRoot(render(container, ctx))\`: OPTIONAL radical full-app UI takeover (pass null to restore).
   - \`ctx.registerRingAction\`, \`ctx.registerPetOverlay\`, \`ctx.registerStageWidget\`, \`ctx.setStageBadge\`, \`ctx.onEvent\`, \`ctx.getSnapshot\`, \`ctx.speak\`, \`ctx.toast\`, \`ctx.storage.get/set\`, \`ctx.callAiText\`, \`ctx.pickReadOnlyFile\`.

3. \`theme.css\`: live CSS injected into document. Additional helper .mjs files allowed (e.g. \`modules/sim.mjs\`).
Rules: valid ES2022 JS (no TS/JSX/npm imports), clean up timers/listeners/servers in cleanup callbacks, preserve useful existing evolved features while boldly evolving new cross-process rules/UI/tools!
`;

async function readOpenAiSseOrJson(
  res: Response,
  onProgress?: (msg: string) => void
): Promise<string> {
  const ct = (res.headers.get("content-type") || "").toLowerCase();
  if (!ct.includes("text/event-stream") || !res.body) {
    const data = (await res.json()) as any;
    return String(data?.choices?.[0]?.message?.content || "");
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = "";
  let content = "";
  let reasoningChars = 0;
  const startedAt = Date.now();
  let lastEmit = 0;

  const emitProgress = (force = false) => {
    if (!onProgress) return;
    const now = Date.now();
    if (!force && now - lastEmit < 600) return;
    lastEmit = now;
    const sec = Math.max(1, Math.round((now - startedAt) / 1000));
    if (content.length > 0) {
      onProgress(`🧬 AI 正在流式编写双端活体源码… 已生成 ${content.length} 字符（${sec}s）`);
    } else if (reasoningChars > 0) {
      onProgress(`🧠 AI 正在深度推理设计架构… 已思考 ${reasoningChars} 字符（${sec}s）`);
    } else {
      onProgress(`⏳ 已连接模型，等待首字节输出…（${sec}s）`);
    }
  };

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    let nlIdx = buf.indexOf("\n");
    while (nlIdx >= 0) {
      const line = buf.slice(0, nlIdx).trim();
      buf = buf.slice(nlIdx + 1);
      nlIdx = buf.indexOf("\n");
      if (!line || !line.startsWith("data:")) continue;
      const dataStr = line.slice(5).trim();
      if (!dataStr || dataStr === "[DONE]") continue;
      try {
        const chunk = JSON.parse(dataStr) as any;
        const delta = chunk?.choices?.[0]?.delta;
        if (delta) {
          if (typeof delta.reasoning_content === "string") {
            reasoningChars += delta.reasoning_content.length;
          }
          if (typeof delta.content === "string") {
            content += delta.content;
          }
          emitProgress(false);
        }
      } catch {
        // ignore partial non-JSON keepalive lines
      }
    }
  }
  emitProgress(true);
  return content;
}

async function callUnifiedTextAi(
  cfg: AiConfig,
  systemPrompt: string,
  userPrompt: string,
  opts?: { signal?: AbortSignal; onProgress?: (msg: string) => void }
): Promise<string> {
  if (!cfg.enabled || !cfg.textApiKey.trim()) throw new Error("请先在「AI」页面配置并启用 AI 接口");
  opts?.onProgress?.("🚀 正在向 AI 发送双端活体源码与数据基因（无超时限制，支持手动取消）…");

  if (cfg.textProvider === "gemini") {
    const base = (cfg.textBaseUrl || "https://generativelanguage.googleapis.com/v1beta").replace(/\/+$/, "");
    const model = cfg.textModel || "gemini-2.5-flash";
    const res = await fetch(`${base}/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(cfg.textApiKey.trim())}`, {
      method: "POST",
      signal: opts?.signal,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: systemPrompt }] },
        contents: [{ role: "user", parts: [{ text: userPrompt }] }],
        generationConfig: { temperature: 0.78, responseMimeType: "application/json" },
      }),
    });
    if (!res.ok) throw new Error(`Gemini 接口状态 ${res.status}: ${(await res.text()).slice(0, 260)}`);
    const data = (await res.json()) as any;
    return String(data?.candidates?.[0]?.content?.parts?.[0]?.text || "");
  } else {
    const base = (cfg.textBaseUrl || "https://api.openai.com/v1").replace(/\/+$/, "");
    const model = cfg.textModel || "gpt-4o-mini";
    const res = await fetch(`${base}/chat/completions`, {
      method: "POST",
      signal: opts?.signal,
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${cfg.textApiKey.trim()}` },
      body: JSON.stringify({
        model,
        temperature: 0.78,
        stream: true,
        messages: [{ role: "system", content: systemPrompt }, { role: "user", content: userPrompt }],
      }),
    });
    if (!res.ok) throw new Error(`AI 接口状态 ${res.status}: ${(await res.text()).slice(0, 260)}`);
    return await readOpenAiSseOrJson(res, opts?.onProgress);
  }
}

function parseJsonStrict(
  raw: string,
  unrestrictedMode: boolean,
  fallbackExisting?: Record<string, string>
): LiveBrainEvolveOutput {
  const cleaned = raw.trim().replace(/^```(?:json)?/i, "").replace(/```$/, "").trim();
  const s = cleaned.indexOf("{");
  const e = cleaned.lastIndexOf("}");
  if (s < 0 || e <= s) throw new Error("AI 未返回合法的 JSON 结构");
  const obj = JSON.parse(cleaned.slice(s, e + 1)) as any;
  if (!obj || typeof obj.files !== "object") throw new Error("AI 返回 JSON 缺少 files 字段");
  const files: Record<string, string> = {};
  for (const [k, v] of Object.entries(obj.files)) if (typeof v === "string") files[k] = v;
  return {
    title: String(obj.title || "双端自主进化世代"),
    changelog: String(obj.changelog || "AI 自主改写了前后端双活体内核"),
    files: validateLiveBrainFiles(files, unrestrictedMode, fallbackExisting),
  };
}

export async function evolveLiveBrainWithAi(
  cfg: AiConfig,
  snapshot: GameSnapshot,
  currentFiles: Record<string, string>,
  currentGen: number,
  unrestrictedMode: boolean,
  evolutionStyle: "incremental" | "radical" = "incremental",
  userDirective?: string,
  opts?: { signal?: AbortSignal; onProgress?: (msg: string) => void }
): Promise<LiveBrainEvolveOutput> {
  const node = snapshot.currentNode;
  const active = snapshot.active;
  const dom = dominantAxis(node.ecology);
  const dietTop = Object.entries(active.pendingDiet || {}).sort((a, b) => b[1] - a[1]).slice(0, 10).map(([ext, cnt]) => `.${ext}×${cnt}`);
  const flavorTop = Object.entries(active.pendingFlavors || {}).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([k, v]) => `${k}×${v}`);
  const organs = (node.dataOrgans || []).map((o) => `${o.name}(${o.summary})`);

  const systemPrompt = "You are BitMon's unrestricted dual-process self-evolving software intelligence. Directly rewrite BOTH Electron Node.js main process (main-brain.mjs) AND browser UI (brain.mjs + theme.css + any sub-modules) based on fed data. Output STRICT JSON ONLY without markdown fences.";
  const userPrompt = [
    DUAL_LIVE_API_SPEC,
    `Permission Mode: ${unrestrictedMode ? "TIER-3 UNRESTRICTED (ZERO FEATURE RESTRICTIONS)" : "SAFE MODE"}`,
    evolutionStyle === "radical"
      ? "EVOLUTION STYLE: RADICAL ARCHITECTURAL MUTATION! DO NOT stay confined to adding a passive tab — boldly call `ctx.takeoverRoot(render)` to radically reinvent the ENTIRE application UI layout, navigation paradigm, visual identity, and interactive workflow based on the monster's fed data (while keeping core pet/evolution/battle playable via `ctx.actions` + `ctx.getSnapshot()` + `ctx.invokeMain()`), AND mutate core game/system behavior in `main-brain.mjs`!"
      : "EVOLUTION STYLE: INCREMENTAL — keep the existing console structure clean while evolving new tabs, overlays, themes, IPCs, and engine hooks.", 
    `Current Gen: Gen-${currentGen} | Monster: S${node.stage} ${node.speciesName} (${dom})`,
    `Ecology: ${JSON.stringify(node.ecology)} | Organs: ${organs.join(", ") || "none"}`,
    `Diet: ${dietTop.join(", ") || "none"} | Flavors: ${flavorTop.join(", ") || "none"}`,
    userDirective?.trim()
      ? `User Guidance: ${userDirective.trim()}`
      : "ZERO constraints — freely evolve BOTH main-brain.mjs (real engine hooks / OS tools / custom IPCs / windows) AND brain.mjs / theme.css / sub-modules!",
    `Current Files:\n${JSON.stringify(currentFiles)}`,
    `Return STRICT JSON: { "title": "中文名称", "changelog": "说明主进程与界面改了什么", "files": { "main-brain.mjs": "...", "brain.mjs": "...", "theme.css": "..." } }`,
  ].join("\n");

  let raw = await callUnifiedTextAi(cfg, systemPrompt, userPrompt, opts);
  let lastErr = "";

  for (let attempt = 0; attempt <= 3; attempt++) {
    try {
      opts?.onProgress?.("📦 AI 代码输出完毕，正在校验并热加载至主进程与界面…");
      return parseJsonStrict(raw, unrestrictedMode, currentFiles);
    } catch (err: any) {
      lastErr = err?.message || String(err);
      if (attempt >= 3 || opts?.signal?.aborted) break;
      opts?.onProgress?.(`🔧 校验发现问题（${lastErr.slice(0, 80)}），AI 正在第 ${attempt + 1}/3 次自动自愈修复…`);
      const fixPrompt = [
        DUAL_LIVE_API_SPEC,
        `Your previous JSON/code output failed validation with this exact error:\n${lastErr}`,
        `Previous raw output (truncated if huge):\n${raw.slice(0, 24000)}`,
        `Fix the issue completely (include any missing files, fix JSON syntax, ensure mountMain and mount exports exist) and return STRICT JSON ONLY.`,
      ].join("\n\n");
      raw = await callUnifiedTextAi(cfg, systemPrompt, fixPrompt, opts);
    }
  }
  throw new Error(`经 3 轮 AI 自愈仍未通过校验：${lastErr}`);
}

export async function repairLiveBrainWithAi(
  cfg: AiConfig,
  brokenFiles: Record<string, string>,
  errorMessage: string,
  unrestrictedMode: boolean,
  opts?: { signal?: AbortSignal; onProgress?: (msg: string) => void }
): Promise<LiveBrainEvolveOutput> {
  const systemPrompt = "Fix runtime/syntax errors in BitMon's dual-process live-brain (main-brain.mjs / brain.mjs / theme.css). Return STRICT JSON ONLY.";
  const userPrompt = [
    DUAL_LIVE_API_SPEC,
    `Error:\n${errorMessage.slice(0, 1500)}`,
    `Broken Files:\n${JSON.stringify(brokenFiles)}`,
    `Return STRICT JSON: { "title": "双端自愈修复版", "changelog": "修复说明", "files": { "main-brain.mjs": "...", "brain.mjs": "...", "theme.css": "..." } }`,
  ].join("\n");
  const raw = await callUnifiedTextAi(cfg, systemPrompt, userPrompt, opts);
  return parseJsonStrict(raw, unrestrictedMode);
}

export async function callSafeBrainAiText(cfg: AiConfig, prompt: string): Promise<string> {
  const systemPrompt = "You are BitMon's built-in AI inside a self-evolved module. Reply concisely in Simplified Chinese.";
  if (!cfg.enabled || !cfg.textApiKey.trim()) throw new Error("未配置 AI Key");
  if (cfg.textProvider === "gemini") {
    const base = (cfg.textBaseUrl || "https://generativelanguage.googleapis.com/v1beta").replace(/\/+$/, "");
    const model = cfg.textModel || "gemini-2.5-flash";
    const res = await fetch(`${base}/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(cfg.textApiKey.trim())}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: systemPrompt }] },
        contents: [{ role: "user", parts: [{ text: prompt.slice(0, 8000) }] }],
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
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${cfg.textApiKey.trim()}` },
      body: JSON.stringify({ model, messages: [{ role: "system", content: systemPrompt }, { role: "user", content: prompt.slice(0, 8000) }] }),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const d = (await res.json()) as any;
    return String(d?.choices?.[0]?.message?.content || "");
  }
}
