<!-- 文件路径: src/components/modals/DeviceManagerModal.vue -->
<template>
  <BaseModal
    :visible="visible"
    @close="$emit('close')"
    :show-close="false"
    :container-class="T.modal"
  >
    <!-- 顶部强调流光线 -->
    <div class="absolute top-0 left-0 right-0 h-0.5 pointer-events-none" :class="T.topGlow"></div>

    <!-- 头部：标题 + 数量徽标 | 右侧对齐 刷新 + 关闭 -->
    <div class="px-7 py-5 border-b flex items-center justify-between gap-4 shrink-0" :class="T.headerBg">
      <div class="flex items-center gap-3 min-w-0">
        <span class="w-1.5 h-5 rounded-full shrink-0" :class="T.accentBar"></span>
        <h3 class="text-xl font-bold tracking-wide truncate" :class="T.title">
          {{ t('devices.title') }}
        </h3>
        <span class="px-3 py-0.5 text-sm font-code font-bold border shrink-0" :class="T.countPill">
          {{ devices.length }} / {{ maxDevices }}
        </span>
      </div>

      <div class="flex items-center gap-2.5 shrink-0">
        <button
          type="button"
          @click="fetchDevices"
          :disabled="loading || acting"
          class="h-9 px-3.5 rounded-xl text-sm font-bold border transition-all flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          :class="T.secondaryBtn"
          :title="t('devices.refresh')"
        >
          <svg class="w-4 h-4" :class="{ 'animate-spin': loading }" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
            <path stroke-linecap="round" stroke-linejoin="round" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
          </svg>
          <span>{{ t('devices.refresh') }}</span>
        </button>

        <button
          type="button"
          @click="$emit('close')"
          class="w-9 h-9 rounded-xl flex items-center justify-center transition-all cursor-pointer"
          :class="T.closeBtn"
          :aria-label="t('common.close')"
        >
          <svg class="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
            <path stroke-linecap="round" stroke-linejoin="round" d="M6 18L18 6M6 6l12 12" />
          </svg>
        </button>
      </div>
    </div>

    <!-- 主体：设备列表 -->
    <div class="px-7 py-5 overflow-y-auto flex-1 min-h-[14rem] max-h-[54vh] space-y-3 custom-scrollbar">
      <div v-if="loading && devices.length === 0" class="py-16 flex flex-col items-center justify-center gap-3">
        <div class="w-8 h-8 border-2 border-t-transparent rounded-full animate-spin" :class="T.spinner"></div>
        <span class="text-base" :class="T.muted">{{ t('devices.loading') }}</span>
      </div>

      <div v-else-if="loadError" class="py-14 flex flex-col items-center justify-center gap-3 text-center">
        <span class="text-base font-medium" :class="T.dangerText">{{ loadError }}</span>
        <button
          type="button"
          @click="fetchDevices"
          class="h-9 px-5 rounded-xl text-sm font-bold border transition-all cursor-pointer"
          :class="T.secondaryBtn"
        >
          {{ t('devices.retry') }}
        </button>
      </div>

      <div v-else-if="devices.length === 0" class="py-16 text-center text-base" :class="T.muted">
        {{ t('devices.empty') }}
      </div>

      <template v-else>
        <div
          v-for="dev in devices"
          :key="dev.id"
          @click="!dev.is_current && toggleSelect(dev.id)"
          class="p-4 rounded-xl border flex items-center gap-4 transition-all"
          :class="[
            dev.is_current ? 'cursor-default' : 'cursor-pointer',
            dev.is_current
              ? T.currentRow
              : (selectedIds.includes(dev.id) ? T.selectedRow : T.row)
          ]"
        >
          <!-- 勾选框（本机禁止勾选） -->
          <div
            class="w-5 h-5 rounded border flex items-center justify-center shrink-0 transition-all"
            :class="dev.is_current
              ? T.checkboxDisabled
              : (selectedIds.includes(dev.id) ? T.checkboxChecked : T.checkbox)"
          >
            <svg v-if="selectedIds.includes(dev.id)" class="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="3">
              <path stroke-linecap="round" stroke-linejoin="round" d="M5 13l4 4L19 7" />
            </svg>
          </div>

          <!-- 桌面客户端图标 -->
          <div class="w-10 h-10 rounded-xl border flex items-center justify-center shrink-0" :class="T.iconBox">
            <svg class="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.8">
              <path stroke-linecap="round" stroke-linejoin="round" d="M9.75 17L9 20l-1 1h8l-1-1-.75-3M3 13h18M5 17h14a2 2 0 002-2V5a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z" />
            </svg>
          </div>

          <!-- 设备详情 -->
          <div class="flex-1 min-w-0">
            <div class="flex items-center gap-2.5 flex-wrap">
              <span class="text-base font-bold truncate" :class="T.title">
                {{ dev.device_name || t('devices.unknownDevice') }}
              </span>
              <span v-if="dev.is_current" class="px-2.5 py-0.5 text-xs font-bold rounded border shrink-0" :class="T.currentBadge">
                {{ t('devices.currentBadge') }}
              </span>
              <span v-if="dev.client_version" class="px-2 py-0.5 text-xs font-code rounded border shrink-0" :class="T.verBadge">
                v{{ dev.client_version }}
              </span>
            </div>
            <div class="mt-1 flex items-center gap-2 text-sm flex-wrap" :class="T.muted">
              <span v-if="dev.os_info">{{ dev.os_info }}</span>
              <span v-if="dev.os_info" aria-hidden="true">·</span>
              <span>{{ formatTime(dev.last_active_at) }}</span>
              <template v-if="dev.last_ip">
                <span aria-hidden="true">·</span>
                <span class="font-code">{{ dev.last_ip }}</span>
              </template>
            </div>
          </div>
        </div>
      </template>
    </div>

    <!-- 底部操作栏：左侧全选 | 右侧 一键踢出其他设备 + 踢出选中设备 -->
    <div class="px-7 py-4 border-t flex items-center justify-between gap-4 shrink-0 flex-wrap" :class="T.footerBg">
      <button
        type="button"
        @click="toggleSelectAll"
        :disabled="kickableDevices.length === 0 || acting"
        class="flex items-center gap-2.5 text-base font-medium cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed select-none"
        :class="T.title"
      >
        <span
          class="w-5 h-5 rounded border flex items-center justify-center transition-all"
          :class="isAllSelected && kickableDevices.length > 0 ? T.checkboxChecked : T.checkbox"
        >
          <svg v-if="isAllSelected && kickableDevices.length > 0" class="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="3">
            <path stroke-linecap="round" stroke-linejoin="round" d="M5 13l4 4L19 7" />
          </svg>
        </span>
        <span>{{ t('devices.selectAll') }}</span>
        <span v-if="selectedIds.length > 0" class="text-sm font-code" :class="T.muted">
          ({{ selectedIds.length }})
        </span>
      </button>

      <div v-if="!confirmKickAll" class="flex items-center gap-3 ml-auto">
        <button
          type="button"
          @click="confirmKickAll = true"
          :disabled="loading || acting"
          class="h-10 px-4 rounded-xl text-sm font-bold border transition-all cursor-pointer disabled:opacity-40 whitespace-nowrap"
          :class="T.dangerOutlineBtn"
        >
          {{ t('devices.kickOthersBtn') }}
        </button>

        <button
          type="button"
          @click="handleKickSelected"
          :disabled="selectedIds.length === 0 || acting"
          class="h-10 px-5 rounded-xl text-sm font-bold transition-all cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed flex items-center gap-2 whitespace-nowrap"
          :class="T.dangerSolidBtn"
        >
          <span v-if="acting" class="w-4 h-4 border-2 border-current border-t-transparent rounded-full animate-spin"></span>
          <span>{{ t('devices.kickSelectedBtn') }}</span>
        </button>
      </div>

      <div v-else class="flex items-center gap-2.5 ml-auto flex-wrap">
        <span class="text-sm font-bold" :class="T.dangerText">{{ t('devices.kickOthersConfirm') }}</span>
        <button
          type="button"
          @click="handleKickOthers"
          :disabled="acting"
          class="h-10 px-4 rounded-xl text-sm font-bold transition-all cursor-pointer disabled:opacity-50"
          :class="T.dangerSolidBtn"
        >
          {{ t('common.confirm') }}
        </button>
        <button
          type="button"
          @click="confirmKickAll = false"
          :disabled="acting"
          class="h-10 px-4 rounded-xl text-sm font-bold border transition-all cursor-pointer disabled:opacity-50"
          :class="T.secondaryBtn"
        >
          {{ t('common.cancel') }}
        </button>
      </div>
    </div>
  </BaseModal>
</template>

<script setup lang="ts">
import { ref, computed, watch } from 'vue'
import BaseModal from '../common/BaseModal.vue'
import { t } from '../../i18n'
import { useTheme } from '../../composables/useTheme'
import { tcToast } from '../../utils/tcToast'

export interface ClientDeviceItem {
  id: number
  device_name: string
  os_info: string
  client_version: string
  last_ip: string
  created_at: string
  last_active_at: string
  is_current: boolean
}

const props = defineProps<{ visible: boolean }>()
const emit = defineEmits<{ (e: 'close'): void }>()

const { currentTheme } = useTheme()

const loading = ref(false)
const acting = ref(false)
const loadError = ref('')
const maxDevices = ref(5)
const devices = ref<ClientDeviceItem[]>([])
const selectedIds = ref<number[]>([])
const confirmKickAll = ref(false)

const T = computed(() => {
  if (currentTheme.value === 'paper') {
    return {
      modal: 'max-w-2xl w-[92vw] max-h-[85vh] bg-[#fffdf7] border border-[rgba(90,78,56,0.16)] rounded-2xl shadow-[0_24px_60px_-14px_rgba(62,54,38,0.22)] text-[#353024] p-0 relative overflow-hidden flex flex-col',
      topGlow: 'bg-gradient-to-r from-[#a8ba78]/35 via-[#667b48]/70 to-[#d4b77b]/40',
      headerBg: 'border-[rgba(90,78,56,0.12)] bg-[#f6f0e1]/60',
      footerBg: 'border-[rgba(90,78,56,0.12)] bg-[#f6f0e1]/60',
      accentBar: 'bg-[#667b48]',
      title: 'text-[#353024]',
      muted: 'text-[#6b6251]',
      countPill: 'rounded-lg bg-[#eef4e8] border-[#c7d8b8] text-[#3f5b32]',
      secondaryBtn: 'bg-[#fffdf7] border-[rgba(90,78,56,0.18)] text-[#353024] hover:bg-[#f6ebd0] hover:border-[#d4b77b]',
      closeBtn: 'text-[#6b6251] hover:text-[#352d1e] hover:bg-[#f6ebd0]',
      dangerOutlineBtn: 'bg-[#fbefe9] border-[#e3bcb3] text-[#993e32] hover:bg-[#ba5243] hover:text-[#fffdf7] hover:border-[#ba5243]',
      dangerSolidBtn: 'bg-[#ba5243] hover:bg-[#993e32] text-[#fffdf7]',
      dangerText: 'text-[#993e32]',
      spinner: 'border-[#667b48]',
      row: 'bg-[#f6f0e1]/65 border-[rgba(90,78,56,0.13)] hover:bg-[#f6ebd0]/85 hover:border-[#d4b77b]',
      selectedRow: 'bg-[#fbefe9]/85 border-[#d89b90]',
      currentRow: 'bg-[#eef4e8]/85 border-[#c7d8b8]',
      iconBox: 'bg-[#fffdf7] border-[rgba(90,78,56,0.14)] text-[#667b48]',
      currentBadge: 'bg-[#eef4e8] border-[#c7d8b8] text-[#3f5b32]',
      verBadge: 'bg-[#fffdf7] border-[rgba(90,78,56,0.15)] text-[#6b6251]',
      checkbox: 'bg-[#fffdf7] border-[rgba(90,78,56,0.28)] text-white',
      checkboxChecked: 'bg-[#ba5243] border-[#ba5243] text-[#fffdf7]',
      checkboxDisabled: 'bg-[#e9e3d5] border-[rgba(90,78,56,0.14)] opacity-45'
    }
  }
  if (currentTheme.value === 'anime') {
    return {
      modal: 'max-w-2xl w-[92vw] max-h-[85vh] bg-white/98 border-2 border-[#ffc2d9] rounded-3xl shadow-[0_20px_60px_rgba(255,140,185,0.24)] text-[#4a3240] p-0 relative overflow-hidden flex flex-col',
      topGlow: 'bg-gradient-to-r from-transparent via-[#ff85b3]/75 to-transparent',
      headerBg: 'border-pink-100 bg-[#fff7fa]',
      footerBg: 'border-pink-100 bg-[#fff7fa]',
      accentBar: 'bg-gradient-to-b from-[#ff7eb3] to-[#ff9ec7]',
      title: 'text-[#1e192b]',
      muted: 'text-[#6e5060]',
      countPill: 'rounded-full bg-pink-50 border-[#ffc2d9] text-[#d63b7c]',
      secondaryBtn: 'bg-white border-[#ffd6e7] text-[#6e5060] hover:bg-pink-50 hover:text-[#d63b7c] hover:border-[#ffa6ca]',
      closeBtn: 'text-slate-500 hover:text-[#1e192b] hover:bg-pink-100/70',
      dangerOutlineBtn: 'bg-rose-50 border-rose-200 text-rose-600 hover:bg-rose-500 hover:text-white hover:border-rose-500',
      dangerSolidBtn: 'bg-rose-500 hover:bg-rose-600 text-white shadow-sm',
      dangerText: 'text-rose-600',
      spinner: 'border-[#ff66a3]',
      row: 'bg-[#fff7fa] border-[#ffd6e7] hover:bg-pink-50 hover:border-[#ffa6ca]',
      selectedRow: 'bg-rose-50 border-rose-300',
      currentRow: 'bg-sky-50/75 border-sky-200',
      iconBox: 'bg-white border-[#ffd6e7] text-[#ff66a3]',
      currentBadge: 'bg-sky-50 border-sky-200 text-sky-700',
      verBadge: 'bg-white border-[#e2d4f0] text-[#6e5060]',
      checkbox: 'bg-white border-[#f5a3c7] text-white',
      checkboxChecked: 'bg-rose-500 border-rose-500 text-white',
      checkboxDisabled: 'bg-pink-50 border-pink-100 opacity-45'
    }
  }
  if (currentTheme.value === 'minimal') {
    return {
      modal: 'max-w-2xl w-[92vw] max-h-[85vh] bg-[#0b101b]/95 border border-white/20 rounded-2xl shadow-[0_28px_70px_rgba(0,0,0,0.8)] text-[#f4f8ff] backdrop-blur-3xl p-0 relative overflow-hidden flex flex-col',
      topGlow: 'bg-gradient-to-r from-transparent via-white/55 to-transparent',
      headerBg: 'border-white/10 bg-white/[0.03]',
      footerBg: 'border-white/10 bg-white/[0.03]',
      accentBar: 'bg-sky-400',
      title: 'text-white',
      muted: 'text-slate-300',
      countPill: 'rounded-lg bg-white/10 border-white/25 text-sky-200',
      secondaryBtn: 'bg-white/5 border-white/15 text-slate-200 hover:bg-white/12 hover:text-white hover:border-white/30',
      closeBtn: 'text-slate-400 hover:text-white hover:bg-white/10',
      dangerOutlineBtn: 'bg-rose-500/10 border-rose-500/35 text-rose-300 hover:bg-rose-500 hover:text-white hover:border-rose-500',
      dangerSolidBtn: 'bg-rose-500 hover:bg-rose-400 text-white',
      dangerText: 'text-rose-400',
      spinner: 'border-sky-400',
      row: 'bg-white/[0.04] border-white/12 hover:bg-white/[0.08] hover:border-white/25',
      selectedRow: 'bg-rose-500/12 border-rose-400/50',
      currentRow: 'bg-sky-500/10 border-sky-400/35',
      iconBox: 'bg-white/[0.06] border-white/15 text-sky-300',
      currentBadge: 'bg-sky-500/20 border-sky-400/40 text-sky-200',
      verBadge: 'bg-white/[0.06] border-white/15 text-slate-300',
      checkbox: 'bg-white/5 border-white/25 text-white',
      checkboxChecked: 'bg-rose-500 border-rose-500 text-white',
      checkboxDisabled: 'bg-white/5 border-white/10 opacity-35'
    }
  }
  return {
    modal: 'max-w-2xl w-[92vw] max-h-[85vh] bg-[#0c0d12] border border-white/15 rounded-2xl shadow-[0_20px_60px_rgba(0,0,0,0.85)] text-white p-0 relative overflow-hidden flex flex-col',
    topGlow: 'bg-gradient-to-r from-transparent via-[#00f3ff]/50 to-transparent',
    headerBg: 'border-white/10 bg-[#12131a]',
    footerBg: 'border-white/10 bg-[#12131a]',
    accentBar: 'bg-[#00f3ff]',
    title: 'text-white',
    muted: 'text-zinc-300',
    countPill: 'rounded bg-[#00f3ff]/12 border-[#00f3ff]/35 text-[#00f3ff]',
    secondaryBtn: 'bg-white/[0.04] border-white/15 text-zinc-200 hover:bg-white/10 hover:text-white hover:border-white/30',
    closeBtn: 'text-white/60 hover:text-white hover:bg-red-500/20',
    dangerOutlineBtn: 'bg-red-500/10 border-red-500/35 text-red-300 hover:bg-red-500 hover:text-white hover:border-red-500',
    dangerSolidBtn: 'bg-red-500 hover:bg-red-400 text-white',
    dangerText: 'text-red-400',
    spinner: 'border-[#00f3ff]',
    row: 'bg-white/[0.03] border-white/10 hover:bg-white/[0.06] hover:border-white/25',
    selectedRow: 'bg-red-500/12 border-red-500/50',
    currentRow: 'bg-[#00f3ff]/[0.07] border-[#00f3ff]/35',
    iconBox: 'bg-white/[0.04] border-white/12 text-[#00f3ff]',
    currentBadge: 'bg-[#00f3ff]/15 border-[#00f3ff]/40 text-[#00f3ff]',
    verBadge: 'bg-white/[0.05] border-white/12 text-zinc-300',
    checkbox: 'bg-[#14151c] border-white/25 text-white',
    checkboxChecked: 'bg-red-500 border-red-500 text-white',
    checkboxDisabled: 'bg-white/5 border-white/10 opacity-35'
  }
})

const kickableDevices = computed(() => devices.value.filter(d => !d.is_current))
const isAllSelected = computed(() => {
  const targets = kickableDevices.value
  return targets.length > 0 && targets.every(d => selectedIds.value.includes(d.id))
})

function formatTime(raw: string): string {
  if (!raw) return ''
  return raw.replace('T', ' ').slice(0, 16)
}

function toggleSelect(id: number) {
  if (selectedIds.value.includes(id)) {
    selectedIds.value = selectedIds.value.filter(x => x !== id)
  } else {
    selectedIds.value = [...selectedIds.value, id]
  }
}

function toggleSelectAll() {
  if (isAllSelected.value) {
    selectedIds.value = []
  } else {
    selectedIds.value = kickableDevices.value.map(d => d.id)
  }
}

async function fetchDevices() {
  loading.value = true
  loadError.value = ''
  confirmKickAll.value = false
  try {
    const res = await window.electron.invoke('auth:list-devices')
    if (res?.code === 'UNAUTHORIZED') {
      emit('close')
      return
    }
    if (!res?.success) {
      loadError.value = t('devices.loadFailed')
      return
    }
    maxDevices.value = Number(res.maxDevices || 5)
    devices.value = Array.isArray(res.devices) ? res.devices : []
    const validSet = new Set(devices.value.filter(d => !d.is_current).map(d => d.id))
    selectedIds.value = selectedIds.value.filter(id => validSet.has(id))
  } catch {
    loadError.value = t('devices.loadFailed')
  } finally {
    loading.value = false
  }
}

async function handleKickSelected() {
  if (selectedIds.value.length === 0 || acting.value) return
  acting.value = true
  try {
    const res = await window.electron.invoke('auth:kick-devices', [...selectedIds.value])
    if (res?.code === 'UNAUTHORIZED') {
      emit('close')
      return
    }
    if (res?.success) {
      const count = Number(res.kicked || selectedIds.value.length)
      tcToast(t('devices.kickSuccess', { count }), undefined, 'success')
      selectedIds.value = []
      await fetchDevices()
    } else {
      tcToast(t('devices.actionFailed'), undefined, 'error')
    }
  } catch {
    tcToast(t('devices.actionFailed'), undefined, 'error')
  } finally {
    acting.value = false
  }
}

async function handleKickOthers() {
  if (acting.value) return
  acting.value = true
  try {
    const res = await window.electron.invoke('auth:kick-other-devices')
    if (res?.code === 'UNAUTHORIZED') {
      emit('close')
      return
    }
    if (res?.success) {
      confirmKickAll.value = false
      selectedIds.value = []
      tcToast(t('devices.kickOthersSuccess'), undefined, 'success')
      await fetchDevices()
    } else {
      tcToast(t('devices.actionFailed'), undefined, 'error')
    }
  } catch {
    tcToast(t('devices.actionFailed'), undefined, 'error')
  } finally {
    acting.value = false
  }
}

watch(
  () => props.visible,
  (v) => {
    if (v) {
      selectedIds.value = []
      confirmKickAll.value = false
      fetchDevices()
    }
  },
  { immediate: true }
)
</script>
