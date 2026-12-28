<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from "vue";
import {
  ActiveState,
  AXIS_META,
  formatDataKB,
  InteractiveBattleState,
  MonsterNode,
  P2pActionPayload,
  P2pFighterPayload,
  P2pSettlementResponse,
} from "../types";
import {
  createOfflineGuestAnswer,
  createOfflineHostOffer,
  generateRoomCode,
  joinShortCodeRoom,
  normalizeRoomCode,
  P2pLinkHandle,
  P2pTransportMode,
  P2pWireMessage,
  startShortCodeHost,
} from "../utils/p2pTransport";

const props = defineProps<{
  currentNode: MonsterNode;
  active: ActiveState;
}>();

const emit = defineEmits<{
  (e: "settled", res: P2pSettlementResponse): void;
}>();

const connKind = ref<"short" | "offline">("short");
const role = ref<"idle" | "host" | "guest">("idle");
const transportMode = ref<P2pTransportMode>("closed");
const statusText = ref("未连接。创建对战码发给好友，或输入好友对战码即可开始 P2P 联机对战。");
const errorMsg = ref("");

const roomCode = ref("");
const joinCodeInput = ref("");
const copiedTip = ref("");

const offlineOfferCode = ref("");
const offlineAnswerInput = ref("");
const offlineOfferInput = ref("");
const offlineAnswerCode = ref("");
let acceptOfflineAnswerFn: ((code: string) => Promise<void>) | null = null;

let link: P2pLinkHandle | null = null;
let myFighter: P2pFighterPayload | null = null;
let hostFighter = ref<P2pFighterPayload | null>(null);
let guestFighter = ref<P2pFighterPayload | null>(null);

const battleState = ref<InteractiveBattleState | null>(null);
const autoPilot = ref(false);
const mySubmittedTurn = ref<number>(0);
const pendingHostAction = ref<P2pActionPayload | null>(null);
const pendingGuestAction = ref<P2pActionPayload | null>(null);
const stepBusy = ref(false);
const settlementResult = ref<P2pSettlementResponse | null>(null);
let settledOnce = false;
let autoTimer: number | null = null;

const canJoinP2p = computed(() => props.currentNode.stage >= 1 && props.active.energy > 0);
const blockReason = computed(() => {
  if (props.currentNode.stage < 1) return "原始比特蛋尚未孵化，无法参加 P2P 联机对战！";
  if (props.active.energy <= 0) return "当前阶段数据为 0，不能进入他人战斗或建房！请先拖入文件充能。";
  return "";
});

const myView = computed(() => {
  if (!battleState.value) return null;
  return role.value === "guest" ? battleState.value.right : battleState.value.left;
});

const oppView = computed(() => {
  if (!battleState.value) return null;
  return role.value === "guest" ? battleState.value.left : battleState.value.right;
});

const oppPayload = computed(() =>
  role.value === "guest" ? hostFighter.value : guestFighter.value
);

const reversedLogs = computed(() =>
  battleState.value ? [...battleState.value.logs].reverse() : []
);

const latestLog = computed(() =>
  battleState.value && battleState.value.logs.length > 0
    ? battleState.value.logs[battleState.value.logs.length - 1]
    : null
);

function clearAutoTimer() {
  if (autoTimer !== null) {
    clearTimeout(autoTimer);
    autoTimer = null;
  }
}

function resetSession(keepError = false) {
  clearAutoTimer();
  try { link?.close(); } catch { /* ignore */ }
  link = null;
  role.value = "idle";
  transportMode.value = "closed";
  roomCode.value = "";
  offlineOfferCode.value = "";
  offlineAnswerInput.value = "";
  offlineOfferInput.value = "";
  offlineAnswerCode.value = "";
  acceptOfflineAnswerFn = null;
  myFighter = null;
  hostFighter.value = null;
  guestFighter.value = null;
  battleState.value = null;
  mySubmittedTurn.value = 0;
  pendingHostAction.value = null;
  pendingGuestAction.value = null;
  stepBusy.value = false;
  settlementResult.value = null;
  settledOnce = false;
  if (!keepError) errorMsg.value = "";
  statusText.value = "未连接。创建对战码发给好友，或输入好友对战码即可开始 P2P 联机对战。";
}

async function copyText(text: string, label: string) {
  try {
    await navigator.clipboard.writeText(text);
    copiedTip.value = `已复制${label}！`;
    setTimeout(() => {
      if (copiedTip.value === `已复制${label}！`) copiedTip.value = "";
    }, 2200);
  } catch {
    errorMsg.value = "剪贴板写入失败，请手动选中复制";
  }
}

function scheduleAutoActionIfNeeded() {
  clearAutoTimer();
  if (!autoPilot.value || !battleState.value || battleState.value.finished) return;
  if (mySubmittedTurn.value === battleState.value.turn) return;
  autoTimer = window.setTimeout(() => {
    if (autoPilot.value && battleState.value && !battleState.value.finished) {
      submitMyAction({ type: "auto" });
    }
  }, 380);
}

function computeTransfer(loserEnergy: number, winnerHpRatio: number): number {
  const safe = Math.max(0, Math.round(loserEnergy));
  const r = Math.max(0, Math.min(1, winnerHpRatio));
  const pct = 0.25 + r * 0.25;
  return Math.min(Math.floor(safe * 0.5), Math.round(safe * pct));
}

async function finalizeLocalSettlement(
  won: boolean,
  winnerHpRatio: number,
  transferAmount?: number
) {
  if (settledOnce) return;
  settledOnce = true;
  clearAutoTimer();
  const opp = oppPayload.value;
  if (!opp) return;
  try {
    const res = await window.bitmonApi.settleP2pBattle({
      won,
      opponentName: opp.name,
      opponentAxis: opp.axis,
      opponentEnergy: opp.energy,
      winnerHpRatio,
      transferAmount,
    });
    settlementResult.value = res;
    emit("settled", res);
  } catch (err: any) {
    errorMsg.value = `结算失败：${err?.message || err}`;
  }
}

async function tryResolveHostTurn() {
  if (role.value !== "host" || !battleState.value || battleState.value.finished || stepBusy.value) return;
  if (!pendingHostAction.value || !pendingGuestAction.value) return;
  const hAct = pendingHostAction.value;
  const gAct = pendingGuestAction.value;
  pendingHostAction.value = null;
  pendingGuestAction.value = null;
  stepBusy.value = true;

  try {
    const next = await window.bitmonApi.stepP2pHostBattle(battleState.value.sessionId, hAct, gAct);
    battleState.value = next;

    let settlement:
      | { winnerSide: "left" | "right"; transferAmount: number; winnerHpRatio: number }
      | undefined;

    if (next.finished && next.winnerSide && hostFighter.value && guestFighter.value) {
      const hostWon = next.winnerSide === "left";
      const winnerHpRatio = hostWon
        ? next.left.hp / Math.max(1, next.left.maxHp)
        : next.right.hp / Math.max(1, next.right.maxHp);
      const loserEnergy = hostWon ? guestFighter.value.energy : hostFighter.value.energy;
      const transferAmount = computeTransfer(loserEnergy, winnerHpRatio);
      settlement = {
        winnerSide: next.winnerSide,
        transferAmount,
        winnerHpRatio,
      };
    }

    link?.send({ type: "TURN_STATE", state: next, settlement });

    if (settlement) {
      await finalizeLocalSettlement(
        settlement.winnerSide === "left",
        settlement.winnerHpRatio,
        settlement.transferAmount
      );
    } else {
      scheduleAutoActionIfNeeded();
    }
  } catch (err: any) {
    errorMsg.value = err?.message || String(err);
  } finally {
    stepBusy.value = false;
  }
}

function submitMyAction(action: P2pActionPayload) {
  if (!battleState.value || battleState.value.finished || !link) return;
  if (mySubmittedTurn.value === battleState.value.turn) return;
  mySubmittedTurn.value = battleState.value.turn;

  if (role.value === "host") {
    pendingHostAction.value = action;
    void tryResolveHostTurn();
  } else if (role.value === "guest") {
    link.send({ type: "TURN_ACTION", turn: battleState.value.turn, action });
  }
}

function toggleAutoPilot() {
  autoPilot.value = !autoPilot.value;
  if (autoPilot.value) {
    scheduleAutoActionIfNeeded();
  } else {
    clearAutoTimer();
  }
}

async function forfeitBattle() {
  if (!battleState.value || battleState.value.finished) {
    resetSession();
    return;
  }
  const oppHpRatio = oppView.value
    ? oppView.value.hp / Math.max(1, oppView.value.maxHp)
    : 0.5;
  const selfLoss = computeTransfer(myFighter?.energy || props.active.energy, oppHpRatio);
  link?.send({ type: "FORFEIT", reason: "对手主动认输" });
  battleState.value = {
    ...battleState.value,
    finished: true,
    winnerSide: role.value === "host" ? "right" : "left",
    winnerName: oppPayload.value?.name || "对手",
  };
  await finalizeLocalSettlement(false, oppHpRatio, selfLoss);
}

function makeCallbacks() {
  return {
    onStatus(text: string, mode: P2pTransportMode) {
      statusText.value = text;
      transportMode.value = mode;
    },
    onOpen(mode: "webrtc" | "relay") {
      transportMode.value = mode;
      if (myFighter && link) {
        link.send({ type: "HELLO_FIGHTER", fighter: myFighter });
      }
    },
    onMessage(msg: P2pWireMessage) {
      if (msg.type === "REJECT") {
        errorMsg.value = msg.reason;
        resetSession(true);
        return;
      }

      if (msg.type === "HELLO_FIGHTER" && role.value === "host") {
        const guest = msg.fighter;
        if (!guest || guest.stage < 1 || guest.energy <= 0) {
          link?.send({ type: "REJECT", reason: "0 数据或未孵化形态不能进入联机对战！" });
          errorMsg.value = "已拒绝 0 数据对手进入房间";
          resetSession(true);
          return;
        }
        hostFighter.value = myFighter;
        guestFighter.value = guest;
        void (async () => {
          try {
            const st = await window.bitmonApi.startP2pHostBattle(guest);
            battleState.value = st;
            statusText.value = `⚔ 对战开始！对手：【${guest.name}】 (浓缩数据 ${formatDataKB(guest.energy)})`;
            link?.send({
              type: "BATTLE_INIT",
              state: st,
              hostFighter: myFighter!,
              guestFighter: guest,
            });
            scheduleAutoActionIfNeeded();
          } catch (err: any) {
            const reason = err?.message || String(err);
            link?.send({ type: "REJECT", reason });
            errorMsg.value = reason;
            resetSession(true);
          }
        })();
        return;
      }

      if (msg.type === "BATTLE_INIT" && role.value === "guest") {
        hostFighter.value = msg.hostFighter;
        guestFighter.value = msg.guestFighter;
        battleState.value = msg.state;
        statusText.value = `⚔ 对战开始！对手：【${msg.hostFighter.name}】 (浓缩数据 ${formatDataKB(msg.hostFighter.energy)})`;
        scheduleAutoActionIfNeeded();
        return;
      }

      if (msg.type === "TURN_ACTION" && role.value === "host") {
        if (battleState.value && msg.turn === battleState.value.turn) {
          pendingGuestAction.value = msg.action;
          void tryResolveHostTurn();
        }
        return;
      }

      if (msg.type === "TURN_STATE" && role.value === "guest") {
        battleState.value = msg.state;
        if (msg.settlement) {
          void finalizeLocalSettlement(
            msg.settlement.winnerSide === "right",
            msg.settlement.winnerHpRatio,
            msg.settlement.transferAmount
          );
        } else {
          scheduleAutoActionIfNeeded();
        }
        return;
      }

      if (msg.type === "FORFEIT") {
        if (battleState.value && !battleState.value.finished) {
          const myHpRatio = myView.value
            ? myView.value.hp / Math.max(1, myView.value.maxHp)
            : 0.5;
          const loot = computeTransfer(oppPayload.value?.energy || 0, myHpRatio);
          battleState.value = {
            ...battleState.value,
            finished: true,
            winnerSide: role.value === "host" ? "left" : "right",
            winnerName: myFighter?.name || props.currentNode.speciesName,
          };
          statusText.value = `🏳 ${msg.reason}，判定你获胜！`;
          void finalizeLocalSettlement(true, myHpRatio, loot);
        }
      }
    },
    onClose(reason: string) {
      transportMode.value = "closed";
      if (battleState.value && !battleState.value.finished && !settledOnce) {
        const myHpRatio = myView.value
          ? myView.value.hp / Math.max(1, myView.value.maxHp)
          : 0.5;
        const loot = computeTransfer(oppPayload.value?.energy || 0, myHpRatio);
        battleState.value = {
          ...battleState.value,
          finished: true,
          winnerSide: role.value === "host" ? "left" : "right",
          winnerName: myFighter?.name || props.currentNode.speciesName,
        };
        statusText.value = `⚠️ ${reason}（对手断线判负）`;
        void finalizeLocalSettlement(true, myHpRatio, loot);
      } else if (!battleState.value) {
        errorMsg.value = reason;
        role.value = "idle";
      }
    },
  };
}

async function createShortRoom() {
  if (!canJoinP2p.value) {
    errorMsg.value = blockReason.value;
    return;
  }
  resetSession();
  try {
    myFighter = await window.bitmonApi.getP2pFighterPayload();
    role.value = "host";
    const code = generateRoomCode();
    roomCode.value = code;
    link = await startShortCodeHost(code, makeCallbacks());
  } catch (err: any) {
    errorMsg.value = err?.message || String(err);
    resetSession(true);
  }
}

async function joinShortRoom() {
  if (!canJoinP2p.value) {
    errorMsg.value = blockReason.value;
    return;
  }
  const code = normalizeRoomCode(joinCodeInput.value);
  if (code.length < 6) {
    errorMsg.value = "请输入房主给你的 6 位对战码（如 BM-7K4P9Q）";
    return;
  }
  resetSession();
  try {
    myFighter = await window.bitmonApi.getP2pFighterPayload();
    role.value = "guest";
    roomCode.value = code;
    link = await joinShortCodeRoom(code, makeCallbacks());
  } catch (err: any) {
    errorMsg.value = err?.message || String(err);
    resetSession(true);
  }
}

async function startOfflineHost() {
  if (!canJoinP2p.value) {
    errorMsg.value = blockReason.value;
    return;
  }
  resetSession();
  try {
    myFighter = await window.bitmonApi.getP2pFighterPayload();
    role.value = "host";
    const res = await createOfflineHostOffer(makeCallbacks());
    offlineOfferCode.value = res.offerCode;
    acceptOfflineAnswerFn = res.acceptAnswer;
    link = res.handle;
  } catch (err: any) {
    errorMsg.value = err?.message || String(err);
    resetSession(true);
  }
}

async function submitOfflineAnswer() {
  if (!acceptOfflineAnswerFn || !offlineAnswerInput.value.trim()) return;
  errorMsg.value = "";
  try {
    await acceptOfflineAnswerFn(offlineAnswerInput.value.trim());
  } catch (err: any) {
    errorMsg.value = err?.message || String(err);
  }
}

async function startOfflineGuest() {
  if (!canJoinP2p.value) {
    errorMsg.value = blockReason.value;
    return;
  }
  if (!offlineOfferInput.value.trim()) {
    errorMsg.value = "请先粘贴房主的 BM1 离线邀请码";
    return;
  }
  resetSession();
  try {
    myFighter = await window.bitmonApi.getP2pFighterPayload();
    role.value = "guest";
    const res = await createOfflineGuestAnswer(offlineOfferInput.value.trim(), makeCallbacks());
    offlineAnswerCode.value = res.answerCode;
    link = res.handle;
  } catch (err: any) {
    errorMsg.value = err?.message || String(err);
    resetSession(true);
  }
}

onBeforeUnmount(() => {
  clearAutoTimer();
  try { link?.close(); } catch { /* ignore */ }
});
</script>

<template>
  <div class="p2p-wrap scroll-thin">
    <div class="stake-banner">
      <div class="stake-left">
        <strong>出战: S{{ currentNode.stage }} {{ currentNode.speciesName }}</strong>
        <span class="stake-pill">⚡ 浓缩数据 {{ formatDataKB(active.energy) }}</span>
        <span class="stake-pill">胜 {{ active.p2pWins || 0 }} / 负 {{ active.p2pLosses || 0 }}</span>
      </div>
      <div class="stake-rule">
        胜方掠夺对面 25%~50% 数据 · 败方扣数据最低为 0（不退化）并染战败异常 · 0 数据禁入
      </div>
    </div>

    <div v-if="active.battleDebuff" class="debuff-alert">
      <strong>{{ active.battleDebuff.label }}</strong>
      <span>{{ active.battleDebuff.description }}（还需喂 {{ active.battleDebuff.remainingFixes }} 个新文件修复）</span>
    </div>

    <div v-if="blockReason" class="block-alert">⚠️ {{ blockReason }}</div>
    <div v-if="errorMsg" class="err-alert">❌ {{ errorMsg }}</div>
    <div v-if="copiedTip" class="ok-alert">✅ {{ copiedTip }}</div>

    <!-- Lobby (not yet in battle) -->
    <template v-if="!battleState">
      <div class="conn-tabs">
        <button :class="{ on: connKind === 'short' }" :disabled="role !== 'idle'" @click="connKind = 'short'">
          ⚡ 短对战码直连（零自建服务器）
        </button>
        <button :class="{ on: connKind === 'offline' }" :disabled="role !== 'idle'" @click="connKind = 'offline'">
          🔒 纯离线双码 P2P（零第三方依赖）
        </button>
      </div>

      <div class="status-line">
        <span class="dot-ind" :class="transportMode"></span>
        <span>{{ statusText }}</span>
      </div>

      <div v-if="connKind === 'short'" class="lobby-grid">
        <div class="lobby-card">
          <div class="card-h">🏠 我是房主（生成对战码）</div>
          <template v-if="role === 'host' && roomCode">
            <div class="code-box">{{ roomCode }}</div>
            <div class="btn-row">
              <button class="retro-btn primary" @click="copyText(roomCode, '对战码')">📋 复制对战码</button>
              <button class="retro-btn" @click="resetSession()">取消房间</button>
            </div>
          </template>
          <template v-else>
            <div class="muted-tip">生成 6 位短码发给好友，对方输入后自动 WebRTC 点对点直连。</div>
            <button class="retro-btn primary" :disabled="!canJoinP2p || role !== 'idle'" @click="createShortRoom">
              创建对战房间
            </button>
          </template>
        </div>

        <div class="lobby-card">
          <div class="card-h">⚔ 我是挑战者（输入对战码）</div>
          <input
            v-model="joinCodeInput"
            class="code-input"
            placeholder="输入房主对战码，如 BM-7K4P9Q"
            :disabled="role !== 'idle'"
          />
          <div class="btn-row">
            <button
              v-if="role !== 'guest'"
              class="retro-btn primary"
              :disabled="!canJoinP2p || role !== 'idle'"
              @click="joinShortRoom"
            >
              加入对战
            </button>
            <button v-else class="retro-btn" @click="resetSession()">取消连接</button>
          </div>
        </div>
      </div>

      <div v-else class="lobby-grid">
        <div class="lobby-card">
          <div class="card-h">🏠 房主离线建房（BM1 → 贴 BM2）</div>
          <template v-if="role === 'host' && offlineOfferCode">
            <textarea class="code-area" readonly :value="offlineOfferCode"></textarea>
            <button class="retro-btn" @click="copyText(offlineOfferCode, 'BM1邀请码')">📋 复制 BM1 邀请码发给好友</button>
            <textarea
              v-model="offlineAnswerInput"
              class="code-area"
              placeholder="粘贴好友发回的 BM2 应答码…"
            ></textarea>
            <div class="btn-row">
              <button class="retro-btn primary" @click="submitOfflineAnswer">导入应答码并开战</button>
              <button class="retro-btn" @click="resetSession()">重置</button>
            </div>
          </template>
          <template v-else>
            <div class="muted-tip">完全不经过任何外网信令，适合纯局域网或离线直连。</div>
            <button class="retro-btn primary" :disabled="!canJoinP2p || role !== 'idle'" @click="startOfflineHost">
              生成离线邀请码 (BM1)
            </button>
          </template>
        </div>

        <div class="lobby-card">
          <div class="card-h">⚔ 挑战者离线加入（贴 BM1 → 回 BM2）</div>
          <template v-if="role === 'guest' && offlineAnswerCode">
            <textarea class="code-area" readonly :value="offlineAnswerCode"></textarea>
            <div class="btn-row">
              <button class="retro-btn primary" @click="copyText(offlineAnswerCode, 'BM2应答码')">📋 复制 BM2 发回房主</button>
              <button class="retro-btn" @click="resetSession()">取消</button>
            </div>
          </template>
          <template v-else>
            <textarea
              v-model="offlineOfferInput"
              class="code-area"
              placeholder="粘贴房主发来的 BM1 邀请码…"
              :disabled="role !== 'idle'"
            ></textarea>
            <button class="retro-btn primary" :disabled="!canJoinP2p || role !== 'idle'" @click="startOfflineGuest">
              生成应答码 (BM2)
            </button>
          </template>
        </div>
      </div>
    </template>

    <!-- Active P2P Battle -->
    <template v-else-if="myView && oppView">
      <div class="battle-top-bar">
        <span class="net-pill" :class="transportMode">
          {{ transportMode === 'webrtc' ? '⚡ WebRTC 点对点直连' : transportMode === 'relay' ? '📡 严格NAT保底通道' : '连接已结束' }}
        </span>
        <span class="turn-pill">第 {{ battleState.turn }} 回合</span>
        <label class="auto-check">
          <input type="checkbox" :checked="autoPilot" @change="toggleAutoPilot" />
          <span>自动托管</span>
        </label>
        <button
          v-if="!battleState.finished"
          class="mini-forfeit"
          @click="forfeitBattle"
        >
          🏳 认输
        </button>
        <button v-else class="retro-btn primary" @click="resetSession()">返回联机大厅</button>
      </div>

      <div class="p2p-stage">
        <div class="fighter-box" :class="{ hit: latestLog && ((role === 'host' && latestLog.actorSide === 'right') || (role === 'guest' && latestLog.actorSide === 'left')) }">
          <img class="pixel-img fighter-img" :src="`data:image/png;base64,${myView.spriteB64}`" alt="me" />
          <div class="fname">我方 · {{ myView.name }}</div>
          <div class="hp-bar">
            <div class="hp-fill" :style="{ width: `${Math.round((myView.hp / Math.max(1, myView.maxHp)) * 100)}%` }"></div>
          </div>
          <div class="hp-txt">
            HP {{ myView.hp }}/{{ myView.maxHp }}
            <span v-if="myView.shield > 0" class="shield">🛡{{ myView.shield }}</span>
          </div>
          <div v-if="myView.statuses.length > 0" class="status-row">
            <span v-for="(st, i) in myView.statuses" :key="i" class="status-chip">{{ st }}</span>
          </div>
        </div>

        <div class="vs-mid">
          <div class="vs-label">P2P</div>
          <div class="stake-mini">对方 {{ formatDataKB(oppPayload?.energy ?? 0) }}</div>
          <div v-if="battleState.finished" class="winner-banner">
            胜者: {{ battleState.winnerName }}
          </div>
        </div>

        <div class="fighter-box" :class="{ hit: latestLog && ((role === 'host' && latestLog.actorSide === 'left') || (role === 'guest' && latestLog.actorSide === 'right')) }">
          <img class="pixel-img fighter-img flip" :src="`data:image/png;base64,${oppView.spriteB64}`" alt="opp" />
          <div class="fname" :style="{ color: AXIS_META[oppView.axis].color }">对手 · {{ oppView.name }}</div>
          <div class="hp-bar">
            <div class="hp-fill enemy" :style="{ width: `${Math.round((oppView.hp / Math.max(1, oppView.maxHp)) * 100)}%` }"></div>
          </div>
          <div class="hp-txt">
            HP {{ oppView.hp }}/{{ oppView.maxHp }}
            <span v-if="oppView.shield > 0" class="shield">🛡{{ oppView.shield }}</span>
          </div>
          <div v-if="oppView.statuses.length > 0" class="status-row">
            <span v-for="(st, i) in oppView.statuses" :key="i" class="status-chip enemy">{{ st }}</span>
          </div>
        </div>
      </div>

      <div v-if="settlementResult" class="settle-card" :class="{ win: settlementResult.won, lose: !settlementResult.won }">
        <div class="settle-title">{{ settlementResult.summary }}</div>
        <div v-if="settlementResult.appliedDebuff" class="settle-sub">
          异常效果：{{ settlementResult.appliedDebuff.description }}
        </div>
      </div>

      <div v-if="!battleState.finished" class="cmd-box">
        <div v-if="mySubmittedTurn === battleState.turn" class="wait-opp">
          ⏳ 你已完成本回合出招，等待对手选择技能…
        </div>
        <div v-else class="cmd-grid">
          <button class="cmd-btn basic" :disabled="stepBusy" @click="submitMyAction({ type: 'basic' })">
            <div class="cmd-name">⚡ 比特冲击</div>
            <div class="cmd-sub">普攻 · 无冷却</div>
          </button>
          <button
            v-for="sk in myView.skills"
            :key="sk.id"
            class="cmd-btn"
            :style="{ borderColor: sk.usable ? AXIS_META[sk.axis].color : '#2a374f' }"
            :disabled="!sk.usable || stepBusy"
            :title="sk.description"
            @click="submitMyAction({ type: 'skill', skillIndex: sk.index })"
          >
            <div class="cmd-name" :style="{ color: sk.usable ? AXIS_META[sk.axis].color : '#64748b' }">
              【{{ sk.name }}】
            </div>
            <div class="cmd-sub">
              {{ sk.remainingCd > 0 ? `CD ${sk.remainingCd}回合` : sk.usable ? `就绪 · CD ${sk.cooldown}` : '被控/封技中' }}
            </div>
          </button>
        </div>
      </div>

      <div class="battle-log scroll-thin">
        <div v-if="reversedLogs.length === 0" class="muted-tip">双方已就绪，请选择第一回合技能！</div>
        <div v-for="(t, i) in reversedLogs" :key="i" class="log-line">
          <span class="turn-tag">T{{ t.turn }}</span>
          <span :style="{ color: (role === 'host' ? t.actorSide === 'left' : t.actorSide === 'right') ? '#4ade80' : '#f472b6' }">
            {{ t.summary }}
          </span>
        </div>
      </div>
    </template>
  </div>
</template>

<style scoped>
.p2p-wrap {
  display: flex;
  flex-direction: column;
  gap: 7px;
  height: 100%;
  padding-right: 3px;
}

.stake-banner {
  background: #0d1624;
  border: 1px solid #2b3c57;
  border-radius: 6px;
  padding: 6px 8px;
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.stake-left {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  font-size: 11px;
}

.stake-pill {
  font-size: 10px;
  padding: 1px 6px;
  border-radius: 3px;
  background: #172338;
  border: 1px solid #354b6e;
  color: #bae6fd;
}

.stake-rule {
  font-size: 10px;
  color: #94a3b8;
}

.debuff-alert {
  background: #33200f;
  border: 1px solid #f59e0b;
  color: #fde68a;
  border-radius: 5px;
  padding: 5px 8px;
  font-size: 10px;
  display: flex;
  gap: 6px;
  align-items: center;
}

.block-alert, .err-alert {
  background: #3b171b;
  border: 1px solid #f87171;
  color: #fecaca;
  border-radius: 5px;
  padding: 5px 8px;
  font-size: 11px;
}

.ok-alert {
  background: #13312a;
  border: 1px solid #4ade80;
  color: #bbf7d0;
  border-radius: 5px;
  padding: 4px 8px;
  font-size: 11px;
}

.conn-tabs {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 6px;
}

.conn-tabs button {
  background: #101724;
  color: #94a3b8;
  border: 1px solid #2b3c57;
  border-radius: 4px;
  padding: 5px;
  font-size: 10px;
  cursor: pointer;
  font-family: inherit;
}

.conn-tabs button.on {
  background: #152b44;
  color: #e2e8f0;
  border-color: var(--accent-cyan);
  font-weight: 700;
}

.status-line {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 11px;
  color: #cbd5e1;
  background: #0b111c;
  border: 1px solid #223047;
  border-radius: 5px;
  padding: 5px 8px;
}

.dot-ind {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: #64748b;
  flex-shrink: 0;
}
.dot-ind.connecting { background: #facc15; }
.dot-ind.webrtc { background: #4ade80; }
.dot-ind.relay { background: #38bdf8; }

.lobby-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 8px;
}

.lobby-card {
  background: var(--bg-panel);
  border: 1px solid var(--border-pixel);
  border-radius: 6px;
  padding: 8px;
  display: flex;
  flex-direction: column;
  gap: 7px;
}

.card-h {
  font-size: 11px;
  font-weight: 700;
  color: var(--accent-cyan);
}

.code-box {
  font-size: 18px;
  font-weight: 900;
  letter-spacing: 2px;
  text-align: center;
  color: #4ade80;
  background: #09101a;
  border: 1px dashed #4ade80;
  border-radius: 5px;
  padding: 8px;
  user-select: text;
}

.code-input, .code-area {
  width: 100%;
  background: #0a1019;
  color: #e2e8f0;
  border: 1px solid #2e405e;
  border-radius: 4px;
  padding: 6px;
  font-size: 11px;
  font-family: inherit;
  box-sizing: border-box;
}

.code-area {
  min-height: 54px;
  resize: none;
  font-size: 10px;
}

.btn-row {
  display: flex;
  gap: 6px;
}

.muted-tip {
  font-size: 10px;
  color: #94a3b8;
  line-height: 1.4;
}

.battle-top-bar {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 11px;
}

.net-pill {
  font-size: 10px;
  padding: 2px 7px;
  border-radius: 999px;
  background: #13312a;
  border: 1px solid #4ade80;
  color: #86efac;
}

.net-pill.relay {
  background: #10263a;
  border-color: #38bdf8;
  color: #bae6fd;
}

.turn-pill {
  font-size: 11px;
  color: #facc15;
  font-weight: 700;
}

.auto-check {
  margin-left: auto;
  display: flex;
  align-items: center;
  gap: 4px;
  font-size: 10px;
  color: #cbd5e1;
  cursor: pointer;
}

.mini-forfeit {
  background: #3b171b;
  color: #fecaca;
  border: 1px solid #f87171;
  border-radius: 4px;
  padding: 2px 8px;
  font-size: 10px;
  cursor: pointer;
  font-family: inherit;
}

.p2p-stage {
  display: grid;
  grid-template-columns: 1fr 84px 1fr;
  gap: 8px;
  align-items: center;
  background: #0b111c;
  border: 1px solid var(--border-pixel);
  border-radius: 6px;
  padding: 7px;
}

.fighter-box {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 3px;
}

.fighter-box.hit { transform: translateX(3px); }
.fighter-img { width: 72px; height: 72px; }
.fighter-img.flip { transform: scaleX(-1); }
.fname { font-size: 11px; font-weight: 700; }

.hp-bar {
  width: 100%;
  height: 8px;
  background: #172033;
  border: 1px solid #324666;
  border-radius: 2px;
  overflow: hidden;
}

.hp-fill { height: 100%; background: #4ade80; transition: width 0.25s ease; }
.hp-fill.enemy { background: #f472b6; }
.hp-txt { font-size: 10px; color: #cbd5e1; }
.shield { color: #38bdf8; margin-left: 4px; }

.status-row {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 3px;
}

.status-chip {
  font-size: 9px;
  padding: 1px 4px;
  border-radius: 3px;
  background: #1e293b;
  border: 1px solid #f59e0b;
  color: #fde68a;
}

.status-chip.enemy { border-color: #f43f5e; color: #fecdd3; }

.vs-mid { text-align: center; }
.vs-label { font-size: 16px; font-weight: 900; color: #38bdf8; }
.stake-mini { font-size: 9px; color: #94a3b8; margin-top: 2px; }
.winner-banner { margin-top: 4px; font-size: 10px; color: #4ade80; font-weight: 700; }

.settle-card {
  border-radius: 6px;
  padding: 7px 9px;
  font-size: 11px;
}

.settle-card.win {
  background: #112d21;
  border: 1px solid #4ade80;
  color: #dcfce7;
}

.settle-card.lose {
  background: #33161a;
  border: 1px solid #f87171;
  color: #fee2e2;
}

.settle-title { font-weight: 700; }
.settle-sub { font-size: 10px; margin-top: 3px; opacity: 0.9; }

.cmd-box {
  background: var(--bg-panel);
  border: 1px solid #2b3c57;
  border-radius: 6px;
  padding: 6px 8px;
}

.wait-opp {
  text-align: center;
  font-size: 11px;
  color: #facc15;
  padding: 8px;
}

.cmd-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(115px, 1fr));
  gap: 5px;
}

.cmd-btn {
  background: #0d1422;
  color: #e2e8f0;
  border: 1px solid #334666;
  border-radius: 4px;
  padding: 5px 6px;
  text-align: left;
  cursor: pointer;
  font-family: inherit;
}

.cmd-btn:hover:not(:disabled) { background: #17253b; }
.cmd-btn:disabled { opacity: 0.45; cursor: not-allowed; }
.cmd-btn.basic { border-color: #64748b; }
.cmd-name { font-size: 11px; font-weight: 700; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.cmd-sub { font-size: 9px; color: #94a3b8; margin-top: 2px; }

.battle-log {
  flex: 1;
  min-height: 76px;
  background: var(--bg-panel);
  border: 1px solid var(--border-pixel);
  border-radius: 6px;
  padding: 7px;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.log-line { font-size: 11px; line-height: 1.4; }
.turn-tag { display: inline-block; width: 26px; color: #64748b; }
</style>
