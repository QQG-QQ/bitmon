import { contextBridge, ipcRenderer, webUtils } from "electron";

contextBridge.exposeInMainWorld("bitmonApi", {
  getSnapshot: () => ipcRenderer.invoke("bitmon:snapshot"),
  feedFilePath: (filePath: string) => ipcRenderer.invoke("bitmon:feed-path", filePath),
  feedFileBytes: (name: string, b64: string, size: number) =>
    ipcRenderer.invoke("bitmon:feed-bytes", { name, b64, size }),
  pickAndFeedFile: () => ipcRenderer.invoke("bitmon:pick-file"),
  pickAndFeedDir: () => ipcRenderer.invoke("bitmon:pick-dir"),
  triggerEvolution: () => ipcRenderer.invoke("bitmon:evolve"),
  devolveToNode: (targetId: string) => ipcRenderer.invoke("bitmon:devolve", targetId),
  reskinNodeWithAi: (nodeId: string) => ipcRenderer.invoke("bitmon:reskin", nodeId),
  spawnNewEgg: () => ipcRenderer.invoke("bitmon:new-egg"),
  saveAiConfig: (cfg: unknown) => ipcRenderer.invoke("bitmon:save-ai", cfg),
  testAiText: (cfg: unknown) => ipcRenderer.invoke("bitmon:test-ai", cfg),
  listAiModels: (cfg: unknown) => ipcRenderer.invoke("bitmon:list-models", cfg),
  getToolProficiency: () => ipcRenderer.invoke("tool:proficiency"),
  pickDirPath: () => ipcRenderer.invoke("tool:pick-dir-path"),
  pickFilePath: () => ipcRenderer.invoke("tool:pick-file-path"),
  inspectSystemHealth: (port: number | null) => ipcRenderer.invoke("tool:sys-health", port),
  scanSpaceAndDuplicates: (dirPath: string) => ipcRenderer.invoke("tool:scan-space", dirPath),
  trashFilesSafely: (paths: string[]) => ipcRenderer.invoke("tool:trash-files", paths),
  previewOrganizeDir: (dirPath: string) => ipcRenderer.invoke("tool:org-preview", dirPath),
  executeOrganizePlan: (moves: unknown[]) => ipcRenderer.invoke("tool:org-exec", moves),
  undoLastOrganize: () => ipcRenderer.invoke("tool:org-undo"),
  diagnoseLog: (input: { filePath?: string; rawText?: string }) => ipcRenderer.invoke("tool:diag-log", input),
  analyzeDocOrCode: (input: { filePath?: string; rawText?: string; action: "summary" | "format_json" | "code_review" }) =>
    ipcRenderer.invoke("tool:doc-code", input),
  setAutoForage: (enabled: boolean) => ipcRenderer.invoke("bitmon:set-autorange", enabled),
  tickLife: () => ipcRenderer.invoke("bitmon:tick-life"),
  runArenaBattle: (leftId: string, rightId: string) =>
    ipcRenderer.invoke("bitmon:arena", leftId, rightId),
  equipNodeSkills: (nodeId: string, skillIds: string[]) =>
    ipcRenderer.invoke("bitmon:equip-skills", nodeId, skillIds),
  startManualBattle: (leftId: string, rightId: string) =>
    ipcRenderer.invoke("bitmon:manual-start", leftId, rightId),
  stepManualBattle: (sessionId: string, action: unknown) =>
    ipcRenderer.invoke("bitmon:manual-step", sessionId, action),
  getP2pFighterPayload: () => ipcRenderer.invoke("bitmon:p2p-fighter"),
  startP2pHostBattle: (guest: unknown) => ipcRenderer.invoke("bitmon:p2p-host-start", guest),
  stepP2pHostBattle: (sessionId: string, hostAction: unknown, guestAction: unknown) =>
    ipcRenderer.invoke("bitmon:p2p-host-step", sessionId, hostAction, guestAction),
  settleP2pBattle: (req: unknown) => ipcRenderer.invoke("bitmon:p2p-settle", req),
  getLiveBrain: () => ipcRenderer.invoke("bitmon:brain-get"),
  markLiveBrainBooting: (gen: number) => ipcRenderer.invoke("bitmon:brain-mark-booting", gen),
  markLiveBrainHealthy: (gen: number) => ipcRenderer.invoke("bitmon:brain-mark-healthy", gen),
  setLiveBrainAutoEvolve: (enabled: boolean) => ipcRenderer.invoke("bitmon:brain-set-auto", enabled),
  setLiveBrainUnrestricted: (enabled: boolean) => ipcRenderer.invoke("bitmon:brain-set-unrestricted", enabled),
  setLiveBrainStyle: (style: "incremental" | "radical") => ipcRenderer.invoke("bitmon:brain-set-style", style),
  liveBrainInvokeMain: (channel: string, args: unknown[]) => ipcRenderer.invoke("bitmon:brain-invoke-main", channel, args),
  rollbackLiveBrain: (targetGen: number) => ipcRenderer.invoke("bitmon:brain-rollback", targetGen),
  saveLiveBrainManual: (title: string, changelog: string, files: Record<string, string>) =>
    ipcRenderer.invoke("bitmon:brain-save-manual", title, changelog, files),
  evolveLiveBrain: (userDirective?: string) => ipcRenderer.invoke("bitmon:brain-evolve", userDirective),
  cancelLiveBrain: () => ipcRenderer.invoke("bitmon:brain-cancel"),
  onLiveBrainProgress: (cb: (msg: string) => void) => {
    const handler = (_ev: unknown, msg: string) => cb(msg);
    ipcRenderer.on("bitmon:brain-progress", handler);
    return () => ipcRenderer.removeListener("bitmon:brain-progress", handler);
  },
  repairLiveBrain: (brokenFiles: Record<string, string>, errMsg: string) =>
    ipcRenderer.invoke("bitmon:brain-repair", brokenFiles, errMsg),
  liveBrainStorageGet: (key: string) => ipcRenderer.invoke("bitmon:brain-storage-get", key),
  liveBrainStorageSet: (key: string, val: unknown) => ipcRenderer.invoke("bitmon:brain-storage-set", key, val),
  liveBrainAiText: (prompt: string) => ipcRenderer.invoke("bitmon:brain-ai-text", prompt),
  liveBrainPickReadOnlyFile: () => ipcRenderer.invoke("bitmon:brain-pick-ro-file"),
  getAppInfo: () => ipcRenderer.invoke("bitmon:app-info"),
  openExternalUrl: (url: string) => ipcRenderer.invoke("bitmon:open-external", url),
  checkAppUpdate: () => ipcRenderer.invoke("bitmon:update-check"),
  applyAppUpdate: (info: unknown) => ipcRenderer.invoke("bitmon:update-apply", info),
  onAppUpdateProgress: (cb: (ev: any) => void) => {
    const handler = (_ev: unknown, data: any) => cb(data);
    ipcRenderer.on("bitmon:update-progress", handler);
    return () => ipcRenderer.removeListener("bitmon:update-progress", handler);
  },
  resetAllAppData: () => ipcRenderer.invoke("bitmon:reset-all-data"),
  uninstallAppCompletely: () => ipcRenderer.invoke("bitmon:uninstall-app"),
  getPathForFile: (file: File) => {
    try {
      const p = webUtils.getPathForFile(file);
      if (p) return p;
    } catch {
      // ignore
    }
    return (file as unknown as { path?: string })?.path || "";
  },
  setWindowMode: (mode: "pet" | "ring" | "panel") => ipcRenderer.invoke("win:set-mode", mode),
  getWindowPos: () => ipcRenderer.invoke("win:get-pos"),
  moveWindowTo: (x: number, y: number) => ipcRenderer.invoke("win:move-to", x, y),
  setPinned: (pinned: boolean) => ipcRenderer.invoke("win:set-pinned", pinned),
  minimize: () => ipcRenderer.invoke("win:minimize"),
  close: () => ipcRenderer.invoke("win:close"),
});
