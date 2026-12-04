<template>
  <BaseModal
    :visible="visible"
    @close="$emit('close')"
    :show-close="true"
    :container-class="containerClass"
  >
    <div 
      class="absolute top-0 left-0 w-full h-0.5" 
      :class="currentTheme === 'paper' ? 'bg-gradient-to-r from-[#a8ba78]/35 via-[#667b48]/65 to-[#d4b77b]/40' : currentTheme === 'anime' ? 'bg-gradient-to-r from-transparent via-[#ff85b3] to-transparent' : 'bg-gradient-to-r from-transparent via-[#00f3ff]/50 to-transparent'"
    ></div>

    <div class="flex items-center justify-between gap-3 mb-6 border-b pb-4 shrink-0" :class="currentTheme === 'paper' ? 'border-[#5a4e38]/12' : currentTheme === 'anime' ? 'border-[#e2d4f0]' : 'border-white/5'">
      <div class="flex items-center gap-3">
        <span class="text-base font-bold tracking-wide" :class="titleTextClass">{{ modalTitle }}</span>
        <span class="text-xs font-code px-3 py-1 rounded-full border font-bold" :class="tierTagClass">
          {{ t('docs.playerBadge') }}
        </span>
      </div>
    </div>

    <div class="flex flex-wrap items-center gap-2 mb-6 shrink-0">
      <button
        v-for="tab in docTabs"
        :key="tab.id"
        @click="activeDocTab = tab.id"
        class="px-5 py-2.5 rounded-lg text-sm font-bold font-code tracking-widest transition-all border"
        :class="getTabClass(tab.id)"
      >
        {{ tab.label }}
      </button>
    </div>

    <div class="flex-1 min-h-0 overflow-y-auto custom-scrollbar space-y-4 pr-1">
      <!-- ==================== 日常赞助 / 永久赞助 特权与实操指南 ==================== -->
      <div v-if="activeDocTab === 'perks'" class="space-y-4 animate-fade-in">
        <!-- 永久指挥官专属致谢横幅（干净分层卡，零广告） -->
        <div v-if="userTier >= 2" class="rounded-xl p-5" :class="layeredSubtleClass">
          <div class="font-bold text-base mb-1.5" :class="titleTextClass">{{ t('docs.lv2.welcomeTitle') }}</div>
          <p class="text-sm leading-relaxed" :class="descTextClass">{{ t('docs.lv2.welcomeDesc') }}</p>
        </div>

        <GuideDiagram variant="perks" :tier="userTier" :ost-mode="ostMode" :gate-active-count="gateActiveCount" />

        <!-- 永久指挥官 4 卡片 -->
        <div v-if="userTier >= 2" class="space-y-3">
          <div class="rounded-xl p-5" :class="cardBgClass">
            <div class="font-bold mb-1.5 text-base" :class="titleTextClass">{{ t('docs.lv2.quotaTitle') }}</div>
            <p class="text-sm leading-relaxed" :class="descTextClass">{{ t('docs.lv2.quotaDesc') }}</p>
          </div>
          <div class="rounded-xl p-5" :class="layeredSubtleClass">
            <div class="font-bold mb-1.5 text-base" :class="titleTextClass">{{ t('docs.lv2.denuvoTitle') }}</div>
            <p class="text-sm leading-relaxed" :class="descTextClass">{{ t('docs.lv2.denuvoDesc') }}</p>
          </div>
          <div class="rounded-xl p-5" :class="cardBgClass">
            <div class="font-bold mb-1.5 text-base" :class="titleTextClass">{{ t('docs.lv2.cloudTitle') }}</div>
            <p class="text-sm leading-relaxed" :class="descTextClass">{{ t('docs.lv2.cloudDesc') }}</p>
          </div>
          <div class="rounded-xl p-5" :class="layeredSubtleClass">
            <div class="font-bold mb-1.5 text-base" :class="titleTextClass">{{ t('docs.lv2.extraTitle') }}</div>
            <p class="text-sm leading-relaxed" :class="descTextClass">{{ t('docs.lv2.extraDesc') }}</p>
          </div>
          <div class="rounded-xl p-4 text-sm leading-relaxed" :class="cardBgClass">
            <span class="font-bold" :class="titleTextClass">{{ t('docs.lv2.allFreeLabel') }}：</span>
            <span :class="descTextClass">{{ t('docs.lv2.allFreeDesc') }}</span>
          </div>
        </div>

        <!-- 日常赞助 3 卡片 -->
        <div v-else class="space-y-3">
          <div class="rounded-xl p-5" :class="cardBgClass">
            <div class="font-bold mb-1.5 text-base" :class="titleTextClass">{{ t('docs.lv1.quotaTitle') }}</div>
            <p class="text-sm leading-relaxed" :class="descTextClass">{{ t('docs.lv1.quotaDesc') }}</p>
          </div>
          <div class="rounded-xl p-5" :class="layeredSubtleClass">
            <div class="font-bold mb-1.5 text-base" :class="titleTextClass">{{ t('docs.lv1.patchTitle') }}</div>
            <p class="text-sm leading-relaxed" :class="descTextClass">{{ t('docs.lv1.patchDesc') }}</p>
          </div>
          <div class="rounded-xl p-5" :class="cardBgClass">
            <div class="font-bold mb-1.5 text-base" :class="titleTextClass">{{ t('docs.lv1.cloudTitle') }}</div>
            <p class="text-sm leading-relaxed" :class="descTextClass">{{ t('docs.lv1.cloudDesc') }}</p>
          </div>
          <div class="rounded-xl p-4 text-sm leading-relaxed" :class="layeredSubtleClass">
            <span class="font-bold" :class="titleTextClass">{{ t('docs.lv1.lv2HintTitle') }}：</span>
            <span :class="descTextClass">{{ t('docs.lv1.lv2HintDesc') }}</span>
          </div>
        </div>
      </div>

      <!-- ==================== 3 步入库 & 什么是 AppID ==================== -->
      <div v-if="activeDocTab === 'deploy'" class="space-y-4 animate-fade-in">
        <div class="rounded-xl p-5" :class="cardBgClass">
          <div class="text-base font-bold mb-1.5" :class="titleTextClass">{{ t('docs.v2.originTitle') }}</div>
          <p class="text-sm leading-relaxed" :class="descTextClass">{{ t('docs.v2.originDesc') }}</p>
        </div>

        <GuideDiagram variant="appid" :ost-mode="ostMode" :gate-active-count="gateActiveCount" />

        <div class="rounded-xl p-5" :class="layeredSubtleClass">
          <div class="text-base font-bold mb-1.5" :class="titleTextClass">{{ t('docs.v2.communityTitle') }}</div>
          <p class="text-sm leading-relaxed" :class="descTextClass">{{ t('docs.v2.communityDesc') }}</p>
        </div>
      </div>

      <!-- ==================== 安全防线 & 路径指引（干净分层卡片） ==================== -->
      <div v-if="activeDocTab === 'safety'" class="space-y-4 animate-fade-in">
        <GuideDiagram variant="safety" :ost-mode="ostMode" :gate-active-count="gateActiveCount" />

        <div class="space-y-3">
          <div class="rounded-xl p-5" :class="cardBgClass">
            <div class="font-bold mb-1.5 text-base" :class="titleTextClass">{{ t('docs.v2.pureTitle') }}</div>
            <p class="text-sm leading-relaxed" :class="descTextClass">{{ t('docs.v2.pureDesc') }}</p>
          </div>
          <div class="rounded-xl p-5" :class="layeredSubtleClass">
            <div class="font-bold mb-1.5 text-base" :class="titleTextClass">{{ t('docs.v2.gateTitle') }}</div>
            <p class="text-sm leading-relaxed" :class="descTextClass">{{ t('docs.v2.gateDesc') }}</p>
          </div>
          <div class="rounded-xl p-5" :class="cardBgClass">
            <div class="font-bold mb-1.5 text-base" :class="titleTextClass">{{ t('docs.v2.pathMapTitle') }}</div>
            <p class="text-sm leading-relaxed" :class="descTextClass">{{ t('docs.v2.pathMapDesc') }}</p>
          </div>
        </div>
      </div>

      <!-- ==================== 100% 免费开源 & 赞助权益说明 ==================== -->
      <div v-if="activeDocTab === 'tiers'" class="space-y-4 animate-fade-in">
        <GuideDiagram variant="tiers" :tier="userTier" />

        <div class="rounded-xl p-5" :class="cardBgClass">
          <div class="text-base font-bold mb-1.5" :class="titleTextClass">{{ t('docs.v2.openSourceTitle') }}</div>
          <p class="text-sm leading-relaxed" :class="descTextClass">{{ t('docs.v2.openSourceDesc') }}</p>
        </div>

        <div class="rounded-xl p-5" :class="layeredSubtleClass">
          <div class="font-bold mb-1.5 text-base" :class="titleTextClass">{{ t('docs.builtin.minigame.title') }}</div>
          <p class="text-sm leading-relaxed" :class="descTextClass">{{ t('docs.v2.minigameHint') }}</p>
        </div>
      </div>

      <!-- ==================== 常见排雷 ==================== -->
      <div v-if="activeDocTab === 'faq'" class="space-y-4 animate-fade-in">
        <div class="space-y-2.5">
          <div 
            v-for="(item, idx) in faqItems" 
            :key="item.code" 
            class="rounded-xl overflow-hidden transition-colors"
            :class="cardBgClass"
          >
            <button
              type="button"
              @click="faqOpen = faqOpen === idx ? -1 : idx"
              class="w-full flex items-center justify-between p-4 text-left transition-colors"
              :class="currentTheme === 'paper' ? 'hover:bg-[#f6ebd0]/65 text-[#353024]' : currentTheme === 'anime' ? 'hover:bg-slate-100 text-[#1e192b]' : 'hover:bg-white/5 text-gray-300'"
            >
              <div class="flex items-center gap-3">
                <span 
                  class="text-xs font-code px-2 py-0.5 rounded border"
                  :class="currentTheme === 'paper' ? 'text-[#7d5619] bg-[#fbf3df] border-[#e4cca0]' : currentTheme === 'anime' ? 'text-[#ff66b2] bg-pink-100 border-pink-200' : 'text-primary bg-primary/10 border-primary/20'"
                >{{ item.code }}</span>
                <span class="font-bold text-sm" :class="currentTheme === 'paper' ? 'text-[#353024]' : currentTheme === 'anime' ? 'text-[#1e192b]' : 'text-gray-200'">{{ item.q }}</span>
              </div>
              <svg
                width="12"
                height="12"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                viewBox="0 0 24 24"
                class="transition-transform duration-300 shrink-0"
                :class="[
                  faqOpen === idx ? 'rotate-180' : '',
                  currentTheme === 'paper' ? 'text-[#6b6251]' : currentTheme === 'anime' ? 'text-slate-400' : 'text-gray-500'
                ]"
              >
                <path stroke-linecap="round" stroke-linejoin="round" d="M19 9l-7 7-7-7" />
              </svg>
            </button>
            <div class="faq-collapse" :class="{ 'is-open': faqOpen === idx }">
              <div class="overflow-hidden">
                <div class="px-4 pb-4 text-sm leading-relaxed" :class="descTextClass">
                  {{ item.a }}
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  </BaseModal>
</template>

<script setup lang="ts">
import { ref, computed, watch, onUnmounted } from 'vue'
import BaseModal from './common/BaseModal.vue'
import GuideDiagram from './GuideDiagram.vue'
import { t } from '../i18n'
import { useTheme } from '../composables/useTheme'

const props = withDefaults(defineProps<{
  visible: boolean
  userTier?: number
  ostMode?: string
  gateActiveCount?: number
}>(), {
  userTier: 0,
  ostMode: 'pure',
  gateActiveCount: 0
})

const emit = defineEmits<{
  close: []
}>()

const { currentTheme } = useTheme()

const docTabs = computed(() => {
  if (props.userTier >= 2) {
    return [
      { id: 'perks', label: t('docs.tabs.lv2Perks') },
      { id: 'safety', label: t('docs.tabs.safetyTools') },
      { id: 'faq', label: t('docs.tabs.faq') }
    ]
  }
  if (props.userTier === 1) {
    return [
      { id: 'perks', label: t('docs.tabs.lv1Perks') },
      { id: 'deploy', label: t('docs.tabs.guideTools') },
      { id: 'safety', label: t('docs.tabs.safety') },
      { id: 'faq', label: t('docs.tabs.faq') }
    ]
  }
  return [
    { id: 'deploy', label: t('docs.tabs.deploy') },
    { id: 'safety', label: t('docs.tabs.safety') },
    { id: 'tiers', label: t('docs.tabs.tiers') },
    { id: 'faq', label: t('docs.tabs.faq') }
  ]
})

const activeDocTab = ref(props.userTier > 0 ? 'perks' : 'deploy')
const faqOpen = ref(-1)

const onEsc = (e: KeyboardEvent) => {
  if (e.key === 'Escape' && !e.isComposing) {
    e.stopImmediatePropagation()
    emit('close')
  }
}
watch(() => props.visible, (v) => {
  if (v) {
    activeDocTab.value = props.userTier > 0 ? 'perks' : 'deploy'
    faqOpen.value = -1
    window.addEventListener('keydown', onEsc)
  } else {
    window.removeEventListener('keydown', onEsc)
  }
}, { immediate: true })
onUnmounted(() => window.removeEventListener('keydown', onEsc))

const modalTitle = computed(() => {
  if (props.userTier >= 2) return t('docs.lv2.modalTitle')
  if (props.userTier === 1) return t('docs.lv1.modalTitle')
  return t('docs.title')
})

const tierTagClass = computed(() => {
  const th = currentTheme.value
  if (th === 'paper') return 'bg-[#f6f0e1] text-[#6b6251] border-[#5a4e38]/15'
  if (th === 'anime') return 'bg-pink-50 text-[#ff66b2] border-pink-200'
  if (th === 'minimal') return 'bg-white/10 text-slate-200 border-white/20'
  return 'bg-white/5 text-gray-300 border-white/15'
})

const containerClass = computed(() => {
  if (currentTheme.value === 'paper') {
    return 'max-w-4xl w-full mx-4 max-h-[90vh] flex flex-col overflow-hidden bg-[#fffdf7] border border-[#5a4e38]/15 rounded-2xl p-6 sm:p-8 shadow-[0_24px_60px_-14px_rgba(62,54,38,0.22)] text-[#353024]'
  }
  if (currentTheme.value === 'anime') {
    return 'max-w-4xl w-full mx-4 max-h-[90vh] flex flex-col overflow-hidden bg-white/95 border-2 border-[#ffc2d9] rounded-3xl p-6 sm:p-8 shadow-[0_20px_60px_rgba(255,140,185,0.22)] text-[#4a3240]'
  }
  if (currentTheme.value === 'minimal') {
    return 'max-w-4xl w-full mx-4 max-h-[90vh] flex flex-col overflow-hidden bg-[#0e1526]/78 border border-white/20 rounded-3xl p-6 sm:p-8 shadow-[0_28px_70px_rgba(0,0,0,0.68),inset_0_1.5px_1px_rgba(255,255,255,0.38)] text-[#f4f8ff] backdrop-blur-3xl'
  }
  return 'max-w-4xl w-full mx-4 max-h-[90vh] flex flex-col overflow-hidden bg-[#0e0e14] border border-white/10 p-6 sm:p-8 shadow-[0_0_40px_rgba(0,243,255,0.08)] text-white'
})

const getTabClass = (tabId: string) => {
  const isActive = activeDocTab.value === tabId
  if (currentTheme.value === 'paper') {
    return isActive
      ? 'bg-[#f2dfb4] text-[#352d1e] border-[#d4b77b] shadow-sm'
      : 'bg-[#f6f0e1] text-[#6b6251] border-[#5a4e38]/15 hover:bg-[#f6ebd0] hover:text-[#353024] hover:border-[#8c764c]/35'
  }
  if (currentTheme.value === 'anime') {
    return isActive
      ? 'bg-gradient-to-r from-[#ff7eb3] to-[#ff98c3] text-white border-transparent shadow-[0_4px_16px_rgba(255,133,179,0.35)]'
      : 'bg-[#fff5f9] text-[#8a6a7b] border-[#ffd6e7] hover:text-[#ff66a3] hover:border-[#ffa6ca]'
  }
  if (currentTheme.value === 'minimal') {
    return isActive
      ? 'bg-white/15 text-white border-white/35 shadow-[0_6px_18px_rgba(125,211,252,0.22),inset_0_1px_1px_rgba(255,255,255,0.4)]'
      : 'bg-white/5 text-[#8ea4c8] border-white/10 hover:text-white hover:border-white/25'
  }
  return isActive
    ? 'bg-primary text-black border-primary shadow-[0_0_15px_rgba(var(--primary-rgb),0.3)]'
    : 'bg-white/5 text-gray-400 border-transparent hover:text-white hover:border-white/10'
}

const cardBgClass = computed(() => {
  if (currentTheme.value === 'paper') return 'bg-[#f6f0e1] border border-[#5a4e38]/15'
  if (currentTheme.value === 'anime') return 'bg-slate-50 border border-slate-200'
  return 'bg-white/5 border border-white/10'
})

const layeredSubtleClass = computed(() => {
  if (currentTheme.value === 'paper') return 'bg-[#fffdf7] border border-[#5a4e38]/18 shadow-sm'
  if (currentTheme.value === 'anime') return 'bg-white border border-pink-100 shadow-sm'
  if (currentTheme.value === 'minimal') return 'bg-white/[0.08] border border-white/18'
  return 'bg-white/[0.03] border border-white/15'
})

const descTextClass = computed(() => {
  if (currentTheme.value === 'paper') return 'text-[#6b6251]'
  if (currentTheme.value === 'anime') return 'text-[#554c66]'
  return 'text-gray-300'
})

const titleTextClass = computed(() => {
  if (currentTheme.value === 'paper') return 'text-[#353024]'
  if (currentTheme.value === 'anime') return 'text-[#1e192b]'
  return 'text-white'
})

const faqItems = computed(() => {
  const list = [
    { code: 'ERR_NODE_FAIL', q: t('docs.faq.errNodeFail.q'), a: t('docs.faq.errNodeFail.a') },
    { code: 'ERR_STEAM_MISSING', q: t('docs.faq.steamMissing.q'), a: t('docs.faq.steamMissing.a') },
    { code: 'ERR_INVALID_ENTRY', q: t('docs.faq.invalidEntry.q'), a: t('docs.faq.invalidEntry.a') },
    { code: 'ERR_NO_INTERNET', q: t('docs.faq.noInternet.q'), a: t('docs.faq.noInternet.a') },
    { code: 'ERR_GAME_WONT_START', q: t('docs.faq.gameWontStart.q'), a: t('docs.faq.gameWontStart.a') },
    { code: 'ERR_UPDATE_FAIL', q: t('docs.faq.updateFail.q'), a: t('docs.faq.updateFail.a') }
  ]
  if (props.userTier < 2) {
    list.splice(1, 0, { code: 'QUOTA_EXHAUSTED', q: t('docs.faq.quotaExhausted.q'), a: t('docs.faq.quotaExhausted.a') })
  }
  return list
})
</script>

<style scoped>
.faq-collapse {
  display: grid;
  grid-template-rows: 0fr;
  transition: grid-template-rows 0.24s cubic-bezier(0.22, 1, 0.36, 1);
}
.faq-collapse.is-open {
  grid-template-rows: 1fr;
}
:global(html.performance-mode) .faq-collapse {
  transition: none !important;
}
</style>
