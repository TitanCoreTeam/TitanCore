// 文件名: src/components/NexusGateView.vue
<template>
  <div 
    class="h-full flex flex-col relative overflow-hidden animate-fade-in transition-colors duration-300"
    :class="currentTheme === 'anime' ? 'bg-transparent text-[#1e192b]' : (currentTheme === 'paper' ? 'bg-transparent text-[#353024]' : (currentTheme === 'minimal' ? 'bg-transparent text-white' : 'bg-bg-main'))"
  >

    <Transition name="warp-fade">
      <div 
        v-if="searchStore.isWarping" 
        class="absolute inset-0 z-50 pointer-events-none flex flex-col items-center justify-center"
        :class="currentTheme === 'anime' ? 'bg-white/94' : (currentTheme === 'paper' ? 'bg-[#f4efe2]/95' : (currentTheme === 'minimal' ? 'bg-[#06080e]/95' : 'bg-[#020204]/95'))"
      >
        <div class="relative flex flex-col items-center gap-6">
          <!-- Gemini-style 6-dot progressive orbiting ring (compositor-only, unmounted once search finishes) -->
          <div class="tc-gemini-orbit relative w-14 h-14 flex items-center justify-center" aria-hidden="true">
            <span
              v-for="(color, idx) in warpDotColors"
              :key="idx"
              class="absolute top-1/2 left-1/2 -ml-1 -mt-1"
              :style="{ transform: `rotate(${idx * 60}deg) translateY(-20px)` }"
            >
              <span
                class="tc-gemini-dot"
                :style="{ backgroundColor: color, animationDelay: `${(idx * 0.14).toFixed(2)}s` }"
              ></span>
            </span>
          </div>
          <div 
            class="font-code text-xs tracking-[0.38em] uppercase font-bold"
            :class="currentTheme === 'anime' ? 'text-[#e05697]' : (currentTheme === 'paper' ? 'text-[#56693b]' : (currentTheme === 'minimal' ? 'text-[#e0f2fe]' : 'text-[#00f3ff]'))"
          >
            SEARCHING...
          </div>
        </div>
      </div>
    </Transition>

    <div v-if="!searchStore.hasSearched" class="h-full flex flex-col relative overflow-hidden">
        <div 
          v-if="currentTheme !== 'minimal'"
          class="absolute top-1/4 left-1/4 w-[500px] h-[500px] rounded-full pointer-events-none -translate-x-1/2 -translate-y-1/2"
          :class="currentTheme === 'anime' 
            ? 'bg-[radial-gradient(circle_at_center,_rgba(255,148,200,0.18)_0%,_transparent_60%)]' 
            : (currentTheme === 'paper'
              ? 'bg-[radial-gradient(circle_at_center,_rgba(148,179,171,0.20)_0%,_transparent_60%)]'
              : 'bg-[radial-gradient(circle_at_center,_rgba(0,243,255,0.08)_0%,_transparent_60%)]')"
        ></div>
        <div 
          v-if="currentTheme !== 'minimal'"
          class="absolute bottom-1/4 right-1/4 w-[400px] h-[400px] rounded-full pointer-events-none translate-x-1/2 translate-y-1/2"
          :class="currentTheme === 'anime' 
            ? 'bg-[radial-gradient(circle_at_center,_rgba(124,231,255,0.18)_0%,_transparent_60%)]' 
            : (currentTheme === 'paper'
              ? 'bg-[radial-gradient(circle_at_center,_rgba(242,223,180,0.32)_0%,_transparent_60%)]'
              : 'bg-[radial-gradient(circle_at_center,_rgba(234,179,8,0.05)_0%,_transparent_60%)]')"
        ></div>

        <div class="relative z-10 flex-1 flex flex-col items-center justify-center p-8 text-center animate-fade-in-up" :class="currentTheme === 'minimal' ? 'pb-20' : ''">
            <div class="mb-12 transition-all duration-500">
                 <h1 class="font-black mb-4 uppercase transition-all duration-500 font-sans" 
                     :class="currentTheme === 'anime'
                       ? 'text-6xl tracking-tighter bg-gradient-to-r from-[#ff6b9d] via-[#a855f7] to-[#4deeea] bg-clip-text text-transparent drop-shadow-[0_4px_18px_rgba(255,107,157,0.35)]'
                       : (currentTheme === 'paper'
                         ? 'text-4xl sm:text-5xl tracking-tight font-bold text-[#353024]'
                         : (currentTheme === 'minimal'
                           ? 'text-5xl sm:text-6xl tracking-tight font-bold bg-gradient-to-b from-white via-[#f0f9ff] to-[#bae6fd] bg-clip-text text-transparent'
                           : 'text-6xl tracking-tighter text-[#00f3ff]'))"
                     :style="currentTheme !== 'anime' && currentTheme !== 'paper' && currentTheme !== 'minimal' ? 'text-shadow: 0 0 30px rgba(0,243,255,0.4);' : ''">
                     {{ t('nexus.globalSearchTitle') }}
                 </h1>
            </div>

            <div class="w-full max-w-3xl relative group">
                <div 
                  class="relative flex items-center rounded-full p-2.5 transition-all duration-300"
                  :class="currentTheme === 'anime'
                    ? 'bg-white/95 border-2 border-[#ffc2d9] shadow-[0_12px_36px_rgba(255,140,185,0.22)] ring-4 ring-pink-50/70 hover:border-[#ff85b3] focus-within:border-[#ff85b3] focus-within:ring-pink-100/75'
                    : (currentTheme === 'paper'
                      ? 'bg-[#fffdf7]/96 border border-[rgba(90,78,56,0.18)] shadow-[0_12px_32px_rgba(62,54,38,0.10)] focus-within:border-[#667b48] focus-within:ring-4 focus-within:ring-[#f2dfb4]/60'
                      : (currentTheme === 'minimal'
                        ? 'bg-[#0b101b]/94 border border-white/22 shadow-[0_16px_36px_rgba(0,0,0,0.68),inset_0_1.5px_1px_rgba(255,255,255,0.36)] focus-within:border-white/50'
                        : 'bg-black/80 border border-white/20 shadow-[0_0_30px_rgba(0,243,255,0.1)] group-hover:shadow-[0_0_50px_rgba(0,243,255,0.3)]'))"
                >
                    <input 
                        id="global-search-input"
                        ref="searchInputRef"
                        v-model="searchQuery" 
                        @keyup.enter.prevent="handleSearchAction"
                        @keydown.up.prevent="stepHistory(1)"
                        @keydown.down.prevent="stepHistory(-1)"
                        @input="historyIndex = -1"
                        @contextmenu.prevent="handleRightClickPaste(false)"
                        type="text" 
                        :placeholder="t('nexus.globalPlaceholder')" 
                        class="flex-1 bg-transparent border-none text-xl px-8 py-3.5 focus:outline-none transition-all" 
                        :class="currentTheme === 'anime'
                          ? 'font-bold text-[#4a3240] placeholder:text-[#b594a5] font-sans'
                          : (currentTheme === 'paper'
                            ? 'font-bold text-[#353024] placeholder:text-[#9b917e] font-sans'
                            : (currentTheme === 'minimal'
                              ? 'font-medium text-white placeholder:text-white/30 font-sans'
                              : 'font-bold text-white placeholder:text-white/20 font-code'))"
                    />
                    <button 
                        type="button"
                        @click.prevent="handleSearchAction" 
                        @contextmenu.prevent="handleRightClickPaste(true)"
                        :class="currentTheme === 'anime'
                          ? 'bg-gradient-to-r from-[#ff7eb3] via-[#ff94c2] to-[#ffb1d2] text-white border border-white/75 shadow-[0_6px_20px_rgba(255,133,179,0.42)] hover:shadow-[0_8px_25px_rgba(255,133,179,0.55)] font-bold'
                          : (currentTheme === 'paper'
                            ? 'bg-[#667b48] hover:bg-[#56693b] text-[#fffdf7] border border-[#56693b]/20 shadow-sm font-semibold'
                            : (currentTheme === 'minimal'
                              ? 'bg-gradient-to-br from-white to-[#bae6fd] text-[#050811] border border-white/80 font-bold shadow-[0_6px_24px_rgba(186,230,253,0.22)] hover:brightness-105'
                              : 'bg-[#00f3ff] border-2 border-[#00f3ff] text-black shadow-[0_0_15px_rgba(0,243,255,0.4)] font-black'))"
                        class="px-10 py-4 rounded-full hover:scale-105 transition-all duration-300 text-lg tracking-widest relative overflow-hidden cursor-pointer"
                    >
                        <span class="block">
                            {{ t('nexus.searchBtn') }}
                        </span>
                    </button>
                </div>
            </div>
        </div>
    </div>

    <div v-else class="h-full w-full absolute inset-0 z-20 flex flex-col" :class="currentTheme === 'anime' || currentTheme === 'minimal' ? 'bg-transparent text-white' : (currentTheme === 'paper' ? 'bg-transparent text-[#353024]' : 'bg-bg-main')">
        <SearchResult />
    </div>

  </div>
</template>

<script setup lang="ts">
import { ref, computed, watch, nextTick, onMounted, onUnmounted } from 'vue';
import { useSearchStore } from '../stores/searchStore';
import { useTheme } from '../composables/useTheme';
import { tcToast } from '../utils/tcToast';
import { t } from '../i18n';
import SearchResult from './SearchResult.vue'; 

const HISTORY_KEY = 'tc_nexus_search_history_v1';
const MAX_HISTORY = 3;
const STEAM_URL_RE = /(?:https?:\/\/)?(?:store\.steampowered\.com\/app|steamdb\.info\/app)\/(\d{3,10})(?:[/?#]|$)/i;

const { currentTheme } = useTheme();
const warpDotColors = computed(() => {
  if (currentTheme.value === 'anime') {
    return ['#ff7eb3', '#f472b6', '#fb7185', '#c084fc', '#60a5fa', '#38bdf8'];
  }
  if (currentTheme.value === 'paper') {
    return ['#667b48', '#849b5c', '#d4a147', '#b8893a', '#5b827a', '#8c764c'];
  }
  if (currentTheme.value === 'minimal') {
    return ['#ffffff', '#e0f2fe', '#bae6fd', '#7dd3fc', '#cbd5e1', '#f0f9ff'];
  }
  // Classic Dark: cyber cyan spectrum
  return ['#00f3ff', '#22f7ff', '#67faff', '#00d9e8', '#38f5ff', '#a5fcff'];
});
const searchStore = useSearchStore();
const searchQuery = ref('');
const historyIndex = ref(-1);
const searchInputRef = ref<HTMLInputElement | null>(null);

const loadSearchHistory = (): string[] => {
  try {
    const raw = localStorage.getItem(HISTORY_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(parsed)) return [];
    return parsed.map((x: any) => String(x || '').trim()).filter(Boolean).slice(0, MAX_HISTORY);
  } catch {
    return [];
  }
};

const pushSearchHistory = (kw: string) => {
  const clean = kw.trim();
  if (!clean) return;
  const next = [clean, ...loadSearchHistory().filter(item => item !== clean)].slice(0, MAX_HISTORY);
  try {
    localStorage.setItem(HISTORY_KEY, JSON.stringify(next));
  } catch {}
};

const extractClipboardQuery = (raw: string): string => {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  const m = trimmed.match(STEAM_URL_RE);
  return m ? m[1] : trimmed;
};

const moveCaretToEnd = () => {
  nextTick(() => {
    const el = searchInputRef.value;
    if (!el) return;
    el.focus();
    const len = el.value.length;
    try { el.setSelectionRange(len, len); } catch {}
  });
};

const stepHistory = (dir: 1 | -1) => {
  const list = loadSearchHistory();
  if (list.length === 0) return;
  if (dir === 1) {
    if (historyIndex.value < list.length - 1) historyIndex.value++;
  } else {
    if (historyIndex.value <= 0) {
      historyIndex.value = -1;
      searchQuery.value = '';
      return;
    }
    historyIndex.value--;
  }
  searchQuery.value = list[historyIndex.value] || '';
  moveCaretToEnd();
};

const handleRightClickPaste = async (autoSearch: boolean) => {
  try {
    if (!navigator?.clipboard?.readText) {
      tcToast(t('nexus.pasteReadFail'), '', 'warning');
      return;
    }
    const q = extractClipboardQuery((await navigator.clipboard.readText()) || '');
    if (!q) {
      tcToast(t('nexus.pasteEmpty'), '', 'info');
      return;
    }
    historyIndex.value = -1;
    searchQuery.value = q;
    if (autoSearch) handleSearchAction();
    else moveCaretToEnd();
  } catch {
    tcToast(t('nexus.pasteReadFail'), '', 'warning');
  }
};

const focusInput = () => {
  setTimeout(() => {
    searchInputRef.value?.focus()
  }, 50)
};

const handleSearchAction = () => {
  const kw = searchQuery.value.trim();
  if (!kw) return;
  pushSearchHistory(kw);
  historyIndex.value = -1;
  searchQuery.value = '';
  searchStore.doSearch(kw);
};

watch(() => searchStore.hasSearched, (has) => {
  if (!has) {
    searchQuery.value = '';
    historyIndex.value = -1;
    nextTick(() => {
      searchInputRef.value?.focus();
    });
  }
});

onMounted(() => {
    window.addEventListener('titan-navigate-search', focusInput);
});

onUnmounted(() => {
    window.removeEventListener('titan-navigate-search', focusInput);
    searchStore.clearSearch();
});
</script>

<style scoped>
.warp-fade-enter-active,
.warp-fade-leave-active {
  transition: opacity 0.25s cubic-bezier(0.16, 1, 0.3, 1);
}

.warp-fade-enter-from,
.warp-fade-leave-to {
  opacity: 0;
}
</style>