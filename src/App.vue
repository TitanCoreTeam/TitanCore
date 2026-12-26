<template>
  <Transition name="splash-fade">
    <div
      v-if="showBootSplash"
      class="fixed inset-0 z-[9999] flex items-center justify-center boot-splash select-none overflow-hidden"
      :class="[
        currentTheme === 'paper' ? 'bg-[#f4efe2]' : currentTheme === 'anime' ? 'bg-[#fff6fa]' : currentTheme === 'minimal' ? 'bg-[#04060b]' : 'bg-[#000000]',
        { 'pointer-events-none': !showBootSplash }
      ]"
    >
      <div class="relative flex items-center justify-center">
        <h1
          class="tc-pure-logo font-black font-code select-none"
          :style="currentTheme === 'paper' ? { color: '#56693b' } : currentTheme === 'anime' ? { color: '#ec4899' } : {}"
        >
          T
        </h1>
      </div>
    </div>
  </Transition>

  <div
    v-if="showInitError"
    class="fixed inset-0 z-[9999] flex items-center justify-center"
    :class="currentTheme === 'paper' ? 'bg-[#353024]/30' : 'bg-black/95'"
  >
    <div
      class="text-center max-w-lg p-10 border rounded-theme"
      :class="currentTheme === 'paper'
        ? 'bg-[#fffdf7] border-[#e3bcb3] shadow-[0_24px_60px_-14px_rgba(62,54,38,0.22)] rounded-2xl'
        : 'border-red-500/30 bg-bg-panel'"
    >
      <h2 class="text-2xl font-bold mb-4 tracking-wider" :class="currentTheme === 'paper' ? 'text-[#993e32]' : 'text-red-500'">{{ t('app.initFail') }}</h2>
      <p class="mb-6 font-code text-sm" :class="currentTheme === 'paper' ? 'text-[#6b6251]' : 'text-gray-400'">{{ initErrorMsg }}</p>
      <button
        class="px-6 py-2 font-bold rounded hover:scale-105 transition-all"
        :class="currentTheme === 'paper'
          ? 'bg-[#667b48] hover:bg-[#56693b] text-[#fffdf7] rounded-xl shadow-[0_4px_12px_rgba(102,123,72,0.24)]'
          : 'bg-primary text-black'"
      >{{ t('app.retry') }}</button>
    </div>
  </div>

  <div 
    class="flex h-screen w-screen font-sans selection:bg-[#00F2FF] selection:text-black overflow-hidden relative"
    :class="{
      'text-[#4a2c40] border-[#ffd6e7] border selection:bg-[#ffc2d9]/65 selection:text-[#4a2c40]': currentTheme === 'anime',
      'text-[#353024] border-[rgba(90,78,56,0.14)] border selection:bg-[#f2dfb4]/75 selection:text-[#353024]': currentTheme === 'paper',
      'border border-white/5 bg-black text-white': currentTheme !== 'anime' && currentTheme !== 'minimal' && currentTheme !== 'paper'
    }"
    :style="currentTheme === 'anime' ? {
      background: 'radial-gradient(circle at 12% 16%, rgba(255, 196, 222, 0.45) 0%, transparent 48%), radial-gradient(circle at 88% 84%, rgba(255, 218, 235, 0.40) 0%, transparent 52%), linear-gradient(145deg, #FFF7FA 0%, #FDF1F7 52%, #FCECF4 100%)',
      color: '#4a2c40'
    } : (currentTheme === 'paper' ? {
      background: 'var(--bg-main, #f4efe2)',
      color: 'var(--text-main, #353024)'
    } : (currentTheme === 'minimal' ? {
      background: 'linear-gradient(180deg, #070B14 0%, #04060B 60%, #020306 100%)',
      color: '#F8FAFC',
      border: '1px solid rgba(255, 255, 255, 0.08)'
    } : {}))"
  >
    <PaperAmbientLayer
      v-if="currentTheme === 'paper'"
      :active-view="currentView"
      :performance-mode="performanceMode"
      :is-busy="globalBusy"
    />
    <SakuraClickFx
      v-else-if="currentTheme === 'anime'"
      :performance-mode="performanceMode"
    />
    <SpatialAmbientLayer
      v-else-if="currentTheme === 'minimal'"
      :performance-mode="performanceMode"
    />

    <!-- 侧栏：独立主题包多态分发 -->
    <AnimeSidebar 
      v-if="currentTheme === 'anime'" 
      :active-view="currentView" 
      :system-status="systemStatus"
      @change-view="(id) => currentView = id" 
    />
    <TechSidebar
      v-else-if="currentTheme === 'minimal'"
      :active-view="currentView"
      :system-status="systemStatus"
      @change-view="(id) => currentView = id"
    />
    <PaperSidebar
      v-else-if="currentTheme === 'paper'"
      :active-view="currentView"
      :system-status="systemStatus"
      @change-view="(id) => currentView = id"
    />
    <Sidebar 
      v-else 
      @change-view="(id) => currentView = id" 
      :system-status="systemStatus" 
      :active-view="currentView" 
    />

    <div 
      v-show="audioSyncLevel === 1 && !performanceMode && currentTheme !== 'paper' && currentTheme !== 'anime'" 
      class="absolute inset-0 pointer-events-none z-[40] will-change-opacity transform-gpu"
      style="opacity: var(--halo-opacity, 0); background: radial-gradient(circle at center, transparent 40%, hsla(var(--mid-hue, 183), 100%, 50%, 0.15) 100%)"
    ></div>

    <main
      ref="mainContainer"
      class="flex-1 flex flex-col min-w-0 relative"
    >
      <div class="absolute left-[-30px] top-0 bottom-0 w-[60px] z-50 pointer-events-none">
        <div 
          v-show="audioSyncLevel === 1 && !performanceMode && currentTheme !== 'paper' && currentTheme !== 'anime'" 
          class="quantum-pillar will-change-transform transform-gpu"
          :style="{ transform: `translateY(-50%) scaleY(var(--bass-scale, 0))` }"
        ></div>
      </div>

      <!-- 顶栏：独立主题包多态分发 -->
      <AnimeTopbar
        v-if="currentTheme === 'anime'"
        :current-breadcrumb="paperBreadcrumb"
        :has-unread-feedback="feedbackStore.hasUnread"
        :is-restarting-steam="isRestartingSteam"
        :audio-sync-level="audioSyncLevel"
        :performance-mode="performanceMode"
        :win-control="winControl"
        @go-feedback="goToFeedback"
        @restart-steam="handleRestartSteam"
        @toggle-audio="toggleAudioSync"
        @toggle-performance="togglePerformanceMode"
      />
      <TechTopbar
        v-else-if="currentTheme === 'minimal'"
        :current-breadcrumb="paperBreadcrumb"
        :system-status="systemStatus"
        :has-unread-feedback="feedbackStore.hasUnread"
        :is-restarting-steam="isRestartingSteam"
        :audio-sync-level="audioSyncLevel"
        :performance-mode="performanceMode"
        :win-control="winControl"
        @go-feedback="goToFeedback"
        @restart-steam="handleRestartSteam"
        @toggle-audio="toggleAudioSync"
        @toggle-performance="togglePerformanceMode"
      />
      <PaperTopbar
        v-else-if="currentTheme === 'paper'"
        :current-breadcrumb="paperBreadcrumb"
        :has-unread-feedback="feedbackStore.hasUnread"
        :is-restarting-steam="isRestartingSteam"
        :performance-mode="performanceMode"
        :win-control="winControl"
        @go-feedback="goToFeedback"
        @restart-steam="handleRestartSteam"
        @toggle-performance="togglePerformanceMode"
      />

      <!-- 原版经典工业暗黑顶栏 (1:1 像素级对齐图2原版母本) -->
      <header 
        v-else
        class="h-20 w-full flex items-center px-8 border-b z-20 sticky top-0 select-none bg-[#050608]/92 border-white/5" 
        style="-webkit-app-region: drag;"
      >
        <div class="flex-1">
          <h2 class="font-code tracking-[0.2em] font-black uppercase flex items-center gap-2 text-xs text-primary font-bold opacity-80">
            {{ currentBreadcrumb }}
          </h2>
        </div>

        <div class="flex-1 flex justify-end gap-6 items-center h-full">
          <div class="flex items-center gap-4" style="-webkit-app-region: no-drag;">
            <!-- 反馈按钮 -->
            <div class="steam-restart-container relative group">
              <div class="flowing-light-ring" :class="{ 'stop-animation': performanceMode, 'active': feedbackStore.hasUnread }" style="background: conic-gradient(from 180deg, #ff00aa 0%, transparent 60%);"></div>
              <button @click="goToFeedback" class="w-10 h-10 rounded-full flex items-center justify-center transition-all duration-300 relative z-10 cursor-pointer" :class="feedbackStore.hasUnread ? 'bg-[#ff00aa]/20 text-[#ff00aa] shadow-[0_0_15px_rgba(255,0,170,0.5)]' : 'text-text-muted hover:bg-white/10 hover:text-[#ff00aa]'" :title="t('nav.uplink')">
                <div v-if="feedbackStore.hasUnread" class="absolute top-2 right-2 w-2 h-2 rounded-full bg-[#ff00aa] shadow-[0_0_6px_#ff00aa]"></div>
                <svg class="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M15 17h5l-1.405-1.405A2.032 2.032 0 0118 14.158V11a6.002 6.002 0 00-4-5.659V5a2 2 0 10-4 0v.341C7.67 6.165 6 8.388 6 11v3.159c0 .538-.214 1.055-.595 1.436L4 17h5m6 0v1a3 3 0 11-6 0v-1m6 0H9"></path></svg>
              </button>
            </div>

            <!-- Steam 重启 -->
            <div class="steam-restart-container relative group">
              <div class="flowing-light-ring" :class="{ 'stop-animation': performanceMode, 'active': isRestartingSteam }"></div>
              <button 
                @click="handleRestartSteam" 
                :disabled="isRestartingSteam" 
                class="w-10 h-10 rounded-full flex items-center justify-center transition-all duration-300 relative z-10 cursor-pointer" 
                :class="isRestartingSteam ? 'bg-primary/20 text-primary shadow-[0_0_15px_rgba(var(--primary-rgb),0.5)]' : 'text-text-muted hover:bg-white/10 hover:text-primary'" 
                :title="t('app.steamRestart')"
              >
                <svg width="20" height="20" fill="currentColor" viewBox="0 0 256 256" :class="isRestartingSteam ? 'animate-spin' : ''">
                  <path d="M224,128a96,96,0,1,1-96-96,8,8,0,0,1,0,16,80,80,0,1,0,80,80,8,8,0,0,1,16,0Zm-40-64H136a8,8,0,0,0,0,16h24.69L115,125.66a8,8,0,0,0,11.32,11.32L172,91.31V116a8,8,0,0,0,16,0V68A8,8,0,0,0,184,60Z"></path>
                </svg>
              </button>
            </div>

            <!-- 音频同步 -->
            <button @click="toggleAudioSync" class="w-10 h-10 rounded-full flex items-center justify-center transition-all duration-300 relative group cursor-pointer" :class="audioSyncLevel === 0 ? 'text-text-muted hover:bg-white/10 hover:text-[#00f3ff]' : 'bg-[#00f3ff]/20 text-[#00f3ff] shadow-[0_0_15px_rgba(var(--primary-rgb),0.5)]'" :title="audioSyncLevel === 0 ? t('app.audioSyncOff') : t('app.audioSyncOn')">
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" :class="{ 'animate-pulse': audioSyncLevel === 1 && !performanceMode }"><polyline points="22 12 18 12 15 21 9 3 6 12 2 12"></polyline></svg>
            </button>

            <!-- 性能模式 -->
            <button @click="togglePerformanceMode" class="w-10 h-10 rounded-full flex items-center justify-center transition-all duration-300 cursor-pointer" :class="performanceMode ? 'bg-primary/20 text-primary shadow-[0_0_15px_rgba(var(--primary-rgb),0.5)]' : 'text-text-muted hover:bg-white/10 hover:text-primary'" :title="t('app.perfMode')">
              <svg width="22" height="22" fill="currentColor" viewBox="0 0 256 256" class="transition-transform duration-500" :class="performanceMode ? 'rotate-180' : ''"><path d="M128,24A104,104,0,1,0,232,128,104.11,104.11,0,0,0,128,24Zm0,192a88,88,0,1,1,88-88A88.1,88.1,0,0,1,128,216Z"></path></svg>
            </button>

            <div class="w-[1px] h-8 bg-white/10"></div>

            <!-- 窗口控制 -->
            <div class="flex items-center gap-3" data-win-control>
              <button @click="winControl.min()" class="w-4 h-4 rounded-full bg-green-500/80 hover:bg-green-400 transition-all hover:scale-110 shadow-lg shadow-green-500/20 cursor-pointer"></button>
              <button @click="winControl.max()" class="w-4 h-4 rounded-full bg-yellow-500/80 hover:bg-yellow-400 transition-all hover:scale-110 shadow-lg shadow-yellow-500/20 cursor-pointer"></button>
              <button @click="winControl.close()" class="w-4 h-4 rounded-full bg-red-500/80 hover:bg-red-400 transition-all hover:scale-110 shadow-lg shadow-red-500/20 cursor-pointer"></button>
            </div>
          </div>
        </div>
      </header>

      <!-- 全局进度条 -->
      <div 
        v-if="globalBusy" 
        :class="currentTheme === 'minimal' ? 'top-0 bg-white/10' : (currentTheme === 'paper' ? 'top-[calc(4.25rem_-_1px)] bg-[#353024]/10' : (currentTheme === 'anime' ? 'top-[68px] bg-[#f5cde0]/45' : 'top-[calc(5rem_-_1px)] bg-black/50'))" class="absolute left-0 w-full h-1 z-50 overflow-hidden pointer-events-none"
      >
        <div class="h-full transition-colors duration-300 ease-out" :class="[topBarColorClass, (performanceMode || (latestActiveTask && latestActiveTask.status !== 'active' && latestActiveTask.status !== 'waiting')) ? 'w-full' : 'w-1/2 animate-progress-gpu']"></div>
      </div>

      <!-- 核心视图插槽 -->
      <div class="flex-1 overflow-y-auto scrollbar-hide relative view-container">
        <LibraryView v-show="currentView === 'library'" :active="currentView === 'library'" class="h-full" />
        <TransmissionsView v-show="currentView === 'transmissions'" class="h-full" />
        <DiscoveryView v-if="currentView === 'discovery'" class="h-full" />
        <CollectionView v-if="currentView === 'collection'" class="h-full" />
        <SettingsView v-if="currentView === 'settings'" class="h-full" />
        <NexusGateView v-if="currentView === 'nexus_gate'" class="h-full" />
        <FeedbackView v-if="currentView === 'uplink'" class="h-full" />
        <HajimiBeat v-if="currentView === 'hajimi_beat'" class="h-full" />
      </div>

      <!-- 剪贴板 Steam / SteamDB 链接静默直达胶囊 -->
      <Transition name="clipboard-pill">
        <div
          v-if="clipboardSteamPrompt"
          class="absolute left-1/2 -translate-x-1/2 z-[60] max-w-[calc(100%-2rem)] flex items-center gap-3 pl-4 pr-2 py-2 rounded-full border shadow-2xl select-none"
          :class="[currentTheme === 'minimal' ? 'bottom-[92px]' : 'bottom-6', clipboardPillUi.shell]"
        >
          <svg width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24" class="shrink-0" :class="clipboardPillUi.icon">
            <path stroke-linecap="round" stroke-linejoin="round" d="M13.828 10.172a4 4 0 00-5.656 0l-4 4a4 4 0 105.656 5.656l1.102-1.101m-.758-4.899a4 4 0 005.656 0l4-4a4 4 0 00-5.656-5.656l-1.1 1.1" />
          </svg>
          <span class="min-w-0 truncate text-xs sm:text-[13px] font-medium">
            {{ t('app.clipboardSteamDetected', { appId: clipboardSteamPrompt.appId }) }}
          </span>
          <button
            type="button"
            @click="openClipboardSteamApp"
            class="px-3 py-1 rounded-full text-xs font-bold whitespace-nowrap shrink-0 transition-all cursor-pointer active:scale-95"
            :class="clipboardPillUi.cta"
          >
            {{ t('app.clipboardDirectOpen') }}
          </button>
          <button
            type="button"
            @click="dismissClipboardSteamPrompt"
            class="w-6 h-6 rounded-full flex items-center justify-center transition-colors cursor-pointer shrink-0"
            :class="clipboardPillUi.close"
          >
            <svg width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.2" viewBox="0 0 24 24">
              <path stroke-linecap="round" stroke-linejoin="round" d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>
      </Transition>
    </main>
  </div>

  <!-- 欢迎引导弹窗 -->
  <BaseModal :visible="showWelcomeModal" @close="handleWelcomeComplete" containerClass="w-[min(92vw,46rem)] mx-4 max-h-[90vh] overflow-y-auto scrollbar-hide">
    <div class="welcome-modal-content relative p-6 sm:p-8 flex flex-col gap-5">
      <div
        class="absolute top-0 left-6 right-6 h-px bg-gradient-to-r from-transparent to-transparent pointer-events-none"
        :class="currentTheme === 'paper' ? 'via-[#667b48]/40' : currentTheme === 'anime' ? 'via-[#ff7eb3]/50' : currentTheme === 'minimal' ? 'via-[#bae6fd]/45' : 'via-[#00f3ff]/40'"
      ></div>

      <!-- 顶部品牌问候 -->
      <div class="flex items-center gap-4">
        <div
          class="w-[3.25rem] h-[3.25rem] rounded-2xl border flex items-center justify-center text-lg font-black tracking-tight flex-shrink-0"
          :class="currentTheme === 'paper'
            ? 'bg-[#eef4e8] border-[#c7d8b8] text-[#3f5b32]'
            : currentTheme === 'anime'
            ? 'bg-[#fff0f6] border-[#ffb8d5] text-[#d63b7c]'
            : currentTheme === 'minimal'
            ? 'bg-gradient-to-br from-white/[0.12] to-[#bae6fd]/[0.08] border-white/20 text-[#e0f2fe] shadow-[inset_0_1px_0_rgba(255,255,255,0.28)]'
            : 'bg-[#00f3ff]/10 border-[#00f3ff]/30 text-[#00f3ff]'"
        >
          TC
        </div>
        <div class="min-w-0">
          <h2
            class="text-2xl font-bold tracking-wide leading-tight"
            :class="currentTheme === 'paper' ? 'text-[#353024]' : currentTheme === 'anime' ? 'text-[#4a2c40]' : 'text-white'"
          >
            TitanCore
          </h2>
          <p
            class="text-[0.9375rem] mt-1"
            :class="currentTheme === 'paper' ? 'text-[#6b6251]' : currentTheme === 'anime' ? 'text-[#8c627b]' : 'text-slate-400'"
          >
            {{ t('welcome.subtitle') }}
          </p>
        </div>
      </div>

      <!-- 模块1：当前默认主题状态 -->
      <div
        class="rounded-2xl border px-5 py-3.5 flex items-center justify-between gap-3 flex-wrap"
        :class="currentTheme === 'paper'
          ? 'bg-[#f6f0e1] border-[rgba(90,78,56,0.13)]'
          : currentTheme === 'anime'
          ? 'bg-[#fff7fa] border-[#ffd6e7]'
          : currentTheme === 'minimal'
          ? 'bg-white/[0.04] border-white/[0.10]'
          : 'bg-white/[0.03] border-white/[0.08]'"
      >
        <div class="flex items-center gap-3">
          <span
            class="text-[0.9375rem] font-medium"
            :class="currentTheme === 'paper' ? 'text-[#6b6251]' : currentTheme === 'anime' ? 'text-[#8c627b]' : 'text-slate-400'"
          >
            {{ t('welcome.themeSectionLabel') }}
          </span>
          <span
            class="inline-flex items-center gap-2 px-3 py-1 rounded-full text-[0.9375rem] font-semibold border"
            :class="currentTheme === 'paper'
              ? 'bg-[#fffdf7] border-[#d4b77b] text-[#352d1e]'
              : currentTheme === 'anime'
              ? 'bg-white border-[#ffb8d5] text-[#d63b7c]'
              : currentTheme === 'minimal'
              ? 'bg-[#04060b]/80 border-[#bae6fd]/35 text-[#e0f2fe]'
              : 'bg-black/60 border-[#00f3ff]/35 text-[#00f3ff]'"
          >
            <span
              class="w-2 h-2 rounded-full"
              :class="currentTheme === 'paper' ? 'bg-[#667b48]' : currentTheme === 'anime' ? 'bg-[#ff7eb3]' : currentTheme === 'minimal' ? 'bg-[#bae6fd]' : 'bg-[#00f3ff]'"
            ></span>
            {{ t('welcome.themeDefaultName') }}
          </span>
        </div>
        <span
          class="text-[0.9375rem]"
          :class="currentTheme === 'paper' ? 'text-[#6b6251]' : currentTheme === 'anime' ? 'text-[#8c627b]' : 'text-slate-300'"
        >
          {{ t('welcome.themeSwitchHint') }}
        </span>
      </div>

      <!-- 模块2：核心功能概览 -->
      <div class="space-y-2.5">
        <div
          class="text-[0.9375rem] font-semibold tracking-wider"
          :class="currentTheme === 'paper' ? 'text-[#6b6251]' : currentTheme === 'anime' ? 'text-[#8c627b]' : 'text-slate-400'"
        >
          {{ t('welcome.featuresTitle') }}
        </div>
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div
            v-for="(featKey, idx) in ['welcome.feature1', 'welcome.feature2', 'welcome.feature3', 'welcome.feature4']"
            :key="featKey"
            class="rounded-2xl border px-4 py-3.5 flex items-center gap-3 text-base leading-snug"
            :class="currentTheme === 'paper'
              ? 'bg-[#f6f0e1]/80 border-[rgba(90,78,56,0.12)] text-[#353024]'
              : currentTheme === 'anime'
              ? 'bg-[#fff7fa] border-[#ffd6e7] text-[#4a2c40]'
              : currentTheme === 'minimal'
              ? 'bg-white/[0.035] border-white/[0.09] text-slate-200'
              : 'bg-white/[0.03] border-white/[0.08] text-zinc-200'"
          >
            <span
              class="w-7 h-7 rounded-lg flex items-center justify-center text-sm font-bold flex-shrink-0"
              :class="currentTheme === 'paper'
                ? 'bg-[#eef4e8] text-[#3f5b32]'
                : currentTheme === 'anime'
                ? 'bg-[#ffe4ef] text-[#d63b7c]'
                : currentTheme === 'minimal'
                ? 'bg-[#bae6fd]/15 text-[#bae6fd]'
                : 'bg-[#00f3ff]/15 text-[#00f3ff]'"
            >
              {{ idx + 1 }}
            </span>
            <span>{{ t(featKey) }}</span>
          </div>
        </div>
      </div>

      <!-- 模块3：3 步极简上手 -->
      <div
        class="rounded-2xl border px-5 py-4 space-y-2.5"
        :class="currentTheme === 'paper'
          ? 'bg-[#f6f0e1] border-[rgba(90,78,56,0.13)]'
          : currentTheme === 'anime'
          ? 'bg-[#fff7fa] border-[#ffd6e7]'
          : currentTheme === 'minimal'
          ? 'bg-white/[0.04] border-white/[0.10]'
          : 'bg-white/[0.03] border-white/[0.08]'"
      >
        <div
          class="text-[0.9375rem] font-semibold tracking-wider"
          :class="currentTheme === 'paper' ? 'text-[#3f5b32]' : currentTheme === 'anime' ? 'text-[#d63b7c]' : currentTheme === 'minimal' ? 'text-[#bae6fd]' : 'text-[#00f3ff]'"
        >
          {{ t('welcome.guideTitle') }}
        </div>
        <div class="space-y-2">
          <div
            v-for="(stepKey, idx) in ['welcome.step1', 'welcome.step2', 'welcome.step3']"
            :key="stepKey"
            class="flex items-center gap-3 text-[0.9375rem] sm:text-base leading-snug"
            :class="currentTheme === 'paper' ? 'text-[#353024]' : currentTheme === 'anime' ? 'text-[#4a2c40]' : 'text-slate-200'"
          >
            <span
              class="w-6 h-6 rounded-md flex items-center justify-center text-xs font-bold flex-shrink-0"
              :class="currentTheme === 'paper'
                ? 'bg-[#eef4e8] text-[#3f5b32]'
                : currentTheme === 'anime'
                ? 'bg-[#ffe4ef] text-[#d63b7c]'
                : currentTheme === 'minimal'
                ? 'bg-[#bae6fd]/15 text-[#bae6fd]'
                : 'bg-[#00f3ff]/15 text-[#00f3ff]'"
            >
              {{ idx + 1 }}
            </span>
            <span>{{ t(stepKey) }}</span>
          </div>
        </div>
      </div>

      <!-- 底部确认按钮 -->
      <button
        type="button"
        @click="handleWelcomeComplete"
        class="w-full h-12 rounded-2xl border font-bold text-[1.0625rem] tracking-wider transition-all duration-200 cursor-pointer active:scale-[0.99]"
        :class="currentTheme === 'paper'
          ? 'bg-[#667b48] hover:bg-[#56693b] text-[#fffdf7] border-[#56693b] shadow-[0_4px_12px_rgba(102,123,72,0.24)]'
          : currentTheme === 'anime'
          ? 'bg-gradient-to-r from-[#ff7eb3] to-[#ff94c2] hover:brightness-105 text-white border-[#ffffff]/80 shadow-[0_6px_18px_rgba(255,126,179,0.32)]'
          : currentTheme === 'minimal'
          ? 'bg-gradient-to-r from-white/95 to-[#bae6fd]/95 hover:brightness-105 text-[#04060b] border-white/80 shadow-[0_8px_24px_rgba(186,230,253,0.18)]'
          : 'bg-[#00f3ff]/[0.12] hover:bg-[#00f3ff]/[0.20] text-[#00f3ff] border-[#00f3ff]/35'"
      >
        {{ t('welcome.initNeuralLink') }}
      </button>
    </div>
  </BaseModal>

  <!-- 引擎更新弹窗 -->
  <BaseModal :visible="showEngineUpdateModal" @close="handleEngineUpdateModalClose">
    <div 
      class="relative w-full max-w-md rounded-3xl overflow-hidden flex flex-col shadow-2xl transition-all"
      :class="currentTheme === 'anime' 
        ? 'bg-[#fffcfd]/98 border-2 border-[#ffc2d9] shadow-[0_24px_60px_-12px_rgba(236,130,174,0.28),inset_0_2px_0_#ffffff] text-[#4a2c40]' 
        : (currentTheme === 'paper'
          ? 'bg-[#fffdf7]/98 border border-[rgba(90,78,56,0.14)] shadow-[0_24px_60px_-14px_rgba(62,54,38,0.22)] text-[#353024]'
          : (currentTheme === 'minimal' 
            ? 'bg-[#10182b]/96 border border-white/25 shadow-[0_16px_36px_rgba(0,0,0,0.72),inset_0_1.5px_1px_rgba(255,255,255,0.38)] text-white' 
            : 'bg-[#0a0a0a] border border-white/[0.08] shadow-[0_16px_48px_rgba(0,0,0,0.8)] text-white'))"
    >
      <div 
        class="absolute top-0 left-0 right-0 h-0.5 pointer-events-none"
        :class="currentTheme === 'anime' ? 'bg-gradient-to-r from-transparent via-[#ff8eb8] to-transparent' : (currentTheme === 'paper' ? 'bg-gradient-to-r from-transparent via-[#667b48]/45 to-transparent' : 'bg-gradient-to-r from-transparent via-[#7dd3fc]/60 to-transparent')"
      ></div>

      <div class="p-7 flex flex-col gap-5">
        <h2 
          class="text-base font-bold tracking-wide flex items-center gap-2.5"
          :class="currentTheme === 'anime' ? 'text-[#4a2c40]' : (currentTheme === 'paper' ? 'text-[#353024]' : 'text-white')"
        >
          <span class="w-[3px] h-[18px] rounded-full shadow-sm" :class="currentTheme === 'anime' ? 'bg-[#ff7eb3]' : (currentTheme === 'paper' ? 'bg-[#667b48] shadow-none' : 'bg-[#7dd3fc] shadow-[0_0_8px_rgba(125,211,252,0.6)]')"></span>
          {{ t('settings.engine.updateTitle') }}
        </h2>

        <div 
          class="rounded-2xl p-4 space-y-2.5 border transition-colors"
          :class="currentTheme === 'anime' 
            ? 'bg-[#fff5f9] border-[#ffd6e7] text-[#6e4a60]' 
            : (currentTheme === 'paper'
              ? 'bg-[#f6f0e1] border-[rgba(90,78,56,0.13)] text-[#353024]'
              : (currentTheme === 'minimal' 
                ? 'bg-white/[0.05] border-white/15 text-slate-200' 
                : 'bg-white/[0.03] border-white/[0.06] text-zinc-300'))"
        >
          <p class="engine-update-desc text-sm font-code leading-relaxed" :class="currentTheme === 'anime' ? 'text-[#4a2c40]' : (currentTheme === 'paper' ? 'text-[#353024]' : 'text-zinc-200')" v-html="t('settings.engine.updateDesc', { engine: escapeHtml(engineUpdateInfo.engine.toUpperCase()), version: escapeHtml(engineUpdateInfo.version) })"></p>
          <p class="text-xs font-code" :class="currentTheme === 'anime' ? 'text-[#9e738c]' : (currentTheme === 'paper' ? 'text-[#6b6251]' : 'text-zinc-400')">{{ t('settings.engine.updateDetail') }}</p>
          <div class="w-full h-px my-1" :class="currentTheme === 'anime' ? 'bg-[#ffd6e7]' : (currentTheme === 'paper' ? 'bg-[rgba(90,78,56,0.13)]' : 'bg-white/[0.1]')"></div>
          <p class="text-xs font-semibold" :class="currentTheme === 'paper' ? 'text-[#ba5243]' : 'text-rose-500'">{{ t('settings.engine.updateWarning') }}</p>
        </div>

        <div class="flex gap-3 pt-1">
          <button 
            @click="handleEngineUpdateModalClose" 
            :disabled="isUpdatingEngine" 
            class="flex-1 h-10 border rounded-full font-semibold text-sm transition-all disabled:opacity-50"
            :class="currentTheme === 'anime' ? 'bg-[#fff5f9] border-[#ffd6e7] text-[#7a4e6b] hover:bg-[#ffe8f2] hover:text-[#d63b7c]' : (currentTheme === 'paper' ? 'bg-[#f6f0e1] border-[rgba(90,78,56,0.16)] text-[#6b6251] hover:text-[#353024] hover:bg-[#f6ebd0] rounded-xl' : 'border-white/15 bg-white/[0.06] text-zinc-300 hover:bg-white/[0.12] hover:text-white')"
          >
            {{ t('settings.engine.updateBtnCancel') }}
          </button>
          <button 
            @click="executeEngineUpdate" 
            :disabled="isUpdatingEngine" 
            class="flex-[1.5] h-10 rounded-full font-bold text-sm transition-all flex justify-center items-center gap-2 disabled:opacity-50 shadow-md"
            :class="currentTheme === 'anime' ? 'bg-gradient-to-r from-[#ff7eb3] to-[#ff98c3] text-white border border-white/80 hover:brightness-105 shadow-[0_6px_16px_rgba(255,126,179,0.34)]' : (currentTheme === 'paper' ? 'bg-[#667b48] hover:bg-[#56693b] text-[#fffdf7] shadow-[0_4px_12px_rgba(102,123,72,0.24)] font-semibold rounded-xl' : (currentTheme === 'minimal' ? 'bg-gradient-to-r from-[#38bdf8]/85 to-[#8b5cf6]/85 text-white border border-white/45 shadow-[0_8px_20px_rgba(56,189,248,0.32)] hover:brightness-110' : 'bg-[#00f3ff] hover:bg-[#2bf5ff] text-black shadow-[0_0_16px_rgba(0,243,255,0.2)] rounded-xl'))"
          >
            <span v-if="isUpdatingEngine" class="w-3.5 h-3.5 border-2 border-current border-t-transparent rounded-full animate-spin"></span>
            {{ isUpdatingEngine ? t('settings.engine.updatingText') : t('settings.engine.updateBtnConfirm') }}
          </button>
        </div>
      </div>
    </div>
  </BaseModal>

  <!-- 单独主程序更新弹窗 -->
  <BaseModal
    :visible="showAppUpdateModal"
    @close="handleAppUpdateModalClose"
    :show-close="true"
    :container-class="currentTheme === 'anime'
      ? 'max-w-md w-full bg-[#fffcfd]/98 border-2 border-[#ffc2d9] shadow-[0_24px_60px_-12px_rgba(236,130,174,0.28),inset_0_2px_0_#ffffff] p-7 relative rounded-3xl overflow-hidden text-[#4a2c40]'
      : (currentTheme === 'paper'
        ? 'max-w-md w-full bg-[#fffdf7]/98 border border-[rgba(90,78,56,0.14)] shadow-[0_24px_60px_-14px_rgba(62,54,38,0.22)] p-7 relative rounded-2xl overflow-hidden text-[#353024]'
        : (currentTheme === 'minimal' 
          ? 'max-w-md w-full bg-[#10182b]/96 border border-white/25 shadow-[0_16px_36px_rgba(0,0,0,0.72),inset_0_1.5px_1px_rgba(255,255,255,0.38)] p-7 relative rounded-3xl overflow-hidden text-white' 
          : 'max-w-md w-full bg-[#0a0a0a] border border-white/[0.08] shadow-[0_16px_48px_rgba(0,0,0,0.8)] p-7 relative overflow-hidden'))"
  >
    <div 
      class="absolute top-0 left-0 right-0 h-0.5 pointer-events-none"
      :class="currentTheme === 'anime' ? 'bg-gradient-to-r from-transparent via-[#ff8eb8] to-transparent' : (currentTheme === 'paper' ? 'bg-gradient-to-r from-transparent via-[#667b48]/45 to-transparent' : 'bg-gradient-to-r from-transparent via-[#7dd3fc]/60 to-transparent')"
    ></div>
    <div class="flex flex-col gap-4">
      <div>
        <h3 
          class="text-base font-bold tracking-wide flex items-center gap-2.5"
          :class="currentTheme === 'anime' ? 'text-[#4a2c40]' : (currentTheme === 'paper' ? 'text-[#353024]' : 'text-white')"
        >
          <span class="w-[3px] h-[18px] rounded-full shadow-sm" :class="currentTheme === 'anime' ? 'bg-[#ff7eb3]' : (currentTheme === 'paper' ? 'bg-[#667b48] shadow-none' : 'bg-[#7dd3fc] shadow-[0_0_8px_rgba(125,211,252,0.6)]')"></span>
          {{ t('settings.update.appOnlyTitle') }}
        </h3>
        <p class="text-xs font-code mt-1.5 pl-3.5 font-bold" :class="currentTheme === 'anime' ? 'text-[#d63b7c]' : (currentTheme === 'paper' ? 'text-[#56693b] font-semibold' : 'text-zinc-400')">v{{ appUpdateInfo.currentVersion }} → v{{ appUpdateInfo.latestVersion }}</p>
      </div>
      <div 
        class="w-full rounded-2xl p-3.5 border transition-colors"
        :class="currentTheme === 'anime' ? 'bg-[#fff2f7] border-[#ffc2d9]' : (currentTheme === 'paper' ? 'bg-[#f2dfb4] border-[#d4b77b] rounded-xl' : (currentTheme === 'minimal' ? 'bg-white/[0.06] border-white/15' : 'bg-[#00f3ff]/[0.04] border-[#00f3ff]/20'))"
      >
        <p class="text-sm font-medium leading-relaxed" :class="currentTheme === 'anime' ? 'text-[#7a4262]' : (currentTheme === 'paper' ? 'text-[#352d1e]' : (currentTheme === 'minimal' ? 'text-[#e0f2fe]' : 'text-[#00f3ff]'))">{{ t('settings.update.queueDesc') }}</p>
      </div>
      <div class="flex items-center gap-3 w-full pt-2">
        <button 
          type="button" 
          @click="handleAppUpdateModalClose" 
          class="flex-1 h-10 border font-semibold text-sm rounded-full transition-all"
          :class="currentTheme === 'anime' ? 'bg-[#fff5f9] border-[#ffd6e7] text-[#7a4e6b] hover:bg-[#ffe8f2]' : (currentTheme === 'paper' ? 'bg-[#f6f0e1] border-[rgba(90,78,56,0.16)] text-[#6b6251] hover:text-[#353024] hover:bg-[#f6ebd0] rounded-xl' : 'bg-white/[0.06] hover:bg-white/[0.12] border-white/15 text-zinc-300 hover:text-white')"
        >
          {{ t('settings.update.later') }}
        </button>
        <button 
          type="button" 
          @click="startAppUpdate" 
          class="flex-1 h-10 font-bold text-sm rounded-full transition-all shadow-md"
          :class="currentTheme === 'anime' ? 'bg-gradient-to-r from-[#ff7eb3] to-[#ff98c3] text-white border border-white/80 hover:brightness-105 shadow-[0_6px_16px_rgba(255,126,179,0.34)]' : (currentTheme === 'paper' ? 'bg-[#667b48] hover:bg-[#56693b] text-[#fffdf7] shadow-[0_4px_12px_rgba(102,123,72,0.24)] font-semibold rounded-xl' : (currentTheme === 'minimal' ? 'bg-gradient-to-r from-[#38bdf8]/85 to-[#8b5cf6]/85 text-white border border-white/45 shadow-[0_8px_20px_rgba(56,189,248,0.32)] hover:brightness-110' : 'bg-[#00f3ff] hover:bg-[#2bf5ff] text-black shadow-[0_0_16px_rgba(0,243,255,0.2)] rounded-xl'))"
        >
          {{ t('settings.update.confirmUpdate') }}
        </button>
      </div>
    </div>
  </BaseModal>

<!-- 全局更新就绪倒计时弹窗 -->
  <BaseModal
    :visible="showUpdateCountdown"
    :show-close="false"
    :container-class="currentTheme === 'anime'
      ? 'max-w-sm w-full bg-[#fffcfd]/98 border-2 border-[#ffc2d9] shadow-[0_24px_60px_-12px_rgba(236,130,174,0.28),inset_0_2px_0_#ffffff] p-8 text-center rounded-3xl text-[#4a2c40]'
      : (currentTheme === 'paper'
        ? 'max-w-sm w-full bg-[#fffdf7]/98 border border-[rgba(90,78,56,0.14)] shadow-[0_24px_60px_-14px_rgba(62,54,38,0.22)] p-8 text-center rounded-2xl text-[#353024]'
        : (currentTheme === 'minimal' 
          ? 'max-w-sm w-full bg-[#10182b]/96 border border-white/25 shadow-[0_16px_36px_rgba(0,0,0,0.72),inset_0_1.5px_1px_rgba(255,255,255,0.38)] p-8 text-center text-white rounded-3xl' 
          : 'max-w-sm w-full bg-[#0e0e14] border border-[#00f3ff]/30 shadow-[0_0_50px_rgba(0,243,255,0.15)] p-8 text-center'))"
  >
    <div class="flex flex-col items-center text-center">
      <div 
        class="w-16 h-16 rounded-full border-4 flex items-center justify-center mb-6 shadow-md"
        :class="currentTheme === 'anime' ? 'border-[#ff7eb3] bg-[#fff2f7] shadow-[0_6px_18px_rgba(255,126,179,0.32)]' : (currentTheme === 'paper' ? 'border-[#667b48] bg-[#eef4e8] shadow-sm' : 'border-[#7dd3fc] shadow-[0_0_20px_rgba(125,211,252,0.45)]')"
      >
        <span class="text-3xl font-bold font-code" :class="currentTheme === 'anime' ? 'text-[#d63b7c]' : (currentTheme === 'paper' ? 'text-[#3f5b32]' : 'text-[#7dd3fc]')">{{ updateCountdown }}</span>
      </div>
      <h3 class="text-xl font-bold tracking-wide mb-2" :class="currentTheme === 'anime' ? 'text-[#4a2c40]' : (currentTheme === 'paper' ? 'text-[#353024]' : 'text-white')">{{ t('settings.update.countdownTitle') }}</h3>
      <p class="text-sm font-code leading-relaxed whitespace-pre-line" :class="currentTheme === 'anime' ? 'text-[#6e4a60]' : (currentTheme === 'paper' ? 'text-[#6b6251]' : 'text-slate-300')">{{ t('settings.update.countdownDesc') }}</p>
    </div>
  </BaseModal>
</template>

<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted, watch, nextTick, defineAsyncComponent } from 'vue'
import { useAuthStore } from './stores/authStore'
import { useDiscoveryStore } from './stores/discoveryStore'
import { useLibraryStore } from './stores/libraryStore'
import { useTransmissionStore } from './stores/transmissionStore'
import { useFeedbackStore } from './stores/feedbackStore'
import { useTelemetryStore } from './stores/telemetryStore'
import { useSearchStore } from './stores/searchStore'
import Sidebar from './components/Sidebar.vue'
import AnimeSidebar from './themes/anime/AnimeSidebar.vue'
import AnimeTopbar from './themes/anime/AnimeTopbar.vue'
import TechSidebar from './themes/minimal/TechSidebar.vue'
import TechTopbar from './themes/minimal/TechTopbar.vue'
import PaperSidebar from './themes/paper/PaperSidebar.vue'
import PaperTopbar from './themes/paper/PaperTopbar.vue'
import PaperAmbientLayer from './themes/paper/PaperAmbientLayer.vue'
import SakuraClickFx from './themes/anime/SakuraClickFx.vue'
import SpatialAmbientLayer from './themes/minimal/SpatialAmbientLayer.vue'
import DiscoveryView from './components/DiscoveryView.vue'
import LibraryView from './components/LibraryView.vue'
import NexusGateView from './components/NexusGateView.vue'
const TransmissionsView = defineAsyncComponent(() => import('./components/TransmissionsView.vue'))
const SettingsView = defineAsyncComponent(() => import('./components/SettingsView.vue'))
const FeedbackView = defineAsyncComponent(() => import('./components/FeedbackView.vue'))
const CollectionView = defineAsyncComponent(() => import('./components/CollectionView.vue'))
const HajimiBeat = defineAsyncComponent(() => import('./components/HajimiBeat.vue'))
import BaseModal from './components/common/BaseModal.vue'
import { useSteamLauncher } from './composables/useSteamLauncher'
import Swal from 'sweetalert2'
import { t, initLang } from './i18n'
import { useTheme } from './composables/useTheme'

const { currentTheme } = useTheme()
const authStore = useAuthStore()
const discoveryStore = useDiscoveryStore()
const libraryStore = useLibraryStore()
const transmissionStore = useTransmissionStore()
const feedbackStore = useFeedbackStore()
const telemetryStore = useTelemetryStore()
const searchStore = useSearchStore()

const mainContainer = ref<HTMLElement | null>(null)
const currentView = ref('discovery')

// 页面切换埋点
let pageEnterTime = 0
let currentPageId = ''
watch(
  currentView,
  (newView, oldView) => {
    if (oldView && currentPageId) {
      telemetryStore.exitPage(currentPageId, Date.now() - pageEnterTime)
    }
    currentPageId = newView
    pageEnterTime = Date.now()
    telemetryStore.enterPage(newView)
  },
  { immediate: true }
)

const isRestartingSteam = ref(false)
const performanceMode = ref(false)

const onCustomCursorPointerDown = (e: MouseEvent) => {
  const target = e.target as HTMLElement | null
  if (target?.closest?.('[data-win-control]')) return
  if (currentTheme.value === 'paper') {
    document.documentElement.classList.add('paper-cursor-down')
  } else if (currentTheme.value === 'anime') {
    document.documentElement.classList.add('sakura-cursor-down')
  }
}
const onCustomCursorPointerUp = () => {
  const { classList } = document.documentElement
  if (classList.contains('paper-cursor-down') || classList.contains('sakura-cursor-down')) {
    classList.remove('paper-cursor-down', 'sakura-cursor-down')
  }
}
let customCursorListenersActive = false
const syncPaperCursorState = () => {
  const isPaper = currentTheme.value === 'paper' && !performanceMode.value
  const isSakura = currentTheme.value === 'anime' && !performanceMode.value
  const enabled = isPaper || isSakura
  document.documentElement.classList.toggle('paper-cursor-active', isPaper)
  document.documentElement.classList.toggle('sakura-cursor-active', isSakura)
  if (!isPaper) document.documentElement.classList.remove('paper-cursor-down')
  if (!isSakura) document.documentElement.classList.remove('sakura-cursor-down')

  if (enabled && !customCursorListenersActive) {
    customCursorListenersActive = true
    window.addEventListener('mousedown', onCustomCursorPointerDown, { passive: true })
    window.addEventListener('mouseup', onCustomCursorPointerUp, { passive: true })
    window.addEventListener('blur', onCustomCursorPointerUp)
    document.documentElement.addEventListener('mouseleave', onCustomCursorPointerUp, { passive: true })
  } else if (!enabled && customCursorListenersActive) {
    customCursorListenersActive = false
    window.removeEventListener('mousedown', onCustomCursorPointerDown)
    window.removeEventListener('mouseup', onCustomCursorPointerUp)
    window.removeEventListener('blur', onCustomCursorPointerUp)
    document.documentElement.removeEventListener('mouseleave', onCustomCursorPointerUp)
  }
}
watch([currentTheme, performanceMode], syncPaperCursorState, { immediate: true })
const showWelcomeModal = ref(false)

const handleWelcomeComplete = () => {
  showWelcomeModal.value = false
  if (pendingWelcomeDeepLinkAppId) {
    const aid = pendingWelcomeDeepLinkAppId
    pendingWelcomeDeepLinkAppId = ''
    handleDeepLinkDeploy({ appId: aid })
    return
  }
  currentView.value = 'settings'
}

const showInitError = ref(false)
const initErrorMsg = ref('')

const showUpdateCountdown = ref(false)
const updateCountdown = ref(5)
let updateCountdownTimer: ReturnType<typeof setInterval> | null = null

const showAppUpdateModal = ref(false)
const appUpdateInfo = ref({ latestVersion: '', currentVersion: '' })
const hasCheckedUpdate = ref(false)
const isFirstLaunchFlag = ref(false)

const showBootSplash = ref(true)
const showEngineUpdateModal = ref(false)
const isUpdatingEngine = ref(false)
const engineUpdateInfo = ref({ version: 0, engine: '' })
const escapeHtml = (val: unknown): string =>
  String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')

// 顶栏任务状态
const latestActiveTask = computed(() => {
  const list = transmissionStore.tasks
  return list.findLast(t => ['active', 'error', 'paused', 'waiting'].includes(t.status))
})

const globalBusy = computed(() => !!latestActiveTask.value)

const topBarColorClass = computed(() => {
  const task = latestActiveTask.value
  if (currentTheme.value === 'paper') {
    if (!task) return 'bg-[#667b48]'
    if (task.status === 'error') return 'bg-[#ba5243]'
    if (task.status === 'paused') return 'bg-[#a87628]'
    return 'bg-[#667b48]'
  }
  if (!task) return 'bg-primary'
  if (task.status === 'error') return 'bg-red-500 shadow-[0_0_15px_red]'
  if (task.status === 'paused') return 'bg-yellow-500/50'
  return 'bg-[#00f3ff] shadow-[0_0_20px_rgba(0,243,255,0.8)]'
})

let unsubLoginSuccess: (() => void) | null = null
let unsubTriggerUpdate: (() => void) | null = null
let unsubLibUpdated: (() => void) | null = null
let unsubSyncComplete: (() => void) | null = null
let unsubUpdateReady: (() => void) | null = null
let unsubUpdateError: (() => void) | null = null
let unsubDepotHealed: (() => void) | null = null
let unsubDeepLink: (() => void) | null = null
let unsubAutoLaunchSteam: (() => void) | null = null
let autoLaunchEnhanceTimer: ReturnType<typeof setTimeout> | null = null
let lastAutoLaunchAt = 0
let isAppUnmounted = false
let authSettled = false
const authSettledResolvers: Array<() => void> = []
const unsubAuthSettledFns: Array<() => void> = []
let pendingWelcomeDeepLinkAppId = ''
let pendingPostLoginAppId = ''

const markAuthSettled = () => {
  if (authSettled) return
  authSettled = true
  while (authSettledResolvers.length > 0) {
    authSettledResolvers.shift()?.()
  }
}

const waitForAuthSettled = (timeoutMs = 4500) => {
  if (authSettled || authStore.isLoggedIn || authStore.connectionError) {
    return Promise.resolve()
  }
  return new Promise<void>((resolve) => {
    let timer: ReturnType<typeof setTimeout> | null = null
    const done = () => {
      if (timer) { clearTimeout(timer); timer = null }
      resolve()
    }
    authSettledResolvers.push(done)
    timer = setTimeout(done, timeoutMs)
  })
}

const handleDeepLinkDeploy = async (payload: { appId?: string } | null | undefined) => {
  const appId = String(payload?.appId || '').trim()
  if (!/^\d{3,10}$/.test(appId)) return
  if (!authStore.isLoggedIn) {
    pendingPostLoginAppId = appId
    currentView.value = 'settings'
    const isPaper = currentTheme.value === 'paper'
    Swal.fire({
      toast: true,
      position: 'top-end',
      showConfirmButton: false,
      timer: 4500,
      icon: 'info',
      title: '请先登录 TitanCore 账号',
      text: `登录后将自动为您打开目标游戏 (AppID: ${appId})`,
      background: isPaper ? '#fffdf7' : '#0a0f16',
      color: isPaper ? '#353024' : '#00f3ff'
    })
    return
  }
  currentView.value = 'nexus_gate'
  await nextTick()
  await searchStore.doSearch(appId)
}

const STEAM_URL_RE = /(?:https?:\/\/)?(?:store\.steampowered\.com\/app|steamdb\.info\/app)\/(\d{3,10})(?:[/?#]|$)/i
const clipboardSteamPrompt = ref<{ appId: string; raw: string } | null>(null)
const clipboardPillUi = computed(() => {
  if (currentTheme.value === 'paper') return { shell: 'bg-[#fffdf7]/95 border-[#d4b77b] text-[#353024] shadow-[0_12px_32px_rgba(62,54,38,0.18)]', icon: 'text-[#667b48]', cta: 'bg-[#667b48] hover:bg-[#56693b] text-[#fffdf7]', close: 'text-[#6b6251] hover:bg-[#f6ebd0]' }
  if (currentTheme.value === 'anime') return { shell: 'bg-white/95 border-[#ffc2d9] text-[#4a2c40] shadow-[0_12px_32px_rgba(255,133,179,0.28)]', icon: 'text-[#d63b7c]', cta: 'bg-gradient-to-r from-[#ff7eb3] to-[#ff94c2] text-white hover:brightness-105', close: 'text-[#7a4e6b] hover:bg-[#fff0f6]' }
  if (currentTheme.value === 'minimal') return { shell: 'bg-[#090f1d]/90 border-white/25 text-white shadow-[0_18px_42px_rgba(0,0,0,0.72),inset_0_1px_0_rgba(255,255,255,0.28)]', icon: 'text-[#bae6fd]', cta: 'bg-gradient-to-r from-white to-[#c8e6ff] text-[#050811] hover:brightness-105', close: 'text-white/55 hover:bg-white/15 hover:text-white' }
  return { shell: 'bg-[#0b0e16]/94 border-[#00f3ff]/45 text-white shadow-[0_12px_36px_rgba(0,243,255,0.18)]', icon: 'text-[#00f3ff]', cta: 'bg-[#00f3ff] hover:bg-[#33f6ff] text-[#05070a]', close: 'text-white/55 hover:bg-white/15 hover:text-white' }
})
let lastHandledClipboardRaw = ''
let clipboardPromptTimer: ReturnType<typeof setTimeout> | null = null
let clipboardCheckTimer: ReturnType<typeof setTimeout> | null = null

const dismissClipboardSteamPrompt = () => {
  if (clipboardPromptTimer) {
    clearTimeout(clipboardPromptTimer)
    clipboardPromptTimer = null
  }
  clipboardSteamPrompt.value = null
}

const checkClipboardForSteamUrl = async () => {
  if (!document.hasFocus() || showBootSplash.value || showWelcomeModal.value || showUpdateCountdown.value || !authStore.isLoggedIn) return
  try {
    if (!navigator?.clipboard?.readText) return
    const raw = await navigator.clipboard.readText()
    const trimmed = String(raw || '').trim()
    if (!trimmed || trimmed === lastHandledClipboardRaw) return
    const m = trimmed.match(STEAM_URL_RE)
    if (!m) return
    lastHandledClipboardRaw = trimmed
    clipboardSteamPrompt.value = { appId: m[1], raw: trimmed }
    if (clipboardPromptTimer) clearTimeout(clipboardPromptTimer)
    clipboardPromptTimer = setTimeout(() => {
      clipboardPromptTimer = null
      clipboardSteamPrompt.value = null
    }, 6000)
  } catch {
    // 剪贴板不可读或无权限时完全静默
  }
}

const onWindowFocusClipboard = () => {
  document.documentElement.classList.remove('tc-window-unfocused')
  if (clipboardCheckTimer) clearTimeout(clipboardCheckTimer)
  clipboardCheckTimer = setTimeout(() => {
    clipboardCheckTimer = null
    checkClipboardForSteamUrl()
  }, 100)
}
const onWindowBlurPause = () => {
  document.documentElement.classList.add('tc-window-unfocused')
}

const openClipboardSteamApp = () => {
  const appId = clipboardSteamPrompt.value?.appId
  dismissClipboardSteamPrompt()
  if (appId) {
    handleDeepLinkDeploy({ appId })
  }
}

watch(() => authStore.isLoggedIn, (loggedIn) => {
  if (loggedIn && pendingPostLoginAppId) {
    const aid = pendingPostLoginAppId
    pendingPostLoginAppId = ''
    handleDeepLinkDeploy({ appId: aid })
  }
})
let bootSplashTimer: ReturnType<typeof setTimeout> | null = null
let bootSplashForceTimer: ReturnType<typeof setTimeout> | null = null
let welcomeModalTimer: ReturnType<typeof setTimeout> | null = null

const systemStatus = computed(() => {
  if (authStore.connectionError) return 'offline'
  if (authStore.isConnected && discoveryStore.syncPhase === 'ready') return 'ready'
  return 'syncing'
})

let minimizePending = false
const winControl = {
  min: () => {
    if (minimizePending) return
    minimizePending = true
    onCustomCursorPointerUp()
    window.electron?.window?.min?.()
    setTimeout(() => {
      minimizePending = false
    }, 120)
  },
  max: () => window.electron?.window?.max?.(),
  close: () => window.electron?.window?.close?.()
}

const BREADCRUMB_EN_MAP: Record<string, string> = {
  discovery: 'DISCOVERY',
  library: 'LIBRARY',
  transmissions: 'TRANSMISSIONS',
  hajimi_beat: 'HAJIMI BEAT',
  nexus_gate: 'NEXUS GATE',
  uplink: 'UPLINK',
  settings: 'SETTINGS'
}

const currentBreadcrumb = computed(() => {
  return BREADCRUMB_EN_MAP[currentView.value] || currentView.value.toUpperCase()
})

const PAPER_BREADCRUMB_KEY_MAP: Record<string, string> = {
  discovery: 'nav.discovery',
  library: 'nav.library',
  transmissions: 'nav.transmissions',
  hajimi_beat: 'nav.hajimi_beat',
  nexus_gate: 'nav.nexus_gate',
  uplink: 'nav.uplink',
  settings: 'nav.settings',
  collection: 'nav.collection'
}
const paperBreadcrumb = computed(() => {
  const key = PAPER_BREADCRUMB_KEY_MAP[currentView.value]
  return key ? t(key) : currentBreadcrumb.value
})

const {
  isSteamLaunching,
  launchSteamWithGuard
} = useSteamLauncher()

const handleRestartSteam = async () => {
  if (isRestartingSteam.value || isSteamLaunching.value) return
  lastAutoLaunchAt = Date.now()
  isRestartingSteam.value = true
  try {
    await launchSteamWithGuard({
      onError: (err) => {
        console.error('[TitanCore] Steam Restart Failed:', err)
      }
    })
  } catch (err) {
    console.error('[TitanCore] Steam Restart Failed:', err)
  } finally {
    isRestartingSteam.value = false
  }
}

const togglePerformanceMode = async () => {
  performanceMode.value = !performanceMode.value
  document.documentElement.classList.toggle('performance-mode', performanceMode.value)
  if (performanceMode.value) cleanupAudioSync()
  try {
    await window.electron.invoke('sys:set-config', 'performanceMode', performanceMode.value)
  } catch { /* 持久化失败仅影响重启后 */ }
}

// ======================= 工业级真实音频物理映射 =======================
const audioSyncLevel = ref(0)
let audioCtx: AudioContext | null = null
let analyser: AnalyserNode | null = null
let audioStream: MediaStream | null = null
let audioSource: MediaStreamAudioSourceNode | null = null
let audioAnimFrame = 0
let isAudioInitializing = false
let isRendering = false
let syncTimeout: ReturnType<typeof setTimeout> | null = null

let currentScale = 0.02
let currentOpacity = 0

const cleanupAudioSync = async () => {
  isRendering = false
  if (syncTimeout) clearTimeout(syncTimeout)
  if (audioAnimFrame) cancelAnimationFrame(audioAnimFrame)

  if (mainContainer.value) {
    mainContainer.value.style.setProperty('--halo-opacity', '0')
    mainContainer.value.style.setProperty('--bass-scale', '0')
    mainContainer.value.style.setProperty('--high-glow', '0')
  }

  audioSource?.disconnect()
  audioStream?.getTracks().forEach(t => t.stop())
  if (audioCtx && audioCtx.state !== 'closed') {
    try { await audioCtx.close() } catch {}
  }

  audioCtx = null
  analyser = null
  audioSource = null
  audioStream = null
  isAudioInitializing = false
  currentScale = 0.02
  currentOpacity = 0
}

watch(currentTheme, (theme) => {
  if ((theme === 'paper' || theme === 'anime') && audioSyncLevel.value !== 0) {
    audioSyncLevel.value = 0
    cleanupAudioSync()
  }
})

const handleVisibilityChange = () => {
  document.documentElement.classList.toggle('tc-window-paused', document.hidden)
  if (currentTheme.value === 'paper' || currentTheme.value === 'anime' || audioSyncLevel.value !== 1 || performanceMode.value) return
  if (document.hidden) {
    cleanupAudioSync()
  } else {
    if (syncTimeout) clearTimeout(syncTimeout)
    syncTimeout = setTimeout(startAudioSync, 300)
  }
}

const toggleAudioSync = async () => {
  if (currentTheme.value === 'paper' || currentTheme.value === 'anime') {
    audioSyncLevel.value = 0
    await cleanupAudioSync()
    return
  }
  audioSyncLevel.value = audioSyncLevel.value === 1 ? 0 : 1
  await cleanupAudioSync()
  if (audioSyncLevel.value === 1 && !performanceMode.value) {
    syncTimeout = setTimeout(startAudioSync, 300)
  }
}

const startAudioSync = async () => {
  if (currentTheme.value === 'paper' || currentTheme.value === 'anime' || audioStream || isAudioInitializing) return
  isAudioInitializing = true
  try {
    let sourceId = ''
    if (window.electron?.sys?.getDesktopAudioSource) {
      sourceId = await Promise.race([
        window.electron.sys.getDesktopAudioSource(),
        new Promise<string>((_, reject) => setTimeout(() => reject(new Error('Audio timeout')), 5000))
      ])
    }

    const constraints: any = sourceId
      ? {
          audio: { mandatory: { chromeMediaSource: 'desktop', chromeMediaSourceId: sourceId } },
          video: { mandatory: { chromeMediaSource: 'desktop', chromeMediaSourceId: sourceId, maxWidth: 64, maxHeight: 64 } }
        }
      : { audio: true, video: false }

    const rawStream = await navigator.mediaDevices.getUserMedia(constraints)
    if (!isAudioInitializing || audioSyncLevel.value !== 1) {
      rawStream.getTracks().forEach(t => t.stop())
      return
    }

    if (sourceId) {
      rawStream.getVideoTracks().forEach(track => {
        track.stop()
        rawStream.removeTrack(track)
      })
    }

    audioStream = rawStream
    audioCtx = new window.AudioContext()
    analyser = audioCtx.createAnalyser()
    analyser.fftSize = 128
    analyser.smoothingTimeConstant = 0.2 // 降低平滑，提升瞬态响应
    audioSource = audioCtx.createMediaStreamSource(audioStream)
    audioSource.connect(analyser)

    const dataArray = new Uint8Array(analyser.frequencyBinCount)
    isRendering = true

    const renderLoop = () => {
      if (!isRendering || performanceMode.value || audioSyncLevel.value !== 1 || !analyser || !mainContainer.value) return

      analyser.getByteFrequencyData(dataArray)

      // 1. 暴力提取底鼓与低音 (0, 1, 2 频段)
      // 放大低频权重，确保鼓点清晰
      const subBassRaw = (dataArray[0] * 1.2 + dataArray[1] * 0.8 + dataArray[2] * 0.5) / 2.5
      const normBass = Math.min(1, subBassRaw / 255)

      // 2. 中高频提取
      let midSum = 0
      for (let i = 3; i < 9; i++) midSum += dataArray[i]
      const midAvg = midSum / 6 / 255

      let highSum = 0
      for (let i = 9; i < 24; i++) highSum += dataArray[i]
      const highAvg = highSum / 15 / 255

      // 3. 纯粹映射目标值 (有声音就起，没声音就趴)
      // Math.pow(normBass, 1.5) 用曲线压制小杂音，让真正的重音爆发拉满
      const targetScale = 0.015 + Math.pow(normBass, 1.5) * 0.85 
      const targetOpacity = normBass * 0.6 // 亮度直接挂钩低频力量

      // 4. 真实物理回弹计算：极速爆发，干脆回落
      if (targetScale > currentScale) {
        currentScale += (targetScale - currentScale) * 0.80 // 80% 的速度冲刺上升 (Attack)
      } else {
        currentScale += (targetScale - currentScale) * 0.15 // 15% 的速率干净下坠 (Release)
      }

      if (targetOpacity > currentOpacity) {
        currentOpacity += (targetOpacity - currentOpacity) * 0.70
      } else {
        currentOpacity += (targetOpacity - currentOpacity) * 0.15
      }

      // 5. 防御性触底边界
      if (currentScale < 0.015) currentScale = 0.015
      if (currentOpacity < 0) currentOpacity = 0

      // 6. 注入渲染变量
      const isPaperAudio = currentTheme.value === 'paper'
      const midHueVal = (isPaperAudio ? 92 + midAvg * 14 : 183 + midAvg * 8).toFixed(0)
      mainContainer.value.style.setProperty('--bass-scale', currentScale.toFixed(3))
      mainContainer.value.style.setProperty('--halo-opacity', currentOpacity.toFixed(3))
      mainContainer.value.style.setProperty('--mid-hue', midHueVal)
      mainContainer.value.style.setProperty('--high-glow', (0.3 + highAvg * 0.7).toFixed(3))
      document.documentElement.style.setProperty('--halo-opacity', currentOpacity.toFixed(3))
      document.documentElement.style.setProperty('--mid-hue', midHueVal)

      if (isRendering) audioAnimFrame = requestAnimationFrame(renderLoop)
    }
    renderLoop()
  } catch (e) {
    console.warn('[TitanCore] 音频矩阵同步未就绪:', e)
    audioSyncLevel.value = 0
    await cleanupAudioSync()
  } finally {
    isAudioInitializing = false
  }
}

const executeEngineUpdate = async () => {
  isUpdatingEngine.value = true
  const isPaper = currentTheme.value === 'paper'
  try {
    const res = await window.electron.invoke('engine:apply-latest-update')
    if (res?.success) {
      showEngineUpdateModal.value = false
      await Swal.fire({ title: t('app.engineUpdateSuccess'), text: t(res.msg), icon: 'success', background: isPaper ? '#fffdf7' : '#121212', color: isPaper ? '#353024' : '#00f3ff', timer: 3000, showConfirmButton: false })
    } else {
      Swal.fire({ title: t('app.overwriteFailed'), text: res?.msg ? t(res.msg) : t('app.unknownBlock'), icon: 'error', background: isPaper ? '#fffdf7' : '#121212', color: isPaper ? '#353024' : '#fff', confirmButtonColor: isPaper ? '#ba5243' : '#ef4444' })
    }
  } catch (e: any) {
    Swal.fire({ title: t('app.systemError'), text: e.message, icon: 'error', background: isPaper ? '#fffdf7' : '#121212', color: isPaper ? '#353024' : '#fff', confirmButtonColor: isPaper ? '#ba5243' : '#ef4444' })
  } finally {
    isUpdatingEngine.value = false
  }
}

const handleEngineUpdateModalClose = () => {
  showEngineUpdateModal.value = false
}

const checkAppUpdate = async () => {
  try {
    const res = await window.electron.sys.checkUpdate()
    if (res?.hasUpdate) {
      appUpdateInfo.value = { latestVersion: res.latestVersion, currentVersion: res.currentVersion }
      return true
    }
  } catch (e) {
    console.warn('[App] 主程序更新检查失败:', e)
  }
  return false
}

const startAppUpdate = async () => {
  const isPaper = currentTheme.value === 'paper'
  try {
    const res = await window.electron.sys.startUpdate()
    showAppUpdateModal.value = false
    if (res?.success) {
      Swal.fire({ title: t('app.appUpdateStarted'), text: t('app.appUpdateAutoInstall'), icon: 'success', background: isPaper ? '#fffdf7' : '#121212', color: isPaper ? '#353024' : '#00f3ff', timer: 3000, showConfirmButton: false })
    } else {
      Swal.fire({ title: t('app.appUpdateStartFailed'), text: res?.msg || t('app.unknownError'), icon: 'error', background: isPaper ? '#fffdf7' : '#121212', color: isPaper ? '#353024' : '#fff', confirmButtonColor: isPaper ? '#ba5243' : '#ef4444' })
    }
  } catch (e: any) {
    Swal.fire({ title: t('app.systemError'), text: e.message, icon: 'error', background: isPaper ? '#fffdf7' : '#121212', color: isPaper ? '#353024' : '#fff', confirmButtonColor: isPaper ? '#ba5243' : '#ef4444' })
  }
}

const handleAppUpdateModalClose = () => {
  showAppUpdateModal.value = false
  // 主程序弹窗处理完毕（关闭/稍后）后，继续触发引擎更新弹窗
  checkEngineUpdate()
}

const checkEngineUpdate = async () => {
  try {
    let currentEngine = (await window.electron.invoke('sys:get-config', 'unlock_engine')) || 'ost'
    if (currentEngine !== 'ost') {
      await window.electron.invoke('sys:set-config', 'unlock_engine', 'ost')
      currentEngine = 'ost'
    }

    const engineUpdateCheck = await window.electron.invoke('engine:silent-check', currentEngine).catch(() => ({ hasUpdate: false }))
    if (engineUpdateCheck?.hasUpdate) {
      engineUpdateInfo.value = {
        version: engineUpdateCheck.version,
        engine: currentEngine
      }
      showEngineUpdateModal.value = true
    }
  } catch (e) {
    console.warn('[App] 引擎更新检测失败:', e)
  }
}

const runUpdateCheck = async () => {
  if (hasCheckedUpdate.value) return
  hasCheckedUpdate.value = true

  try {
    const appHasUpdate = await checkAppUpdate()
    if (appHasUpdate) {
      // 主程序有更新：先展示主程序弹窗（关闭或处理后无缝接力引擎检测）
      showAppUpdateModal.value = true
    } else {
      // 主程序无更新：立即独立检测引擎更新
      await checkEngineUpdate()
    }
  } catch (e) {
    console.warn('[App] 更新检测失败:', e)
    // 即使主程序检测异常，引擎检测依然独立运行
    await checkEngineUpdate()
  }
}

const handleNavigationBroadcast = (e: any) => {
  const detail = e?.detail
  if (!detail) return
  if (typeof detail === 'string') {
    currentView.value = detail
  } else if (detail.view) {
    if (detail.payload) {
      ;(window as any).__titanCollectionPayload = detail.payload
    }
    currentView.value = detail.view
  }
}

const handleFeedbackReply = () => {
  if (currentView.value !== 'uplink') {
    const isPaper = currentTheme.value === 'paper'
    Swal.fire({
      toast: true,
      position: 'top-end',
      icon: 'info',
      title: t('app.hajimiReply'),
      background: isPaper ? '#fffdf7' : '#0a0a15',
      color: isPaper ? '#353024' : '#00f3ff',
      timer: 4000,
      showConfirmButton: false
    })
  }
}

const goToFeedback = () => {
  feedbackStore.markRead()
  currentView.value = 'uplink'
}

const startUpdateCountdown = () => {
  if (updateCountdownTimer) clearInterval(updateCountdownTimer)
  showUpdateCountdown.value = true
  updateCountdown.value = 5
  updateCountdownTimer = setInterval(() => {
    updateCountdown.value--
    if (updateCountdown.value <= 0) {
      if (updateCountdownTimer) clearInterval(updateCountdownTimer)
      updateCountdownTimer = null
      window.electron.invoke('app:execute-update')
    }
  }, 1000)
}

onMounted(async () => {
  searchStore.initRadar().catch(() => {})
  // 启动屏超时强拆兜底：无论初始化或 IPC 握手是否异常，上限 2500ms 强制移除启动屏，杜绝死锁停留在 "T"
  bootSplashForceTimer = setTimeout(() => {
    if (showBootSplash.value) {
      showBootSplash.value = false
    }
  }, 2500)

  // 1. 监听置顶（保住侧边栏状态不会漏）
  unsubLoginSuccess = window.electron.on('auth:login-success', async () => {
    // 【架构解耦】严禁在此触发公共库同步！公共库由主进程生命周期单向驱动
    // 登录成功只拉取用户个人的云端收藏与进度
    libraryStore.pullCloud().catch(() => {})
  })

  unsubTriggerUpdate = window.electron.on('app:trigger-update-check', () => {
    if (!isFirstLaunchFlag.value) runUpdateCheck()
  })

  // 2. 状态机闭环：公共库同步完毕（无论是增量还是 304 还是首发全量），统一在此置 ready
  unsubLibUpdated = window.electron.on('titan:library-updated', (payload: any) => {
    discoveryStore.setSyncPhase('ready')
    discoveryStore.fetchResources(false)
  })

  unsubSyncComplete = window.electron.on('lifecycle:sync-complete', () => {
    discoveryStore.setSyncPhase('ready')
    discoveryStore.fetchResources(false)
  })

  unsubUpdateReady = window.electron.on('app:update-ready', () => {
    startUpdateCountdown()
  })

  unsubUpdateError = window.electron.on('app:update-error', (errMsg: string) => {
    const isPaper = currentTheme.value === 'paper'
    Swal.fire({
      toast: true,
      position: 'top-end',
      showConfirmButton: false,
      timer: 5000,
      title: t('app.updateSystemError'),
      text: t(errMsg),
      icon: 'error',
      background: isPaper ? '#fffdf7' : '#0a0f16',
      color: isPaper ? '#993e32' : '#ff4444'
    })
  })

  unsubDepotHealed = window.electron.on('titan:depot-healed', (data: { appId: number; depotId: number; reason?: string }) => {
    const isPaper = currentTheme.value === 'paper'
    const msgKey = data.reason === 'shared_overwrite'
      ? 'app.depotHealedShared'
      : data.reason === 'manifest_preseeded'
        ? 'app.depotHealedPreseeded'
        : 'app.depotHealedDefault'
    Swal.fire({
      toast: true,
      position: 'top-end',
      showConfirmButton: false,
      timer: 5000,
      title: t('app.depotHealedTitle'),
      text: t(msgKey, { depotId: data.depotId }),
      icon: 'success',
      background: isPaper ? '#fffdf7' : '#0a0f16',
      color: isPaper ? '#3f5b32' : '#00f3ff'
    })
  })

  // 在任何 await 之前提前挂载认证就绪与热启动深链监听，杜绝快速握手时事件漏接
  unsubAuthSettledFns.push(
    window.electron.on('auth:bootstrap', markAuthSettled),
    window.electron.on('auth:ready-guest', markAuthSettled),
    window.electron.on('auth:session-invalid', markAuthSettled),
    window.electron.on('auth:status', (d: any) => { if (d?.error) markAuthSettled() })
  )
  unsubDeepLink = window.electron.on('titan:deep-link', async (payload: { appId?: string }) => {
    await waitForAuthSettled(3000)
    handleDeepLinkDeploy(payload)
  })

  // 3. 防丢失兜底回查（如果同步极快在监听前就结束了，补偿置 ready）
  window.electron.invoke('sys:get-sync-state').then((s: any) => {
    if (s && !s.running && s.lastSyncAt) discoveryStore.setSyncPhase('ready')
  }).catch(() => {})

  try {
    await initLang()
  } catch (err) {
    console.warn('[App] 语言配置加载降级:', err)
  }

  window.addEventListener('titan-navigate', handleNavigationBroadcast)
  window.addEventListener('focus', onWindowFocusClipboard)
  window.addEventListener('blur', onWindowBlurPause)
  document.documentElement.classList.toggle('tc-window-paused', document.hidden)
  document.documentElement.classList.toggle('tc-window-unfocused', !document.hasFocus())
  document.addEventListener('visibilitychange', handleVisibilityChange)

  let isFirstLaunch = false
  try {
    // 客户端就绪握手（主进程 0ms 返回首发标记）
    const res = await window.electron.invoke('sys:client-ready')
    isFirstLaunch = res?.isFirstLaunch ?? false
  } catch (err) {
    console.error('[App] 主进程就绪握手异常，安全降级:', err)
  }
  isFirstLaunchFlag.value = isFirstLaunch

  if (isFirstLaunch) {
    // 首发仪式感：1800ms 完整 Logo 扫光动画屏障
    await new Promise(resolve => setTimeout(resolve, 1800))
    currentView.value = 'settings'
    showBootSplash.value = false
    welcomeModalTimer = setTimeout(() => {
      showWelcomeModal.value = true
      discoveryStore.fetchResources(false)
    }, 300)
  } else {
    // 日常冷启：300ms 动态时钟，极速开屏（告别 ~2.1s 呆滞等待）
    // 【时序修复】不再盲目置 ready：首屏查库可能早于后台同步落库(日志中"返回0条"即此)，
    // 统一由 titan:library-updated 事件驱动 ready+刷新，304无变化也会触发该事件
    try {
      discoveryStore.init()
    } catch (err) {
      console.warn('[App] 发现页仓库初始化降级:', err)
    }
    bootSplashTimer = setTimeout(() => {
      showBootSplash.value = false
    }, 300)
  }

  try {
    const savedPerfMode = await window.electron.invoke('sys:get-config', 'performanceMode')
    performanceMode.value = !!savedPerfMode
  } catch {
    performanceMode.value = false
  }

  if (performanceMode.value) {
    document.documentElement.classList.add('performance-mode')
  }

  try {
    await feedbackStore.loadLocal()
    feedbackStore.startPolling()
  } catch (err) {
    console.warn('[App] 反馈系统初始化跳过:', err)
  }

  unsubAutoLaunchSteam = window.electron.on('titan:auto-launch-steam', () => {
    const now = Date.now()
    if (now - lastAutoLaunchAt < 5000 || isFirstLaunchFlag.value) return
    lastAutoLaunchAt = now
    launchSteamWithGuard({ silentSuccess: true })
  })

  window.addEventListener('feedback:new-reply', handleFeedbackReply)
  window.electron.invoke('titan:consume-pending-deeplink').then(async (pending: { appId?: string } | null) => {
    const appId = String(pending?.appId || '').trim()
    if (!/^\d{3,10}$/.test(appId)) return
    if (isFirstLaunch) {
      pendingWelcomeDeepLinkAppId = appId
      return
    }
    await waitForAuthSettled(4500)
    handleDeepLinkDeploy({ appId })
  }).catch(() => {})

  // 启动增强：非首次安装时，等待登录就绪并预留 6 秒宽限时间，自动走纯净模式拉起 Steam
  if (!isFirstLaunch) {
    window.electron.invoke('sys:get-config', 'pref_launch_enhance').then(async (enabled: boolean) => {
      if (!enabled || isAppUnmounted) return
      await waitForAuthSettled(6000)
      if (isAppUnmounted) return
      autoLaunchEnhanceTimer = setTimeout(() => {
        if (!isAppUnmounted && !isSteamLaunching.value && lastAutoLaunchAt === 0) {
          lastAutoLaunchAt = Date.now()
          launchSteamWithGuard({ silentSuccess: true })
        }
      }, 6000)
    }).catch(() => {})
  }
})

onUnmounted(() => {
  isAppUnmounted = true
  if (customCursorListenersActive) {
    customCursorListenersActive = false
    window.removeEventListener('mousedown', onCustomCursorPointerDown)
    window.removeEventListener('mouseup', onCustomCursorPointerUp)
    window.removeEventListener('blur', onCustomCursorPointerUp)
    document.documentElement.removeEventListener('mouseleave', onCustomCursorPointerUp)
  }
  document.documentElement.classList.remove('paper-cursor-active', 'paper-cursor-down', 'sakura-cursor-active', 'sakura-cursor-down')
  window.removeEventListener('titan-navigate', handleNavigationBroadcast)
  window.removeEventListener('focus', onWindowFocusClipboard)
  window.removeEventListener('blur', onWindowBlurPause)
  window.removeEventListener('feedback:new-reply', handleFeedbackReply)
  document.removeEventListener('visibilitychange', handleVisibilityChange)
  document.documentElement.classList.remove('tc-window-paused', 'tc-window-unfocused')
  if (clipboardPromptTimer) clearTimeout(clipboardPromptTimer)
  if (clipboardCheckTimer) clearTimeout(clipboardCheckTimer)
  unsubLoginSuccess?.()
  unsubTriggerUpdate?.()
  unsubLibUpdated?.()
  unsubSyncComplete?.()
  unsubUpdateReady?.()
  unsubUpdateError?.()
  unsubDepotHealed?.()
  unsubDeepLink?.()
  unsubAutoLaunchSteam?.()
  if (autoLaunchEnhanceTimer) clearTimeout(autoLaunchEnhanceTimer)
  while (unsubAuthSettledFns.length > 0) {
    unsubAuthSettledFns.pop()?.()
  }
  if (bootSplashTimer) clearTimeout(bootSplashTimer)
  if (bootSplashForceTimer) clearTimeout(bootSplashForceTimer)
  if (welcomeModalTimer) clearTimeout(welcomeModalTimer)
  if (updateCountdownTimer) clearInterval(updateCountdownTimer)
  cleanupAudioSync()
  feedbackStore.stopPolling()
})
</script>

<style scoped>
.steam-restart-container { display: flex; align-items: center; justify-content: center; }

.flowing-light-ring {
  position: absolute; inset: -2px; border-radius: 50%;
  background: conic-gradient(from 180deg, var(--primary) 0%, transparent 60%);
  mask-image: radial-gradient(transparent 60%, black 61%); -webkit-mask-image: radial-gradient(transparent 60%, black 61%);
  opacity: 0; transition: opacity 0.3s cubic-bezier(0.4, 0, 0.2, 1); pointer-events: none; z-index: 5;
}
.flowing-light-ring.active { opacity: 1; animation: flow-spin 2s linear infinite; }
@keyframes flow-spin { to { transform: rotate(360deg); } }
.steam-restart-container:hover .flowing-light-ring:not(.active) { opacity: 0.5; }
.flowing-light-ring.stop-animation { animation: none !important; }

.quantum-pillar {
  position: absolute; left: 50%; top: 50%; width: 2px; height: 100vh; margin-left: -1px;
  background: linear-gradient(to bottom, transparent, hsl(var(--mid-hue, 183), 100%, 50%), transparent);
  opacity: var(--high-glow, 0.5); filter: drop-shadow(0 0 12px hsl(var(--mid-hue, 183), 100%, 60%));
  transform-origin: center; pointer-events: none;
}
.quantum-pillar.quantum-pillar-paper {
  background: linear-gradient(to bottom, transparent, #667b48, #d4b77b, transparent);
  filter: none;
}

.welcome-modal-content {
  animation: modal-fade-up 0.5s cubic-bezier(0.16, 1, 0.3, 1) backwards;
}
.clipboard-pill-enter-active,
.clipboard-pill-leave-active {
  transition: opacity 0.22s cubic-bezier(0.16, 1, 0.3, 1), transform 0.22s cubic-bezier(0.16, 1, 0.3, 1);
}
.clipboard-pill-enter-from,
.clipboard-pill-leave-to {
  opacity: 0;
  transform: translate(-50%, 10px) scale(0.96);
}
@keyframes modal-fade-up {
  0% { transform: translateY(20px) scale(0.98); opacity: 0; }
  100% { transform: translateY(0) scale(1); opacity: 1; }
}
</style>

<style>
/* ========== 全新完美级简大厂风 T 启动动画规范 ========== */
.boot-splash { contain: layout style; }

.tc-pure-logo {
  font-size: clamp(90px, 12vw, 180px);
  font-weight: 900;
  line-height: 1;
  letter-spacing: -0.05em;
  color: #00f3ff;
  background: linear-gradient(
    90deg,
    #00b4d8 0%,
    #00f3ff 35%,
    #ffffff 50%,
    #00f3ff 65%,
    #00b4d8 100%
  );
  background-size: 300% auto;
  -webkit-background-clip: text;
  -webkit-text-fill-color: transparent;
  filter: drop-shadow(0 0 35px rgba(0, 243, 255, 0.35));
  animation: tc-logo-cinematic-sweep 1.8s cubic-bezier(0.2, 0.8, 0.2, 1) forwards;
}

@keyframes tc-logo-cinematic-sweep {
  0% {
    opacity: 0;
    transform: scale(0.94);
    background-position: 250% center;
    filter: drop-shadow(0 0 0px rgba(0, 243, 255, 0));
  }
  25% {
    opacity: 1;
    transform: scale(1);
    filter: drop-shadow(0 0 40px rgba(0, 243, 255, 0.45));
  }
  100% {
    opacity: 1;
    transform: scale(1);
    background-position: -150% center;
    filter: drop-shadow(0 0 20px rgba(0, 243, 255, 0.2));
  }
}

.splash-fade-leave-active {
  transition: opacity 0.4s cubic-bezier(0.4, 0, 0.2, 1);
  pointer-events: none !important;
}
.splash-fade-leave-to {
  opacity: 0;
  pointer-events: none !important;
}

/* ========== 性能模式降级与穿透规则 ========== */
html.performance-mode .animate-fade-in, 
html.performance-mode .animate-fade-in-up,
html.performance-mode .animate-scale-in,
html.performance-mode .animate-scale-up,
html.performance-mode .animate-modal-scale,
html.performance-mode .animate-pop-in,
html.performance-mode .animate-slide-in-left,
html.performance-mode .animate-slide-in-up,
html.performance-mode .tc-card-entry,
html.performance-mode .welcome-modal-content { 
  animation: none !important; 
  opacity: 1 !important; 
  transform: none !important; 
}

.performance-mode .animate-pulse, 
.performance-mode .animate-spin, 
.performance-mode .animate-bounce,
.performance-mode .animate-progress-gpu, 
.performance-mode .animate-flow, 
.performance-mode .cyber-breathe,
.performance-mode .rgb-glow, 
.performance-mode .slider-thumb-cyber::-webkit-slider-thumb, 
.performance-mode .vip-avatar-frame, 
.performance-mode .vip-flow-line, 
.performance-mode .vip-flow-line::before,
.performance-mode .animate-breathe,
.performance-mode .animate-scan-beam,
.performance-mode [class*="shimmer"],
.performance-mode .tc-light-sweep { 
  animation-play-state: paused !important; 
}

.performance-mode .animate-breathe {
  opacity: 0.4 !important;
}

.performance-mode [class*="backdrop-blur"],
.performance-mode [style*="backdrop-filter"] {
  backdrop-filter: none !important;
  -webkit-backdrop-filter: none !important;
}

.performance-mode .will-change-transform,
.performance-mode [style*="will-change"] {
  will-change: auto !important;
}

.performance-mode .blur-xl {
  filter: none !important;
}
.performance-mode .group:hover .blur-xl {
  opacity: 0 !important;
}

html.performance-mode .search-enter,
html.performance-mode .tc-warp-enter {
  animation: none !important;
  opacity: 1 !important;
  transform: none !important;
}
.performance-mode .search-exit,
.performance-mode .tc-warp-exit {
  animation-play-state: paused !important;
}
</style>