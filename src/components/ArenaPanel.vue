<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from "vue";
import { ActiveState, AXIS_META, BattleResult, BossPreview, InteractiveBattleState, MonsterNode, P2pSettlementResponse } from "../types";
import P2pArenaPanel from "./P2pArenaPanel.vue";

const props = defineProps<{
  nodes: MonsterNode[];
  bosses: BossPreview[];
  currentNodeId: string;
  currentNode: MonsterNode;
  active: ActiveState;
}>();

const emit = defineEmits<{
  (e: "p2p-settled", res: P2pSettlementResponse): void;
}>();

const fightableNodes = computed(() => props.nodes.filter((n) => n.stage >= 1));
const leftId = ref<string>(props.currentNodeId);
const rightId = ref<string>("boss:1");
const battleMode = ref<"auto" | "manual" | "p2p">("auto");

const result = ref<BattleResult | null>(null);
const stepIndex = ref(0);
const playing = ref(false);
let timer: number | null = null;

const manualState = ref<InteractiveBattleState | null>(null);
const manualBusy = ref(false);
const autoFinishing = ref(false);
const errorMsg = ref("");

watch(
  () => props.currentNodeId,
  (id) => {
    const cur = props.nodes.find((n) => n.id === id);
    if (cur && cur.stage >= 1) {
      leftId.value = id;
      rightId.value = `boss:${Math.min(5, Math.max(1, cur.stage))}`;
    } else if (fightableNodes.value.length > 0 && !fightableNodes.value.some((n) => n.id === leftId.value)) {
      leftId.value = fightableNodes.value[0].id;
    }
  },
  { immediate: true }
);

const visibleLogs = computed(() => {
  if (!result.value) return [];
  return result.value.turns.slice(0, stepIndex.value + 1);
});

const latestTurn = computed(() => {
  if (!result.value || result.value.turns.length === 0) return null;
  return result.value.turns[Math.min(stepIndex.value, result.value.turns.length - 1)];
});

const manualLatestTurn = computed(() => {
  if (!manualState.value || manualState.value.logs.length === 0) return null;
  return manualState.value.logs[manualState.value.logs.length - 1];
});

const reversedManualLogs = computed(() => {
  if (!manualState.value) return [];
  return [...manualState.value.logs].reverse();
});

function stopAll() {
  playing.value = false;
  autoFinishing.value = false;
  if (timer !== null) {
    clearInterval(timer);
    timer = null;
  }
}

function switchMode(next: "auto" | "manual" | "p2p") {
  if (battleMode.value === next) return;
  stopAll();
  battleMode.value = next;
  errorMsg.value = "";
}

async function startBattle() {
  if (!leftId.value) return;
  stopAll();
  errorMsg.value = "";
  try {
    if (battleMode.value === "auto") {
      manualState.value = null;
      const res = await window.bitmonApi.runArenaBattle(leftId.value, rightId.value);
      result.value = res;
      stepIndex.value = 0;
      playing.value = true;
      timer = window.setInterval(() => {
        if (!result.value) return;
        if (stepIndex.value < result.value.turns.length - 1) {
          stepIndex.value++;
        } else {
          stopAll();
        }
      }, 420);
    } else {
      result.value = null;
      manualBusy.value = true;
      manualState.value = await window.bitmonApi.startManualBattle(leftId.value, rightId.value);
    }
  } catch (err: any) {
    errorMsg.value = err?.message || String(err);
  } finally {
    manualBusy.value = false;
  }
}

async function runManualAction(action: { type: "basic" | "skill" | "auto"; skillIndex?: number }) {
  if (!manualState.value || manualState.value.finished || manualBusy.value) return;
  manualBusy.value = true;
  errorMsg.value = "";
  try {
    manualState.value = await window.bitmonApi.stepManualBattle(manualState.value.sessionId, action);
  } catch (err: any) {
    errorMsg.value = err?.message || String(err);
    autoFinishing.value = false;
  } finally {
    manualBusy.value = false;
  }
}

async function finishByAuto() {
  if (!manualState.value || manualState.value.finished || autoFinishing.value) return;
  autoFinishing.value = true;
  while (autoFinishing.value && manualState.value && !manualState.value.finished) {
    await runManualAction({ type: "auto" });
    if (!manualState.value || manualState.value.finished || !autoFinishing.value) break;
    await new Promise((r) => setTimeout(r, 260));
  }
  autoFinishing.value = false;
}

onBeforeUnmount(stopAll);
</script>

<template>
  <div class="arena-wrap">
    <div class="mode-bar">
      <button
        class="mode-pill"
        :class="{ active: battleMode === 'auto' }"
        @click="switchMode('auto')"
      >
        🤖 自主战斗
      </button>
      <button
        class="mode-pill"
        :class="{ active: battleMode === 'manual' }"
        @click="switchMode('manual')"
      >
        🎮 手动选技能
      </button>
      <button
        class="mode-pill"
        :class="{ active: battleMode === 'p2p' }"
        @click="switchMode('p2p')"
      >
        🌐 P2P 联机对战
      </button>
      <span class="mode-hint">
        {{ battleMode === 'auto' ? 'AI 自动演算' : battleMode === 'manual' ? '逐回合手操技能' : '零服务器点对点联机 · 50%经验赌注' }}
      </span>
    </div>

    <P2pArenaPanel
      v-if="battleMode === 'p2p'"
      :current-node="currentNode"
      :active="active"
      @settled="emit('p2p-settled', $event)"
    />

    <template v-else>
    <div class="arena-controls">
      <div class="select-col">
        <label>己方出战形态</label>
        <select v-model="leftId">
          <option v-if="fightableNodes.length === 0" value="">请先孵化至少一只 Stage 1</option>
          <option v-for="n in fightableNodes" :key="n.id" :value="n.id">
            S{{ n.stage }} {{ n.speciesName }} ({{ n.stats.hp }}HP · {{ n.skills.length }}技)
          </option>
        </select>
      </div>

      <div class="select-col">
        <label>对手 (系统Boss / 历史形态互打)</label>
        <select v-model="rightId">
          <optgroup label="系统守护进程 Boss">
            <option v-for="b in bosses" :key="b.id" :value="b.id">
              [BOSS S{{ b.stage }}] {{ b.name }} ({{ b.axis }})
            </option>
          </optgroup>
          <optgroup v-if="fightableNodes.length > 1" label="图谱历史形态">
            <option v-for="n in fightableNodes" :key="n.id" :value="n.id">
              [图谱 S{{ n.stage }}] {{ n.speciesName }}
            </option>
          </optgroup>
        </select>
      </div>

      <button class="retro-btn primary" :disabled="fightableNodes.length === 0 || manualBusy" @click="startBattle">
        {{ battleMode === 'auto' ? '⚔ 自主开战' : manualState ? '↻ 重新开战' : '⚔ 开始手操' }}
      </button>
    </div>

    <div v-if="errorMsg" class="err-banner">{{ errorMsg }}</div>

    <!-- Auto Battle View -->
    <template v-if="battleMode === 'auto'">
      <div v-if="result" class="arena-stage">
        <div class="fighter-box" :class="{ hit: latestTurn?.actorSide === 'right' }">
          <img class="pixel-img fighter-img" :src="`data:image/png;base64,${result.left.spriteB64}`" alt="left" />
          <div class="fname">{{ result.left.name }}</div>
          <div class="hp-bar">
            <div
              class="hp-fill"
              :style="{ width: `${Math.round(((latestTurn?.leftHp ?? result.left.stats.hp) / Math.max(1, result.left.stats.hp)) * 100)}%` }"
            ></div>
          </div>
          <div class="hp-txt">
            HP {{ latestTurn?.leftHp ?? result.left.stats.hp }}/{{ result.left.stats.hp }}
            <span v-if="(latestTurn?.leftShield ?? 0) > 0" class="shield">🛡{{ latestTurn?.leftShield }}</span>
          </div>
        </div>

        <div class="vs-mid">
          <div class="vs-label">VS</div>
          <div v-if="!playing" class="winner-banner">
            胜者: {{ result.winnerName }}
          </div>
        </div>

        <div class="fighter-box" :class="{ hit: latestTurn?.actorSide === 'left' }">
          <img class="pixel-img fighter-img flip" :src="`data:image/png;base64,${result.right.spriteB64}`" alt="right" />
          <div class="fname" :style="{ color: AXIS_META[result.right.axis].color }">{{ result.right.name }}</div>
          <div class="hp-bar">
            <div
              class="hp-fill enemy"
              :style="{ width: `${Math.round(((latestTurn?.rightHp ?? result.right.stats.hp) / Math.max(1, result.right.stats.hp)) * 100)}%` }"
            ></div>
          </div>
          <div class="hp-txt">
            HP {{ latestTurn?.rightHp ?? result.right.stats.hp }}/{{ result.right.stats.hp }}
            <span v-if="(latestTurn?.rightShield ?? 0) > 0" class="shield">🛡{{ latestTurn?.rightShield }}</span>
          </div>
        </div>
      </div>

      <div class="battle-log scroll-thin">
        <div v-if="!result" class="empty-tip">
          选择出战形态与对手，点击「自主开战」自动演算出招。
        </div>
        <div v-for="(t, i) in visibleLogs" :key="i" class="log-line">
          <span class="turn-tag">T{{ t.turn }}</span>
          <span :style="{ color: t.actorSide === 'left' ? '#4ade80' : '#f472b6' }">{{ t.summary }}</span>
        </div>
      </div>
    </template>

    <!-- Manual Battle View -->
    <template v-else>
      <div v-if="manualState" class="arena-stage">
        <div class="fighter-box" :class="{ hit: manualLatestTurn?.actorSide === 'right' }">
          <img class="pixel-img fighter-img" :src="`data:image/png;base64,${manualState.left.spriteB64}`" alt="left" />
          <div class="fname">{{ manualState.left.name }}</div>
          <div class="hp-bar">
            <div
              class="hp-fill"
              :style="{ width: `${Math.round((manualState.left.hp / Math.max(1, manualState.left.maxHp)) * 100)}%` }"
            ></div>
          </div>
          <div class="hp-txt">
            HP {{ manualState.left.hp }}/{{ manualState.left.maxHp }}
            <span v-if="manualState.left.shield > 0" class="shield">🛡{{ manualState.left.shield }}</span>
          </div>
          <div v-if="manualState.left.statuses.length > 0" class="status-row">
            <span v-for="(st, i) in manualState.left.statuses" :key="i" class="status-chip">{{ st }}</span>
          </div>
        </div>

        <div class="vs-mid">
          <div class="turn-badge">第 {{ manualState.turn }} 回合</div>
          <div class="vs-label">VS</div>
          <div v-if="manualState.finished" class="winner-banner">
            胜者: {{ manualState.winnerName }}
          </div>
        </div>

        <div class="fighter-box" :class="{ hit: manualLatestTurn?.actorSide === 'left' }">
          <img class="pixel-img fighter-img flip" :src="`data:image/png;base64,${manualState.right.spriteB64}`" alt="right" />
          <div class="fname" :style="{ color: AXIS_META[manualState.right.axis].color }">{{ manualState.right.name }}</div>
          <div class="hp-bar">
            <div
              class="hp-fill enemy"
              :style="{ width: `${Math.round((manualState.right.hp / Math.max(1, manualState.right.maxHp)) * 100)}%` }"
            ></div>
          </div>
          <div class="hp-txt">
            HP {{ manualState.right.hp }}/{{ manualState.right.maxHp }}
            <span v-if="manualState.right.shield > 0" class="shield">🛡{{ manualState.right.shield }}</span>
          </div>
          <div v-if="manualState.right.statuses.length > 0" class="status-row">
            <span v-for="(st, i) in manualState.right.statuses" :key="i" class="status-chip enemy">{{ st }}</span>
          </div>
        </div>
      </div>

      <div v-if="manualState && !manualState.finished" class="manual-cmd-box">
        <div class="cmd-head">
          <span>选择本回合出招</span>
          <button
            class="auto-finish-btn"
            :disabled="manualBusy && !autoFinishing"
            @click="autoFinishing ? (autoFinishing = false) : finishByAuto()"
          >
            {{ autoFinishing ? '⏹ 暂停托管' : '🤖 托管打完' }}
          </button>
        </div>
        <div class="cmd-grid">
          <button
            class="cmd-btn basic"
            :disabled="manualBusy || autoFinishing"
            @click="runManualAction({ type: 'basic' })"
          >
            <div class="cmd-name">⚡ 比特冲击</div>
            <div class="cmd-sub">基础普攻 · 无冷却</div>
          </button>

          <button
            v-for="sk in manualState.left.skills"
            :key="sk.id"
            class="cmd-btn skill"
            :style="{ borderColor: sk.usable ? AXIS_META[sk.axis].color : '#2a374f' }"
            :disabled="!sk.usable || manualBusy || autoFinishing"
            :title="sk.description"
            @click="runManualAction({ type: 'skill', skillIndex: sk.index })"
          >
            <div class="cmd-name" :style="{ color: sk.usable ? AXIS_META[sk.axis].color : '#64748b' }">
              【{{ sk.name }}】
            </div>
            <div class="cmd-sub">
              {{ sk.remainingCd > 0 ? `冷却中 (${sk.remainingCd}回合)` : sk.usable ? `就绪 · CD ${sk.cooldown}` : '被控/封技中' }}
            </div>
          </button>
        </div>
      </div>

      <div class="battle-log scroll-thin">
        <div v-if="!manualState" class="empty-tip">
          已切换至「手动选技能」模式，点击「开始手操」即可逐回合亲自施放装配的最多 4 个技能。
        </div>
        <div v-else-if="manualState.logs.length === 0" class="empty-tip">
          对战已就绪，请点击上方按钮选择第一回合动作！
        </div>
        <div v-for="(t, i) in reversedManualLogs" :key="i" class="log-line">
          <span class="turn-tag">T{{ t.turn }}</span>
          <span :style="{ color: t.actorSide === 'left' ? '#4ade80' : '#f472b6' }">{{ t.summary }}</span>
        </div>
      </div>
    </template>
    </template>
  </div>
</template>

<style scoped>
.arena-wrap {
  display: flex;
  flex-direction: column;
  gap: 8px;
  height: 100%;
}

.mode-bar {
  display: flex;
  align-items: center;
  gap: 6px;
}

.mode-pill {
  background: #101724;
  color: #94a3b8;
  border: 1px solid #2b3c57;
  border-radius: 4px;
  padding: 4px 10px;
  font-size: 11px;
  cursor: pointer;
  font-family: inherit;
}

.mode-pill.active {
  background: #152b44;
  color: #e2e8f0;
  border-color: var(--accent-cyan);
  font-weight: 700;
}

.mode-hint {
  font-size: 10px;
  color: #64748b;
  margin-left: 4px;
}

.arena-controls {
  display: grid;
  grid-template-columns: 1fr 1fr auto;
  gap: 8px;
  align-items: end;
}

.select-col {
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.select-col label {
  font-size: 10px;
  color: var(--text-dim);
}

.select-col select {
  background: #0d1320;
  color: #e2e8f0;
  border: 1px solid #2e405e;
  border-radius: 4px;
  padding: 5px 6px;
  font-size: 11px;
  font-family: inherit;
}

.err-banner {
  background: #3b1d14;
  border: 1px solid #f59e0b;
  color: #fde68a;
  padding: 4px 8px;
  border-radius: 4px;
  font-size: 11px;
}

.arena-stage {
  display: grid;
  grid-template-columns: 1fr 82px 1fr;
  gap: 8px;
  align-items: center;
  background: #0b111c;
  border: 1px solid var(--border-pixel);
  border-radius: 6px;
  padding: 8px;
}

.fighter-box {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 3px;
  padding: 4px;
  border-radius: 4px;
  transition: transform 0.12s ease;
}

.fighter-box.hit {
  transform: translateX(3px);
}

.fighter-img {
  width: 78px;
  height: 78px;
}

.fighter-img.flip {
  transform: scaleX(-1);
}

.fname {
  font-size: 11px;
  font-weight: 700;
}

.hp-bar {
  width: 100%;
  height: 8px;
  background: #172033;
  border: 1px solid #324666;
  border-radius: 2px;
  overflow: hidden;
}

.hp-fill {
  height: 100%;
  background: #4ade80;
  transition: width 0.25s ease;
}

.hp-fill.enemy {
  background: #f472b6;
}

.hp-txt {
  font-size: 10px;
  color: #cbd5e1;
}

.shield {
  color: #38bdf8;
  margin-left: 4px;
}

.status-row {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 3px;
  margin-top: 2px;
}

.status-chip {
  font-size: 9px;
  padding: 1px 4px;
  border-radius: 3px;
  background: #1e293b;
  border: 1px solid #f59e0b;
  color: #fde68a;
}

.status-chip.enemy {
  border-color: #f43f5e;
  color: #fecdd3;
}

.vs-mid {
  text-align: center;
}

.turn-badge {
  font-size: 10px;
  color: #38bdf8;
  margin-bottom: 2px;
}

.vs-label {
  font-size: 18px;
  font-weight: 900;
  color: var(--accent-amber);
}

.winner-banner {
  margin-top: 6px;
  font-size: 10px;
  color: #4ade80;
  font-weight: 700;
}

.manual-cmd-box {
  background: var(--bg-panel);
  border: 1px solid #2b3c57;
  border-radius: 6px;
  padding: 6px 8px;
}

.cmd-head {
  display: flex;
  justify-content: space-between;
  align-items: center;
  font-size: 10px;
  color: var(--accent-cyan);
  margin-bottom: 5px;
}

.auto-finish-btn {
  background: #172031;
  color: #cbd5e1;
  border: 1px solid #354766;
  border-radius: 3px;
  padding: 2px 7px;
  font-size: 10px;
  cursor: pointer;
  font-family: inherit;
}

.auto-finish-btn:hover:not(:disabled) {
  border-color: #4ade80;
  color: #86efac;
}

.cmd-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(120px, 1fr));
  gap: 6px;
}

.cmd-btn {
  background: #0d1422;
  color: #e2e8f0;
  border: 1px solid #334666;
  border-radius: 4px;
  padding: 6px 7px;
  text-align: left;
  cursor: pointer;
  font-family: inherit;
  transition: transform 0.08s ease, background 0.12s ease;
}

.cmd-btn:hover:not(:disabled) {
  background: #17253b;
  transform: translateY(-1px);
}

.cmd-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.cmd-btn.basic {
  border-color: #64748b;
}

.cmd-name {
  font-size: 11px;
  font-weight: 700;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.cmd-sub {
  font-size: 9px;
  color: #94a3b8;
  margin-top: 2px;
}

.battle-log {
  flex: 1;
  min-height: 86px;
  background: var(--bg-panel);
  border: 1px solid var(--border-pixel);
  border-radius: 6px;
  padding: 8px;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.log-line {
  font-size: 11px;
  line-height: 1.4;
}

.turn-tag {
  display: inline-block;
  width: 28px;
  color: #64748b;
}

.empty-tip {
  color: #64748b;
  font-size: 11px;
  padding: 16px 8px;
  text-align: center;
}
</style>
