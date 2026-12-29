import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { spawn } from "node:child_process";

export const GITHUB_REPO = "QQG-QQ/bitmon";

export interface UpdateCheckResult {
  currentVersion: string;
  latestVersion: string;
  hasUpdate: boolean;
  downloadUrl: string | null;
  sha256Url: string | null;
  sizeBytes: number;
  releaseNotes: string;
  htmlUrl: string;
  canSelfReplace: boolean;
  portableExePath: string | null;
}

export interface UpdateProgressEvent {
  stage: "downloading" | "verifying" | "applying";
  pct: number;
  message: string;
}

export function compareSemver(a: string, b: string): number {
  const pa = String(a || "0.0.0").replace(/^v/i, "").split("-")[0].split(".").map((n) => parseInt(n, 10) || 0);
  const pb = String(b || "0.0.0").replace(/^v/i, "").split("-")[0].split(".").map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i++) {
    const da = pa[i] || 0;
    const db = pb[i] || 0;
    if (da > db) return 1;
    if (da < db) return -1;
  }
  return 0;
}

export function isSafeBitmonUserDataDir(dirPath: string): boolean {
  if (!dirPath || typeof dirPath !== "string") return false;
  const resolved = path.resolve(dirPath);
  const base = path.basename(resolved).toLowerCase();
  const root = path.parse(resolved).root;
  if (resolved === root || resolved === os.homedir()) return false;
  return base === "bitmon" || base === "bitmon-desktop";
}

export function isSafePortableExePath(exePath: string | undefined | null): exePath is string {
  if (!exePath || typeof exePath !== "string") return false;
  const resolved = path.resolve(exePath);
  if (!resolved.toLowerCase().endsWith(".exe")) return false;
  return fs.existsSync(resolved);
}

export function getPortableExePath(): string | null {
  const p = process.env.PORTABLE_EXECUTABLE_FILE;
  if (p && p.toLowerCase().endsWith(".exe") && fs.existsSync(p)) {
    return path.resolve(p);
  }
  return null;
}

export async function checkGithubUpdate(
  currentVersion: string,
  fetchImpl: typeof fetch = fetch
): Promise<UpdateCheckResult> {
  const url = `https://api.github.com/repos/${GITHUB_REPO}/releases/latest`;
  const res = await fetchImpl(url, {
    headers: {
      Accept: "application/vnd.github+json",
      "User-Agent": `BitMon/${currentVersion}`,
    },
  });
  if (!res.ok) {
    throw new Error(`检查更新失败 (HTTP ${res.status})`);
  }
  const rel = (await res.json()) as any;
  const latestTag = String(rel.tag_name || "").replace(/^v/i, "");
  const assets: any[] = Array.isArray(rel.assets) ? rel.assets : [];
  const exeAsset = assets.find((a) => String(a.name || "").toLowerCase().endsWith(".exe"));
  const shaAsset = assets.find((a) => String(a.name || "").toLowerCase().includes("sha256"));
  const portableExePath = getPortableExePath();

  return {
    currentVersion: currentVersion.replace(/^v/i, ""),
    latestVersion: latestTag || currentVersion,
    hasUpdate: Boolean(latestTag && compareSemver(latestTag, currentVersion) > 0 && exeAsset?.browser_download_url),
    downloadUrl: exeAsset?.browser_download_url || null,
    sha256Url: shaAsset?.browser_download_url || null,
    sizeBytes: Number(exeAsset?.size || 0),
    releaseNotes: String(rel.body || "").slice(0, 1200),
    htmlUrl: String(rel.html_url || `https://github.com/${GITHUB_REPO}/releases`),
    canSelfReplace: process.platform === "win32" && Boolean(portableExePath),
    portableExePath,
  };
}

export async function downloadAndVerifyUpdate(
  info: UpdateCheckResult,
  fetchImpl: typeof fetch = fetch,
  onProgress?: (ev: UpdateProgressEvent) => void
): Promise<{ stagedExePath: string; sha256: string }> {
  if (!info.downloadUrl) {
    throw new Error("未找到可下载的 Windows 程序安装包");
  }

  let expectedSha: string | null = null;
  if (info.sha256Url) {
    try {
      const sRes = await fetchImpl(info.sha256Url, {
        headers: { "User-Agent": `BitMon/${info.currentVersion}` },
      });
      if (sRes.ok) {
        const text = await sRes.text();
        const m = text.match(/([0-9a-fA-F]{64})/);
        if (m) expectedSha = m[1].toLowerCase();
      }
    } catch {
      // proceed even if sha256 file fetch fails transiently
    }
  }

  onProgress?.({ stage: "downloading", pct: 1, message: `正在连接下载 v${info.latestVersion}…` });
  const res = await fetchImpl(info.downloadUrl, {
    headers: { "User-Agent": `BitMon/${info.currentVersion}` },
  });
  if (!res.ok || !res.body) {
    throw new Error(`下载更新包失败 (HTTP ${res.status})`);
  }

  const total = Number(res.headers.get("content-length") || info.sizeBytes || 0);
  const stageDir = info.portableExePath ? path.dirname(info.portableExePath) : os.tmpdir();
  const stagedExePath = path.join(stageDir, `BitMon-v${info.latestVersion}.update.exe`);

  const hash = crypto.createHash("sha256");
  const ws = fs.createWriteStream(stagedExePath);
  const reader = res.body.getReader();
  let received = 0;
  let lastEmit = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value && value.length > 0) {
        received += value.length;
        hash.update(value);
        ws.write(Buffer.from(value));
        const now = Date.now();
        if (now - lastEmit >= 350) {
          lastEmit = now;
          const pct = total > 0 ? Math.min(99, Math.round((received / total) * 100)) : 50;
          const dlMb = (received / (1024 * 1024)).toFixed(1);
          const totMb = total > 0 ? (total / (1024 * 1024)).toFixed(1) : "?";
          onProgress?.({
            stage: "downloading",
            pct,
            message: `正在下载 v${info.latestVersion}：${dlMb} MB / ${totMb} MB (${pct}%)`,
          });
        }
      }
    }
    await new Promise<void>((resolve, reject) => {
      ws.on("finish", resolve);
      ws.on("error", reject);
      ws.end();
    });
  } catch (err) {
    try { ws.destroy(); } catch { /* ignore */ }
    try { fs.unlinkSync(stagedExePath); } catch { /* ignore */ }
    throw err;
  }

  onProgress?.({ stage: "verifying", pct: 99, message: "正在校验更新包 SHA-256 完整性…" });
  const actualSha = hash.digest("hex").toLowerCase();
  if (expectedSha && actualSha !== expectedSha) {
    try { fs.unlinkSync(stagedExePath); } catch { /* ignore */ }
    throw new Error(`更新包 SHA-256 校验失败，已自动丢弃（期望 ${expectedSha.slice(0, 12)}，实际 ${actualSha.slice(0, 12)}）`);
  }

  return { stagedExePath, sha256: actualSha };
}

export function spawnWindowsSelfReplace(stagedExePath: string, targetExePath: string): void {
  if (process.platform !== "win32") {
    throw new Error("仅 Windows 便携版支持自动覆盖替换");
  }
  const batPath = path.join(os.tmpdir(), `bitmon-update-${Date.now()}.bat`);
  const esc = (s: string) => s.replace(/"/g, "");
  const bat = [
    "@echo off",
    "chcp 65001 >nul",
    "set /a tries=0",
    ":waitloop",
    "timeout /t 1 /nobreak >nul",
    `move /y "${esc(stagedExePath)}" "${esc(targetExePath)}" >nul 2>&1`,
    "if not errorlevel 1 goto launch",
    "set /a tries+=1",
    "if %tries% lss 20 goto waitloop",
    "goto cleanup",
    ":launch",
    `start "" "${esc(targetExePath)}"`,
    ":cleanup",
    'del /f /q "%~f0" >nul 2>&1',
  ].join("\r\n");

  fs.writeFileSync(batPath, bat, "utf8");
  const child = spawn("cmd.exe", ["/c", batPath], {
    detached: true,
    stdio: "ignore",
    windowsHide: true,
  });
  child.unref();
}

export function spawnWindowsFullUninstall(userDataDir: string, portableExePath: string | null): void {
  if (!isSafeBitmonUserDataDir(userDataDir)) {
    throw new Error(`数据目录安全校验未通过，拒绝删除: ${userDataDir}`);
  }
  const esc = (s: string) => s.replace(/"/g, "");

  if (process.platform === "win32") {
    const batPath = path.join(os.tmpdir(), `bitmon-uninstall-${Date.now()}.bat`);
    const lines = [
      "@echo off",
      "chcp 65001 >nul",
      "set /a tries=0",
      ":waitloop",
      "timeout /t 1 /nobreak >nul",
      `if exist "${esc(userDataDir)}" rd /s /q "${esc(userDataDir)}" >nul 2>&1`,
    ];
    if (portableExePath && isSafePortableExePath(portableExePath)) {
      lines.push(`if exist "${esc(portableExePath)}" del /f /q "${esc(portableExePath)}" >nul 2>&1`);
    }
    lines.push(
      "set /a tries+=1",
      `if exist "${esc(userDataDir)}" if %tries% lss 15 goto waitloop`,
      ...(portableExePath && isSafePortableExePath(portableExePath)
        ? [`if exist "${esc(portableExePath)}" if %tries% lss 15 goto waitloop`]
        : []),
      'del /f /q "%~f0" >nul 2>&1'
    );
    fs.writeFileSync(batPath, lines.join("\r\n"), "utf8");
    const child = spawn("cmd.exe", ["/c", batPath], {
      detached: true,
      stdio: "ignore",
      windowsHide: true,
    });
    child.unref();
  } else {
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }
}
