import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { ImageDecoder, MutationSeed, requestAiConcept, requestAiPixelSprite, requestAiSvgPixelSprite, SvgRasterizer } from "./ai";
import { collectDirectoryFiles, digestFilePath, digestRawBytes } from "./digest";
import { pickRandomReadOnlyFile } from "./forager";
import { MUTATION_QUIRKS, pickFailedArchetype, pickLineageAwareArchetype } from "./archetypes";
import { applyPolarityOverlay, generateEggSprite, generateProceduralSprite } from "./pixel";
import {
  builtinBosses,
  computeStats,
  generateSingleNewSkill,
  rollFeedLearnedSkill,
  simulateBattle,
  startInteractiveBattle,
  startP2pBattleSession,
  stepInteractiveBattle,
  stepP2pBattleSession,
  outcomeBudgetMultiplier,
  stagePowerBudget,
} from "./skills";
import {
  ActiveState,
  AiConfig,
  BattleFighter,
  BattleResult,
  BattleDebuff,
  BattleDebuffKind,
  DataOrgan,
  DataOrganEffect,
  InteractiveBattleState,
  P2pActionPayload,
  P2pFighterPayload,
  P2pSettlementRequest,
  P2pSettlementResponse,
  blendEcology,
  defaultAiConfig,
  defaultEcology,
  dominantAxis,
  Ecology,
  EcologyAxis,
  EvolutionEdge,
  EvolutionOutcome,
  EvolveResponse,
  FeedLogEntry,
  FeedResponse,
  FileDigest,
  GameSnapshot,
  LegacyTrait,
  MonsterNode,
  normalizeEcology,
  secondaryAxis,
  StaticMetrics,
} from "./types";

interface PersistedDb {
  version: number;
  active: ActiveState;
  nodes: MonsterNode[];
  edges: EvolutionEdge[];
  feedLogs: FeedLogEntry[];
  consumedHashes?: string[];
  aiConfig: AiConfig;
}

export interface EngineHooks {
  beforeFeed?: (digest: FileDigest, active: ActiveState) => void;
  afterFeed?: (res: FeedResponse, active: ActiveState, node: MonsterNode) => void;
  beforeEvolve?: (ctx: {
    current: MonsterNode;
    nextStage: number;
    ecology: Ecology;
    stats: Stats;
    powerBudget: number;
    outcome: EvolutionOutcome;
  }) => void;
  afterEvolve?: (res: EvolveResponse) => void;
  beforeBattle?: (left: BattleFighter, right: BattleFighter) => void;
  afterBattle?: (res: BattleResult) => void;
  onTickLife?: (snap: GameSnapshot) => void;
}

export class BitMonEngine {
  private dbPath: string | null;
  private db: PersistedDb;
  private imageDecoder: ImageDecoder;
  private svgRasterizer?: SvgRasterizer;
  private hooks: Array<{ name: keyof EngineHooks; fn: (...args: any[]) => any }> = [];

  constructor(dbPath: string | null, imageDecoder: ImageDecoder, svgRasterizer?: SvgRasterizer) {
    this.dbPath = dbPath;
    this.imageDecoder = imageDecoder;
    this.svgRasterizer = svgRasterizer;
    this.db = this.loadOrInit();
  }

  private loadOrInit(): PersistedDb {
    if (this.dbPath && fs.existsSync(this.dbPath)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(this.dbPath, "utf8")) as PersistedDb;
        if (parsed && Array.isArray(parsed.nodes) && parsed.nodes.length > 0 && parsed.active) {
          parsed.aiConfig = { ...defaultAiConfig(), ...(parsed.aiConfig || {}) };
          if (!Array.isArray(parsed.consumedHashes)) {
            parsed.consumedHashes = [...new Set((parsed.feedLogs || []).map((l) => l.fileHash).filter(Boolean))];
          }
          const nowIso = new Date().toISOString();
          parsed.active.satiety = typeof parsed.active.satiety === "number" ? parsed.active.satiety : 82;
          parsed.active.lastDecayAt = parsed.active.lastDecayAt || nowIso;
          parsed.active.lastManualFeedAt = parsed.active.lastManualFeedAt || nowIso;
          parsed.active.lastAutoForageAt = parsed.active.lastAutoForageAt || new Date(0).toISOString();
          parsed.active.careMistakesInStage = parsed.active.careMistakesInStage || 0;
          parsed.active.autoForageEnabled = parsed.active.autoForageEnabled ?? true;
          const curNode = parsed.nodes.find((n) => n.id === parsed.active.currentNodeId);
          for (const n of parsed.nodes) {
            if (!Array.isArray(n.skillPool)) n.skillPool = [...(n.skills || [])];
            if (n.stage === 0) { n.skills = []; n.skillPool = []; }
          }
          if (curNode) {
            parsed.active.energyRequired = requiredEnergy(curNode.stage);
          }
          return parsed;
        }
      } catch {
        // fall through to fresh bootstrap
      }
    }
    const egg = createEggNode();
    const initial: PersistedDb = {
      version: 1,
      active: {
        currentNodeId: egg.id,
        energy: 0,
        energyRequired: requiredEnergy(0),
        pendingEcology: defaultEcology(),
        pendingMetrics: { ...egg.metrics },
        pendingDiet: {},
        pendingFlavors: {},
        pendingKeywords: [],
        feedCountInStage: 0,
        repeatedAttemptsInStage: 0,
        maxFileSizeInStage: 0,
        satiety: 85,
        lastDecayAt: new Date().toISOString(),
        lastManualFeedAt: new Date().toISOString(),
        lastAutoForageAt: new Date(0).toISOString(),
        careMistakesInStage: 0,
        autoForageEnabled: true,
      },
      nodes: [egg],
      edges: [],
      feedLogs: [],
      consumedHashes: [],
      aiConfig: defaultAiConfig(),
    };
    this.persist(initial);
    return initial;
  }

  private persist(data: PersistedDb = this.db): void {
    if (!this.dbPath) return;
    const dir = path.dirname(this.dbPath);
    fs.mkdirSync(dir, { recursive: true });
    const tmp = `${this.dbPath}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2), "utf8");
    fs.renameSync(tmp, this.dbPath);
  }

  registerHook<K extends keyof EngineHooks>(name: K, fn: NonNullable<EngineHooks[K]>): () => void {
    const entry = { name, fn: fn as (...args: any[]) => any };
    this.hooks.push(entry);
    return () => {
      const idx = this.hooks.indexOf(entry);
      if (idx >= 0) this.hooks.splice(idx, 1);
    };
  }

  clearHooks(): void {
    this.hooks = [];
  }

  private runHooks(name: keyof EngineHooks, ...args: any[]): void {
    for (const h of this.hooks) {
      if (h.name !== name) continue;
      try {
        h.fn(...args);
      } catch {
        // isolate hook error from crashing engine
      }
    }
  }

  getLiveDb(): PersistedDb {
    return this.db;
  }

  persistNow(): void {
    this.persist();
  }

  snapshot(): GameSnapshot {
    this.syncBattleDebuff();
    const currentNode =
      this.db.nodes.find((n) => n.id === this.db.active.currentNodeId) ||
      this.db.nodes[this.db.nodes.length - 1];
    return {
      active: this.db.active,
      currentNode,
      nodes: this.db.nodes,
      edges: this.db.edges,
      recentFeeds: this.db.feedLogs.slice(-24).reverse(),
      aiConfig: this.db.aiConfig,
      bosses: builtinBosses(),
    };
  }

  private hasConsumed(fileHash: string): boolean {
    const list = this.db.consumedHashes || [];
    return list.includes(fileHash);
  }

  private markConsumed(fileHash: string): void {
    if (!this.db.consumedHashes) this.db.consumedHashes = [];
    if (!this.db.consumedHashes.includes(fileHash)) {
      this.db.consumedHashes.push(fileHash);
      if (this.db.consumedHashes.length > 5000) {
        this.db.consumedHashes = this.db.consumedHashes.slice(-5000);
      }
    }
  }

  feedFilePath(targetPath: string): FeedResponse {
    const stat = fs.statSync(targetPath);
    if (stat.isDirectory()) {
      return this.feedDirectoryPath(targetPath);
    }
    const digest = digestFilePath(targetPath);
    return this.applyDigest(digest);
  }

  private feedDirectoryPath(dirPath: string): FeedResponse {
    const dirName = path.basename(dirPath) || "dir";
    const files = collectDirectoryFiles(dirPath, 6, 2000);
    if (files.length === 0) {
      throw new Error("这个文件夹里没有可吞噬的文件");
    }

    const freshDigests: FileDigest[] = [];
    let skipped = 0;
    for (const fp of files) {
      try {
        const d = digestFilePath(fp);
        if (this.hasConsumed(d.fileHash) || freshDigests.some((x) => x.fileHash === d.fileHash)) {
          skipped++;
        } else {
          freshDigests.push(d);
        }
      } catch {
        skipped++;
      }
    }

    if (freshDigests.length === 0) {
      const dummy = digestFilePath(files[0]);
      dummy.reactionLine = `文件夹【${dirName}】里的文件全都吃过啦，重复投喂无效！`;
      return { digest: dummy, energyGain: 0, repeated: true, snapshot: this.snapshot() };
    }

    const active = this.db.active;
    const current = this.findNode(active.currentNodeId);
    const alpha = [0.55, 0.4, 0.32, 0.25, 0.2, 0.2][Math.min(5, current.stage)];

    let mergedEco: Ecology = { sys: 0, scr: 0, doc: 0, med: 0, ent: 0, glt: 0 };
    let totalSize = 0;
    let entropySum = 0;
    let compSum = 0;
    let maxAge = 0;
    let anyRelic = false;
    let anyShield = false;
    let condensedSum = 0;
    let purityWeightSum = 0;
    const extCounts: Record<string, number> = {};

    for (const d of freshDigests) {
      this.markConsumed(d.fileHash);
      const kb = d.condensedKB ?? Math.max(1, Math.round(d.sizeBytes / 1024));
      const w = Math.max(1, kb);
      const pur = d.purity ?? 0.65;
      mergedEco.sys += d.ecology.sys * w;
      mergedEco.scr += d.ecology.scr * w;
      mergedEco.doc += d.ecology.doc * w;
      mergedEco.med += d.ecology.med * w;
      mergedEco.ent += d.ecology.ent * w;
      mergedEco.glt += d.ecology.glt * w;
      totalSize += d.sizeBytes;
      entropySum += d.metrics.entropy * w;
      compSum += d.metrics.complexity * w;
      purityWeightSum += pur * w;
      maxAge = Math.max(maxAge, d.metrics.ageScore);
      anyRelic = anyRelic || d.metrics.isRelic;
      anyShield = anyShield || d.privacyShielded;
      condensedSum += kb;
      extCounts[d.ext] = (extCounts[d.ext] || 0) + 1;
      active.pendingDiet[d.ext] = (active.pendingDiet[d.ext] || 0) + 1;
      if (!active.pendingFlavors) active.pendingFlavors = {};
      for (const fl of d.subFlavors || []) {
        active.pendingFlavors[fl] = (active.pendingFlavors[fl] || 0) + 1;
      }
      addCondensedToPool(active, d.ecology, kb, d.sizeBytes, pur, d.subFlavors || []);
      active.pendingMetrics.salt = mixSalt(active.pendingMetrics.salt, d.metrics.salt);
      for (const kw of d.metrics.safeKeywords) {
        if (!active.pendingKeywords.includes(kw) && active.pendingKeywords.length < 12) {
          active.pendingKeywords.push(kw);
        }
      }
    }

    const totalWeight = Math.max(1, condensedSum);
    mergedEco = normalizeEcology(mergedEco);
    const avgEntropy = entropySum / totalWeight;
    const avgComp = compSum / totalWeight;
    const batchPurity = purityWeightSum / totalWeight;

    active.pendingEcology = computeWeightedPendingEcology(current.ecology, active.condensedByAxis);
    const metricAlpha = Math.min(0.75, Math.max(0.2, condensedSum / Math.max(1, active.energy + condensedSum)));
    active.pendingMetrics.entropy = active.pendingMetrics.entropy * (1 - metricAlpha) + avgEntropy * metricAlpha;
    active.pendingMetrics.complexity = active.pendingMetrics.complexity * (1 - metricAlpha) + avgComp * metricAlpha;
    active.pendingMetrics.ageScore = Math.max(active.pendingMetrics.ageScore, maxAge);
    active.pendingMetrics.isRelic = active.pendingMetrics.isRelic || anyRelic;
    active.pendingMetrics.safeKeywords = [...active.pendingKeywords];
    active.feedCountInStage += freshDigests.length;
    active.maxFileSizeInStage = Math.max(active.maxFileSizeInStage || 0, totalSize);

    const curDebuff = this.syncBattleDebuff();
    let energyGain = Math.max(0, Math.round(condensedSum));
    if (curDebuff?.kind === "OVERHEAT_FATIGUE" && energyGain > 0) {
      energyGain = Math.max(1, Math.round(energyGain * 0.8));
    }
    let cureTag = "";
    if (curDebuff) {
      curDebuff.remainingFixes = Math.max(0, curDebuff.remainingFixes - freshDigests.length);
      if (curDebuff.remainingFixes <= 0) {
        active.battleDebuff = null;
        cureTag = " 🩺 战败异常已修复痊愈！";
      }
    }
    active.satiety = Math.min(100, (active.satiety ?? 80) + Math.min(45, 16 + Math.round(Math.log2(freshDigests.length + 1) * 5)));
    active.lastManualFeedAt = new Date().toISOString();
    let megaNote = "";
    if (current.stage >= 5) {
      active.energy = active.energy + energyGain;
      megaNote = this.applyMegaUnlimitedGrowth(current, mergedEco, energyGain);
    } else {
      active.energy = Math.min(active.energyRequired * 2, active.energy + energyGain);
    }

    const topExts = Object.entries(extCounts)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 2)
      .map(([k]) => `.${k}`)
      .join("/");
    const skipNote = skipped > 0 ? `（跳过 ${skipped} 个重复）` : "";
    let learnedSkill = null;
    if (current.stage >= 1) {
      if (!Array.isArray(current.skillPool)) current.skillPool = [...current.skills];
      learnedSkill = rollFeedLearnedSkill(
        current.stage,
        dominantAxis(mergedEco),
        freshDigests[0]?.subFlavors?.[0],
        current.skillPool.map((x) => x.name),
        35
      );
      if (learnedSkill) {
        current.skillPool.push(learnedSkill);
        if (current.skills.length < 4) current.skills.push(learnedSkill);
      }
    }
    const learnTag = learnedSkill ? ` 💡顿悟新技能【${learnedSkill.name}】！` : "";
    const reactionLine = `提纯目录【${dirName}】内 ${freshDigests.length} 个文件${skipNote}，浓缩 ${formatKB(energyGain)}（纯度 ${Math.round(batchPurity * 100)}% · ${topExts}）！${megaNote}${learnTag}${cureTag}`;

    const summaryDigest: FileDigest = {
      ext: "dir",
      sizeBytes: totalSize,
      privacyShielded: anyShield,
      ecology: mergedEco,
      metrics: {
        entropy: avgEntropy,
        complexity: avgComp,
        ageScore: maxAge,
        isRelic: anyRelic,
        salt: active.pendingMetrics.salt,
        safeKeywords: [...active.pendingKeywords],
      },
      fileHash: `dir_${shortId()}`,
      reactionLine,
    };

    this.db.feedLogs.push({
      id: `feed_${shortId()}`,
      nodeId: current.id,
      ext: `dir(${freshDigests.length})`,
      sizeBytes: totalSize,
      entropy: avgEntropy,
      dominantAxis: dominantAxis(mergedEco),
      energyGain,
      privacyShielded: anyShield,
      fileHash: summaryDigest.fileHash,
      reaction: reactionLine,
      createdAt: new Date().toISOString(),
    });
    if (this.db.feedLogs.length > 300) {
      this.db.feedLogs = this.db.feedLogs.slice(-300);
    }

    this.persist();
    return { digest: summaryDigest, energyGain, repeated: false, learnedSkill, snapshot: this.snapshot() };
  }

  feedRawBytes(fileName: string, buf: Buffer, totalSize: number): FeedResponse {
    const digest = digestRawBytes(fileName, buf, totalSize);
    return this.applyDigest(digest);
  }

  private applyDigest(digest: FileDigest, isAutoForage = false): FeedResponse {
    if (this.hasConsumed(digest.fileHash)) {
      if (!isAutoForage) {
        this.db.active.repeatedAttemptsInStage = (this.db.active.repeatedAttemptsInStage || 0) + 1;
        this.persist();
      }
      digest.reactionLine = `这个 .${digest.ext} 文件已经吃过啦，重复投喂无效（总敷衍容易进化翻车哦！）`;
      return { digest, energyGain: 0, repeated: true, snapshot: this.snapshot() };
    }

    const active = this.db.active;
    const current = this.findNode(active.currentNodeId);
    this.runHooks("beforeFeed", digest, active);
    const purity = digest.purity ?? 0.65;
    const rawCondensed = digest.condensedKB ?? Math.max(1, Math.round(digest.sizeBytes / 1024));
    let energyGain = isAutoForage
      ? (purity <= 0.15 ? Math.round(rawCondensed * 0.65) : Math.max(1, Math.round(rawCondensed * 0.65)))
      : rawCondensed;
    const satGain = isAutoForage ? 18 : Math.min(36, Math.round(14 + Math.log2(energyGain + 2) * 3));

    active.satiety = Math.min(100, (active.satiety ?? 80) + satGain);
    if (isAutoForage) {
      active.lastAutoForageAt = new Date().toISOString();
    } else {
      active.lastManualFeedAt = new Date().toISOString();
    }

    const prevTotalKB = Math.max(0, active.energy);
    addCondensedToPool(active, digest.ecology, energyGain, digest.sizeBytes, purity, digest.subFlavors || []);
    active.pendingEcology = computeWeightedPendingEcology(current.ecology, active.condensedByAxis);
    const weightAlpha = Math.min(0.85, Math.max(0.08, energyGain / Math.max(1, prevTotalKB + energyGain)));
    active.pendingMetrics.entropy =
      active.pendingMetrics.entropy * (1 - weightAlpha) + digest.metrics.entropy * weightAlpha;
    active.pendingMetrics.complexity =
      active.pendingMetrics.complexity * (1 - weightAlpha) + digest.metrics.complexity * weightAlpha;
    active.pendingMetrics.ageScore = Math.max(active.pendingMetrics.ageScore, digest.metrics.ageScore);
    active.pendingMetrics.isRelic = active.pendingMetrics.isRelic || digest.metrics.isRelic;
    active.pendingMetrics.salt = mixSalt(active.pendingMetrics.salt, digest.metrics.salt);

    for (const kw of digest.metrics.safeKeywords) {
      if (!active.pendingKeywords.includes(kw) && active.pendingKeywords.length < 12) {
        active.pendingKeywords.push(kw);
      }
    }
    active.pendingMetrics.safeKeywords = [...active.pendingKeywords];
    active.pendingDiet[digest.ext] = (active.pendingDiet[digest.ext] || 0) + 1;
    if (!active.pendingFlavors) active.pendingFlavors = {};
    for (const fl of digest.subFlavors || []) {
      active.pendingFlavors[fl] = (active.pendingFlavors[fl] || 0) + 1;
    }
    active.feedCountInStage += 1;
    active.maxFileSizeInStage = Math.max(active.maxFileSizeInStage || 0, digest.sizeBytes);

    const curDebuff = this.syncBattleDebuff();
    if (curDebuff?.kind === "OVERHEAT_FATIGUE" && energyGain > 0) {
      energyGain = Math.max(1, Math.round(energyGain * 0.8));
    }
    let cureTag = "";
    if (curDebuff) {
      curDebuff.remainingFixes = Math.max(0, curDebuff.remainingFixes - 1);
      if (curDebuff.remainingFixes <= 0) {
        active.battleDebuff = null;
        cureTag = " 🩺 战败异常已修复痊愈！";
      }
    }
    let megaNote = "";
    if (current.stage >= 5) {
      active.energy = active.energy + energyGain;
      megaNote = this.applyMegaUnlimitedGrowth(current, digest.ecology, energyGain);
    } else {
      active.energy = Math.min(active.energyRequired * 2, active.energy + energyGain);
    }
    if (purity <= 0.15) {
      digest.reactionLine = `⚠️ 检测到极低纯度/重复填充数据（纯度 ${Math.round(purity * 100)}%），仅提纯出 ${formatKB(energyGain)}！`;
    }
    let learnedSkill = null;
    if (current.stage >= 1) {
      if (!Array.isArray(current.skillPool)) current.skillPool = [...current.skills];
      learnedSkill = rollFeedLearnedSkill(
        current.stage,
        dominantAxis(digest.ecology),
        digest.subFlavors?.[0],
        current.skillPool.map((x) => x.name),
        isAutoForage ? 15 : 22
      );
      if (learnedSkill) {
        current.skillPool.push(learnedSkill);
        if (current.skills.length < 4) current.skills.push(learnedSkill);
      }
    }
    const learnTag = learnedSkill ? ` 💡顿悟新技能【${learnedSkill.name}】！` : "";
    if (megaNote || learnTag || cureTag) {
      digest.reactionLine = `${digest.reactionLine}${megaNote}${learnTag}${cureTag}`;
    }

    this.markConsumed(digest.fileHash);
    this.db.feedLogs.push({
      id: `feed_${shortId()}`,
      nodeId: current.id,
      ext: digest.ext,
      sizeBytes: digest.sizeBytes,
      entropy: digest.metrics.entropy,
      dominantAxis: dominantAxis(digest.ecology),
      energyGain,
      privacyShielded: digest.privacyShielded,
      fileHash: digest.fileHash,
      reaction: digest.reactionLine,
      createdAt: new Date().toISOString(),
    });
    if (this.db.feedLogs.length > 300) {
      this.db.feedLogs = this.db.feedLogs.slice(-300);
    }

    this.persist();
    const feedRes: FeedResponse = { digest, energyGain, repeated: false, learnedSkill, snapshot: this.snapshot() };
    this.runHooks("afterFeed", feedRes, active, current);
    feedRes.snapshot = this.snapshot();
    return feedRes;
  }

  async triggerEvolution(): Promise<EvolveResponse> {
    const active = this.db.active;
    const current = this.findNode(active.currentNodeId);
    if (current.stage >= 5) {
      throw new Error("已达究极体 Stage 5！可从进化图谱退化回溯走新分支，或孵化一颗新蛋。");
    }
    if (active.energy < active.energyRequired) {
      throw new Error(`进化能量不足（${active.energy}/${active.energyRequired}），继续拖入文件投喂吧！`);
    }

    const nextStage = current.stage + 1;
    const allNames = this.db.nodes.map((n) => n.speciesName);
    const { outcome, rareBadges } = rollEvolutionOutcomeWithAscension(
      current, active, active.pendingEcology, active.pendingMetrics
    );
    const mutation = rollMutationSeed(
      allNames, active.pendingFlavors || {}, current, nextStage, outcome, rareBadges
    );
    const ecology = applyRandomDrift(normalizeEcology(active.pendingEcology));
    const nextLineageMarks = [...(current.metrics.lineageMarks || []), mutation.quirk].slice(-3);
    const metrics: StaticMetrics = {
      ...active.pendingMetrics,
      salt: mixSalt(active.pendingMetrics.salt, mutation.nonce),
      safeKeywords: [...active.pendingKeywords],
      subFlavors: Object.keys(active.pendingFlavors || {}).slice(0, 6),
      archetypeCn: mutation.archetypeCn,
      visualSummary: `${mutation.archetypeHint}, ${mutation.quirk}`,
      lineageMarks: nextLineageMarks,
    };
    const legacyTraits = current.legacyTraits.map((t) => ({ ...t }));
    const overRatio = Math.min(2.0, Math.max(1.0, active.energy / Math.max(1, active.energyRequired)));
    const avgPurity = Math.max(0.05, Math.min(1.0, active.avgPurityInStage ?? 0.65));
    const overMult = 1 + (overRatio - 1) * 0.25;
    const purityMult = 0.90 + avgPurity * 0.25;
    const distillMult = Math.max(0.85, Math.min(1.42, overMult * purityMult));
    const baseStats = computeStats(nextStage, ecology, metrics, outcome, rareBadges);
    const stats: Stats = {
      hp: Math.round(baseStats.hp * distillMult),
      atk: Math.round(baseStats.atk * distillMult),
      def: Math.round(baseStats.def * distillMult),
      spd: Math.round(baseStats.spd * distillMult),
    };
    const powerBudget = Math.round(stagePowerBudget(nextStage) * outcomeBudgetMultiplier(outcome, rareBadges) * distillMult);
    const evCtx = { current, nextStage, ecology, stats, powerBudget, outcome };
    this.runHooks("beforeEvolve", evCtx);
    const dataOrgans = condenseDataOrgans(active, ecology, avgPurity);
    const rawBytesFed = active.rawBytesInStage || 0;
    const condensedFedKB = active.energy;
    mutation.distillSummary = `distilled ${formatKB(condensedFedKB)} from ${formatKB(Math.round(rawBytesFed / 1024))} raw data, purity ${Math.round(avgPurity * 100)}%, over-condensation ${Math.round(overRatio * 100)}%`;
    mutation.organHints = dataOrgans.map((o) => `${o.name}(${o.flavor}): ${o.summary}`);
    const cfg = this.db.aiConfig;

    let notice: string | null = null;
    let genMode: "procedural" | "ai-hybrid" | "ai" = "procedural";
    let speciesName = "";
    let loreText = "";
    const inheritedPool = (current.skillPool && current.skillPool.length > 0 ? current.skillPool : current.skills || []).map((x) => ({ ...x }));
    const inheritedEquipped = (current.skills || []).slice(0, 4).map((x) => ({ ...x }));
    let newSkill = generateSingleNewSkill(
      nextStage, ecology, metrics, legacyTraits, outcome, inheritedPool.map((x) => x.name)
    );
    let visualPrompt: string | null = null;

    if (cfg.enabled && cfg.textApiKey.trim()) {
      try {
        const concept = await requestAiConcept(
          cfg, nextStage, current.speciesName, ecology, metrics, active.pendingDiet, legacyTraits, mutation
        );
        speciesName = concept.speciesName;
        loreText = concept.loreText;
        visualPrompt = concept.visualPrompt;
        metrics.visualSummary = concept.visualPrompt.slice(0, 180);
        if (concept.skills.length > 0) {
          const aiSk = concept.skills[0];
          aiSk.id = `ai_${nextStage}_${shortId()}`;
          newSkill = aiSk;
        }
        genMode = "ai-hybrid";
      } catch (err: any) {
        notice = `AI 概念生成失败，已自动降级为离线演化：${err?.message || err}`;
      }
    }

    const skillPool = [...inheritedPool, newSkill];
    const skills = inheritedEquipped.length < 4 ? [...inheritedEquipped, newSkill] : inheritedEquipped;

    if (!speciesName) {
      const iden = buildProceduralIdentity(nextStage, ecology, metrics, active.pendingDiet, legacyTraits, mutation);
      speciesName = iden.speciesName;
      loreText = iden.loreText;
    }

    const parentSprite = current.stage > 0 ? current.spriteB64 : undefined;
    let spriteB64 = "";
    let palette: string[] = [];

    if (cfg.enabled && cfg.imageEnabled) {
      const prompt = visualPrompt || `retro 16-bit pixel monster ${speciesName}, ${mutation.archetypeHint}, ${mutation.quirk}`;
      const imgResult = await this.generateAiSpriteSmart(cfg, nextStage, speciesName, prompt, mutation, parentSprite);
      if (imgResult.spriteB64) {
        spriteB64 = imgResult.spriteB64;
        palette = imgResult.palette;
        genMode = "ai";
      }
      if (imgResult.notice) {
        notice = notice ? `${notice}；${imgResult.notice}` : imgResult.notice;
      }
    }

    if (!spriteB64) {
      const proc = generateProceduralSprite(nextStage, ecology, metrics, parentSprite, mutation.bodyPlan, outcome);
      spriteB64 = proc.spriteB64;
      palette = proc.palette;
    }

    speciesName = ensureUniqueSpeciesName(speciesName, nextStage, allNames, dominantAxis(ecology), mutation);

    const newNode: MonsterNode = {
      id: `mon_${shortId()}`,
      stage: nextStage,
      speciesName,
      loreText,
      ecology,
      metrics,
      legacyTraits,
      spriteB64,
      palette,
      stats,
      skills,
      skillPool,
      powerBudget,
      genMode,
      evolutionOutcome: outcome,
      rareBadges,
      dataOrgans,
      evolvePurity: +avgPurity.toFixed(3),
      evolveOverCondense: +overRatio.toFixed(2),
      evolveRawBytes: rawBytesFed,
      evolveCondensedKB: condensedFedKB,
      createdAt: new Date().toISOString(),
    };

    const edgeType = outcome === "normal" ? "evolve" : outcome === "glitch" ? "mutate" : outcome;
    const edge: EvolutionEdge = {
      id: `edge_${shortId()}`,
      fromNodeId: current.id,
      toNodeId: newNode.id,
      edgeType,
      dietSummary: { ...active.pendingDiet },
      createdAt: new Date().toISOString(),
    };

    this.db.nodes.push(newNode);
    this.db.edges.push(edge);
    this.db.active = {
      currentNodeId: newNode.id,
      energy: 0,
      energyRequired: requiredEnergy(nextStage),
      pendingEcology: { ...ecology },
      pendingMetrics: { ...metrics, safeKeywords: [] },
      pendingDiet: {},
      pendingFlavors: {},
      pendingKeywords: [],
      feedCountInStage: 0,
      repeatedAttemptsInStage: 0,
      maxFileSizeInStage: 0,
      satiety: this.db?.active?.satiety ?? 85,
      lastDecayAt: this.db?.active?.lastDecayAt ?? new Date().toISOString(),
      lastManualFeedAt: this.db?.active?.lastManualFeedAt ?? new Date().toISOString(),
      lastAutoForageAt: this.db?.active?.lastAutoForageAt ?? new Date(0).toISOString(),
      careMistakesInStage: 0,
      autoForageEnabled: this.db?.active?.autoForageEnabled ?? true,
      battleDebuff: this.db?.active?.battleDebuff ?? null,
      p2pWins: this.db?.active?.p2pWins ?? 0,
      p2pLosses: this.db?.active?.p2pLosses ?? 0,
      rawBytesInStage: 0,
      condensedByAxis: emptyAxisTotals(),
      condensedByFlavor: {},
      avgPurityInStage: 0.65,
    };

    this.persist();
    const evRes: EvolveResponse = { newNode, notice, snapshot: this.snapshot() };
    this.runHooks("afterEvolve", evRes);
    evRes.snapshot = this.snapshot();
    return evRes;
  }

  devolveToNode(targetNodeId: string): GameSnapshot {
    const current = this.findNode(this.db.active.currentNodeId);
    const target = this.findNode(targetNodeId);
    if (target.id === current.id) {
      throw new Error("当前已处于该形态节点");
    }

    if (current.stage > target.stage && current.stage >= 1) {
      const axis = dominantAxis(current.ecology);
      const trait = legacyTraitForAxis(axis);
      if (!target.legacyTraits.some((t) => t.axis === axis)) {
        target.legacyTraits = [trait, ...target.legacyTraits].slice(0, 2);
      }
      this.db.edges.push({
        id: `edge_${shortId()}`,
        fromNodeId: current.id,
        toNodeId: target.id,
        edgeType: "devolve",
        dietSummary: {},
        createdAt: new Date().toISOString(),
      });
    }

    const blended =
      current.stage > target.stage
        ? blendEcology(target.ecology, current.ecology, 0.2)
        : { ...target.ecology };

    this.db.active = {
      currentNodeId: target.id,
      energy: 0,
      energyRequired: requiredEnergy(target.stage),
      pendingEcology: blended,
      pendingMetrics: { ...target.metrics, safeKeywords: [] },
      pendingDiet: {},
      pendingFlavors: {},
      pendingKeywords: [],
      feedCountInStage: 0,
      repeatedAttemptsInStage: 0,
      maxFileSizeInStage: 0,
      satiety: this.db?.active?.satiety ?? 85,
      lastDecayAt: this.db?.active?.lastDecayAt ?? new Date().toISOString(),
      lastManualFeedAt: this.db?.active?.lastManualFeedAt ?? new Date().toISOString(),
      lastAutoForageAt: this.db?.active?.lastAutoForageAt ?? new Date(0).toISOString(),
      careMistakesInStage: 0,
      autoForageEnabled: this.db?.active?.autoForageEnabled ?? true,
    };
    this.persist();
    return this.snapshot();
  }

  async reskinNodeWithAi(nodeId: string): Promise<EvolveResponse> {
    const node = this.findNode(nodeId);
    if (node.stage === 0) throw new Error("数码蛋无需重塑，请先拖文件孵化");
    const cfg = this.db.aiConfig;
    if (!cfg.enabled) throw new Error("请先在设置页启用 AI 混合模式并填写 API Key");

    const parentEdge = [...this.db.edges]
      .reverse()
      .find((e) => e.toNodeId === node.id && e.edgeType !== "devolve");
    const trueParent = parentEdge
      ? this.db.nodes.find((n) => n.id === parentEdge.fromNodeId) || node
      : node;
    const dietForReskin = parentEdge?.dietSummary || {};

    const flavorMap: Record<string, number> = {};
    for (const fl of node.metrics.subFlavors || []) flavorMap[fl] = 1;
    const reskinOutcome = node.evolutionOutcome || "normal";
    const otherNames = this.db.nodes.filter((n) => n.id !== node.id).map((n) => n.speciesName);
    const reskinBadges = node.rareBadges && node.rareBadges.length > 0 ? node.rareBadges : (reskinOutcome !== "normal" && reskinOutcome !== "failed" ? [reskinOutcome] : []);
    const mutation = rollMutationSeed(otherNames, flavorMap, trueParent, node.stage, reskinOutcome, reskinBadges);
    node.metrics.salt = mixSalt(trueParent.metrics.salt, mutation.nonce);
    node.metrics.archetypeCn = mutation.archetypeCn;
    node.metrics.lineageMarks = [...(trueParent.metrics.lineageMarks || []), mutation.quirk].slice(-3);
    let notice: string | null = null;
    let visualPrompt = `16-bit pixel monster evolving from ${trueParent.speciesName}, ${mutation.archetypeHint}, ${mutation.quirk}`;

    if (cfg.textApiKey.trim()) {
      try {
        const c = await requestAiConcept(
          cfg, node.stage, trueParent.speciesName, node.ecology, node.metrics, dietForReskin, node.legacyTraits, mutation
        );
        const otherNames = this.db.nodes.filter((n) => n.id !== node.id).map((n) => n.speciesName);
        node.speciesName = ensureUniqueSpeciesName(c.speciesName, node.stage, otherNames, dominantAxis(node.ecology), mutation);
        node.loreText = c.loreText;
        if (c.skills.length > 0 && node.stage >= 1) {
          if (!Array.isArray(node.skillPool)) node.skillPool = [...node.skills];
          const fresh = { ...c.skills[0], id: `ai_rs_${shortId()}` };
          if (!node.skillPool.some((x) => x.name === fresh.name)) {
            node.skillPool.push(fresh);
            if (node.skills.length < 4) node.skills.push(fresh);
          }
        }
        visualPrompt = c.visualPrompt;
        node.metrics.visualSummary = c.visualPrompt.slice(0, 180);
        node.genMode = "ai-hybrid";
      } catch (err: any) {
        notice = `文本重塑失败：${err?.message || err}`;
      }
    }

    if (cfg.imageEnabled) {
      const parentSpriteForReskin = trueParent.stage > 0 ? trueParent.spriteB64 : undefined;
      const imgRes = await this.generateAiSpriteSmart(cfg, node.stage, node.speciesName, visualPrompt, mutation, parentSpriteForReskin);
      if (imgRes.spriteB64) {
        node.spriteB64 = imgRes.spriteB64;
        node.palette = imgRes.palette;
        node.genMode = "ai";
      }
      if (imgRes.notice) {
        notice = notice ? `${notice}；${imgRes.notice}` : imgRes.notice;
      }
    }

    this.persist();
    return { newNode: node, notice, snapshot: this.snapshot() };
  }

  spawnNewEgg(): GameSnapshot {
    const egg = createEggNode();
    this.db.nodes.push(egg);
    this.db.active = {
      currentNodeId: egg.id,
      energy: 0,
      energyRequired: requiredEnergy(0),
      pendingEcology: defaultEcology(),
      pendingMetrics: { ...egg.metrics },
      pendingDiet: {},
      pendingFlavors: {},
      pendingKeywords: [],
      feedCountInStage: 0,
      repeatedAttemptsInStage: 0,
      maxFileSizeInStage: 0,
      satiety: this.db?.active?.satiety ?? 85,
      lastDecayAt: this.db?.active?.lastDecayAt ?? new Date().toISOString(),
      lastManualFeedAt: this.db?.active?.lastManualFeedAt ?? new Date().toISOString(),
      lastAutoForageAt: this.db?.active?.lastAutoForageAt ?? new Date(0).toISOString(),
      careMistakesInStage: 0,
      autoForageEnabled: this.db?.active?.autoForageEnabled ?? true,
    };
    this.persist();
    return this.snapshot();
  }


  private applyMegaUnlimitedGrowth(node: MonsterNode, eco: Ecology, energyGain: number): string {
    if (!node.megaTotals) {
      const seedKB = Math.max(1024, Math.min(65536, Math.round((node.evolveCondensedKB || 4096) * 0.15)));
      node.megaTotals = {
        SYS: Math.round(node.ecology.sys * seedKB),
        SCR: Math.round(node.ecology.scr * seedKB),
        DOC: Math.round(node.ecology.doc * seedKB),
        MED: Math.round(node.ecology.med * seedKB),
        ENT: Math.round(node.ecology.ent * seedKB),
        GLT: Math.round(node.ecology.glt * seedKB),
      };
    }
    node.megaTotals.SYS += Math.round(eco.sys * energyGain);
    node.megaTotals.SCR += Math.round(eco.scr * energyGain);
    node.megaTotals.DOC += Math.round(eco.doc * energyGain);
    node.megaTotals.MED += Math.round(eco.med * energyGain);
    node.megaTotals.ENT += Math.round(eco.ent * energyGain);
    node.megaTotals.GLT += Math.round(eco.glt * energyGain);
    node.megaFeedCount = (node.megaFeedCount || 0) + 1;

    const unit = Math.max(1, Math.round(Math.log2(energyGain / 32 + 2) * 1.4));
    node.stats.hp += Math.max(2, Math.round(unit * (2.2 + eco.doc * 3 + eco.sys * 2)));
    node.stats.atk += Math.max(1, Math.round(unit * (0.7 + eco.glt * 2 + eco.sys * 1.2)));
    node.stats.def += Math.max(1, Math.round(unit * (0.6 + eco.sys * 1.8 + eco.ent * 1.6)));
    node.stats.spd += Math.max(1, Math.round(unit * (0.6 + eco.med * 1.8 + eco.scr * 1.5)));
    node.powerBudget += Math.max(1, Math.round(unit * 2));

    const totals = node.megaTotals;
    const sumAll = totals.SYS + totals.SCR + totals.DOC + totals.MED + totals.ENT + totals.GLT;
    const axes: EcologyAxis[] = ["SYS", "SCR", "DOC", "MED", "ENT", "GLT"];
    let triggeredAxis: EcologyAxis | null = null;
    for (const ax of axes) {
      const val = totals[ax];
      const others = sumAll - val;
      if (val > others * 2) {
        triggeredAxis = ax;
        break;
      }
    }

    if (triggeredAxis && node.polarityMode !== triggeredAxis) {
      node.polarityMode = triggeredAxis;
      const overlaid = applyPolarityOverlay(node.spriteB64, triggeredAxis);
      node.spriteB64 = overlaid.spriteB64;
      for (const c of overlaid.palette) {
        if (!node.palette.includes(c)) node.palette.push(c);
      }
      node.stats.hp += 40;
      node.stats.atk += 14;
      node.stats.def += 12;
      node.stats.spd += 12;
      const modeNames: Record<EcologyAxis, string> = {
        SYS: "钢穹武装形态",
        SCR: "超维卫星形态",
        DOC: "圣典光轮形态",
        MED: "霓虹音爆形态",
        ENT: "奇点晶簇形态",
        GLT: "裂变错乱形态",
      };
      return ` 【★极性突破！${triggeredAxis} 数据超过其余五项两倍，保持原形态觉醒为「${modeNames[triggeredAxis]}」！】`;
    }
    return ` （究极体属性无限提升！）`;
  }

  setAutoForage(enabled: boolean): GameSnapshot {
    this.db.active.autoForageEnabled = enabled;
    this.persist();
    return this.snapshot();
  }

  tickLife(): { snapshot: GameSnapshot; autoFeed: FeedResponse | null } {
    const active = this.db.active;
    const now = Date.now();
    const lastDecay = Date.parse(active.lastDecayAt || "") || now;
    const elapsedMin = Math.floor((now - lastDecay) / 60_000);
    const decayPoints = Math.floor(elapsedMin / 20);

    if (decayPoints > 0) {
      const prevSat = active.satiety ?? 80;
      active.satiety = Math.max(15, prevSat - decayPoints);
      active.lastDecayAt = new Date(lastDecay + decayPoints * 20 * 60_000).toISOString();
      if (prevSat >= 20 && active.satiety < 20) {
        active.careMistakesInStage = (active.careMistakesInStage || 0) + 1;
      }
      this.persist();
    }

    let autoFeed: FeedResponse | null = null;
    const lastForage = Date.parse(active.lastAutoForageAt || "") || 0;
    const forageGapMin = (now - lastForage) / 60_000;

    if (active.autoForageEnabled && (active.satiety ?? 80) < 40 && forageGapMin >= 30) {
      const consumedSet = new Set<string>();
      for (const l of this.db.feedLogs) consumedSet.add(`${l.ext}:${l.sizeBytes}`);
      const fp = pickRandomReadOnlyFile(consumedSet);
      if (fp) {
        try {
          const digest = digestFilePath(fp);
          if (!this.hasConsumed(digest.fileHash)) {
            digest.reactionLine = `肚子饿了…自己去电脑里只读偷啃了半口 .${digest.ext} 数据！（原文件完好无损）`;
            autoFeed = this.applyDigest(digest, true);
          } else {
            active.satiety = Math.min(100, (active.satiety ?? 30) + 14);
            active.lastAutoForageAt = new Date(now).toISOString();
            this.persist();
          }
        } catch {
          active.lastAutoForageAt = new Date(now).toISOString();
          this.persist();
        }
      } else {
        active.satiety = Math.min(100, (active.satiety ?? 30) + 14);
        active.lastAutoForageAt = new Date(now).toISOString();
        this.persist();
      }
    }

    const snap = this.snapshot();
    this.runHooks("onTickLife", snap);
    return { snapshot: this.snapshot(), autoFeed };
  }

  saveAiConfig(cfg: AiConfig): GameSnapshot {
    this.db.aiConfig = { ...defaultAiConfig(), ...cfg };
    this.persist();
    return this.snapshot();
  }


  equipNodeSkills(nodeId: string, skillIds: string[]): GameSnapshot {
    const node = this.findNode(nodeId);
    if (node.stage === 0) throw new Error("比特蛋还没有技能，先孵化吧");
    const pool = node.skillPool && node.skillPool.length > 0 ? node.skillPool : node.skills;
    const uniqueIds = [...new Set(skillIds)].slice(0, 4);
    const nextSkills = uniqueIds
      .map((id) => pool.find((sk) => sk.id === id))
      .filter((sk): sk is NonNullable<typeof sk> => Boolean(sk));
    node.skills = nextSkills;
    node.skillPool = pool;
    this.persist();
    return this.snapshot();
  }

  private syncBattleDebuff(): BattleDebuff | null {
    const debuff = this.db.active.battleDebuff;
    if (!debuff) return null;
    const exp = Date.parse(debuff.expiresAt || "");
    if (!Number.isFinite(exp) || Date.now() >= exp || debuff.remainingFixes <= 0) {
      this.db.active.battleDebuff = null;
      this.persist();
      return null;
    }
    return debuff;
  }

  getP2pFighterPayload(): P2pFighterPayload {
    const debuff = this.syncBattleDebuff();
    const cur = this.findNode(this.db.active.currentNodeId);
    if (cur.stage < 1) {
      throw new Error("原始比特蛋尚未孵化，无法参加 P2P 联机对战！");
    }
    if (this.db.active.energy <= 0) {
      throw new Error("当前阶段数据为 0，不能进入 P2P 联机对战！请先拖入文件充能。");
    }
    const fighter = applyDebuffToFighter(nodeToFighter(cur), debuff);
    return {
      ...fighter,
      energy: this.db.active.energy,
      debuffKind: debuff?.kind ?? null,
    };
  }

  startP2pHostBattle(guest: P2pFighterPayload): InteractiveBattleState {
    const hostPayload = this.getP2pFighterPayload();
    if (!guest || guest.stage < 1) {
      throw new Error("对手尚未孵化，无法开始联机对战！");
    }
    if (!Number.isFinite(guest.energy) || guest.energy <= 0) {
      throw new Error("对手当前数据为 0，按规则 0 数据无法进入对战！");
    }
    return startP2pBattleSession(hostPayload, guest);
  }

  stepP2pHostBattle(
    sessionId: string,
    hostAction: P2pActionPayload,
    guestAction: P2pActionPayload
  ): InteractiveBattleState {
    return stepP2pBattleSession(sessionId, hostAction, guestAction);
  }

  settleP2pBattle(req: P2pSettlementRequest): P2pSettlementResponse {
    this.syncBattleDebuff();
    const active = this.db.active;
    const cur = this.findNode(this.db.active.currentNodeId);
    const hpRatio = Math.max(0, Math.min(1, Number(req.winnerHpRatio) || 0));

    if (req.won) {
      const oppEnergy = Math.max(0, Math.round(Number(req.opponentEnergy) || 0));
      const maxGain = Math.floor(oppEnergy * 0.5);
      const rawGain =
        typeof req.transferAmount === "number" && Number.isFinite(req.transferAmount)
          ? Math.max(0, Math.round(req.transferAmount))
          : computeP2pLoot(oppEnergy, hpRatio);
      const gain = Math.min(maxGain, rawGain);

      const oppEco = axisToEcology(req.opponentAxis);
      if (gain > 0) {
        addCondensedToPool(active, oppEco, gain, gain * 1024, 0.85, []);
        active.pendingEcology = computeWeightedPendingEcology(cur.ecology, active.condensedByAxis);
      }
      if (cur.stage >= 5) {
        active.energy = active.energy + gain;
        if (gain > 0) this.applyMegaUnlimitedGrowth(cur, oppEco, gain);
      } else {
        active.energy = Math.min(active.energyRequired * 2, active.energy + gain);
      }
      active.p2pWins = (active.p2pWins || 0) + 1;
      this.persist();
      return {
        won: true,
        deltaEnergy: gain,
        newEnergy: active.energy,
        appliedDebuff: null,
        summary: `🏆 战胜【${req.opponentName}】！掠夺对方 ${formatKB(gain)} 浓缩数据（上限 50%），并吸收微弱 ${req.opponentAxis} 基因！`,
        snapshot: this.snapshot(),
      };
    } else {
      const ownEnergy = Math.max(0, Math.round(active.energy));
      const maxLoss = Math.floor(ownEnergy * 0.5);
      const rawLoss =
        typeof req.transferAmount === "number" && Number.isFinite(req.transferAmount)
          ? Math.max(0, Math.round(req.transferAmount))
          : computeP2pLoot(ownEnergy, hpRatio);
      const loss = Math.min(ownEnergy, Math.min(maxLoss, rawLoss));
      active.energy = Math.max(0, ownEnergy - loss);

      const debuff = makeRandomDefeatDebuff(req.opponentName);
      active.battleDebuff = debuff;
      if (debuff.kind === "OVERHEAT_FATIGUE") {
        active.satiety = Math.max(15, (active.satiety ?? 80) - 20);
      }
      active.p2pLosses = (active.p2pLosses || 0) + 1;
      this.persist();
      return {
        won: false,
        deltaEnergy: -loss,
        newEnergy: active.energy,
        appliedDebuff: debuff,
        summary: `💥 败给【${req.opponentName}】！损失 ${formatKB(loss)} 浓缩数据（剩余 ${formatKB(active.energy)}，不会退化），并陷入异常【${debuff.label}】！`,
        snapshot: this.snapshot(),
      };
    }
  }

  startManualBattle(leftNodeId: string, rightTargetId: string): InteractiveBattleState {
    const debuff = leftNodeId === this.db.active.currentNodeId ? this.syncBattleDebuff() : null;
    const left = applyDebuffToFighter(nodeToFighter(this.findNode(leftNodeId)), debuff);
    const right = this.resolveOpponentFighter(rightTargetId);
    this.runHooks("beforeBattle", left, right);
    return startInteractiveBattle(left, right);
  }

  stepManualBattle(
    sessionId: string,
    action: { type: "basic" | "skill" | "auto"; skillIndex?: number }
  ): InteractiveBattleState {
    return stepInteractiveBattle(sessionId, action);
  }

  private resolveOpponentFighter(rightTargetId: string): BattleFighter {
    if (rightTargetId.startsWith("boss:")) {
      const boss = builtinBosses().find((b) => b.id === rightTargetId);
      if (!boss) throw new Error(`未找到 Boss: ${rightTargetId}`);
      return {
        id: boss.id, name: boss.name, stage: boss.stage, axis: boss.axis,
        entropy: 6.0, spriteB64: boss.spriteB64, stats: boss.stats, skills: boss.skills,
      };
    }
    return nodeToFighter(this.findNode(rightTargetId));
  }

  runArenaBattle(leftNodeId: string, rightTargetId: string): BattleResult {
    const leftNode = this.findNode(leftNodeId);
    const debuff = leftNodeId === this.db.active.currentNodeId ? this.syncBattleDebuff() : null;
    const left = applyDebuffToFighter(nodeToFighter(leftNode), debuff);
    let right: BattleFighter;

    if (rightTargetId.startsWith("boss:")) {
      const boss = builtinBosses().find((b) => b.id === rightTargetId);
      if (!boss) throw new Error(`未找到 Boss: ${rightTargetId}`);
      right = {
        id: boss.id,
        name: boss.name,
        stage: boss.stage,
        axis: boss.axis,
        entropy: 6.0,
        spriteB64: boss.spriteB64,
        stats: boss.stats,
        skills: boss.skills,
      };
    } else {
      right = nodeToFighter(this.findNode(rightTargetId));
    }

    this.runHooks("beforeBattle", left, right);
    const bRes = simulateBattle(left, right);
    this.runHooks("afterBattle", bRes);
    return bRes;
  }


  private async generateAiSpriteSmart(
    cfg: AiConfig,
    stage: number,
    speciesName: string,
    visualPrompt: string,
    mutation: MutationSeed,
    parentSprite?: string
  ): Promise<{ spriteB64: string; palette: string[]; notice: string | null }> {
    const mode = cfg.imageMode || "auto";
    const imgKey = (cfg.imageApiKey || cfg.textApiKey || "").trim();
    const imgModel = (cfg.imageModel || "").trim();
    const canTryNative = Boolean(mode !== "svg" && imgKey && imgModel);
    const canTrySvg = Boolean(mode !== "native" && cfg.textApiKey.trim() && this.svgRasterizer);

    let errNote: string | null = null;
    if (canTryNative) {
      try {
        const effCfg: AiConfig = {
          ...cfg,
          imageApiKey: imgKey,
          imageBaseUrl: cfg.imageBaseUrl || cfg.textBaseUrl,
        };
        const res = await requestAiPixelSprite(effCfg, stage, visualPrompt, this.imageDecoder, parentSprite);
        return { spriteB64: res.spriteB64, palette: res.palette, notice: null };
      } catch (err: any) {
        errNote = `原生生图失败(${err?.message || err})`;
      }
    }

    if (canTrySvg && this.svgRasterizer) {
      try {
        const res = await requestAiSvgPixelSprite(cfg, stage, speciesName, visualPrompt, mutation, this.svgRasterizer);
        return {
          spriteB64: res.spriteB64,
          palette: res.palette,
          notice: errNote ? `${errNote}，已自动改用 AI 代码生图(SVG)` : null,
        };
      } catch (err: any) {
        const svgErr = `AI代码生图失败(${err?.message || err})`;
        return { spriteB64: "", palette: [], notice: errNote ? `${errNote}；${svgErr}` : svgErr };
      }
    }

    return { spriteB64: "", palette: [], notice: errNote };
  }

  private findNode(id: string): MonsterNode {
    const found = this.db.nodes.find((n) => n.id === id);
    if (!found) throw new Error(`未找到形态节点: ${id}`);
    return found;
  }
}

function createEggNode(): MonsterNode {
  const salt = `seed_${shortId()}`;
  const { spriteB64, palette } = generateEggSprite(salt);
  return {
    id: `egg_${shortId()}`,
    stage: 0,
    speciesName: "原始比特蛋",
    loreText: "一枚沉睡在磁盘中的原始数码蛋，拖入任意本地文件即可喂养孵化。",
    ecology: defaultEcology(),
    metrics: { entropy: 4.0, complexity: 0.2, ageScore: 0, isRelic: false, salt, safeKeywords: [] },
    legacyTraits: [],
    spriteB64,
    palette,
    stats: { hp: 20, atk: 4, def: 4, spd: 4 },
    skills: [],
    skillPool: [],
    powerBudget: 0,
    genMode: "procedural",
    createdAt: new Date().toISOString(),
  };
}

function nodeToFighter(node: MonsterNode): BattleFighter {
  return {
    id: node.id,
    name: node.speciesName,
    stage: node.stage,
    axis: dominantAxis(node.ecology),
    entropy: node.metrics.entropy,
    spriteB64: node.spriteB64,
    stats: node.stats,
    skills: node.skills,
    organs: (node.dataOrgans || []).map((o) => o.effect),
  };
}

function requiredEnergy(stage: number): number {
  return [2048, 16384, 131072, 524288, 2097152, 2097152][Math.min(5, Math.max(0, stage))];
}

function shortId(): string {
  return crypto.randomBytes(4).toString("hex");
}

function mixSalt(a: string, b: string): string {
  return crypto.createHash("sha256").update(a).update(b).digest("hex").slice(0, 16);
}

function legacyTraitForAxis(axis: EcologyAxis): LegacyTrait {
  const map: Record<EcologyAxis, [string, string]> = {
    SYS: ["铸铁内核", "metal_core"],
    SCR: ["胶水触须", "script_hook"],
    DOC: ["有序印记", "schema_seal"],
    MED: ["霓虹声纹", "neon_wave"],
    ENT: ["密文晶壳", "cipher_shell"],
    GLT: ["故障残影", "glitch_echo"],
  };
  return { label: map[axis][0], axis, tag: map[axis][1] };
}

const RARE_PRIORITY: EvolutionOutcome[] = [
  "miracle", "overclock", "ancient", "shiny", "chimera", "glitch",
];

function extractParentRareBadges(parentNode: MonsterNode): EvolutionOutcome[] {
  const list = parentNode.rareBadges && parentNode.rareBadges.length > 0
    ? parentNode.rareBadges
    : parentNode.evolutionOutcome && parentNode.evolutionOutcome !== "normal" && parentNode.evolutionOutcome !== "failed"
      ? [parentNode.evolutionOutcome]
      : [];
  return [...new Set(list.filter((x) => x !== "normal" && x !== "failed"))];
}

function rollEvolutionOutcomeWithAscension(
  parentNode: MonsterNode,
  active: ActiveState,
  ecology: Ecology,
  metrics: StaticMetrics
): { outcome: EvolutionOutcome; rareBadges: EvolutionOutcome[] } {
  const bytes = crypto.randomBytes(4);
  const r = bytes.readUInt16LE(0) % 1000;
  const ascRoll = bytes[2] % 100;
  const parentRare = extractParentRareBadges(parentNode);

  let rolled: EvolutionOutcome = "normal";
  const fromFailed = parentNode.evolutionOutcome === "failed";
  const overRatio = Math.min(2.0, Math.max(1.0, active.energy / Math.max(1, active.energyRequired)));
  const avgPurity = active.avgPurityInStage ?? 0.65;
  const flavorDiversity = Object.keys(active.pendingFlavors || {}).length;
  const mistakes = (active.repeatedAttemptsInStage || 0) + (active.careMistakesInStage || 0) * 2;
  let failThreshold = mistakes >= 3 ? 260 : mistakes >= 1 ? 110 : parentRare.length > 0 ? 30 : 60;
  if (avgPurity < 0.25) failThreshold += 140;
  const miracleCut = 42 + Math.round((overRatio - 1) * 90);
  const shinyCut = 880 - Math.round((overRatio - 1) * 110);

  if (fromFailed && r < 280) rolled = "miracle";
  else if (r < miracleCut) rolled = "miracle";
  else if (parentNode.stage >= 1 && r >= miracleCut && r < miracleCut + failThreshold) rolled = "failed";
  else if (avgPurity < 0.22 || ecology.glt > 0.30 || metrics.entropy > 7.35 || (r >= 340 && r < 410)) rolled = "glitch";
  else if (metrics.isRelic && r % 100 < 48) rolled = "ancient";
  else if ((metrics.complexity > 0.72 || (active.maxFileSizeInStage || 0) > 15 * 1024 * 1024) && r % 100 < 45) rolled = "overclock";
  else if ((parentNode.legacyTraits.length > 0 || flavorDiversity >= 4) && r % 100 < 52) rolled = "chimera";
  else if (r >= shinyCut) rolled = "shiny";

  if (rolled === "failed") {
    return { outcome: "failed", rareBadges: [] };
  }

  const combined = new Set<EvolutionOutcome>(parentRare);
  if (rolled !== "normal") {
    combined.add(rolled);
  }

  if (parentRare.length > 0 && combined.size < 2 && ascRoll < 28) {
    const ascensionCandidates: Record<string, EvolutionOutcome[]> = {
      shiny: ["miracle", "overclock", "ancient"],
      ancient: ["miracle", "shiny", "overclock"],
      overclock: ["miracle", "shiny", "glitch"],
      glitch: ["overclock", "shiny", "chimera"],
      chimera: ["miracle", "overclock", "shiny"],
      miracle: ["shiny", "ancient", "overclock"],
    };
    const pool = ascensionCandidates[parentRare[0]] || ["shiny", "miracle"];
    const bonus = pool[bytes[3] % pool.length];
    combined.add(bonus);
  }

  if (combined.size === 0) {
    return { outcome: "normal", rareBadges: [] };
  }

  const sorted = [...combined]
    .sort((a, b) => RARE_PRIORITY.indexOf(a) - RARE_PRIORITY.indexOf(b))
    .slice(0, 2);
  return { outcome: sorted[0], rareBadges: sorted };
}

function rollMutationSeed(
  existingNames: string[],
  pendingFlavors: Record<string, number>,
  parentNode: MonsterNode,
  nextStage: number,
  outcome: EvolutionOutcome,
  rareBadges: EvolutionOutcome[] = []
): MutationSeed {
  const bytes = crypto.randomBytes(8);
  const nonce = bytes.toString("hex");
  const recentMatched = existingNames.slice(-8);
  const allowCrossFamily = outcome === "chimera" || outcome === "glitch" ? 99 : bytes[6];
  const chosen =
    outcome === "failed"
      ? pickFailedArchetype(bytes.readUInt16LE(0), recentMatched)
      : pickLineageAwareArchetype(
          bytes.readUInt16LE(0),
          allowCrossFamily,
          parentNode.metrics.archetypeCn,
          nextStage,
          recentMatched
        );
  const quirk = MUTATION_QUIRKS[bytes.readUInt16LE(2) % MUTATION_QUIRKS.length];
  const topFlavors = Object.entries(pendingFlavors)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 4)
    .map(([k]) => k);
  return {
    nonce,
    bodyPlan: chosen.bodyPlan,
    archetypeCn: chosen.cnName,
    archetypeHint: chosen.enPrompt,
    quirk,
    outcome,
    rareBadges,
    shiny: outcome === "shiny" || outcome === "miracle" || rareBadges.includes("shiny"),
    subFlavors: topFlavors,
    parentArchetype: parentNode.metrics.archetypeCn || parentNode.speciesName,
    parentVisualSummary: parentNode.metrics.visualSummary || parentNode.loreText,
    parentPalette: parentNode.palette || [],
    lineageMarks: (parentNode.metrics.lineageMarks || []).slice(-2),
    existingNames,
  };
}

function ensureUniqueSpeciesName(
  candidate: string,
  stage: number,
  existingNames: string[],
  dom: EcologyAxis,
  mutation: MutationSeed
): string {
  const used = new Set(existingNames.map((n) => n.trim().toLowerCase()));
  const clean = candidate.trim();
  if (clean && !used.has(clean.toLowerCase())) {
    return clean;
  }

  const stageTitles: Record<number, string[]> = {
    1: ["芽", "仔", "团", "粒", "灵"],
    2: ["兽", "灵", "妖", "影", "翼"],
    3: ["魔", "卫", "猎手", "战兽", "巨体"],
    4: ["战神", "大祭司", "机神", "领主", "裁决者"],
    5: ["皇", "古神", "创世帝", "终焉王", "圣尊"],
  };
  const axisMods: Record<EcologyAxis, string[]> = {
    SYS: ["零环", "磁核", "精钢", "重甲", "脉冲"],
    SCR: ["瞬态", "异步", "多态", "递归", "灵动"],
    DOC: ["阿卡西", "序律", "符文", "典藏", "星刻"],
    MED: ["霓虹", "频谱", "幻彩", "超频", "极光"],
    ENT: ["奇点", "高熵", "棱镜", "密晶", "幽能"],
    GLT: ["裂隙", "错位", "溢出", "异变", "花屏"],
  };
  const titles = stageTitles[stage] || stageTitles[3];
  const mods = axisMods[dom] || axisMods.SYS;

  for (let i = 0; i < mods.length; i++) {
    for (let j = 0; j < titles.length; j++) {
      const m = mods[(i + parseInt(mutation.nonce.slice(0, 2), 16)) % mods.length];
      const t = titles[(j + parseInt(mutation.nonce.slice(2, 4), 16)) % titles.length];
      const trial = stage <= 1 ? `${m}${mutation.archetypeCn.slice(0, 2)}${t}` : `${m}${mutation.archetypeCn}${t}`;
      if (!used.has(trial.toLowerCase())) {
        return trial;
      }
    }
  }
  return `${clean || mutation.archetypeCn}-${mutation.nonce.slice(0, 4).toUpperCase()}`;
}

function applyRandomDrift(eco: Ecology): Ecology {
  const bytes = crypto.randomBytes(6);
  const drift = (i: number) => ((bytes[i] / 255) - 0.35) * 0.14;
  return normalizeEcology({
    sys: eco.sys + drift(0),
    scr: eco.scr + drift(1),
    doc: eco.doc + drift(2),
    med: eco.med + drift(3),
    ent: eco.ent + drift(4),
    glt: eco.glt + drift(5),
  });
}

function buildProceduralIdentity(
  stage: number,
  ecology: Ecology,
  metrics: StaticMetrics,
  diet: Record<string, number>,
  legacyTraits: LegacyTrait[],
  mutation: MutationSeed
): { speciesName: string; loreText: string } {
  const dom = dominantAxis(ecology);
  const sec = secondaryAxis(ecology);
  const pick = (arr: string[], offset: number) => {
    const n = parseInt(mutation.nonce.slice(offset, offset + 4), 16) || 0;
    return arr[n % arr.length];
  };

  const preMap: Record<EcologyAxis, string[]> = {
    SYS: ["精钢", "零环", "铁甲", "磁核"],
    SCR: ["灵动", "瞬态", "胶水", "脉动"],
    DOC: ["序律", "符文", "典藏", "星刻"],
    MED: ["幻彩", "霓虹", "共振", "流光"],
    ENT: ["高熵", "密晶", "棱镜", "幽能"],
    GLT: ["异变", "错位", "噪点", "裂隙"],
  };
  const legPre: Record<EcologyAxis, string> = {
    SYS: "钢骨", SCR: "多态", DOC: "铭文", MED: "霓虹", ENT: "晶核", GLT: "错位",
  };
  const outcomePrefix: Partial<Record<EvolutionOutcome, string>> = {
    shiny: "色违",
    glitch: "错乱",
    failed: "翻车",
    overclock: "暴走",
    ancient: "远古",
    miracle: "奇迹",
    chimera: "嵌合",
  };
  const prefix = outcomePrefix[mutation.outcome]
    ? outcomePrefix[mutation.outcome]!
    : metrics.isRelic
      ? "远古"
      : legacyTraits.length > 0
        ? legPre[legacyTraits[0].axis]
        : pick(preMap[sec], 0);

  const pools: Record<EcologyAxis, string[][]> = {
    SYS: [
      ["字节球"],
      ["字节球", "铁钉灵", "脉冲芽", "焊点仔"],
      ["指针幼龙", "钢爪猎犬", "独眼哨机", "甲壳步兵"],
      ["内核机甲兽", "重装蟹堡", "翼刃战隼", "双锁巨狼"],
      ["编译器战龙", "磁轨骑士", "星环巨像", "深核魔导机"],
      ["零环皇机神", "终末铁龙皇", "苍穹母舰神", "绝对架构帝"],
    ],
    SCR: [
      ["脚本团"],
      ["脚本团", "气泡灵", "触须仔", "跳帧虫"],
      ["异步狐", "胶水猫妖", "游蛇代码体", "浮空精灵"],
      ["多头蛇协议", "幻影飞蛾", "钩子猎手", "并发双翼兽"],
      ["闭包织梦者", "星云游龙", "递归魔导士", "万链统御者"],
      ["无限递归帝", "量子脚本神", "织网创世龙", "超维解释皇"],
    ],
    DOC: [
      ["纸页灵"],
      ["纸页灵", "墨点仔", "小印章", "书签芽"],
      ["索引猫头鹰", "符文甲龟", "浮空石碑", "折纸白狐"],
      ["符文典籍兽", "圣盾羽蛇", "几何狮鹫", "律令骑士"],
      ["协议大祭司", "圣典翼龙", "星图巨像", "永恒书记官"],
      ["万典秩序神", "真理炽天使", "阿卡西龙皇", "创世法典王"],
    ],
    MED: [
      ["像素泡"],
      ["像素泡", "音符球", "光斑仔", "彩条虫"],
      ["声波雀", "霓虹变色龙", "光翼飞猫", "节拍小鬼"],
      ["频谱翼龙", "全息水母", "电音战狼", "棱彩圣蛾"],
      ["全息幻音兽", "极光飞天龙", "超频歌姬机", "星尘孔雀皇"],
      ["超采样星皇", "虹光创世神", "交响终焉龙", "光子圣域王"],
    ],
    ENT: [
      ["密文粒"],
      ["密文粒", "晶核芽", "棱角仔", "暗沙团"],
      ["压缩晶龟", "浮空八面体", "幽影晶狐", "散列蜘蛛"],
      ["哈希棱柱兽", "星晶飞龙", "密匣巨蟹", "虚空哨兵"],
      ["熵海堡垒", "黑洞游龙", "秘银晶皇", "坍缩魔神"],
      ["奇点零熵王", "永恒晶龙神", "混沌观测者", "终极密文帝"],
    ],
    GLT: [
      ["噪点虫"],
      ["噪点虫", "雪花团", "花屏仔", "乱码芽"],
      ["报错小鬼", "残影毒蛇", "错位魔眼", "裂壳幽灵"],
      ["段错误噬魔", "溢出双翼鬼", "死链猎犬", "红屏巨蟹"],
      ["花屏梦魇兽", "堆栈吞噬龙", "异常裁决者", "虚数灾厄体"],
      ["崩坏溢出神", "蓝屏终焉龙", "零日灭世皇", "禁忌异常王"],
    ],
  };

  const stageEndings: string[][] = [
    [""],
    ["仔", "芽", "球", "团"],
    ["", "灵", "兽"],
    ["兽", "战体", "魔", "卫"],
    ["战神", "机神", "领主", "使徒"],
    ["皇", "古神", "终焉帝", "圣王"],
  ];
  const ending = pick(stageEndings[Math.min(5, Math.max(0, stage))], 6);
  const baseName = stage <= 1 ? `${mutation.archetypeCn.slice(0, 2)}${ending}` : `${prefix}${mutation.archetypeCn}${ending}`;
  const speciesName = ensureUniqueSpeciesName(baseName, stage, mutation.existingNames, dom, mutation);

  const topEntry = Object.entries(diet).sort((a, b) => b[1] - a[1])[0];
  const topExt = topEntry ? `.${topEntry[0]}` : "未知字节";
  const outTagMap: Record<EvolutionOutcome, string> = { normal: "", shiny: "【✨稀有色违】", glitch: "【⚡错乱进化】", failed: "【💩失败进化·下次易逆袭】", overclock: "【🔥超频暴走】", ancient: "【🏛远古觉醒】", miracle: "【🌟奇迹黄金】", chimera: "【🧬嵌合异变】" };
  const shinyTag = outTagMap[mutation.outcome] || "";
  const loreText = `${shinyTag}吞噬 ${topExt} 后按 ${mutation.bodyPlan} 体态随机分叉出的 Stage ${stage} ${dom}系生命体，信息熵 ${metrics.entropy.toFixed(2)}。`;
  return { speciesName, loreText };
}

export function computeP2pLoot(loserEnergy: number, winnerHpRatio: number): number {
  const safeEnergy = Math.max(0, Math.round(loserEnergy));
  if (safeEnergy <= 0) return 0;
  const ratio = Math.max(0, Math.min(1, winnerHpRatio));
  const pct = 0.25 + ratio * 0.25;
  return Math.min(Math.floor(safeEnergy * 0.5), Math.round(safeEnergy * pct));
}

function axisToEcology(axis: EcologyAxis): Ecology {
  const eco: Ecology = { sys: 0.05, scr: 0.05, doc: 0.05, med: 0.05, ent: 0.05, glt: 0.05 };
  switch (axis) {
    case "SYS": eco.sys = 0.75; break;
    case "SCR": eco.scr = 0.75; break;
    case "DOC": eco.doc = 0.75; break;
    case "MED": eco.med = 0.75; break;
    case "ENT": eco.ent = 0.75; break;
    case "GLT": eco.glt = 0.75; break;
  }
  return normalizeEcology(eco);
}

function makeRandomDefeatDebuff(opponentName: string): BattleDebuff {
  const table: Array<{ kind: BattleDebuffKind; label: string; description: string }> = [
    {
      kind: "DATA_CORRUPTION",
      label: "🦠 数据损毁",
      description: "战斗 ATK / DEF 临时 -15%，投喂 2 个新文件或等待 30 分钟可修复",
    },
    {
      kind: "OVERHEAT_FATIGUE",
      label: "🔥 核心过载",
      description: "饱食度骤降 20，且喂食获取能量 -20%，投喂 2 个新文件或等待 30 分钟可修复",
    },
    {
      kind: "SIGNAL_TRAUMA",
      label: "⚡ 信号震荡",
      description: "战斗 SPD -15%，且下场开局自带 2 回合易伤与致盲，喂 2 个新文件可修复",
    },
    {
      kind: "MEMORY_LEAK",
      label: "💧 内存泄漏",
      description: "战斗最大 HP 临时 -12%，投喂 2 个新文件或等待 30 分钟可修复",
    },
  ];
  const pick = table[crypto.randomInt(table.length)];
  return {
    kind: pick.kind,
    label: pick.label,
    description: pick.description,
    expiresAt: new Date(Date.now() + 30 * 60_000).toISOString(),
    remainingFixes: 2,
    sourceOpponent: opponentName,
  };
}

function applyDebuffToFighter(base: BattleFighter, debuff: BattleDebuff | null | undefined): BattleFighter {
  if (!debuff) return base;
  const stats = { ...base.stats };
  let openingDebuff = base.openingDebuff || false;
  switch (debuff.kind) {
    case "DATA_CORRUPTION":
      stats.atk = Math.max(4, Math.round(stats.atk * 0.85));
      stats.def = Math.max(2, Math.round(stats.def * 0.85));
      break;
    case "SIGNAL_TRAUMA":
      stats.spd = Math.max(4, Math.round(stats.spd * 0.85));
      openingDebuff = true;
      break;
    case "MEMORY_LEAK":
      stats.hp = Math.max(20, Math.round(stats.hp * 0.88));
      break;
    case "OVERHEAT_FATIGUE":
      break;
  }
  return { ...base, stats, openingDebuff };
}

function formatKB(kb: number): string {
  const n = Math.max(0, Math.round(kb));
  if (n >= 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(2)} GB`;
  if (n >= 1024) return `${(n / 1024).toFixed(1)} MB`;
  return `${n} KB`;
}

function emptyAxisTotals(): Record<EcologyAxis, number> {
  return { SYS: 0, SCR: 0, DOC: 0, MED: 0, ENT: 0, GLT: 0 };
}

function addCondensedToPool(
  active: ActiveState,
  eco: Ecology,
  condensedKB: number,
  rawBytes: number,
  purity: number,
  subFlavors: string[]
): void {
  if (!active.condensedByAxis) active.condensedByAxis = emptyAxisTotals();
  if (!active.condensedByFlavor) active.condensedByFlavor = {};
  const prevRaw = active.rawBytesInStage || 0;
  const prevPur = active.avgPurityInStage ?? purity;
  const addRaw = Math.max(1, rawBytes);
  active.rawBytesInStage = prevRaw + rawBytes;
  active.avgPurityInStage = +((prevPur * prevRaw + purity * addRaw) / Math.max(1, prevRaw + addRaw)).toFixed(3);

  const kb = Math.max(0, condensedKB);
  active.condensedByAxis.SYS += eco.sys * kb;
  active.condensedByAxis.SCR += eco.scr * kb;
  active.condensedByAxis.DOC += eco.doc * kb;
  active.condensedByAxis.MED += eco.med * kb;
  active.condensedByAxis.ENT += eco.ent * kb;
  active.condensedByAxis.GLT += eco.glt * kb;

  if (subFlavors.length > 0 && kb > 0) {
    const share = kb / subFlavors.length;
    for (const fl of subFlavors) {
      active.condensedByFlavor[fl] = (active.condensedByFlavor[fl] || 0) + share;
    }
  }
}

function computeWeightedPendingEcology(
  fallback: Ecology,
  byAxis?: Record<EcologyAxis, number>
): Ecology {
  if (!byAxis) return { ...fallback };
  const total = byAxis.SYS + byAxis.SCR + byAxis.DOC + byAxis.MED + byAxis.ENT + byAxis.GLT;
  if (total <= 0.01) return { ...fallback };
  const pure = normalizeEcology({
    sys: byAxis.SYS,
    scr: byAxis.SCR,
    doc: byAxis.DOC,
    med: byAxis.MED,
    ent: byAxis.ENT,
    glt: byAxis.GLT,
  });
  return blendEcology(fallback, pure, 0.94);
}

function condenseDataOrgans(
  active: ActiveState,
  ecology: Ecology,
  avgPurity: number
): DataOrgan[] {
  const byFlavor = active.condensedByFlavor || {};
  const sorted = Object.entries(byFlavor).sort((a, b) => b[1] - a[1]);
  const organs: DataOrgan[] = [];
  const usedEffects = new Set<DataOrganEffect>();

  const flavorTable: Record<string, { name: string; axis: EcologyAxis; effect: DataOrganEffect; summary: string }> = {
    KERNEL: { name: "微内核装甲", axis: "SYS", effect: "SHIELD_THORNS_BOOST", summary: "护盾与反伤效果 +18%" },
    HARDWARE: { name: "总线钢骨核", axis: "SYS", effect: "SHIELD_THORNS_BOOST", summary: "护盾与反伤效果 +18%" },
    AI_DATA: { name: "张量神经核", axis: "ENT", effect: "ENTROPY_SKILL_BOOST", summary: "全技能额外增幅 +12%" },
    DATABASE: { name: "索引神经核", axis: "DOC", effect: "ENTROPY_SKILL_BOOST", summary: "全技能额外增幅 +12%" },
    AUDIO: { name: "声波共振腔", axis: "MED", effect: "SPD_BLIND_BOOST", summary: "开局 SPD +12%，致盲命中压制更强" },
    VIDEO: { name: "流媒体棱镜翼", axis: "MED", effect: "SPD_BLIND_BOOST", summary: "开局 SPD +12%，致盲命中压制更强" },
    GRAPHICS: { name: "光栅反射甲", axis: "MED", effect: "SPD_BLIND_BOOST", summary: "开局 SPD +12%，致盲命中压制更强" },
    MODEL_3D: { name: "多边形晶簇", axis: "ENT", effect: "OPENING_PURITY_SHIELD", summary: "战斗开局自带 14% 最大HP护盾" },
    CRYPTO_ARC: { name: "高熵密文壁", axis: "ENT", effect: "OPENING_PURITY_SHIELD", summary: "战斗开局自带 14% 最大HP护盾" },
    CRASH_LOG: { name: "异常捕集器", axis: "GLT", effect: "DEBUFF_AMP", summary: "腐化、削弱与寄生效果 +25%" },
    NETWORK: { name: "抓包干扰器", axis: "SCR", effect: "DEBUFF_AMP", summary: "腐化、削弱与寄生效果 +25%" },
    LORE_DOC: { name: "典籍校验核", axis: "DOC", effect: "HEAL_CLEANSE_BOOST", summary: "治疗与吸血回复量 +20%" },
    CONFIG_OPS: { name: "运维自愈核", axis: "DOC", effect: "HEAL_CLEANSE_BOOST", summary: "治疗与吸血回复量 +20%" },
    SCRIPT: { name: "异步执行器", axis: "SCR", effect: "ATK_PIERCE_BOOST", summary: "攻击与穿甲技能伤害 +12%" },
    WEB_UI: { name: "渲染加速核", axis: "SCR", effect: "ATK_PIERCE_BOOST", summary: "攻击与穿甲技能伤害 +12%" },
    RETRO_FONT: { name: "像素脉冲芯", axis: "MED", effect: "ATK_PIERCE_BOOST", summary: "攻击与穿甲技能伤害 +12%" },
  };

  for (const [fl, kb] of sorted) {
    if (organs.length >= 2) break;
    const def = flavorTable[fl];
    if (!def || usedEffects.has(def.effect)) continue;
    usedEffects.add(def.effect);
    organs.push({
      id: `org_${fl.toLowerCase()}`,
      name: def.name,
      flavor: fl,
      axis: def.axis,
      effect: def.effect,
      summary: def.summary,
      condensedKB: Math.round(kb),
    });
  }

  const dom = dominantAxis(ecology);
  const domVal = { SYS: ecology.sys, SCR: ecology.scr, DOC: ecology.doc, MED: ecology.med, ENT: ecology.ent, GLT: ecology.glt }[dom];
  if (domVal >= 0.72 && avgPurity >= 0.45 && !usedEffects.has("SPECIALIST_OVERDRIVE")) {
    const spec: DataOrgan = {
      id: `org_spec_${dom.toLowerCase()}`,
      name: `${dom}纯度专精核`,
      flavor: dom,
      axis: dom,
      effect: "SPECIALIST_OVERDRIVE",
      summary: "高纯度单系专精，全技能效果 +15%",
      condensedKB: Math.round(active.energy),
    };
    if (organs.length >= 2) organs[1] = spec;
    else organs.push(spec);
  }

  if (organs.length === 0) {
    const fallbackByAxis: Record<EcologyAxis, { name: string; effect: DataOrganEffect; summary: string }> = {
      SYS: { name: "微内核装甲", effect: "SHIELD_THORNS_BOOST", summary: "护盾与反伤效果 +18%" },
      SCR: { name: "异步执行器", effect: "ATK_PIERCE_BOOST", summary: "攻击与穿甲技能伤害 +12%" },
      DOC: { name: "典籍校验核", effect: "HEAL_CLEANSE_BOOST", summary: "治疗与吸血回复量 +20%" },
      MED: { name: "声光棱镜翼", effect: "SPD_BLIND_BOOST", summary: "开局 SPD +12%，致盲命中压制更强" },
      ENT: { name: "高熵密文壁", effect: "OPENING_PURITY_SHIELD", summary: "战斗开局自带 14% 最大HP护盾" },
      GLT: { name: "异常捕集器", effect: "DEBUFF_AMP", summary: "腐化、削弱与寄生效果 +25%" },
    };
    const fb = fallbackByAxis[dom];
    organs.push({
      id: `org_axis_${dom.toLowerCase()}`,
      name: fb.name,
      flavor: dom,
      axis: dom,
      effect: fb.effect,
      summary: fb.summary,
      condensedKB: Math.round(active.energy),
    });
  }

  return organs;
}
