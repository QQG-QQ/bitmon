<script setup lang="ts">
import { computed } from "vue";
import { ActiveState, AXIS_META, Ecology, EcologyAxis, FeedLogEntry, FLAVOR_LABELS, formatDataKB, formatRawBytes, MonsterNode, POLARITY_TITLES, Skill } from "../types";

const props = defineProps<{
  node: MonsterNode;
  active: ActiveState;
  recentFeeds: FeedLogEntry[];
}>();

const emit = defineEmits<{
  (e: "toggle-forage", enabled: boolean): void;
  (e: "equip-skills", nodeId: string, skillIds: string[]): void;
}>();

const axes: EcologyAxis[] = ["SYS", "SCR", "DOC", "MED", "ENT", "GLT"];

function axisValue(e: Ecology, a: EcologyAxis): number {
  switch (a) {
    case "SYS": return e.sys;
    case "SCR": return e.scr;
    case "DOC": return e.doc;
    case "MED": return e.med;
    case "ENT": return e.ent;
    case "GLT": return e.glt;
  }
}

function buildPolygon(e: Ecology, radius: number): string {
  const cx = 100;
  const cy = 96;
  return axes
    .map((a, idx) => {
      const angle = (Math.PI * 2 * idx) / 6 - Math.PI / 2;
      const v = Math.min(1, axisValue(e, a) * 1.45);
      const r = 16 + v * radius;
      return `${(cx + Math.cos(angle) * r).toFixed(1)},${(cy + Math.sin(angle) * r).toFixed(1)}`;
    })
    .join(" ");
}

const currentPoly = computed(() => buildPolygon(props.node.ecology, 58));
const pendingPoly = computed(() => buildPolygon(props.active.pendingEcology, 58));

const axisLabels = axes.map((a, idx) => {
  const angle = (Math.PI * 2 * idx) / 6 - Math.PI / 2;
  return {
    axis: a,
    x: 100 + Math.cos(angle) * 84,
    y: 96 + Math.sin(angle) * 80,
    color: AXIS_META[a].color,
  };
});

const dietEntries = computed(() =>
  Object.entries(props.active.pendingDiet).sort((a, b) => b[1] - a[1])
);
const flavorEntries = computed(() =>
  Object.entries(props.active.pendingFlavors || {}).sort((a, b) => b[1] - a[1]).slice(0, 6)
);

const allSkillPool = computed<Skill[]>(() => {
  const map = new Map<string, Skill>();
  for (const sk of props.node.skillPool || []) map.set(sk.id, sk);
  for (const sk of props.node.skills || []) {
    if (!map.has(sk.id)) map.set(sk.id, sk);
  }
  return Array.from(map.values());
});

const equippedIds = computed(() => new Set(props.node.skills.map((s) => s.id)));
const reserveSkills = computed(() =>
  allSkillPool.value.filter((s) => !equippedIds.value.has(s.id))
);

function unequipSkill(skillId: string) {
  const next = props.node.skills.filter((s) => s.id !== skillId).map((s) => s.id);
  emit("equip-skills", props.node.id, next);
}

function equipSkill(skillId: string) {
  if (props.node.skills.length >= 4) return;
  const next = [...props.node.skills.map((s) => s.id), skillId];
  emit("equip-skills", props.node.id, next);
}

function moveSkill(idx: number, delta: number) {
  const target = idx + delta;
  if (target < 0 || target >= props.node.skills.length) return;
  const ids = props.node.skills.map((s) => s.id);
  const tmp = ids[idx];
  ids[idx] = ids[target];
  ids[target] = tmp;
  emit("equip-skills", props.node.id, ids);
}
</script>

<template>
  <div class="gene-panel scroll-thin">
    <div class="top-grid">
      <div class="card radar-card">
        <div class="card-title">6维数据生态雷达（实线=当前演化倾向）</div>
        <svg viewBox="0 0 200 192" class="radar-svg">
          <polygon
            v-for="ring in [26, 48, 70]"
            :key="ring"
            :points="axes.map((_, i) => {
              const ang = (Math.PI * 2 * i) / 6 - Math.PI / 2;
              return `${(100 + Math.cos(ang) * ring).toFixed(1)},${(96 + Math.sin(ang) * ring).toFixed(1)}`;
            }).join(' ')"
            fill="none"
            stroke="#223047"
            stroke-width="1"
          />
          <polygon :points="currentPoly" fill="rgba(56,189,248,0.14)" stroke="#38bdf8" stroke-dasharray="3,2" stroke-width="1.4" />
          <polygon :points="pendingPoly" fill="rgba(74,222,128,0.22)" stroke="#4ade80" stroke-width="2" />
          <text
            v-for="item in axisLabels"
            :key="item.axis"
            :x="item.x"
            :y="item.y"
            text-anchor="middle"
            dominant-baseline="middle"
            :fill="item.color"
            font-size="10"
            font-weight="700"
          >
            {{ item.axis }}
          </text>
        </svg>
      </div>

      <div class="card metrics-card">
        <div class="card-title">静态基因特征</div>
        <div class="metric-row">
          <span>信息熵</span>
          <b>{{ active.pendingMetrics.entropy.toFixed(2) }} / 8.0</b>
        </div>
        <div class="metric-row">
          <span>结构复杂度</span>
          <b>{{ Math.round(active.pendingMetrics.complexity * 100) }}%</b>
        </div>
        <div class="metric-row">
          <span>遗迹标签</span>
          <b :style="{ color: active.pendingMetrics.isRelic ? '#f4c454' : '#64748b' }">
            {{ active.pendingMetrics.isRelic ? "RELIC 远古数据" : "普通纪元" }}
          </b>
        </div>
        <div class="metric-row">
          <span>饱食 / 照料失误</span>
          <b>{{ active.satiety ?? 80 }}% / {{ active.careMistakesInStage ?? 0 }}次</b>
        </div>
        <div class="metric-row">
          <span>本阶段吞噬 / 纯度</span>
          <b>{{ formatRawBytes(active.rawBytesInStage || 0) }} · {{ Math.round((active.avgPurityInStage ?? 0.65) * 100) }}%</b>
        </div>
        <div class="metric-row">
          <span>阶段战力预算</span>
          <b>{{ node.powerBudget }} pt</b>
        </div>
        <label class="forage-toggle">
          <input
            type="checkbox"
            :checked="active.autoForageEnabled ?? true"
            @change="emit('toggle-forage', ($event.target as HTMLInputElement).checked)"
          />
          <span>自主觅食（仅只读非系统盘，绝不删文件）</span>
        </label>

        <div class="sub-head">隐性继承基因 (退化保留)</div>
        <div class="tag-list">
          <span v-if="node.legacyTraits.length === 0" class="muted">暂无（退化后自动继承）</span>
          <span
            v-for="lt in node.legacyTraits"
            :key="lt.tag"
            class="pill"
            :style="{ borderColor: AXIS_META[lt.axis].color, color: AXIS_META[lt.axis].color }"
          >
            {{ lt.label }}
          </span>
        </div>

        <div class="sub-head">细分子基因风味</div>
        <div class="tag-list">
          <span v-if="flavorEntries.length === 0" class="muted">等待吞噬解析</span>
          <span v-for="[fl, cnt] in flavorEntries" :key="fl" class="pill flavor-pill">
            {{ FLAVOR_LABELS[fl] || fl }} ×{{ cnt }}
          </span>
        </div>

        <div class="sub-head">本阶段已吞噬</div>
        <div class="tag-list">
          <span v-if="dietEntries.length === 0" class="muted">拖入文件开始累积</span>
          <span v-for="[ext, cnt] in dietEntries" :key="ext" class="pill">.{{ ext }} ×{{ cnt }}</span>
        </div>
      </div>
    </div>

    <div v-if="active.battleDebuff" class="card debuff-card">
      <div class="card-title" style="color: #fbbf24;">
        战败异常状态：{{ active.battleDebuff.label }}
      </div>
      <div class="muted" style="color: #fde68a;">
        {{ active.battleDebuff.description }}（来自对手【{{ active.battleDebuff.sourceOpponent }}】· 剩余修复需求：{{ active.battleDebuff.remainingFixes }} 个新文件）
      </div>
    </div>

    <div v-if="node.stage >= 5 && node.megaTotals" class="card">
      <div class="card-title">
        究极体无限极性成长
        <span v-if="node.polarityMode" style="color: #facc15; margin-left: 6px;">
          [已觉醒: {{ POLARITY_TITLES[node.polarityMode] }}]
        </span>
      </div>
      <div class="mega-grid">
        <div v-for="ax in axes" :key="ax" class="mega-cell">
          <span :style="{ color: AXIS_META[ax].color }">{{ ax }}</span>
          <b>{{ formatDataKB(node.megaTotals[ax] || 0) }}</b>
        </div>
      </div>
      <div class="muted" style="margin-top: 4px;">
        任意一项数据超过其余五项之和的两倍，将保持原怪兽本体并叠加对应极性武装/光环改造！
      </div>
    </div>

    <div v-if="node.dataOrgans && node.dataOrgans.length > 0" class="card">
      <div class="card-title">
        凝结数据器官 ({{ node.dataOrgans.length }})
        <span v-if="node.evolveOverCondense && node.evolveOverCondense > 1" style="color: #facc15; margin-left: 6px; font-weight: 400;">
          过饱和进化 {{ Math.round(node.evolveOverCondense * 100) }}% · 纯度 {{ Math.round((node.evolvePurity ?? 0.65) * 100) }}%
        </span>
      </div>
      <div class="organ-list">
        <div v-for="org in node.dataOrgans" :key="org.id" class="organ-item" :style="{ borderLeftColor: AXIS_META[org.axis].color }">
          <div class="organ-head">
            <strong :style="{ color: AXIS_META[org.axis].color }">🧬 {{ org.name }}</strong>
            <span class="skill-meta">{{ formatDataKB(org.condensedKB) }}</span>
          </div>
          <div class="skill-desc">{{ org.summary }}</div>
        </div>
      </div>
    </div>

    <div class="card">
      <div class="card-title skill-bar-title">
        <span>已装配技能 ({{ node.skills.length }} / 4)</span>
        <span class="skill-rule-tip">进化+1招 · 投喂几率领悟 · 可自由组装</span>
      </div>
      <div v-if="node.stage === 0" class="muted">
        原始比特蛋尚无技能，进化至 S1 后习得首个技能！
      </div>
      <template v-else>
        <div v-if="node.skills.length === 0" class="muted">当前未装配技能，请从下方技能池选择装配（最多4个）。</div>
        <div class="skill-list">
          <div v-for="(sk, idx) in node.skills" :key="sk.id" class="skill-card equipped">
            <div class="skill-head">
              <strong :style="{ color: AXIS_META[sk.axis].color }">
                #{{ idx + 1 }} 【{{ sk.name }}】
              </strong>
              <div class="skill-ops">
                <span class="skill-meta">{{ sk.trigger }} · CD {{ sk.cooldown }} · {{ sk.budgetCost }}pt</span>
                <button v-if="idx > 0" class="sk-btn" title="上移" @click="moveSkill(idx, -1)">↑</button>
                <button v-if="idx < node.skills.length - 1" class="sk-btn" title="下移" @click="moveSkill(idx, 1)">↓</button>
                <button class="sk-btn danger" @click="unequipSkill(sk.id)">卸下</button>
              </div>
            </div>
            <div class="skill-desc">{{ sk.description }}</div>
          </div>
        </div>

        <div class="sub-head pool-head">
          <span>技能池仓库 · 未装配 ({{ reserveSkills.length }}) / 总习得 ({{ allSkillPool.length }})</span>
        </div>
        <div v-if="reserveSkills.length === 0" class="muted">
          所有已习得技能均已装配。继续进化或投喂文件有机会领悟更多新技能！
        </div>
        <div v-else class="skill-list">
          <div v-for="sk in reserveSkills" :key="sk.id" class="skill-card reserve">
            <div class="skill-head">
              <strong :style="{ color: AXIS_META[sk.axis].color }">【{{ sk.name }}】</strong>
              <div class="skill-ops">
                <span class="skill-meta">{{ sk.trigger }} · CD {{ sk.cooldown }} · {{ sk.budgetCost }}pt</span>
                <button
                  class="sk-btn equip"
                  :disabled="node.skills.length >= 4"
                  @click="equipSkill(sk.id)"
                >
                  {{ node.skills.length >= 4 ? "槽位已满" : "+ 装配" }}
                </button>
              </div>
            </div>
            <div class="skill-desc">{{ sk.description }}</div>
          </div>
        </div>
      </template>
    </div>

    <div class="card">
      <div class="card-title">最近吞噬日志 (已脱敏)</div>
      <div class="feed-log">
        <div v-if="recentFeeds.length === 0" class="muted">还没有投喂记录。</div>
        <div v-for="f in recentFeeds.slice(0, 6)" :key="f.id" class="feed-item">
          <span class="feed-ext" :style="{ color: AXIS_META[f.dominantAxis].color }">.{{ f.ext }}</span>
          <span class="feed-txt">{{ f.reaction }}</span>
          <span class="feed-gain">+{{ formatDataKB(f.energyGain) }}</span>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.gene-panel {
  display: flex;
  flex-direction: column;
  gap: 8px;
  height: 100%;
  padding-right: 4px;
}

.top-grid {
  display: grid;
  grid-template-columns: 1fr 1.15fr;
  gap: 8px;
}

.debuff-card { background: #2b1a0e; border-color: #f59e0b; }

.card {
  background: var(--bg-panel);
  border: 1px solid var(--border-pixel);
  border-radius: 6px;
  padding: 8px;
}

.card-title {
  font-size: 11px;
  color: var(--accent-cyan);
  margin-bottom: 6px;
  font-weight: 700;
}

.skill-bar-title {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 6px;
}

.skill-rule-tip {
  font-size: 10px;
  color: #94a3b8;
  font-weight: 400;
}

.radar-svg {
  width: 100%;
  max-height: 162px;
  display: block;
}

.forage-toggle {
  display: flex;
  align-items: center;
  gap: 5px;
  margin-top: 5px;
  font-size: 10px;
  color: #a7f3d0;
  cursor: pointer;
}

.mega-grid {
  display: grid;
  grid-template-columns: repeat(6, 1fr);
  gap: 4px;
}

.mega-cell {
  background: #0b111c;
  border: 1px solid #24334a;
  border-radius: 4px;
  padding: 4px;
  text-align: center;
}

.mega-cell span { display: block; font-size: 9px; font-weight: 700; }
.mega-cell b { font-size: 11px; }

.metric-row {
  display: flex;
  justify-content: space-between;
  font-size: 11px;
  padding: 2px 0;
  border-bottom: 1px dashed #1e293b;
}

.sub-head {
  font-size: 10px;
  color: var(--text-dim);
  margin-top: 7px;
  margin-bottom: 4px;
}

.pool-head {
  margin-top: 10px;
  padding-top: 6px;
  border-top: 1px dashed #24324a;
}

.tag-list {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}

.flavor-pill {
  border-color: #38bdf8;
  color: #bae6fd;
}

.pill {
  font-size: 10px;
  padding: 1px 6px;
  border: 1px solid #354766;
  border-radius: 3px;
  background: #172031;
}

.muted {
  color: #64748b;
  font-size: 11px;
}

.organ-list { display: flex; flex-direction: column; gap: 5px; }
.organ-item { background: #0c1320; border: 1px solid #24324a; border-left: 3px solid #38bdf8; border-radius: 4px; padding: 5px 7px; }
.organ-head { display: flex; justify-content: space-between; align-items: center; margin-bottom: 2px; font-size: 11px; }

.skill-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.skill-card {
  background: #0c121e;
  border: 1px solid #24324a;
  border-radius: 4px;
  padding: 6px;
}

.skill-card.equipped {
  border-left: 3px solid #38bdf8;
}

.skill-card.reserve {
  border-style: dashed;
  opacity: 0.92;
}

.skill-head {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 6px;
  margin-bottom: 3px;
}

.skill-ops {
  display: flex;
  align-items: center;
  gap: 4px;
}

.skill-meta {
  font-size: 10px;
  color: #94a3b8;
}

.sk-btn {
  background: #172031;
  color: #cbd5e1;
  border: 1px solid #354766;
  border-radius: 3px;
  padding: 1px 6px;
  font-size: 10px;
  cursor: pointer;
  font-family: inherit;
}

.sk-btn:hover:not(:disabled) {
  border-color: #38bdf8;
  color: #fff;
}

.sk-btn.equip {
  background: #13312a;
  border-color: #4ade80;
  color: #86efac;
}

.sk-btn.danger:hover {
  background: #7f1d1d;
  border-color: #f87171;
  color: #fecaca;
}

.sk-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.skill-desc {
  font-size: 11px;
  color: #cbd5e1;
}

.feed-log {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.feed-item {
  display: grid;
  grid-template-columns: 46px 1fr 56px;
  gap: 6px;
  align-items: center;
  font-size: 11px;
}

.feed-ext {
  font-weight: 700;
  overflow: hidden;
  text-overflow: ellipsis;
}

.feed-txt {
  color: #cbd5e1;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.feed-gain {
  color: #4ade80;
  text-align: right;
  font-weight: 700;
}
</style>
