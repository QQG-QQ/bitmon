import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { dominantAxis, Ecology, FileDigest, normalizeEcology } from "./types";

const SAMPLE_SLICE = 8_192;
const ONE_YEAR_MS = 365 * 24 * 3600 * 1000;

export function digestFilePath(filePath: string): FileDigest {
  const stat = fs.statSync(filePath);
  if (!stat.isFile()) {
    throw new Error("目前仅支持投喂单个文件");
  }
  const fileName = path.basename(filePath);
  const sizeBytes = stat.size;
  const mtimeMs = stat.mtimeMs;

  if (isSensitiveFilename(fileName)) {
    return buildPrivacyShieldedDigest(fileName, sizeBytes, mtimeMs);
  }

  let sample: Buffer;
  if (sizeBytes <= SAMPLE_SLICE * 3) {
    sample = fs.readFileSync(filePath);
  } else {
    const fd = fs.openSync(filePath, "r");
    try {
      const head = Buffer.alloc(SAMPLE_SLICE);
      const mid = Buffer.alloc(SAMPLE_SLICE);
      const tail = Buffer.alloc(SAMPLE_SLICE);
      const midPos = Math.max(0, Math.floor(sizeBytes / 2) - Math.floor(SAMPLE_SLICE / 2));
      const tailPos = Math.max(0, sizeBytes - SAMPLE_SLICE);
      const r1 = fs.readSync(fd, head, 0, SAMPLE_SLICE, 0);
      const r2 = fs.readSync(fd, mid, 0, SAMPLE_SLICE, midPos);
      const r3 = fs.readSync(fd, tail, 0, SAMPLE_SLICE, tailPos);
      sample = Buffer.concat([head.subarray(0, r1), mid.subarray(0, r2), tail.subarray(0, r3)]);
    } finally {
      fs.closeSync(fd);
    }
  }
  return digestRawBytes(fileName, sample, sizeBytes, mtimeMs);
}

export function digestRawBytes(
  fileName: string,
  sample: Buffer,
  totalSize: number,
  mtimeMs?: number
): FileDigest {
  if (isSensitiveFilename(fileName)) {
    return buildPrivacyShieldedDigest(fileName, totalSize, mtimeMs);
  }

  const ext = extractExtension(fileName);
  const entropy = shannonEntropy(sample);
  const textOpt = decodeTextIfPrintable(sample);

  if (textOpt !== null && containsSecretMarker(textOpt)) {
    return buildPrivacyShieldedDigest(fileName, totalSize, mtimeMs);
  }

  const complexity =
    textOpt !== null
      ? calcTextComplexity(textOpt)
      : Math.max(0, Math.min(1, (entropy / 8) * 0.75 + 0.15));

  const { ageScore, isRelic } = calcAgeScore(mtimeMs);
  const eco = baseEcologyForExt(ext);

  if (entropy > 7.2) {
    eco.ent += 0.45;
  } else if (entropy < 3.2 && totalSize > 256) {
    eco.sys += 0.15;
    eco.doc += 0.15;
  }
  if (complexity > 0.65) {
    eco.scr += 0.18;
    eco.sys += 0.12;
  }
  if (textOpt === null && ext === "bin") {
    eco.ent += 0.35;
  }

  let errorHits = 0;
  let safeKeywords: string[];
  if (textOpt !== null) {
    errorHits = countGlitchMarkers(textOpt);
    if (errorHits >= 3) {
      eco.glt += Math.min(0.65, errorHits * 0.06);
    }
    safeKeywords = extractSafeKeywords(textOpt);
  } else {
    safeKeywords = [`bin_${ext}`];
  }

  const ecology = normalizeEcology(eco);
  const hashHex = crypto
    .createHash("sha256")
    .update(ext)
    .update(String(totalSize))
    .update(String(Math.round(entropy * 100)))
    .update(sample.subarray(0, Math.min(sample.length, 4096)))
    .digest("hex");

  const subFlavors = detectSubFlavors(ext, textOpt, entropy, errorHits);
  const purity = calcDataPurity(sample, entropy, complexity);
  const condensedKB = calcCondensedKB(totalSize, purity, subFlavors, textOpt !== null);
  const dom = dominantAxis(ecology);
  const reactionLine = buildReaction(dom, ext, entropy, complexity, isRelic, errorHits, subFlavors);

  return {
    ext,
    sizeBytes: totalSize,
    privacyShielded: false,
    ecology,
    metrics: {
      entropy,
      complexity,
      ageScore,
      isRelic,
      salt: hashHex.slice(0, 16),
      safeKeywords,
      subFlavors,
    },
    fileHash: hashHex.slice(0, 24),
    subFlavors,
    purity,
    condensedKB,
    reactionLine,
  };
}

function buildPrivacyShieldedDigest(fileName: string, sizeBytes: number, mtimeMs?: number): FileDigest {
  const ext = extractExtension(fileName);
  const { ageScore, isRelic } = calcAgeScore(mtimeMs);
  const hashHex = crypto
    .createHash("sha256")
    .update("shielded:")
    .update(ext)
    .update(String(sizeBytes))
    .digest("hex");

  const ecology = normalizeEcology({
    sys: 0.15, scr: 0.05, doc: 0.05, med: 0.05, ent: 0.6, glt: 0.1,
  });

  return {
    ext: "sealed",
    sizeBytes,
    privacyShielded: true,
    ecology,
    metrics: {
      entropy: 7.6,
      complexity: 0.5,
      ageScore,
      isRelic,
      salt: hashHex.slice(0, 16),
      safeKeywords: ["sealed", "cipher"],
      subFlavors: ["CRYPTO_ARC"],
    },
    fileHash: hashHex.slice(0, 24),
    subFlavors: ["CRYPTO_ARC"],
    purity: 0.75,
    condensedKB: Math.max(4, Math.min(256, Math.round((sizeBytes / 1024) * 0.75))),
    reactionLine: "检测到高敏封印文件！已自动跳过正文，仅啃食外层加密晶壳。",
  };
}

function isSensitiveFilename(fileName: string): boolean {
  const lower = fileName.toLowerCase();
  if (lower === ".env" || lower.startsWith(".env.")) return true;
  const blockedNames = [
    "id_rsa", "id_ed25519", "id_ecdsa", "credentials", "secrets",
    "secret", "passwd", "shadow", "keychain", "wallet.dat",
  ];
  if (blockedNames.some((k) => lower.includes(k))) return true;
  const blockedExts = [".pem", ".key", ".p12", ".pfx", ".kdbx", ".jks"];
  return blockedExts.some((e) => lower.endsWith(e));
}

function containsSecretMarker(text: string): boolean {
  const upper = text.toUpperCase();
  return (
    upper.includes("BEGIN PRIVATE KEY") ||
    upper.includes("BEGIN RSA PRIVATE KEY") ||
    upper.includes("BEGIN OPENSSH PRIVATE KEY") ||
    upper.includes("AWS_SECRET_ACCESS_KEY") ||
    (upper.includes("AIZA") && upper.includes("API_KEY"))
  );
}

function extractExtension(fileName: string): string {
  const lower = fileName.toLowerCase();
  if (lower === "makefile" || lower === "dockerfile" || lower === "cmakelists.txt") return lower;
  const ext = path.extname(lower).replace(/^\./, "");
  return ext || "bin";
}

function baseEcologyForExt(ext: string): Ecology {
  const sysExts = new Set(["c", "h", "cpp", "cc", "hpp", "rs", "go", "asm", "s", "zig", "makefile", "cmakelists.txt", "cmake", "dll", "so", "elf", "o", "a", "sys"]);
  const scrExts = new Set(["py", "js", "ts", "jsx", "tsx", "vue", "sh", "bash", "ps1", "bat", "lua", "rb", "php", "sql", "json", "yaml", "yml", "toml", "dockerfile"]);
  const docExts = new Set(["md", "txt", "rst", "doc", "docx", "pdf", "csv", "tsv", "html", "htm", "xml", "tex", "ini", "cfg"]);
  const medExts = new Set(["png", "jpg", "jpeg", "webp", "gif", "svg", "bmp", "ico", "mp3", "wav", "flac", "ogg", "m4a", "mp4", "mkv", "webm", "mov", "ttf", "otf"]);
  const entExts = new Set(["zip", "7z", "tar", "gz", "xz", "rar", "zst", "wasm", "exe", "msi", "apk", "iso", "bin", "dat", "db", "sqlite"]);
  const gltExts = new Set(["log", "dmp", "crash", "core", "err", "bak", "tmp", "swp"]);

  if (sysExts.has(ext)) return { sys: 0.72, scr: 0.1, doc: 0.06, med: 0.02, ent: 0.06, glt: 0.04 };
  if (scrExts.has(ext)) return { sys: 0.1, scr: 0.68, doc: 0.1, med: 0.04, ent: 0.04, glt: 0.04 };
  if (docExts.has(ext)) return { sys: 0.06, scr: 0.1, doc: 0.7, med: 0.06, ent: 0.04, glt: 0.04 };
  if (medExts.has(ext)) return { sys: 0.04, scr: 0.06, doc: 0.06, med: 0.72, ent: 0.08, glt: 0.04 };
  if (entExts.has(ext)) return { sys: 0.14, scr: 0.06, doc: 0.04, med: 0.04, ent: 0.64, glt: 0.08 };
  if (gltExts.has(ext)) return { sys: 0.1, scr: 0.1, doc: 0.12, med: 0.02, ent: 0.08, glt: 0.58 };
  return { sys: 0.16, scr: 0.16, doc: 0.16, med: 0.16, ent: 0.22, glt: 0.14 };
}

export function shannonEntropy(bytes: Buffer): number {
  if (bytes.length === 0) return 0;
  const counts = new Uint32Array(256);
  for (let i = 0; i < bytes.length; i++) counts[bytes[i]]++;
  let h = 0;
  for (let i = 0; i < 256; i++) {
    if (counts[i] > 0) {
      const p = counts[i] / bytes.length;
      h -= p * Math.log2(p);
    }
  }
  return Math.max(0, Math.min(8, h));
}

function decodeTextIfPrintable(bytes: Buffer): string | null {
  if (bytes.length === 0) return "";
  let nulCount = 0;
  for (let i = 0; i < bytes.length; i++) {
    if (bytes[i] === 0) nulCount++;
  }
  if (nulCount > bytes.length / 50) return null;
  const str = bytes.toString("utf8");
  let bad = 0;
  for (let i = 0; i < str.length; i++) {
    if (str.charCodeAt(i) === 0xfffd) bad++;
  }
  return bad < Math.max(4, bytes.length / 20) ? str : null;
}

function calcTextComplexity(text: string): number {
  const lines = text.split(/\r?\n/).slice(0, 500);
  if (lines.length === 0) return 0.1;
  let indentSum = 0;
  let symCount = 0;
  let charCount = 0;
  let lenSum = 0;
  const symSet = new Set(["{", "}", "[", "]", "(", ")", ";", ":", "<", ">", "&", "|", "*", "^"]);
  for (const line of lines) {
    const trimmed = line.trimStart();
    indentSum += Math.min(24, line.length - trimmed.length) / 24;
    lenSum += Math.min(160, line.length);
    for (let i = 0; i < line.length; i++) {
      charCount++;
      if (symSet.has(line[i])) symCount++;
    }
  }
  const avgIndent = indentSum / lines.length;
  const symRatio = (symCount / Math.max(1, charCount)) * 4;
  const avgLen = lenSum / lines.length / 120;
  return Math.max(0.05, Math.min(1, avgIndent * 0.4 + Math.min(1, symRatio) * 0.45 + Math.min(1, avgLen) * 0.15));
}

function calcAgeScore(mtimeMs?: number): { ageScore: number; isRelic: boolean } {
  if (!mtimeMs) return { ageScore: 0.1, isRelic: false };
  const years = Math.max(0, Date.now() - mtimeMs) / ONE_YEAR_MS;
  return { ageScore: Math.max(0, Math.min(1, years / 3)), isRelic: years >= 1.0 };
}

function countGlitchMarkers(text: string): number {
  const lower = text.toLowerCase();
  const markers = ["error", "panic", "exception", "segfault", "fatal", "traceback", "todo", "fixme", "nullpointer", "failed"];
  let total = 0;
  for (const m of markers) {
    let idx = 0;
    while ((idx = lower.indexOf(m, idx)) !== -1) {
      total++;
      idx += m.length;
    }
  }
  return total;
}

function extractSafeKeywords(text: string): string[] {
  const stop = new Set([
    "the", "and", "for", "with", "that", "this", "from", "return", "const", "let", "var",
    "function", "import", "export", "class", "public", "private", "static", "void", "true",
    "false", "null", "none", "self", "struct", "impl", "match", "else", "elif", "while",
    "break", "continue", "using", "include", "define", "string", "number", "bool", "into",
  ]);
  const tokens = text.split(/[^A-Za-z0-9_]+/).slice(0, 3000);
  const freq = new Map<string, number>();
  for (const raw of tokens) {
    if (raw.length < 4 || raw.length > 18) continue;
    if (/^\d+$/.test(raw)) continue;
    if ((raw.match(/\d/g) || []).length * 2 > raw.length) continue;
    const lower = raw.toLowerCase();
    if (stop.has(lower)) continue;
    if (lower.includes("pass") || lower.includes("token") || lower.includes("secret") || lower.includes("key")) continue;
    freq.set(lower, (freq.get(lower) || 0) + 1);
  }
  return [...freq.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 6).map(([k]) => k);
}

function detectSubFlavors(ext: string, textOpt: string | null, entropy: number, errorHits: number): string[] {
  const out = new Set<string>();
  if (["c", "h", "cpp", "cc", "hpp", "rs", "go", "asm", "s", "zig", "elf", "dll", "so", "ko", "o", "sys"].includes(ext)) out.add("KERNEL");
  if (["dts", "dtsi", "hex", "uf2", "ld", "ioc", "sch", "pcb", "kicad_pcb"].includes(ext)) out.add("HARDWARE");
  if (["py", "sh", "bash", "ps1", "bat", "lua", "rb", "php", "pl"].includes(ext)) out.add("SCRIPT");
  if (["html", "htm", "css", "scss", "less", "vue", "jsx", "tsx", "svelte", "ts", "js"].includes(ext)) out.add("WEB_UI");
  if (["ipynb", "onnx", "pt", "pth", "safetensors", "gguf", "parquet", "npy", "npz"].includes(ext)) out.add("AI_DATA");
  if (["sql", "db", "sqlite", "sqlite3", "csv", "tsv", "xlsx", "xls"].includes(ext)) out.add("DATABASE");
  if (["pcap", "pcapng", "har", "proto", "graphql", "wsdl"].includes(ext)) out.add("NETWORK");
  if (["png", "jpg", "jpeg", "webp", "gif", "svg", "bmp", "ico", "psd", "ai", "tiff"].includes(ext)) out.add("GRAPHICS");
  if (["mp3", "wav", "flac", "ogg", "m4a", "aac", "opus", "mid", "midi"].includes(ext)) out.add("AUDIO");
  if (["mp4", "mkv", "webm", "mov", "avi", "flv"].includes(ext)) out.add("VIDEO");
  if (["obj", "stl", "fbx", "glb", "gltf", "step", "stp", "iges", "blend", "glsl", "hlsl", "wgsl"].includes(ext)) out.add("MODEL_3D");
  if (["md", "txt", "rst", "pdf", "doc", "docx", "epub", "tex", "pptx"].includes(ext)) out.add("LORE_DOC");
  if (["json", "yaml", "yml", "toml", "ini", "cfg", "conf", "xml", "makefile", "dockerfile", "cmake", "cmakelists.txt", "bb", "bbappend"].includes(ext)) out.add("CONFIG_OPS");
  if (["zip", "7z", "tar", "gz", "xz", "rar", "zst", "exe", "msi", "apk", "iso", "wasm", "bin", "dat"].includes(ext)) out.add("CRYPTO_ARC");
  if (["log", "dmp", "crash", "core", "err", "patch", "diff", "bak", "tmp"].includes(ext)) out.add("CRASH_LOG");
  if (["ttf", "otf", "woff", "woff2", "rom", "nes", "gba", "gb", "sfc", "sav"].includes(ext)) out.add("RETRO_FONT");

  if (textOpt) {
    const low = textOpt.slice(0, 12000).toLowerCase();
    if (/(gpio|uart|spi|i2c|dma|irq|pwm|adc|reg_|0x[0-9a-f]{4,8})/.test(low)) out.add("HARDWARE");
    if (/(torch|tensorflow|sklearn|ndarray|embedding|transformer|prompt|llm|cuda)/.test(low)) out.add("AI_DATA");
    if (/(select\s+.+\s+from|create\s+table|insert\s+into|sqlite|postgres|mongodb)/.test(low)) out.add("DATABASE");
    if (/(socket|mqtt|websocket|http:\/\/|https:\/\/|fetch\(|grpc|tcp|udp|dns)/.test(low)) out.add("NETWORK");
    if (/(shader|canvas|webgl|rgba|pixel|sprite|transform:|flex|grid-template)/.test(low)) out.add("GRAPHICS");
    if (/(encrypt|decrypt|cipher|sha256|blake3|aes|rsa|hmac)/.test(low)) out.add("CRYPTO_ARC");
  }

  if (errorHits >= 4) out.add("CRASH_LOG");
  if (entropy > 7.4) out.add("CRYPTO_ARC");
  if (out.size === 0) out.add("LORE_DOC");
  return [...out].slice(0, 4);
}

function buildReaction(
  dominant: string,
  ext: string,
  entropy: number,
  complexity: number,
  isRelic: boolean,
  errorHits: number,
  subFlavors: string[]
): string {
  if (isRelic) return `哇，陈年 .${ext} 遗迹数据！带着浓厚的远古字节香气。`;
  if (errorHits >= 5) return `咳咳…这堆 .${ext} 里全是报错和异常，味道好冲但力量暴涨！`;
  const primaryFlavor = subFlavors[0];
  const flavorTalk: Record<string, string> = {
    HARDWARE: `滋啦！纯正硬件寄存器与驱动味道（.${ext}），核心电路微微发热！`,
    AUDIO: `叮咚～吞下一段 .${ext} 声波旋律，像素轮廓跟着节拍震动起来！`,
    VIDEO: `哇塞，高帧率 .${ext} 影像流涌入，视野像素瞬间拉满！`,
    MODEL_3D: `嚼到硬核多边形网格（.${ext}），骨骼拓扑维度增加了！`,
    AI_DATA: `吞下 .${ext} 张量与数据流，感觉脑袋里长出了新的神经网络！`,
    DATABASE: `井井有条的 .${ext} 表格索引入腹，记忆容量大增！`,
    NETWORK: `捕获一串 .${ext} 网络协议数据包，天线开始接收远方信号！`,
    WEB_UI: `吸收了炫丽的 .${ext} 界面样式与组件树，配色品味升级了！`,
    RETRO_FONT: `复古 .${ext} 像素字形/卡带香气，血脉里的暴龙机基因觉醒了！`,
    CONFIG_OPS: `咔哒！咬碎一份 .${ext} 构建与配置蓝图，身体结构更严密了。`,
    CRASH_LOG: `吞下一口 .${ext} 故障日志/补丁，边缘泛起危险的故障电弧…`,
    CRYPTO_ARC: `这块 .${ext} 密文压缩包（熵 ${entropy.toFixed(2)}）好硬，嚼碎后晶体感满满！`,
  };
  if (primaryFlavor && flavorTalk[primaryFlavor]) return flavorTalk[primaryFlavor];
  if (entropy > 7.3) return `这块 .${ext} 信息熵高达 ${entropy.toFixed(2)}，硬邦邦像高密度晶体！`;
  if (complexity > 0.72) return `嚼起来层层嵌套的 .${ext} 代码，脑回路被拉长了！`;
  switch (dominant) {
    case "SYS": return `嘎吱嘎吱——纯正底层 .${ext} 金属营养，装甲更厚实了。`;
    case "SCR": return `吸溜！灵活的 .${ext} 脚本胶水，感觉随时能触发连锁反应。`;
    case "DOC": return `井然有序的 .${ext} 符文片段，秩序能量稳稳上升。`;
    case "MED": return `好炫彩的 .${ext} 声光波形！表皮像素亮起来了。`;
    case "ENT": return `高熵 .${ext} 能量块入腹，外层轮廓开始结晶化。`;
    default: return `吞下一段诡异的 .${ext} 异常比特，像素边缘微微抖动…`;
  }
}


const IGNORED_DIRS = new Set([
  "node_modules", ".git", ".svn", ".hg", "dist", "build", "target",
  ".venv", "venv", "__pycache__", ".idea", ".vscode", "release",
  "$recycle.bin", "system volume information",
]);

export function collectDirectoryFiles(
  dirPath: string,
  maxDepth = 6,
  maxFiles = 2000
): string[] {
  const out: string[] = [];
  const walk = (cur: string, depth: number) => {
    if (depth > maxDepth || out.length >= maxFiles) return;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(cur, { withFileTypes: true });
    } catch {
      return;
    }
    for (const ent of entries) {
      if (out.length >= maxFiles) break;
      const lower = ent.name.toLowerCase();
      if (ent.isDirectory()) {
        if (!IGNORED_DIRS.has(lower) && !lower.startsWith(".")) {
          walk(path.join(cur, ent.name), depth + 1);
        }
      } else if (ent.isFile()) {
        out.push(path.join(cur, ent.name));
      }
    }
  };
  walk(dirPath, 0);
  return out;
}

export function calcDataPurity(sample: Buffer, entropy: number, complexity: number): number {
  const len = sample.length;
  if (len <= 0) return 0.05;
  const counts = new Uint32Array(256);
  for (let i = 0; i < len; i++) counts[sample[i]]++;
  let maxCnt = 0;
  let unique = 0;
  for (let i = 0; i < 256; i++) {
    if (counts[i] > 0) {
      unique++;
      if (counts[i] > maxCnt) maxCnt = counts[i];
    }
  }
  const zeroRatio = counts[0] / len;
  const maxRatio = maxCnt / len;
  if (unique <= 4 || maxRatio > 0.92 || zeroRatio > 0.85) {
    return +Math.max(0.05, Math.min(0.12, (1 - maxRatio) * 0.8 + 0.05)).toFixed(3);
  }
  const diversity = Math.min(1, unique / 72);
  const entScore = Math.min(1, entropy / 7.2);
  const nonRep = Math.max(0.1, 1 - maxRatio * 0.75);
  const raw = 0.25 + entScore * 0.32 + diversity * 0.23 + complexity * 0.20;
  return +Math.max(0.18, Math.min(1.0, raw * nonRep)).toFixed(3);
}

export function calcCondensedKB(
  sizeBytes: number,
  purity: number,
  subFlavors: string[],
  isText: boolean
): number {
  const primary = subFlavors[0] || "";
  const multMap: Record<string, number> = {
    KERNEL: 8,
    HARDWARE: 8,
    SCRIPT: 8,
    WEB_UI: 7,
    CONFIG_OPS: 7,
    LORE_DOC: 4,
    DATABASE: 4,
    CRASH_LOG: 4,
    NETWORK: 4,
    AI_DATA: 2,
    MODEL_3D: 2,
    GRAPHICS: 2,
    RETRO_FONT: 3,
    AUDIO: 1,
    VIDEO: 1,
    CRYPTO_ARC: 1,
  };
  const mult = multMap[primary] ?? (isText ? 4 : 1);
  const rawKB = Math.max(0, sizeBytes) / 1024;
  const condensed = Math.round(rawKB * purity * mult);
  if (purity <= 0.15) return Math.max(0, condensed);
  return Math.max(1, condensed);
}
