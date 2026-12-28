<script setup lang="ts">
import { computed } from "vue";
import LiveMountHost from "./LiveMountHost.vue";
import { liveStageBadge, liveStageWidgets } from "../utils/liveBrainRuntime";
import { ActiveState, AXIS_META, formatDataKB, getDominantAxis, MonsterNode, POLARITY_TITLES, STAGE_NAMES } from "../types";

const props = defineProps<{
  node: MonsterNode;
  active: ActiveState;
  speech: string;
  evolving: boolean;
  eatingPulse: boolean;
  energyPopup: string;
  draggingOver: boolean;
}>();

const emit = defineEmits<{
  (e: "evolve"): void;
}>();

const domAxis = computed(() => getDominantAxis(props.node.ecology));
const pendingAxis = computed(() => getDominantAxis(props.active.pendingEcology));
const axisInfo = computed(() => AXIS_META[domAxis.value]);
const rawEnergyPct = computed(() =>
  Math.min(200, Math.round((props.active.energy / Math.max(1, props.active.energyRequired)) * 100))
);
const energyPct = computed(() => Math.min(100, rawEnergyPct.value));
const isOverCondensed = computed(() => props.node.stage < 5 && rawEnergyPct.value > 100);
const canEvolve = computed(
  () => props.node.stage < 5 && props.active.energy >= props.active.energyRequired && !props.evolving
);


</script>

<template>
  <div class="stage-wrap">
    <div
      class="lcd-screen"
      :class="{ drag: draggingOver, evolving: evolving }"
    >
      <div class="lcd-scanlines"></div>

      <div class="lcd-top">
        <span class="badge stage">S{{ node.stage }} {{ STAGE_NAMES[node.stage] }}</span>
        <span class="badge axis" :style="{ borderColor: axisInfo.color, color: axisInfo.color }">
          {{ domAxis }}·{{ axisInfo.label }}
        </span>
      </div>

      <div class="sprite-zone">
        <img
          class="pixel-img sprite"
          :class="{ munch: eatingPulse, morph: evolving }"
          :src="`data:image/png;base64,${node.spriteB64}`"
          alt="BitMon"
        />
        <div v-if="energyPopup" class="popup-float">{{ energyPopup }}</div>
        <div v-if="draggingOver" class="drop-overlay">
          <span>松手投喂文件 / 文件夹</span>
        </div>
        <div v-if="evolving" class="evolve-overlay">
          <span>DATA RECOMBINING...</span>
        </div>
      </div>

      <div class="lcd-bottom">
        <div class="species-row">
          <strong class="species-name">{{ node.speciesName }}</strong>
          <span class="mode-tag">{{ node.genMode === "procedural" ? "PROC" : node.genMode.toUpperCase() }}</span>
        </div>
        <div class="speech-box">{{ speech }}</div>
      </div>
    </div>

    <div v-if="active.battleDebuff" class="debuff-strip" :title="active.battleDebuff.description">
      <strong>{{ active.battleDebuff.label }}</strong>
      <span>还需喂 {{ active.battleDebuff.remainingFixes }} 个新文件修复</span>
    </div>

    <div v-if="liveStageBadge" class="live-badge-strip">{{ liveStageBadge }}</div>
    <div v-for="(w, idx) in liveStageWidgets" :key="idx" class="live-stage-widget">
      <LiveMountHost :renderer="w" :host-key="`sw_${idx}`" />
    </div>

    <div class="energy-bar-block">
      <div class="energy-meta">
        <span>🍖 饱食度 {{ active.satiety ?? 80 }}%</span>
        <span v-if="node.polarityMode" style="color: #facc15; font-weight: 700;">
          ★ {{ POLARITY_TITLES[node.polarityMode] }}
        </span>
        <span v-else :style="{ color: AXIS_META[pendingAxis].color }">
          倾向: {{ pendingAxis }}
        </span>
      </div>
      <div class="pixel-progress slim">
        <div
          class="pixel-progress-fill"
          :style="{
            width: `${Math.min(100, active.satiety ?? 80)}%`,
            background: (active.satiety ?? 80) < 35 ? '#f87171' : '#f4c454',
          }"
        ></div>
      </div>
      <div class="energy-meta">
        <span>
          {{ node.stage >= 5 ? `∞ 究极浓缩 ${formatDataKB(active.energy)}` : `⚡ 浓缩 ${formatDataKB(active.energy)} / ${formatDataKB(active.energyRequired)}` }}
        </span>
        <span :style="{ color: isOverCondensed ? '#facc15' : undefined, fontWeight: isOverCondensed ? 700 : 400 }">
          {{ node.stage >= 5 ? "无限突破" : isOverCondensed ? `✨ 过饱和 ${rawEnergyPct}%` : `${energyPct}%` }}
        </span>
      </div>
      <div class="pixel-progress">
        <div
          class="pixel-progress-fill"
          :style="{
            width: `${node.stage >= 5 ? 100 : energyPct}%`,
            background: isOverCondensed ? '#facc15' : canEvolve ? '#4ade80' : AXIS_META[pendingAxis].color,
          }"
        ></div>
      </div>
    </div>

    <div class="quick-stats">
      <div><span>HP</span><b>{{ node.stats.hp }}</b></div>
      <div><span>ATK</span><b>{{ node.stats.atk }}</b></div>
      <div><span>DEF</span><b>{{ node.stats.def }}</b></div>
      <div><span>SPD</span><b>{{ node.stats.spd }}</b></div>
    </div>

    <div class="stage-actions">
      <button
        class="retro-btn primary evolve-btn"
        :disabled="!canEvolve"
        @click="emit('evolve')"
      >
        {{ evolving ? "重组中..." : node.stage >= 5 ? "∞ 究极体无限浓缩（继续拖目录突破）" : isOverCondensed ? `★ 超量进化 (${rawEnergyPct}% 永久强化)` : canEvolve ? "★ 触发进化（可继续喂至200%过饱和）" : "拖入文件 / 整个目录浓缩充能" }}
      </button>
    </div>
  </div>
</template>

<style scoped>
.stage-wrap {
  display: flex;
  flex-direction: column;
  gap: 8px;
  width: 308px;
  flex-shrink: 0;
}

.lcd-screen {
  position: relative;
  background: radial-gradient(circle at 50% 42%, #132630 0%, #091117 80%);
  border: 3px solid #2b3c57;
  border-radius: 8px;
  padding: 8px;
  box-shadow: inset 0 0 18px rgba(0, 0, 0, 0.85);
  overflow: hidden;
  transition: border-color 0.15s ease;
}

.lcd-screen.drag {
  border-color: var(--accent-green);
  box-shadow: inset 0 0 24px rgba(74, 222, 128, 0.35);
}

.lcd-scanlines {
  pointer-events: none;
  position: absolute;
  inset: 0;
  background: repeating-linear-gradient(
    to bottom,
    rgba(255, 255, 255, 0.025) 0px,
    rgba(255, 255, 255, 0.025) 1px,
    transparent 1px,
    transparent 3px
  );
}

.lcd-top {
  display: flex;
  justify-content: space-between;
  align-items: center;
  position: relative;
  z-index: 2;
}

.badge {
  font-size: 10px;
  padding: 2px 6px;
  border-radius: 3px;
  border: 1px solid #354b6e;
  background: rgba(11, 20, 26, 0.85);
}

.badge.stage {
  color: #cbd5e1;
}

.sprite-zone {
  position: relative;
  height: 206px;
  display: flex;
  align-items: center;
  justify-content: center;
}

.sprite {
  width: 192px;
  height: 192px;
  animation: idle-bob 1.8s steps(2, end) infinite;
  filter: drop-shadow(0 6px 8px rgba(0, 0, 0, 0.55));
}

.sprite.munch {
  animation: munch-pop 0.35s ease;
}

.sprite.morph {
  animation: evolve-glitch 0.45s linear infinite;
}

@keyframes idle-bob {
  0%, 100% { transform: translateY(0px); }
  50% { transform: translateY(-4px); }
}

@keyframes munch-pop {
  0% { transform: scale(1); }
  45% { transform: scale(1.16, 0.88); }
  100% { transform: scale(1); }
}

@keyframes evolve-glitch {
  0% { filter: brightness(1.8) hue-rotate(0deg); transform: scale(1.05); }
  50% { filter: brightness(2.6) hue-rotate(120deg); transform: scale(0.92) skewX(6deg); }
  100% { filter: brightness(1.8) hue-rotate(240deg); transform: scale(1.05); }
}

.popup-float {
  position: absolute;
  top: 14px;
  right: 18px;
  color: #4ade80;
  font-weight: 700;
  font-size: 13px;
  text-shadow: 0 1px 4px #000;
  animation: float-up 0.9s ease forwards;
}

@keyframes float-up {
  0% { opacity: 1; transform: translateY(0); }
  100% { opacity: 0; transform: translateY(-22px); }
}

.drop-overlay, .evolve-overlay {
  pointer-events: none;
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(9, 17, 23, 0.82);
  border: 2px dashed var(--accent-green);
  border-radius: 6px;
  color: var(--accent-green);
  font-weight: 700;
  letter-spacing: 1px;
  z-index: 4;
}

.evolve-overlay {
  border-color: var(--accent-cyan);
  color: var(--accent-cyan);
}

.lcd-bottom {
  position: relative;
  z-index: 2;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.species-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
}

.species-name {
  font-size: 13px;
  color: #f8fafc;
}

.mode-tag {
  font-size: 9px;
  padding: 1px 5px;
  border-radius: 3px;
  background: #1e293b;
  color: #94a3b8;
}

.speech-box {
  background: rgba(18, 30, 42, 0.9);
  border: 1px solid #263850;
  border-radius: 4px;
  padding: 5px 7px;
  min-height: 36px;
  max-height: 54px;
  overflow-y: auto;
  word-break: break-word;
  line-height: 1.38;
  color: #cbd5e1;
  font-size: 11px;
}

.debuff-strip {
  display: flex;
  justify-content: space-between;
  align-items: center;
  background: #331e0e;
  border: 1px solid #f59e0b;
  color: #fde68a;
  border-radius: 5px;
  padding: 4px 7px;
  font-size: 10px;
}

.live-badge-strip { background: #10263a; border: 1px solid #38bdf8; color: #bae6fd; border-radius: 4px; padding: 3px 7px; font-size: 10px; text-align: center; }
.live-stage-widget { background: #0d1524; border: 1px solid #26354d; border-radius: 5px; padding: 5px; }

.energy-bar-block {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.energy-meta {
  display: flex;
  justify-content: space-between;
  font-size: 11px;
  color: var(--text-dim);
}

.pixel-progress.slim { height: 6px; }

.pixel-progress {
  height: 10px;
  background: #0a0f18;
  border: 2px solid #2b3c57;
  border-radius: 3px;
  overflow: hidden;
}

.pixel-progress-fill {
  height: 100%;
  transition: width 0.25s ease;
}

.quick-stats {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 5px;
}

.quick-stats > div {
  background: #101724;
  border: 1px solid #26344d;
  border-radius: 4px;
  padding: 4px;
  text-align: center;
}

.quick-stats span {
  display: block;
  font-size: 9px;
  color: var(--text-dim);
}

.quick-stats b {
  font-size: 12px;
  color: #f1f5f9;
}

.stage-actions {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 6px;
}

.evolve-btn {
  grid-column: 1 / -1;
}
</style>
