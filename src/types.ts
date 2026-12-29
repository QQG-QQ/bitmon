export type EcologyAxis = "SYS" | "SCR" | "DOC" | "MED" | "ENT" | "GLT";
export type EvolutionOutcome =
  | "normal"
  | "shiny"
  | "glitch"
  | "failed"
  | "overclock"
  | "ancient"
  | "miracle"
  | "chimera";

export interface Ecology {
  sys: number;
  scr: number;
  doc: number;
  med: number;
  ent: number;
  glt: number;
}

export interface StaticMetrics {
  entropy: number;
  complexity: number;
  ageScore: number;
  isRelic: boolean;
  salt: string;
  safeKeywords: string[];
  subFlavors?: string[];
}

export interface Stats {
  hp: number;
  atk: number;
  def: number;
  spd: number;
}

export interface SkillEffect {
  kind: string;
  value: number;
}

export interface Skill {
  id: string;
  name: string;
  description: string;
  axis: EcologyAxis;
  trigger: string;
  cooldown: number;
  effects: SkillEffect[];
  modifiers: string[];
  budgetCost: number;
}

export type DataOrganEffect =
  | "SHIELD_THORNS_BOOST"
  | "ENTROPY_SKILL_BOOST"
  | "SPD_BLIND_BOOST"
  | "OPENING_PURITY_SHIELD"
  | "DEBUFF_AMP"
  | "HEAL_CLEANSE_BOOST"
  | "ATK_PIERCE_BOOST"
  | "SPECIALIST_OVERDRIVE";

export interface DataOrgan {
  id: string;
  name: string;
  flavor: string;
  axis: EcologyAxis;
  effect: DataOrganEffect;
  summary: string;
  condensedKB: number;
}

export interface LegacyTrait {
  label: string;
  axis: EcologyAxis;
  tag: string;
}

export interface MonsterNode {
  id: string;
  stage: number;
  speciesName: string;
  loreText: string;
  ecology: Ecology;
  metrics: StaticMetrics;
  legacyTraits: LegacyTrait[];
  spriteB64: string;
  palette: string[];
  stats: Stats;
  skills: Skill[];
  skillPool?: Skill[];
  powerBudget: number;
  genMode: "procedural" | "ai-hybrid" | "ai";
  evolutionOutcome?: EvolutionOutcome;
  rareBadges?: EvolutionOutcome[];
  polarityMode?: EcologyAxis | null;
  megaTotals?: Record<EcologyAxis, number>;
  megaFeedCount?: number;
  dataOrgans?: DataOrgan[];
  evolvePurity?: number;
  evolveOverCondense?: number;
  evolveRawBytes?: number;
  evolveCondensedKB?: number;
  createdAt: string;
}

export interface EvolutionEdge {
  id: string;
  fromNodeId: string;
  toNodeId: string;
  edgeType: "evolve" | "devolve" | "mutate" | "shiny" | "failed" | "overclock" | "ancient" | "miracle" | "chimera";
  dietSummary: Record<string, number>;
  createdAt: string;
}

export interface FeedLogEntry {
  id: string;
  nodeId: string;
  ext: string;
  sizeBytes: number;
  entropy: number;
  dominantAxis: EcologyAxis;
  energyGain: number;
  privacyShielded: boolean;
  reaction: string;
  createdAt: string;
}

export type BattleDebuffKind =
  | "DATA_CORRUPTION"
  | "OVERHEAT_FATIGUE"
  | "SIGNAL_TRAUMA"
  | "MEMORY_LEAK";

export interface BattleDebuff {
  kind: BattleDebuffKind;
  label: string;
  description: string;
  expiresAt: string;
  remainingFixes: number;
  sourceOpponent: string;
}

export interface ActiveState {
  currentNodeId: string;
  energy: number;
  energyRequired: number;
  pendingEcology: Ecology;
  pendingMetrics: StaticMetrics;
  pendingDiet: Record<string, number>;
  pendingFlavors?: Record<string, number>;
  pendingKeywords: string[];
  feedCountInStage: number;
  satiety: number;
  careMistakesInStage: number;
  autoForageEnabled: boolean;
  battleDebuff?: BattleDebuff | null;
  p2pWins?: number;
  p2pLosses?: number;
  rawBytesInStage?: number;
  condensedByAxis?: Record<EcologyAxis, number>;
  condensedByFlavor?: Record<string, number>;
  avgPurityInStage?: number;
}

export interface AiConfig {
  enabled: boolean;
  textProvider: "openai" | "gemini";
  textBaseUrl: string;
  textApiKey: string;
  textModel: string;
  imageEnabled: boolean;
  imageMode?: "auto" | "svg" | "native";
  imageProvider: "openai" | "gemini";
  imageBaseUrl: string;
  imageApiKey: string;
  imageModel: string;
}

export interface BossPreview {
  id: string;
  stage: number;
  name: string;
  axis: EcologyAxis;
  lore: string;
  spriteB64: string;
  stats: Stats;
  skills: Skill[];
}

export interface GameSnapshot {
  active: ActiveState;
  currentNode: MonsterNode;
  nodes: MonsterNode[];
  edges: EvolutionEdge[];
  recentFeeds: FeedLogEntry[];
  aiConfig: AiConfig;
  bosses: BossPreview[];
}

export interface FeedResponse {
  digest: {
    ext: string;
    sizeBytes: number;
    privacyShielded: boolean;
    reactionLine: string;
  };
  energyGain: number;
  repeated: boolean;
  learnedSkill?: Skill | null;
  snapshot: GameSnapshot;
}

export interface EvolveResponse {
  newNode: MonsterNode;
  notice: string | null;
  snapshot: GameSnapshot;
}

export interface BattleFighter {
  id: string;
  name: string;
  stage: number;
  axis: EcologyAxis;
  entropy: number;
  spriteB64: string;
  stats: Stats;
  skills: Skill[];
}

export interface BattleTurnLog {
  turn: number;
  actorSide: "left" | "right";
  actorName: string;
  actionName: string;
  summary: string;
  leftHp: number;
  leftShield: number;
  rightHp: number;
  rightShield: number;
}

export interface InteractiveFighterState {
  name: string;
  stage: number;
  axis: EcologyAxis;
  spriteB64: string;
  hp: number;
  maxHp: number;
  shield: number;
  statuses: string[];
  skills: Array<{
    index: number;
    id: string;
    name: string;
    axis: EcologyAxis;
    description: string;
    cooldown: number;
    remainingCd: number;
    usable: boolean;
  }>;
}

export interface InteractiveBattleState {
  sessionId: string;
  turn: number;
  finished: boolean;
  winnerSide: "left" | "right" | null;
  winnerName: string | null;
  left: InteractiveFighterState;
  right: InteractiveFighterState;
  logs: BattleTurnLog[];
}

export interface BattleResult {
  left: BattleFighter;
  right: BattleFighter;
  winnerSide: "left" | "right";
  winnerName: string;
  turns: BattleTurnLog[];
}

export interface P2pFighterPayload {
  id: string;
  name: string;
  stage: number;
  axis: EcologyAxis;
  entropy: number;
  spriteB64: string;
  stats: Stats;
  skills: Skill[];
  energy: number;
  debuffKind?: BattleDebuffKind | null;
  openingDebuff?: boolean;
}

export interface P2pActionPayload {
  type: "basic" | "skill" | "auto";
  skillIndex?: number;
}

export interface P2pSettlementRequest {
  won: boolean;
  opponentName: string;
  opponentAxis: EcologyAxis;
  opponentEnergy: number;
  winnerHpRatio: number;
  transferAmount?: number;
}

export interface P2pSettlementResponse {
  won: boolean;
  deltaEnergy: number;
  newEnergy: number;
  appliedDebuff: BattleDebuff | null;
  summary: string;
  snapshot: GameSnapshot;
}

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

export interface AppRuntimeInfo {
  version: string;
  userDataDir: string;
  portableExePath: string | null;
}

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

export interface BitMonBridge {
  getSnapshot: () => Promise<GameSnapshot>;
  feedFilePath: (filePath: string) => Promise<FeedResponse>;
  feedFileBytes: (name: string, b64: string, size: number) => Promise<FeedResponse>;
  pickAndFeedFile: () => Promise<FeedResponse | null>;
  pickAndFeedDir: () => Promise<FeedResponse | null>;
  triggerEvolution: () => Promise<EvolveResponse>;
  devolveToNode: (targetId: string) => Promise<GameSnapshot>;
  reskinNodeWithAi: (nodeId: string) => Promise<EvolveResponse>;
  spawnNewEgg: () => Promise<GameSnapshot>;
  saveAiConfig: (cfg: AiConfig) => Promise<GameSnapshot>;
  testAiText: (cfg: AiConfig) => Promise<string>;
  listAiModels: (cfg: AiConfig) => Promise<{ textModels: string[]; imageModels: string[] }>;
  getToolProficiency: () => Promise<any>;
  pickDirPath: () => Promise<string | null>;
  pickFilePath: () => Promise<string | null>;
  inspectSystemHealth: (port: number | null) => Promise<any>;
  scanSpaceAndDuplicates: (dirPath: string) => Promise<any>;
  trashFilesSafely: (paths: string[]) => Promise<{ trashed: number }>;
  previewOrganizeDir: (dirPath: string) => Promise<any>;
  executeOrganizePlan: (moves: any[]) => Promise<{ moved: number; skipped: number }>;
  undoLastOrganize: () => Promise<{ restored: number }>;
  diagnoseLog: (input: { filePath?: string; rawText?: string }) => Promise<any>;
  analyzeDocOrCode: (input: { filePath?: string; rawText?: string; action: "summary" | "format_json" | "code_review" }) => Promise<any>;
  setAutoForage: (enabled: boolean) => Promise<GameSnapshot>;
  tickLife: () => Promise<{ snapshot: GameSnapshot; autoFeed?: FeedResponse | null }>;
  runArenaBattle: (leftId: string, rightId: string) => Promise<BattleResult>;
  equipNodeSkills: (nodeId: string, skillIds: string[]) => Promise<GameSnapshot>;
  startManualBattle: (leftId: string, rightId: string) => Promise<InteractiveBattleState>;
  stepManualBattle: (sessionId: string, action: { type: "basic" | "skill" | "auto"; skillIndex?: number }) => Promise<InteractiveBattleState>;
  getP2pFighterPayload: () => Promise<P2pFighterPayload>;
  startP2pHostBattle: (guest: P2pFighterPayload) => Promise<InteractiveBattleState>;
  stepP2pHostBattle: (sessionId: string, hostAction: P2pActionPayload, guestAction: P2pActionPayload) => Promise<InteractiveBattleState>;
  settleP2pBattle: (req: P2pSettlementRequest) => Promise<P2pSettlementResponse>;
  getLiveBrain: () => Promise<LiveBrainBundle>;
  markLiveBrainBooting: (gen: number) => Promise<void>;
  markLiveBrainHealthy: (gen: number) => Promise<LiveBrainManifest>;
  setLiveBrainAutoEvolve: (enabled: boolean) => Promise<LiveBrainManifest>;
  setLiveBrainUnrestricted: (enabled: boolean) => Promise<LiveBrainManifest>;
  setLiveBrainStyle: (style: "incremental" | "radical") => Promise<LiveBrainManifest>;
  liveBrainInvokeMain: (channel: string, args: unknown[]) => Promise<any>;
  rollbackLiveBrain: (targetGen: number) => Promise<LiveBrainBundle>;
  saveLiveBrainManual: (title: string, changelog: string, files: Record<string, string>) => Promise<LiveBrainBundle>;
  evolveLiveBrain: (userDirective?: string) => Promise<LiveBrainBundle>;
  cancelLiveBrain: () => Promise<void>;
  onLiveBrainProgress: (cb: (msg: string) => void) => () => void;
  repairLiveBrain: (brokenFiles: Record<string, string>, errMsg: string) => Promise<LiveBrainBundle>;
  liveBrainStorageGet: (key: string) => Promise<any>;
  liveBrainStorageSet: (key: string, val: unknown) => Promise<void>;
  liveBrainAiText: (prompt: string) => Promise<string>;
  liveBrainPickReadOnlyFile: () => Promise<{ name: string; ext: string; sizeBytes: number; text: string } | null>;
  getAppInfo: () => Promise<AppRuntimeInfo>;
  openExternalUrl: (url: string) => Promise<void>;
  checkAppUpdate: () => Promise<UpdateCheckResult>;
  applyAppUpdate: (info: UpdateCheckResult) => Promise<{ applied: boolean; stagedExePath: string; sha256: string }>;
  onAppUpdateProgress: (cb: (ev: UpdateProgressEvent) => void) => () => void;
  resetAllAppData: () => Promise<{ cancelled: boolean }>;
  uninstallAppCompletely: () => Promise<{ cancelled: boolean }>;
  getPathForFile: (file: File) => string;
  setWindowMode: (mode: "pet" | "ring" | "panel") => Promise<void>;
  getWindowPos: () => Promise<{ x: number; y: number }>;
  moveWindowTo: (x: number, y: number) => Promise<void>;
  setPinned: (pinned: boolean) => Promise<void>;
  minimize: () => Promise<void>;
  close: () => Promise<void>;
}

declare global {
  interface Window {
    bitmonApi: BitMonBridge;
  }
}

export const AXIS_META: Record<EcologyAxis, { label: string; color: string }> = {
  SYS: { label: "底层金属", color: "#4ea8de" },
  SCR: { label: "脚本多态", color: "#4ade80" },
  DOC: { label: "符文秩序", color: "#f4c454" },
  MED: { label: "光学声波", color: "#f472b6" },
  ENT: { label: "高熵晶体", color: "#a78bfa" },
  GLT: { label: "故障病毒", color: "#f87171" },
};

export const STAGE_NAMES = ["数码蛋", "幼年期", "成长期", "成熟期", "完全体", "究极体"];

export function getDominantAxis(e: Ecology): EcologyAxis {
  const arr: [EcologyAxis, number][] = [
    ["SYS", e.sys], ["SCR", e.scr], ["DOC", e.doc],
    ["MED", e.med], ["ENT", e.ent], ["GLT", e.glt],
  ];
  arr.sort((a, b) => b[1] - a[1]);
  return arr[0][0];
}

export const FLAVOR_LABELS: Record<string, string> = {
  KERNEL: "底层内核",
  HARDWARE: "硬件驱动",
  SCRIPT: "脚本自动",
  WEB_UI: "前端界面",
  AI_DATA: "AI/数据",
  DATABASE: "数据库",
  NETWORK: "网络通信",
  GRAPHICS: "图像视觉",
  AUDIO: "音频声波",
  VIDEO: "视频流",
  MODEL_3D: "3D/网格",
  LORE_DOC: "典籍文档",
  CONFIG_OPS: "配置运维",
  CRYPTO_ARC: "加密压缩",
  CRASH_LOG: "崩溃补丁",
  RETRO_FONT: "复古/字体",
};

export const OUTCOME_META: Record<EvolutionOutcome, { label: string; color: string }> = {
  normal: { label: "标准进化", color: "#4ade80" },
  shiny: { label: "✨ 稀有色违", color: "#facc15" },
  glitch: { label: "⚡ 错乱进化", color: "#f43f5e" },
  failed: { label: "💩 失败进化", color: "#a8a29e" },
  overclock: { label: "🔥 超频暴走", color: "#fb923c" },
  ancient: { label: "🏛 远古觉醒", color: "#d97706" },
  miracle: { label: "🌟 奇迹黄金", color: "#fef08a" },
  chimera: { label: "🧬 嵌合异变", color: "#c084fc" },
};

export const STAGE_DATA_LABELS = ["2 MB", "16 MB", "128 MB", "512 MB", "2 GB", "∞ 无限浓缩"];
export const POLARITY_TITLES: Record<EcologyAxis, string> = {
  SYS: "钢穹武装形态",
  SCR: "超维卫星形态",
  DOC: "圣典光轮形态",
  MED: "霓虹音爆形态",
  ENT: "奇点晶簇形态",
  GLT: "裂变错乱形态",
};

export function formatDataKB(kb: number): string {
  const n = Math.max(0, Math.round(kb || 0));
  if (n >= 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(2)} GB`;
  if (n >= 1024) return `${(n / 1024).toFixed(1)} MB`;
  return `${n} KB`;
}

export function formatRawBytes(bytes: number): string {
  const b = Math.max(0, bytes || 0);
  if (b >= 1024 * 1024 * 1024) return `${(b / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  if (b >= 1024 * 1024) return `${(b / (1024 * 1024)).toFixed(1)} MB`;
  if (b >= 1024) return `${(b / 1024).toFixed(1)} KB`;
  return `${b} B`;
}
