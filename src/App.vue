<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import PixelStage from "./components/PixelStage.vue";
import GeneRadar from "./components/GeneRadar.vue";
import EvolutionGraph from "./components/EvolutionGraph.vue";
import ArenaPanel from "./components/ArenaPanel.vue";
import AiSettings from "./components/AiSettings.vue";
import AssistantPanel from "./components/AssistantPanel.vue";
import LiveBrainPanel from "./components/LiveBrainPanel.vue";
import LiveMountHost from "./components/LiveMountHost.vue";
import {
  emitLiveBrainEvent,
  liveCustomTabs,
  livePetOverlays,
  liveRingActions,
  liveRootTakeover,
  releaseRootTakeover,
  liveRuntimeError,
  mountLiveBrainWithSelfHeal,
  unmountLiveBrain,
} from "./utils/liveBrainRuntime";
import { AiConfig, AXIS_META, formatDataKB, GameSnapshot, getDominantAxis, LiveBrainBundle, P2pSettlementResponse, POLARITY_TITLES, STAGE_NAMES } from "./types";

type WindowMode = "pet" | "ring" | "panel";

const snapshot = ref<GameSnapshot | null>(null);
const mode = ref<WindowMode>("pet");
const pinned = ref(true);
const activeTab = ref<string>("gene");
const brainBundle = ref<LiveBrainBundle | null>(null);
const brainBusy = ref(false);
const brainStatus = ref("");
const availableUpdateVer = ref<string>("");

const speech = ref("把电脑里的文件或文件夹直接拖到我身上喂我吧！");
const bubbleVisible = ref(false);
const evolving = ref(false);
const eatingPulse = ref(false);
const energyPopup = ref("");
const toast = ref("");
const draggingOver = ref(false);

let dragDepth = 0;
let bubbleTimer: number | null = null;
let lifeTimer: number | null = null;
let unsubBrainProgress: (() => void) | null = null;

let pointerDown = false;
let pointerDragged = false;
let startScreenX = 0;
let startScreenY = 0;
let startWinX = 0;
let startWinY = 0;

const domAxis = computed(() =>
  snapshot.value ? getDominantAxis(snapshot.value.currentNode.ecology) : "SYS"
);
const energyPct = computed(() => {
  if (!snapshot.value) return 0;
  const { energy, energyRequired } = snapshot.value.active;
  return Math.min(100, Math.round((energy / Math.max(1, energyRequired)) * 100));
});
const canEvolve = computed(() => {
  if (!snapshot.value || evolving.value) return false;
  return (
    snapshot.value.currentNode.stage < 5 &&
    snapshot.value.active.energy >= snapshot.value.active.energyRequired
  );
});

function showBubble(msg: string, ms = 3600) {
  speech.value = msg;
  bubbleVisible.value = true;
  if (bubbleTimer !== null) clearTimeout(bubbleTimer);
  bubbleTimer = window.setTimeout(() => {
    bubbleVisible.value = false;
    bubbleTimer = null;
  }, ms);
}

function showToast(msg: string) {
  toast.value = msg;
  showBubble(msg, 4200);
  setTimeout(() => {
    if (toast.value === msg) toast.value = "";
  }, 4200);
}

async function setMode(next: WindowMode) {
  mode.value = next;
  await window.bitmonApi.setWindowMode(next);
}

async function refresh() {
  const res = await window.bitmonApi.tickLife();
  snapshot.value = res.snapshot;
  if (res.autoFeed) {
    triggerEatFeedback(res.autoFeed.digest.reactionLine, res.autoFeed.energyGain, false);
    if (res.autoFeed.learnedSkill) {
      showToast(`✨ 自主觅食领悟新技能：【${res.autoFeed.learnedSkill.name}】！`);
    }
  }
}

const liveHostBindings = {
  getSnapshot: () => snapshot.value,
  speak: (msg: string, ms = 3600) => showBubble(msg, ms),
  toast: (msg: string) => showToast(msg),
  evolve: () => handleEvolve(),
  switchMonster: (nodeId: string) => handleDevolve(nodeId),
  spawnNewEgg: () => handleNewEgg(),
  setWindowMode: (m: WindowMode) => setMode(m),
  openBrainPanel: () => { activeTab.value = "brain"; },
};

const activeLiveTab = computed(() =>
  liveCustomTabs.value.find((t) => t.id === activeTab.value) || null
);

async function bootLiveBrain(bundleInput?: LiveBrainBundle, allowRepair = false) {
  try {
    const b = bundleInput || (await window.bitmonApi.getLiveBrain());
    if (b.autoRolledBackFrom !== null && b.autoRolledBackFrom !== undefined) {
      showToast(`⚠️ 活体世代 Gen-${b.autoRolledBackFrom} 上次启动异常，已自动无损回滚至安全版本！`);
    }
    const res = await mountLiveBrainWithSelfHeal(b, liveHostBindings, {
      allowAiRepair: allowRepair && Boolean(snapshot.value?.aiConfig.enabled),
      onRepairStatus: (msg) => {
        brainStatus.value = msg;
      },
    });
    brainBundle.value = res.bundle;
    if (res.repaired) {
      brainStatus.value = `✅ AI 自愈成功！已热重载为 Gen-${res.bundle.manifest.currentGen}`;
      showToast(brainStatus.value);
    } else if (res.rolledBack) {
      brainStatus.value = `⚠️ 活体代码存在错误，已自动回滚至 Gen-${res.bundle.manifest.currentGen}`;
      showToast(brainStatus.value);
    } else {
      brainStatus.value = "";
    }
  } catch (err: any) {
    brainStatus.value = `活体内核加载失败: ${err?.message || err}`;
  }
}

async function handleEvolveLiveBrain(directive: string) {
  if (brainBusy.value) return;
  brainBusy.value = true;
  brainStatus.value = "🧬 AI 正在读取当前活体源码与喂食数据，自主设计并编写新一代功能…";
  try {
    const nextBundle = await window.bitmonApi.evolveLiveBrain(directive || undefined);
    await bootLiveBrain(nextBundle, true);
    const curGen = brainBundle.value?.manifest.generations.find(
      (g) => g.gen === brainBundle.value?.manifest.currentGen
    );
    if (curGen) {
      showBubble(`🧬 软件本体自主进化至 Gen-${curGen.gen}【${curGen.title}】！`, 5500);
      if (liveCustomTabs.value.length > 0) {
        activeTab.value = liveCustomTabs.value[liveCustomTabs.value.length - 1].id;
      }
    }
  } catch (err: any) {
    brainStatus.value = `❌ 自主进化失败：${err?.message || err}`;
    showToast(brainStatus.value);
  } finally {
    brainBusy.value = false;
  }
}

async function handleCancelLiveBrain() {
  try {
    await window.bitmonApi.cancelLiveBrain();
    brainStatus.value = "⏹ 正在取消本次自主进化…";
  } catch { /* ignore */ }
}

async function handleRepairLiveBrain() {
  if (brainBusy.value || !brainBundle.value) return;
  brainBusy.value = true;
  brainStatus.value = "🔧 AI 正在分析报错并自愈修复活体代码…";
  try {
    const fixed = await window.bitmonApi.repairLiveBrain(
      brainBundle.value.files,
      liveRuntimeError.value || "请优化并修复当前活体模块异常"
    );
    await bootLiveBrain(fixed, true);
  } catch (err: any) {
    brainStatus.value = `❌ AI 自愈失败：${err?.message || err}`;
  } finally {
    brainBusy.value = false;
  }
}

async function handleRollbackLiveBrain(targetGen: number) {
  if (brainBusy.value) return;
  brainBusy.value = true;
  try {
    const rolled = await window.bitmonApi.rollbackLiveBrain(targetGen);
    await bootLiveBrain(rolled, false);
    if (activeTab.value.startsWith("live:") && !liveCustomTabs.value.some((t) => t.id === activeTab.value)) {
      activeTab.value = "brain";
    }
    showToast(`⏪ 软件已无损回溯至 Gen-${targetGen}`);
  } catch (err: any) {
    showToast(err?.message || String(err));
  } finally {
    brainBusy.value = false;
  }
}

async function handleToggleBrainAuto(enabled: boolean) {
  const m = await window.bitmonApi.setLiveBrainAutoEvolve(enabled);
  if (brainBundle.value) {
    brainBundle.value = { ...brainBundle.value, manifest: m };
  }
}

async function handleChangeBrainStyle(style: "incremental" | "radical") {
  const m = await window.bitmonApi.setLiveBrainStyle(style);
  if (brainBundle.value) {
    brainBundle.value = { ...brainBundle.value, manifest: m };
  }
}

async function handleToggleBrainUnrestricted(enabled: boolean) {
  const m = await window.bitmonApi.setLiveBrainUnrestricted(enabled);
  if (brainBundle.value) {
    brainBundle.value = { ...brainBundle.value, manifest: m };
  }
}

function exitRootTakeover() {
  releaseRootTakeover();
  activeTab.value = "brain";
}

async function handleSaveBrainManual(files: Record<string, string>) {
  if (brainBusy.value) return;
  brainBusy.value = true;
  try {
    const next = await window.bitmonApi.saveLiveBrainManual("手动热改写版本", "用户手动编辑并热重载活体源码", files);
    await bootLiveBrain(next, false);
    showToast("🔥 活体代码已热重载生效！");
  } catch (err: any) {
    showToast(`保存失败：${err?.message || err}`);
  } finally {
    brainBusy.value = false;
  }
}

async function handleToggleAutoForage(enabled: boolean) {
  snapshot.value = await window.bitmonApi.setAutoForage(enabled);
}

async function handleEquipSkills(nodeId: string, skillIds: string[]) {
  try {
    snapshot.value = await window.bitmonApi.equipNodeSkills(nodeId, skillIds);
  } catch (err: any) {
    showToast(err?.message || String(err));
  }
}

function handleP2pSettled(res: P2pSettlementResponse) {
  snapshot.value = res.snapshot;
  showToast(res.summary);
  emitLiveBrainEvent("battle", res);
}

function triggerEatFeedback(reaction: string, gain: number, repeated: boolean) {
  showBubble(reaction, 3800);
  if (repeated || gain <= 0) {
    toast.value = "该文件此前已吞噬过，重复投喂无效！";
    setTimeout(() => (toast.value = ""), 3600);
    return;
  }
  eatingPulse.value = false;
  requestAnimationFrame(() => {
    eatingPulse.value = true;
    setTimeout(() => (eatingPulse.value = false), 380);
  });
  energyPopup.value = `+${formatDataKB(gain)}`;
  setTimeout(() => (energyPopup.value = ""), 920);
}

async function handleDropFiles(files: File[]) {
  for (const file of files.slice(0, 8)) {
    try {
      const localPath = window.bitmonApi.getPathForFile(file);
      let res;
      if (localPath) {
        res = await window.bitmonApi.feedFilePath(localPath);
      } else {
        const slice = file.slice(0, 131_072);
        const buf = new Uint8Array(await slice.arrayBuffer());
        let bin = "";
        for (let i = 0; i < buf.length; i++) bin += String.fromCharCode(buf[i]);
        res = await window.bitmonApi.feedFileBytes(file.name, btoa(bin), file.size);
      }
      snapshot.value = res.snapshot;
      triggerEatFeedback(res.digest.reactionLine, res.energyGain, res.repeated);
      emitLiveBrainEvent("feed", res);
      if (res.learnedSkill) {
        showToast(`✨ 数据领悟新技能：【${res.learnedSkill.name}】！`);
      }
    } catch (err: any) {
      showToast(`投喂失败：${err?.message || err}`);
    }
  }
}

async function handleEvolve() {
  evolving.value = true;
  showBubble("数据流剧烈共振中…正在重组像素形态！", 8000);
  try {
    const res = await window.bitmonApi.triggerEvolution();
    snapshot.value = res.snapshot;
    const out = res.newNode.evolutionOutcome || "normal";
    const evMsg: Record<string, string> = {
      failed: `糟糕！编译翻车，失败进化为【${res.newNode.speciesName}】…（传说下次极易奇迹逆袭！）`,
      glitch: `⚡ 数据位错乱！异常演化为【${res.newNode.speciesName}】！`,
      shiny: `✨ 稀有色违觉醒！闪耀演化为【${res.newNode.speciesName}】！`,
      overclock: `🔥 超频暗黑暴走！演化为【${res.newNode.speciesName}】！`,
      ancient: `🏛 远古磁盘记忆苏醒！演化为【${res.newNode.speciesName}】！`,
      miracle: `🌟 奇迹黄金进化！突破上限觉醒【${res.newNode.speciesName}】！`,
      chimera: `🧬 隐性基因嵌合异变！演化为【${res.newNode.speciesName}】！`,
    };
    const badges = res.newNode.rareBadges || [];
    if (badges.length >= 2) {
      showBubble(`🌟✨ 稀有血脉二次升华！叠加觉醒双传说形态【${res.newNode.speciesName}】！`, 6000);
    } else {
      showBubble(evMsg[out] || `进化完成！演化为【${res.newNode.speciesName}】！`, 5500);
    }
    if (res.notice) showToast(res.notice);
    await bootLiveBrain();
    emitLiveBrainEvent("evolve", res);
    if (brainBundle.value?.manifest.autoEvolveOnMonsterEvolve && snapshot.value?.aiConfig.enabled) {
      void handleEvolveLiveBrain("");
    }
  } catch (err: any) {
    showToast(err?.message || String(err));
  } finally {
    evolving.value = false;
  }
}

async function handleDevolve(targetId: string) {
  try {
    snapshot.value = await window.bitmonApi.devolveToNode(targetId);
    await bootLiveBrain();
    if (activeTab.value.startsWith("live:") && !liveCustomTabs.value.some((t) => t.id === activeTab.value)) {
      activeTab.value = "gene";
    }
    showBubble(`已切换至【${snapshot.value.currentNode.speciesName}】（已切换为该怪兽专属活体内核）！`, 4200);
  } catch (err: any) {
    showToast(err?.message || String(err));
  }
}

async function handleReskin(nodeId: string) {
  evolving.value = true;
  try {
    const res = await window.bitmonApi.reskinNodeWithAi(nodeId);
    snapshot.value = res.snapshot;
    showBubble(`外观重塑完毕：【${res.newNode.speciesName}】！`, 4500);
    if (res.notice) showToast(res.notice);
  } catch (err: any) {
    showToast(err?.message || String(err));
  } finally {
    evolving.value = false;
  }
}

async function handleNewEgg() {
  snapshot.value = await window.bitmonApi.spawnNewEgg();
  await bootLiveBrain();
  if (activeTab.value.startsWith("live:")) activeTab.value = "gene";
  showBubble("一颗新的原始比特蛋已就位（拥有全新的独立活体内核）！", 3500);
}

async function handleSaveAi(cfg: AiConfig) {
  snapshot.value = await window.bitmonApi.saveAiConfig(cfg);
}

async function togglePin() {
  pinned.value = !pinned.value;
  await window.bitmonApi.setPinned(pinned.value);
}

const minimizeWin = () => window.bitmonApi.minimize();
const closeWin = () => window.bitmonApi.close();

async function onPetMouseDown(ev: MouseEvent) {
  if (ev.button !== 0) return;
  pointerDown = true;
  pointerDragged = false;
  startScreenX = ev.screenX;
  startScreenY = ev.screenY;
  const pos = await window.bitmonApi.getWindowPos();
  startWinX = pos.x;
  startWinY = pos.y;
}

function onGlobalMouseMove(ev: MouseEvent) {
  if (!pointerDown) return;
  const dx = ev.screenX - startScreenX;
  const dy = ev.screenY - startScreenY;
  if (!pointerDragged && Math.hypot(dx, dy) >= 5) {
    pointerDragged = true;
  }
  if (pointerDragged) {
    window.bitmonApi.moveWindowTo(startWinX + dx, startWinY + dy);
  }
}

function onGlobalMouseUp() {
  if (!pointerDown) return;
  const wasClick = !pointerDragged;
  pointerDown = false;
  pointerDragged = false;
  if (wasClick) {
    if (mode.value === "pet") setMode("ring");
    else if (mode.value === "ring") setMode("pet");
  }
}

function onBackdropClick(ev: MouseEvent) {
  if (mode.value === "ring" && ev.target === ev.currentTarget) {
    setMode("pet");
  }
}

function onWinDragEnter(ev: DragEvent) {
  ev.preventDefault();
  dragDepth++;
  draggingOver.value = true;
}

function onWinDragOver(ev: DragEvent) {
  ev.preventDefault();
  if (ev.dataTransfer) ev.dataTransfer.dropEffect = "copy";
  draggingOver.value = true;
}

function onWinDragLeave(ev: DragEvent) {
  ev.preventDefault();
  dragDepth = Math.max(0, dragDepth - 1);
  if (dragDepth === 0) draggingOver.value = false;
}

function onWinDrop(ev: DragEvent) {
  ev.preventDefault();
  dragDepth = 0;
  draggingOver.value = false;
  const files = Array.from(ev.dataTransfer?.files || []);
  if (files.length > 0) {
    handleDropFiles(files);
  }
}

onMounted(async () => {
  unsubBrainProgress = window.bitmonApi.onLiveBrainProgress((msg) => { brainStatus.value = msg; });
  await refresh();
  await bootLiveBrain();
  window.bitmonApi.checkAppUpdate().then((u) => { if (u.hasUpdate) availableUpdateVer.value = u.latestVersion; }).catch(() => {});
  window.addEventListener("mousemove", onGlobalMouseMove);
  window.addEventListener("mouseup", onGlobalMouseUp);
  window.addEventListener("dragenter", onWinDragEnter);
  window.addEventListener("dragover", onWinDragOver);
  window.addEventListener("dragleave", onWinDragLeave);
  window.addEventListener("drop", onWinDrop);
  lifeTimer = window.setInterval(async () => {
    try {
      const res = await window.bitmonApi.tickLife();
      snapshot.value = res.snapshot;
      emitLiveBrainEvent("tick", res.snapshot);
      if (res.autoFeed) {
        triggerEatFeedback(res.autoFeed.digest.reactionLine, res.autoFeed.energyGain, false);
      }
    } catch {
      // ignore tick error
    }
  }, 60_000);
});

onBeforeUnmount(() => {
  window.removeEventListener("mousemove", onGlobalMouseMove);
  window.removeEventListener("mouseup", onGlobalMouseUp);
  window.removeEventListener("dragenter", onWinDragEnter);
  window.removeEventListener("dragover", onWinDragOver);
  window.removeEventListener("dragleave", onWinDragLeave);
  window.removeEventListener("drop", onWinDrop);
  if (lifeTimer !== null) clearInterval(lifeTimer);
  unsubBrainProgress?.();
  unmountLiveBrain();
});
</script>

<template>
  <div v-if="snapshot && mode !== 'panel'" class="pet-viewport" :class="mode" @click="onBackdropClick">
    <div v-if="mode === 'pet' && bubbleVisible" class="float-speech">
      {{ speech }}
    </div>

    <div v-if="mode === 'ring'" class="ring-header">
      <div class="ring-name">
        <span class="stage-dot" :style="{ background: AXIS_META[domAxis].color }"></span>
        <strong>{{ snapshot.currentNode.speciesName }}</strong>
        <span v-if="snapshot.currentNode.polarityMode" class="pol-mini">
          {{ POLARITY_TITLES[snapshot.currentNode.polarityMode] }}
        </span>
        <span class="ring-sub">S{{ snapshot.currentNode.stage }} {{ STAGE_NAMES[snapshot.currentNode.stage] }}</span>
      </div>
      <div v-if="snapshot.active.battleDebuff" class="ring-debuff">
        {{ snapshot.active.battleDebuff.label }} · 喂{{ snapshot.active.battleDebuff.remainingFixes }}个文件修复
      </div>
      <div class="ring-meta-row">
        <span>🍖 饱食 {{ snapshot.active.satiety ?? 80 }}%</span>
        <span>⚡ {{ snapshot.currentNode.stage >= 5 ? `无限 ${formatDataKB(snapshot.active.energy)}` : `${formatDataKB(snapshot.active.energy)}/${formatDataKB(snapshot.active.energyRequired)}` }}</span>
      </div>
      <div class="ring-bar">
        <div
          class="ring-bar-fill"
          :style="{ width: `${snapshot.currentNode.stage >= 5 ? 100 : energyPct}%`, background: canEvolve ? '#4ade80' : AXIS_META[domAxis].color }"
        ></div>
      </div>
    </div>

    <div class="pet-anchor" :class="{ dropGlow: draggingOver }">
      <div v-if="draggingOver" class="drop-ring">松手投喂</div>
      <div v-if="energyPopup" class="popup-data">{{ energyPopup }}</div>
      <div v-if="canEvolve && mode === 'pet'" class="ready-dot" title="能量已满，点击进化">★</div>

      <LiveMountHost
        v-for="(ov, idx) in livePetOverlays"
        :key="`ov_${idx}`"
        :renderer="ov"
        :host-key="`ov_${idx}`"
        overlay
      />
      <img
        class="pixel-img pet-sprite"
        :class="{ munch: eatingPulse, morph: evolving }"
        :src="`data:image/png;base64,${snapshot.currentNode.spriteB64}`"
        alt="BitMon"
        draggable="false"
        @mousedown.prevent="onPetMouseDown"
      />

      <template v-if="mode === 'ring'">
        <button
          class="orbit-btn pos-left"
          :class="{ glow: canEvolve }"
          :disabled="!canEvolve"
          @click.stop="handleEvolve"
        >
          {{ evolving ? "重组中" : snapshot.currentNode.stage >= 5 ? "∞ 究极体" : canEvolve ? "★ 进化!" : `充能 ${energyPct}%` }}
        </button>
        <button class="orbit-btn pos-right" @click.stop="setMode('panel')">
          📊 控制台
        </button>
        <div v-if="liveRingActions.length > 0" class="orbit-live-row">
          <button
            v-for="act in liveRingActions"
            :key="act.id"
            class="mini-pill live"
            @click.stop="act.onClick()"
          >
            {{ act.label }}
          </button>
        </div>
        <div class="orbit-bottom">
          <button class="mini-pill" :class="{ active: pinned }" @click.stop="togglePin">
            {{ pinned ? "📌 已置顶" : "📌 置顶" }}
          </button>
          <button class="mini-pill" @click.stop="setMode('pet')">收起</button>
          <button class="mini-pill danger" @click.stop="closeWin">退出</button>
        </div>
      </template>
    </div>
  </div>

  <div v-else-if="snapshot" class="panel-shell">
    <header class="titlebar">
      <div class="brand">
        <span class="dot"></span>
        <strong>BITMON</strong>
        <span class="ver">桌面控制台</span>
      </div>
      <div class="win-btns">
        <button v-if="availableUpdateVer" class="tbtn primary-pill" title="发现新版本，点击前往更新" @click="activeTab = 'ai'">⬆ 新版 v{{ availableUpdateVer }}</button>
        <button class="tbtn" title="软件更新 / 彻底卸载" @click="activeTab = 'ai'">⚙</button>
        <button class="tbtn" :class="{ active: pinned }" title="置顶窗口" @click="togglePin">📌</button>
        <button class="tbtn primary-pill" @click="setMode('pet')">回到纯桌宠 ◀</button>
        <button class="tbtn" title="最小化" @click="minimizeWin">_</button>
        <button class="tbtn close" title="关闭" @click="closeWin">×</button>
      </div>
    </header>

    <div v-if="toast" class="toast-bar">{{ toast }}</div>

    <div v-if="liveRootTakeover" class="root-takeover-wrap">
      <button class="takeover-escape" @click="exitRootTakeover">🧬 退出全接管 / 回滚控制台</button>
      <LiveMountHost :renderer="liveRootTakeover" :host-key="`root_${brainBundle?.manifest.currentGen ?? 0}`" />
    </div>
    <main v-else class="body expanded">
      <PixelStage
        :node="snapshot.currentNode"
        :active="snapshot.active"
        :speech="speech"
        :evolving="evolving"
        :eating-pulse="eatingPulse"
        :energy-popup="energyPopup"
        :dragging-over="draggingOver"
        @evolve="handleEvolve"
      />

      <section class="console-pane">
        <nav class="tabs">
          <button :class="{ on: activeTab === 'gene' }" @click="activeTab = 'gene'">基因与技能</button>
          <button :class="{ on: activeTab === 'graph' }" @click="activeTab = 'graph'">图谱({{ snapshot.nodes.length }})</button>
          <button :class="{ on: activeTab === 'arena' }" @click="activeTab = 'arena'">演武场</button>
          <button :class="{ on: activeTab === 'assist' }" @click="activeTab = 'assist'">🛠 助手</button>
          <button :class="{ on: activeTab === 'brain' }" @click="activeTab = 'brain'">🧬 活体(G{{ brainBundle?.manifest.currentGen ?? 0 }})</button>
          <button :class="{ on: activeTab === 'ai' }" @click="activeTab = 'ai'">
            设置/AI {{ snapshot.aiConfig.enabled ? "●" : "○" }}
          </button>
          <button
            v-for="lt in liveCustomTabs"
            :key="lt.id"
            class="live-tab-btn"
            :class="{ on: activeTab === lt.id }"
            @click="activeTab = lt.id"
          >
            ✨ {{ lt.label }}
          </button>
        </nav>

        <div class="tab-body">
          <GeneRadar
            v-if="activeTab === 'gene'"
            :node="snapshot.currentNode"
            :active="snapshot.active"
            :recent-feeds="snapshot.recentFeeds"
            @toggle-forage="handleToggleAutoForage"
            @equip-skills="handleEquipSkills"
          />
          <EvolutionGraph
            v-else-if="activeTab === 'graph'"
            :nodes="snapshot.nodes"
            :edges="snapshot.edges"
            :current-node-id="snapshot.currentNode.id"
            :ai-enabled="snapshot.aiConfig.enabled"
            :busy="evolving"
            @devolve="handleDevolve"
            @reskin="handleReskin"
            @new-egg="handleNewEgg"
          />
          <ArenaPanel
            v-else-if="activeTab === 'arena'"
            :nodes="snapshot.nodes"
            :bosses="snapshot.bosses"
            :current-node-id="snapshot.currentNode.id"
            :current-node="snapshot.currentNode"
            :active="snapshot.active"
            @p2p-settled="handleP2pSettled"
          />
          <AssistantPanel v-else-if="activeTab === 'assist'" />
          <LiveBrainPanel
            v-else-if="activeTab === 'brain'"
            :bundle="brainBundle"
            :ai-enabled="snapshot.aiConfig.enabled"
            :busy="brainBusy"
            :status-msg="brainStatus"
            :monster-name="snapshot.currentNode.speciesName"
            :monster-stage="snapshot.currentNode.stage"
            @evolve-brain="handleEvolveLiveBrain"
            @cancel-brain="handleCancelLiveBrain"
            @repair-brain="handleRepairLiveBrain"
            @rollback-brain="handleRollbackLiveBrain"
            @toggle-auto="handleToggleBrainAuto"
            @toggle-unrestricted="handleToggleBrainUnrestricted"
            @change-style="handleChangeBrainStyle"
            @save-manual="handleSaveBrainManual"
          />
          <LiveMountHost
            v-else-if="activeLiveTab"
            :renderer="activeLiveTab.render"
            :host-key="`${activeLiveTab.id}_${brainBundle?.manifest.currentGen ?? 0}`"
          />
          <AiSettings
            v-else
            :config="snapshot.aiConfig"
            @save="handleSaveAi"
          />
        </div>
      </section>
    </main>
  </div>
</template>

<style scoped>
.pet-viewport {
  position: relative;
  width: 100%;
  height: 100%;
  background: transparent;
  overflow: hidden;
}

.pet-anchor {
  position: absolute;
  width: 200px;
  height: 200px;
  display: flex;
  align-items: center;
  justify-content: center;
}

.pet-viewport.pet .pet-anchor {
  left: 16px;
  top: 44px;
}

.pet-viewport.ring .pet-anchor {
  left: 118px;
  top: 88px;
}

.pet-sprite {
  width: 192px;
  height: 192px;
  cursor: grab;
  animation: pet-bob 1.8s steps(2, end) infinite;
  filter: drop-shadow(0 6px 10px rgba(0, 0, 0, 0.55));
}

.pet-sprite:active {
  cursor: grabbing;
}

.pet-sprite.munch {
  animation: munch-pop 0.35s ease;
}

.pet-sprite.morph {
  animation: evolve-glitch 0.45s linear infinite;
}

@keyframes pet-bob {
  0%, 100% { transform: translateY(0); }
  50% { transform: translateY(-5px); }
}

@keyframes munch-pop {
  0% { transform: scale(1); }
  45% { transform: scale(1.18, 0.86); }
  100% { transform: scale(1); }
}

@keyframes evolve-glitch {
  0% { filter: brightness(1.8) hue-rotate(0deg); transform: scale(1.06); }
  50% { filter: brightness(2.6) hue-rotate(130deg); transform: scale(0.92) skewX(6deg); }
  100% { filter: brightness(1.8) hue-rotate(260deg); transform: scale(1.06); }
}

.pet-anchor.dropGlow::after {
  content: "";
  position: absolute;
  inset: 4px;
  border-radius: 50%;
  border: 2px dashed #4ade80;
  background: radial-gradient(circle, rgba(74, 222, 128, 0.22), transparent 72%);
  pointer-events: none;
}

.drop-ring {
  position: absolute;
  bottom: 2px;
  background: rgba(9, 17, 23, 0.92);
  border: 1px solid #4ade80;
  color: #4ade80;
  font-size: 11px;
  font-weight: 700;
  padding: 2px 8px;
  border-radius: 999px;
  pointer-events: none;
  z-index: 6;
}

.float-speech {
  position: absolute;
  top: 4px;
  left: 6px;
  right: 6px;
  background: rgba(13, 20, 32, 0.92);
  border: 1px solid #38bdf8;
  color: #e2e8f0;
  font-size: 10px;
  line-height: 1.35;
  padding: 4px 7px;
  border-radius: 6px;
  text-align: center;
  pointer-events: none;
  z-index: 8;
  box-shadow: 0 4px 12px rgba(0, 0, 0, 0.5);
}

.popup-data {
  position: absolute;
  top: -8px;
  right: 4px;
  color: #4ade80;
  font-weight: 900;
  font-size: 13px;
  text-shadow: 0 2px 5px #000;
  pointer-events: none;
  animation: pop-up 0.9s ease forwards;
  z-index: 9;
}

@keyframes pop-up {
  0% { opacity: 1; transform: translateY(0); }
  100% { opacity: 0; transform: translateY(-20px); }
}

.ready-dot {
  position: absolute;
  top: 4px;
  right: 12px;
  width: 22px;
  height: 22px;
  border-radius: 50%;
  background: #16a34a;
  color: #fef08a;
  font-size: 13px;
  display: flex;
  align-items: center;
  justify-content: center;
  box-shadow: 0 0 10px #4ade80;
  pointer-events: none;
  animation: pulse-star 1.2s ease infinite;
}

@keyframes pulse-star {
  0%, 100% { transform: scale(1); }
  50% { transform: scale(1.16); }
}

.ring-header {
  position: absolute;
  top: 10px;
  left: 50%;
  transform: translateX(-50%);
  width: 256px;
  background: rgba(13, 19, 31, 0.92);
  border: 1px solid #2e405e;
  border-radius: 8px;
  padding: 5px 9px;
  box-shadow: 0 6px 16px rgba(0, 0, 0, 0.55);
  animation: pop-in 0.14s ease;
}

.ring-name {
  display: flex;
  align-items: center;
  gap: 5px;
  font-size: 11px;
  margin-bottom: 4px;
}

.stage-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
}

.pol-mini {
  font-size: 9px;
  color: #facc15;
  border: 1px solid #facc15;
  border-radius: 3px;
  padding: 0 3px;
}

.ring-debuff { font-size: 9px; color: #fde68a; background: rgba(120, 53, 15, 0.72); border: 1px solid #f59e0b; border-radius: 3px; padding: 1px 5px; margin-bottom: 3px; }

.ring-meta-row {
  display: flex;
  justify-content: space-between;
  font-size: 9px;
  color: #94a3b8;
  margin-bottom: 3px;
}

.ring-sub {
  margin-left: auto;
  font-size: 10px;
  color: #94a3b8;
}

.ring-bar {
  height: 6px;
  background: #0a1019;
  border-radius: 3px;
  overflow: hidden;
}

.ring-bar-fill {
  height: 100%;
  transition: width 0.2s ease;
}

.orbit-btn {
  position: absolute;
  background: rgba(16, 24, 39, 0.94);
  color: #e2e8f0;
  border: 1.5px solid #38bdf8;
  border-radius: 999px;
  padding: 5px 11px;
  font-size: 11px;
  font-family: inherit;
  white-space: nowrap;
  cursor: pointer;
  box-shadow: 0 4px 12px rgba(0, 0, 0, 0.55);
  transition: transform 0.1s ease, background 0.15s ease;
  animation: pop-in 0.14s ease;
}

.orbit-btn:hover:not(:disabled) {
  background: #1f3250;
  transform: scale(1.06);
}

.orbit-btn:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}

.orbit-btn.glow {
  background: #14532d;
  border-color: #4ade80;
  color: #dcfce7;
  font-weight: 700;
  box-shadow: 0 0 12px rgba(74, 222, 128, 0.65);
}

.pos-left { left: -104px; top: 86px; }
.pos-right { right: -104px; top: 86px; }

.orbit-bottom {
  position: absolute;
  bottom: -44px;
  left: 50%;
  transform: translateX(-50%);
  display: flex;
  gap: 6px;
  animation: pop-in 0.14s ease;
}

.mini-pill {
  background: rgba(16, 24, 39, 0.92);
  color: #cbd5e1;
  border: 1px solid #354766;
  border-radius: 999px;
  padding: 3px 9px;
  font-size: 10px;
  font-family: inherit;
  white-space: nowrap;
  cursor: pointer;
}

.mini-pill.active {
  border-color: #4ade80;
  color: #86efac;
}

.mini-pill.danger:hover {
  background: #7f1d1d;
  border-color: #f87171;
  color: #fecaca;
}

@keyframes pop-in {
  0% { opacity: 0; transform: scale(0.85); }
  100% { opacity: 1; transform: scale(1); }
}

.panel-shell {
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100%;
  border: 2px solid #2b3c57;
  border-radius: 10px;
  overflow: hidden;
  background: rgba(18, 24, 37, 0.96);
}

.titlebar {
  height: 32px;
  background: #0d121d;
  border-bottom: 1px solid #233149;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0 10px;
  -webkit-app-region: drag;
  flex-shrink: 0;
}

.brand {
  display: flex;
  align-items: center;
  gap: 6px;
  letter-spacing: 1px;
}

.dot {
  width: 8px;
  height: 8px;
  border-radius: 2px;
  background: var(--accent-green);
  box-shadow: 0 0 6px var(--accent-green);
}

.ver {
  font-size: 10px;
  color: #64748b;
}

.win-btns {
  display: flex;
  gap: 4px;
  -webkit-app-region: no-drag;
}

.tbtn {
  background: #172031;
  color: #cbd5e1;
  border: 1px solid #2c3d59;
  border-radius: 3px;
  padding: 2px 8px;
  font-size: 11px;
  cursor: pointer;
}

.tbtn:hover {
  border-color: var(--accent-cyan);
}

.tbtn.active, .tbtn.primary-pill {
  background: #13312a;
  border-color: var(--accent-green);
  color: #86efac;
}

.tbtn.close:hover {
  background: #7f1d1d;
  border-color: #f87171;
}

.toast-bar {
  background: #3b1d14;
  border-bottom: 1px solid #f59e0b;
  color: #fde68a;
  padding: 4px 10px;
  font-size: 11px;
}

.root-takeover-wrap {
  position: relative;
  flex: 1;
  min-height: 0;
  overflow: hidden;
}
.takeover-escape {
  position: absolute;
  top: 8px;
  right: 10px;
  z-index: 30;
  background: rgba(15, 23, 42, 0.9);
  color: #fde68a;
  border: 1px solid #f59e0b;
  border-radius: 999px;
  padding: 3px 10px;
  font-size: 10px;
  cursor: pointer;
  font-family: inherit;
}

.body {
  flex: 1;
  display: flex;
  gap: 10px;
  padding: 10px;
  overflow: hidden;
}

.console-pane {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.tabs {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
}
.tabs button {
  flex: 1 1 auto;
  min-width: 72px;
}
.tabs button.live-tab-btn {
  border-color: #a855f7;
  color: #e9d5ff;
}
.orbit-live-row {
  position: absolute;
  bottom: -74px;
  left: 50%;
  transform: translateX(-50%);
  display: flex;
  gap: 5px;
}
.mini-pill.live {
  border-color: #a855f7;
  color: #e9d5ff;
}

.tabs button {
  background: #101724;
  color: #94a3b8;
  border: 1px solid #26354d;
  border-radius: 4px;
  padding: 6px 4px;
  font-size: 11px;
  cursor: pointer;
  font-family: inherit;
}

.tabs button.on {
  background: #17253b;
  color: #e2e8f0;
  border-color: var(--accent-cyan);
  font-weight: 700;
}

.tab-body {
  flex: 1;
  min-height: 0;
  overflow: hidden;
}
</style>
