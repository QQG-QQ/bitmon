import zlib from "node:zlib";
import crypto from "node:crypto";
import { dominantAxis, Ecology, EvolutionOutcome, secondaryAxis, StaticMetrics } from "./types";

export const SPRITE_SIZE = 64;
type RGB = [number, number, number];
export type BodyPlan =
  | "biped" | "winged" | "floating" | "quadruped" | "serpent" | "armored"
  | "humanoid" | "arachnid" | "insectoid" | "cephalopod" | "slime" | "crystalline"
  | "avian" | "plantoid" | "colossus" | "chimera" | "wraith" | "construct"
  | "centaur" | "multi_arm" | "leviathan" | "turret" | "orb_ring" | "blade_spirit"
  | "hydra" | "mech_dino" | "butterfly" | "golem_fist" | "lamp_ghost" | "box_bot";

export const BODY_PLANS: BodyPlan[] = [
  "biped", "winged", "floating", "quadruped", "serpent", "armored",
  "humanoid", "arachnid", "insectoid", "cephalopod", "slime", "crystalline",
  "avian", "plantoid", "colossus", "chimera", "wraith", "construct",
  "centaur", "multi_arm", "leviathan", "turret", "orb_ring", "blade_spirit",
  "hydra", "mech_dino", "butterfly", "golem_fist", "lamp_ghost", "box_bot",
];

const CRC_TABLE = (() => {
  const tbl = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    tbl[n] = c >>> 0;
  }
  return tbl;
})();

function crc32(buf: Buffer): number {
  let c = -1;
  for (let i = 0; i < buf.length; i++) c = (c >>> 8) ^ CRC_TABLE[(c ^ buf[i]) & 0xff];
  return (c ^ -1) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const t = Buffer.from(type, "ascii");
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
  return Buffer.concat([len, t, data, crc]);
}

export function encodeRgbaToPngBase64(rgba: Uint8Array, width: number, height: number): string {
  const rowBytes = width * 4;
  const raw = Buffer.alloc((rowBytes + 1) * height);
  for (let y = 0; y < height; y++) {
    const dstOff = y * (rowBytes + 1);
    raw[dstOff] = 0;
    raw.set(rgba.subarray(y * rowBytes, (y + 1) * rowBytes), dstOff + 1);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const idat = zlib.deflateSync(raw);
  const png = Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", idat),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
  return png.toString("base64");
}

export function decodeSimplePngRgba(b64: string): { width: number; height: number; rgba: Uint8Array } | null {
  try {
    const buf = Buffer.from(b64, "base64");
    if (buf.length < 33 || buf[0] !== 137 || buf[1] !== 80) return null;
    let off = 8;
    let width = 0;
    let height = 0;
    const idats: Buffer[] = [];
    while (off + 8 <= buf.length) {
      const len = buf.readUInt32BE(off);
      const type = buf.subarray(off + 4, off + 8).toString("ascii");
      const data = buf.subarray(off + 8, off + 8 + len);
      if (type === "IHDR") {
        width = data.readUInt32BE(0);
        height = data.readUInt32BE(4);
        if (data[8] !== 8 || data[9] !== 6) return null;
      } else if (type === "IDAT") {
        idats.push(data);
      } else if (type === "IEND") break;
      off += 12 + len;
    }
    if (!width || !height || idats.length === 0) return null;
    const raw = zlib.inflateSync(Buffer.concat(idats));
    const rowBytes = width * 4;
    const rgba = new Uint8Array(width * height * 4);
    for (let y = 0; y < height; y++) {
      if (raw[y * (rowBytes + 1)] !== 0) return null;
      rgba.set(raw.subarray(y * (rowBytes + 1) + 1, (y + 1) * (rowBytes + 1)), y * rowBytes);
    }
    return { width, height, rgba };
  } catch {
    return null;
  }
}

class DeterministicRng {
  private state: bigint;
  constructor(salt: string, stage: number) {
    const digest = crypto.createHash("sha256").update(salt).update(Buffer.from([stage])).digest();
    const val = digest.readBigUInt64LE(0);
    this.state = val === 0n ? 0x9e3779b97f4a7c15n : val;
  }
  nextU32(): number {
    let x = this.state;
    x ^= (x << 13n) & 0xffffffffffffffffn;
    x ^= x >> 7n;
    x ^= (x << 17n) & 0xffffffffffffffffn;
    this.state = x;
    return Number(x & 0xffffffffn);
  }
  f32(): number { return (this.nextU32() & 0xffffff) / 0xffffff; }
  range(lo: number, hi: number): number { return hi <= lo ? lo : lo + (this.nextU32() % (hi - lo)); }
}

export function generateEggSprite(salt: string): { spriteB64: string; palette: string[] } {
  const rgba = new Uint8Array(SPRITE_SIZE * SPRITE_SIZE * 4);
  const rng = new DeterministicRng(salt, 0);
  const shellLight: RGB = [235, 245, 224];
  const shellMid: RGB = [184, 212, 168];
  const shellDark: RGB = [110, 145, 102];
  const spot: RGB = [56, 189, 248];
  const outline: RGB = [18, 24, 34];

  const cx = 31.5;
  const cy = 36.0;
  for (let y = 16; y < 54; y++) {
    for (let x = 18; x < 46; x++) {
      const dy = (y - cy) / 16.5;
      const wScale = dy < 0 ? 1 + dy * 0.25 : 1 - dy * 0.08;
      const dx = (x - cx) / (12.5 * wScale);
      if (dx * dx + dy * dy <= 1) {
        const isSpot =
          (x - 26) ** 2 + (y - 30) ** 2 <= 10 ||
          (x - 37) ** 2 + (y - 41) ** 2 <= 8 ||
          (y === 35 && x >= 24 && x <= 39 && (x + rng.range(0, 2)) % 3 === 0);
        const col = isSpot ? spot : x < cx - 3 && y < cy - 2 ? shellLight : x > cx + 4 || y > cy + 7 ? shellDark : shellMid;
        setPx(rgba, x, y, col[0], col[1], col[2], 255);
      }
    }
  }
  applyOutline(rgba, outline);
  return {
    spriteB64: encodeRgbaToPngBase64(rgba, SPRITE_SIZE, SPRITE_SIZE),
    palette: [shellLight, shellMid, shellDark, spot, outline].map(rgbHex),
  };
}

export function generateProceduralSprite(
  stage: number,
  ecology: Ecology,
  metrics: StaticMetrics,
  parentSpriteB64?: string,
  planOverride?: BodyPlan,
  outcome: EvolutionOutcome = "normal"
): { spriteB64: string; palette: string[] } {
  if (stage === 0) return generateEggSprite(metrics.salt);
  const rng = new DeterministicRng(metrics.salt, stage);
  const dom = dominantAxis(ecology);
  const sec = secondaryAxis(ecology);
  const bodyPlan = planOverride || BODY_PLANS[rng.range(0, BODY_PLANS.length)];
  const isShiny = outcome === "shiny" || outcome === "miracle";
  let primary = shiftHueSlightly(axisColor(dom), (rng.f32() - 0.5) * 65);
  let accent = shiftHueSlightly(axisColor(sec), (rng.f32() - 0.5) * 70);

  const parentHint = parentSpriteB64 ? extractParentHints(parentSpriteB64) : null;
  if (parentHint?.avgColor && !isShiny && outcome !== "failed" && outcome !== "overclock") {
    primary = blendRgb(parentHint.avgColor, primary, 0.38);
  }

  if (outcome === "shiny") {
    primary = [accent[2], primary[0], accent[1]];
    accent = [255, 224, 102];
  } else if (outcome === "miracle") {
    primary = [252, 222, 112];
    accent = [245, 250, 255];
  } else if (outcome === "overclock") {
    primary = [56, 36, 48];
    accent = [255, 72, 92];
  } else if (outcome === "ancient") {
    primary = [184, 146, 86];
    accent = [72, 232, 204];
  } else if (outcome === "failed") {
    primary = [138, 152, 112];
    accent = [208, 180, 128];
  } else if (outcome === "glitch") {
    primary = [196, 64, 168];
    accent = [56, 248, 232];
  }

  const light = scaleRgb(primary, 1.32);
  const dark = scaleRgb(primary, 0.6);
  const accentHi = scaleRgb(accent, 1.25);
  const outline: RGB = [16, 20, 30];

  const grid = Array.from({ length: 64 }, () => new Uint8Array(64));
  const half = 32;
  const baseDims: Record<number, [number, number, number]> = {
    1: [9, 8, 37], 2: [12, 13, 35], 3: [16, 17, 34], 4: [20, 21, 33], 5: [22, 23, 32],
  };
  let [rx, ry, cy] = baseDims[stage] || [22, 23, 32];

  if (bodyPlan === "quadruped" || bodyPlan === "arachnid") {
    rx = Math.min(24, Math.round(rx * 1.2));
    ry = Math.max(7, Math.round(ry * 0.76));
    cy += 3;
  } else if (bodyPlan === "serpent") {
    rx = Math.max(7, Math.round(rx * 0.72));
    ry = Math.min(25, Math.round(ry * 1.2));
  } else if (bodyPlan === "floating" || bodyPlan === "construct" || bodyPlan === "wraith") {
    cy -= 4;
    rx = Math.max(8, Math.round(rx * 0.92));
    ry = Math.max(9, Math.round(ry * 1.05));
  } else if (bodyPlan === "armored" || bodyPlan === "colossus") {
    rx = Math.min(25, Math.round(rx * 1.22));
    ry = Math.max(9, Math.round(ry * 1.02));
  } else if (bodyPlan === "humanoid" || bodyPlan === "insectoid") {
    rx = Math.max(7, Math.round(rx * 0.78));
    ry = Math.min(24, Math.round(ry * 1.15));
  } else if (bodyPlan === "slime") {
    rx = Math.min(24, Math.round(rx * 1.25));
    ry = Math.max(7, Math.round(ry * 0.78));
    cy += 5;
  } else if (bodyPlan === "cephalopod" || bodyPlan === "plantoid") {
    cy -= 2;
    rx = Math.min(22, Math.round(rx * 1.08));
    ry = Math.max(8, Math.round(ry * 0.86));
  } else if (bodyPlan === "chimera" || bodyPlan === "hydra") {
    rx = Math.min(24, Math.round(rx * 1.18));
  } else if (bodyPlan === "leviathan" || bodyPlan === "turret") {
    rx = Math.min(26, Math.round(rx * 1.32));
    ry = Math.max(7, Math.round(ry * 0.72));
    cy += 3;
  } else if (bodyPlan === "blade_spirit") {
    rx = Math.max(5, Math.round(rx * 0.52));
    ry = Math.min(26, Math.round(ry * 1.35));
  } else if (bodyPlan === "butterfly") {
    rx = Math.max(6, Math.round(rx * 0.58));
    ry = Math.min(22, Math.round(ry * 1.05));
  } else if (bodyPlan === "orb_ring" || bodyPlan === "lamp_ghost") {
    rx = Math.max(8, Math.round(rx * 0.88));
    ry = Math.max(8, Math.round(ry * 0.88));
    cy -= 4;
  } else if (bodyPlan === "box_bot") {
    rx = Math.min(22, Math.round(rx * 1.05));
    ry = Math.min(20, Math.round(ry * 0.96));
  } else if (bodyPlan === "centaur" || bodyPlan === "mech_dino" || bodyPlan === "multi_arm" || bodyPlan === "golem_fist") {
    rx = Math.min(22, Math.round(rx * 1.05));
    ry = Math.min(23, Math.round(ry * 1.08));
  }
  if (outcome === "failed") {
    rx = Math.min(20, Math.max(10, rx));
    ry = Math.min(14, Math.max(8, Math.round(ry * 0.72)));
    cy += 6;
  }

  for (let y = Math.max(4, cy - ry); y <= Math.min(58, cy + ry); y++) {
    for (let x = Math.max(4, half - rx); x < half; x++) {
      const nx = (x - half) / rx;
      const ny = (y - cy) / ry;
      let dist = nx * nx + ny * ny;
      if (bodyPlan === "crystalline" || bodyPlan === "floating") {
        dist = Math.abs(nx) * 0.86 + Math.abs(ny) * 0.86;
      } else if (bodyPlan === "construct" || bodyPlan === "box_bot" || bodyPlan === "turret") {
        dist = Math.max(Math.abs(nx), Math.abs(ny)) * 0.95;
      } else if (bodyPlan === "blade_spirit") {
        dist = Math.abs(nx) * (1.1 + Math.max(0, -ny) * 0.9) + Math.abs(ny) * 0.62;
      } else if (bodyPlan === "orb_ring") {
        dist = nx * nx + ny * ny;
      } else if (bodyPlan === "centaur") {
        const upper = ny < 0 ? Math.abs(nx) * 1.45 : Math.abs(nx) * 0.82;
        dist = upper * upper + ny * ny * 0.86;
      } else if (bodyPlan === "armored" || bodyPlan === "colossus" || dom === "SYS") {
        dist = (Math.pow(Math.abs(nx), 1.45) + Math.pow(Math.abs(ny), 1.45)) * 0.92;
      } else if (bodyPlan === "serpent") {
        const wave = Math.sin(ny * 3.2) * 0.28;
        dist = (nx - wave) * (nx - wave) * 1.4 + ny * ny * 0.7;
      } else if (bodyPlan === "humanoid") {
        const waist = ny > -0.1 && ny < 0.35 ? 1.45 : ny < -0.35 ? 1.15 : 0.92;
        dist = (nx * waist) * (nx * waist) + ny * ny * 0.85;
      } else if (bodyPlan === "slime") {
        const dome = ny < 0 ? 1.15 : 0.72;
        dist = (nx * dome) * (nx * dome) + ny * ny;
      } else if (bodyPlan === "wraith") {
        const flare = ny > 0 ? 0.72 : 1.25;
        dist = (nx * flare) * (nx * flare) + ny * ny * 0.88;
      } else if (bodyPlan === "chimera" && ny < -0.15) {
        dist = (nx + 0.45) * (nx + 0.45) * 2.1 + (ny + 0.45) * (ny + 0.45) * 1.9;
      } else if (bodyPlan === "plantoid" && ny < 0) {
        dist = nx * nx * 0.65 + (ny + 0.3) * (ny + 0.3) * 1.5;
      }
      const pBonus = parentHint?.mask[y * 64 + x] ? 0.24 : 0;
      if (dist <= 0.84 + pBonus - rng.f32() * 0.3) grid[y][x] = 1;
    }
  }

  for (let pass = 0; pass < 2; pass++) {
    const prev = grid.map((r) => Uint8Array.from(r));
    for (let y = 4; y < 60; y++) {
      for (let x = 4; x < half; x++) {
        let n = 0;
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            if ((dx !== 0 || dy !== 0) && prev[y + dy][x + dx] > 0) n++;
          }
        }
        if (prev[y][x] === 0 && n >= 5) grid[y][x] = 1;
        else if (prev[y][x] === 1 && n <= 2) grid[y][x] = 0;
      }
    }
  }

  addStageAnatomy(grid, stage, dom, bodyPlan, cy, rx, ry, rng);
  for (let y = 0; y < 64; y++) {
    for (let x = 0; x < 32; x++) grid[y][63 - x] = grid[y][x];
  }

  if (outcome === "miracle" || outcome === "ancient" || outcome === "shiny" || (stage >= 4 && (metrics.isRelic || metrics.entropy > 6.8))) {
    const radius = Math.min(28, rx + 5);
    const r2 = radius * radius;
    for (let y = 3; y < 61; y++) {
      for (let x = 3; x < 61; x++) {
        if (grid[y][x] !== 0) continue;
        const d2 = (x - 32) ** 2 + (y - cy) ** 2;
        if (Math.abs(d2 - r2) <= radius && (x + y) % 3 === 0 && rng.f32() > 0.4) grid[y][x] = 3;
      }
    }
  }

  const rgba = new Uint8Array(SPRITE_SIZE * SPRITE_SIZE * 4);
  for (let y = 1; y < 63; y++) {
    for (let x = 1; x < 63; x++) {
      const cell = grid[y][x];
      if (cell === 0) continue;
      let col = primary;
      if (cell === 2) col = accent;
      else if (cell === 3) col = accentHi;
      else {
        const shade = (x - 32) + (y - cy) * 2;
        col = shade < -12 ? light : shade > 14 ? dark : primary;
      }
      setPx(rgba, x, y, col[0], col[1], col[2], 255);
    }
  }

  if (outcome === "glitch" || outcome === "overclock" || dom === "GLT" || ecology.glt > 0.28) {
    applyGlitchShift(rgba, rng);
    if (outcome === "glitch") applyGlitchShift(rgba, rng);
  }
  drawEyes(rgba, stage, cy, ry, dom, (bodyPlan === "floating" || bodyPlan === "construct") && rng.f32() < 0.55);
  applyOutline(rgba, outline);

  return {
    spriteB64: encodeRgbaToPngBase64(rgba, SPRITE_SIZE, SPRITE_SIZE),
    palette: [light, primary, dark, accent, accentHi, outline].map(rgbHex),
  };
}

export function upscaleSpriteToPngBuffer(spriteB64: string, scale = 8): Buffer | null {
  const decoded = decodeSimplePngRgba(spriteB64);
  if (!decoded) return null;
  const w = decoded.width * scale;
  const h = decoded.height * scale;
  const out = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    const sy = Math.floor(y / scale);
    for (let x = 0; x < w; x++) {
      const sx = Math.floor(x / scale);
      const srcOff = (sy * decoded.width + sx) * 4;
      const dstOff = (y * w + x) * 4;
      if (decoded.rgba[srcOff + 3] > 20) {
        out[dstOff] = decoded.rgba[srcOff];
        out[dstOff + 1] = decoded.rgba[srcOff + 1];
        out[dstOff + 2] = decoded.rgba[srcOff + 2];
        out[dstOff + 3] = 255;
      } else {
        out[dstOff] = 255;
        out[dstOff + 1] = 255;
        out[dstOff + 2] = 255;
        out[dstOff + 3] = 255;
      }
    }
  }
  return Buffer.from(encodeRgbaToPngBase64(out, w, h), "base64");
}

export function pixelizeRgbaBitmap(
  rgbaSrc: Uint8Array,
  width: number,
  height: number,
  stage: number
): { spriteB64: string; palette: string[] } {
  const rgba = new Uint8Array(rgbaSrc);
  removeBackgroundAndFrames(rgba, width, height);
  keepLargestConnectedComponent(rgba, width, height);

  let minX = width, minY = height, maxX = 0, maxY = 0, found = false;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (rgba[(y * width + x) * 4 + 3] > 128) {
        found = true;
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (!found) throw new Error("生图结果为空白或全透明");

  const cropW = Math.max(1, maxX - minX + 1);
  const cropH = Math.max(1, maxY - minY + 1);
  const targetBox = [24, 34, 42, 48, 54, 58][Math.min(5, Math.max(0, stage))];
  const scale = Math.min(1, targetBox / Math.max(cropW, cropH));
  const dstW = Math.max(8, Math.min(58, Math.round(cropW * scale)));
  const dstH = Math.max(8, Math.min(58, Math.round(cropH * scale)));
  const offX = Math.floor((SPRITE_SIZE - dstW) / 2);
  const offY = Math.floor((SPRITE_SIZE - dstH) / 2);

  const out = new Uint8Array(SPRITE_SIZE * SPRITE_SIZE * 4);
  for (let ty = 0; ty < dstH; ty++) {
    const sy0 = minY + Math.floor((ty * cropH) / dstH);
    const sy1 = Math.min(height, Math.max(sy0 + 1, minY + Math.floor(((ty + 1) * cropH) / dstH)));
    for (let tx = 0; tx < dstW; tx++) {
      const sx0 = minX + Math.floor((tx * cropW) / dstW);
      const sx1 = Math.min(width, Math.max(sx0 + 1, minX + Math.floor(((tx + 1) * cropW) / dstW)));
      const voted = majorityColor(rgba, width, sx0, sy0, sx1, sy1);
      if (voted) setPx(out, offX + tx, offY + ty, voted[0], voted[1], voted[2], 255);
    }
  }

  keepLargestConnectedComponent(out, SPRITE_SIZE, SPRITE_SIZE);
  stripIsolatedNoise(out);
  const palette = quantizePalette(out, 20);
  applyOutline(out, [16, 20, 30]);
  return { spriteB64: encodeRgbaToPngBase64(out, SPRITE_SIZE, SPRITE_SIZE), palette };
}

function removeBackgroundAndFrames(rgba: Uint8Array, w: number, h: number): void {
  if (w < 8 || h < 8) return;

  const borderSamples: RGB[] = [];
  const stepX = Math.max(1, Math.floor(w / 24));
  const stepY = Math.max(1, Math.floor(h / 24));
  const margin = Math.max(1, Math.floor(Math.min(w, h) * 0.02));

  const collect = (x: number, y: number) => {
    const off = (y * w + x) * 4;
    if (rgba[off + 3] > 32) {
      borderSamples.push([rgba[off], rgba[off + 1], rgba[off + 2]]);
    }
  };

  for (let x = 0; x < w; x += stepX) {
    collect(x, 0);
    collect(x, margin);
    collect(x, h - 1);
    collect(x, h - 1 - margin);
  }
  for (let y = 0; y < h; y += stepY) {
    collect(0, y);
    collect(margin, y);
    collect(w - 1, y);
    collect(w - 1 - margin, y);
  }
  if (borderSamples.length === 0) return;

  const bins = new Map<number, { cnt: number; r: number; g: number; b: number }>();
  for (const [r, g, b] of borderSamples) {
    const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
    const cur = bins.get(key) || { cnt: 0, r: 0, g: 0, b: 0 };
    cur.cnt++;
    cur.r += r;
    cur.g += g;
    cur.b += b;
    bins.set(key, cur);
  }
  const bgColors: RGB[] = [...bins.values()]
    .sort((a, b) => b.cnt - a.cnt)
    .slice(0, 3)
    .map((v) => [Math.round(v.r / v.cnt), Math.round(v.g / v.cnt), Math.round(v.b / v.cnt)]);

  const isNearBg = (r: number, g: number, b: number, tol: number): boolean => {
    for (const bg of bgColors) {
      if (Math.abs(r - bg[0]) + Math.abs(g - bg[1]) + Math.abs(b - bg[2]) <= tol) return true;
    }
    return false;
  };

  const visited = new Uint8Array(w * h);
  const queue = new Int32Array(w * h);
  let head = 0, tail = 0;

  const pushIfBg = (x: number, y: number, prevR?: number, prevG?: number, prevB?: number) => {
    const idx = y * w + x;
    if (visited[idx]) return;
    const off = idx * 4;
    const a = rgba[off + 3];
    if (a < 32) {
      visited[idx] = 1;
      queue[tail++] = idx;
      return;
    }
    const r = rgba[off], g = rgba[off + 1], b = rgba[off + 2];
    const gradOk =
      prevR !== undefined &&
      Math.abs(r - prevR) + Math.abs(g - prevG!) + Math.abs(b - prevB!) <= 26 &&
      isNearBg(r, g, b, 150);
    if (isNearBg(r, g, b, 92) || gradOk) {
      visited[idx] = 1;
      queue[tail++] = idx;
    }
  };

  for (let x = 0; x < w; x++) {
    pushIfBg(x, 0);
    pushIfBg(x, h - 1);
  }
  for (let y = 0; y < h; y++) {
    pushIfBg(0, y);
    pushIfBg(w - 1, y);
  }

  while (head < tail) {
    const idx = queue[head++];
    const off = idx * 4;
    const pr = rgba[off], pg = rgba[off + 1], pb = rgba[off + 2];
    rgba[off] = 0;
    rgba[off + 1] = 0;
    rgba[off + 2] = 0;
    rgba[off + 3] = 0;
    const x = idx % w;
    const y = Math.floor(idx / w);
    if (x > 0) pushIfBg(x - 1, y, pr, pg, pb);
    if (x + 1 < w) pushIfBg(x + 1, y, pr, pg, pb);
    if (y > 0) pushIfBg(x, y - 1, pr, pg, pb);
    if (y + 1 < h) pushIfBg(x, y + 1, pr, pg, pb);
  }

  stripOuterFrameLines(rgba, w, h);
}

function stripOuterFrameLines(rgba: Uint8Array, w: number, h: number): void {
  const maxStrip = Math.max(2, Math.floor(Math.min(w, h) * 0.08));
  const rowFill = (y: number) => {
    let cnt = 0;
    for (let x = 0; x < w; x++) if (rgba[(y * w + x) * 4 + 3] > 128) cnt++;
    return cnt / w;
  };
  const colFill = (x: number) => {
    let cnt = 0;
    for (let y = 0; y < h; y++) if (rgba[(y * w + x) * 4 + 3] > 128) cnt++;
    return cnt / h;
  };

  for (let i = 0; i < maxStrip; i++) {
    if (rowFill(i) > 0.78) for (let x = 0; x < w; x++) rgba[(i * w + x) * 4 + 3] = 0;
    if (rowFill(h - 1 - i) > 0.78) for (let x = 0; x < w; x++) rgba[((h - 1 - i) * w + x) * 4 + 3] = 0;
    if (colFill(i) > 0.78) for (let y = 0; y < h; y++) rgba[(y * w + i) * 4 + 3] = 0;
    if (colFill(w - 1 - i) > 0.78) for (let y = 0; y < h; y++) rgba[(y * w + (w - 1 - i)) * 4 + 3] = 0;
  }
}


function keepLargestConnectedComponent(rgba: Uint8Array, w: number, h: number): void {
  const labels = new Int32Array(w * h);
  const queue = new Int32Array(w * h);
  const sizes: number[] = [0];
  let curLabel = 0;

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const start = y * w + x;
      if (labels[start] !== 0 || rgba[start * 4 + 3] <= 128) continue;
      curLabel++;
      let head = 0, tail = 0;
      labels[start] = curLabel;
      queue[tail++] = start;
      while (head < tail) {
        const idx = queue[head++];
        const cx = idx % w;
        const cy = Math.floor(idx / w);
        for (let dy = -1; dy <= 1; dy++) {
          const ny = cy + dy;
          if (ny < 0 || ny >= h) continue;
          for (let dx = -1; dx <= 1; dx++) {
            const nx = cx + dx;
            if (nx < 0 || nx >= w || (dx === 0 && dy === 0)) continue;
            const nIdx = ny * w + nx;
            if (labels[nIdx] === 0 && rgba[nIdx * 4 + 3] > 128) {
              labels[nIdx] = curLabel;
              queue[tail++] = nIdx;
            }
          }
        }
      }
      sizes.push(tail);
    }
  }

  if (curLabel <= 1) return;
  let bestLabel = 1;
  let bestSize = sizes[1] || 0;
  for (let l = 2; l <= curLabel; l++) {
    if (sizes[l] > bestSize) {
      bestSize = sizes[l];
      bestLabel = l;
    }
  }

  for (let i = 0; i < w * h; i++) {
    if (labels[i] !== bestLabel) {
      rgba[i * 4] = 0;
      rgba[i * 4 + 1] = 0;
      rgba[i * 4 + 2] = 0;
      rgba[i * 4 + 3] = 0;
    }
  }
}

function stripIsolatedNoise(rgba: Uint8Array): void {
  const orig = Uint8Array.from(rgba);
  for (let y = 1; y < SPRITE_SIZE - 1; y++) {
    for (let x = 1; x < SPRITE_SIZE - 1; x++) {
      if (orig[(y * 64 + x) * 4 + 3] === 0) continue;
      let n = 0;
      if (orig[(y * 64 + x - 1) * 4 + 3] > 0) n++;
      if (orig[(y * 64 + x + 1) * 4 + 3] > 0) n++;
      if (orig[((y - 1) * 64 + x) * 4 + 3] > 0) n++;
      if (orig[((y + 1) * 64 + x) * 4 + 3] > 0) n++;
      if (n === 0) rgba[(y * 64 + x) * 4 + 3] = 0;
    }
  }
}

function addStageAnatomy(
  grid: Uint8Array[],
  stage: number,
  dom: string,
  bodyPlan: BodyPlan,
  cy: number,
  rx: number,
  ry: number,
  rng: DeterministicRng
): void {
  const headY = Math.max(6, cy - ry + 2);
  if (stage >= 2) {
    const hornLen = stage * 2 + rng.range(2, 6);
    const hx = Math.max(7, Math.min(28, 32 - Math.floor(rx / 2) - rng.range(0, 3)));
    const slant = rng.f32() > 0.5 ? 1 : -1;
    for (let i = 0; i < hornLen; i++) {
      const y = Math.max(3, Math.min(60, headY - i));
      const x = Math.max(3, Math.min(31, hx + slant * Math.floor(i / 2)));
      grid[y][x] = 2;
      if (x > 3) grid[y][x - 1] = 2;
    }

    if (bodyPlan !== "floating" && bodyPlan !== "serpent") {
      const footY = Math.min(56, cy + ry - 1);
      const legOffsets = bodyPlan === "quadruped" ? [Math.max(8, 32 - rx + 2), Math.max(16, 32 - Math.floor(rx / 3))] : [Math.max(10, Math.min(27, 32 - Math.floor(rx / 2)))];
      for (const fx of legOffsets) {
        for (let dy = 0; dy < 5; dy++) {
          for (let dx = -2; dx <= 2; dx++) {
            grid[Math.max(3, Math.min(61, footY + dy))][Math.max(3, Math.min(31, fx + dx))] = 1;
          }
        }
      }
    }
  }

  if (stage >= 3 || bodyPlan === "winged") {
    const wingY = Math.max(8, Math.min(50, cy - Math.floor(ry / 3)));
    const span = Math.min(29, rx + 4 + stage * 2);
    for (let dx = Math.max(4, rx - 2); dx < span; dx++) {
      const x = Math.max(3, Math.min(31, 32 - dx));
      let curve = -Math.floor((dx - rx) / 2);
      if (bodyPlan === "armored" || dom === "SYS") curve = 0;
      else if (dom === "SCR") curve = ((dx * 2) % 3) - 1;
      const y = Math.max(4, Math.min(58, wingY + curve));
      grid[y][x] = 2;
      if (y + 1 < 61) grid[y + 1][x] = dom === "MED" || dom === "ENT" ? 3 : 2;
      if (stage >= 4 && y + 2 < 61) grid[y + 2][x] = 1;
    }
  }

  if (stage >= 3) {
    const coreY = Math.max(8, Math.min(54, cy + 1));
    for (let dy = 0; dy < 3; dy++) for (let dx = 0; dx < 3; dx++) grid[coreY + dy][31 - dx] = 3;
  }

  if (bodyPlan === "arachnid" || bodyPlan === "insectoid") {
    const legCount = bodyPlan === "arachnid" ? 3 : 2;
    for (let l = 0; l < legCount; l++) {
      const ly = Math.max(10, Math.min(54, cy - 3 + l * 6));
      for (let d = 0; d < 9; d++) {
        const lx = Math.max(3, Math.min(31, 32 - rx + 1 - d));
        const ky = Math.max(4, Math.min(60, ly + (d > 4 ? d - 4 : -(d / 2 | 0))));
        grid[ky][lx] = 2;
        if (ky + 1 < 61) grid[ky + 1][lx] = 1;
      }
    }
  }

  if (bodyPlan === "cephalopod" || bodyPlan === "wraith") {
    const baseY = Math.min(54, cy + ry - 2);
    for (let t = 0; t < 3; t++) {
      const tx0 = Math.max(6, Math.min(30, 32 - rx + 3 + t * Math.max(3, Math.floor(rx / 3))));
      for (let d = 0; d < 10; d++) {
        const ty = Math.min(60, baseY + d);
        const tx = Math.max(3, Math.min(31, tx0 + Math.round(Math.sin(d * 0.8 + t) * 2)));
        grid[ty][tx] = d % 3 === 0 ? 3 : 2;
      }
    }
  }

  if (bodyPlan === "avian" || bodyPlan === "insectoid" || bodyPlan === "winged") {
    const wy = Math.max(8, Math.min(48, cy - Math.floor(ry / 2)));
    for (let d = 0; d < Math.min(14, rx + 6); d++) {
      const wx = Math.max(3, Math.min(31, 32 - rx + 2 - Math.floor(d * 0.7)));
      const ky = Math.max(4, Math.min(56, wy - Math.floor(d * 0.45)));
      grid[ky][wx] = 3;
      if (ky + 1 < 60) grid[ky + 1][wx] = 2;
    }
  }

  if (bodyPlan === "colossus" || bodyPlan === "humanoid") {
    const shY = Math.max(8, cy - Math.floor(ry * 0.65));
    const armX = Math.max(4, 32 - rx - 3);
    for (let dy = 0; dy < 10; dy++) {
      for (let dx = 0; dx < 4; dx++) {
        grid[Math.min(58, shY + dy)][Math.min(31, armX + dx)] = dy < 4 ? 2 : 1;
      }
    }
  }

  if (bodyPlan === "plantoid") {
    const capY = Math.max(5, cy - ry - 2);
    for (let dx = 0; dx < rx + 4; dx++) {
      const px = Math.max(4, 32 - dx);
      grid[capY + (dx % 3)][px] = 3;
      grid[capY + 1 + (dx % 2)][px] = 2;
    }
  }

  if (bodyPlan === "crystalline" || bodyPlan === "construct" || bodyPlan === "floating" || (dom === "SCR" && stage >= 2)) {
    const ox = Math.max(4, Math.min(25, 32 - rx - 4));
    const oy = Math.max(6, Math.min(54, cy - Math.floor(ry / 2)));
    grid[oy][ox] = 3; grid[oy + 1][ox] = 3; grid[oy][ox + 1] = 2;
    if (oy + 12 < 58) {
      grid[oy + 12][ox + 2] = 2;
      grid[oy + 13][ox + 2] = 3;
    }
  }

  if (bodyPlan === "butterfly") {
    for (let dy = -12; dy <= 10; dy++) {
      const span = Math.max(4, 17 - Math.abs(dy + 2));
      for (let dx = 4; dx < span + 6; dx++) {
        const wx = Math.max(3, 32 - dx);
        const wy = Math.max(4, Math.min(58, cy + dy));
        if (Math.abs(dy) !== 2) grid[wy][wx] = (dx + dy) % 4 === 0 ? 3 : 2;
      }
    }
  } else if (bodyPlan === "multi_arm") {
    for (const dyOff of [-8, 0, 8]) {
      const ay = Math.max(6, Math.min(56, cy + dyOff));
      for (let d = 0; d < 10; d++) {
        const ax = Math.max(3, 32 - rx - d + 2);
        const ky = Math.max(4, Math.min(58, ay + (dyOff < 0 ? -Math.floor(d / 3) : Math.floor(d / 4))));
        grid[ky][ax] = d > 6 ? 3 : 2;
        if (ky + 1 < 60) grid[ky + 1][ax] = 1;
      }
    }
  } else if (bodyPlan === "golem_fist") {
    const fx0 = Math.max(3, 32 - rx - 11);
    const fy0 = Math.max(10, Math.min(44, cy - 2));
    for (let dy = 0; dy < 11; dy++) {
      for (let dx = 0; dx < 8; dx++) {
        grid[fy0 + dy][Math.min(31, fx0 + dx)] = dy < 3 ? 3 : 2;
      }
    }
  } else if (bodyPlan === "orb_ring") {
    for (let x = 4; x < 32; x++) {
      const dx = x - 32;
      const y1 = Math.max(4, Math.min(59, Math.round(cy + dx * 0.45)));
      const y2 = Math.max(4, Math.min(59, Math.round(cy - dx * 0.45)));
      if (Math.abs(dx) > rx - 2) {
        grid[y1][x] = 3;
        grid[y2][x] = 2;
      }
    }
  } else if (bodyPlan === "blade_spirit") {
    const guardY = Math.min(54, cy + Math.floor(ry * 0.45));
    for (let dx = 0; dx < 14; dx++) {
      grid[guardY][Math.max(4, 32 - dx)] = 3;
      grid[guardY + 1][Math.max(4, 32 - dx)] = 2;
    }
  } else if (bodyPlan === "turret") {
    const gunY = Math.max(6, cy - ry - 5);
    for (let dy = 0; dy < 7; dy++) {
      grid[gunY + dy][26] = 2;
      grid[gunY + dy][27] = 3;
    }
  } else if (bodyPlan === "hydra") {
    for (let dy = 0; dy < 10; dy++) {
      const hx = Math.max(5, 22 - Math.floor(dy / 2));
      const hy = Math.max(4, cy - ry - dy + 3);
      grid[hy][hx] = 2;
      grid[hy][hx + 1] = 1;
      grid[hy][31] = 2;
    }
  } else if (bodyPlan === "box_bot") {
    const antY = Math.max(4, cy - ry - 6);
    for (let i = 0; i < 6; i++) grid[antY + i][24 + Math.floor(i / 2)] = 3;
  } else if (bodyPlan === "lamp_ghost") {
    for (let dy = 0; dy < 12; dy++) {
      const wy = Math.min(60, cy + ry + dy - 1);
      const wx = Math.max(10, Math.min(31, 30 - (dy % 3) * 2));
      grid[wy][wx] = dy < 6 ? 2 : 3;
    }
  } else if (bodyPlan === "leviathan" || bodyPlan === "mech_dino" || bodyPlan === "centaur") {
    const tailY = Math.min(56, cy + Math.floor(ry / 2));
    for (let d = 0; d < 10; d++) {
      const tx = Math.max(3, 32 - rx - d + 3);
      const ty = Math.max(6, Math.min(58, tailY - Math.floor(d / 2)));
      grid[ty][tx] = 2;
      if (ty + 1 < 60) grid[ty + 1][tx] = 1;
    }
  }
}

function drawEyes(rgba: Uint8Array, stage: number, cy: number, ry: number, dom: string, cyclops: boolean): void {
  const ey = Math.max(12, Math.min(46, cy - Math.floor(ry / 3)));
  const iris: RGB = dom === "GLT" ? [255, 64, 129] : dom === "SYS" ? [56, 224, 255] : dom === "ENT" ? [192, 132, 252] : dom === "MED" ? [250, 204, 21] : [248, 250, 252];
  if (cyclops) {
    for (let dy = 0; dy < 4; dy++) for (let dx = 0; dx < 4; dx++) setPx(rgba, 30 + dx, ey + dy, iris[0], iris[1], iris[2], 255);
    setPx(rgba, 31, ey + 1, 15, 23, 42, 255);
    setPx(rgba, 32, ey + 2, 15, 23, 42, 255);
    return;
  }
  const offset = stage === 1 ? 4 : stage === 2 ? 5 : 6;
  for (const ex of [31 - offset, 32 + offset - 1]) {
    for (let dy = 0; dy < 3; dy++) for (let dx = 0; dx < 3; dx++) setPx(rgba, ex + dx, ey + dy, iris[0], iris[1], iris[2], 255);
    setPx(rgba, ex + 1, ey + 1, 15, 23, 42, 255);
  }
}

function applyGlitchShift(rgba: Uint8Array, rng: DeterministicRng): void {
  for (let i = 0; i < 5; i++) {
    const y = rng.range(12, 52);
    const shift = rng.f32() > 0.5 ? 2 : -2;
    const row = Uint8Array.from(rgba.subarray(y * 64 * 4, (y + 1) * 64 * 4));
    for (let x = 0; x < 64; x++) {
      const sx = Math.max(0, Math.min(63, x - shift));
      const r = row[sx * 4], g = row[sx * 4 + 1], b = row[sx * 4 + 2], a = row[sx * 4 + 3];
      if (a > 0 && x % 4 === 0) setPx(rgba, x, y, Math.min(255, r + 45), g, Math.min(255, b + 35), a);
      else setPx(rgba, x, y, r, g, b, a);
    }
  }
}

function applyOutline(rgba: Uint8Array, outline: RGB): void {
  const orig = Uint8Array.from(rgba);
  for (let y = 1; y < SPRITE_SIZE - 1; y++) {
    for (let x = 1; x < SPRITE_SIZE - 1; x++) {
      if (orig[(y * 64 + x) * 4 + 3] !== 0) continue;
      if (
        orig[(y * 64 + x - 1) * 4 + 3] > 0 || orig[(y * 64 + x + 1) * 4 + 3] > 0 ||
        orig[((y - 1) * 64 + x) * 4 + 3] > 0 || orig[((y + 1) * 64 + x) * 4 + 3] > 0
      ) {
        setPx(rgba, x, y, outline[0], outline[1], outline[2], 255);
      }
    }
  }
}

function majorityColor(rgba: Uint8Array, w: number, x0: number, y0: number, x1: number, y1: number): RGB | null {
  const bins = new Map<number, number>();
  let opaque = 0, total = 0;
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      total++;
      const off = (y * w + x) * 4;
      if (rgba[off + 3] > 128) {
        opaque++;
        const key = ((Math.floor(rgba[off] / 16) * 16) << 16) | ((Math.floor(rgba[off + 1] / 16) * 16) << 8) | (Math.floor(rgba[off + 2] / 16) * 16);
        bins.set(key, (bins.get(key) || 0) + 1);
      }
    }
  }
  if (opaque * 2 < Math.max(1, total)) return null;
  let bestKey = 0, bestCnt = -1;
  for (const [k, c] of bins.entries()) if (c > bestCnt) { bestCnt = c; bestKey = k; }
  return [(bestKey >> 16) & 0xff, (bestKey >> 8) & 0xff, bestKey & 0xff];
}

function quantizePalette(rgba: Uint8Array, maxColors: number): string[] {
  const freq = new Map<number, number>();
  for (let i = 0; i < rgba.length; i += 4) {
    if (rgba[i + 3] > 128) {
      const k = (rgba[i] << 16) | (rgba[i + 1] << 8) | rgba[i + 2];
      freq.set(k, (freq.get(k) || 0) + 1);
    }
  }
  const palette: RGB[] = [...freq.entries()].sort((a, b) => b[1] - a[1]).slice(0, maxColors).map(([k]) => [(k >> 16) & 0xff, (k >> 8) & 0xff, k & 0xff]);
  if (palette.length === 0) return ["#10141e"];
  for (let i = 0; i < rgba.length; i += 4) {
    if (rgba[i + 3] <= 128) { rgba[i + 3] = 0; continue; }
    let best = palette[0], bestD = Infinity;
    for (const c of palette) {
      const d = (rgba[i] - c[0]) ** 2 + (rgba[i + 1] - c[1]) ** 2 + (rgba[i + 2] - c[2]) ** 2;
      if (d < bestD) { bestD = d; best = c; }
    }
    rgba[i] = best[0]; rgba[i + 1] = best[1]; rgba[i + 2] = best[2]; rgba[i + 3] = 255;
  }
  return palette.map(rgbHex);
}

function extractParentHints(b64: string): { mask: Uint8Array; avgColor: RGB | null } | null {
  const decoded = decodeSimplePngRgba(b64);
  if (!decoded || decoded.width !== 64 || decoded.height !== 64) return null;
  const mask = new Uint8Array(64 * 64);
  let rSum = 0, gSum = 0, bSum = 0, cnt = 0;
  for (let i = 0; i < 64 * 64; i++) {
    const off = i * 4;
    if (decoded.rgba[off + 3] > 128) {
      mask[i] = 1;
      if (decoded.rgba[off] > 35 || decoded.rgba[off + 1] > 35 || decoded.rgba[off + 2] > 45) {
        rSum += decoded.rgba[off]; gSum += decoded.rgba[off + 1]; bSum += decoded.rgba[off + 2]; cnt++;
      }
    }
  }
  return { mask, avgColor: cnt > 0 ? [Math.round(rSum / cnt), Math.round(gSum / cnt), Math.round(bSum / cnt)] : null };
}

function setPx(rgba: Uint8Array, x: number, y: number, r: number, g: number, b: number, a: number): void {
  if (x < 0 || x >= SPRITE_SIZE || y < 0 || y >= SPRITE_SIZE) return;
  const off = (y * SPRITE_SIZE + x) * 4;
  rgba[off] = r; rgba[off + 1] = g; rgba[off + 2] = b; rgba[off + 3] = a;
}

function axisColor(axis: string): RGB {
  switch (axis) {
    case "SYS": return [78, 168, 222];
    case "SCR": return [74, 222, 128];
    case "DOC": return [244, 196, 84];
    case "MED": return [244, 114, 182];
    case "ENT": return [167, 139, 250];
    default: return [248, 113, 113];
  }
}

function shiftHueSlightly(c: RGB, delta: number): RGB {
  return [
    Math.max(30, Math.min(245, Math.round(c[0] + delta))),
    Math.max(30, Math.min(245, Math.round(c[1] - delta * 0.6))),
    Math.max(30, Math.min(245, Math.round(c[2] + delta * 0.4))),
  ];
}

function blendRgb(a: RGB, b: RGB, t: number): RGB {
  const inv = 1 - t;
  return [Math.round(a[0] * inv + b[0] * t), Math.round(a[1] * inv + b[1] * t), Math.round(a[2] * inv + b[2] * t)];
}

function scaleRgb(c: RGB, k: number): RGB {
  return [Math.min(255, Math.round(c[0] * k)), Math.min(255, Math.round(c[1] * k)), Math.min(255, Math.round(c[2] * k))];
}

function rgbHex(c: RGB): string {
  return `#${c.map((v) => v.toString(16).padStart(2, "0")).join("")}`;
}

export function applyPolarityOverlay(
  baseSpriteB64: string,
  axis: "SYS" | "SCR" | "DOC" | "MED" | "ENT" | "GLT"
): { spriteB64: string; palette: string[] } {
  const decoded = decodeSimplePngRgba(baseSpriteB64);
  if (!decoded || decoded.width !== SPRITE_SIZE || decoded.height !== SPRITE_SIZE) {
    return { spriteB64: baseSpriteB64, palette: [] };
  }
  const rgba = new Uint8Array(decoded.rgba);
  const col = axisColor(axis);
  const hi = scaleRgb(col, 1.32);

  if (axis === "SYS") {
    for (let y = 12; y <= 46; y += 2) {
      for (const x of [3, 4, 59, 60]) {
        if (rgba[(y * 64 + x) * 4 + 3] === 0) {
          setPx(rgba, x, y, col[0], col[1], col[2], 255);
          setPx(rgba, x, y + 1, hi[0], hi[1], hi[2], 255);
        }
      }
    }
    for (let x = 24; x <= 39; x++) {
      if (rgba[(4 * 64 + x) * 4 + 3] === 0) setPx(rgba, x, 4, hi[0], hi[1], hi[2], 255);
    }
  } else if (axis === "SCR") {
    const orbs = [[7, 10], [55, 10], [6, 48], [56, 48]];
    for (const [ox, oy] of orbs) {
      for (let dy = 0; dy < 4; dy++) {
        for (let dx = 0; dx < 4; dx++) {
          const c = (dx === 1 || dx === 2) && (dy === 1 || dy === 2) ? hi : col;
          setPx(rgba, ox + dx, oy + dy, c[0], c[1], c[2], 255);
        }
      }
    }
  } else if (axis === "DOC") {
    for (let a = 0; a < 36; a++) {
      const ang = (Math.PI * 2 * a) / 36;
      const x = Math.round(32 + Math.cos(ang) * 28);
      const y = Math.round(32 + Math.sin(ang) * 28);
      if (x >= 1 && x < 63 && y >= 1 && y < 63 && rgba[(y * 64 + x) * 4 + 3] === 0) {
        const c = a % 2 === 0 ? hi : col;
        setPx(rgba, x, y, c[0], c[1], c[2], 255);
      }
    }
  } else if (axis === "MED") {
    for (let i = 0; i < 16; i++) {
      const y = 14 + i * 2;
      const wave = Math.round(Math.sin(i * 0.7) * 3);
      for (const sx of [5 + wave, 58 - wave]) {
        if (rgba[(y * 64 + sx) * 4 + 3] === 0) {
          setPx(rgba, sx, y, hi[0], hi[1], hi[2], 255);
          setPx(rgba, sx + (sx < 32 ? 1 : -1), y, 56, 224, 255, 255);
        }
      }
    }
  } else if (axis === "ENT") {
    const pts = [[32, 3], [32, 60], [3, 32], [60, 32], [11, 11], [52, 11], [11, 52], [52, 52]];
    for (const [px, py] of pts) {
      for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          if (Math.abs(dx) + Math.abs(dy) <= 2) {
            const x = px + dx, y = py + dy;
            if (x > 0 && x < 63 && y > 0 && y < 63 && rgba[(y * 64 + x) * 4 + 3] === 0) {
              const c = dx === 0 && dy === 0 ? hi : col;
              setPx(rgba, x, y, c[0], c[1], c[2], 255);
            }
          }
        }
      }
    }
  } else {
    for (let y = 8; y < 56; y += 6) {
      for (let x = 2; x < 62; x++) {
        if (rgba[(y * 64 + x) * 4 + 3] > 0 && x % 5 === 0) {
          setPx(rgba, Math.min(62, x + 2), y, 255, 64, 148, 255);
          setPx(rgba, Math.max(1, x - 2), y, 56, 248, 232, 255);
        }
      }
    }
  }

  applyOutline(rgba, [16, 20, 30]);
  return {
    spriteB64: encodeRgbaToPngBase64(rgba, SPRITE_SIZE, SPRITE_SIZE),
    palette: [rgbHex(col), rgbHex(hi)],
  };
}
