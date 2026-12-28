import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";

const BLOCKED_DIR_NAMES = new Set([
  "windows", "program files", "program files (x86)", "programdata", "appdata",
  "$recycle.bin", "system volume information", "recovery", "perflogs", "msocache",
  "node_modules", ".git", ".svn", ".hg", ".venv", "venv", "__pycache__",
  "dist", "build", "target", ".cache", ".npm", ".cargo", ".rustup",
  "proc", "sys", "dev", "run", "boot", "etc", "usr", "var", "lib", "lib64", "sbin", "bin",
]);

function discoverSafeRoots(): string[] {
  const roots: string[] = [];
  const home = os.homedir();
  const homeSubdirs = ["Desktop", "Documents", "Downloads", "Pictures", "Music", "Videos"];
  for (const sub of homeSubdirs) {
    const p = path.join(home, sub);
    if (safeIsDir(p)) roots.push(p);
  }

  if (process.platform === "win32") {
    for (let code = 68; code <= 90; code++) {
      const drive = `${String.fromCharCode(code)}:\\`;
      if (safeIsDir(drive)) roots.push(drive);
    }
  } else {
    if (safeIsDir(home) && roots.length === 0) roots.push(home);
  }
  return roots;
}

function safeIsDir(p: string): boolean {
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
}

export function pickRandomReadOnlyFile(consumedSet: Set<string>, maxWalkSteps = 18): string | null {
  const roots = discoverSafeRoots();
  if (roots.length === 0) return null;

  for (let attempt = 0; attempt < 5; attempt++) {
    const startRoot = roots[randInt(roots.length)];
    let cur = startRoot;
    let pickedFile: string | null = null;

    for (let depth = 0; depth < 5; depth++) {
      let entries: fs.Dirent[];
      try {
        entries = fs.readdirSync(cur, { withFileTypes: true });
      } catch {
        break;
      }

      const files: string[] = [];
      const subdirs: string[] = [];
      for (const ent of entries) {
        const lower = ent.name.toLowerCase();
        if (lower.startsWith(".") || lower.startsWith("$")) continue;
        if (ent.isDirectory()) {
          if (!BLOCKED_DIR_NAMES.has(lower)) {
            subdirs.push(path.join(cur, ent.name));
          }
        } else if (ent.isFile()) {
          if (lower.endsWith(".sys") || lower.endsWith(".tmp") || lower.endsWith(".lock")) continue;
          files.push(path.join(cur, ent.name));
        }
        if (files.length + subdirs.length >= maxWalkSteps * 6) break;
      }

      if (files.length > 0 && (subdirs.length === 0 || depth >= 2 || randInt(100) < 55)) {
        const shuffledIdx = randInt(files.length);
        for (let k = 0; k < Math.min(files.length, 6); k++) {
          const fp = files[(shuffledIdx + k) % files.length];
          try {
            const st = fs.statSync(fp);
            if (st.size > 0 && st.size < 300 * 1024 * 1024) {
              const quickKey = `${path.basename(fp)}:${st.size}`;
              if (!consumedSet.has(quickKey)) {
                pickedFile = fp;
                break;
              }
            }
          } catch {
            // skip unreadable
          }
        }
        if (pickedFile) return pickedFile;
      }

      if (subdirs.length === 0) break;
      cur = subdirs[randInt(subdirs.length)];
    }
  }
  return null;
}

function randInt(max: number): number {
  if (max <= 1) return 0;
  return crypto.randomBytes(2).readUInt16LE(0) % max;
}
