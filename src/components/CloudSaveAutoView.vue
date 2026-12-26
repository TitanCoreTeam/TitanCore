<template>
  <div class="flex-1 min-h-0 flex flex-col cs-auto-root">
    <!-- 顶部固定区：自有网盘全自动同步配置（独立于虚拟滚动容器，纯 rem+clamp 连续流体自适应笔记本至 32 寸 4K） -->
    <div
      class="px-5 sm:px-6 pt-4 pb-3.5 border-b shrink-0 transition-colors"
      :class="currentTheme === 'paper'
        ? 'border-[#5a4e38]/12 bg-[#faf5e8]/60'
        : currentTheme === 'anime'
        ? 'border-[#ffd6e7] bg-[#fffafd]'
        : 'border-white/5 bg-white/[0.015]'"
    >
      <!-- 已激活时的状态条 -->
      <div
        v-if="isAutoActive && !configExpanded"
        class="flex items-center justify-between gap-3 flex-wrap px-4 py-3 rounded-xl border"
        :class="currentTheme === 'paper'
          ? 'bg-[#ebf3f0] border-[#c1d7d1] text-[#353024]'
          : currentTheme === 'anime'
          ? 'bg-emerald-50/95 border-emerald-200 text-[#1e192b]'
          : 'bg-emerald-500/10 border-emerald-500/30 text-zinc-100'"
      >
        <div class="flex items-center gap-3 min-w-0 flex-1">
          <span class="w-2.5 h-2.5 rounded-full bg-emerald-400 shrink-0 shadow-[0_0_10px_rgba(52,211,153,0.85)]"></span>
          <div class="truncate cs-title">
            <span class="font-bold">{{ t('cloud.autoRunningBanner', { provider: activeProviderName }) }}</span>
            <span class="ml-2.5 font-code cs-body" :class="mutedTextClass">{{ activeProviderDetail }}</span>
          </div>
        </div>
        <div class="flex items-center gap-2 shrink-0 flex-wrap">
          <button
            @click="verifyLiveConnection"
            :disabled="verifyingLive || savingCfg"
            class="cs-ctl-btn rounded-lg font-bold border transition-all cursor-pointer disabled:opacity-50"
            :class="primaryBtnClass"
          >{{ verifyingLive ? t('cloud.autoVerifyLiveBusy') : t('cloud.autoVerifyLive') }}</button>
          <button
            v-if="autoState.provider === 'folder' && autoState.syncPath"
            @click="openSyncFolder"
            class="cs-ctl-btn rounded-lg font-bold border transition-all cursor-pointer"
            :class="secondaryBtnClass"
          >{{ t('cloud.autoOpenDir') }}</button>
          <button
            @click="configExpanded = true"
            class="cs-ctl-btn rounded-lg font-bold border transition-all cursor-pointer"
            :class="secondaryBtnClass"
          >{{ t('cloud.autoEditConfig') }}</button>
          <button
            @click="handleDisableAuto"
            :disabled="savingCfg"
            class="cs-ctl-btn rounded-lg font-bold border transition-all cursor-pointer disabled:opacity-40"
            :class="dangerBtnClass"
          >{{ t('cloud.autoDisable') }}</button>
        </div>
      </div>

      <!-- 未激活或展开编辑时的配置面板 -->
      <div
        v-else
        class="rounded-xl border p-4 sm:p-5 transition-all"
        :class="currentTheme === 'paper'
          ? 'bg-[#f6f0e1]/90 border-[#5a4e38]/15'
          : currentTheme === 'anime'
          ? 'bg-white border-[#e2d4f0] shadow-sm'
          : 'bg-black/35 border-white/10'"
      >
        <div class="flex items-center justify-between gap-3 flex-wrap mb-3.5">
          <div class="flex items-center gap-3 flex-wrap">
            <span class="font-bold cs-title">{{ t('cloud.autoChooseProviderTitle') }}</span>
            <div
              class="inline-flex flex-wrap rounded-lg p-1 border gap-1"
              :class="currentTheme === 'paper'
                ? 'bg-[#ebe4d4] border-[#5a4e38]/15'
                : currentTheme === 'anime'
                ? 'bg-pink-50/80 border-[#ffd6e7]'
                : 'bg-black/50 border-white/10'"
            >
              <button
                v-for="tab in providerTabs"
                :key="tab.id"
                @click="editMode = tab.id"
                class="px-3 py-1.5 rounded-md font-bold transition-all cursor-pointer cs-body"
                :class="editMode === tab.id ? activeSegClass : inactiveSegClass"
              >{{ tab.label }}</button>
            </div>
          </div>
          <button
            v-if="isAutoActive"
            @click="configExpanded = false"
            class="font-bold cursor-pointer px-2 py-1 rounded hover:bg-white/5 cs-body"
            :class="mutedTextClass"
          >{{ t('cloud.autoCollapse') }}</button>
        </div>

        <!-- 模式 1：本地网盘同步目录（0 密码最稳） -->
        <div v-if="editMode === 'folder'" class="space-y-3">
          <p class="leading-relaxed cs-body" :class="mutedTextClass">
            {{ t('cloud.autoFolderDesc') }}
          </p>
          <div v-if="autoState.detectedSyncDirs.length > 0" class="flex items-center gap-2 flex-wrap">
            <span class="font-medium cs-body" :class="mutedTextClass">{{ t('cloud.autoQuickPickLabel') }}</span>
            <button
              v-for="cand in autoState.detectedSyncDirs"
              :key="cand.path"
              @click="quickApplyFolder(cand.path)"
              :disabled="savingCfg"
              class="px-3 py-1.5 rounded-lg font-bold border transition-all cursor-pointer cs-body"
              :class="chipBtnClass"
              :title="cand.path"
            >{{ formatDetectedDirLabel(cand) }}</button>
          </div>
          <div class="flex items-center gap-2.5 flex-wrap">
            <input
              v-model="folderInput"
              type="text"
              :placeholder="t('cloud.autoFolderPlaceholder')"
              class="flex-1 min-w-[240px] rounded-lg px-3.5 font-code outline-none border transition-all cs-ctl-input"
              :class="inputClass"
            />
            <button @click="browseFolder" :disabled="savingCfg" class="cs-ctl-btn rounded-lg font-bold border cursor-pointer" :class="secondaryBtnClass">{{ t('cloud.autoBrowse') }}</button>
            <button @click="saveFolder" :disabled="savingCfg" class="cs-ctl-btn rounded-lg font-bold border cursor-pointer disabled:opacity-40" :class="primaryBtnClass">
              {{ savingCfg ? t('cloud.autoSaving') : t('cloud.autoSaveEnable') }}
            </button>
          </div>
        </div>

        <!-- 模式 2：微软 OneDrive 一键授权 -->
        <div v-else-if="editMode === 'onedrive'" class="flex items-center justify-between gap-4 flex-wrap pt-1">
          <p class="leading-relaxed flex-1 min-w-[260px] cs-body" :class="mutedTextClass">
            {{ t('cloud.autoOneDriveDesc') }}
          </p>
          <div class="flex items-center gap-2.5">
            <button
              v-if="waitingOneDrive"
              @click="cancelOneDrive"
              class="cs-ctl-btn rounded-lg font-bold border cursor-pointer"
              :class="secondaryBtnClass"
            >{{ t('cloud.autoCancelWait') }}</button>
            <button
              @click="startOneDriveAuth"
              :disabled="waitingOneDrive"
              class="cs-ctl-btn rounded-lg font-bold border cursor-pointer disabled:opacity-50"
              :class="primaryBtnClass"
            >{{ waitingOneDrive ? t('cloud.autoOneDriveWait') : (autoState.provider === 'onedrive' && autoState.hasCredentials ? t('cloud.autoOneDriveReauth') : t('cloud.autoOneDriveAuthBtn')) }}</button>
          </div>
        </div>

        <!-- 模式 3：坚果云 / 自定义 WebDAV 直连（小屏笔记本自动折行，宽屏单行舒展） -->
        <div v-else class="space-y-3">
          <div class="flex items-center justify-between gap-3 flex-wrap cs-body">
            <div class="flex items-center gap-5 flex-wrap">
              <label class="inline-flex items-center gap-2 cursor-pointer font-bold">
                <input type="radio" class="w-4 h-4 cursor-pointer" value="jianguoyun" v-model="webdavPreset" @change="onPresetChange" />
                <span>{{ t('cloud.autoWebDavPresetJgy') }}</span>
              </label>
              <label class="inline-flex items-center gap-2 cursor-pointer font-bold">
                <input type="radio" class="w-4 h-4 cursor-pointer" value="custom" v-model="webdavPreset" @change="onPresetChange" />
                <span>{{ t('cloud.autoWebDavPresetCustom') }}</span>
              </label>
            </div>
            <button
              v-if="webdavPreset === 'jianguoyun'"
              @click="openExternal('https://www.jianguoyun.com/d/account#safe')"
              class="underline font-bold cursor-pointer"
              :class="currentTheme === 'paper' ? 'text-[#56693b]' : currentTheme === 'anime' ? 'text-[#ff66b2]' : 'text-[#00f3ff]'"
            >{{ t('cloud.autoJgyGetPassLink') }}</button>
          </div>

          <div v-if="webdavPreset === 'jianguoyun'" class="leading-relaxed cs-body" :class="mutedTextClass">
            {{ t('cloud.autoJgyTip') }}
          </div>

          <div class="flex items-center gap-2.5 flex-wrap">
            <input
              v-if="webdavPreset === 'custom'"
              v-model="webdavUrlInput"
              type="text"
              :placeholder="t('cloud.autoWebDavUrlPlaceholder')"
              class="flex-[1.3] min-w-[210px] rounded-lg px-3.5 font-code outline-none border cs-ctl-input"
              :class="inputClass"
            />
            <input
              v-model="webdavUserInput"
              type="text"
              :placeholder="webdavPreset === 'jianguoyun' ? t('cloud.autoWebDavUserPlaceholderJgy') : t('cloud.autoWebDavUserPlaceholder')"
              class="flex-1 min-w-[180px] rounded-lg px-3.5 outline-none border cs-ctl-input"
              :class="inputClass"
            />
            <input
              v-model="webdavPassInput"
              type="password"
              :placeholder="hasSavedWebDav ? t('cloud.autoWebDavPassSavedPlaceholder') : t('cloud.autoWebDavPassPlaceholder')"
              class="flex-1 min-w-[200px] rounded-lg px-3.5 font-code outline-none border cs-ctl-input"
              :class="inputClass"
            />
            <div class="flex items-center gap-2 ml-auto shrink-0">
              <button
                @click="testWebDav"
                :disabled="savingCfg"
                class="cs-ctl-btn rounded-lg font-bold border cursor-pointer disabled:opacity-40"
                :class="secondaryBtnClass"
              >{{ t('cloud.autoTestBtn') }}</button>
              <button
                @click="saveWebDav"
                :disabled="savingCfg"
                class="cs-ctl-btn rounded-lg font-bold border cursor-pointer disabled:opacity-40"
                :class="primaryBtnClass"
              >{{ savingCfg ? t('cloud.autoSaving') : t('cloud.autoEnableBtn') }}</button>
            </div>
          </div>
        </div>
      </div>

      <!-- CLI 工具诊断告警条（权限拦截/缺失/配置读取异常） -->
      <div
        v-if="cliWarningText"
        class="mt-3 px-4 py-2.5 rounded-xl border flex items-center justify-between gap-3 flex-wrap transition-all"
        :class="currentTheme === 'paper'
          ? 'bg-[#fbefe9] border-[#e3bcb3] text-[#993e32]'
          : currentTheme === 'anime'
          ? 'bg-rose-50 border-rose-200 text-rose-700'
          : 'bg-red-950/35 border-red-700/45 text-red-200'"
      >
        <div class="flex items-center gap-2.5 min-w-0 flex-1">
          <span class="w-2 h-2 rounded-full bg-red-400 shrink-0"></span>
          <span class="cs-sub leading-relaxed">{{ cliWarningText }}</span>
        </div>
        <button
          @click="loadAutoConfig"
          class="cs-ctl-btn rounded-lg font-bold border cursor-pointer shrink-0"
          :class="dangerBtnClass"
        >{{ t('cloud.autoRetryCheck') }}</button>
      </div>

      <!-- TC 账号换机免重配条（动态一次性加密信封同步） -->
      <div
        v-if="tcSyncState"
        class="mt-3 px-4 py-2.5 rounded-xl border flex items-center justify-between gap-3 flex-wrap transition-all"
        :class="tcSyncState.status === 'conflict' || tcSyncState.status === 'other_account_local'
          ? (currentTheme === 'paper'
              ? 'bg-[#fbf3df] border-[#d6b36a] text-[#5e4012]'
              : currentTheme === 'anime'
              ? 'bg-amber-50 border-amber-300 text-amber-900'
              : 'bg-amber-500/12 border-amber-400/40 text-amber-100')
          : (currentTheme === 'paper'
              ? 'bg-[#f6f0e1]/75 border-[#5a4e38]/15 text-[#353024]'
              : currentTheme === 'anime'
              ? 'bg-white/90 border-[#e2d4f0] text-[#1e192b]'
              : 'bg-white/[0.03] border-white/10 text-zinc-200')"
      >
        <div class="flex items-center gap-2.5 min-w-0 flex-1 flex-wrap">
          <label class="inline-flex items-center gap-2 cursor-pointer shrink-0 cs-body font-bold" :title="t('cloud.autoTcSyncTooltip')">
            <input
              type="checkbox"
              class="w-4 h-4 cursor-pointer accent-emerald-500"
              :checked="tcSyncState.enabled"
              :disabled="!tcSyncState.linked || tcSyncBusy"
              @change="onToggleTcSync"
            />
            <span>{{ t('cloud.autoTcSyncTitle') }}</span>
          </label>
          <span class="cs-sub" :class="mutedTextClass">{{ formatTcSyncMessage(tcSyncState) }}</span>
        </div>

        <div v-if="tcSyncState.linked" class="flex items-center gap-2 shrink-0 flex-wrap">
          <template v-if="tcSyncState.status === 'conflict'">
            <button
              @click="doTcPull"
              :disabled="tcSyncBusy"
              class="cs-ctl-btn rounded-lg font-bold border cursor-pointer disabled:opacity-45"
              :class="primaryBtnClass"
            >{{ t('cloud.autoTcPullCloud') }}</button>
            <button
              @click="doTcPush(true)"
              :disabled="tcSyncBusy"
              class="cs-ctl-btn rounded-lg font-bold border cursor-pointer disabled:opacity-45"
              :class="secondaryBtnClass"
            >{{ t('cloud.autoTcOverwriteCloud') }}</button>
          </template>
          <template v-else-if="tcSyncState.status === 'other_account_local'">
            <button
              v-if="tcSyncState.cloudExists"
              @click="doTcPull"
              :disabled="tcSyncBusy"
              class="cs-ctl-btn rounded-lg font-bold border cursor-pointer disabled:opacity-45"
              :class="primaryBtnClass"
            >{{ t('cloud.autoTcPullCloud') }}</button>
          </template>
          <template v-else-if="tcSyncState.status === 'locally_disabled'">
            <button
              v-if="tcSyncState.cloudExists"
              @click="doTcPull"
              :disabled="tcSyncBusy"
              class="cs-ctl-btn rounded-lg font-bold border cursor-pointer disabled:opacity-45"
              :class="primaryBtnClass"
            >{{ t('cloud.autoTcRestoreCloud') }}</button>
            <button
              v-if="tcSyncState.cloudExists"
              @click="doTcDelete"
              :disabled="tcSyncBusy"
              class="cs-ctl-btn rounded-lg font-bold border cursor-pointer disabled:opacity-45"
              :class="dangerBtnClass"
            >{{ t('cloud.autoTcDeleteCloud') }}</button>
          </template>
          <template v-else-if="tcSyncState.enabled">
            <button
              @click="loadTcSyncState(true)"
              :disabled="tcSyncBusy"
              class="cs-ctl-btn rounded-lg font-bold border cursor-pointer disabled:opacity-45"
              :class="secondaryBtnClass"
            >{{ tcSyncBusy ? t('cloud.autoTcBusy') : t('cloud.autoTcReconcileNow') }}</button>
            <button
              v-if="isAutoActive"
              @click="doTcPush(false)"
              :disabled="tcSyncBusy"
              class="cs-ctl-btn rounded-lg font-bold border cursor-pointer disabled:opacity-45"
              :class="secondaryBtnClass"
            >{{ t('cloud.autoTcPushToCloud') }}</button>
            <button
              v-if="tcSyncState.cloudExists"
              @click="doTcPull"
              :disabled="tcSyncBusy"
              class="cs-ctl-btn rounded-lg font-bold border cursor-pointer disabled:opacity-45"
              :class="secondaryBtnClass"
            >{{ t('cloud.autoTcPullShort') }}</button>
            <button
              v-if="tcSyncState.cloudExists"
              @click="doTcDelete"
              :disabled="tcSyncBusy"
              class="cs-ctl-btn rounded-lg font-bold border cursor-pointer disabled:opacity-45"
              :class="dangerBtnClass"
            >{{ t('cloud.autoTcDeleteCloud') }}</button>
          </template>
        </div>
      </div>

      <!-- 本地工具副标题栏 + 按 AppID 导入入口 -->
      <div class="flex items-center justify-between gap-3 flex-wrap mt-3.5 pt-3 border-t border-current/10">
        <span class="cs-body" :class="mutedTextClass">
          {{ t('cloud.autoLocalArchiveBar') }}
        </span>
        <button
          @click="promptImportByAppId"
          :disabled="!!busyAppId"
          class="cs-ctl-btn rounded-lg font-bold border transition-all cursor-pointer disabled:opacity-40 shrink-0"
          :class="secondaryBtnClass"
        >{{ t('cloud.importByAppId') }}</button>
      </div>
    </div>

    <!-- 下半区：独立虚拟滚动游戏列表（承载 [本地备份] 与 [本地恢复]） -->
    <div ref="localListRef" class="flex-1 overflow-y-auto relative scrollbar-hide p-5 sm:p-6" @scroll="onScroll">
      <div v-if="loading" class="flex items-center justify-center py-16">
        <div
          class="w-6 h-6 border-2 border-t-transparent rounded-full animate-spin"
          :class="currentTheme === 'paper' ? 'border-[#667b48]' : currentTheme === 'anime' ? 'border-[#ff66b2]' : 'border-[#00f3ff]'"
        ></div>
        <span class="ml-3 font-code font-bold cs-body" :class="mutedTextClass">{{ t('cloud.scanning') }}</span>
      </div>

      <div v-else-if="sortedItems.length === 0" class="text-center py-16 cs-body" :class="mutedTextClass">
        <p class="font-bold">{{ t('cloud.emptyTitle') }}</p>
        <p class="mt-1.5">{{ t('cloud.emptyHint') }}</p>
      </div>

      <div v-else :style="{ height: totalHeight + 'px' }">
        <div :style="{ transform: `translateY(${offsetY}px)` }">
          <div
            v-for="item in visibleItems"
            :key="item.appId"
            class="flex items-center gap-4 rounded-lg transition-all border"
            :class="[
              itemPaddingClass,
              currentTheme === 'paper'
                ? 'bg-[#f6f0e1]/75 border-[#5a4e38]/15 shadow-sm hover:border-[#8c764c]/35'
                : currentTheme === 'anime'
                ? 'bg-white border-[#e2d4f0] shadow-sm hover:border-[#ff9ec7]'
                : 'bg-white/[0.02] border-white/5 hover:border-white/10'
            ]"
            :style="{ height: itemHeight + 'px' }"
          >
            <!-- 横图 -->
            <div
              class="rounded overflow-hidden shrink-0 relative"
              :class="currentTheme === 'paper' ? 'bg-[#ebe4d6]' : currentTheme === 'anime' ? 'bg-slate-100' : 'bg-[#0a0a0a]'"
              :style="{ width: headerImgWidth + 'px', height: headerImgHeight + 'px' }"
            >
              <img
                v-if="item.headerImage"
                :src="item.headerImage"
                class="w-full h-full object-cover"
                draggable="false"
                @error="item.headerImage = ''"
              />
              <div v-else class="w-full h-full flex items-center justify-center cs-sub opacity-60">{{ t('cloud.noCover') }}</div>
            </div>

            <!-- 游戏信息 -->
            <div class="flex-1 min-w-0">
              <div
                class="truncate cs-title"
                :class="[
                  currentTheme === 'paper' ? 'font-bold text-[#353024]' : currentTheme === 'anime' ? 'font-black text-[#1e192b]' : 'font-black text-white'
                ]"
              >{{ item.gameName || `AppID: ${item.appId}` }}</div>
              <div class="font-code mt-1 cs-sub" :class="mutedTextClass">AppID: {{ item.appId }}</div>
              <div class="flex items-center flex-wrap gap-2 mt-2">
                <template v-if="item.hasLocal && isPatchItem(item)">
                  <span
                    class="px-2 py-0.5 rounded font-bold border cs-tag"
                    :class="[
                      currentTheme === 'paper'
                        ? 'bg-[#fbf3df] text-[#7d5619] border-[#e4cca0]'
                        : currentTheme === 'anime'
                        ? 'bg-violet-50 text-violet-700 border-violet-200'
                        : 'bg-amber-500/10 text-amber-300 border-amber-500/25'
                    ]"
                  >{{ t('cloud.patchSourceTag', { source: item.saveSourceLabel || item.saveSource?.toUpperCase() || '' }) }}</span>
                  <span
                    v-if="isAutoActive"
                    class="px-2 py-0.5 rounded font-medium border cs-tag"
                    :class="[
                      currentTheme === 'paper'
                        ? 'bg-[#f4eee1] text-[#8a7f6a] border-[#e2d7be]'
                        : currentTheme === 'anime'
                        ? 'bg-slate-50 text-slate-500 border-slate-200'
                        : 'bg-white/[0.03] text-zinc-400 border-white/10'
                    ]"
                  >{{ t('cloud.patchNoAutoSync') }}</span>
                </template>
                <template v-else>
                <span
                  v-if="isAutoActive && item.hasLocal"
                  class="px-2 py-0.5 rounded font-bold border cs-tag"
                  :class="[
                    currentTheme === 'paper'
                      ? 'bg-[#ebf3f0] text-[#3e635b] border-[#c1d7d1]'
                      : currentTheme === 'anime'
                      ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                      : 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30'
                  ]"
                >{{ t('cloud.autoActiveBadge') }}</span>
                <span
                  v-if="isAutoActive && item.hasLocal && item.crSyncState === 'error'"
                  :title="formatCrErrorTip(item)"
                  class="px-2 py-0.5 rounded font-bold border cs-tag"
                  :class="[
                    currentTheme === 'paper'
                      ? 'bg-[#fdf1ef] text-[#ba5243] border-[#e6bfb8]'
                      : currentTheme === 'anime'
                      ? 'bg-rose-50 text-rose-700 border-rose-200'
                      : 'bg-rose-500/15 text-rose-300 border-rose-500/30'
                  ]"
                >{{ t('cloud.crStatusError', { time: item.crSyncTime ? ` · ${item.crSyncTime}` : '' }) }}</span>
                <span
                  v-else-if="isAutoActive && item.hasLocal && item.crSyncState === 'synced' && item.crSyncTime"
                  :title="t('cloud.crStatusSyncedTip', { ver: item.crSyncVersion || 1 })"
                  class="px-2 py-0.5 rounded font-medium border cs-tag"
                  :class="[
                    currentTheme === 'paper'
                      ? 'bg-[#f4eee1] text-[#6b6251] border-[#e2d7be]'
                      : currentTheme === 'anime'
                      ? 'bg-slate-50 text-slate-600 border-slate-200'
                      : 'bg-white/[0.04] text-zinc-300 border-white/10'
                  ]"
                >{{ t('cloud.crStatusSynced', { time: item.crSyncTime }) }}{{ item.crSyncVersion ? t('cloud.crStatusSyncedVer', { ver: item.crSyncVersion }) : '' }}</span>
                <span
                  v-else-if="isAutoActive && item.hasLocal"
                  :title="t('cloud.crStatusPendingTip')"
                  class="px-2 py-0.5 rounded font-medium border cs-tag"
                  :class="[
                    currentTheme === 'paper'
                      ? 'bg-[#f4eee1] text-[#8a7f6a] border-[#e2d7be]'
                      : currentTheme === 'anime'
                      ? 'bg-slate-50 text-slate-400 border-slate-200'
                      : 'bg-white/[0.03] text-zinc-500 border-white/10'
                  ]"
                >{{ t('cloud.crStatusPending') }}</span>
                </template>
                <span
                  v-if="!item.hasLocal"
                  class="px-2 py-0.5 rounded border font-bold cs-tag"
                  :class="[
                    currentTheme === 'paper'
                      ? 'bg-[#fbf3df] text-[#7d5619] border-[#e4cca0]'
                      : currentTheme === 'anime'
                      ? 'bg-amber-50 text-amber-700 border-amber-200'
                      : 'bg-yellow-900/20 text-yellow-500 border-yellow-700/20'
                  ]"
                >{{ t('cloud.cloudOnly') }}</span>
              </div>
            </div>

            <!-- 本地备份 / 本地恢复 操作组 -->
            <div class="flex items-center gap-2.5 shrink-0">
              <button
                @click="emit('pack', item)"
                :disabled="!!busyAppId || !item.hasLocal"
                :title="!item.hasLocal ? t('cloud.autoPackDisabledHint') : ''"
                class="cs-ctl-btn rounded-lg font-bold transition-all disabled:opacity-25 disabled:cursor-not-allowed border cursor-pointer"
                :class="primaryBtnClass"
              >{{ t('cloud.localBackup') }}</button>
              <button
                @click="emit('restore', item)"
                :disabled="!!busyAppId"
                class="cs-ctl-btn rounded-lg font-bold transition-all disabled:opacity-25 disabled:cursor-not-allowed border cursor-pointer"
                :class="secondaryBtnClass"
              >{{ t('cloud.localRestore') }}</button>
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, watch, onMounted, onUnmounted } from 'vue'
import Swal from 'sweetalert2'
import { useTheme } from '../composables/useTheme'
import { t } from '../i18n'

export interface AutoSaveListItem {
  appId: string
  gameName: string
  headerImage: string
  hasLocal: boolean
  hasCloud: boolean
  cloudDate: string
  saveSource?: string
  saveSourceLabel?: string
  crSyncState?: 'synced' | 'error' | 'pending'
  crSyncTime?: string
  crSyncVersion?: number
  crSyncError?: string
  crSyncErrorCode?: 'rate_limit' | 'auth' | 'timeout' | 'interrupted' | 'generic'
}

const isPatchItem = (item: AutoSaveListItem) => Boolean(item.saveSource && item.saveSource !== 'cr')

const props = defineProps<{
  items: AutoSaveListItem[]
  loading: boolean
  busyAppId: string
  busyAction: string
  screenWidth: number
  headerImgWidth: number
  headerImgHeight: number
  itemHeight: number
  itemPaddingClass: string
  btnSizeClass: string
}>()

const emit = defineEmits<{
  (e: 'pack', item: AutoSaveListItem): void
  (e: 'restore', item: AutoSaveListItem): void
}>()

const { currentTheme } = useTheme()

const providerTabs = computed(() => [
  { id: 'folder' as const, label: t('cloud.autoTabFolder') },
  { id: 'onedrive' as const, label: t('cloud.autoTabOneDrive') },
  { id: 'webdav' as const, label: t('cloud.autoTabWebDav') }
])

const mutedTextClass = computed(() => {
  if (currentTheme.value === 'paper') return 'text-[#5b5242]'
  if (currentTheme.value === 'anime') return 'text-slate-600'
  return 'text-zinc-300'
})

const autoState = ref<{
  provider: string
  syncPath: string
  webdavUrl: string
  webdavUser: string
  hasCredentials: boolean
  hasSavedWebdav?: boolean
  authenticated: boolean
  authError: string
  cliErrorCode?: string
  cliErrorDetail?: string
  steamRunning: boolean
  detectedSyncDirs: Array<{ label: string; path: string; kind: string }>
}>({
  provider: 'local',
  syncPath: '',
  webdavUrl: '',
  webdavUser: '',
  hasCredentials: false,
  hasSavedWebdav: false,
  authenticated: false,
  authError: '',
  cliErrorCode: '',
  cliErrorDetail: '',
  steamRunning: false,
  detectedSyncDirs: []
})

const configLoadError = ref('')
const editMode = ref<'folder' | 'onedrive' | 'webdav'>('folder')
const configExpanded = ref(false)
const savingCfg = ref(false)
const verifyingLive = ref(false)
const waitingOneDrive = ref(false)
const tcSyncBusy = ref(false)
const tcSyncState = ref<{
  linked: boolean
  enabled: boolean
  status: string
  message: string
  errorDetail?: string
  localRevision: number
  cloudExists: boolean
  cloudRevision: number
  cloudUpdatedAt: number
} | null>(null)

const folderInput = ref('')
const webdavPreset = ref<'jianguoyun' | 'custom'>('jianguoyun')
const webdavUrlInput = ref('https://dav.jianguoyun.com/dav/')
const webdavUserInput = ref('')
const webdavPassInput = ref('')

const isAutoActive = computed(() => {
  const p = autoState.value.provider
  return p !== 'local' && p !== 'none' && autoState.value.hasCredentials
})

const hasSavedWebDav = computed(() => {
  return Boolean(autoState.value.hasSavedWebdav || (autoState.value.provider === 'webdav' && autoState.value.hasCredentials))
})

const cliWarningText = computed(() => {
  if (configLoadError.value) {
    return t('cloud.autoMsgLoadConfigFail', { detail: configLoadError.value })
  }
  switch (autoState.value.cliErrorCode) {
    case 'CLI_EPERM':
      return t('cloud.autoMsgCliEperm')
    case 'CLI_MISSING':
      return t('cloud.autoMsgCliMissing')
    case 'CLI_EXEC_FAIL':
      return t('cloud.autoMsgCliExecFail', { detail: autoState.value.cliErrorDetail || 'ERROR' })
    default:
      return ''
  }
})

const activeProviderName = computed(() => {
  switch (autoState.value.provider) {
    case 'folder':
      return t('cloud.autoProviderFolderName')
    case 'onedrive':
      return t('cloud.autoProviderOneDriveName')
    case 'webdav':
      return autoState.value.webdavUrl.includes('jianguoyun.com')
        ? t('cloud.autoProviderJianguoyunName')
        : t('cloud.autoProviderCustomWebDavName')
    default:
      return autoState.value.provider.toUpperCase()
  }
})

const activeProviderDetail = computed(() => {
  if (autoState.value.provider === 'folder') return autoState.value.syncPath
  if (autoState.value.provider === 'webdav') return autoState.value.webdavUser || autoState.value.webdavUrl
  if (autoState.value.provider === 'onedrive') return t('cloud.autoOneDriveDetail')
  return ''
})

function formatDetectedDirLabel(cand: { kind: string; label: string }): string {
  switch (cand.kind) {
    case 'onedrive':
      return t('cloud.autoKindOneDrive')
    case 'jianguoyun':
      return t('cloud.autoKindJianguoyun')
    case 'baidu':
      return t('cloud.autoKindBaidu')
    case 'aliyun':
      return t('cloud.autoKindAliyun')
    default:
      return cand.label
  }
}

function formatCrErrorTip(item: AutoSaveListItem): string {
  switch (item.crSyncErrorCode) {
    case 'rate_limit':
      return t('cloud.crErrRateLimit')
    case 'auth':
      return t('cloud.crErrAuth')
    case 'timeout':
      return t('cloud.crErrTimeout')
    case 'interrupted':
      return t('cloud.crErrInterrupted')
    default:
      return t('cloud.crErrGeneric')
  }
}

function formatTcSyncMessage(st: NonNullable<typeof tcSyncState.value>): string {
  switch (st.status) {
    case 'unlinked':
      return t('cloud.tcSyncMsgUnlinked')
    case 'disabled':
      return t('cloud.tcSyncMsgDisabled')
    case 'locally_disabled':
      return st.cloudExists ? t('cloud.tcSyncMsgLocallyDisabledCloud') : t('cloud.tcSyncMsgLocallyDisabled')
    case 'other_account_local':
      return st.cloudExists ? t('cloud.tcSyncMsgOtherAcctCloud') : t('cloud.tcSyncMsgOtherAcctLocal')
    case 'auto_restored':
      return t('cloud.tcSyncMsgAutoRestored')
    case 'local_empty':
      return t('cloud.tcSyncMsgLocalEmpty')
    case 'in_sync':
      return t('cloud.tcSyncMsgInSync', { ver: st.localRevision || 1 })
    case 'needs_reauth':
      return t('cloud.tcSyncMsgNeedsReauth')
    case 'pushed':
      return t('cloud.tcSyncMsgPushed', { ver: st.localRevision || 1 })
    case 'conflict':
      return st.cloudRevision > 0 && st.localRevision > 0 && st.cloudRevision !== st.localRevision
        ? t('cloud.tcSyncMsgConflictVer', { cloudVer: st.cloudRevision, localVer: st.localRevision })
        : t('cloud.tcSyncMsgConflict')
    case 'offline':
      return t('cloud.tcSyncMsgOffline', { detail: st.errorDetail || 'Network' })
    default:
      return st.message || ''
  }
}

function formatVerifyLiveMessage(res: any): string {
  switch (res?.code) {
    case 'LIVE_OK':
      return t('cloud.autoMsgLiveOkCount', { count: res?.params?.count ?? res?.remoteAppCount ?? 0 })
    case 'LIVE_OK_FRESH_PC':
      return t('cloud.autoMsgLiveOkFreshPc')
    case 'FOLDER_OK':
      return t('cloud.autoMsgFolderOk', { path: res?.params?.path || '' })
    case 'FOLDER_MISSING':
      return t('cloud.autoMsgFolderMissing', { path: res?.params?.path || '' })
    case 'FOLDER_ERR':
      return t('cloud.autoMsgFolderErr', { detail: res?.params?.detail || '' })
    case 'CLI_MISSING':
      return t('cloud.autoMsgCliMissing')
    case 'CLI_EPERM':
      return t('cloud.autoMsgCliEperm')
    case 'CLI_EXEC_FAIL':
      return t('cloud.autoMsgCliExecFail', { detail: res?.params?.detail || res?.msg || 'ERROR' })
    case 'NOT_ENABLED':
      return t('cloud.autoMsgNotEnabled')
    case 'LIVE_FAIL':
      return t('cloud.autoMsgLiveFailDetail', { detail: res?.params?.detail || res?.msg || '' })
    default:
      return res?.msg || ''
  }
}

// 四主题统一样式计算
const primaryBtnClass = computed(() => {
  if (currentTheme.value === 'paper') return 'bg-[#667b48] hover:bg-[#56693b] text-[#fffdf7] border-[#667b48]'
  if (currentTheme.value === 'anime') return 'bg-gradient-to-r from-[#ff7eb3] to-[#ff9ec7] text-white border-transparent hover:opacity-90'
  return 'bg-[#00f3ff]/15 text-[#00f3ff] border-[#00f3ff]/35 hover:bg-[#00f3ff]/25'
})

const secondaryBtnClass = computed(() => {
  if (currentTheme.value === 'paper') return 'bg-[#fffdf7] text-[#353024] border-[#5a4e38]/20 hover:bg-[#f6ebd0]'
  if (currentTheme.value === 'anime') return 'bg-white text-[#4a425a] border-[#e2d4f0] hover:bg-pink-50 hover:text-[#ff66b2]'
  return 'bg-white/[0.06] text-zinc-200 border-white/15 hover:bg-white/[0.12]'
})

const dangerBtnClass = computed(() => {
  if (currentTheme.value === 'paper') return 'bg-[#fbefe9] text-[#993e32] border-[#e3bcb3] hover:bg-[#f5e0d6]'
  if (currentTheme.value === 'anime') return 'bg-rose-50 text-rose-600 border-rose-200 hover:bg-rose-100'
  return 'bg-red-950/40 text-red-300 border-red-800/50 hover:bg-red-900/55'
})

const chipBtnClass = computed(() => {
  if (currentTheme.value === 'paper') return 'bg-[#ebf3f0] text-[#3e635b] border-[#c1d7d1] hover:bg-[#dcebe6]'
  if (currentTheme.value === 'anime') return 'bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100'
  return 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35 hover:bg-emerald-500/25'
})

const inputClass = computed(() => {
  if (currentTheme.value === 'paper') return 'bg-[#fffdf7] border-[#5a4e38]/25 text-[#353024] focus:border-[#667b48]'
  if (currentTheme.value === 'anime') return 'bg-white border-[#e2d4f0] text-[#1e192b] focus:border-[#ff85b3]'
  return 'bg-[#0a0c10] border-white/15 text-zinc-100 focus:border-[#00f3ff]/55'
})

const activeSegClass = computed(() => {
  if (currentTheme.value === 'paper') return 'bg-[#667b48] text-[#fffdf7]'
  if (currentTheme.value === 'anime') return 'bg-[#ff7eb3] text-white'
  return 'bg-[#00f3ff]/20 text-[#00f3ff]'
})

const inactiveSegClass = computed(() => {
  if (currentTheme.value === 'paper') return 'text-[#5b5242] hover:text-[#353024]'
  if (currentTheme.value === 'anime') return 'text-slate-600 hover:text-[#ff66b2]'
  return 'text-zinc-300 hover:text-white'
})

function swalColors() {
  const isPaper = currentTheme.value === 'paper'
  return {
    background: isPaper ? '#fffdf7' : '#121212',
    color: isPaper ? '#353024' : '#fff',
    confirmButtonColor: isPaper ? '#667b48' : '#00f3ff',
    cancelButtonColor: isPaper ? '#efe8d8' : '#333',
    errorColor: isPaper ? '#ba5243' : '#ef4444'
  }
}

async function loadAutoConfig() {
  configLoadError.value = ''
  try {
    const res = await window.electron.invoke('cloudsave:auto-get-config')
    if (!res) return
    autoState.value = res
    if (res.syncPath) folderInput.value = res.syncPath
    if (res.webdavUrl) {
      webdavUrlInput.value = res.webdavUrl
      webdavPreset.value = res.webdavUrl.includes('jianguoyun.com') ? 'jianguoyun' : 'custom'
    }
    if (res.webdavUser) webdavUserInput.value = res.webdavUser
    if (res.provider === 'onedrive' || res.provider === 'webdav' || res.provider === 'folder') {
      editMode.value = res.provider
    }
  } catch (e: any) {
    configLoadError.value = String(e?.message || e || 'UNKNOWN')
    console.warn('[CloudSaveAutoView] loadAutoConfig failed:', e)
  }
}

async function loadTcSyncState(manual = false) {
  tcSyncBusy.value = true
  try {
    const res = await window.electron.invoke('cloudsave:tc-sync-reconcile')
    if (res) {
      tcSyncState.value = res
      if (res.status === 'auto_restored') {
        await loadAutoConfig()
        await promptRestartSteamIfNeeded(res.steamRunning, t('cloud.autoMsgAutoRestoredTitle'))
      } else if (manual) {
        const c = swalColors()
        Swal.fire({
          title: t('cloud.autoMsgCheckDoneTitle'),
          text: formatTcSyncMessage(res),
          icon: res.status === 'offline' ? 'warning' : 'info',
          background: c.background,
          color: c.color,
          confirmButtonColor: c.confirmButtonColor
        })
      }
    }
  } catch (e) {
    console.warn('[CloudSaveAutoView] loadTcSyncState failed:', e)
  } finally {
    tcSyncBusy.value = false
  }
}

async function onToggleTcSync(ev: Event) {
  const checked = (ev.target as HTMLInputElement).checked
  tcSyncBusy.value = true
  try {
    const res = await window.electron.invoke('cloudsave:tc-sync-toggle', checked)
    if (res) tcSyncState.value = res
  } finally {
    tcSyncBusy.value = false
  }
}

async function doTcPush(forceBump: boolean) {
  const c = swalColors()
  tcSyncBusy.value = true
  try {
    const bumpAbove = forceBump ? (tcSyncState.value?.cloudRevision || 0) : undefined
    const res = await window.electron.invoke('cloudsave:tc-sync-push', bumpAbove)
    if (res) tcSyncState.value = res
    await Swal.fire({
      title: t('cloud.autoMsgPushOkTitle'),
      text: res ? formatTcSyncMessage(res) : t('cloud.autoMsgPushOkText'),
      icon: 'success',
      background: c.background,
      color: c.color,
      confirmButtonColor: c.confirmButtonColor
    })
  } catch (e: any) {
    await Swal.fire({
      title: t('cloud.autoMsgPushFailTitle'),
      text: e?.message || t('cloud.autoTcBusy'),
      icon: 'error',
      background: c.background,
      color: c.color,
      confirmButtonColor: c.errorColor
    })
  } finally {
    tcSyncBusy.value = false
  }
}

async function doTcPull() {
  const c = swalColors()
  tcSyncBusy.value = true
  try {
    const res = await window.electron.invoke('cloudsave:tc-sync-pull')
    if (res) tcSyncState.value = res
    if (!res?.pulledExists) {
      await Swal.fire({
        title: t('cloud.autoMsgPullEmptyTitle'),
        text: t('cloud.autoMsgPullEmptyText'),
        icon: 'info',
        background: c.background,
        color: c.color,
        confirmButtonColor: c.confirmButtonColor
      })
      return
    }
    await loadAutoConfig()
    await promptRestartSteamIfNeeded(res?.steamRunning, t('cloud.autoMsgPullOkTitle'))
  } catch (e: any) {
    await Swal.fire({
      title: t('cloud.autoMsgPullFailTitle'),
      text: e?.message || '',
      icon: 'error',
      background: c.background,
      color: c.color,
      confirmButtonColor: c.errorColor
    })
  } finally {
    tcSyncBusy.value = false
  }
}

async function doTcDelete() {
  const c = swalColors()
  const ask = await Swal.fire({
    title: t('cloud.autoMsgDeleteTitle'),
    text: t('cloud.autoMsgDeleteText'),
    icon: 'warning',
    showCancelButton: true,
    confirmButtonText: t('cloud.autoMsgDeleteConfirm'),
    cancelButtonText: t('common.cancel'),
    background: c.background,
    color: c.color,
    confirmButtonColor: c.errorColor,
    cancelButtonColor: c.cancelButtonColor
  })
  if (!ask.isConfirmed) return
  tcSyncBusy.value = true
  try {
    const res = await window.electron.invoke('cloudsave:tc-sync-delete')
    if (res) tcSyncState.value = res
  } catch (e: any) {
    await Swal.fire({
      title: t('cloud.autoMsgDeleteFailTitle'),
      text: e?.message || '',
      icon: 'error',
      background: c.background,
      color: c.color,
      confirmButtonColor: c.errorColor
    })
  } finally {
    tcSyncBusy.value = false
  }
}

async function verifyLiveConnection() {
  const c = swalColors()
  verifyingLive.value = true
  try {
    const res = await window.electron.invoke('cloudsave:auto-verify-live')
    await Swal.fire({
      title: res?.success ? t('cloud.autoMsgLiveSuccessTitle') : t('cloud.autoMsgLiveFailTitle'),
      text: formatVerifyLiveMessage(res),
      icon: res?.success ? 'success' : 'error',
      background: c.background,
      color: c.color,
      confirmButtonColor: res?.success ? c.confirmButtonColor : c.errorColor
    })
  } finally {
    verifyingLive.value = false
  }
}

async function promptRestartSteamIfNeeded(steamRunning?: boolean, successTitle = t('cloud.autoMsgEnabledTitle'), extraNote = '') {
  const c = swalColors()
  if (!steamRunning) {
    await Swal.fire({
      title: successTitle,
      text: extraNote || t('cloud.autoMsgEnabledNoSteamText'),
      icon: 'success',
      background: c.background,
      color: c.color,
      confirmButtonColor: c.confirmButtonColor
    })
    return
  }
  const ask = await Swal.fire({
    title: successTitle,
    text: extraNote ? `${extraNote}\n\n${t('cloud.autoMsgEnabledSteamText')}` : t('cloud.autoMsgEnabledSteamText'),
    icon: 'question',
    showCancelButton: true,
    confirmButtonText: t('cloud.autoMsgRestartSteamBtn'),
    cancelButtonText: t('cloud.autoMsgLaterBtn'),
    background: c.background,
    color: c.color,
    confirmButtonColor: c.confirmButtonColor,
    cancelButtonColor: c.cancelButtonColor
  })
  if (ask.isConfirmed) {
    await window.electron.invoke('sys:restart-steam')
  }
}

async function browseFolder() {
  const res = await window.electron.invoke('cloudsave:auto-pick-dir')
  if (!res?.canceled && res?.path) {
    folderInput.value = res.path
  }
}

async function quickApplyFolder(p: string) {
  folderInput.value = p
  await saveFolder()
}

async function saveFolder() {
  const c = swalColors()
  if (!folderInput.value.trim()) {
    Swal.fire({ title: t('cloud.autoMsgPickFolderFirst'), icon: 'warning', background: c.background, color: c.color, confirmButtonColor: c.confirmButtonColor })
    return
  }
  savingCfg.value = true
  try {
    const res = await window.electron.invoke('cloudsave:auto-save-folder', folderInput.value.trim())
    if (!res?.success) {
      Swal.fire({ title: t('cloud.autoMsgSaveFailTitle'), text: res?.msg || '', icon: 'error', background: c.background, color: c.color, confirmButtonColor: c.errorColor })
      return
    }
    configExpanded.value = false
    await loadAutoConfig()
    await loadTcSyncState()
    await promptRestartSteamIfNeeded(res.steamRunning, t('cloud.autoMsgFolderEnabledTitle'))
  } finally {
    savingCfg.value = false
  }
}

async function startOneDriveAuth() {
  const c = swalColors()
  waitingOneDrive.value = true
  try {
    const res = await window.electron.invoke('cloudsave:auto-auth-onedrive')
    if (!res?.success) {
      if (res?.msg && !String(res.msg).includes('已取消') && !String(res.msg).toLowerCase().includes('cancel')) {
        Swal.fire({ title: t('cloud.autoMsgOneDriveFailTitle'), text: res.msg, icon: 'error', background: c.background, color: c.color, confirmButtonColor: c.errorColor })
      }
      return
    }
    configExpanded.value = false
    await loadAutoConfig()
    await loadTcSyncState()
    await promptRestartSteamIfNeeded(res.steamRunning, t('cloud.autoMsgOneDriveEnabledTitle'))
  } finally {
    waitingOneDrive.value = false
  }
}

async function cancelOneDrive() {
  await window.electron.invoke('cloudsave:auto-cancel-onedrive')
  waitingOneDrive.value = false
}

function onPresetChange() {
  if (webdavPreset.value === 'jianguoyun') {
    webdavUrlInput.value = 'https://dav.jianguoyun.com/dav/'
  } else if (webdavUrlInput.value === 'https://dav.jianguoyun.com/dav/') {
    webdavUrlInput.value = ''
  }
}

async function testWebDav() {
  const c = swalColors()
  savingCfg.value = true
  try {
    const url = webdavPreset.value === 'jianguoyun' ? 'https://dav.jianguoyun.com/dav/' : webdavUrlInput.value
    const res = await window.electron.invoke('cloudsave:auto-test-webdav', {
      url,
      username: webdavUserInput.value,
      password: webdavPassInput.value
    })
    Swal.fire({
      title: res?.success ? t('cloud.autoMsgTestOkTitle') : t('cloud.autoMsgTestFailTitle'),
      text: res?.msg || '',
      icon: res?.success ? 'success' : 'error',
      background: c.background,
      color: c.color,
      confirmButtonColor: res?.success ? c.confirmButtonColor : c.errorColor
    })
  } finally {
    savingCfg.value = false
  }
}

async function saveWebDav() {
  const c = swalColors()
  savingCfg.value = true
  try {
    const url = webdavPreset.value === 'jianguoyun' ? 'https://dav.jianguoyun.com/dav/' : webdavUrlInput.value
    const res = await window.electron.invoke('cloudsave:auto-save-webdav', {
      url,
      username: webdavUserInput.value,
      password: webdavPassInput.value
    })
    if (!res?.success) {
      Swal.fire({ title: t('cloud.autoMsgSaveFailTitle'), text: res?.msg || '', icon: 'error', background: c.background, color: c.color, confirmButtonColor: c.errorColor })
      return
    }
    webdavPassInput.value = ''
    configExpanded.value = false
    await loadAutoConfig()
    await loadTcSyncState()
    const extraNote = res?.needsReauthForTcSync ? t('cloud.autoMsgWebDavLocalNeedsReauth') : ''
    await promptRestartSteamIfNeeded(res.steamRunning, t('cloud.autoMsgWebDavEnabledTitle'), extraNote)
  } finally {
    savingCfg.value = false
  }
}

async function handleDisableAuto() {
  const c = swalColors()
  const ask = await Swal.fire({
    title: t('cloud.autoMsgDisableTitle'),
    text: t('cloud.autoMsgDisableText'),
    icon: 'warning',
    showCancelButton: true,
    confirmButtonText: t('cloud.autoMsgDisableConfirm'),
    cancelButtonText: t('common.cancel'),
    background: c.background,
    color: c.color,
    confirmButtonColor: c.errorColor,
    cancelButtonColor: c.cancelButtonColor
  })
  if (!ask.isConfirmed) return
  savingCfg.value = true
  try {
    const res = await window.electron.invoke('cloudsave:auto-disable')
    await loadAutoConfig()
    await loadTcSyncState()
    if (res?.steamRunning) {
      await promptRestartSteamIfNeeded(true, t('cloud.autoMsgDisabledSteamTitle'))
    }
  } finally {
    savingCfg.value = false
  }
}

function openExternal(url: string) {
  window.electron.sys.openExternal(url)
}

function openSyncFolder() {
  if (autoState.value.syncPath) {
    window.electron.sys.openLocalFolder(autoState.value.syncPath)
  }
}

async function promptImportByAppId() {
  const c = swalColors()
  const res = await Swal.fire({
    title: t('cloud.autoMsgImportTitle'),
    input: 'text',
    inputPlaceholder: t('cloud.autoMsgImportPlaceholder'),
    showCancelButton: true,
    confirmButtonText: t('cloud.autoMsgImportConfirm'),
    cancelButtonText: t('common.cancel'),
    background: c.background,
    color: c.color,
    confirmButtonColor: c.confirmButtonColor,
    cancelButtonColor: c.cancelButtonColor,
    inputValidator: (val) => {
      if (!val || !/^[1-9]\d{0,9}$/.test(val.trim())) {
        return t('cloud.autoMsgImportInvalid')
      }
      return null
    }
  })
  if (!res.isConfirmed || !res.value) return
  const appId = String(res.value).trim()
  emit('restore', {
    appId,
    gameName: `AppID: ${appId}`,
    headerImage: '',
    hasLocal: false,
    hasCloud: false,
    cloudDate: ''
  })
}

// ================= 独立虚拟滚动（与顶部配置卡解耦） =================
const sortedItems = computed(() => {
  return [...props.items].sort((a, b) => Number(b.hasLocal) - Number(a.hasLocal))
})

const localListRef = ref<HTMLElement | null>(null)
const scrollTop = ref(0)
const listHeight = ref(500)
const BUFFER = 4

const totalHeight = computed(() => sortedItems.value.length * props.itemHeight)
const vStart = computed(() => Math.max(0, Math.floor(scrollTop.value / props.itemHeight) - BUFFER))
const vEnd = computed(() => Math.min(sortedItems.value.length, Math.ceil((scrollTop.value + listHeight.value) / props.itemHeight) + BUFFER))
const visibleItems = computed(() => sortedItems.value.slice(vStart.value, vEnd.value))
const offsetY = computed(() => vStart.value * props.itemHeight)

function onScroll(e: Event) {
  scrollTop.value = (e.target as HTMLElement).scrollTop
}

let ro: ResizeObserver | null = null
watch(localListRef, (el) => {
  ro?.disconnect()
  ro = null
  if (!el) return
  if (el.clientHeight > 0) listHeight.value = el.clientHeight
  ro = new ResizeObserver(([entry]) => {
    listHeight.value = entry.contentRect.height
  })
  ro.observe(el)
})

onMounted(async () => {
  await loadAutoConfig()
  await loadTcSyncState()
})

onUnmounted(() => {
  ro?.disconnect()
  ro = null
  if (waitingOneDrive.value) {
    window.electron.invoke('cloudsave:auto-cancel-onedrive').catch(() => {})
  }
})
</script>

<style scoped>
/* 纯 rem + vw 连续流体缩放：自动继承 Windows 系统 DPI 缩放与全局 html 根字号（16px~23px），从 13 寸笔记本到 32 寸 4K 丝滑过渡 */
.cs-title {
  font-size: clamp(0.9375rem, 0.86rem + 0.22vw, 1.125rem);
}
.cs-body {
  font-size: clamp(0.875rem, 0.81rem + 0.16vw, 1rem);
}
.cs-sub {
  font-size: clamp(0.8125rem, 0.77rem + 0.14vw, 0.9375rem);
}
.cs-tag {
  font-size: clamp(0.75rem, 0.72rem + 0.1vw, 0.875rem);
}
.cs-ctl-btn {
  height: clamp(2.25rem, 2.05rem + 0.35vw, 2.65rem);
  padding: 0 clamp(0.85rem, 0.7rem + 0.3vw, 1.25rem);
  font-size: clamp(0.875rem, 0.81rem + 0.16vw, 1rem);
}
.cs-ctl-input {
  height: clamp(2.25rem, 2.05rem + 0.35vw, 2.65rem);
  font-size: clamp(0.875rem, 0.81rem + 0.16vw, 1rem);
}
</style>
