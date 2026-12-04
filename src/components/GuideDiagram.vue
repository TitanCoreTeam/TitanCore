<template>
  <div
    class="rounded-xl p-5 border transition-colors relative overflow-hidden"
    :class="palette.panel"
    :style="palette.vars"
  >
    <!-- 1. 什么是 AppID + 3 步入库可交互流程图 -->
    <template v-if="variant === 'appid'">
      <div class="flex flex-wrap items-center justify-between gap-3 mb-4">
        <span class="text-sm font-bold tracking-wide font-code" :class="palette.accentText">
          {{ t('docs.diagram.appidHeading') }}
        </span>
        <div class="flex items-center gap-2">
          <button
            v-for="step in appidSteps"
            :key="step.id"
            type="button"
            @click="activeAppidStep = step.id"
            class="px-3.5 py-1.5 rounded-lg text-xs font-bold font-code border transition-all cursor-pointer"
            :class="activeAppidStep === step.id ? palette.stepActive : palette.stepIdle"
          >
            {{ step.label }}
          </button>
        </div>
      </div>

      <div class="rounded-xl p-4 border" :class="palette.stageBg">
        <svg viewBox="0 0 640 144" class="w-full h-auto block select-none" role="img" :aria-label="t('docs.diagram.appidHeading')">
          <!-- Step 1: Steam Store URL -> AppID Extraction -->
          <g v-if="activeAppidStep === 1">
            <rect x="14" y="12" width="612" height="44" rx="10" fill="var(--g-node)" stroke="var(--g-border)" stroke-width="1.2" />
            <circle cx="36" cy="34" r="4" fill="var(--g-muted)" opacity="0.55" />
            <circle cx="50" cy="34" r="4" fill="var(--g-muted)" opacity="0.55" />
            <text x="72" y="39" font-size="13" font-family="monospace" fill="var(--g-muted)">store.steampowered.com/app/</text>
            <rect x="292" y="18" width="84" height="32" rx="7" fill="var(--g-accent-soft)" stroke="var(--g-accent)" stroke-width="1.6" class="guide-pulse-box" />
            <text x="334" y="39" text-anchor="middle" font-size="15" font-weight="700" font-family="monospace" fill="var(--g-accent)">2273420</text>
            <text x="386" y="39" font-size="13" font-family="monospace" fill="var(--g-muted)">/Game_Name/</text>

            <path d="M 334 56 L 334 86" stroke="var(--g-accent)" stroke-width="2" stroke-dasharray="4 4" class="guide-dash-flow" />
            <polygon points="329,82 339,82 334,90" fill="var(--g-accent)" />

            <rect x="108" y="92" width="424" height="40" rx="10" fill="var(--g-node)" stroke="var(--g-accent)" stroke-width="1.3" />
            <text x="130" y="117" font-size="13" font-family="sans-serif" fill="var(--g-muted)">{{ t('docs.diagram.appidSearchBox') }}</text>
            <rect x="338" y="98" width="176" height="28" rx="7" fill="var(--g-accent-soft)" />
            <text x="426" y="117" text-anchor="middle" font-size="13" font-weight="700" font-family="monospace" fill="var(--g-accent)">2273420  ✓</text>
          </g>

          <!-- Step 2: Search -> Protocol Deploy -> Ready -->
          <g v-else-if="activeAppidStep === 2">
            <rect x="14" y="32" width="170" height="78" rx="12" fill="var(--g-node)" stroke="var(--g-border)" stroke-width="1.2" />
            <text x="99" y="64" text-anchor="middle" font-size="14.5" font-weight="700" fill="var(--g-text)">{{ t('docs.diagram.step2NodeA') }}</text>
            <text x="99" y="88" text-anchor="middle" font-size="12.5" fill="var(--g-muted)">{{ t('docs.diagram.step2NodeASub') }}</text>

            <path d="M 188 71 L 230 71" stroke="var(--g-accent)" stroke-width="2" stroke-dasharray="5 4" class="guide-dash-flow" />
            <polygon points="226,66 226,76 234,71" fill="var(--g-accent)" />

            <rect x="236" y="28" width="168" height="86" rx="12" fill="var(--g-accent-soft)" stroke="var(--g-accent)" stroke-width="1.5" />
            <text x="320" y="64" text-anchor="middle" font-size="15" font-weight="700" fill="var(--g-accent)">{{ t('docs.diagram.step2NodeB') }}</text>
            <text x="320" y="88" text-anchor="middle" font-size="12.5" fill="var(--g-text)">{{ t('docs.diagram.step2NodeBSub') }}</text>

            <path d="M 408 71 L 450 71" stroke="var(--g-accent)" stroke-width="2" stroke-dasharray="5 4" class="guide-dash-flow" />
            <polygon points="446,66 446,76 454,71" fill="var(--g-accent)" />

            <rect x="456" y="32" width="170" height="78" rx="12" fill="var(--g-node)" stroke="var(--g-sec)" stroke-width="1.3" />
            <text x="541" y="64" text-anchor="middle" font-size="14.5" font-weight="700" fill="var(--g-sec)">{{ t('docs.diagram.step2NodeC') }}</text>
            <text x="541" y="88" text-anchor="middle" font-size="12.5" fill="var(--g-muted)">{{ t('docs.diagram.step2NodeCSub') }}</text>
          </g>

          <!-- Step 3: Launch from TC / Steam -->
          <g v-else>
            <rect x="34" y="28" width="234" height="86" rx="12" fill="var(--g-node)" stroke="var(--g-accent)" stroke-width="1.4" />
            <text x="151" y="64" text-anchor="middle" font-size="15" font-weight="700" fill="var(--g-text)">{{ t('docs.diagram.step3NodeA') }}</text>
            <text x="151" y="88" text-anchor="middle" font-size="12.5" fill="var(--g-accent)">{{ t('docs.diagram.step3NodeASub') }}</text>

            <path d="M 274 71 L 364 71" stroke="var(--g-sec)" stroke-width="2" stroke-dasharray="5 4" class="guide-dash-flow" />
            <polygon points="360,66 360,76 368,71" fill="var(--g-sec)" />

            <rect x="372" y="28" width="234" height="86" rx="12" fill="var(--g-accent-soft)" stroke="var(--g-sec)" stroke-width="1.5" />
            <text x="489" y="64" text-anchor="middle" font-size="15" font-weight="700" fill="var(--g-sec)">{{ t('docs.diagram.step3NodeB') }}</text>
            <text x="489" y="88" text-anchor="middle" font-size="12.5" fill="var(--g-text)">{{ t('docs.diagram.step3NodeBSub') }}</text>
          </g>
        </svg>
      </div>

      <p class="mt-3.5 text-sm leading-relaxed" :class="palette.mutedText">
        {{ activeAppidCaption }}
      </p>
    </template>

    <!-- 2. 安全防线示意图：纯净模式 0 污染 + 大小号隔离 -->
    <template v-else-if="variant === 'safety'">
      <div class="flex flex-wrap items-center justify-between gap-2 mb-4">
        <span class="text-sm font-bold tracking-wide font-code" :class="palette.accentText">
          {{ t('docs.diagram.safetyHeading') }}
        </span>
        <span class="text-xs font-code px-3 py-1 rounded-full border" :class="ostMode === 'pure' ? palette.badgeOk : palette.badgeNeutral">
          {{ ostMode === 'pure' ? t('docs.diagram.safetyPureOn') : t('docs.diagram.safetyPureOff') }}
          <template v-if="typeof gateActiveCount === 'number'">
            · {{ gateActiveCount > 0 ? t('docs.diagram.safetyGateOn', { count: gateActiveCount }) : t('docs.diagram.safetyGateGlobal') }}
          </template>
        </span>
      </div>

      <div class="rounded-xl p-4 border" :class="palette.stageBg">
        <svg viewBox="0 0 640 168" class="w-full h-auto block select-none" role="img" :aria-label="t('docs.diagram.safetyHeading')">
          <!-- Top Steam Root Shield -->
          <rect x="110" y="10" width="420" height="40" rx="10" fill="var(--g-node)" stroke="var(--g-sec)" stroke-width="1.4" />
          <text x="320" y="35" text-anchor="middle" font-size="14" font-weight="700" fill="var(--g-sec)">
            {{ t('docs.diagram.safetySteamClean') }}
          </text>

          <!-- Branch Lines -->
          <path d="M 225 50 L 160 80" stroke="var(--g-sec)" stroke-width="1.8" stroke-dasharray="4 4" class="guide-dash-flow" />
          <path d="M 415 50 L 480 80" stroke="var(--g-accent)" stroke-width="1.8" stroke-dasharray="4 4" class="guide-dash-flow" />

          <!-- Left Lane: Main Account Isolated -->
          <rect x="18" y="82" width="284" height="76" rx="12" fill="var(--g-node)" stroke="var(--g-sec)" stroke-width="1.3" />
          <text x="160" y="113" text-anchor="middle" font-size="14.5" font-weight="700" fill="var(--g-sec)">
            {{ t('docs.diagram.safetyMainAcc') }}
          </text>
          <text x="160" y="138" text-anchor="middle" font-size="12.5" fill="var(--g-muted)">
            {{ t('docs.diagram.safetyMainAccSub') }}
          </text>

          <!-- Right Lane: Alt Account Protected -->
          <rect x="338" y="82" width="284" height="76" rx="12" fill="var(--g-accent-soft)" stroke="var(--g-accent)" stroke-width="1.3" />
          <text x="480" y="113" text-anchor="middle" font-size="14.5" font-weight="700" fill="var(--g-accent)">
            {{ t('docs.diagram.safetyAltAcc') }}
          </text>
          <text x="480" y="138" text-anchor="middle" font-size="12.5" fill="var(--g-text)">
            {{ t('docs.diagram.safetyAltAccSub') }}
          </text>
        </svg>
      </div>

      <div class="mt-3.5 text-sm leading-relaxed flex flex-wrap items-center gap-2.5" :class="palette.mutedText">
        <span class="px-2.5 py-0.5 rounded border font-code font-bold text-xs" :class="palette.pathPill">{{ t('docs.paths.systemCore') }}</span>
        <span>{{ t('docs.diagram.safetyHint') }}</span>
      </div>
    </template>

    <!-- 3. 免费全开能力（3×3 整齐网格）+ 三档透明权益矩阵 -->
    <template v-else-if="variant === 'tiers'">
      <div class="flex flex-wrap items-center justify-between gap-2 mb-3.5">
        <span class="text-sm font-bold tracking-wide font-code" :class="palette.accentText">
          {{ t('docs.diagram.tiersFreeHeading') }}
        </span>
        <span class="text-xs font-code px-3 py-1 rounded-full border" :class="palette.badgeOk">
          GitHub Open Source · 100% Free Core
        </span>
      </div>

      <div class="grid grid-cols-1 sm:grid-cols-3 gap-2.5 mb-4">
        <span
          v-for="item in freeCoreItems"
          :key="item"
          class="text-sm font-bold px-3.5 py-2 rounded-lg border text-center"
          :class="palette.freeChip"
        >
          ✓ {{ item }}
        </span>
      </div>

      <p class="text-sm leading-relaxed mb-4" :class="palette.mutedText">
        {{ t('docs.diagram.tiersCostExplain') }}
      </p>

      <div class="grid grid-cols-1 md:grid-cols-3 gap-3.5">
        <div
          v-for="col in tierCards"
          :key="col.id"
          class="rounded-xl p-4 border flex flex-col justify-between transition-all"
          :class="col.cardClass"
        >
          <div>
            <div class="flex items-center justify-between mb-3">
              <span class="text-base font-bold" :class="col.titleClass">{{ col.title }}</span>
              <span class="text-xs font-code px-2 py-0.5 rounded border" :class="col.tagClass">{{ col.tag }}</span>
            </div>
            <ul class="space-y-2 text-sm leading-relaxed" :class="palette.mutedText">
              <li v-for="pt in col.points" :key="pt" class="flex items-start gap-2">
                <span :class="col.dotClass">•</span>
                <span>{{ pt }}</span>
              </li>
            </ul>
          </div>
          <div class="mt-3.5 pt-3 border-t text-xs font-code" :class="[palette.divider, col.footClass]">
            {{ col.foot }}
          </div>
        </div>
      </div>
    </template>

    <!-- 4. 日常赞助 / 永久赞助 专属交互流转图 -->
    <template v-else-if="variant === 'perks'">
      <div class="flex flex-wrap items-center justify-between gap-3 mb-4">
        <span class="text-sm font-bold tracking-wide font-code" :class="palette.accentText">
          {{ tier >= 2 ? t('docs.diagram.perksLv2Heading') : t('docs.diagram.perksLv1Heading') }}
        </span>
        <div class="flex items-center gap-2">
          <button
            type="button"
            @click="activePerkTab = 'primary'"
            class="px-3.5 py-1.5 rounded-lg text-xs font-bold font-code border transition-all cursor-pointer"
            :class="activePerkTab === 'primary' ? palette.stepActive : palette.stepIdle"
          >
            {{ tier >= 2 ? t('docs.diagram.perksTabDenuvo') : t('docs.diagram.perksTabPatch') }}
          </button>
          <button
            type="button"
            @click="activePerkTab = 'cloud'"
            class="px-3.5 py-1.5 rounded-lg text-xs font-bold font-code border transition-all cursor-pointer"
            :class="activePerkTab === 'cloud' ? palette.stepActive : palette.stepIdle"
          >
            {{ t('docs.diagram.perksTabCloud') }}
          </button>
        </div>
      </div>

      <div class="rounded-xl p-4 border" :class="palette.stageBg">
        <svg viewBox="0 0 640 128" class="w-full h-auto block select-none" role="img">
          <rect x="14" y="22" width="170" height="82" rx="12" fill="var(--g-node)" stroke="var(--g-border)" stroke-width="1.2" />
          <text x="99" y="56" text-anchor="middle" font-size="14.5" font-weight="700" fill="var(--g-text)">{{ perkFlow.n1 }}</text>
          <text x="99" y="80" text-anchor="middle" font-size="12.5" fill="var(--g-muted)">{{ perkFlow.n1Sub }}</text>

          <path d="M 188 63 L 230 63" stroke="var(--g-accent)" stroke-width="2" stroke-dasharray="5 4" class="guide-dash-flow" />
          <polygon points="226,58 226,68 234,63" fill="var(--g-accent)" />

          <rect x="236" y="18" width="168" height="90" rx="12" fill="var(--g-accent-soft)" stroke="var(--g-accent)" stroke-width="1.5" />
          <text x="320" y="55" text-anchor="middle" font-size="14.5" font-weight="700" fill="var(--g-accent)">{{ perkFlow.n2 }}</text>
          <text x="320" y="80" text-anchor="middle" font-size="12.5" fill="var(--g-text)">{{ perkFlow.n2Sub }}</text>

          <path d="M 408 63 L 450 63" stroke="var(--g-sec)" stroke-width="2" stroke-dasharray="5 4" class="guide-dash-flow" />
          <polygon points="446,58 446,68 454,63" fill="var(--g-sec)" />

          <rect x="456" y="22" width="170" height="82" rx="12" fill="var(--g-node)" stroke="var(--g-sec)" stroke-width="1.4" />
          <text x="541" y="56" text-anchor="middle" font-size="14.5" font-weight="700" fill="var(--g-sec)">{{ perkFlow.n3 }}</text>
          <text x="541" y="80" text-anchor="middle" font-size="12.5" fill="var(--g-muted)">{{ perkFlow.n3Sub }}</text>
        </svg>
      </div>

      <div class="mt-3.5 text-sm leading-relaxed flex flex-wrap items-center gap-2.5" :class="palette.mutedText">
        <span class="px-2.5 py-0.5 rounded border font-code font-bold text-xs" :class="palette.pathPill">{{ perkFlow.pathHint }}</span>
        <span>{{ perkFlow.caption }}</span>
      </div>
    </template>
  </div>
</template>

<script setup lang="ts">
import { ref, computed } from 'vue'
import { t } from '../i18n'
import { useTheme } from '../composables/useTheme'

const props = withDefaults(defineProps<{
  variant: 'appid' | 'safety' | 'tiers' | 'perks'
  tier?: number
  ostMode?: string
  gateActiveCount?: number
}>(), {
  tier: 0,
  ostMode: 'pure',
  gateActiveCount: 0
})

const { currentTheme } = useTheme()
const activeAppidStep = ref<1 | 2 | 3>(1)
const activePerkTab = ref<'primary' | 'cloud'>('primary')

const palette = computed(() => {
  if (currentTheme.value === 'paper') {
    return {
      panel: 'bg-[#f6f0e1]/85 border-[#5a4e38]/15',
      stageBg: 'bg-[#fffdf7] border-[#5a4e38]/12',
      accentText: 'text-[#3f5b32]',
      mutedText: 'text-[#6b6251]',
      divider: 'border-[#5a4e38]/12',
      stepActive: 'bg-[#f2dfb4] text-[#352d1e] border-[#d4b77b]',
      stepIdle: 'bg-[#fffdf7] text-[#6b6251] border-[#5a4e38]/15 hover:text-[#353024]',
      badgeOk: 'bg-[#eef4e8] text-[#3f5b32] border-[#c7d8b8]',
      badgeNeutral: 'bg-[#fffdf7] text-[#7d5619] border-[#e4cca0]',
      pathPill: 'bg-[#eef4e8] text-[#3f5b32] border-[#c7d8b8]',
      freeChip: 'bg-[#fffdf7] text-[#3f5b32] border-[#c7d8b8]',
      tierCardBase: 'bg-[#fffdf7] border-[#5a4e38]/15',
      tierCardLv1: 'bg-[#fffdf7] border-[#c7d8b8]',
      tierCardLv2: 'bg-[#fbf3df]/80 border-[#d4b77b]',
      vars: {
        '--g-accent': '#667b48',
        '--g-accent-soft': 'rgba(102, 123, 72, 0.14)',
        '--g-sec': '#a87628',
        '--g-node': '#f6f0e1',
        '--g-border': 'rgba(90, 78, 56, 0.25)',
        '--g-text': '#353024',
        '--g-muted': '#6b6251'
      }
    }
  }
  if (currentTheme.value === 'anime') {
    return {
      panel: 'bg-pink-50/45 border-[#ffd6e7]',
      stageBg: 'bg-white border-pink-100',
      accentText: 'text-[#ff66b2]',
      mutedText: 'text-[#554c66]',
      divider: 'border-pink-100',
      stepActive: 'bg-gradient-to-r from-[#ff7eb3] to-[#ff98c3] text-white border-transparent shadow-sm',
      stepIdle: 'bg-white text-[#8a6a7b] border-pink-200 hover:text-[#ff66b2]',
      badgeOk: 'bg-emerald-50 text-emerald-700 border-emerald-200',
      badgeNeutral: 'bg-amber-50 text-amber-700 border-amber-200',
      pathPill: 'bg-pink-50 text-[#be185d] border-pink-200',
      freeChip: 'bg-white text-[#be185d] border-pink-200',
      tierCardBase: 'bg-white border-slate-200',
      tierCardLv1: 'bg-white border-pink-200',
      tierCardLv2: 'bg-gradient-to-b from-[#fff7fa] to-[#fffbeb] border-[#f59e0b]/45',
      vars: {
        '--g-accent': '#ff66b2',
        '--g-accent-soft': 'rgba(255, 102, 178, 0.12)',
        '--g-sec': '#0ea5e9',
        '--g-node': '#fff7fa',
        '--g-border': 'rgba(255, 133, 179, 0.4)',
        '--g-text': '#1e192b',
        '--g-muted': '#64748b'
      }
    }
  }
  if (currentTheme.value === 'minimal') {
    return {
      panel: 'bg-white/[0.04] border-white/15',
      stageBg: 'bg-[#070b14]/70 border-white/10',
      accentText: 'text-sky-300',
      mutedText: 'text-slate-300',
      divider: 'border-white/10',
      stepActive: 'bg-white/18 text-white border-white/35',
      stepIdle: 'bg-white/5 text-slate-400 border-white/10 hover:text-white',
      badgeOk: 'bg-sky-500/15 text-sky-200 border-sky-300/35',
      badgeNeutral: 'bg-amber-500/15 text-amber-200 border-amber-300/35',
      pathPill: 'bg-white/10 text-sky-200 border-white/20',
      freeChip: 'bg-white/5 text-slate-200 border-white/15',
      tierCardBase: 'bg-white/[0.03] border-white/12',
      tierCardLv1: 'bg-white/[0.05] border-sky-300/30',
      tierCardLv2: 'bg-white/[0.08] border-sky-200/45 shadow-[0_0_20px_rgba(186,230,253,0.12)]',
      vars: {
        '--g-accent': '#bae6fd',
        '--g-accent-soft': 'rgba(186, 230, 253, 0.14)',
        '--g-sec': '#34d399',
        '--g-node': '#0e1526',
        '--g-border': 'rgba(255, 255, 255, 0.22)',
        '--g-text': '#f8fafc',
        '--g-muted': '#94a3b8'
      }
    }
  }
  return {
    panel: 'bg-white/[0.03] border-white/10',
    stageBg: 'bg-[#09090d] border-white/10',
    accentText: 'text-[#00f3ff]',
    mutedText: 'text-gray-300',
    divider: 'border-white/10',
    stepActive: 'bg-[#00f3ff]/15 text-[#00f3ff] border-[#00f3ff]/45',
    stepIdle: 'bg-white/5 text-gray-400 border-white/10 hover:text-white',
    badgeOk: 'bg-emerald-500/10 text-emerald-300 border-emerald-500/30',
    badgeNeutral: 'bg-yellow-500/10 text-yellow-300 border-yellow-500/30',
    pathPill: 'bg-[#00f3ff]/10 text-[#00f3ff] border-[#00f3ff]/30',
    freeChip: 'bg-white/[0.04] text-gray-200 border-white/12',
    tierCardBase: 'bg-white/[0.03] border-white/10',
    tierCardLv1: 'bg-[#00f3ff]/[0.04] border-[#00f3ff]/30',
    tierCardLv2: 'bg-gradient-to-b from-[#fbbf24]/[0.07] to-[#00f3ff]/[0.05] border-[#fbbf24]/45',
    vars: {
      '--g-accent': '#00f3ff',
      '--g-accent-soft': 'rgba(0, 243, 255, 0.12)',
      '--g-sec': '#34d399',
      '--g-node': '#12131c',
      '--g-border': 'rgba(255, 255, 255, 0.18)',
      '--g-text': '#f3f4f6',
      '--g-muted': '#9ca3af'
    }
  }
})

const appidSteps = computed(() => [
  { id: 1 as const, label: t('docs.diagram.step1Pill') },
  { id: 2 as const, label: t('docs.diagram.step2Pill') },
  { id: 3 as const, label: t('docs.diagram.step3Pill') }
])

const activeAppidCaption = computed(() => {
  if (activeAppidStep.value === 1) return t('docs.diagram.step1Caption')
  if (activeAppidStep.value === 2) return t('docs.diagram.step2Caption')
  return t('docs.diagram.step3Caption')
})

const freeCoreItems = computed(() => [
  t('docs.diagram.freeItem1'),
  t('docs.diagram.freeItem2'),
  t('docs.diagram.freeItem3'),
  t('docs.diagram.freeItem4'),
  t('docs.diagram.freeItem5'),
  t('docs.diagram.freeItem6'),
  t('docs.diagram.freeItem7'),
  t('docs.diagram.freeItem8'),
  t('docs.diagram.freeItem9')
])

const tierCards = computed(() => [
  {
    id: 'lv0',
    title: t('docs.diagram.tier0Title'),
    tag: t('docs.diagram.tier0Tag'),
    cardClass: palette.value.tierCardBase,
    titleClass: currentTheme.value === 'paper' ? 'text-[#353024]' : currentTheme.value === 'anime' ? 'text-[#1e192b]' : 'text-white',
    tagClass: palette.value.badgeOk,
    dotClass: palette.value.accentText,
    footClass: palette.value.mutedText,
    points: [t('docs.diagram.tier0P1'), t('docs.diagram.tier0P2'), t('docs.diagram.tier0P3')],
    foot: t('docs.diagram.tier0Foot')
  },
  {
    id: 'lv1',
    title: t('docs.diagram.tier1Title'),
    tag: t('docs.diagram.tier1Tag'),
    cardClass: palette.value.tierCardLv1,
    titleClass: palette.value.accentText,
    tagClass: palette.value.pathPill,
    dotClass: palette.value.accentText,
    footClass: palette.value.accentText,
    points: [t('docs.diagram.tier1P1'), t('docs.diagram.tier1P2'), t('docs.diagram.tier1P3')],
    foot: t('docs.diagram.tier1Foot')
  },
  {
    id: 'lv2',
    title: t('docs.diagram.tier2Title'),
    tag: t('docs.diagram.tier2Tag'),
    cardClass: palette.value.tierCardLv2,
    titleClass: currentTheme.value === 'paper' ? 'text-[#7d5619]' : currentTheme.value === 'anime' ? 'text-[#be185d]' : currentTheme.value === 'minimal' ? 'text-white' : 'text-[#fde68a]',
    tagClass: currentTheme.value === 'paper' ? 'bg-[#f7e9c6] text-[#6d4512] border-[#b78532]/50' : currentTheme.value === 'anime' ? 'bg-amber-50 text-[#be185d] border-[#f59e0b]/45' : currentTheme.value === 'minimal' ? 'bg-white/15 text-white border-sky-200/45' : 'bg-[#fbbf24]/15 text-[#fde68a] border-[#fbbf24]/50',
    dotClass: currentTheme.value === 'paper' ? 'text-[#a87628]' : 'text-amber-400',
    footClass: currentTheme.value === 'paper' ? 'text-[#7d5619]' : currentTheme.value === 'anime' ? 'text-[#be185d]' : 'text-amber-300',
    points: [t('docs.diagram.tier2P1'), t('docs.diagram.tier2P2'), t('docs.diagram.tier2P3'), t('docs.diagram.tier2P4')],
    foot: t('docs.diagram.tier2Foot')
  }
])

const perkFlow = computed(() => {
  if (activePerkTab.value === 'cloud') {
    return {
      n1: t('docs.diagram.cloudN1'),
      n1Sub: t('docs.diagram.cloudN1Sub'),
      n2: t('docs.diagram.cloudN2'),
      n2Sub: t('docs.diagram.cloudN2Sub'),
      n3: props.tier >= 2 ? t('docs.diagram.cloudN3Lv2') : t('docs.diagram.cloudN3Lv1'),
      n3Sub: t('docs.diagram.cloudN3Sub'),
      pathHint: t('docs.paths.cloudSave'),
      caption: props.tier >= 2 ? t('docs.diagram.cloudCaptionLv2') : t('docs.diagram.cloudCaptionLv1')
    }
  }
  if (props.tier >= 2) {
    return {
      n1: t('docs.diagram.denuvoN1'),
      n1Sub: t('docs.diagram.denuvoN1Sub'),
      n2: t('docs.diagram.denuvoN2'),
      n2Sub: t('docs.diagram.denuvoN2Sub'),
      n3: t('docs.diagram.denuvoN3'),
      n3Sub: t('docs.diagram.denuvoN3Sub'),
      pathHint: t('docs.paths.library'),
      caption: t('docs.diagram.denuvoCaption')
    }
  }
  return {
    n1: t('docs.diagram.patchN1'),
    n1Sub: t('docs.diagram.patchN1Sub'),
    n2: t('docs.diagram.patchN2'),
    n2Sub: t('docs.diagram.patchN2Sub'),
    n3: t('docs.diagram.patchN3'),
    n3Sub: t('docs.diagram.patchN3Sub'),
    pathHint: t('docs.paths.library'),
    caption: t('docs.diagram.patchCaption')
  }
})
</script>

<style scoped>
.guide-dash-flow {
  animation: guideDashMove 1.8s linear infinite;
}
.guide-pulse-box {
  animation: guideSoftPulse 2.4s ease-in-out infinite;
}
@keyframes guideDashMove {
  to {
    stroke-dashoffset: -16;
  }
}
@keyframes guideSoftPulse {
  0%, 100% {
    opacity: 0.85;
  }
  50% {
    opacity: 1;
  }
}
:global(html.performance-mode) .guide-dash-flow,
:global(html.performance-mode) .guide-pulse-box {
  animation: none !important;
}
</style>
