<!-- 文件名: src/themes/minimal/TechGameCard.vue -->
<!-- 未来主题 (Future · VisionOS 空间流体光学悬浮卡 Spatial Fluid Glass Card) -->
<template>
  <div 
    ref="cardRootRef"
    class="tech-card-root group relative w-full cursor-pointer select-none z-0 hover:z-20"
    @mouseenter="handleCardMouseEnter"
    @mousemove="handleCardMouseMove"
    @mouseleave="handleCardMouseLeave"
    @wheel.passive="handleCardWheel"
    @click="emit('action')"
    @contextmenu.prevent="emit('contextmenu', { id, x: $event.clientX, y: $event.clientY, title, type, installed: isInstalled, path: '' })"
    role="button"
    tabindex="0"
  >
    <!-- 卡片主体：方案 B 极简无框深空悬浮影院卡 -->
    <div 
      ref="cardBodyRef"
      class="tech-card-body isolate relative w-full rounded-[16px] overflow-hidden flex flex-col justify-end transition-[transform,box-shadow,border-color] duration-300 ease-out"
      :style="{
        aspectRatio: '2 / 3',
        background: '#0d111a',
        border: isHovered ? '1px solid rgba(224, 242, 254, 0.62)' : '1px solid rgba(255, 255, 255, 0.13)',
        boxShadow: isHovered
          ? '0 26px 52px -12px rgba(0, 0, 0, 0.92), 0 0 24px rgba(186, 230, 253, 0.18), inset 0 1.5px 1px rgba(255, 255, 255, 0.72)'
          : '0 18px 38px -12px rgba(0, 0, 0, 0.82), inset 0 1px 0 rgba(255, 255, 255, 0.24)'
      }"
    >
      <!-- 1. 全画幅封面海报：2:3 严丝合缝铺满整张空间卡 -->
      <div class="absolute inset-0 overflow-hidden rounded-[16px] bg-[#060912]" style="clip-path: inset(0 round 16px);">
        <TitanImage 
          :id="id" 
          :src="image" 
          :local-steam-first="localSteamFirst"
          class="w-full h-full object-cover transition-transform duration-500 ease-out"
          :class="isNoticeLogo ? 'scale-[1.18] group-hover:scale-[1.24]' : 'group-hover:scale-105'"
        />
        <!-- 顶部冷银镜面边缘高光 -->
        <div class="absolute inset-x-0 top-0 h-8 bg-gradient-to-b from-white/14 to-transparent pointer-events-none"></div>
        <!-- 底部深海渐层 -->
        <div class="absolute inset-x-0 bottom-0 h-28 bg-gradient-to-t from-[#04060b]/92 via-[#04060b]/40 to-transparent pointer-events-none"></div>
      </div>

      <!-- 2. 悬停冷银柔和折射聚光灯 (固定尺寸图层纯平移，零重绘) -->
      <div
        class="pointer-events-none absolute inset-0 rounded-[16px] overflow-hidden transition-opacity duration-300 z-10"
        :class="isHovered ? 'opacity-100' : 'opacity-0'"
      >
        <div
          ref="spotRef"
          class="absolute top-0 left-0 w-[440px] h-[440px] rounded-full pointer-events-none"
          style="background: radial-gradient(circle, rgba(224, 242, 254, 0.16) 0%, rgba(186, 230, 253, 0.06) 45%, transparent 78%);"
        ></div>
      </div>

      <!-- 3. 左上角空间胶囊徽标 (搜索结果优先显示类型微标，绝不显示 GATEWAY) -->
      <div
        v-if="cardTypeBadge"
        class="absolute top-3 left-3 z-30 inline-flex items-center px-2 py-0.5 rounded-[6px] text-[10.5px] leading-none tracking-wide border select-none pointer-events-none"
        :class="cardTypeBadgeClass"
      >{{ cardTypeBadge.label }}</div>
      <div 
        v-else-if="badgeText"
        class="absolute top-3 left-3 z-30 inline-flex items-center gap-1 px-2.5 py-1 rounded-[7px] text-[10.5px] font-semibold leading-none tracking-wide select-none"
        :style="badgeStyle"
      >
        <span>{{ badgeText }}</span>
      </div>

      <!-- 4. 底部片名 + 极简状态光珠 + 空间发射台 -->
      <div class="relative z-20 px-3.5 pb-3 pt-2 flex flex-col justify-end pointer-events-none">
        <div class="flex items-center justify-between gap-2">
          <h3 
            class="text-white/95 font-bold text-[14.5px] leading-snug truncate tracking-wide [text-shadow:0_2px_8px_rgba(0,0,0,0.92)] font-sans transition-colors duration-200 group-hover:text-white flex-1"
            :title="title"
          >
            {{ title }}
          </h3>
          <!-- 微型冷银状态光珠 -->
          <span 
            v-if="isInstalled || isInLibrary"
            class="w-2 h-2 rounded-full transition-colors flex-shrink-0"
            :class="isInstalled ? 'bg-[#bae6fd] shadow-[0_0_8px_#bae6fd]' : 'bg-white/75 shadow-[0_0_6px_rgba(255,255,255,0.65)]'"
            :title="isInstalled ? t('library.statusDeployed') : t('library.statusCollected')"
          ></span>
        </div>

        <div 
          v-if="canShowLaunchButton"
          class="h-0 opacity-0 translate-y-2 group-hover:h-9 group-hover:opacity-100 group-hover:translate-y-0 group-hover:mt-2 transition-all duration-300 ease-out pointer-events-auto"
        >
          <TitanLaunchButton 
            :status="resolvedLaunchStatus"
            theme="minimal"
            @launch="emit('launch', id)"
          />
        </div>
      </div>

      <!-- 5. 悬停液态纯银操作层 -->
      <div 
        v-if="!hideControls"
        class="absolute inset-0 z-30 opacity-0 group-hover:opacity-100 transition-opacity duration-200 flex items-center justify-center p-4 bg-[#04060b]/62"
      >
        <div class="flex flex-col gap-2 w-full max-w-[154px]">
          <button 
            type="button"
            @click.stop="emit('action')"
            class="w-full py-2 px-3 rounded-full text-[12.5px] font-bold tracking-wide text-center transition-all cursor-pointer active:scale-95 text-[#050811] hover:brightness-105"
            :class="isInstalling ? 'animate-pulse' : ''"
            style="
              background: linear-gradient(135deg, rgba(255, 255, 255, 0.94) 0%, rgba(200, 230, 255, 0.92) 100%);
              border: 1px solid rgba(255, 255, 255, 0.75);
              box-shadow: 0 8px 20px rgba(0, 0, 0, 0.48), inset 0 1px 0.5px rgba(255, 255, 255, 0.9);
            "
          >
            {{ primaryButtonText }}
          </button>
          <button 
            type="button"
            v-if="type !== 'collection' && type !== 'sharegame' && !isNotice"
            @click.stop="emit('collect')"
            class="w-full py-1.5 px-3 rounded-full text-[12px] font-semibold tracking-wide text-center transition-all cursor-pointer active:scale-95"
            :style="isInLibrary 
              ? 'background: rgba(186, 230, 253, 0.22); border: 1px solid rgba(224, 242, 254, 0.5); color: #F0F9FF; box-shadow: inset 0 1px 0.5px rgba(255, 255, 255, 0.35);' 
              : 'background: rgba(10, 14, 24, 0.65); border: 1px solid rgba(255, 255, 255, 0.28); color: #FFFFFF; box-shadow: inset 0 1px 0.5px rgba(255, 255, 255, 0.3);'"
          >
            {{ isInLibrary ? t('card.inLibrary') : `+ ${t('card.collect')}` }}
          </button>
        </div>
      </div>

    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, onUnmounted } from 'vue'
import TitanImage from '../../components/TitanImage.vue'
import TitanLaunchButton from '../../components/TitanLaunchButton.vue'
import { useLibraryStore } from '../../stores/libraryStore'
import { t } from '../../i18n'
import { resolveCardTypeBadge } from '../../utils/appTypeBadge'

const props = defineProps<{
  id: string
  title: string
  tags?: string[]
  image: string
  type?: string
  appType?: string | number | null
  showTypeBadge?: boolean
  isInLibrary?: boolean
  isInstalled?: boolean
  isInstalling?: boolean
  hideControls?: boolean
  localSteamFirst?: boolean
  showLaunchButton?: boolean
  launchStatus?: 'ready' | 'running'
}>()

const emit = defineEmits<{
  (e: 'action'): void
  (e: 'collect'): void
  (e: 'launch', id: string | number): void
  (e: 'contextmenu', payload: any): void
}>()

const cardRootRef = ref<HTMLElement | null>(null)
const cardBodyRef = ref<HTMLElement | null>(null)
const spotRef = ref<HTMLElement | null>(null)
const isHovered = ref(false)
let cachedRect: DOMRect | null = null
let lastRectAt = 0
let rafId: number | null = null
let lastX = 0
let lastY = 0
const SPOT_HALF = 220

const libraryStore = useLibraryStore()
const resolvedLaunchStatus = computed<'ready' | 'running'>(() => {
  if (props.launchStatus) return props.launchStatus
  return libraryStore.isAppRunning(props.id) ? 'running' : 'ready'
})

const canShowLaunchButton = computed(() => {
  return props.showLaunchButton && props.type === 'titan_protocol' && (libraryStore.prefEnableGameFastLaunch ?? libraryStore.prefEnableCardLaunch)
})

function handleCardWheel() {
  cachedRect = null
  lastRectAt = 0
}

function handleCardMouseEnter() {
  isHovered.value = true
  if (cardRootRef.value) {
    cachedRect = cardRootRef.value.getBoundingClientRect()
    lastRectAt = performance.now()
  }
  if (cardBodyRef.value) {
    cardBodyRef.value.style.transform = 'perspective(1000px) translateY(-6px) scale(1.015)'
  }
  if (spotRef.value && cachedRect) {
    spotRef.value.style.transform = `translate3d(${Math.round(cachedRect.width / 2 - SPOT_HALF)}px, ${Math.round(cachedRect.height / 2 - SPOT_HALF)}px, 0)`
  }
}

function handleCardMouseMove(e: MouseEvent) {
  if (!isHovered.value) isHovered.value = true
  const root = cardRootRef.value
  const el = cardBodyRef.value
  if (!root || !el) return
  const now = performance.now()
  if (!cachedRect || now - lastRectAt > 120) {
    cachedRect = root.getBoundingClientRect()
    lastRectAt = now
  }
  lastX = e.clientX - cachedRect.left
  lastY = e.clientY - cachedRect.top

  if (rafId) return
  rafId = requestAnimationFrame(() => {
    rafId = null
    if (!cachedRect || cachedRect.width <= 0 || cachedRect.height <= 0) return
    const cx = cachedRect.width / 2
    const cy = cachedRect.height / 2
    const nx = Math.max(-1, Math.min(1, (lastX - cx) / cx))
    const ny = Math.max(-1, Math.min(1, (lastY - cy) / cy))
    const rx = -ny * 2.4
    const ry = nx * 2.4
    if (cardBodyRef.value) {
      cardBodyRef.value.style.transform = `perspective(1000px) rotateX(${rx.toFixed(2)}deg) rotateY(${ry.toFixed(2)}deg) translateY(-6px) scale(1.015)`
    }
    if (spotRef.value) {
      spotRef.value.style.transform = `translate3d(${Math.round(lastX - SPOT_HALF)}px, ${Math.round(lastY - SPOT_HALF)}px, 0)`
    }
  })
}

function handleCardMouseLeave() {
  isHovered.value = false
  cachedRect = null
  lastRectAt = 0
  if (rafId) {
    cancelAnimationFrame(rafId)
    rafId = null
  }
  if (cardBodyRef.value) {
    cardBodyRef.value.style.transform = 'none'
  }
}

onUnmounted(() => {
  if (rafId) cancelAnimationFrame(rafId)
})

const primaryButtonText = computed(() => {
  if (props.isInstalling) return t('card.syncing')
  if (props.type === 'collection') return t('card.viewCollection')
  return props.isInstalled ? t('card.launch') : t('card.view')
})

const cardTypeBadge = computed(() => props.showTypeBadge ? resolveCardTypeBadge({ type: props.type, appType: props.appType, title: props.title }) : null)
const cardTypeBadgeClass = computed(() => {
  const kind = cardTypeBadge.value?.kind
  if (kind === 'dlc') return 'font-bold bg-amber-400/95 text-[#1c1300] border-amber-200/80 shadow-sm'
  if (kind === 'music') return 'font-bold bg-fuchsia-500/90 text-white border-fuchsia-200/80 shadow-sm'
  if (kind === 'software') return 'font-bold bg-sky-300/95 text-[#062030] border-sky-100/80 shadow-sm'
  if (kind === 'demo') return 'font-bold bg-teal-300/95 text-[#042420] border-teal-100/80 shadow-sm'
  return 'font-semibold bg-[#080c16]/84 text-slate-200 border-white/20 shadow-sm'
})

const badgeText = computed(() => {
  if (props.type === 'collection') return t('nav.collection')
  const raw = props.tags && props.tags[0] ? props.tags[0] : ''
  if (!raw) return ''
  const upper = raw.toUpperCase()
  if (upper === 'STEAM' || upper === 'TITAN_PROTOCOL' || upper === 'TITAN PROTOCOL' || upper === 'GATEWAY' || upper === 'CANGKU') {
    return ''
  }
  return raw
})

const isCollection = computed(() => props.type === 'collection' || badgeText.value === t('nav.collection'))

const badgeStyle = computed(() => {
  if (isCollection.value) {
    return {
      background: 'linear-gradient(135deg, rgba(251, 146, 60, 0.28) 0%, rgba(236, 72, 153, 0.24) 100%)',
      border: '1px solid rgba(253, 186, 116, 0.55)',
      color: '#FFEDD5',
      boxShadow: '0 4px 12px rgba(0, 0, 0, 0.35), inset 0 1px 0.5px rgba(255, 255, 255, 0.45)'
    }
  }
  return {
    background: 'rgba(8, 12, 22, 0.84)',
    border: '1px solid rgba(255, 255, 255, 0.22)',
    color: '#E2E8F0',
    boxShadow: '0 4px 12px rgba(0, 0, 0, 0.45), inset 0 1px 0 rgba(255, 255, 255, 0.25)'
  }
})

const isNotice = computed(() => props.type === 'notice' || props.type === 'announcement')
const isNoticeLogo = computed(() => isNotice.value && /logo/i.test(props.image || ''))
</script>
