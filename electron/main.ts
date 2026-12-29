import fs from "node:fs";
import path from "node:path";
import * as electronMod from "electron";
import { app, BrowserWindow, dialog, ipcMain, nativeImage, net, screen, session, shell } from "electron";
import { fetchAvailableModels, testTextConnection } from "./core/ai";
import { BitMonEngine } from "./core/engine";
import { callSafeBrainAiText, evolveLiveBrainWithAi, LiveBrainManager, repairLiveBrainWithAi } from "./core/liveBrain";
import { checkGithubUpdate, downloadAndVerifyUpdate, getPortableExePath, isSafeBitmonUserDataDir, spawnWindowsFullUninstall, spawnWindowsSelfReplace, UpdateCheckResult } from "./core/updater";
import {
  analyzeDocOrCode,
  computeProficiencies,
  diagnoseLogOrText,
  executeOrganizePlan,
  inspectSystemHealth,
  OrganizeMoveItem,
  previewOrganizeDirectory,
  scanSpaceAndDuplicates,
  undoLastOrganize,
} from "./core/tools";
import { AiConfig } from "./core/types";

type WindowMode = "pet" | "ring" | "panel";

const MODE_LAYOUT: Record<WindowMode, { w: number; h: number; ax: number; ay: number }> = {
  pet: { w: 232, h: 256, ax: 116, ay: 144 },
  ring: { w: 436, h: 364, ax: 218, ay: 188 },
  panel: { w: 920, h: 600, ax: 156, ay: 208 },
};

let mainWin: BrowserWindow | null = null;
let currentMode: WindowMode = "pet";
let engine: BitMonEngine;
let liveBrain: LiveBrainManager;
let brainAbortController: AbortController | null = null;

function decodeBufferToRgba(buf: Buffer): { width: number; height: number; rgba: Uint8Array } {
  const img = nativeImage.createFromBuffer(buf);
  const { width, height } = img.getSize();
  if (width === 0 || height === 0) {
    throw new Error("无法解码外部图像尺寸");
  }
  const bgra = img.toBitmap();
  const rgba = new Uint8Array(width * height * 4);
  for (let i = 0; i < rgba.length; i += 4) {
    rgba[i] = bgra[i + 2];
    rgba[i + 1] = bgra[i + 1];
    rgba[i + 2] = bgra[i];
    rgba[i + 3] = bgra[i + 3];
  }
  return { width, height, rgba };
}


async function rasterizeSvgInWindow(safeSvg: string): Promise<{ width: number; height: number; rgba: Uint8Array }> {
  if (!mainWin || mainWin.isDestroyed()) {
    throw new Error("渲染窗口不可用，无法光栅化 SVG");
  }
  const script = `(() => new Promise((resolve, reject) => {
    try {
      const svgText = ${JSON.stringify(safeSvg)};
      const blob = new Blob([svgText], { type: "image/svg+xml;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const img = new Image();
      img.onload = () => {
        try {
          const c = document.createElement("canvas");
          c.width = 256; c.height = 256;
          const ctx = c.getContext("2d");
          ctx.clearRect(0, 0, 256, 256);
          ctx.drawImage(img, 0, 0, 256, 256);
          URL.revokeObjectURL(url);
          resolve(c.toDataURL("image/png").split(",")[1]);
        } catch (e) { URL.revokeObjectURL(url); reject(String(e)); }
      };
      img.onerror = () => { URL.revokeObjectURL(url); reject("SVG 图像加载失败"); };
      img.src = url;
    } catch (e) { reject(String(e)); }
  }))()`;
  const pngB64: string = await mainWin.webContents.executeJavaScript(script, true);
  return decodeBufferToRgba(Buffer.from(pngB64, "base64"));
}

function setWindowMode(nextMode: WindowMode): void {
  if (!mainWin || nextMode === currentMode) return;
  const oldBounds = mainWin.getBounds();
  const prev = MODE_LAYOUT[currentMode];
  const next = MODE_LAYOUT[nextMode];

  const anchorScreenX = oldBounds.x + prev.ax;
  const anchorScreenY = oldBounds.y + prev.ay;
  let nx = Math.round(anchorScreenX - next.ax);
  let ny = Math.round(anchorScreenY - next.ay);

  const disp = screen.getDisplayNearestPoint({ x: anchorScreenX, y: anchorScreenY });
  const wa = disp.workArea;
  nx = Math.max(wa.x, Math.min(wa.x + wa.width - next.w, nx));
  ny = Math.max(wa.y, Math.min(wa.y + wa.height - next.h, ny));

  currentMode = nextMode;
  mainWin.setResizable(nextMode === "panel");
  mainWin.setBounds({ x: nx, y: ny, width: next.w, height: next.h }, false);
}

function createWindow(): void {
  const iconPath = path.join(__dirname, "..", "assets", process.platform === "win32" ? "icon.ico" : "icon.png");
  const init = MODE_LAYOUT.pet;
  const wa = screen.getPrimaryDisplay().workArea;

  mainWin = new BrowserWindow({
    x: wa.x + wa.width - init.w - 48,
    y: wa.y + wa.height - init.h - 48,
    width: init.w,
    height: init.h,
    frame: false,
    transparent: true,
    hasShadow: false,
    resizable: false,
    alwaysOnTop: true,
    skipTaskbar: false,
    backgroundColor: "#00000000",
    icon: iconPath,
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  mainWin.webContents.on("will-navigate", (ev) => {
    ev.preventDefault();
  });

  if (process.env.VITE_DEV_SERVER_URL) {
    mainWin.loadURL(process.env.VITE_DEV_SERVER_URL);
  } else {
    mainWin.loadFile(path.join(__dirname, "..", "dist", "index.html"));
  }
}

async function mountMainBrainSafe(allowAiRepair: boolean): Promise<void> {
  let status = await liveBrain.mountMainBrain(engine, electronMod, () => mainWin);
  if (status.ok) return;
  const snap = engine.snapshot();
  if (allowAiRepair && snap.aiConfig.enabled) {
    for (let i = 0; i < 3; i++) {
      try {
        const cur = liveBrain.getBundle();
        const fixed = await repairLiveBrainWithAi(
          snap.aiConfig,
          cur.files,
          `Main-process mountMain error: ${status.error || "unknown"}`,
          cur.manifest.unrestrictedMode
        );
        liveBrain.commitGeneration(fixed.title, fixed.changelog, `主进程自愈修复(${i + 1}/3)`, fixed.files);
        status = await liveBrain.mountMainBrain(engine, electronMod, () => mainWin);
        if (status.ok) return;
      } catch {
        break;
      }
    }
  }
  const safeGen = liveBrain.getBundle().manifest.lastHealthyGen ?? 0;
  liveBrain.rollbackTo(safeGen);
  await liveBrain.mountMainBrain(engine, electronMod, () => mainWin);
}

app.whenReady().then(async () => {
  const dbPath = path.join(app.getPath("userData"), "bitmon-data.json");
  engine = new BitMonEngine(dbPath, decodeBufferToRgba, rasterizeSvgInWindow);
  liveBrain = new LiveBrainManager(app.getPath("userData"), engine.snapshot().currentNode.id);
  await mountMainBrainSafe(false);

  ipcMain.handle("bitmon:snapshot", () => engine.snapshot());
  ipcMain.handle("bitmon:feed-path", (_ev, filePath: string) => engine.feedFilePath(filePath));
  ipcMain.handle("bitmon:feed-bytes", (_ev, payload: { name: string; b64: string; size: number }) =>
    engine.feedRawBytes(payload.name, Buffer.from(payload.b64, "base64"), payload.size)
  );
  ipcMain.handle("bitmon:pick-file", async () => {
    if (!mainWin) return null;
    const res = await dialog.showOpenDialog(mainWin, {
      title: "选择要投喂给 BitMon 的文件",
      properties: ["openFile"],
    });
    if (res.canceled || res.filePaths.length === 0) return null;
    return engine.feedFilePath(res.filePaths[0]);
  });
  ipcMain.handle("bitmon:pick-dir", async () => {
    if (!mainWin) return null;
    const res = await dialog.showOpenDialog(mainWin, {
      title: "选择要投喂给 BitMon 的文件夹",
      properties: ["openDirectory"],
    });
    if (res.canceled || res.filePaths.length === 0) return null;
    return engine.feedFilePath(res.filePaths[0]);
  });
  ipcMain.handle("bitmon:evolve", async () => {
    const prevNode = engine.snapshot().currentNode;
    const res = await engine.triggerEvolution();
    liveBrain.inheritFromParent(prevNode.id, res.newNode.id, prevNode.speciesName);
    liveBrain.setActiveMonster(res.newNode.id);
    await mountMainBrainSafe(false);
    return res;
  });
  ipcMain.handle("bitmon:devolve", async (_ev, targetId: string) => {
    const snap = engine.devolveToNode(targetId);
    liveBrain.setActiveMonster(snap.currentNode.id);
    await mountMainBrainSafe(false);
    return snap;
  });
  ipcMain.handle("bitmon:reskin", (_ev, nodeId: string) => engine.reskinNodeWithAi(nodeId));
  ipcMain.handle("bitmon:new-egg", async () => {
    const snap = engine.spawnNewEgg();
    liveBrain.setActiveMonster(snap.currentNode.id);
    await mountMainBrainSafe(false);
    return snap;
  });
  ipcMain.handle("bitmon:save-ai", (_ev, cfg: AiConfig) => engine.saveAiConfig(cfg));
  ipcMain.handle("bitmon:test-ai", (_ev, cfg: AiConfig) => testTextConnection(cfg));
  ipcMain.handle("bitmon:list-models", (_ev, cfg: AiConfig) => fetchAvailableModels(cfg));
  ipcMain.handle("tool:proficiency", () => {
    const snap = engine.snapshot();
    return computeProficiencies(snap.currentNode, snap.recentFeeds);
  });
  ipcMain.handle("tool:pick-dir-path", async () => {
    if (!mainWin) return null;
    const res = await dialog.showOpenDialog(mainWin, { properties: ["openDirectory"] });
    return res.canceled || !res.filePaths.length ? null : res.filePaths[0];
  });
  ipcMain.handle("tool:pick-file-path", async () => {
    if (!mainWin) return null;
    const res = await dialog.showOpenDialog(mainWin, { properties: ["openFile"] });
    return res.canceled || !res.filePaths.length ? null : res.filePaths[0];
  });
  ipcMain.handle("tool:sys-health", async (_ev, port: number | null) => {
    const snap = engine.snapshot();
    const prof = computeProficiencies(snap.currentNode, snap.recentFeeds);
    return inspectSystemHealth(port, prof.sysInspector.level, snap.currentNode.speciesName);
  });
  ipcMain.handle("tool:scan-space", (_ev, dirPath: string) => {
    const snap = engine.snapshot();
    const prof = computeProficiencies(snap.currentNode, snap.recentFeeds);
    return scanSpaceAndDuplicates(dirPath, prof.spaceHunter.level, snap.currentNode.speciesName);
  });
  ipcMain.handle("tool:trash-files", async (_ev, paths: string[]) => {
    let trashed = 0;
    for (const fp of paths) {
      try {
        await shell.trashItem(fp);
        trashed++;
      } catch {
        // skip
      }
    }
    return { trashed };
  });
  ipcMain.handle("tool:org-preview", (_ev, dirPath: string) => {
    const snap = engine.snapshot();
    return previewOrganizeDirectory(dirPath, snap.currentNode.speciesName);
  });
  ipcMain.handle("tool:org-exec", (_ev, moves: OrganizeMoveItem[]) => executeOrganizePlan(moves));
  ipcMain.handle("tool:org-undo", () => undoLastOrganize());
  ipcMain.handle("tool:diag-log", async (_ev, input: { filePath?: string; rawText?: string }) => {
    const snap = engine.snapshot();
    const prof = computeProficiencies(snap.currentNode, snap.recentFeeds);
    return diagnoseLogOrText(input, snap.aiConfig, snap.currentNode.speciesName, prof.logDoctor.level);
  });
  ipcMain.handle("tool:doc-code", async (_ev, input: { filePath?: string; rawText?: string; action: "summary" | "format_json" | "code_review" }) => {
    const snap = engine.snapshot();
    const prof = computeProficiencies(snap.currentNode, snap.recentFeeds);
    return analyzeDocOrCode(input, snap.aiConfig, snap.currentNode.speciesName, prof.docCoder.level);
  });
  ipcMain.handle("bitmon:set-autorange", (_ev, enabled: boolean) => engine.setAutoForage(enabled));
  ipcMain.handle("bitmon:tick-life", () => engine.tickLife());
  ipcMain.handle("bitmon:arena", (_ev, leftId: string, rightId: string) =>
    engine.runArenaBattle(leftId, rightId)
  );
  ipcMain.handle("bitmon:equip-skills", (_ev, nodeId: string, skillIds: string[]) =>
    engine.equipNodeSkills(nodeId, skillIds)
  );
  ipcMain.handle("bitmon:manual-start", (_ev, leftId: string, rightId: string) =>
    engine.startManualBattle(leftId, rightId)
  );
  ipcMain.handle("bitmon:manual-step", (_ev, sessionId: string, action: { type: "basic" | "skill" | "auto"; skillIndex?: number }) =>
    engine.stepManualBattle(sessionId, action)
  );
  ipcMain.handle("bitmon:p2p-fighter", () => engine.getP2pFighterPayload());
  ipcMain.handle("bitmon:p2p-host-start", (_ev, guest: any) => engine.startP2pHostBattle(guest));
  ipcMain.handle("bitmon:p2p-host-step", (_ev, sessionId: string, hostAction: any, guestAction: any) =>
    engine.stepP2pHostBattle(sessionId, hostAction, guestAction)
  );
  ipcMain.handle("bitmon:p2p-settle", (_ev, req: any) => engine.settleP2pBattle(req));
  ipcMain.handle("bitmon:brain-get", () => {
    liveBrain.setActiveMonster(engine.snapshot().currentNode.id);
    return liveBrain.getBundle();
  });
  ipcMain.handle("bitmon:brain-mark-booting", (_ev, gen: number) => liveBrain.markBooting(gen));
  ipcMain.handle("bitmon:brain-mark-healthy", (_ev, gen: number) => liveBrain.markHealthy(gen));
  ipcMain.handle("bitmon:brain-set-auto", (_ev, enabled: boolean) => liveBrain.setAutoEvolve(enabled));
  ipcMain.handle("bitmon:brain-set-unrestricted", (_ev, enabled: boolean) => liveBrain.setUnrestrictedMode(enabled));
  ipcMain.handle("bitmon:brain-set-style", (_ev, style: "incremental" | "radical") => liveBrain.setEvolutionStyle(style));
  ipcMain.handle("bitmon:brain-invoke-main", (_ev, channel: string, args: any[]) =>
    liveBrain.invokeCustomIpc(channel, args)
  );
  ipcMain.handle("bitmon:brain-rollback", async (_ev, targetGen: number) => {
    liveBrain.rollbackTo(targetGen);
    await mountMainBrainSafe(false);
    return liveBrain.getBundle();
  });
  ipcMain.handle("bitmon:brain-save-manual", async (_ev, title: string, changelog: string, files: Record<string, string>) => {
    liveBrain.commitGeneration(title, changelog, "手动编辑双端活体代码", files);
    await mountMainBrainSafe(false);
    return liveBrain.getBundle();
  });
  ipcMain.handle("bitmon:brain-cancel", () => {
    if (brainAbortController) {
      brainAbortController.abort();
      brainAbortController = null;
    }
  });
  ipcMain.handle("bitmon:brain-evolve", async (_ev, userDirective?: string) => {
    if (brainAbortController) brainAbortController.abort();
    brainAbortController = new AbortController();
    const sendProgress = (msg: string) => {
      try { mainWin?.webContents.send("bitmon:brain-progress", msg); } catch { /* ignore */ }
    };
    try {
      const snap = engine.snapshot();
      const cur = liveBrain.getBundle();
      const out = await evolveLiveBrainWithAi(
        snap.aiConfig,
        snap,
        cur.files,
        cur.manifest.currentGen,
        cur.manifest.unrestrictedMode,
        cur.manifest.evolutionStyle || "incremental",
        userDirective,
        { signal: brainAbortController.signal, onProgress: sendProgress }
      );
      const trigger = userDirective?.trim()
        ? `灵感引导: ${userDirective.trim().slice(0, 48)}`
        : `S${snap.currentNode.stage} ${snap.currentNode.speciesName} 数据自主进化`;
      liveBrain.commitGeneration(out.title, out.changelog, trigger, out.files);
      await mountMainBrainSafe(true);
      return liveBrain.getBundle();
    } catch (err: any) {
      if (err?.name === "AbortError") {
        throw new Error("已手动取消本次自主进化");
      }
      throw err;
    } finally {
      brainAbortController = null;
    }
  });
  ipcMain.handle("bitmon:brain-repair", async (_ev, brokenFiles: Record<string, string>, errMsg: string) => {
    if (brainAbortController) brainAbortController.abort();
    brainAbortController = new AbortController();
    const sendProgress = (msg: string) => {
      try { mainWin?.webContents.send("bitmon:brain-progress", msg); } catch { /* ignore */ }
    };
    try {
      const snap = engine.snapshot();
      const cur = liveBrain.getBundle();
      const out = await repairLiveBrainWithAi(
        snap.aiConfig,
        brokenFiles,
        errMsg,
        cur.manifest.unrestrictedMode,
        { signal: brainAbortController.signal, onProgress: sendProgress }
      );
      liveBrain.commitGeneration(out.title, out.changelog, "双端运行时崩溃 AI 自愈修复", out.files);
      await mountMainBrainSafe(true);
      return liveBrain.getBundle();
    } catch (err: any) {
      if (err?.name === "AbortError") {
        throw new Error("已手动取消 AI 自愈修复");
      }
      throw err;
    } finally {
      brainAbortController = null;
    }
  });
  ipcMain.handle("bitmon:brain-storage-get", (_ev, key: string) => {
    const all = liveBrain.getStorageAll();
    return all[key];
  });
  ipcMain.handle("bitmon:brain-storage-set", (_ev, key: string, val: unknown) => {
    liveBrain.setStorageKey(key, val);
  });
  ipcMain.handle("bitmon:brain-ai-text", async (_ev, prompt: string) => {
    const snap = engine.snapshot();
    return callSafeBrainAiText(snap.aiConfig, String(prompt || ""));
  });
  ipcMain.handle("bitmon:brain-pick-ro-file", async () => {
    const res = await dialog.showOpenDialog({ properties: ["openFile"] });
    if (res.canceled || res.filePaths.length === 0) return null;
    const fp = res.filePaths[0];
    const name = path.basename(fp);
    const lower = name.toLowerCase();
    if (lower === ".env" || lower.startsWith(".env.") || lower.endsWith(".pem") || lower.endsWith(".key") || lower.includes("secret") || lower.includes("credential")) {
      throw new Error("隐私护盾拦截：该敏感文件不允许读入活体模块");
    }
    const stat = fs.statSync(fp);
    const fd = fs.openSync(fp, "r");
    try {
      const cap = Math.min(stat.size, 65_536);
      const buf = Buffer.alloc(cap);
      fs.readSync(fd, buf, 0, cap, 0);
      return {
        name,
        ext: path.extname(name).replace(/^\./, "").toLowerCase() || "bin",
        sizeBytes: stat.size,
        text: buf.toString("utf8"),
      };
    } finally {
      fs.closeSync(fd);
    }
  });

  ipcMain.handle("bitmon:app-info", () => ({
    version: app.getVersion(),
    userDataDir: app.getPath("userData"),
    portableExePath: getPortableExePath(),
  }));

  ipcMain.handle("bitmon:open-external", (_ev, url: string) => {
    if (typeof url === "string" && /^https:\/\/github\.com\//i.test(url)) {
      return shell.openExternal(url);
    }
    return undefined;
  });

  ipcMain.handle("bitmon:update-check", async () => {
    const fetchFn = (net && typeof net.fetch === "function" ? net.fetch.bind(net) : fetch) as typeof fetch;
    return checkGithubUpdate(app.getVersion(), fetchFn);
  });

  ipcMain.handle("bitmon:update-apply", async (_ev, info: UpdateCheckResult) => {
    const fetchFn = (net && typeof net.fetch === "function" ? net.fetch.bind(net) : fetch) as typeof fetch;
    const sendProg = (ev: any) => {
      try { mainWin?.webContents.send("bitmon:update-progress", ev); } catch { /* ignore */ }
    };
    const { stagedExePath, sha256 } = await downloadAndVerifyUpdate(info, fetchFn, sendProg);
    const targetExe = getPortableExePath();
    if (process.platform === "win32" && targetExe) {
      sendProg({ stage: "applying", pct: 100, message: "校验通过！正在关闭当前版本并替换为新版重启…" });
      await liveBrain.unmountMainBrain();
      spawnWindowsSelfReplace(stagedExePath, targetExe);
      setTimeout(() => app.exit(0), 250);
      return { applied: true, stagedExePath, sha256 };
    }
    shell.showItemInFolder(stagedExePath);
    return { applied: false, stagedExePath, sha256 };
  });

  ipcMain.handle("bitmon:reset-all-data", async () => {
    const userDataDir = app.getPath("userData");
    const ret = await dialog.showMessageBox(mainWin!, {
      type: "warning",
      buttons: ["取消", "确认清空并重置"],
      defaultId: 0,
      cancelId: 0,
      title: "清空全部数据并重置 BitMon",
      message: "确定要清空所有怪兽存档、进化图谱、AI 配置与活体源码吗？",
      detail: `将清理目录：${userDataDir}
清空后程序将自动重启并恢复出厂初始比特蛋，此操作不可撤销。`,
    });
    if (ret.response !== 1) return { cancelled: true };

    await liveBrain.unmountMainBrain();
    try { await session.defaultSession.clearStorageData(); } catch { /* ignore */ }
    try { await session.defaultSession.clearCache(); } catch { /* ignore */ }

    const dbFile = path.join(userDataDir, "bitmon-data.json");
    const brainDir = path.join(userDataDir, "live-brain");
    try { if (fs.existsSync(dbFile)) fs.unlinkSync(dbFile); } catch { /* ignore */ }
    try { if (fs.existsSync(brainDir)) fs.rmSync(brainDir, { recursive: true, force: true }); } catch { /* ignore */ }

    app.relaunch();
    app.exit(0);
    return { cancelled: false };
  });

  ipcMain.handle("bitmon:uninstall-app", async () => {
    const userDataDir = app.getPath("userData");
    const portableExe = getPortableExePath();
    if (!isSafeBitmonUserDataDir(userDataDir)) {
      throw new Error(`数据目录安全校验失败: ${userDataDir}`);
    }
    const detailLines = [
      `1. 彻底删除程序全部数据与缓存目录：
   ${userDataDir}`,
      portableExe
        ? `2. 删除当前便携程序本体：
   ${portableExe}`
        : `2. 当前为开发/解压运行模式，仅清理数据目录，请手动删除程序文件夹。`,
      "\n此操作不可恢复，确定要彻底卸载 BitMon 吗？",
    ];
    const ret = await dialog.showMessageBox(mainWin!, {
      type: "warning",
      buttons: ["取消", "彻底卸载并清除所有数据"],
      defaultId: 0,
      cancelId: 0,
      title: "彻底卸载 BitMon",
      message: "即将彻底卸载 BitMon 并清除本机全部数据",
      detail: detailLines.join("\n"),
    });
    if (ret.response !== 1) return { cancelled: true };

    await liveBrain.unmountMainBrain();
    try { await session.defaultSession.clearStorageData(); } catch { /* ignore */ }
    try { await session.defaultSession.clearCache(); } catch { /* ignore */ }

    spawnWindowsFullUninstall(userDataDir, portableExe);
    setTimeout(() => app.exit(0), 200);
    return { cancelled: false };
  });

  ipcMain.handle("win:set-mode", (_ev, mode: WindowMode) => setWindowMode(mode));
  ipcMain.handle("win:get-pos", () => {
    if (!mainWin) return { x: 0, y: 0 };
    const b = mainWin.getBounds();
    return { x: b.x, y: b.y };
  });
  ipcMain.handle("win:move-to", (_ev, x: number, y: number) => {
    if (!mainWin) return;
    mainWin.setPosition(Math.round(x), Math.round(y), false);
  });
  ipcMain.handle("win:set-pinned", (_ev, pinned: boolean) => {
    mainWin?.setAlwaysOnTop(pinned);
  });
  ipcMain.handle("win:minimize", () => mainWin?.minimize());
  ipcMain.handle("win:close", () => mainWin?.close());

  createWindow();
});

app.on("window-all-closed", () => {
  app.quit();
});

app.on("before-quit", () => {
  if (liveBrain) void liveBrain.unmountMainBrain();
});
