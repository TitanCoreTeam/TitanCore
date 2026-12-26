<!-- 文件名: src/themes/anime/AnimeSidebar.vue -->
<!-- Sakura 初樱气泡 · 二次元甜心牛奶果冻悬浮舱 (Sakura Jelly Bubble Rail) -->
<template>
  <aside
    class="anime-sidebar-rail w-[12.25rem] h-[calc(100%-1.75rem)] my-3.5 ml-3.5 flex flex-col items-center select-none flex-shrink-0 z-40 rounded-[24px] p-3 relative"
    style="
      background: linear-gradient(180deg, rgba(255, 253, 254, 0.96) 0%, rgba(255, 247, 251, 0.94) 100%);
      border: 1px solid #f5cde0;
      box-shadow: 0 10px 28px -10px rgba(232, 132, 176, 0.18), inset 0 1px 0 rgba(255, 255, 255, 0.95);
    "
  >
    <!-- 1. 顶部品牌微标：浅樱白瓷小方章 + 扁平白樱花（柔和可爱不抢焦点） -->
    <div class="pb-3 pt-1 flex-shrink-0 flex items-center justify-center cursor-default" title="TitanCore 初樱版">
      <div
        class="w-10 h-10 rounded-[14px] flex items-center justify-center"
        style="
          background: linear-gradient(135deg, #fff5f9 0%, #ffe6f0 100%);
          border: 1px solid #f6cde0;
          box-shadow: inset 0 1px 0 #ffffff;
        "
      >
        <svg width="24" height="24" viewBox="0 0 32 32" fill="none" aria-hidden="true">
          <g transform="translate(16 16)">
            <path d="M0 -11.5C3.6 -11.5 5.4 -7.6 3.5 -3.6C2.4 -1.2 1.1 -0.3 0 -0.2C-1.1 -0.3 -2.4 -1.2 -3.5 -3.6C-5.4 -7.6 -3.6 -11.5 0 -11.5Z" fill="#FFFFFF" stroke="#F3C8DC" stroke-width="0.9" />
            <path d="M0 -11.5C3.6 -11.5 5.4 -7.6 3.5 -3.6C2.4 -1.2 1.1 -0.3 0 -0.2C-1.1 -0.3 -2.4 -1.2 -3.5 -3.6C-5.4 -7.6 -3.6 -11.5 0 -11.5Z" fill="#FFFFFF" stroke="#F3C8DC" stroke-width="0.9" transform="rotate(72)" />
            <path d="M0 -11.5C3.6 -11.5 5.4 -7.6 3.5 -3.6C2.4 -1.2 1.1 -0.3 0 -0.2C-1.1 -0.3 -2.4 -1.2 -3.5 -3.6C-5.4 -7.6 -3.6 -11.5 0 -11.5Z" fill="#FFFFFF" stroke="#F3C8DC" stroke-width="0.9" transform="rotate(144)" />
            <path d="M0 -11.5C3.6 -11.5 5.4 -7.6 3.5 -3.6C2.4 -1.2 1.1 -0.3 0 -0.2C-1.1 -0.3 -2.4 -1.2 -3.5 -3.6C-5.4 -7.6 -3.6 -11.5 0 -11.5Z" fill="#FFFFFF" stroke="#F3C8DC" stroke-width="0.9" transform="rotate(216)" />
            <path d="M0 -11.5C3.6 -11.5 5.4 -7.6 3.5 -3.6C2.4 -1.2 1.1 -0.3 0 -0.2C-1.1 -0.3 -2.4 -1.2 -3.5 -3.6C-5.4 -7.6 -3.6 -11.5 0 -11.5Z" fill="#FFFFFF" stroke="#F3C8DC" stroke-width="0.9" transform="rotate(288)" />
            <!-- Pale rose center stamens -->
            <circle cx="0" cy="0" r="2.2" fill="#FDE4EE" />
            <circle cx="0" cy="0" r="1.0" fill="#F59EC0" />
            <circle cx="0" cy="-4.2" r="0.65" fill="#F59EC0" opacity="0.8" />
            <circle cx="0" cy="-4.2" r="0.65" fill="#F59EC0" opacity="0.8" transform="rotate(72)" />
            <circle cx="0" cy="-4.2" r="0.65" fill="#F59EC0" opacity="0.8" transform="rotate(144)" />
            <circle cx="0" cy="-4.2" r="0.65" fill="#F59EC0" opacity="0.8" transform="rotate(216)" />
            <circle cx="0" cy="-4.2" r="0.65" fill="#F59EC0" opacity="0.8" transform="rotate(288)" />
          </g>
        </svg>
      </div>
    </div>

    <!-- 2. 7 个导航菜单列表：统一左对齐 + 低饱和浅樱雾圆角胶囊 + 右侧平衡小点 -->
    <nav class="flex-1 w-full flex flex-col gap-1.5 min-h-0 overflow-y-auto scrollbar-hide py-1 relative z-10">
      <div
        v-for="item in navItems"
        :key="item.id"
        class="relative w-full flex-shrink-0"
      >
        <button
          type="button"
          @click="goTo(item.id)"
          class="anime-bubble-btn group relative w-full h-10 rounded-[16px] px-3.5 flex items-center gap-3 cursor-pointer select-none transition-all duration-150 active:scale-[0.97]"
          :class="activeId === item.id 
            ? 'text-[#cf3475] font-semibold' 
            : 'border border-transparent text-[#6c4f62] hover:text-[#cf3475] hover:bg-[#fff5f9] hover:border-[#fadbe9] font-medium'"
          :style="activeId === item.id ? {
            background: 'linear-gradient(135deg, #fff0f6 0%, #ffe3ef 100%)',
            border: '1px solid #f6b8d2',
            boxShadow: '0 3px 10px -2px rgba(244, 128, 178, 0.16), inset 0 1px 0 rgba(255, 255, 255, 0.85)'
          } : {}"
        >
          <!-- 导航图标 -->
          <svg 
            width="19" 
            height="19" 
            fill="currentColor" 
            viewBox="0 0 256 256" 
            class="flex-shrink-0 transition-colors duration-150"
            :class="activeId === item.id ? 'text-[#e0528e]' : 'text-[#a6839b] group-hover:text-[#e0528e]'"
          >
            <path :d="item.icon"></path>
          </svg>

          <!-- 字标 -->
          <span class="truncate font-sans tracking-wide leading-none select-none text-[14.5px]">
            {{ item.shortLabel }}
          </span>

          <!-- 右侧平衡指示小点（保持左对齐文字零跳动） -->
          <span
            v-if="activeId === item.id"
            class="ml-auto w-1.5 h-1.5 rounded-full bg-[#f472a8] flex-shrink-0"
          ></span>
        </button>
      </div>
    </nav>

    <!-- 3. 底部看板娘舞台 -->
    <div class="mt-auto pt-2 pb-1 flex-shrink-0 w-full flex flex-col items-center relative z-20">
      <div class="w-full flex justify-center items-end relative min-h-[clamp(108px,19vh,156px)]">
        <MascotGirl class="w-[min(10.5rem,20vh)] pointer-events-auto" />
      </div>

      <!-- 底部柔和白瓷状态丸 -->
      <div 
        class="flex items-center gap-1.5 mt-1 px-3 py-0.5 rounded-full bg-[#fff7fa] border border-[#f5d0e1] text-[11px] font-semibold tracking-wide transition-colors duration-300 cursor-default select-none" 
        :title="statusTooltip"
      >
        <span class="w-1.5 h-1.5 rounded-full transition-colors duration-300" :class="statusDotClass"></span>
        <span :class="statusTextClass">{{ statusText }}</span>
      </div>
    </div>

  </aside>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted } from 'vue'
import { t } from '../../i18n'
import { useAuthStore } from '../../stores/authStore'
import MascotGirl from '../../components/MascotGirl.vue'

const authStore = useAuthStore()

const props = defineProps<{
  activeView: string
  systemStatus?: 'ready' | 'syncing' | 'offline'
}>()

const emit = defineEmits<{
  (e: 'change-view', viewId: string): void
}>()

const activeId = computed(() => props.activeView)

const status = computed(() => props.systemStatus || 'ready')
const statusText = computed(() => {
  if (status.value === 'offline') return t('app.statusOffline')
  if (status.value === 'syncing') return t('app.statusSyncing')
  return t('app.statusReady')
})
const statusTextClass = computed(() => {
  if (status.value === 'offline') return 'text-[#e11d48]'
  if (status.value === 'syncing') return 'text-[#d97706]'
  return 'text-[#8c5878]'
})
const statusDotClass = computed(() => {
  if (status.value === 'offline') return 'bg-[#f43f5e]'
  if (status.value === 'syncing') return 'bg-[#fbbf24] animate-pulse'
  return 'bg-[#ff7eb3]'
})
const statusTooltip = computed(() => `TitanCore: ${statusText.value}`)

const goTo = (id: string) => {
  emit('change-view', id)
}

const CORE_MENU = computed(() => [
  { 
    id: 'discovery', 
    shortLabel: t('nav_short.discovery'), 
    label: t('nav.discovery'), 
    shortcutKey: '1', 
    icon: 'M128,24A104,104,0,1,0,232,128,104.11,104.11,0,0,0,128,24Zm0,192a88,88,0,1,1,88-88A88.1,88.1,0,0,1,128,216Zm88-88a88,88,0,0,1-16.7,52.3L135.5,100.2a8,8,0,0,0-7.7-7.7L54.3,23.3A88,88,0,0,1,216,128Z' 
  },
  { 
    id: 'library', 
    shortLabel: t('nav_short.library'), 
    label: t('nav.library'), 
    shortcutKey: '2', 
    icon: 'M208,24H48A16,16,0,0,0,32,40V216a16,16,0,0,0,16,16H208a16,16,0,0,0,16-16V40A16,16,0,0,0,208,24Zm0,192H48V40H208V216ZM80,72H176V88H80Zm0,48H176v16H80Zm0,48H152v16H80Z' 
  },
  { 
    id: 'transmissions', 
    shortLabel: t('nav_short.transmissions'), 
    label: t('nav.transmissions'), 
    shortcutKey: '3', 
    icon: 'M222.14,105.86l-88-88a8,8,0,0,0-11.32,0l-88,88A8,8,0,0,0,40.49,119.5L88,71.94V184a8,8,0,0,0,16,0V71.94l47.51,47.52a8,8,0,0,0,11.32-11.32ZM216,208H40a8,8,0,0,0,0,16H216a8,8,0,0,0,0-16Z' 
  },
  { 
    id: 'hajimi_beat', 
    shortLabel: t('nav_short.hajimi_beat'), 
    label: t('nav.hajimi_beat'), 
    shortcutKey: '4', 
    icon: 'M140,32V16a8,8,0,0,0-16,0V32A56.06,56.06,0,0,0,68,88v10.66A40.12,40.12,0,0,0,32,138.66V216a16,16,0,0,0,16,16H88a16,16,0,0,0,16-16V138.66A40.12,40.12,0,0,0,68,98.66V88a40,40,0,0,1,80,0v10.66A40.12,40.12,0,0,0,128,138.66V216a16,16,0,0,0,16,16h40a16,16,0,0,0,16-16V138.66a40.12,40.12,0,0,0-36-40V88A56.06,56.06,0,0,0,140,32ZM80,216H48V138.66a24,24,0,0,1,32,0Zm80,0V138.66a24,24,0,0,1,32,0V216Z' 
  },
  { 
    id: 'nexus_gate', 
    shortLabel: t('nav_short.nexus_gate'), 
    label: t('nav.nexus_gate'), 
    shortcutKey: '5', 
    icon: 'M240,112H216.59A88.13,88.13,0,0,0,144,39.41V16a8,8,0,0,0-16,0V39.41A88.13,88.13,0,0,0,55.41,112H32a8,8,0,0,0,0,16H55.41A88.13,88.13,0,0,0,128,200.59V224a8,8,0,0,0,16,0V200.59A88.13,88.13,0,0,0,216.59,128H240a8,8,0,0,0,0-16ZM128,184A72,72,0,1,1,200,112,72.08,72.08,0,0,1,128,184Z' 
  },
  { 
    id: 'uplink', 
    shortLabel: t('nav_short.uplink'), 
    label: t('nav.uplink'), 
    shortcutKey: '6', 
    icon: 'M232,128a104,104,0,1,0-208,0c0-41,23.81-76.41,58.55-92.93a8,8,0,0,1,6.9,14.48C62.09,63.14,44,89.5,44,128a88,88,0,0,0,168,0c0-38.5-18.09-64.86-45.45-78.45a8,8,0,1,1,6.9-14.48C208.19,51.59,232,87,232,128ZM128,64a8,8,0,0,0-8,8v96a8,8,0,0,0,16,0V72A8,8,0,0,0,128,64Z' 
  },
  { 
    id: 'settings', 
    shortLabel: t('nav_short.settings'), 
    label: t('nav.settings'), 
    shortcutKey: '7', 
    icon: 'M128,24A104,104,0,1,0,232,128,104.11,104.11,0,0,0,128,24Zm0,192a88,88,0,1,1,88-88A88.1,88.1,0,0,1,128,216Zm0-144a56,56,0,1,0,56,56A56.06,56.06,0,0,0,128,72Zm0,96a40,40,0,1,1,40-40A40,40,0,0,1,128,168Z' 
  }
])

const LOGIN_REQUIRED = new Set(['uplink', 'hajimi_beat', 'nexus_gate'])

const navItems = computed(() => {
  return CORE_MENU.value.filter(item => !LOGIN_REQUIRED.has(item.id) || authStore.isLoggedIn)
})

const DEFAULT_KEYS = ['1', '2', '3', '4', '5', '6', '7']
let keyboardConfig: { enabled: boolean; keys: string[] } | null = null

const loadKeyboardConfig = async () => {
  try {
    const raw = await window.electron.invoke('sys:get-config', 'keyboard_settings')
    if (raw && typeof raw === 'object') {
      keyboardConfig = {
        enabled: raw.enabled !== false,
        keys: Array.isArray(raw.keys) && raw.keys.length === 7 ? raw.keys : DEFAULT_KEYS
      }
    } else {
      keyboardConfig = { enabled: true, keys: DEFAULT_KEYS }
    }
  } catch {
    keyboardConfig = { enabled: true, keys: DEFAULT_KEYS }
  }
}

const handleKeyDown = (e: KeyboardEvent) => {
  if (props.activeView === 'hajimi_beat' && document.querySelector('.paper-exempt-minigame')) return
  if (!keyboardConfig || !keyboardConfig.enabled) return
  if (['INPUT', 'TEXTAREA'].includes((e.target as HTMLElement)?.tagName)) return
  if (e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) return

  const pressedKey = e.key.toUpperCase()
  const idx = keyboardConfig.keys.findIndex(k => k.toUpperCase() === pressedKey)
  if (idx !== -1 && idx < navItems.value.length) {
    const targetItem = navItems.value[idx]
    if (targetItem) {
      goTo(targetItem.id)
      e.preventDefault()
    }
  }
}

const onKeyboardUpdated = () => {
  loadKeyboardConfig()
}

onMounted(async () => {
  await loadKeyboardConfig()
  window.addEventListener('keydown', handleKeyDown)
  window.addEventListener('titan-keyboard-updated', onKeyboardUpdated)
})

onUnmounted(() => {
  window.removeEventListener('keydown', handleKeyDown)
  window.removeEventListener('titan-keyboard-updated', onKeyboardUpdated)
})
</script>
