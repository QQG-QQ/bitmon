<script setup lang="ts">
import { computed, ref } from "vue";
import { EvolutionEdge, getDominantAxis, MonsterNode, OUTCOME_META, STAGE_NAMES } from "../types";

const props = defineProps<{
  nodes: MonsterNode[];
  edges: EvolutionEdge[];
  currentNodeId: string;
  aiEnabled: boolean;
  busy: boolean;
}>();

const emit = defineEmits<{
  (e: "devolve", nodeId: string): void;
  (e: "reskin", nodeId: string): void;
  (e: "new-egg"): void;
}>();

const selectedId = ref<string>(props.currentNodeId);

const selectedNode = computed(
  () => props.nodes.find((n) => n.id === selectedId.value) || props.nodes.find((n) => n.id === props.currentNodeId) || props.nodes[0]
);

const layout = computed(() => {
  const byStage = new Map<number, MonsterNode[]>();
  for (const n of props.nodes) {
    const arr = byStage.get(n.stage) || [];
    arr.push(n);
    byStage.set(n.stage, arr);
  }
  const pos = new Map<string, { x: number; y: number }>();
  let maxRow = 1;
  for (const [, arr] of byStage) maxRow = Math.max(maxRow, arr.length);

  const width = Math.max(460, 6 * 96);
  const height = Math.max(210, maxRow * 74 + 34);

  for (const [stage, arr] of byStage.entries()) {
    const x = 48 + stage * 88;
    const stepY = height / (arr.length + 1);
    arr.forEach((n, idx) => {
      pos.set(n.id, { x, y: Math.round(stepY * (idx + 1)) });
    });
  }
  return { pos, width, height };
});

function edgePath(e: EvolutionEdge): string {
  const a = layout.value.pos.get(e.fromNodeId);
  const b = layout.value.pos.get(e.toNodeId);
  if (!a || !b) return "";
  if (e.edgeType === "devolve") {
    const mx = (a.x + b.x) / 2;
    const my = Math.min(a.y, b.y) - 34;
    return `M ${a.x} ${a.y} Q ${mx} ${my} ${b.x} ${b.y}`;
  }
  const cx = (a.x + b.x) / 2;
  return `M ${a.x} ${a.y} C ${cx} ${a.y}, ${cx} ${b.y}, ${b.x} ${b.y}`;
}
</script>

<template>
  <div class="graph-wrap">
    <div class="graph-toolbar">
      <span>网状进化图谱 · 共 {{ nodes.length }} 形态 / {{ edges.length }} 条路线</span>
      <button class="retro-btn" :disabled="busy" @click="emit('new-egg')">+ 孵化新蛋</button>
    </div>

    <div class="graph-canvas scroll-thin">
      <svg :width="layout.width" :height="layout.height">
        <g v-for="e in edges" :key="e.id">
          <path
            :d="edgePath(e)"
            fill="none"
            :stroke="e.edgeType === 'devolve' ? '#f4c454' : e.edgeType === 'mutate' ? '#f43f5e' : e.edgeType === 'shiny' ? '#facc15' : e.edgeType === 'failed' ? '#a8a29e' : e.edgeType === 'overclock' ? '#fb923c' : e.edgeType === 'ancient' ? '#d97706' : e.edgeType === 'miracle' ? '#fef08a' : e.edgeType === 'chimera' ? '#c084fc' : '#4ade80'"
            :stroke-dasharray="e.edgeType === 'evolve' ? '' : '4,3'"
            stroke-width="2"
            opacity="0.82"
          />
        </g>

        <g
          v-for="n in nodes"
          :key="n.id"
          class="graph-node"
          :transform="`translate(${layout.pos.get(n.id)?.x || 0}, ${layout.pos.get(n.id)?.y || 0})`"
          @click="selectedId = n.id"
        >
          <ellipse
            cx="0"
            cy="22"
            rx="18"
            ry="5"
            :fill="n.id === currentNodeId ? 'rgba(74,222,128,0.28)' : n.id === selectedNode?.id ? 'rgba(56,189,248,0.28)' : 'rgba(15,23,42,0.55)'"
          />
          <image
            :href="`data:image/png;base64,${n.spriteB64}`"
            x="-26"
            y="-28"
            width="52"
            height="52"
            style="image-rendering: pixelated"
          />
          <text
            y="36"
            text-anchor="middle"
            :fill="n.id === currentNodeId ? '#4ade80' : n.id === selectedNode?.id ? '#38bdf8' : '#cbd5e1'"
            :font-weight="n.id === currentNodeId || n.id === selectedNode?.id ? '700' : '400'"
            font-size="9"
          >
            S{{ n.stage }} {{ n.speciesName.slice(0, 6) }}
          </text>
        </g>
      </svg>
    </div>

    <div v-if="selectedNode" class="node-detail">
      <img
        class="pixel-img detail-sprite"
        :src="`data:image/png;base64,${selectedNode.spriteB64}`"
        alt="node"
      />
      <div class="detail-info">
        <div class="detail-head">
          <strong>
            {{ selectedNode.speciesName }}
            <template v-if="selectedNode.rareBadges && selectedNode.rareBadges.length > 0">
              <span
                v-for="b in selectedNode.rareBadges"
                :key="b"
                class="outcome-chip"
                :style="{ color: OUTCOME_META[b].color, borderColor: OUTCOME_META[b].color }"
              >{{ OUTCOME_META[b].label }}</span>
            </template>
            <span
              v-else-if="selectedNode.evolutionOutcome && selectedNode.evolutionOutcome !== 'normal'"
              class="outcome-chip"
              :style="{ color: OUTCOME_META[selectedNode.evolutionOutcome].color, borderColor: OUTCOME_META[selectedNode.evolutionOutcome].color }"
            >{{ OUTCOME_META[selectedNode.evolutionOutcome].label }}</span>
          </strong>
          <span class="detail-badge">
            S{{ selectedNode.stage }} {{ STAGE_NAMES[selectedNode.stage] }} · {{ getDominantAxis(selectedNode.ecology) }}
          </span>
        </div>
        <div class="detail-lore">{{ selectedNode.loreText }}</div>
        <div class="detail-actions">
          <button
            class="retro-btn warn"
            :disabled="busy || selectedNode.id === currentNodeId"
            @click="emit('devolve', selectedNode.id)"
          >
            {{ selectedNode.id === currentNodeId ? "当前活跃形态" : "退化/切换至此节点分叉" }}
          </button>
          <button
            class="retro-btn"
            :disabled="busy || !aiEnabled || selectedNode.stage === 0"
            @click="emit('reskin', selectedNode.id)"
          >
            AI 重塑外观
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.graph-wrap {
  display: flex;
  flex-direction: column;
  gap: 8px;
  height: 100%;
}

.graph-toolbar {
  display: flex;
  justify-content: space-between;
  align-items: center;
  color: var(--accent-cyan);
  font-size: 11px;
}

.graph-canvas {
  flex: 1;
  background: #0a1019;
  border: 1px solid var(--border-pixel);
  border-radius: 6px;
  overflow: auto;
}

.graph-node {
  cursor: pointer;
}

.node-detail {
  display: flex;
  gap: 10px;
  background: var(--bg-panel);
  border: 1px solid var(--border-pixel);
  border-radius: 6px;
  padding: 8px;
  align-items: center;
}

.detail-sprite {
  width: 68px;
  height: 68px;
  background: transparent;
  border: none;
  flex-shrink: 0;
}

.detail-info {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.detail-head {
  display: flex;
  justify-content: space-between;
  align-items: center;
}

.outcome-chip {
  margin-left: 6px;
  font-size: 9px;
  padding: 1px 5px;
  border: 1px solid;
  border-radius: 3px;
  font-weight: 400;
}

.detail-badge {
  font-size: 10px;
  color: var(--accent-amber);
}

.detail-lore {
  font-size: 11px;
  color: #94a3b8;
  line-height: 1.35;
}

.detail-actions {
  display: flex;
  gap: 6px;
}
</style>
