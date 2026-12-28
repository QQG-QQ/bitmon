import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { AiConfig, FeedLogEntry, MonsterNode } from "./types";

const execFileAsync = promisify(execFile);

export interface ToolProficiency {
  sysInspector: { level: number; xp: number; nextXp: number; title: string };
  spaceHunter: { level: number; xp: number; nextXp: number; title: string };
  logDoctor: { level: number; xp: number; nextXp: number; title: string };
  organizer: { level: number; xp: number; nextXp: number; title: string };
  docCoder: { level: number; xp: number; nextXp: number; title: string };
}

export interface SystemHealthReport {
  memoryTotalGb: number;
  memoryUsedGb: number;
  memoryUsedPct: number;
  cpuCores: number;
  disks: Array<{ name: string; freeGb: number; totalGb: number; usedPct: number }>;
  topProcesses: Array<{ name: string; pid: number; memMb: number }>;
  portResult: string | null;
  monsterComment: string;
}

export interface SpaceScanReport {
  dirPath: string;
  scannedFiles: number;
  largestFiles: Array<{ path: string; name: string; sizeBytes: number }>;
  duplicateGroups: Array<{
    hash: string;
    sizeBytes: number;
    files: Array<{ path: string; name: string }>;
  }>;
  monsterComment: string;
}

export interface OrganizeMoveItem {
  from: string;
  to: string;
  fileName: string;
  category: string;
}

export interface OrganizePreview {
  dirPath: string;
  moves: OrganizeMoveItem[];
  skippedCount: number;
  monsterComment: string;
}

export interface DiagnosticReport {
  title: string;
  offlineSummary: string;
  highlights: string[];
  aiAdvice: string | null;
  formattedOutput?: string | null;
  monsterComment: string;
}

let lastOrganizeMoves: OrganizeMoveItem[] = [];

export function computeProficiencies(node: MonsterNode, feeds: FeedLogEntry[]): ToolProficiency {
  const countAxes = (axes: string[]) =>
    feeds.filter((f) => axes.includes(f.dominantAxis)).length;

  const make = (xp: number) => {
    const bonus = xp + node.stage * 2;
    const level = bonus >= 20 ? 5 : bonus >= 12 ? 4 : bonus >= 7 ? 3 : bonus >= 3 ? 2 : 1;
    const thresholds = [0, 3, 7, 12, 20, 20];
    const titles = ["", "Lv.1 见习", "Lv.2 熟练", "Lv.3 专家", "Lv.4 精英", "Lv.5 大师"];
    return { level, xp: bonus, nextXp: thresholds[level], title: titles[level] };
  };

  return {
    sysInspector: make(countAxes(["SYS"])),
    spaceHunter: make(countAxes(["ENT"])),
    logDoctor: make(countAxes(["GLT"])),
    organizer: make(countAxes(["MED"])),
    docCoder: make(countAxes(["DOC", "SCR"])),
  };
}

export async function inspectSystemHealth(
  portQuery: number | null,
  level: number,
  monsterName: string
): Promise<SystemHealthReport> {
  const totalBytes = os.totalmem();
  const freeBytes = os.freemem();
  const usedBytes = Math.max(0, totalBytes - freeBytes);
  const memoryTotalGb = +(totalBytes / 1073741824).toFixed(1);
  const memoryUsedGb = +(usedBytes / 1073741824).toFixed(1);
  const memoryUsedPct = Math.round((usedBytes / Math.max(1, totalBytes)) * 100);
  const cpuCores = os.cpus().length;
  const topLimit = Math.min(20, 6 + level * 3);

  let disks: SystemHealthReport["disks"] = [];
  let topProcesses: SystemHealthReport["topProcesses"] = [];
  let portResult: string | null = null;

  if (process.platform === "win32") {
    const portLine =
      portQuery && Number.isInteger(portQuery) && portQuery >= 1 && portQuery <= 65535
        ? `$conns = Get-NetTCPConnection -LocalPort ${portQuery} -ErrorAction SilentlyContinue | Select-Object -First 3 LocalAddress,LocalPort,State,OwningProcess; $pinfo = @(); foreach($c in $conns){ $pn = (Get-Process -Id $c.OwningProcess -ErrorAction SilentlyContinue).ProcessName; $pinfo += "$($c.LocalAddress):$($c.LocalPort) [$($c.State)] PID=$($c.OwningProcess) ($pn)" };`
        : `$pinfo = @();`;

    const ps = `
      $d = Get-PSDrive -PSProvider FileSystem | Where-Object { $_.Used -ne $null -and $_.Free -ne $null } | ForEach-Object { [PSCustomObject]@{ name=$_.Name; freeGb=[math]::Round($_.Free/1GB,1); totalGb=[math]::Round(($_.Used+$_.Free)/1GB,1) } };
      $p = Get-Process | Sort-Object WorkingSet64 -Descending | Select-Object -First ${topLimit} | ForEach-Object { [PSCustomObject]@{ name=$_.ProcessName; pid=$_.Id; memMb=[math]::Round($_.WorkingSet64/1MB,1) } };
      ${portLine}
      [PSCustomObject]@{ disks=@($d); procs=@($p); port=@($pinfo) } | ConvertTo-Json -Depth 4 -Compress
    `;
    try {
      const { stdout } = await execFileAsync(
        "powershell.exe",
        ["-NoProfile", "-NonInteractive", "-Command", ps],
        { timeout: 10_000, maxBuffer: 2 * 1024 * 1024 }
      );
      const parsed = JSON.parse(stdout.trim() || "{}");
      disks = (Array.isArray(parsed.disks) ? parsed.disks : []).map((x: any) => {
        const total = Number(x.totalGb) || 1;
        const free = Number(x.freeGb) || 0;
        return {
          name: `${x.name}:`,
          freeGb: free,
          totalGb: total,
          usedPct: Math.min(100, Math.max(0, Math.round(((total - free) / total) * 100))),
        };
      });
      topProcesses = (Array.isArray(parsed.procs) ? parsed.procs : []).map((x: any) => ({
        name: String(x.name || ""),
        pid: Number(x.pid) || 0,
        memMb: Number(x.memMb) || 0,
      }));
      if (portQuery) {
        const arr = Array.isArray(parsed.port) ? parsed.port : [];
        portResult = arr.length > 0 ? arr.join(" | ") : `端口 ${portQuery} 当前空闲，未被任何进程占用。`;
      }
    } catch (err: any) {
      portResult = `系统采样异常：${err?.message || err}`;
    }
  } else {
    topProcesses = [{ name: "node", pid: process.pid, memMb: Math.round(process.memoryUsage().rss / 1048576) }];
    if (portQuery) portResult = `非 Windows 预览环境，未探测端口 ${portQuery}`;
  }

  const topOne = topProcesses[0];
  const lowDisk = disks.find((d) => d.usedPct >= 88);
  const monsterComment =
    level >= 4
      ? `[${monsterName}·大师巡检] 内存占用 ${memoryUsedPct}%（头号大户 ${topOne?.name || "-"} ${topOne?.memMb || 0}MB）${lowDisk ? `，警告：${lowDisk.name} 剩余仅 ${lowDisk.freeGb}GB！` : "，磁盘健康。"}`
      : `[${monsterName}] 主人，目前内存用了 ${memoryUsedPct}%${topOne ? `，吃内存最多的是 ${topOne.name}（${topOne.memMb}MB）` : ""}！`;

  return {
    memoryTotalGb,
    memoryUsedGb,
    memoryUsedPct,
    cpuCores,
    disks,
    topProcesses,
    portResult,
    monsterComment,
  };
}

const SKIP_SCAN_DIRS = new Set([
  "node_modules", ".git", "windows", "program files", "program files (x86)",
  "appdata", "$recycle.bin", "system volume information", "target", "dist",
]);

export function scanSpaceAndDuplicates(
  targetDir: string,
  level: number,
  monsterName: string
): SpaceScanReport {
  const dirPath = targetDir || path.join(os.homedir(), "Downloads");
  if (!fs.existsSync(dirPath) || !fs.statSync(dirPath).isDirectory()) {
    throw new Error(`目录不存在：${dirPath}`);
  }

  const maxFiles = 600 + level * 350;
  const maxDepth = Math.min(5, 2 + Math.floor(level / 2));
  const topN = Math.min(25, 8 + level * 3);

  const allFiles: Array<{ path: string; name: string; sizeBytes: number }> = [];
  const walk = (cur: string, depth: number) => {
    if (depth > maxDepth || allFiles.length >= maxFiles) return;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(cur, { withFileTypes: true });
    } catch {
      return;
    }
    for (const ent of entries) {
      if (allFiles.length >= maxFiles) break;
      const low = ent.name.toLowerCase();
      if (low.startsWith(".") || low.startsWith("$")) continue;
      const full = path.join(cur, ent.name);
      if (ent.isDirectory()) {
        if (!SKIP_SCAN_DIRS.has(low)) walk(full, depth + 1);
      } else if (ent.isFile()) {
        try {
          const st = fs.statSync(full);
          if (st.size > 0) allFiles.push({ path: full, name: ent.name, sizeBytes: st.size });
        } catch {
          // ignore
        }
      }
    }
  };
  walk(dirPath, 0);

  const largestFiles = [...allFiles].sort((a, b) => b.sizeBytes - a.sizeBytes).slice(0, topN);

  const bySize = new Map<number, Array<{ path: string; name: string }>>();
  for (const f of allFiles) {
    if (f.sizeBytes < 1024) continue;
    const arr = bySize.get(f.sizeBytes) || [];
    arr.push({ path: f.path, name: f.name });
    bySize.set(f.sizeBytes, arr);
  }

  const duplicateGroups: SpaceScanReport["duplicateGroups"] = [];
  for (const [sizeBytes, list] of bySize.entries()) {
    if (list.length < 2) continue;
    const byHash = new Map<string, Array<{ path: string; name: string }>>();
    for (const item of list) {
      const h = quickFileHash(item.path, sizeBytes);
      if (!h) continue;
      const g = byHash.get(h) || [];
      g.push(item);
      byHash.set(h, g);
    }
    for (const [hash, files] of byHash.entries()) {
      if (files.length >= 2) duplicateGroups.push({ hash, sizeBytes, files });
    }
    if (duplicateGroups.length >= 20) break;
  }
  duplicateGroups.sort((a, b) => b.sizeBytes * b.files.length - a.sizeBytes * a.files.length);

  const wasteMb = (
    duplicateGroups.reduce((acc, g) => acc + g.sizeBytes * (g.files.length - 1), 0) / 1048576
  ).toFixed(1);

  const monsterComment = `[${monsterName}] 已只读侦察 ${allFiles.length} 个文件：揪出 ${duplicateGroups.length} 组重复文件（可释放约 ${wasteMb} MB，清理仅移入回收站）。`;
  return { dirPath, scannedFiles: allFiles.length, largestFiles, duplicateGroups, monsterComment };
}

function quickFileHash(fp: string, size: number): string | null {
  try {
    const fd = fs.openSync(fp, "r");
    try {
      const chunk = Math.min(size, 65_536);
      const head = Buffer.alloc(chunk);
      fs.readSync(fd, head, 0, chunk, 0);
      const h = crypto.createHash("sha256").update(String(size)).update(head);
      if (size > chunk) {
        const tail = Buffer.alloc(chunk);
        fs.readSync(fd, tail, 0, chunk, size - chunk);
        h.update(tail);
      }
      return h.digest("hex").slice(0, 16);
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return null;
  }
}

export function previewOrganizeDirectory(
  targetDir: string,
  monsterName: string
): OrganizePreview {
  const dirPath = targetDir || path.join(os.homedir(), "Downloads");
  if (!fs.existsSync(dirPath) || !fs.statSync(dirPath).isDirectory()) {
    throw new Error(`目录不存在：${dirPath}`);
  }

  const catRules: Array<[string, Set<string>]> = [
    ["图片", new Set(["png", "jpg", "jpeg", "webp", "gif", "svg", "bmp", "ico", "psd"])],
    ["音视频", new Set(["mp3", "wav", "flac", "ogg", "m4a", "mp4", "mkv", "mov", "avi", "webm"])],
    ["文档", new Set(["pdf", "doc", "docx", "xls", "xlsx", "ppt", "pptx", "md", "txt", "csv", "epub"])],
    ["压缩包", new Set(["zip", "7z", "rar", "tar", "gz", "xz", "zst"])],
    ["代码配置", new Set(["c", "h", "cpp", "rs", "py", "js", "ts", "vue", "html", "css", "json", "yaml", "yml", "toml", "sh", "ps1", "sql", "log"])],
    ["安装包", new Set(["exe", "msi", "apk", "iso", "dmg"])],
  ];

  const entries = fs.readdirSync(dirPath, { withFileTypes: true });
  const moves: OrganizeMoveItem[] = [];
  let skippedCount = 0;

  for (const ent of entries) {
    if (!ent.isFile()) continue;
    const low = ent.name.toLowerCase();
    if (low.startsWith(".") || low.endsWith(".lnk") || low.endsWith(".ini") || low.endsWith(".url")) {
      skippedCount++;
      continue;
    }
    const ext = path.extname(low).replace(/^\./, "");
    const matched = catRules.find(([, set]) => set.has(ext));
    if (!matched) {
      skippedCount++;
      continue;
    }
    const category = matched[0];
    const destDir = path.join(dirPath, `BitMon归类_${category}`);
    const destPath = path.join(destDir, ent.name);
    moves.push({
      from: path.join(dirPath, ent.name),
      to: destPath,
      fileName: ent.name,
      category,
    });
  }

  const monsterComment =
    moves.length > 0
      ? `[${monsterName}] 拟定了 ${moves.length} 个文件的归类方案（自动跳过快捷方式和文件夹），你点确认我再动手，支持一键撤销！`
      : `[${monsterName}] 这个目录已经非常整洁，没有需要归类的散落文件啦。`;

  return { dirPath, moves, skippedCount, monsterComment };
}

export function executeOrganizePlan(moves: OrganizeMoveItem[]): { moved: number; skipped: number } {
  const done: OrganizeMoveItem[] = [];
  let skipped = 0;
  for (const item of moves) {
    try {
      if (!fs.existsSync(item.from) || fs.existsSync(item.to)) {
        skipped++;
        continue;
      }
      fs.mkdirSync(path.dirname(item.to), { recursive: true });
      fs.renameSync(item.from, item.to);
      done.push(item);
    } catch {
      skipped++;
    }
  }
  if (done.length > 0) lastOrganizeMoves = done;
  return { moved: done.length, skipped };
}

export function undoLastOrganize(): { restored: number } {
  let restored = 0;
  for (const item of [...lastOrganizeMoves].reverse()) {
    try {
      if (fs.existsSync(item.to) && !fs.existsSync(item.from)) {
        fs.renameSync(item.to, item.from);
        restored++;
      }
    } catch {
      // ignore
    }
  }
  lastOrganizeMoves = [];
  return { restored };
}

export async function diagnoseLogOrText(
  input: { filePath?: string; rawText?: string },
  aiConfig: AiConfig,
  monsterName: string,
  level: number
): Promise<DiagnosticReport> {
  const content = readInputText(input, 80_000);
  const lines = content.split(/\r?\n/);
  const errLines: string[] = [];
  let errCount = 0;
  let warnCount = 0;

  lines.forEach((line, idx) => {
    const low = line.toLowerCase();
    if (/(error|panic|fatal|exception|segfault|traceback|failed|errno|denied|timeout)/.test(low)) {
      errCount++;
      if (errLines.length < 12 + level * 3) errLines.push(`L${idx + 1}: ${line.trim().slice(0, 140)}`);
    } else if (/(warn|deprecated)/.test(low)) {
      warnCount++;
    }
  });

  const offlineSummary = `共扫描 ${lines.length} 行文本：发现 ${errCount} 处高危错误/异常，${warnCount} 处警告。`;
  let aiAdvice: string | null = null;

  if (aiConfig.enabled && aiConfig.textApiKey.trim()) {
    const snippet = (errLines.length > 0 ? errLines.join("\n") : content.slice(0, 3500)).slice(0, 4000);
    aiAdvice = await askAssistantAi(
      aiConfig,
      `你是桌面极客数码兽【${monsterName}】（报错诊病 Lv.${level}）。用简洁中文给出：1) 核心报错根因；2) 最短可执行的 1~3 步排查/修复建议。不要废话。`,
      `请诊断以下日志/报错片段：\n${snippet}`
    ).catch((e) => `（AI 诊断暂不可用：${e?.message || e}）`);
  }

  return {
    title: "日志 / 报错诊断报告",
    offlineSummary,
    highlights: errLines.slice(0, 15),
    aiAdvice,
    monsterComment: `[${monsterName}] ${errCount > 0 ? `抓到 ${errCount} 条报错线索！` : "暂未发现明显 ERROR 关键字，已提取正文给你核对。"}`,
  };
}

export async function analyzeDocOrCode(
  input: { filePath?: string; rawText?: string; action: "summary" | "format_json" | "code_review" },
  aiConfig: AiConfig,
  monsterName: string,
  level: number
): Promise<DiagnosticReport> {
  const content = readInputText(input, 80_000);

  if (input.action === "format_json") {
    try {
      const parsed = JSON.parse(content);
      const pretty = JSON.stringify(parsed, null, 2);
      const keys = parsed && typeof parsed === "object" ? Object.keys(parsed).length : 0;
      return {
        title: "JSON 校验与格式化",
        offlineSummary: `JSON 语法完全合法！顶层包含 ${keys} 个字段，共 ${pretty.split("\n").length} 行。`,
        highlights: [],
        aiAdvice: null,
        formattedOutput: pretty,
        monsterComment: `[${monsterName}] 已帮主人把 JSON 整理得明明白白，原文件未被覆盖！`,
      };
    } catch (err: any) {
      return {
        title: "JSON 语法报错",
        offlineSummary: `JSON 解析失败：${err?.message || err}`,
        highlights: [],
        aiAdvice: null,
        formattedOutput: null,
        monsterComment: `[${monsterName}] 咬到一颗语法坏掉的 JSON！请按上面的位置修一下引号或逗号。`,
      };
    }
  }

  const lines = content.split(/\r?\n/);
  const headings = lines.filter((l) => /^#{1,3}\s+/.test(l.trim())).slice(0, 10);
  const todos = lines
    .map((l, i) => ({ l, i }))
    .filter(({ l }) => /\b(TODO|FIXME|HACK|BUG)\b/i.test(l))
    .slice(0, 10)
    .map(({ l, i }) => `L${i + 1}: ${l.trim().slice(0, 120)}`);

  const offlineSummary = `共 ${lines.length} 行 / ${content.length} 字符，提取到 ${headings.length} 个标题、${todos.length} 条 TODO/FIXME 标记。`;
  let aiAdvice: string | null = null;

  if (aiConfig.enabled && aiConfig.textApiKey.trim()) {
    const promptRole =
      input.action === "code_review"
        ? `你是极客代码搭档【${monsterName}】（代码审查 Lv.${level}）。用简洁中文指出潜在 Bug、边界隐患与改进建议（最多 5 条）。`
        : `你是桌面文档助手【${monsterName}】（速读 Lv.${level}）。用简洁中文提炼：1) 一句话核心结论；2) 3~5 条关键要点或待办。`;
    aiAdvice = await askAssistantAi(aiConfig, promptRole, content.slice(0, 6000)).catch(
      (e) => `（AI 分析暂不可用：${e?.message || e}）`
    );
  }

  return {
    title: input.action === "code_review" ? "代码轻量排错审查" : "长文档速读摘要",
    offlineSummary,
    highlights: [...headings, ...todos].slice(0, 12),
    aiAdvice,
    monsterComment: `[${monsterName}] ${aiAdvice ? "速读分析完毕，核心结论都在下面啦！" : "已完成离线结构抽取（配置 AI 后可生成深度摘要与排错建议）。"}`,
  };
}

function readInputText(input: { filePath?: string; rawText?: string }, limit: number): string {
  if (input.filePath && input.filePath.trim()) {
    const fp = input.filePath.trim();
    const st = fs.statSync(fp);
    if (!st.isFile()) throw new Error("请选择单个文本/代码/日志文件");
    const fd = fs.openSync(fp, "r");
    try {
      const len = Math.min(st.size, limit);
      const buf = Buffer.alloc(len);
      fs.readSync(fd, buf, 0, len, 0);
      return buf.toString("utf8");
    } finally {
      fs.closeSync(fd);
    }
  }
  const raw = (input.rawText || "").trim();
  if (!raw) throw new Error("请先选择文件或粘贴需要分析的内容");
  return raw.slice(0, limit);
}

async function askAssistantAi(cfg: AiConfig, systemPrompt: string, userPrompt: string): Promise<string> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 35_000);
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
          generationConfig: { temperature: 0.4 },
        }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const j: any = await res.json();
      return String(j?.candidates?.[0]?.content?.parts?.[0]?.text || "").trim();
    }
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
        temperature: 0.4,
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: userPrompt },
        ],
      }),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const j: any = await res.json();
    return String(j?.choices?.[0]?.message?.content || "").trim();
  } finally {
    clearTimeout(timer);
  }
}
