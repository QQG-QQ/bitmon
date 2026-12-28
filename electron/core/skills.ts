import crypto from "node:crypto";
import {
  BattleFighter,
  InteractiveBattleState,
  InteractiveFighterState,
  BattleResult,
  BattleTurnLog,
  BossPreview,
  dominantAxis,
  Ecology,
  EcologyAxis,
  EvolutionOutcome,
  LegacyTrait,
  normalizeEcology,
  secondaryAxis,
  Skill,
  SkillEffect,
  SkillEffectKind,
  SkillModifier,
  SkillTrigger,
  StaticMetrics,
  Stats,
} from "./types";
import { generateProceduralSprite } from "./pixel";

export function stagePowerBudget(stage: number): number {
  return [0, 40, 80, 130, 190, 260][Math.min(5, Math.max(0, stage))];
}

export function stageSkillSlots(stage: number): number {
  return stage <= 0 ? 0 : 4;
}

export function outcomeBudgetMultiplier(
  outcome: EvolutionOutcome = "normal",
  rareBadges: EvolutionOutcome[] = []
): number {
  let base = 1.0;
  switch (outcome) {
    case "failed": return 0.76;
    case "shiny": base = 1.08; break;
    case "overclock": base = 1.10; break;
    case "ancient": base = 1.06; break;
    case "chimera": base = 1.05; break;
    case "miracle": base = 1.16; break;
    default: base = 1.0; break;
  }
  const extraRareCount = Math.max(0, rareBadges.length - 1);
  return Math.min(1.22, +(base + extraRareCount * 0.06).toFixed(2));
}

export function computeStats(stage: number, ecology: Ecology, metrics: StaticMetrics, outcome: EvolutionOutcome = "normal", rareBadges: EvolutionOutcome[] = []): Stats {
  const budget = stagePowerBudget(stage);
  if (budget === 0) return { hp: 20, atk: 4, def: 4, spd: 4 };
  const pool = Math.round(budget * outcomeBudgetMultiplier(outcome, rareBadges) * 0.55);
  const hpW = 0.25 + ecology.doc * 0.28 + ecology.sys * 0.2 + (1 - metrics.entropy / 8) * 0.12;
  const atkW = 0.24 + ecology.glt * 0.35 + ecology.sys * 0.22 + metrics.complexity * 0.12;
  const defW = 0.22 + ecology.sys * 0.28 + ecology.ent * 0.28 + (1 - metrics.entropy / 8) * 0.08;
  const spdW = 0.22 + ecology.med * 0.32 + ecology.scr * 0.25 + (metrics.entropy / 8) * 0.14;
  const total = Math.max(0.01, hpW + atkW + defW + spdW);
  let hp = Math.round(35 + pool * (hpW / total) * 3.8);
  let atk = Math.round(8 + pool * (atkW / total) * 0.82);
  let def = Math.round(5 + pool * (defW / total) * 0.65);
  let spd = Math.round(8 + pool * (spdW / total) * 0.72);
  if (outcome === "glitch") {
    atk = Math.round(atk * 1.28);
    def = Math.max(4, Math.round(def * 0.72));
  } else if (outcome === "ancient") {
    def = Math.round(def * 1.18);
  } else if (outcome === "overclock") {
    atk = Math.round(atk * 1.16);
    spd = Math.round(spd * 1.12);
  }
  return { hp, atk, def, spd };
}

export function ecologyMultiplier(attacker: EcologyAxis, defender: EcologyAxis): number {
  if (attacker === "GLT" || defender === "GLT") return attacker === defender ? 1.0 : 1.15;
  const wins: Record<string, string> = {
    SYS: "SCR", SCR: "DOC", DOC: "MED", MED: "ENT", ENT: "SYS",
  };
  return wins[attacker] === defender ? 1.2 : 1.0;
}

export function calcSkillCost(skill: Skill): number {
  const weights: Record<SkillEffectKind, number> = {
    DMG_FLAT: 0.55, DMG_PIERCE: 0.75, SHIELD: 0.5, HEAL: 0.65, THORNS: 0.6,
    BUFF_STAT: 0.85, DEBUFF_STAT: 0.9, DOT_CORRUPT: 0.7, STEAL_SPEED: 0.8, INJECT_JUNK: 0.95,
    STUN_FREEZE: 1.55, SILENCE_MUTE: 1.25, SHATTER_DEF: 1.05, BLIND_NOISE: 1.15, LEECH_DRAIN: 1.0,
  };
  let base = 0;
  for (const ef of skill.effects) {
    base += Math.max(3, Math.ceil(ef.value * (weights[ef.kind] ?? 0.6)));
  }
  const modCost: Record<SkillModifier, number> = {
    MULTI_HIT: 6, SCALE_ENTROPY: 5, ECHO_ONCE: 8, CLEANSE: 5,
  };
  for (const m of skill.modifiers) base += modCost[m] ?? 5;
  const discount = Math.min(4, skill.cooldown) * 2;
  return Math.max(8, base - discount);
}

export function validateAndClampSkills(stage: number, rawSkills: Skill[]): Skill[] {
  const maxSlots = stageSkillSlots(stage);
  if (maxSlots === 0) return [];
  const skills = rawSkills.slice(0, maxSlots).map((s) => ({
    ...s,
    effects: s.effects.map((e) => ({ ...e })),
    modifiers: [...s.modifiers],
  }));
  const skillBudget = Math.round(stagePowerBudget(stage) * 0.45);
  const perSlotCap = Math.max(12, Math.floor(skillBudget / Math.max(1, skills.length)));

  for (let i = 0; i < skills.length; i++) {
    const sk = skills[i];
    if (!sk.id?.trim()) sk.id = `sk_${stage}_${i}`;
    sk.cooldown = Math.max(1, Math.min(5, Math.round(sk.cooldown || 2)));
    if (sk.effects.length === 0) {
      sk.effects.push({ kind: "DMG_FLAT", value: 10 + stage * 4 });
    }
    sk.effects = sk.effects.slice(0, 2);
    sk.modifiers = [...new Set(sk.modifiers)].slice(0, 2);
    for (const ef of sk.effects) {
      ef.value = Math.max(3, Math.min(20 + stage * 14, Math.round(ef.value)));
    }
    let cost = calcSkillCost(sk);
    while (cost > perSlotCap) {
      let reduced = false;
      for (const ef of sk.effects) {
        if (ef.value > 5) {
          ef.value = Math.floor(ef.value * 0.82);
          reduced = true;
        }
      }
      if (!reduced) {
        if (sk.modifiers.length > 0) sk.modifiers.pop();
        else break;
      }
      cost = calcSkillCost(sk);
    }
    sk.budgetCost = cost;
  }
  return skills;
}

export function generateProceduralSkills(
  stage: number,
  ecology: Ecology,
  metrics: StaticMetrics,
  legacyTraits: LegacyTrait[],
  outcome: EvolutionOutcome = "normal"
): Skill[] {
  const slots = stageSkillSlots(stage);
  if (slots === 0) return [];
  const dom = dominantAxis(ecology);
  const sec = secondaryAxis(ecology);
  const scale = 8 + stage * 6;
  if (outcome === "failed") {
    return validateAndClampSkills(stage, [{
      id: `fail_joke_${stage}`,
      name: "抛掷空指针垃圾",
      description: "虽然进化翻车了，但随手甩出一坨缓存垃圾延缓对手冷却（传说下次进化易奇迹逆袭）。",
      axis: "GLT",
      trigger: "ON_ATTACK",
      cooldown: 2,
      effects: [
        { kind: "DMG_FLAT", value: Math.max(6, Math.round(scale * 0.7)) },
        { kind: "INJECT_JUNK", value: 5 + stage },
      ],
      modifiers: [],
      budgetCost: 0,
    }]);
  }
  const firstAxis: EcologyAxis = outcome === "glitch" ? "GLT" : dom;
  const list: Skill[] = [buildAxisSkill(firstAxis, stage, scale, metrics, 0)];
  if (outcome === "overclock" && !list[0].modifiers.includes("ECHO_ONCE")) {
    list[0].modifiers.push("ECHO_ONCE");
  } else if (outcome === "miracle" && !list[0].modifiers.includes("MULTI_HIT")) {
    list[0].modifiers.push("MULTI_HIT");
  }

  if (slots >= 2) {
    const second = buildAxisSkill(sec, stage, Math.round(scale * 0.9), metrics, 1);
    if (legacyTraits.length > 0) {
      second.name = `${legacyTraits[0].label}·${second.name}`;
      second.description = `继承隐性基因[${legacyTraits[0].label}]，${second.description}`;
    }
    list.push(second);
  }

  if (slots >= 3) {
    const thirdAxis: EcologyAxis = metrics.entropy > 6.5 ? "ENT" : metrics.complexity > 0.6 ? "SCR" : dom;
    const third = buildAxisSkill(thirdAxis, stage, Math.round(scale * 1.05), metrics, 2);
    third.trigger = "ON_LOW_HP";
    third.cooldown = 3;
    if (!third.modifiers.includes("ECHO_ONCE")) third.modifiers.push("ECHO_ONCE");
    third.name = `过载·${third.name}`;
    third.description = `低血量触发终极协议：${third.description}`;
    list.push(third);
  }
  return validateAndClampSkills(stage, list);
}

function buildAxisSkill(axis: EcologyAxis, stage: number, scale: number, metrics: StaticMetrics, slot: number): Skill {
  const modifiers: SkillModifier[] = [];
  if (metrics.complexity > 0.62) modifiers.push("MULTI_HIT");
  if (metrics.entropy > 6.8) modifiers.push("SCALE_ENTROPY");
  const odd = slot % 2 === 1;

  if (axis === "SYS") {
    return !odd
      ? { id: `sys_pierce_${stage}_${slot}`, name: "裸指针碎甲穿刺", description: "穿透防御并碎盾施加易伤，令对手防御崩溃。", axis, trigger: "ON_ATTACK", cooldown: 2, effects: [{ kind: "DMG_PIERCE", value: scale + 2 }, { kind: "SHATTER_DEF", value: 6 + stage * 2 }], modifiers, budgetCost: 0 }
      : { id: `sys_guard_${stage}_${slot}`, name: "静态内存护甲", description: "受击展开刚性内存屏障并附带金属反伤。", axis, trigger: "ON_HIT", cooldown: 2, effects: [{ kind: "SHIELD", value: scale + 2 }, { kind: "THORNS", value: Math.max(4, Math.floor(scale / 2)) }], modifiers, budgetCost: 0 };
  }
  if (axis === "SCR") {
    return !odd
      ? { id: `scr_chain_${stage}_${slot}`, name: "异步回调链", description: "造成脚本伤害并窃取对手行动速度。", axis, trigger: "ON_ATTACK", cooldown: 2, effects: [{ kind: "DMG_FLAT", value: scale }, { kind: "STEAL_SPEED", value: 4 + stage * 2 }], modifiers, budgetCost: 0 }
      : { id: `scr_hook_${stage}_${slot}`, name: "钩子封技寄生", description: "对手施法时封锁其技能并寄生吸取生命。", axis, trigger: "ON_ENEMY_SKILL", cooldown: 3, effects: [{ kind: "SILENCE_MUTE", value: 8 + stage }, { kind: "LEECH_DRAIN", value: Math.max(5, Math.floor(scale * 0.5)) }], modifiers, budgetCost: 0 };
  }
  if (axis === "DOC") {
    return !odd
      ? { id: `doc_schema_${stage}_${slot}`, name: "规范校验立场", description: "构建有序文档护盾并净化异常状态。", axis, trigger: "ON_TURN_START", cooldown: 3, effects: [{ kind: "SHIELD", value: scale + 5 }, { kind: "HEAL", value: Math.max(5, Math.floor(scale / 2)) }], modifiers: ["CLEANSE"], budgetCost: 0 }
      : { id: `doc_rune_${stage}_${slot}`, name: "索引符文震荡", description: "以结构化符文冲击目标并强化自身攻速。", axis, trigger: "ON_ATTACK", cooldown: 2, effects: [{ kind: "DMG_FLAT", value: scale + 2 }, { kind: "BUFF_STAT", value: 4 + stage * 2 }], modifiers, budgetCost: 0 };
  }
  if (axis === "MED") {
    return !odd
      ? { id: `med_wave_${stage}_${slot}`, name: "频谱共振脉冲", description: "开局抢占声光频段，提速并释放脉冲攻击。", axis, trigger: "ON_BATTLE_START", cooldown: 3, effects: [{ kind: "DMG_FLAT", value: scale + 3 }, { kind: "BUFF_STAT", value: 5 + stage * 2 }], modifiers, budgetCost: 0 }
      : { id: `med_prism_${stage}_${slot}`, name: "强光频闪致盲", description: "光学多段打击并施加花屏致盲，令对手攻击易落空。", axis, trigger: "ON_ATTACK", cooldown: 2, effects: [{ kind: "DMG_FLAT", value: scale + 1 }, { kind: "BLIND_NOISE", value: 7 + stage }], modifiers: ["MULTI_HIT"], budgetCost: 0 };
  }
  if (axis === "ENT") {
    return !odd
      ? { id: `ent_crystal_${stage}_${slot}`, name: "高熵混淆壁垒", description: "开局用不可解析密文展开高强度晶体护盾。", axis, trigger: "ON_BATTLE_START", cooldown: 3, effects: [{ kind: "SHIELD", value: scale + 8 }, { kind: "THORNS", value: Math.max(5, Math.floor(scale / 2)) }], modifiers: ["SCALE_ENTROPY"], budgetCost: 0 }
      : { id: `ent_collapse_${stage}_${slot}`, name: "熵增坍缩", description: "引爆高密压缩块造成穿透伤害并附加数据腐化。", axis, trigger: "ON_ATTACK", cooldown: 2, effects: [{ kind: "DMG_PIERCE", value: scale + 2 }, { kind: "DOT_CORRUPT", value: Math.max(4, Math.floor(scale / 2)) }], modifiers: ["SCALE_ENTROPY"], budgetCost: 0 };
  }
  return !odd
    ? { id: `glt_inject_${stage}_${slot}`, name: "栈溢出垃圾注入", description: "故障打击并往对手技能栈塞入乱码延长冷却。", axis: "GLT", trigger: "ON_ATTACK", cooldown: 2, effects: [{ kind: "DMG_FLAT", value: scale + 3 }, { kind: "INJECT_JUNK", value: 6 + stage * 2 }], modifiers, budgetCost: 0 }
    : { id: `glt_corrupt_${stage}_${slot}`, name: "死锁蓝屏冻结", description: "受击时触发异常死锁，冻结对手下回合行动并附加腐化。", axis: "GLT", trigger: "ON_HIT", cooldown: 3, effects: [{ kind: "STUN_FREEZE", value: 8 + stage }, { kind: "DOT_CORRUPT", value: Math.max(4, Math.floor(scale * 0.55)) }], modifiers, budgetCost: 0 };
}

let cachedBosses: BossPreview[] | null = null;
export function builtinBosses(): BossPreview[] {
  if (cachedBosses) return cachedBosses;
  const defs: Array<[string, number, string, EcologyAxis, string, Ecology, string, number]> = [
    ["boss:1", 1, "僵尸进程·ZombBit", "GLT", "滞留在进程表里的孤儿幽灵，专咬刚破壳的小比特。", { sys: 0.25, scr: 0.15, doc: 0.05, med: 0.05, ent: 0.1, glt: 0.4 }, "boss_zombie_01", 5.1],
    ["boss:2", 2, "内存泄漏史莱姆", "SCR", "每回合不断膨胀的未释放堆块，越拖越难处理。", { sys: 0.18, scr: 0.48, doc: 0.08, med: 0.06, ent: 0.08, glt: 0.12 }, "boss_memleak_02", 5.8],
    ["boss:3", 3, "死锁巨像·MutexGolem", "SYS", "手持双互斥锁的钢铁卫士，最擅长卡死鲁莽进攻者。", { sys: 0.62, scr: 0.08, doc: 0.1, med: 0.04, ent: 0.12, glt: 0.04 }, "boss_deadlock_03", 4.2],
    ["boss:4", 4, "OOM Killer·处决者", "ENT", "内核深处的冷酷清道夫，专门锁定高耗能大体积生命。", { sys: 0.25, scr: 0.06, doc: 0.05, med: 0.06, ent: 0.46, glt: 0.12 }, "boss_oom_04", 7.4],
    ["boss:5", 5, "蓝屏古神·BSOD-0x00", "GLT", "吞噬过无数崩溃转储的究极异常体，能把整个画面扯碎。", { sys: 0.18, scr: 0.1, doc: 0.06, med: 0.1, ent: 0.14, glt: 0.42 }, "boss_bsod_05", 7.8],
  ];
  cachedBosses = defs.map(([id, stage, name, axis, lore, rawEco, salt, entropy]) => {
    const eco = normalizeEcology(rawEco);
    const metrics: StaticMetrics = { entropy, complexity: 0.65, ageScore: 0.9, isRelic: stage >= 4, salt, safeKeywords: [axis.toLowerCase()] };
    const { spriteB64 } = generateProceduralSprite(stage, eco, metrics);
    return {
      id, stage, name, axis, lore, spriteB64,
      stats: computeStats(stage, eco, metrics),
      skills: generateProceduralSkills(stage, eco, metrics, []),
    };
  });
  return cachedBosses;
}

interface RuntimeFighter {
  info: BattleFighter;
  hp: number;
  maxHp: number;
  shield: number;
  atkBonus: number;
  defBonus: number;
  spdBonus: number;
  thorns: number;
  dotCorrupt: number;
  junkStacks: number;
  stunTurns: number;
  stunImmune: number;
  silenceTurns: number;
  vulnTurns: number;
  blindTurns: number;
  leechDot: number;
  leechTurns: number;
  cooldowns: number[];
  lowHpUsed: boolean;
}

function makeRuntime(info: BattleFighter): RuntimeFighter {
  const maxHp = Math.max(20, info.stats.hp);
  return {
    info, hp: maxHp, maxHp, shield: 0, atkBonus: 0, defBonus: 0, spdBonus: 0,
    thorns: 0, dotCorrupt: 0, junkStacks: 0,
    stunTurns: 0, stunImmune: 0, silenceTurns: 0, vulnTurns: info.openingDebuff ? 2 : 0, blindTurns: info.openingDebuff ? 2 : 0,
    leechDot: 0, leechTurns: 0,
    cooldowns: info.skills.map(() => 0), lowHpUsed: false,
  };
}

export function simulateBattle(left: BattleFighter, right: BattleFighter): BattleResult {
  const a = makeRuntime(left);
  const b = makeRuntime(right);
  const logs: BattleTurnLog[] = [];

  triggerSkills(0, "left", a, b, "ON_BATTLE_START", logs);
  triggerSkills(0, "right", b, a, "ON_BATTLE_START", logs);

  for (let turn = 1; turn <= 25; turn++) {
    if (a.hp <= 0 || b.hp <= 0) break;
    const leftFirst = Math.max(4, a.info.stats.spd + a.spdBonus) >= Math.max(4, b.info.stats.spd + b.spdBonus);
    if (leftFirst) {
      executeTurn(turn, "left", a, b, logs);
      if (a.hp > 0 && b.hp > 0) executeTurn(turn, "right", b, a, logs);
    } else {
      executeTurn(turn, "right", b, a, logs);
      if (a.hp > 0 && b.hp > 0) executeTurn(turn, "left", a, b, logs);
    }
  }

  const leftWins = a.hp >= b.hp;
  return {
    left, right,
    winnerSide: leftWins ? "left" : "right",
    winnerName: leftWins ? a.info.name : b.info.name,
    turns: logs,
  };
}

function executeTurn(turn: number, side: "left" | "right", actor: RuntimeFighter, target: RuntimeFighter, logs: BattleTurnLog[]): void {
  const opp: "left" | "right" = side === "left" ? "right" : "left";
  for (let i = 0; i < actor.cooldowns.length; i++) if (actor.cooldowns[i] > 0) actor.cooldowns[i]--;
  if (actor.stunImmune > 0) actor.stunImmune--;
  if (actor.vulnTurns > 0) actor.vulnTurns--;

  if (actor.dotCorrupt > 0) {
    const dmg = actor.dotCorrupt;
    applyDamage(actor, dmg, true);
    actor.dotCorrupt = Math.max(0, actor.dotCorrupt - 3);
    pushLog(logs, turn, side, actor.info.name, "数据腐化", `${actor.info.name} 受到持续腐化伤害 -${dmg}`, side, actor, target);
    if (actor.hp <= 0) return;
  }

  if (actor.leechTurns > 0 && actor.leechDot > 0) {
    const drained = applyDamage(actor, actor.leechDot, true);
    target.hp = Math.min(target.maxHp, target.hp + drained);
    actor.leechTurns--;
    pushLog(logs, turn, opp, target.info.name, "内存寄生", `${actor.info.name} 被寄生吸取 ${drained} HP，转移回复给 ${target.info.name}`, side, actor, target);
    if (actor.hp <= 0) return;
  }

  if (actor.stunTurns > 0) {
    actor.stunTurns--;
    actor.stunImmune = 1;
    pushLog(logs, turn, side, actor.info.name, "死锁冻结", `🔒 ${actor.info.name} 处于死锁冻结状态，本回合无法行动！`, side, actor, target);
    return;
  }

  const silenced = actor.silenceTurns > 0;
  if (silenced) {
    actor.silenceTurns--;
    pushLog(logs, turn, side, actor.info.name, "封技静音", `🔇 ${actor.info.name} 被静音封技，无法触发主动技能！`, side, actor, target);
  }

  if (!silenced) {
    triggerSkills(turn, side, actor, target, "ON_TURN_START", logs);
    if (actor.hp <= 0 || target.hp <= 0) return;
  }

  const blindMiss = actor.blindTurns > 0 && ((turn * 7 + actor.info.name.length) % 5 < 2);
  if (actor.blindTurns > 0) actor.blindTurns--;

  const fired = !silenced && !blindMiss && triggerSkills(turn, side, actor, target, "ON_ATTACK", logs);
  if (blindMiss) {
    pushLog(logs, turn, side, actor.info.name, "花屏致盲", `⚡ ${actor.info.name} 受到致盲干扰，攻击信号丢失 Miss！`, side, actor, target);
  } else if (!fired) {
    const mult = ecologyMultiplier(actor.info.axis, target.info.axis) * (target.vulnTurns > 0 ? 1.25 : 1.0);
    const atk = Math.max(4, actor.info.stats.atk + actor.atkBonus);
    const effDef = Math.max(0, target.info.stats.def + target.defBonus);
    const reduced = Math.max(4, Math.round(atk * mult) - Math.floor(effDef / 3));
    const dealt = applyDamage(target, reduced, false);
    const tag = mult > 1.05 ? " [属性克制]" : "";
    pushLog(logs, turn, side, actor.info.name, "比特冲击", `${actor.info.name} 发动冲击，对 ${target.info.name} 造成 ${dealt} 伤害${tag}`, side, actor, target);
    if (target.thorns > 0) {
      const ref = target.thorns;
      applyDamage(actor, ref, true);
      target.thorns = Math.floor(target.thorns / 2);
      pushLog(logs, turn, opp, target.info.name, "反伤护甲", `${target.info.name} 反弹 ${ref} 伤害`, side, actor, target);
    }
  }

  if (target.hp > 0 && actor.hp > 0) {
    triggerSkills(turn, opp, target, actor, "ON_HIT", logs);
    if (fired && target.hp > 0 && actor.hp > 0) triggerSkills(turn, opp, target, actor, "ON_ENEMY_SKILL", logs);
  }
  if (target.hp > 0 && !target.lowHpUsed && target.hp * 100 <= target.maxHp * 35) {
    target.lowHpUsed = true;
    triggerSkills(turn, opp, target, actor, "ON_LOW_HP", logs);
  }
}

function triggerSkills(turn: number, side: "left" | "right", actor: RuntimeFighter, target: RuntimeFighter, trigger: SkillTrigger, logs: BattleTurnLog[]): boolean {
  for (let i = 0; i < actor.info.skills.length; i++) {
    const sk = actor.info.skills[i];
    if (sk.trigger !== trigger || actor.cooldowns[i] > 0) continue;
    actor.cooldowns[i] = sk.cooldown;
    const junkPenalty = actor.junkStacks > 0 ? (actor.junkStacks--, 0.78) : 1.0;
    const repeats = sk.modifiers.includes("ECHO_ONCE") && turn % 2 === 1 ? 2 : 1;

    for (let rep = 0; rep < repeats; rep++) {
      const mult = ecologyMultiplier(sk.axis, target.info.axis);
      const entBonus = sk.modifiers.includes("SCALE_ENTROPY") ? 1 + (actor.info.entropy / 8) * 0.22 : 1.0;
      const multiHit = sk.modifiers.includes("MULTI_HIT");
      if (sk.modifiers.includes("CLEANSE")) {
        actor.dotCorrupt = 0;
        actor.junkStacks = 0;
        actor.silenceTurns = 0;
        actor.vulnTurns = 0;
        actor.blindTurns = 0;
        actor.leechTurns = 0;
      }

      const parts: string[] = [];
      const atk = Math.max(4, actor.info.stats.atk + actor.atkBonus);
      for (const ef of sk.effects) {
        const scaled = Math.round(ef.value * entBonus * junkPenalty);
        switch (ef.kind) {
          case "DMG_FLAT": {
            const vulnMul = target.vulnTurns > 0 ? 1.25 : 1.0;
            const effDef = Math.max(0, target.info.stats.def + target.defBonus);
            const net = Math.max(4, Math.round((scaled + Math.floor(atk / 2)) * mult * vulnMul) - Math.floor(effDef / 3));
            const dealt = multiHit
              ? applyDamage(target, Math.max(2, Math.floor(net * 0.55)), false) + applyDamage(target, Math.max(2, Math.floor(net * 0.55)), false)
              : applyDamage(target, net, false);
            parts.push(`造成 ${dealt} 伤害`);
            break;
          }
          case "DMG_PIERCE": {
            const vulnMul = target.vulnTurns > 0 ? 1.25 : 1.0;
            const base = Math.max(5, Math.round((scaled + Math.floor(atk / 2)) * mult * vulnMul));
            parts.push(`穿甲伤害 ${applyDamage(target, base, true)}`);
            break;
          }
          case "SHIELD": {
            const v = Math.max(4, scaled);
            actor.shield += v;
            parts.push(`获得 ${v} 护盾`);
            break;
          }
          case "HEAL": {
            const v = Math.max(4, scaled);
            actor.hp = Math.min(actor.maxHp, actor.hp + v);
            parts.push(`回复 ${v} HP`);
            break;
          }
          case "THORNS": {
            const v = Math.max(3, scaled);
            actor.thorns += v;
            parts.push(`附加 ${v} 反伤`);
            break;
          }
          case "BUFF_STAT": {
            actor.atkBonus += Math.max(2, Math.floor(scaled / 2));
            actor.spdBonus += Math.max(1, Math.floor(scaled / 3));
            parts.push("强化攻速");
            break;
          }
          case "DEBUFF_STAT": {
            const drop = Math.max(2, Math.floor(scaled / 2));
            target.atkBonus -= drop;
            target.defBonus -= Math.max(2, Math.floor(drop * 0.8));
            parts.push(`降频削弱对手攻防 -${drop}`);
            break;
          }
          case "STUN_FREEZE": {
            if (target.stunImmune <= 0) {
              target.stunTurns = 1;
              parts.push("死锁冻结对手 1 回合");
            } else {
              parts.push("对手解控免疫冻结");
            }
            break;
          }
          case "SILENCE_MUTE": {
            target.silenceTurns = Math.max(target.silenceTurns, 2);
            parts.push("静音封锁对手技能 2 回合");
            break;
          }
          case "SHATTER_DEF": {
            const broken = Math.floor(target.shield / 2);
            target.shield = Math.max(0, target.shield - broken);
            target.vulnTurns = Math.max(target.vulnTurns, 2);
            target.defBonus -= Math.max(2, Math.floor(scaled / 3));
            parts.push(broken > 0 ? `碎盾 -${broken} 并施加 2 回合易伤` : "破甲并施加 2 回合易伤(+25%伤害)");
            break;
          }
          case "BLIND_NOISE": {
            target.blindTurns = Math.max(target.blindTurns, 2);
            parts.push("施加 2 回合花屏致盲(易Miss)");
            break;
          }
          case "LEECH_DRAIN": {
            target.leechDot = Math.max(4, Math.floor(scaled * 0.65));
            target.leechTurns = Math.max(target.leechTurns, 2);
            parts.push(`寄生吸取(${target.leechDot}/回合×2)`);
            break;
          }
          case "DOT_CORRUPT": {
            const v = Math.max(4, scaled);
            target.dotCorrupt += v;
            parts.push(`施加 ${v} 腐化`);
            break;
          }
          case "STEAL_SPEED": {
            const s = Math.max(2, Math.floor(scaled / 2));
            actor.spdBonus += s;
            target.spdBonus -= s;
            parts.push(`窃取 ${s} 速度`);
            break;
          }
          case "INJECT_JUNK": {
            target.junkStacks += 1;
            for (let k = 0; k < target.cooldowns.length; k++) target.cooldowns[k] += 1;
            parts.push("塞入垃圾数据延缓冷却");
            break;
          }
        }
      }
      const repTag = rep > 0 ? " (递归复读!)" : "";
      pushLog(logs, turn, side, actor.info.name, sk.name, `${actor.info.name} 触发【${sk.name}】${repTag}：${parts.join("，")}`, side, actor, target);
      if (target.hp <= 0 || actor.hp <= 0) break;
    }
    return true;
  }
  return false;
}

function applyDamage(target: RuntimeFighter, amount: number, pierce: boolean): number {
  const dmg = Math.max(1, amount);
  if (!pierce && target.shield > 0) {
    const abs = Math.min(target.shield, dmg);
    target.shield -= abs;
    target.hp = Math.max(0, target.hp - (dmg - abs));
  } else {
    target.hp = Math.max(0, target.hp - dmg);
  }
  return dmg;
}

function pushLog(
  logs: BattleTurnLog[], turn: number, logSide: "left" | "right", actorName: string, actionName: string,
  summary: string, perspective: "left" | "right", actor: RuntimeFighter, target: RuntimeFighter
): void {
  const left = perspective === "left" ? actor : target;
  const right = perspective === "left" ? target : actor;
  logs.push({
    turn, actorSide: logSide, actorName, actionName, summary,
    leftHp: Math.max(0, left.hp), leftShield: Math.max(0, left.shield),
    rightHp: Math.max(0, right.hp), rightShield: Math.max(0, right.shield),
  });
}

export function generateSingleNewSkill(
  stage: number,
  ecology: Ecology,
  metrics: StaticMetrics,
  legacyTraits: LegacyTrait[],
  outcome: EvolutionOutcome,
  existingNames: string[]
): Skill {
  const dom = dominantAxis(ecology);
  const sec = secondaryAxis(ecology);
  const scale = 8 + stage * 6;
  const used = new Set(existingNames);
  const rand = crypto.randomBytes(2).readUInt16LE(0);

  if (outcome === "failed") {
    const joke: Skill = {
      id: `fail_${stage}_${rand.toString(16)}`,
      name: used.has("抛掷空指针垃圾") ? `躺平缓存泥${stage}` : "抛掷空指针垃圾",
      description: "进化翻车习得的恶搞招式，甩出垃圾数据干扰对手冷却。",
      axis: "GLT",
      trigger: "ON_ATTACK",
      cooldown: 2,
      effects: [
        { kind: "DMG_FLAT", value: Math.max(6, Math.round(scale * 0.72)) },
        { kind: "INJECT_JUNK", value: 5 + stage },
      ],
      modifiers: [],
      budgetCost: 0,
    };
    return validateAndClampSkills(stage, [joke])[0];
  }

  const axesOrder: EcologyAxis[] = [outcome === "glitch" ? "GLT" : dom, sec, "SYS", "SCR", "DOC", "MED", "ENT", "GLT"];
  for (let i = 0; i < axesOrder.length; i++) {
    const ax = axesOrder[i];
    for (const slot of [rand % 2, (rand + 1) % 2]) {
      const cand = buildAxisSkill(ax, stage, scale, metrics, slot);
      cand.id = `sk_${ax.toLowerCase()}_${stage}_${crypto.randomBytes(3).toString("hex")}`;
      if (legacyTraits.length > 0 && i === 0 && !cand.name.includes("·")) {
        cand.name = `${legacyTraits[0].label}·${cand.name}`;
      }
      if (outcome === "overclock" && !cand.modifiers.includes("ECHO_ONCE")) cand.modifiers.push("ECHO_ONCE");
      if (outcome === "miracle" && !cand.modifiers.includes("MULTI_HIT")) cand.modifiers.push("MULTI_HIT");
      if (!used.has(cand.name)) {
        return validateAndClampSkills(stage, [cand])[0];
      }
    }
  }

  const fallback = buildAxisSkill(dom, stage, scale, metrics, rand % 2);
  fallback.id = `sk_evo_${stage}_${crypto.randomBytes(3).toString("hex")}`;
  fallback.name = `${fallback.name}·Mk${stage}`;
  return validateAndClampSkills(stage, [fallback])[0];
}

export function rollFeedLearnedSkill(
  stage: number,
  axis: EcologyAxis,
  subFlavor: string | undefined,
  existingNames: string[],
  chancePct: number
): Skill | null {
  if (stage <= 0) return null;
  const roll = crypto.randomBytes(2).readUInt16LE(0) % 100;
  if (roll >= chancePct) return null;

  const scale = 8 + stage * 5;
  const catalog: Array<Omit<Skill, "id" | "budgetCost">> = [
    { name: "互斥锁死锁", description: "强行锁死对手主线程，令其下回合冻结无法行动。", axis: "SYS", trigger: "ON_ATTACK", cooldown: 3, effects: [{ kind: "STUN_FREEZE", value: 8 + stage }, { kind: "DMG_FLAT", value: scale }], modifiers: [] },
    { name: "DMA 零拷贝穿甲", description: "绕过常规护甲直接造成穿甲伤害并破防易伤。", axis: "SYS", trigger: "ON_ATTACK", cooldown: 2, effects: [{ kind: "DMG_PIERCE", value: scale + 2 }, { kind: "SHATTER_DEF", value: 6 + stage }], modifiers: [] },
    { name: "原型链劫持", description: "静音封锁对手技能 2 回合并窃取行动速度。", axis: "SCR", trigger: "ON_ATTACK", cooldown: 3, effects: [{ kind: "SILENCE_MUTE", value: 8 + stage }, { kind: "STEAL_SPEED", value: 4 + stage }], modifiers: [] },
    { name: "闭包内存寄生", description: "在对手堆空间植入寄生泄漏，连续 2 回合吸血。", axis: "SCR", trigger: "ON_ATTACK", cooldown: 3, effects: [{ kind: "LEECH_DRAIN", value: Math.max(6, Math.round(scale * 0.6)) }, { kind: "DMG_FLAT", value: Math.round(scale * 0.7) }], modifiers: [] },
    { name: "校验和圣盾", description: "展开高纯度文档屏障并一键净化所有负面异常。", axis: "DOC", trigger: "ON_ATTACK", cooldown: 3, effects: [{ kind: "SHIELD", value: scale + 8 }, { kind: "HEAL", value: Math.max(6, Math.floor(scale * 0.6)) }], modifiers: ["CLEANSE"] },
    { name: "索引重排增幅", description: "整理内部数据结构，提升自身攻速并施加秩序冲击。", axis: "DOC", trigger: "ON_ATTACK", cooldown: 2, effects: [{ kind: "BUFF_STAT", value: 6 + stage * 2 }, { kind: "DMG_FLAT", value: scale }], modifiers: [] },
    { name: "过曝频闪致盲", description: "释放刺眼光学频闪，造成多段打击并致盲对手。", axis: "MED", trigger: "ON_ATTACK", cooldown: 2, effects: [{ kind: "DMG_FLAT", value: scale }, { kind: "BLIND_NOISE", value: 7 + stage }], modifiers: ["MULTI_HIT"] },
    { name: "共振音波反震", description: "用高能音波护体，叠加护盾并反弹对手攻击。", axis: "MED", trigger: "ON_ATTACK", cooldown: 2, effects: [{ kind: "SHIELD", value: scale + 4 }, { kind: "THORNS", value: Math.max(5, Math.floor(scale * 0.6)) }], modifiers: [] },
    { name: "密文坍缩封锁", description: "引爆高熵加密块，造成穿甲伤害并静音封技。", axis: "ENT", trigger: "ON_ATTACK", cooldown: 3, effects: [{ kind: "DMG_PIERCE", value: scale + 1 }, { kind: "SILENCE_MUTE", value: 7 + stage }], modifiers: ["SCALE_ENTROPY"] },
    { name: "压缩奇点降频", description: "以高密奇点压制对手，大幅削弱对手攻防。", axis: "ENT", trigger: "ON_ATTACK", cooldown: 2, effects: [{ kind: "DEBUFF_STAT", value: 7 + stage * 2 }, { kind: "DOT_CORRUPT", value: Math.max(5, Math.floor(scale * 0.6)) }], modifiers: ["SCALE_ENTROPY"] },
    { name: "空指针花屏风暴", description: "抛洒异常噪点，令对手致盲并塞入垃圾数据延缓冷却。", axis: "GLT", trigger: "ON_ATTACK", cooldown: 3, effects: [{ kind: "BLIND_NOISE", value: 7 + stage }, { kind: "INJECT_JUNK", value: 6 + stage }], modifiers: [] },
    { name: "栈溢出蓝屏打击", description: "高危异常冲撞，附加持续腐化并尝试死锁冻结。", axis: "GLT", trigger: "ON_ATTACK", cooldown: 3, effects: [{ kind: "DMG_FLAT", value: scale + 2 }, { kind: "STUN_FREEZE", value: 7 + stage }], modifiers: [] },
  ];

  const used = new Set(existingNames);
  const preferred = catalog.filter((c) => c.axis === axis && !used.has(c.name));
  const anyAvail = catalog.filter((c) => !used.has(c.name));
  const pool = preferred.length > 0 ? preferred : anyAvail;
  if (pool.length === 0) return null;

  const picked = pool[crypto.randomBytes(1)[0] % pool.length];
  const flavorSuffix = subFlavor ? `（吞噬 ${subFlavor} 领悟）` : "";
  const full: Skill = {
    ...picked,
    id: `learn_${crypto.randomBytes(4).toString("hex")}`,
    description: `${picked.description}${flavorSuffix}`,
    budgetCost: 0,
  };
  return validateAndClampSkills(stage, [full])[0];
}

interface ActiveManualSession {
  id: string;
  turn: number;
  finished: boolean;
  winnerSide: "left" | "right" | null;
  winnerName: string | null;
  left: RuntimeFighter;
  right: RuntimeFighter;
  logs: BattleTurnLog[];
}

const manualSessions = new Map<string, ActiveManualSession>();

function collectStatuses(f: RuntimeFighter): string[] {
  const arr: string[] = [];
  if (f.stunTurns > 0) arr.push("🔒冻结");
  if (f.silenceTurns > 0) arr.push(`🔇封技(${f.silenceTurns})`);
  if (f.vulnTurns > 0) arr.push(`💔易伤(${f.vulnTurns})`);
  if (f.blindTurns > 0) arr.push(`⚡致盲(${f.blindTurns})`);
  if (f.dotCorrupt > 0) arr.push(`🩸腐化(${f.dotCorrupt})`);
  if (f.leechTurns > 0) arr.push(`🧛寄生(${f.leechTurns})`);
  if (f.junkStacks > 0) arr.push(`🗑垃圾(${f.junkStacks})`);
  if (f.thorns > 0) arr.push(`🌵反伤(${f.thorns})`);
  return arr;
}

function snapshotInteractiveFighter(f: RuntimeFighter, canAct: boolean): InteractiveFighterState {
  return {
    name: f.info.name,
    stage: f.info.stage,
    axis: f.info.axis,
    spriteB64: f.info.spriteB64,
    hp: Math.max(0, f.hp),
    maxHp: f.maxHp,
    shield: Math.max(0, f.shield),
    statuses: collectStatuses(f),
    skills: f.info.skills.map((sk, idx) => ({
      index: idx,
      id: sk.id,
      name: sk.name,
      axis: sk.axis,
      description: sk.description,
      cooldown: sk.cooldown,
      remainingCd: f.cooldowns[idx] || 0,
      usable: canAct && f.stunTurns <= 0 && f.silenceTurns <= 0 && (f.cooldowns[idx] || 0) <= 0,
    })),
  };
}

function buildInteractiveState(s: ActiveManualSession): InteractiveBattleState {
  return {
    sessionId: s.id,
    turn: s.turn,
    finished: s.finished,
    winnerSide: s.winnerSide,
    winnerName: s.winnerName,
    left: snapshotInteractiveFighter(s.left, !s.finished),
    right: snapshotInteractiveFighter(s.right, false),
    logs: s.logs,
  };
}

export function startInteractiveBattle(left: BattleFighter, right: BattleFighter): InteractiveBattleState {
  if (manualSessions.size > 20) {
    const oldest = manualSessions.keys().next().value;
    if (oldest) manualSessions.delete(oldest);
  }
  const id = `mb_${crypto.randomBytes(4).toString("hex")}`;
  const a = makeRuntime(left);
  const b = makeRuntime(right);
  const logs: BattleTurnLog[] = [];
  triggerSkills(0, "left", a, b, "ON_BATTLE_START", logs);
  triggerSkills(0, "right", b, a, "ON_BATTLE_START", logs);

  const session: ActiveManualSession = {
    id, turn: 1, finished: false, winnerSide: null, winnerName: null,
    left: a, right: b, logs,
  };
  if (a.hp <= 0 || b.hp <= 0) {
    finalizeManualSession(session);
  }
  manualSessions.set(id, session);
  return buildInteractiveState(session);
}

export function stepInteractiveBattle(
  sessionId: string,
  action: { type: "basic" | "skill" | "auto"; skillIndex?: number }
): InteractiveBattleState {
  const s = manualSessions.get(sessionId);
  if (!s) throw new Error("对战会话已过期，请重新开始对战");
  if (s.finished) return buildInteractiveState(s);

  const turn = s.turn;
  const a = s.left;
  const b = s.right;

  if (action.type === "auto") {
    executeTurn(turn, "left", a, b, s.logs);
  } else {
    executeManualPlayerTurn(turn, "left", a, b, action, s.logs);
  }

  if (a.hp > 0 && b.hp > 0) {
    executeTurn(turn, "right", b, a, s.logs);
  }

  if (a.hp <= 0 || b.hp <= 0 || turn >= 25) {
    finalizeManualSession(s);
  } else {
    s.turn += 1;
  }

  return buildInteractiveState(s);
}

function executeManualPlayerTurn(
  turn: number,
  side: "left" | "right",
  actor: RuntimeFighter,
  target: RuntimeFighter,
  action: { type: "basic" | "skill" | "auto"; skillIndex?: number },
  logs: BattleTurnLog[]
): void {
  const oppSide: "left" | "right" = side === "left" ? "right" : "left";
  for (let i = 0; i < actor.cooldowns.length; i++) if (actor.cooldowns[i] > 0) actor.cooldowns[i]--;
  if (actor.stunImmune > 0) actor.stunImmune--;
  if (actor.vulnTurns > 0) actor.vulnTurns--;

  if (actor.dotCorrupt > 0) {
    const dmg = actor.dotCorrupt;
    applyDamage(actor, dmg, true);
    actor.dotCorrupt = Math.max(0, actor.dotCorrupt - 3);
    pushLog(logs, turn, side, actor.info.name, "数据腐化", `${actor.info.name} 受到持续腐化伤害 -${dmg}`, side, actor, target);
    if (actor.hp <= 0) return;
  }
  if (actor.leechTurns > 0 && actor.leechDot > 0) {
    const drained = applyDamage(actor, actor.leechDot, true);
    target.hp = Math.min(target.maxHp, target.hp + drained);
    actor.leechTurns--;
    pushLog(logs, turn, oppSide, target.info.name, "内存寄生", `${actor.info.name} 被寄生吸取 ${drained} HP`, side, actor, target);
    if (actor.hp <= 0) return;
  }
  if (actor.stunTurns > 0) {
    actor.stunTurns--;
    actor.stunImmune = 1;
    pushLog(logs, turn, side, actor.info.name, "死锁冻结", `🔒 ${actor.info.name} 处于死锁冻结状态，跳过本回合！`, side, actor, target);
    return;
  }

  const silenced = actor.silenceTurns > 0;
  if (silenced) actor.silenceTurns--;
  const blindMiss = actor.blindTurns > 0 && ((turn * 7 + actor.info.name.length) % 5 < 2);
  if (actor.blindTurns > 0) actor.blindTurns--;

  if (blindMiss) {
    pushLog(logs, turn, side, actor.info.name, "花屏致盲", `⚡ ${actor.info.name} 受到致盲干扰，本回合攻击 Miss！`, side, actor, target);
    return;
  }

  let usedSkill = false;
  if (action.type === "skill" && !silenced && typeof action.skillIndex === "number") {
    const idx = action.skillIndex;
    if (idx >= 0 && idx < actor.info.skills.length && actor.cooldowns[idx] <= 0) {
      castSpecificSkill(turn, side, actor, target, idx, logs);
      usedSkill = true;
    }
  }

  if (!usedSkill) {
    const mult = ecologyMultiplier(actor.info.axis, target.info.axis) * (target.vulnTurns > 0 ? 1.25 : 1.0);
    const atk = Math.max(4, actor.info.stats.atk + actor.atkBonus);
    const effDef = Math.max(0, target.info.stats.def + target.defBonus);
    const reduced = Math.max(4, Math.round(atk * mult) - Math.floor(effDef / 3));
    const dealt = applyDamage(target, reduced, false);
    pushLog(logs, turn, side, actor.info.name, "比特冲击", `${actor.info.name} 发动比特冲击，对 ${target.info.name} 造成 ${dealt} 伤害`, side, actor, target);
    if (target.thorns > 0) {
      const ref = target.thorns;
      applyDamage(actor, ref, true);
      target.thorns = Math.floor(target.thorns / 2);
      pushLog(logs, turn, oppSide, target.info.name, "反伤护甲", `${target.info.name} 反弹 ${ref} 伤害`, side, actor, target);
    }
  }

  if (target.hp > 0 && actor.hp > 0) {
    triggerSkills(turn, oppSide, target, actor, "ON_HIT", logs);
    if (usedSkill && target.hp > 0 && actor.hp > 0) {
      triggerSkills(turn, oppSide, target, actor, "ON_ENEMY_SKILL", logs);
    }
  }
  if (target.hp > 0 && !target.lowHpUsed && target.hp * 100 <= target.maxHp * 35) {
    target.lowHpUsed = true;
    triggerSkills(turn, oppSide, target, actor, "ON_LOW_HP", logs);
  }
}

function castSpecificSkill(
  turn: number,
  side: "left" | "right",
  actor: RuntimeFighter,
  target: RuntimeFighter,
  idx: number,
  logs: BattleTurnLog[]
): void {
  const sk = actor.info.skills[idx];
  actor.cooldowns[idx] = sk.cooldown;
  const junkPenalty = actor.junkStacks > 0 ? (actor.junkStacks--, 0.78) : 1.0;
  const repeats = sk.modifiers.includes("ECHO_ONCE") && turn % 2 === 1 ? 2 : 1;

  for (let rep = 0; rep < repeats; rep++) {
    const mult = ecologyMultiplier(sk.axis, target.info.axis);
    const entBonus = sk.modifiers.includes("SCALE_ENTROPY") ? 1 + (actor.info.entropy / 8) * 0.22 : 1.0;
    const multiHit = sk.modifiers.includes("MULTI_HIT");
    if (sk.modifiers.includes("CLEANSE")) {
      actor.dotCorrupt = 0; actor.junkStacks = 0; actor.silenceTurns = 0;
      actor.vulnTurns = 0; actor.blindTurns = 0; actor.leechTurns = 0;
    }

    const parts: string[] = [];
    const atk = Math.max(4, actor.info.stats.atk + actor.atkBonus);
    for (const ef of sk.effects) {
      const scaled = Math.round(ef.value * entBonus * junkPenalty);
      const vulnMul = target.vulnTurns > 0 ? 1.25 : 1.0;
      const effDef = Math.max(0, target.info.stats.def + target.defBonus);
      switch (ef.kind) {
        case "DMG_FLAT": {
          const net = Math.max(4, Math.round((scaled + Math.floor(atk / 2)) * mult * vulnMul) - Math.floor(effDef / 3));
          const dealt = multiHit
            ? applyDamage(target, Math.max(2, Math.floor(net * 0.55)), false) + applyDamage(target, Math.max(2, Math.floor(net * 0.55)), false)
            : applyDamage(target, net, false);
          parts.push(`造成 ${dealt} 伤害`);
          break;
        }
        case "DMG_PIERCE": {
          const base = Math.max(5, Math.round((scaled + Math.floor(atk / 2)) * mult * vulnMul));
          parts.push(`穿甲伤害 ${applyDamage(target, base, true)}`);
          break;
        }
        case "SHIELD": { const v = Math.max(4, scaled); actor.shield += v; parts.push(`获得 ${v} 护盾`); break; }
        case "HEAL": { const v = Math.max(4, scaled); actor.hp = Math.min(actor.maxHp, actor.hp + v); parts.push(`回复 ${v} HP`); break; }
        case "THORNS": { const v = Math.max(3, scaled); actor.thorns += v; parts.push(`附加 ${v} 反伤`); break; }
        case "BUFF_STAT": { actor.atkBonus += Math.max(2, Math.floor(scaled / 2)); actor.spdBonus += Math.max(1, Math.floor(scaled / 3)); parts.push("强化攻速"); break; }
        case "DEBUFF_STAT": { const drop = Math.max(2, Math.floor(scaled / 2)); target.atkBonus -= drop; target.defBonus -= Math.max(2, Math.floor(drop * 0.8)); parts.push(`降频削弱攻防 -${drop}`); break; }
        case "DOT_CORRUPT": { const v = Math.max(4, scaled); target.dotCorrupt += v; parts.push(`施加 ${v} 腐化`); break; }
        case "STEAL_SPEED": { const st = Math.max(2, Math.floor(scaled / 2)); actor.spdBonus += st; target.spdBonus -= st; parts.push(`窃取 ${st} 速度`); break; }
        case "INJECT_JUNK": { target.junkStacks += 1; for (let k = 0; k < target.cooldowns.length; k++) target.cooldowns[k] += 1; parts.push("塞入垃圾延缓冷却"); break; }
        case "STUN_FREEZE": { if (target.stunImmune <= 0) { target.stunTurns = 1; parts.push("死锁冻结对手 1 回合"); } else { parts.push("对手免疫冻结"); } break; }
        case "SILENCE_MUTE": { target.silenceTurns = Math.max(target.silenceTurns, 2); parts.push("静音封锁对手技能 2 回合"); break; }
        case "SHATTER_DEF": { const br = Math.floor(target.shield / 2); target.shield = Math.max(0, target.shield - br); target.vulnTurns = Math.max(target.vulnTurns, 2); target.defBonus -= Math.max(2, Math.floor(scaled / 3)); parts.push(br > 0 ? `碎盾 -${br} 并施加易伤` : "破甲并施加 2 回合易伤"); break; }
        case "BLIND_NOISE": { target.blindTurns = Math.max(target.blindTurns, 2); parts.push("花屏致盲 2 回合"); break; }
        case "LEECH_DRAIN": { target.leechDot = Math.max(4, Math.floor(scaled * 0.65)); target.leechTurns = Math.max(target.leechTurns, 2); parts.push(`寄生吸取(${target.leechDot}/回合)`); break; }
      }
    }
    const repTag = rep > 0 ? " (递归复读!)" : "";
    pushLog(logs, turn, side, actor.info.name, sk.name, `${actor.info.name} 释放【${sk.name}】${repTag}：${parts.join("，")}`, side, actor, target);
    if (target.hp <= 0 || actor.hp <= 0) break;
  }
}

function finalizeManualSession(s: ActiveManualSession): void {
  s.finished = true;
  const leftWins = s.left.hp >= s.right.hp;
  s.winnerSide = leftWins ? "left" : "right";
  s.winnerName = leftWins ? s.left.info.name : s.right.info.name;
}

export function startP2pBattleSession(left: BattleFighter, right: BattleFighter): InteractiveBattleState {
  if (manualSessions.size > 20) {
    const oldest = manualSessions.keys().next().value;
    if (oldest) manualSessions.delete(oldest);
  }
  const id = `p2p_${crypto.randomBytes(4).toString("hex")}`;
  const a = makeRuntime(left);
  const b = makeRuntime(right);
  const logs: BattleTurnLog[] = [];

  if (left.openingDebuff) {
    pushLog(logs, 0, "left", a.info.name, "战损异常", `⚡ ${a.info.name} 受战败「信号震荡」影响，开局陷入 2 回合易伤与致盲！`, "left", a, b);
  }
  if (right.openingDebuff) {
    pushLog(logs, 0, "right", b.info.name, "战损异常", `⚡ ${b.info.name} 受战败「信号震荡」影响，开局陷入 2 回合易伤与致盲！`, "right", b, a);
  }

  triggerSkills(0, "left", a, b, "ON_BATTLE_START", logs);
  triggerSkills(0, "right", b, a, "ON_BATTLE_START", logs);

  const session: ActiveManualSession = {
    id, turn: 1, finished: false, winnerSide: null, winnerName: null,
    left: a, right: b, logs,
  };
  if (a.hp <= 0 || b.hp <= 0) {
    finalizeManualSession(session);
  }
  manualSessions.set(id, session);
  return buildInteractiveState(session);
}

export function stepP2pBattleSession(
  sessionId: string,
  leftAction: { type: "basic" | "skill" | "auto"; skillIndex?: number },
  rightAction: { type: "basic" | "skill" | "auto"; skillIndex?: number }
): InteractiveBattleState {
  const s = manualSessions.get(sessionId);
  if (!s) throw new Error("P2P 对战会话已过期，请重新连接");
  if (s.finished) return buildInteractiveState(s);

  const turn = s.turn;
  const a = s.left;
  const b = s.right;
  const spdA = a.info.stats.spd + a.spdBonus;
  const spdB = b.info.stats.spd + b.spdBonus;
  const leftFirst = spdA > spdB || (spdA === spdB && turn % 2 === 1);

  const runSide = (
    side: "left" | "right",
    actor: RuntimeFighter,
    target: RuntimeFighter,
    act: { type: "basic" | "skill" | "auto"; skillIndex?: number }
  ) => {
    if (act.type === "auto") {
      executeTurn(turn, side, actor, target, s.logs);
    } else {
      executeManualPlayerTurn(turn, side, actor, target, act, s.logs);
    }
  };

  if (leftFirst) {
    runSide("left", a, b, leftAction);
    if (a.hp > 0 && b.hp > 0) runSide("right", b, a, rightAction);
  } else {
    runSide("right", b, a, rightAction);
    if (a.hp > 0 && b.hp > 0) runSide("left", a, b, leftAction);
  }

  if (a.hp <= 0 || b.hp <= 0 || turn >= 25) {
    finalizeManualSession(s);
  } else {
    s.turn += 1;
  }

  return buildInteractiveState(s);
}
