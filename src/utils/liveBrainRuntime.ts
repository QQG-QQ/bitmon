import { ref } from "vue";
import { GameSnapshot, LiveBrainBundle } from "../types";

export interface LiveTabDef {
  id: string;
  label: string;
  render: (container: HTMLElement, ctx: LiveBrainCtx) => (() => void) | void;
}

export interface LiveRingAction {
  id: string;
  label: string;
  onClick: () => void;
}

export type LiveRenderer = (container: HTMLElement, ctx: LiveBrainCtx) => (() => void) | void;

export interface LiveBrainCtx {
  invokeMain: (channel: string, ...args: any[]) => Promise<any>;
  registerTab: (tab: LiveTabDef) => void;
  takeoverRoot: (render: LiveRenderer | null) => void;
  registerRingAction: (act: LiveRingAction) => void;
  registerPetOverlay: (render: LiveRenderer) => void;
  registerStageWidget: (render: LiveRenderer) => void;
  setStageBadge: (text: string) => void;
  onEvent: (name: "feed" | "evolve" | "battle" | "tick", handler: (payload: any) => void) => () => void;
  getSnapshot: () => GameSnapshot | null;
  speak: (msg: string, ms?: number) => void;
  toast: (msg: string) => void;
  storage: {
    get: (key: string) => Promise<any>;
    set: (key: string, val: unknown) => Promise<void>;
  };
  callAiText: (prompt: string) => Promise<string>;
  pickReadOnlyFile: () => Promise<{ name: string; ext: string; sizeBytes: number; text: string } | null>;
}

export interface HostBindings {
  getSnapshot: () => GameSnapshot | null;
  speak: (msg: string, ms?: number) => void;
  toast: (msg: string) => void;
}

export const liveCustomTabs = ref<LiveTabDef[]>([]);
export const liveRingActions = ref<LiveRingAction[]>([]);
export const livePetOverlays = ref<LiveRenderer[]>([]);
export const liveStageWidgets = ref<LiveRenderer[]>([]);
export const liveRootTakeover = ref<LiveRenderer | null>(null);
export const liveStageBadge = ref<string>("");
export const liveRuntimeError = ref<string>("");

let activeCleanup: (() => void) | null = null;
let activeBlobUrls: string[] = [];
let activeCtx: LiveBrainCtx | null = null;
const eventMap = new Map<string, Set<(payload: any) => void>>();

const STYLE_TAG_ID = "bitmon-live-brain-style";

export function getActiveLiveCtx(): LiveBrainCtx | null {
  return activeCtx;
}

export function releaseRootTakeover(): void {
  liveRootTakeover.value = null;
}

export function emitLiveBrainEvent(
  name: "feed" | "evolve" | "battle" | "tick",
  payload: any
): void {
  const set = eventMap.get(name);
  if (!set) return;
  for (const fn of Array.from(set)) {
    try {
      fn(payload);
    } catch (err: any) {
      liveRuntimeError.value = `事件回调(${name})报错: ${err?.message || err}`;
    }
  }
}

export function unmountLiveBrain(): void {
  if (activeCleanup) {
    try { activeCleanup(); } catch { /* ignore */ }
    activeCleanup = null;
  }
  eventMap.clear();
  liveCustomTabs.value = [];
  liveRingActions.value = [];
  livePetOverlays.value = [];
  liveStageWidgets.value = [];
  liveRootTakeover.value = null;
  liveStageBadge.value = "";
  for (const url of activeBlobUrls) {
    try { URL.revokeObjectURL(url); } catch { /* ignore */ }
  }
  activeBlobUrls = [];
  const styleEl = document.getElementById(STYLE_TAG_ID);
  if (styleEl) styleEl.textContent = "";
}

function injectThemeCss(css: string): void {
  let el = document.getElementById(STYLE_TAG_ID) as HTMLStyleElement | null;
  if (!el) {
    el = document.createElement("style");
    el.id = STYLE_TAG_ID;
    document.head.appendChild(el);
  }
  el.textContent = css || "";
}

async function importMultiFileBrain(files: Record<string, string>): Promise<any> {
  const urlMap = new Map<string, string>();
  const jsNames = Object.keys(files).filter((n) => /\.(mjs|js)$/.test(n) && n !== "brain.mjs" && n !== "main-brain.mjs");

  for (const name of jsNames) {
    const blob = new Blob([files[name]], { type: "text/javascript" });
    const url = URL.createObjectURL(blob);
    urlMap.set(name, url);
    activeBlobUrls.push(url);
  }

  let entryCode = files["brain.mjs"] || "";
  for (const [name, blobUrl] of urlMap.entries()) {
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    entryCode = entryCode.replace(
      new RegExp(`(["'])\\.\\/${escaped}\\1`, "g"),
      `$1${blobUrl}$1`
    );
  }

  const entryBlob = new Blob([entryCode], { type: "text/javascript" });
  const entryUrl = URL.createObjectURL(entryBlob);
  activeBlobUrls.push(entryUrl);
  return import(/* @vite-ignore */ entryUrl);
}

async function tryMountOnce(bundle: LiveBrainBundle, host: HostBindings): Promise<void> {
  unmountLiveBrain();
  liveRuntimeError.value = "";
  await window.bitmonApi.markLiveBrainBooting(bundle.manifest.currentGen);

  injectThemeCss(bundle.files["theme.css"] || "");

  const ctx: LiveBrainCtx = {
    invokeMain: (channel: string, ...args: any[]) => window.bitmonApi.liveBrainInvokeMain(channel, args),
    registerTab(tab) {
      if (!tab || !tab.id || typeof tab.render !== "function") return;
      const cleanId = `live:${String(tab.id).replace(/^live:/, "")}`;
      const existing = liveCustomTabs.value.findIndex((t) => t.id === cleanId);
      const item: LiveTabDef = {
        id: cleanId,
        label: String(tab.label || "进化功能").slice(0, 24),
        render: tab.render,
      };
      if (existing >= 0) {
        const copy = [...liveCustomTabs.value];
        copy[existing] = item;
        liveCustomTabs.value = copy;
      } else {
        liveCustomTabs.value = [...liveCustomTabs.value, item];
      }
    },
    takeoverRoot(render) {
      liveRootTakeover.value = typeof render === "function" ? render : null;
    },
    registerRingAction(act) {
      if (!act || !act.id || typeof act.onClick !== "function") return;
      liveRingActions.value = [
        ...liveRingActions.value.filter((a) => a.id !== act.id),
        { id: String(act.id), label: String(act.label || "扩展").slice(0, 18), onClick: act.onClick },
      ];
    },
    registerPetOverlay(render) {
      if (typeof render === "function") {
        livePetOverlays.value = [...livePetOverlays.value, render];
      }
    },
    registerStageWidget(render) {
      if (typeof render === "function") {
        liveStageWidgets.value = [...liveStageWidgets.value, render];
      }
    },
    setStageBadge(text) {
      liveStageBadge.value = String(text || "").slice(0, 48);
    },
    onEvent(name, handler) {
      if (typeof handler !== "function") return () => {};
      let set = eventMap.get(name);
      if (!set) {
        set = new Set();
        eventMap.set(name, set);
      }
      set.add(handler);
      return () => { set?.delete(handler); };
    },
    getSnapshot: host.getSnapshot,
    speak: host.speak,
    toast: host.toast,
    storage: {
      get: (key: string) => window.bitmonApi.liveBrainStorageGet(key),
      set: (key: string, val: unknown) => window.bitmonApi.liveBrainStorageSet(key, val),
    },
    callAiText: (prompt: string) => window.bitmonApi.liveBrainAiText(prompt),
    pickReadOnlyFile: () => window.bitmonApi.liveBrainPickReadOnlyFile(),
  };
  activeCtx = ctx;

  const mod = await importMultiFileBrain(bundle.files);
  const mountFn = typeof mod.mount === "function" ? mod.mount : typeof mod.default === "function" ? mod.default : null;
  if (!mountFn) throw new Error("brain.mjs 未导出合法的 mount(ctx) 函数");
  const cleanup = await mountFn(ctx);
  if (typeof cleanup === "function") activeCleanup = cleanup;
  await window.bitmonApi.markLiveBrainHealthy(bundle.manifest.currentGen);
}

export async function mountLiveBrainWithSelfHeal(
  initialBundle: LiveBrainBundle,
  host: HostBindings,
  opts: { allowAiRepair: boolean; onRepairStatus?: (msg: string) => void }
): Promise<{
  bundle: LiveBrainBundle;
  ok: boolean;
  repaired: boolean;
  rolledBack: boolean;
  error?: string;
}> {
  let bundle = initialBundle;
  let lastErr = "";

  for (let attempt = 0; attempt <= (opts.allowAiRepair ? 3 : 0); attempt++) {
    try {
      await tryMountOnce(bundle, host);
      return { bundle, ok: true, repaired: attempt > 0, rolledBack: false };
    } catch (err: any) {
      lastErr = err?.stack || err?.message || String(err);
      liveRuntimeError.value = lastErr;
      unmountLiveBrain();
      if (!opts.allowAiRepair || attempt >= 3) break;
      opts.onRepairStatus?.(`🔧 前端活体异常，AI 正在进行第 ${attempt + 1}/3 次双端自愈修复…`);
      try {
        bundle = await window.bitmonApi.repairLiveBrain(bundle.files, lastErr);
      } catch (repErr: any) {
        lastErr = `${lastErr}\nAI 自愈请求失败: ${repErr?.message || repErr}`;
        break;
      }
    }
  }

  const safeGen = initialBundle.manifest.lastHealthyGen ?? 0;
  try {
    const safeBundle = await window.bitmonApi.rollbackLiveBrain(safeGen);
    await tryMountOnce(safeBundle, host);
    return { bundle: safeBundle, ok: false, repaired: false, rolledBack: true, error: lastErr };
  } catch {
    const gen0 = await window.bitmonApi.rollbackLiveBrain(0);
    await tryMountOnce(gen0, host);
    return { bundle: gen0, ok: false, repaired: false, rolledBack: true, error: lastErr };
  }
}
