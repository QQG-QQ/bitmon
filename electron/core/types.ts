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
  archetypeCn?: string;
  visualSummary?: string;
  lineageMarks?: string[];
}

export interface FileDigest {
  ext: string;
  sizeBytes: number;
  privacyShielded: boolean;
  ecology: Ecology;
  metrics: StaticMetrics;
  fileHash: string;
  subFlavors: string[];
  purity?: number;
  condensedKB?: number;
  reactionLine: string;
}

export interface Stats {
  hp: number;
  atk: number;
  def: number;
  spd: number;
}

export type SkillTrigger =
  | "ON_BATTLE_START"
  | "ON_TURN_START"
  | "ON_ATTACK"
  | "ON_HIT"
  | "ON_LOW_HP"
  | "ON_ENEMY_SKILL";

export type SkillEffectKind =
  | "DMG_FLAT"
  | "DMG_PIERCE"
  | "SHIELD"
  | "HEAL"
  | "THORNS"
  | "BUFF_STAT"
  | "DEBUFF_STAT"
  | "DOT_CORRUPT"
  | "STEAL_SPEED"
  | "INJECT_JUNK"
  | "STUN_FREEZE"
  | "SILENCE_MUTE"
  | "SHATTER_DEF"
  | "BLIND_NOISE"
  | "LEECH_DRAIN";

export type SkillModifier = "MULTI_HIT" | "SCALE_ENTROPY" | "ECHO_ONCE" | "CLEANSE";

export interface SkillEffect {
  kind: SkillEffectKind;
  value: number;
}

export interface Skill {
  id: string;
  name: string;
  description: string;
  axis: EcologyAxis;
  trigger: SkillTrigger;
  cooldown: number;
  effects: SkillEffect[];
  modifiers: SkillModifier[];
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
  fileHash: string;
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
  repeatedAttemptsInStage?: number;
  maxFileSizeInStage?: number;
  satiety: number;
  lastDecayAt: string;
  lastManualFeedAt: string;
  lastAutoForageAt: string;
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
  digest: FileDigest;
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
  openingDebuff?: boolean;
  organs?: DataOrganEffect[];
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

export interface BattleResult {
  left: BattleFighter;
  right: BattleFighter;
  winnerSide: "left" | "right";
  winnerName: string;
  turns: BattleTurnLog[];
}

export function defaultEcology(): Ecology {
  return { sys: 1 / 6, scr: 1 / 6, doc: 1 / 6, med: 1 / 6, ent: 1 / 6, glt: 1 / 6 };
}

export function normalizeEcology(e: Ecology): Ecology {
  const sys = Math.max(0, e.sys || 0);
  const scr = Math.max(0, e.scr || 0);
  const doc = Math.max(0, e.doc || 0);
  const med = Math.max(0, e.med || 0);
  const ent = Math.max(0, e.ent || 0);
  const glt = Math.max(0, e.glt || 0);
  const sum = sys + scr + doc + med + ent + glt;
  if (sum <= 1e-6) return defaultEcology();
  return { sys: sys / sum, scr: scr / sum, doc: doc / sum, med: med / sum, ent: ent / sum, glt: glt / sum };
}

export function blendEcology(base: Ecology, incoming: Ecology, alpha: number): Ecology {
  const a = Math.max(0, Math.min(1, alpha));
  const inv = 1 - a;
  return normalizeEcology({
    sys: base.sys * inv + incoming.sys * a,
    scr: base.scr * inv + incoming.scr * a,
    doc: base.doc * inv + incoming.doc * a,
    med: base.med * inv + incoming.med * a,
    ent: base.ent * inv + incoming.ent * a,
    glt: base.glt * inv + incoming.glt * a,
  });
}

export function rankedAxes(e: Ecology): [EcologyAxis, number][] {
  const arr: [EcologyAxis, number][] = [
    ["SYS", e.sys], ["SCR", e.scr], ["DOC", e.doc],
    ["MED", e.med], ["ENT", e.ent], ["GLT", e.glt],
  ];
  arr.sort((a, b) => b[1] - a[1]);
  return arr;
}

export function dominantAxis(e: Ecology): EcologyAxis {
  return rankedAxes(e)[0][0];
}

export function secondaryAxis(e: Ecology): EcologyAxis {
  return rankedAxes(e)[1][0];
}

export function defaultAiConfig(): AiConfig {
  return {
    enabled: false,
    textProvider: "openai",
    textBaseUrl: "https://api.openai.com/v1",
    textApiKey: "",
    textModel: "gpt-4o-mini",
    imageEnabled: true,
    imageMode: "auto",
    imageProvider: "openai",
    imageBaseUrl: "https://api.openai.com/v1",
    imageApiKey: "",
    imageModel: "gpt-image-1",
  };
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
