<!-- 文件名: src/themes/anime/AnimeTopbar.vue -->
<!-- Sakura 初樱气泡 · 二次元甜心牛奶果冻顶栏 (Sakura Jelly Bubble Topbar) -->
<template>
  <header 
    class="anime-topbar mx-3.5 mt-3.5 mb-1 h-[54px] rounded-[24px] flex items-center justify-between px-5 z-30 select-none relative flex-shrink-0"
    style="
      -webkit-app-region: drag;
      background: linear-gradient(180deg, rgba(255, 253, 254, 0.96) 0%, rgba(255, 247, 251, 0.94) 100%);
      border: 1px solid #f5cde0;
      box-shadow: 0 8px 24px -10px rgba(232, 132, 176, 0.16), inset 0 1px 0 rgba(255, 255, 255, 0.95);
    "
  >
    <!-- 左侧：纤细樱粉指示条 + 圆润标题（统一 24px 白瓷圆角，无重复樱花图标） -->
    <div class="flex items-center gap-2.5">
      <span class="w-1.5 h-4 rounded-full bg-gradient-to-b from-[#ff9cc4] to-[#f472a8] flex-shrink-0"></span>
      <h1 class="text-[#56344b] font-bold tracking-wide text-[15px] font-sans">
        {{ currentBreadcrumb || t('nav.discovery') }}
      </h1>
    </div>

    <!-- 右侧：轻白瓷圆钮组 + 窗口三色糖果豆 -->
    <div class="flex items-center gap-2" style="-webkit-app-region: no-drag;">
      
      <!-- 反馈心愿小铃铛 -->
      <button 
        type="button"
        @click="$emit('go-feedback')"
        class="w-8 h-8 rounded-full flex items-center justify-center text-[#7a4e6b] hover:text-[#cf3475] bg-white/95 hover:bg-[#fff0f6] border border-[#f5d0e1] hover:border-[#f0a5c8] transition-colors duration-150 relative cursor-pointer active:scale-90"
        :title="t('nav.uplink')"
      >
        <span 
          v-if="hasUnreadFeedback" 
          class="absolute top-1 right-1 w-2 h-2 rounded-full bg-[#ff6b9e]"
        ></span>
        <svg class="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
          <path stroke-linecap="round" stroke-linejoin="round" d="M15 17h5l-1.405-1.405A2.032 2.032 0 0118 14.158V11a6.002 6.002 0 00-4-5.659V5a2 2 0 10-4 0v.341C7.67 6.165 6 8.388 6 11v3.159c0 .538-.214 1.055-.595 1.436L4 17h5m6 0v1a3 3 0 11-6 0v-1m6 0H9" />
        </svg>
      </button>

      <!-- Steam 重启 -->
      <button 
        type="button"
        @click="$emit('restart-steam')"
        :disabled="isRestartingSteam"
        class="w-8 h-8 rounded-full flex items-center justify-center text-[#7a4e6b] hover:text-[#cf3475] bg-white/95 hover:bg-[#fff0f6] border border-[#f5d0e1] hover:border-[#f0a5c8] transition-colors duration-150 disabled:opacity-40 cursor-pointer active:scale-90"
        :title="t('app.steamRestart')"
      >
        <svg width="15" height="15" fill="currentColor" viewBox="0 0 256 256" :class="isRestartingSteam ? 'animate-spin text-[#f06ca5]' : ''">
          <path d="M224,128a96,96,0,1,1-96-96,8,8,0,0,1,0,16,80,80,0,1,0,80,80,8,8,0,0,1,16,0Zm-40-64H136a8,8,0,0,0,0,16h24.69L115,125.66a8,8,0,0,0,11.32,11.32L172,91.31V116a8,8,0,0,0,16,0V68A8,8,0,0,0,184,60Z"></path>
        </svg>
      </button>

      <!-- 性能模式开关 -->
      <button 
        type="button"
        @click="$emit('toggle-performance')"
        class="w-8 h-8 rounded-full flex items-center justify-center transition-colors duration-150 cursor-pointer active:scale-90"
        :class="performanceMode 
          ? 'bg-[#ffe6f1] text-[#cf3475] border border-[#f0a5c8]' 
          : 'text-[#7a4e6b] hover:text-[#cf3475] bg-white/95 hover:bg-[#fff0f6] border border-[#f5d0e1] hover:border-[#f0a5c8]'"
        :title="t('app.perfMode')"
      >
        <svg width="15" height="15" fill="currentColor" viewBox="0 0 256 256" class="transition-transform duration-500" :class="performanceMode ? 'rotate-180 text-[#ff7eb3]' : ''">
          <path d="M128,24A104,104,0,1,0,232,128,104.11,104.11,0,0,0,128,24Zm0,192a88,88,0,1,1,88-88A88.1,88.1,0,0,1,128,216Z"></path>
        </svg>
      </button>

      <!-- 分隔线 -->
      <div class="w-[1px] h-4 mx-1 bg-[#f5cde0]"></div>

      <!-- 窗口控制三色果冻糖豆 -->
      <div class="flex items-center gap-0.5 pl-0.5" data-win-control>
        <button 
          type="button"
          @click="winControl.min()" 
          class="group w-5 h-5 rounded-full flex items-center justify-center cursor-pointer"
          :title="t('app.minimize')"
        >
          <span class="w-3.5 h-3.5 rounded-full bg-[#7ee7b8] border border-white/80 transition-transform duration-200 group-hover:scale-110 group-hover:brightness-105 group-active:scale-75 shadow-[0_2px_6px_rgba(16,185,129,0.25),inset_0_1px_1px_#ffffff] pointer-events-none"></span>
        </button>
        <button 
          type="button"
          @click="winControl.max()" 
          class="group w-5 h-5 rounded-full flex items-center justify-center cursor-pointer"
          :title="t('app.maximize')"
        >
          <span class="w-3.5 h-3.5 rounded-full bg-[#fcd36d] border border-white/80 transition-transform duration-200 group-hover:scale-110 group-hover:brightness-105 group-active:scale-75 shadow-[0_2px_6px_rgba(245,158,11,0.25),inset_0_1px_1px_#ffffff] pointer-events-none"></span>
        </button>
        <button 
          type="button"
          @click="winControl.close()" 
          class="group w-5 h-5 rounded-full flex items-center justify-center cursor-pointer"
          :title="t('app.close')"
        >
          <span class="w-3.5 h-3.5 rounded-full bg-[#ff8fab] border border-white/80 transition-transform duration-200 group-hover:scale-110 group-hover:brightness-105 group-active:scale-75 shadow-[0_2px_6px_rgba(244,63,94,0.28),inset_0_1px_1px_#ffffff] pointer-events-none"></span>
        </button>
      </div>

    </div>
  </header>
</template>

<script setup lang="ts">
import { t } from '../../i18n'

defineProps<{
  currentBreadcrumb: string
  hasUnreadFeedback?: boolean
  isRestartingSteam?: boolean
  audioSyncLevel?: number
  performanceMode?: boolean
  winControl: {
    min: () => void
    max: () => void
    close: () => void
  }
}>()

defineEmits<{
  (e: 'go-feedback'): void
  (e: 'restart-steam'): void
  (e: 'toggle-audio'): void
  (e: 'toggle-performance'): void
}>()
</script>
