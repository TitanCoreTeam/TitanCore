<template>
  <Teleport to="body">
    <Transition name="modal">
      <div
        v-if="isOpen && resource"
        class="fixed inset-0 z-[999] flex items-center justify-center p-4"
        :class="T.backdrop"
        @click.self="handleBackdropClick"
      >
        <div
          class="w-[min(94vw,max(66rem,50vw),80rem)] max-h-[84vh] min-h-[400px] flex flex-col overflow-hidden relative animate-scale-in transition-all duration-300"
          :class="T.shell"
        >
          <!-- Top accent hairline -->
          <div class="absolute inset-x-0 top-0 h-[2px] pointer-events-none z-50 transition-all duration-300" :class="T.topLine"></div>

          <!-- Full-bleed vertical poster underlying background with seamless multi-stop fade -->
          <div class="absolute inset-0 z-0 pointer-events-none overflow-hidden">
            <TitanImage
              :id="gameId || ''"
              :src="coverUrl"
              class="w-full h-full object-cover object-[50%_20%] transition-transform duration-700"
              :class="T.heroImgClass"
              alt=""
            />
            <div class="absolute inset-0 transition-colors duration-300" :style="fullBleedScrimStyle"></div>
          </div>

          <!-- Close button (disabled while deploying) -->
          <button
            @click="close"
            :disabled="deployState === 'deploying'"
            class="absolute top-4 right-5 z-50 p-2.5 rounded-full transition-all border shadow-sm cursor-pointer"
            :class="[T.closeBtn, deployState === 'deploying' ? 'opacity-25 cursor-not-allowed' : T.closeBtnHover]"
            :title="deployState === 'deploying' ? t('detail.deployingNoClose') : t('detail.closeEsc')"
          >
            <svg width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24">
              <path stroke-linecap="round" stroke-linejoin="round" d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>

          <!-- Seamless Transparent Header Area + Bottom-Right Vote Capsule -->
          <div class="relative h-[clamp(9.75rem,15.5vh,12.25rem)] shrink-0 z-10">
            <div class="absolute bottom-5 left-8 right-8 lg:left-10 lg:right-10 flex items-end justify-between gap-6 z-10">
              <div class="min-w-0 flex-1">
                <div v-if="radarStatus === 'red'" class="flex flex-wrap items-center gap-2.5 mb-2.5">
                  <span class="text-sm font-mono tracking-wider px-3 py-0.5 border font-bold" :class="T.badgeDanger">
                    DENUVO PROTECTED
                  </span>
                </div>
                <h1 class="text-2xl md:text-3xl lg:text-[2rem] font-black tracking-tight leading-tight line-clamp-2 transition-colors m-0" :class="T.titleText">
                  {{ resource.basic?.title || t('detail.unknownResource') }}
                </h1>
              </div>

              <!-- Community availability vote capsule (anchored in hero bottom-right to free left pane) -->
              <div class="shrink-0 flex items-center overflow-hidden border transition-colors mb-0.5" :class="T.voteBox">
                <button
                  @click="castVote('up')"
                  :disabled="hasVoted"
                  class="flex items-center gap-2 px-3.5 py-2 transition-all cursor-pointer"
                  :class="hasVoted ? 'opacity-75 cursor-default' : T.voteUpHover"
                  :title="t('detail.voteUpTitle')"
                >
                  <span class="w-2.5 h-2.5 rounded-full" :class="T.voteUpDot"></span>
                  <span class="text-sm font-mono font-bold" :class="T.voteCount">{{ upVotes }}</span>
                </button>
                <div class="w-px h-4" :class="T.dividerBg"></div>
                <button
                  @click="castVote('down')"
                  :disabled="hasVoted"
                  class="flex items-center gap-2 px-3.5 py-2 transition-all cursor-pointer"
                  :class="hasVoted ? 'opacity-75 cursor-default' : T.voteDownHover"
                  :title="t('detail.voteDownTitle')"
                >
                  <span class="w-2.5 h-2.5 rounded-full" :class="T.voteDownDot"></span>
                  <span class="text-sm font-mono font-bold" :class="T.voteCount">{{ downVotes }}</span>
                </button>
              </div>
            </div>
          </div>

          <!-- Split Workspace: Left Pure Reading (63%), Right Decision Console (37%) -->
          <div class="flex flex-1 overflow-hidden relative z-10 transition-colors" :class="T.bodyBg">
            <!-- Left Pane: Radar/Stock Banners, Spacious Long Description, Footer Tags -->
            <div class="w-[63%] px-8 lg:px-10 py-6 lg:py-7 overflow-y-auto custom-scrollbar flex flex-col gap-5">
              <!-- Stock Indicator -->
              <div v-if="stockRestockingFromProp" class="flex items-center gap-3 text-sm font-semibold border border-l-4 px-4 py-3" :class="T.alertWarn">
                <span class="w-2.5 h-2.5 rounded-full animate-pulse shrink-0" :class="T.dotWarn"></span>
                <span>{{ t('detail.stockRestocking') }}</span>
              </div>
              <div v-else-if="stockMissFromProp" class="flex items-center gap-3 text-sm font-semibold border border-l-4 px-4 py-3" :class="T.alertMuted">
                <span class="w-2.5 h-2.5 rounded-full shrink-0" :class="T.dotMuted"></span>
                <span>{{ t('detail.stockMiss') }}</span>
              </div>

              <!-- Radar Notices: keep Denuvo red alert box; use clean desktop-proportioned icon + text strips for online/patch/trainer -->
              <div v-if="radarStatus === 'red'" class="px-4 py-3.5 border border-l-4" :class="T.alertDanger">
                <div class="text-[15.5px] font-bold flex items-center gap-2.5 mb-1">
                  <svg class="w-5 h-5 shrink-0" fill="none" stroke="currentColor" stroke-width="1.9" viewBox="0 0 24 24">
                    <path stroke-linecap="round" stroke-linejoin="round" d="M12 3l7 3v5c0 4.8-3 8.9-7 10-4-1.1-7-5.2-7-10V6l7-3z" />
                    <path stroke-linecap="round" stroke-linejoin="round" d="M12 8.5v4m0 3h.01" />
                  </svg>
                  <span>{{ t('detail.radarDenuvoTitle') }}</span>
                </div>
                <div class="text-[14.5px] leading-relaxed opacity-90 pl-[30px]">{{ t('detail.radarDenuvoDesc') }}</div>
              </div>

              <div v-else-if="radarStatus === 'online'" class="flex items-start gap-3 px-4 py-3.5 rounded-xl border" :class="T.alertWarn">
                <svg class="w-5 h-5 shrink-0 mt-0.5 opacity-95" fill="none" stroke="currentColor" stroke-width="1.85" viewBox="0 0 24 24">
                  <circle cx="12" cy="12" r="9" />
                  <path stroke-linecap="round" stroke-linejoin="round" d="M3.6 9h16.8M3.6 15h16.8M12 3a13.5 13.5 0 0 1 0 18M12 3a13.5 13.5 0 0 0 0 18" />
                </svg>
                <div class="min-w-0">
                  <div class="text-[15.5px] font-bold leading-snug">{{ t('detail.radarOnlineTitle') }}</div>
                  <div class="text-[14.5px] leading-relaxed opacity-85 mt-0.5">{{ t('detail.radarOnlineDesc') }}</div>
                </div>
              </div>

              <div v-else-if="radarStatus === 'yellow'" class="flex items-start gap-3 px-4 py-3.5 rounded-xl border" :class="T.alertWarn">
                <svg class="w-5 h-5 shrink-0 mt-0.5 opacity-95" fill="none" stroke="currentColor" stroke-width="1.85" viewBox="0 0 24 24">
                  <path stroke-linecap="round" stroke-linejoin="round" d="M14.7 6.3a4 4 0 0 0-5.4 5.4L4 17l3 3 5.3-5.3a4 4 0 0 0 5.4-5.4l-2.6 2.6-2-2 2.6-2.6z" />
                </svg>
                <div class="min-w-0">
                  <div class="text-[15.5px] font-bold leading-snug">{{ isVipUser ? t('detail.radarYellowVipTitle') : t('detail.radarYellowFreeTitle') }}</div>
                  <div class="text-[14.5px] leading-relaxed opacity-85 mt-0.5">{{ isVipUser ? t('detail.radarYellowVipDesc') : t('detail.radarYellowFreeDesc') }}</div>
                </div>
              </div>

              <!-- Exclusive Trainer Strip (independent of red/online/yellow radar status) -->
              <div v-if="hasTrainer" class="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-4 py-3.5 rounded-xl border" :class="T.alertInfo">
                <div class="flex items-start gap-3 min-w-0">
                  <svg class="w-5 h-5 shrink-0 mt-0.5 opacity-95" fill="none" stroke="currentColor" stroke-width="1.85" viewBox="0 0 24 24">
                    <path stroke-linecap="round" stroke-linejoin="round" d="M13 2L4 14h6l-1 8 9-12h-6l1-8z" />
                  </svg>
                  <div class="min-w-0">
                    <div class="text-[15.5px] font-bold leading-snug">{{ isVipUser ? t('detail.radarTrainerVipTitle') : t('detail.radarTrainerFreeTitle') }}</div>
                    <div class="text-[14.5px] leading-relaxed opacity-85 mt-0.5">{{ isVipUser ? t('detail.radarTrainerVipDesc') : t('detail.radarTrainerFreeDesc') }}</div>
                  </div>
                </div>
                <button
                  v-if="!isVipUser"
                  type="button"
                  @click="showSponsorModal = true"
                  class="shrink-0 px-4 py-2 rounded-lg text-[14px] font-bold border transition-all cursor-pointer whitespace-nowrap"
                  :class="T.primaryBtn"
                >
                  {{ t('detail.radarTrainerSponsorBtn') }}
                </button>
              </div>

              <!-- Description Section -->
              <div>
                <h3 class="text-base font-bold flex items-center gap-2.5 tracking-wide mb-4" :class="T.sectionHeading">
                  <span class="w-1.5 h-4 rounded-full" :class="T.accentBar"></span>
                  <span>{{ t('detail.resourceInfo') }}</span>
                </h3>
                <p class="leading-[1.85] text-base whitespace-pre-wrap break-words font-sans transition-colors" :class="T.bodyText">
                  {{ resource.basic?.desc || resource.meta?.description || t('detail.unknown') }}
                </p>
              </div>

              <!-- Server Broadcast Notice -->
              <div v-if="displayNotice" class="p-4 border border-l-4 flex items-center gap-3" :class="T.alertWarn">
                <span class="text-sm font-bold tracking-wide shrink-0">{{ t('detail.noticeTag') }}</span>
                <span class="text-sm font-medium leading-relaxed">{{ displayNotice }}</span>
              </div>

              <!-- Footer Strip anchored at bottom: Chinese Support + Positive Review Rate + AI Disclosure -->
              <div
                v-if="cnSupportLabel || (tcdbReviewPct !== null && tcdbReviewPct > 0) || tcdbAiContent"
                class="mt-auto pt-5 border-t flex flex-wrap gap-2.5 transition-colors"
                :class="T.dividerBorder"
              >
                <span
                  v-if="cnSupportLabel"
                  class="px-3 py-1.5 text-sm transition-colors font-mono border"
                  :class="tcdbCnSupport === 0 ? T.cnBadgeNone : T.cnBadgeActive"
                >
                  {{ cnSupportLabel }}
                </span>
                <span
                  v-if="tcdbReviewPct !== null && tcdbReviewPct > 0"
                  class="px-3 py-1.5 text-sm transition-colors font-mono font-semibold border"
                  :class="T.reviewBadge"
                >
                  {{ t('detail.reviewRate', { pct: tcdbReviewPct }) }}
                </span>
                <span
                  v-if="tcdbAiContent"
                  class="px-3 py-1.5 text-sm transition-colors font-mono border"
                  :class="T.reviewBadge"
                  :title="t('detail.aiDisclosedTooltip')"
                >
                  {{ t('detail.aiDisclosed') }}
                </span>
              </div>
            </div>

            <!-- Right Pane: Compact De-boxed Quota, Action Console (w/ Idle 2-Line Price Strip), Specs -->
            <div class="w-[37%] p-6 lg:p-7 flex flex-col gap-5 overflow-y-auto custom-scrollbar transition-colors" :class="T.consoleBg">
              <div class="flex flex-col gap-5">
                <!-- Lightweight Quota / Login Bar -->
                <div
                  v-if="authStore.isLoggedIn"
                  class="flex items-center justify-between transition-colors"
                  :class="[T.quotaRow, (safeRemaining <= 0 && safeExtraRemaining <= 0) ? T.quotaDangerBorder : '']"
                >
                  <div class="flex items-center gap-2.5 text-sm font-medium" :class="T.mutedText">
                    <svg width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24" :class="quotaColorClass">
                      <path stroke-linecap="round" stroke-linejoin="round" d="M13 10V3L4 14h7v7l9-11h-7z" />
                    </svg>
                    <span>{{ t('detail.dailyQuota') }}</span>
                  </div>
                  <div class="text-base font-mono font-bold" :class="quotaColorClass">
                    <template v-if="quotaLoaded">
                      {{ safeRemaining }}/{{ safeLimit }}
                      <span v-if="safeExtraRemaining > 0" :class="T.extraQuotaText">+{{ safeExtraRemaining }}</span>
                    </template>
                    <template v-else>—/—</template>
                  </div>
                </div>

                <div v-else class="flex items-center justify-between p-4 border" :class="T.alertInfo">
                  <span class="text-sm font-medium">{{ t('detail.loginToDownload') }}</span>
                  <button @click="showLoginToast" class="text-sm font-bold hover:underline cursor-pointer" :class="T.accentText">{{ t('detail.goLogin') }}</button>
                </div>

                <!-- 4-State Action Console (Compact, Unobstructed on Deploy/Error) -->
                <div class="flex flex-col justify-center">
                  <!-- 1. Deploying -->
                  <div v-if="deployState === 'deploying'" class="p-5 flex flex-col gap-4 animate-fade-in border" :class="T.stateDeploying">
                    <div class="flex items-center justify-between">
                      <div class="flex items-center gap-2.5">
                        <span class="w-3 h-3 rounded-full animate-ping" :class="T.accentBar"></span>
                        <span class="text-sm font-mono font-bold tracking-wider uppercase" :class="T.accentText">{{ t('detail.processing') }}</span>
                      </div>
                      <span class="text-sm font-mono font-bold" :class="T.strongText">{{ localProgressPercent }}%</span>
                    </div>

                    <div class="h-2 w-full rounded-full overflow-hidden" :class="T.progressTrack">
                      <div class="h-full transition-all duration-300" :class="T.progressFill" :style="{ width: `${localProgressPercent}%` }"></div>
                    </div>

                    <div class="text-sm leading-relaxed min-h-[38px]" :class="T.bodyText">
                      {{ currentStatusText || t('detail.syncingRepo') }}
                    </div>

                    <div class="text-[13px] font-mono flex items-center justify-between border-t pt-3" :class="T.dividerBorder">
                      <span :class="T.mutedText">APPID: {{ effectiveAppId }}</span>
                      <span class="font-bold" :class="T.warnText">{{ t('detail.doNotInterrupt') }}</span>
                    </div>
                  </div>

                  <!-- 2. Success -->
                  <div v-else-if="deployState === 'success'" class="p-5 flex flex-col gap-4 animate-fade-in border" :class="T.stateSuccess">
                    <div class="flex items-center gap-2.5 font-bold text-base" :class="T.successText">
                      <svg width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.5" viewBox="0 0 24 24">
                        <path stroke-linecap="round" stroke-linejoin="round" d="M5 13l4 4L19 7" />
                      </svg>
                      <span>{{ t('detail.terminalDone') }}</span>
                    </div>

                    <div v-if="needRestartSteam" class="p-3.5 border border-l-4 flex items-start gap-3" :class="T.alertWarn">
                      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" class="shrink-0 mt-0.5">
                        <path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" />
                        <line x1="12" y1="9" x2="12" y2="13" />
                        <line x1="12" y1="17" x2="12.01" y2="17" />
                      </svg>
                      <div class="flex flex-col gap-1">
                        <span class="text-sm font-bold">{{ t('detail.restartSteamTitle') || '请退出并重启 Steam 客户端' }}</span>
                        <span class="text-sm leading-relaxed">{{ t('detail.stRestartSteamHint') }}</span>
                      </div>
                    </div>

                    <div class="p-4 border space-y-2" :class="T.consoleCard">
                      <div class="text-sm font-semibold flex items-center gap-2" :class="T.strongText">
                        <span>💡</span>
                        <span>{{ displayGuideTitle }}</span>
                      </div>
                      <ol class="text-sm space-y-1.5 pl-5 list-decimal leading-relaxed m-0" :class="T.mutedText">
                        <li v-for="(step, idx) in displayGuideSteps" :key="idx">{{ step }}</li>
                      </ol>
                    </div>

                    <button @click="close" class="w-full h-[50px] font-bold text-base transition-all cursor-pointer" :class="T.successBtn">
                      {{ t('detail.finishClose') }}
                    </button>
                  </div>

                  <!-- 3. Error (Dynamic Out-of-Stock vs Client/Deploy Error Reporting) -->
                  <div v-else-if="deployState === 'error'" class="p-5 flex flex-col gap-4 animate-fade-in border" :class="T.stateError">
                    <div class="flex items-center gap-2 font-bold text-base" :class="T.dangerText">
                      <svg width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.5" viewBox="0 0 24 24">
                        <path stroke-linecap="round" stroke-linejoin="round" d="M6 18L18 6M6 6l12 12" />
                      </svg>
                      <span>{{ t('detail.terminalFailed') }}</span>
                    </div>

                    <div class="text-sm leading-relaxed p-4 border max-h-[160px] overflow-y-auto custom-scrollbar break-words space-y-2.5" :class="T.consoleCard">
                      <div :class="T.bodyText">{{ lastErrorLog || t('detail.errGenericMsg') }}</div>
                      <div
                        v-if="lastErrorHint"
                        class="pt-2 border-t flex items-start gap-2 text-[13px] leading-relaxed"
                        :class="[T.dividerBorder, T.mutedText]"
                      >
                        <span class="shrink-0">💡</span>
                        <span>{{ lastErrorHint }}</span>
                      </div>
                    </div>

                    <div class="flex gap-2.5">
                      <button
                        v-if="effectiveStockIssue"
                        @click="submitFeedbackReport('restock')"
                        :disabled="isSubmittingReport"
                        class="flex-1 py-3 px-3 font-bold text-sm transition-all cursor-pointer disabled:opacity-55"
                        :class="T.primaryBtn"
                      >
                        {{ isSubmittingReport ? t('detail.reportSubmitting') : restockButtonLabel }}
                      </button>
                      <button
                        @click="handleDeploy"
                        class="flex-1 py-3 px-3 font-bold text-sm transition-all border cursor-pointer"
                        :class="effectiveStockIssue ? T.secondaryBtn : T.dangerBtn"
                      >
                        {{ t('collection.retry') }}
                      </button>
                      <button
                        v-if="!effectiveStockIssue"
                        @click="submitFeedbackReport('bug')"
                        :disabled="isSubmittingReport"
                        class="flex-1 py-3 px-3 font-bold text-sm transition-all border cursor-pointer disabled:opacity-55"
                        :class="T.primaryBtn"
                      >
                        {{ isSubmittingReport ? t('detail.reportSubmitting') : t('detail.bugReportBtn') }}
                      </button>
                    </div>

                    <div class="flex items-center justify-between gap-2">
                      <button
                        v-if="effectiveStockIssue"
                        @click="submitFeedbackReport('bug')"
                        :disabled="isSubmittingReport"
                        class="text-sm font-medium hover:underline cursor-pointer"
                        :class="T.mutedText"
                      >
                        {{ t('detail.bugReportBtn') }}
                      </button>
                      <span v-else></span>
                      <button
                        @click="copyDiagnosticReport"
                        class="text-sm font-medium hover:underline cursor-pointer"
                        :class="T.mutedText"
                        :title="t('detail.copyDiagTitle')"
                      >
                        {{ t('detail.copyDiag') }}
                      </button>
                    </div>

                    <div v-if="latestReportReceipt" class="p-3.5 border text-sm flex items-center justify-between gap-2" :class="T.alertSuccess">
                      <span class="font-medium truncate">{{ t('detail.reportSuccess', { id: latestReportReceipt.id }) }}</span>
                      <button @click="goToFeedbackCenter" class="shrink-0 font-bold underline cursor-pointer">{{ t('detail.viewInFeedback') }}</button>
                    </div>
                  </div>

                  <!-- 4. Idle -->
                  <div v-else class="space-y-4">
                    <!-- Out-of-Stock / Restocking Interactive Report Button -->
                    <div v-if="isStockOutIdle" class="space-y-3">
                      <div class="p-3.5 border border-l-4 text-sm leading-relaxed" :class="stockRestockingFromProp ? T.alertWarn : T.alertMuted">
                        {{ stockRestockingFromProp ? t('detail.resRestocking') : t('detail.resNotListed') }}
                      </div>
                      <button
                        @click="submitFeedbackReport('restock')"
                        :disabled="isSubmittingReport"
                        class="w-full h-[52px] font-bold text-base tracking-wide transition-all cursor-pointer active:scale-[0.99] disabled:opacity-55"
                        :class="T.primaryBtn"
                      >
                        {{ isSubmittingReport ? t('detail.reportSubmitting') : restockButtonLabel }}
                      </button>
                      <p v-if="!authStore.isLoggedIn" class="text-sm text-center m-0" :class="T.mutedText">{{ t('detail.needLogin') }}</p>
                    </div>

                    <!-- Zero-Quota Dedicated Guidance Card (Direct Sponsor CTA, never red error) -->
                    <div v-else-if="isQuotaExhausted" class="p-4 border flex flex-col gap-3.5 animate-fade-in" :class="T.alertWarn">
                      <div class="space-y-1">
                        <div class="text-base font-bold">{{ t('detail.quotaDepletedTitle') }}</div>
                        <div class="text-sm leading-relaxed opacity-90">{{ t('detail.quotaDepletedDesc') }}</div>
                      </div>
                      <button
                        type="button"
                        @click="showSponsorModal = true"
                        class="w-full h-[48px] font-bold text-sm tracking-wide transition-all cursor-pointer hover:scale-[1.01] active:scale-[0.99]"
                        :class="T.primaryBtn"
                      >
                        {{ t('detail.goSponsorQuota') }}
                      </button>
                      <button
                        type="button"
                        @click="goToArcade"
                        class="text-xs font-medium text-center hover:underline cursor-pointer opacity-80 hover:opacity-100 transition-opacity"
                      >
                        {{ t('detail.quotaArcadeHint') }}
                      </button>
                    </div>

                    <!-- Normal Deploy / Fetch Link Button -->
                    <div v-else-if="displayMirrors.length === 0 && !isFetching">
                      <div v-if="quotaError" class="mb-3 p-3 text-center border text-sm font-bold" :class="T.alertDanger">
                        {{ quotaError }}
                      </div>
                      <button
                        @click="isProtocol ? handleDeploy() : fetchLinks()"
                        :disabled="isDeployBtnDisabled"
                        class="w-full h-[52px] disabled:cursor-not-allowed text-base tracking-wide transition-all hover:scale-[1.01] active:scale-[0.99] cursor-pointer"
                        :class="T.primaryBtn"
                      >
                        {{ deployBtnText }}
                      </button>
                      <p v-if="!authStore.isLoggedIn" class="text-sm text-center mt-3 mb-0" :class="T.mutedText">{{ t('detail.needLogin') }}</p>
                    </div>

                    <!-- Fetching Links Spinner -->
                    <div v-else-if="isFetching" class="py-8 flex flex-col items-center justify-center" :class="T.mutedText">
                      <div class="w-8 h-8 border-2 rounded-full animate-spin mb-3" :class="T.spinnerClass"></div>
                      <span class="text-sm font-mono">{{ t('detail.fetchingLinks') }}</span>
                    </div>

                    <!-- Mirrors List -->
                    <div v-else-if="displayMirrors.length > 0" class="space-y-2.5 max-h-[240px] overflow-y-auto custom-scrollbar pr-1">
                      <button
                        v-for="m in displayMirrors"
                        :key="m.id || m.url"
                        @click="triggerDownload(m)"
                        :disabled="isProcessingMirror(m.id || m.url)"
                        class="w-full text-left p-3.5 border transition-all flex items-center justify-between cursor-pointer"
                        :class="T.mirrorCard"
                      >
                        <div class="flex items-center gap-3 min-w-0">
                          <div class="w-8 h-8 shrink-0 flex items-center justify-center text-sm" :class="T.mirrorIcon">
                            <span v-if="isProcessingMirror(m.id || m.url)" class="animate-spin">⟳</span>
                            <span v-else>{{ m.type === 'cloud_drive' ? '☁' : '↓' }}</span>
                          </div>
                          <div class="min-w-0">
                            <div class="text-sm font-bold truncate" :class="T.strongText">{{ m.name || t('detail.mirrorDefaultName') }}</div>
                            <div class="text-[13px] font-mono" :class="T.mutedText">{{ m.type?.toUpperCase() || t('detail.mirrorDirect') }}</div>
                          </div>
                        </div>
                      </button>
                    </div>

                    <!-- Ticket Receipt in Idle (e.g., Restock report) -->
                    <div v-if="latestReportReceipt" class="p-3.5 border text-sm flex items-center justify-between gap-2" :class="T.alertSuccess">
                      <span class="font-medium truncate">{{ t('detail.reportSuccess', { id: latestReportReceipt.id }) }}</span>
                      <button @click="goToFeedbackCenter" class="shrink-0 font-bold underline cursor-pointer">{{ t('detail.viewInFeedback') }}</button>
                    </div>

                    <!-- Minimalist 2-Line Price & Low-Price Subscription (Only visible in Idle when available) -->
                    <div
                      v-if="isNumericAppId && (parsedMarket.hasPrice || watchMode !== 'off')"
                      class="mt-5 pt-4 border-t space-y-3"
                      :class="T.dividerBorder"
                    >
                      <div v-if="parsedMarket.hasPrice" class="flex items-center justify-between gap-3">
                        <div class="flex flex-wrap items-center gap-2 min-w-0" :title="priceTooltip">
                          <span class="text-sm" :class="T.mutedText">{{ t('detail.currentPrice') }}</span>
                          <span class="text-base font-mono font-bold" :class="T.strongText">{{ parsedMarket.currentPriceDisplay }}</span>
                          <span v-if="parsedMarket.isLowest" class="text-[13px] font-bold px-2 py-0.5 border" :class="T.lowestBadge">
                            {{ t('detail.hitHistoryLow') }}
                          </span>
                          <span v-else-if="parsedMarket.discountPct > 0" class="text-[13px] font-mono font-bold px-2 py-0.5 border" :class="T.badgeSuccess">
                            -{{ parsedMarket.discountPct }}%
                          </span>
                        </div>
                        <button
                          @click="openSteamStore"
                          class="shrink-0 text-sm font-semibold hover:underline cursor-pointer"
                          :class="T.accentText"
                        >
                          {{ t('detail.openSteamStore') }}
                        </button>
                      </div>

                      <button
                        v-if="(parsedMarket.hasPrice && !parsedMarket.isFree) || watchMode !== 'off'"
                        @click="cyclePriceWatch"
                        class="w-full py-2 px-3 text-sm font-semibold border flex items-center justify-center gap-2 transition-all cursor-pointer active:scale-[0.99]"
                        :class="watchBtnClass"
                      >
                        <svg width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24">
                          <path stroke-linecap="round" stroke-linejoin="round" d="M15 17h5l-1.405-1.405A2.032 2.032 0 0118 14.158V11a6.002 6.002 0 00-4-5.659V5a2 2 0 10-4 0v.341C7.67 6.165 6 8.388 6 11v3.159c0 .538-.214 1.055-.595 1.436L4 17h5m6 0v1a3 3 0 11-6 0v-1m6 0H9" />
                        </svg>
                        <span>{{ watchBtnLabel }}</span>
                      </button>
                    </div>
                  </div>
                </div>
              </div>

              <!-- Footer Asset Specs (Click AppID to copy, hide redundant steam_gate_ resource ID) -->
              <div class="mt-auto pt-4 border-t text-[13px] font-mono space-y-1.5 shrink-0" :class="T.dividerBorder">
                <div v-if="showResourceIdRow" class="flex justify-between gap-3">
                  <span :class="T.subtleText">{{ t('detail.resourceId') }}</span>
                  <span class="truncate" :class="T.mutedText">{{ resource.id }}</span>
                </div>
                <button
                  type="button"
                  @click="copyAppId"
                  class="w-full flex items-center justify-between gap-3 py-0.5 rounded transition-opacity hover:opacity-100 opacity-90 cursor-pointer text-left"
                  :title="t('detail.copyAppIdTitle')"
                >
                  <span :class="T.subtleText">{{ t('detail.appId') }}</span>
                  <span class="inline-flex items-center gap-1.5" :class="appIdCopied ? T.successText : T.mutedText">
                    <svg v-if="appIdCopied" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.5" viewBox="0 0 24 24">
                      <path stroke-linecap="round" stroke-linejoin="round" d="M5 13l4 4L19 7" />
                    </svg>
                    <span>{{ appIdCopied ? t('detail.copied') : effectiveAppId }}</span>
                  </span>
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </Transition>
  </Teleport>
  <SponsorModal :visible="showSponsorModal" @close="showSponsorModal = false" />
</template>

<script setup lang="ts">
import { ref, computed, watch, onMounted, onUnmounted } from 'vue'
import { tcToast } from '../utils/tcToast'
import { useAuthStore } from '../stores/authStore'
import { useSearchStore } from '../stores/searchStore'
import { useLibraryStore } from '../stores/libraryStore'
import { useTransmissionStore } from '../stores/transmissionStore'
import { useFeedbackStore } from '../stores/feedbackStore'
import { t, currentLang } from '../i18n'
import TitanImage from './TitanImage.vue'
import SponsorModal from './SponsorModal.vue'
import { useTheme } from '../composables/useTheme'

type ThemeKey = 'paper' | 'anime' | 'minimal' | 'titan'

interface ThemeSpec {
  backdrop: string
  shell: string
  topLine: string
  closeBtn: string
  closeBtnHover: string
  heroBg: string
  heroImgClass: string
  heroOverlay: string
  titleText: string
  voteBox: string
  voteUpHover: string
  voteDownHover: string
  voteUpDot: string
  voteDownDot: string
  voteCount: string
  dividerBg: string
  dividerBorder: string
  bodyBg: string
  consoleBg: string
  quotaRow: string
  lowestBadge: string
  consoleCard: string
  sectionHeading: string
  accentBar: string
  accentText: string
  strongText: string
  bodyText: string
  mutedText: string
  subtleText: string
  warnText: string
  successText: string
  dangerText: string
  extraQuotaText: string
  quotaDangerBorder: string
  badgeDanger: string
  badgeWarn: string
  badgeSuccess: string
  alertDanger: string
  alertWarn: string
  alertMuted: string
  alertInfo: string
  alertSuccess: string
  dotDanger: string
  dotWarn: string
  dotMuted: string
  cnBadgeActive: string
  cnBadgeNone: string
  reviewBadge: string
  watchIdle: string
  watchDiscount: string
  watchLowest: string
  primaryBtn: string
  secondaryBtn: string
  successBtn: string
  dangerBtn: string
  stateDeploying: string
  stateSuccess: string
  stateError: string
  progressTrack: string
  progressFill: string
  spinnerClass: string
  mirrorCard: string
  mirrorIcon: string
}

const THEME_PRESETS: Record<ThemeKey, ThemeSpec> = {
  paper: {
    backdrop: 'bg-[#353024]/30',
    shell: 'rounded-2xl bg-[#fffdf7] border border-[rgba(90,78,56,0.16)] shadow-[0_24px_60px_-14px_rgba(62,54,38,0.22)] text-[#353024]',
    topLine: 'bg-gradient-to-r from-transparent via-[#667b48]/45 to-transparent',
    closeBtn: 'bg-[#fffdf7]/95 border-[rgba(90,78,56,0.18)] text-[#353024]',
    closeBtnHover: 'hover:bg-[#f6ebd0] hover:text-[#352d1e] hover:border-[#d4b77b]',
    heroBg: 'bg-[#ece4d2]',
    heroImgClass: 'opacity-90',
    heroOverlay: 'bg-gradient-to-t from-[#fffdf7] via-[#fffdf7]/60 to-transparent',
    titleText: 'text-[#353024]',
    voteBox: 'bg-[#fffdf7]/95 border-[rgba(90,78,56,0.18)] rounded-xl shadow-sm',
    voteUpHover: 'hover:bg-[#eef4e8] active:scale-95',
    voteDownHover: 'hover:bg-[#fbefe9] active:scale-95',
    voteUpDot: 'bg-[#5c7d4c]',
    voteDownDot: 'bg-[#ba5243]',
    voteCount: 'text-[#353024]',
    dividerBg: 'bg-[rgba(90,78,56,0.16)]',
    dividerBorder: 'border-[rgba(90,78,56,0.13)]',
    bodyBg: 'bg-transparent',
    consoleBg: 'bg-[#f6f0e1]/58 border-l border-[rgba(90,78,56,0.13)]',
    quotaRow: 'pb-3.5 border-b border-[rgba(90,78,56,0.13)]',
    lowestBadge: 'bg-[#f2dfb4] border-[#d4b77b] text-[#7d5619] rounded',
    consoleCard: 'bg-[#fffdf7] border-[rgba(90,78,56,0.14)] rounded-xl shadow-sm',
    sectionHeading: 'text-[#353024]',
    accentBar: 'bg-[#667b48]',
    accentText: 'text-[#56693b]',
    strongText: 'text-[#353024]',
    bodyText: 'text-[#353024] selection:bg-[#f2dfb4]/75',
    mutedText: 'text-[#534b3d]',
    subtleText: 'text-[#6b6251]',
    warnText: 'text-[#7d5619]',
    successText: 'text-[#3f5b32]',
    dangerText: 'text-[#993e32]',
    extraQuotaText: 'text-[#a87628]',
    quotaDangerBorder: 'border-[#ba5243]/45',
    badgeDanger: 'text-[#993e32] bg-[#fbefe9] border-[#e3bcb3] rounded-lg',
    badgeWarn: 'text-[#9a4d1c] bg-[#fdf2e9] border-[#e6c2a3] rounded-lg',
    badgeSuccess: 'text-[#3f5b32] bg-[#eef4e8] border-[#c7d8b8] rounded',
    alertDanger: 'bg-[#fbefe9] border-[#e3bcb3] border-l-[#ba5243] text-[#7c342a] rounded-xl',
    alertWarn: 'bg-[#fbf3df] border-[#e4cca0] border-l-[#a87628] text-[#6b4814] rounded-xl',
    alertMuted: 'bg-[#f6f0e1] border-[rgba(90,78,56,0.16)] border-l-[#8c816d] text-[#534b3d] rounded-xl',
    alertInfo: 'bg-[#f2dfb4] border-[#d4b77b] text-[#352d1e] rounded-xl',
    alertSuccess: 'bg-[#eef4e8] border-[#c7d8b8] text-[#3f5b32] rounded-xl',
    dotDanger: 'bg-[#ba5243]',
    dotWarn: 'bg-[#a87628]',
    dotMuted: 'bg-[#8c816d]',
    cnBadgeActive: 'rounded-lg bg-[#f6f0e1] border-[rgba(90,78,56,0.16)] text-[#534b3d]',
    cnBadgeNone: 'rounded-lg bg-[#f6f0e1] border-[rgba(90,78,56,0.16)] text-[#534b3d]',
    reviewBadge: 'rounded-lg bg-[#f6f0e1] border-[rgba(90,78,56,0.16)] text-[#534b3d]',
    watchIdle: 'bg-[#fffdf7] border-[rgba(90,78,56,0.18)] text-[#534b3d] hover:border-[#667b48]/60 hover:text-[#353024] rounded-xl',
    watchDiscount: 'bg-[#eef4e8] border-[#667b48]/50 text-[#3f5b32] rounded-xl',
    watchLowest: 'bg-[#f2dfb4] border-[#c79e52] text-[#7d5619] rounded-xl',
    primaryBtn: 'bg-[#667b48] hover:bg-[#56693b] text-[#fffdf7] shadow-[0_6px_16px_rgba(102,123,72,0.22)] rounded-xl font-semibold disabled:opacity-65 disabled:bg-[#e5decb] disabled:text-[#534b3d]',
    secondaryBtn: 'bg-[#fffdf7] hover:bg-[#f6ebd0] text-[#353024] border-[rgba(90,78,56,0.18)] rounded-xl font-semibold',
    successBtn: 'bg-[#5c7d4c] hover:bg-[#4d6a3f] text-[#fffdf7] rounded-xl shadow-sm font-semibold',
    dangerBtn: 'bg-[#ba5243] hover:bg-[#a34235] text-[#fffdf7] border-[#ba5243] rounded-xl font-semibold',
    stateDeploying: 'bg-[#eef4e8]/95 border-[#c7d8b8] rounded-xl',
    stateSuccess: 'bg-[#eef4e8] border-[#c7d8b8] rounded-xl',
    stateError: 'bg-[#fbefe9] border-[#e3bcb3] rounded-xl',
    progressTrack: 'bg-[#dbe6d2]',
    progressFill: 'bg-[#667b48]',
    spinnerClass: 'border-[#d4b77b]/60 border-t-[#667b48]',
    mirrorCard: 'bg-[#fffdf7] hover:bg-[#f6ebd0]/85 border-[rgba(90,78,56,0.14)] hover:border-[#d4b77b] rounded-xl',
    mirrorIcon: 'bg-[#f2dfb4] text-[#352d1e] rounded-lg'
  },
  anime: {
    backdrop: 'bg-[#2b1d2e]/35',
    shell: 'rounded-[28px] bg-white/95 border-2 border-[#ffc2d9] shadow-[0_24px_64px_rgba(255,133,179,0.24),inset_0_2px_0_rgba(255,255,255,0.95)] text-[#341b2b]',
    topLine: 'bg-gradient-to-r from-transparent via-[#ff85b3]/75 to-transparent',
    closeBtn: 'bg-white/95 border-[#ff9ec7] text-[#341b2b]',
    closeBtnHover: 'hover:bg-[#fff0f6] hover:text-[#d63b7c]',
    heroBg: 'bg-[#fff0f6]',
    heroImgClass: 'opacity-90',
    heroOverlay: 'bg-gradient-to-t from-white via-white/60 to-transparent',
    titleText: 'text-[#341b2b]',
    voteBox: 'bg-white/95 border-[#ffc2d9] rounded-full shadow-sm',
    voteUpHover: 'hover:bg-[#fff0f6] active:scale-95',
    voteDownHover: 'hover:bg-rose-50 active:scale-95',
    voteUpDot: 'bg-[#ff85b3] shadow-[0_0_8px_#ff85b3]',
    voteDownDot: 'bg-rose-400',
    voteCount: 'text-[#341b2b]',
    dividerBg: 'bg-[#ffd6e7]',
    dividerBorder: 'border-[#ffe3ef]',
    bodyBg: 'bg-transparent',
    consoleBg: 'bg-[#fff7fa]/62 border-l border-[#ffd6e7]',
    quotaRow: 'p-3.5 border rounded-2xl bg-white border-[#ffd6e7] shadow-sm',
    lowestBadge: 'bg-[#ffe0ed] border-[#ff94c2] text-[#c22566] rounded-full',
    consoleCard: 'bg-white border-[#ffc2d9] rounded-2xl shadow-sm',
    sectionHeading: 'text-[#341b2b]',
    accentBar: 'bg-[#ff85b3]',
    accentText: 'text-[#d63b7c]',
    strongText: 'text-[#341b2b]',
    bodyText: 'text-[#3c324b] selection:bg-pink-100',
    mutedText: 'text-[#5b3e52]',
    subtleText: 'text-[#755469]',
    warnText: 'text-amber-700',
    successText: 'text-emerald-700',
    dangerText: 'text-rose-600',
    extraQuotaText: 'text-amber-600',
    quotaDangerBorder: 'border-rose-300 bg-rose-50',
    badgeDanger: 'text-rose-600 bg-rose-50 border-rose-200 rounded-full',
    badgeWarn: 'text-orange-600 bg-orange-50 border-orange-200 rounded-full',
    badgeSuccess: 'text-emerald-700 bg-emerald-50 border-emerald-200 rounded-full',
    alertDanger: 'bg-rose-50 border-rose-200 border-l-rose-400 text-rose-800 rounded-2xl',
    alertWarn: 'bg-amber-50 border-amber-200 border-l-amber-400 text-amber-900 rounded-2xl',
    alertMuted: 'bg-[#fdf0f6] border-[#ffc2d9] border-l-[#ff85b3] text-[#5b3e52] rounded-2xl',
    alertInfo: 'bg-sky-50 border-sky-200 text-sky-900 rounded-2xl',
    alertSuccess: 'bg-emerald-50 border-emerald-200 text-emerald-800 rounded-2xl',
    dotDanger: 'bg-rose-500',
    dotWarn: 'bg-amber-500',
    dotMuted: 'bg-[#b38ea4]',
    cnBadgeActive: 'rounded-full bg-[#f8f5ff] border-[#e2d4f0] text-[#3c324b]',
    cnBadgeNone: 'rounded-full bg-[#f8f5ff] border-[#e2d4f0] text-[#3c324b]',
    reviewBadge: 'rounded-full bg-[#f8f5ff] border-[#e2d4f0] text-[#3c324b]',
    watchIdle: 'bg-white border-[#ffd6e7] text-[#5b3e52] hover:border-[#ff85b3] hover:text-[#d63b7c] rounded-full',
    watchDiscount: 'bg-[#fff0f6] border-[#ff85b3] text-[#d63b7c] rounded-full',
    watchLowest: 'bg-gradient-to-r from-[#ff7eb3] to-[#ff94c2] border-[#ff7eb3] text-white rounded-full',
    primaryBtn: 'rounded-full bg-gradient-to-r from-[#ff7eb3] via-[#ff94c2] to-[#ffb1d2] text-white font-bold border border-white/90 shadow-[0_8px_22px_rgba(255,126,179,0.34),inset_0_1.5px_1px_rgba(255,255,255,0.72)] hover:brightness-105 disabled:opacity-60 disabled:from-slate-200 disabled:to-slate-300 disabled:text-[#475569]',
    secondaryBtn: 'rounded-full bg-white hover:bg-[#fff0f6] text-[#341b2b] border-[#ffc2d9] font-bold',
    successBtn: 'rounded-full bg-gradient-to-r from-emerald-400 to-teal-400 text-white shadow-md hover:brightness-105',
    dangerBtn: 'rounded-full bg-rose-500 text-white hover:bg-rose-600 border-rose-500',
    stateDeploying: 'bg-[#fff0f6] border-[#ffc2d9] rounded-2xl',
    stateSuccess: 'bg-emerald-50 border-emerald-200 rounded-2xl',
    stateError: 'bg-rose-50 border-rose-200 rounded-2xl',
    progressTrack: 'bg-pink-100',
    progressFill: 'bg-gradient-to-r from-[#ff7eb3] to-[#ffb1d2]',
    spinnerClass: 'border-pink-200 border-t-[#ff85b3]',
    mirrorCard: 'rounded-2xl bg-white hover:bg-[#fff0f6] border-[#ffd6e7] hover:border-[#ffa6ca]',
    mirrorIcon: 'rounded-xl bg-[#fff0f6] text-[#d63b7c]'
  },
  minimal: {
    backdrop: 'bg-[#04060b]/82',
    shell: 'rounded-3xl bg-[#090e1a]/94 border border-white/20 shadow-[0_28px_72px_rgba(0,0,0,0.78),inset_0_1px_0.5px_rgba(255,255,255,0.32)] text-[#f1f5f9]',
    topLine: 'bg-gradient-to-r from-transparent via-[#bae6fd]/70 to-transparent',
    closeBtn: 'bg-[#090e1a]/75 border-white/20 text-[#e2e8f0]',
    closeBtnHover: 'hover:bg-white/15 hover:text-white',
    heroBg: 'bg-[#070b14]',
    heroImgClass: 'opacity-85',
    heroOverlay: 'bg-gradient-to-t from-[#090e1a] via-[#090e1a]/55 to-transparent',
    titleText: 'text-white drop-shadow-md',
    voteBox: 'bg-[#090e1a]/92 border-white/20 rounded-xl',
    voteUpHover: 'hover:bg-white/12 active:scale-95',
    voteDownHover: 'hover:bg-rose-500/20 active:scale-95',
    voteUpDot: 'bg-[#bae6fd]',
    voteDownDot: 'bg-rose-400',
    voteCount: 'text-white',
    dividerBg: 'bg-white/15',
    dividerBorder: 'border-white/12',
    bodyBg: 'bg-transparent',
    consoleBg: 'bg-[#090e1a]/38 border-l border-white/12',
    quotaRow: 'pb-3.5 border-b border-white/12',
    lowestBadge: 'bg-[#bae6fd]/20 border-[#bae6fd]/50 text-[#e0f2fe] rounded-md',
    consoleCard: 'bg-white/[0.05] border-white/14 rounded-2xl',
    sectionHeading: 'text-white',
    accentBar: 'bg-[#bae6fd]',
    accentText: 'text-[#bae6fd]',
    strongText: 'text-white',
    bodyText: 'text-[#f1f5f9] selection:bg-[#bae6fd]/25',
    mutedText: 'text-[#d2deee]',
    subtleText: 'text-[#b8c7dc]',
    warnText: 'text-amber-300',
    successText: 'text-emerald-300',
    dangerText: 'text-rose-300',
    extraQuotaText: 'text-amber-300',
    quotaDangerBorder: 'border-rose-400/50',
    badgeDanger: 'text-rose-200 bg-rose-500/20 border-rose-400/40 rounded-lg',
    badgeWarn: 'text-amber-200 bg-amber-500/20 border-amber-400/40 rounded-lg',
    badgeSuccess: 'text-emerald-200 bg-emerald-500/20 border-emerald-400/40 rounded-md',
    alertDanger: 'bg-rose-500/12 border-rose-400/35 border-l-rose-400 text-[#ffe4e6] rounded-2xl',
    alertWarn: 'bg-amber-500/12 border-amber-400/35 border-l-amber-300 text-[#fef3c7] rounded-2xl',
    alertMuted: 'bg-white/[0.06] border-white/16 border-l-[#bae6fd] text-[#e2e8f0] rounded-2xl',
    alertInfo: 'bg-[#bae6fd]/12 border-[#bae6fd]/30 text-[#e0f2fe] rounded-2xl',
    alertSuccess: 'bg-emerald-500/14 border-emerald-400/35 text-[#d1fae5] rounded-2xl',
    dotDanger: 'bg-rose-400',
    dotWarn: 'bg-amber-300',
    dotMuted: 'bg-[#bae6fd]',
    cnBadgeActive: 'rounded-lg bg-white/[0.06] border-white/15 text-[#d2deee]',
    cnBadgeNone: 'rounded-lg bg-white/[0.06] border-white/15 text-[#d2deee]',
    reviewBadge: 'rounded-lg bg-white/[0.06] border-white/15 text-[#d2deee]',
    watchIdle: 'bg-white/[0.06] border-white/18 text-[#f1f5f9] hover:border-[#bae6fd]/55 hover:text-white rounded-xl',
    watchDiscount: 'bg-[#bae6fd]/18 border-[#bae6fd]/55 text-[#e0f2fe] rounded-xl',
    watchLowest: 'bg-white text-[#050811] border-white rounded-xl',
    primaryBtn: 'rounded-full bg-gradient-to-r from-white to-[#c8e6ff] text-[#050811] font-bold border border-white/80 shadow-[0_8px_24px_rgba(186,230,253,0.22)] hover:brightness-105 disabled:opacity-45 disabled:bg-white/15 disabled:from-white/15 disabled:to-white/15 disabled:text-[#d2deee] disabled:border-white/15',
    secondaryBtn: 'rounded-full bg-white/[0.08] hover:bg-white/15 text-white border-white/18 font-semibold',
    successBtn: 'rounded-full bg-gradient-to-r from-white to-[#c8e6ff] text-[#050811] font-bold hover:brightness-105',
    dangerBtn: 'rounded-full bg-rose-500/25 hover:bg-rose-500/35 text-rose-100 border-rose-400/45 font-semibold',
    stateDeploying: 'bg-white/[0.05] border-[#bae6fd]/35 rounded-2xl',
    stateSuccess: 'bg-emerald-500/[0.10] border-emerald-400/35 rounded-2xl',
    stateError: 'bg-rose-500/[0.10] border-rose-400/35 rounded-2xl',
    progressTrack: 'bg-white/15',
    progressFill: 'bg-gradient-to-r from-[#bae6fd] to-white',
    spinnerClass: 'border-white/25 border-t-[#bae6fd]',
    mirrorCard: 'rounded-2xl bg-white/[0.05] hover:bg-white/[0.09] border-white/15 hover:border-[#bae6fd]/50',
    mirrorIcon: 'rounded-xl bg-white/[0.10] text-[#e0f2fe]'
  },
  titan: {
    backdrop: 'bg-black/80',
    shell: 'rounded-xl bg-[#0a0b10]/96 border border-white/12 shadow-[0_18px_54px_rgba(0,0,0,0.85)] text-white',
    topLine: 'bg-gradient-to-r from-transparent via-[#00f3ff]/50 to-transparent',
    closeBtn: 'bg-black/65 border-white/15 text-[#e2e8f0]',
    closeBtnHover: 'hover:bg-white/12 hover:text-white',
    heroBg: 'bg-[#05060a]',
    heroImgClass: 'opacity-85',
    heroOverlay: 'bg-gradient-to-t from-[#0a0b10] via-[#0a0b10]/50 to-transparent',
    titleText: 'text-white drop-shadow-md',
    voteBox: 'bg-[#0a0b10]/92 border-white/15 rounded-md',
    voteUpHover: 'hover:bg-[#00f3ff]/15 active:scale-95',
    voteDownHover: 'hover:bg-rose-500/15 active:scale-95',
    voteUpDot: 'bg-[#00f3ff] shadow-[0_0_8px_#00f3ff]',
    voteDownDot: 'bg-rose-400',
    voteCount: 'text-white',
    dividerBg: 'bg-white/15',
    dividerBorder: 'border-white/10',
    bodyBg: 'bg-transparent',
    consoleBg: 'bg-[#0a0b10]/45 border-l border-white/10',
    quotaRow: 'pb-3.5 border-b border-white/10',
    lowestBadge: 'bg-emerald-500/20 border-emerald-400/45 text-emerald-200 rounded',
    consoleCard: 'bg-white/[0.04] border-white/12 rounded-lg',
    sectionHeading: 'text-white',
    accentBar: 'bg-[#00f3ff]',
    accentText: 'text-[#00f3ff]',
    strongText: 'text-white',
    bodyText: 'text-[#edf2f7] selection:bg-[#00f3ff]/25',
    mutedText: 'text-[#cbd5e1]',
    subtleText: 'text-[#b4c2d4]',
    warnText: 'text-amber-300',
    successText: 'text-emerald-300',
    dangerText: 'text-rose-300',
    extraQuotaText: 'text-amber-300',
    quotaDangerBorder: 'border-rose-500/45',
    badgeDanger: 'text-rose-300 bg-rose-500/15 border-rose-500/35 rounded',
    badgeWarn: 'text-amber-200 bg-amber-500/15 border-amber-400/35 rounded',
    badgeSuccess: 'text-emerald-200 bg-emerald-500/15 border-emerald-400/35 rounded',
    alertDanger: 'bg-rose-500/12 border-rose-500/30 border-l-rose-400 text-[#ffe4e6] rounded-lg',
    alertWarn: 'bg-amber-500/12 border-amber-500/30 border-l-amber-400 text-[#fef3c7] rounded-lg',
    alertMuted: 'bg-white/[0.05] border-white/14 border-l-[#00f3ff] text-[#e2e8f0] rounded-lg',
    alertInfo: 'bg-[#00f3ff]/12 border-[#00f3ff]/30 text-[#cffafe] rounded-lg',
    alertSuccess: 'bg-emerald-500/12 border-emerald-500/35 text-[#d1fae5] rounded-lg',
    dotDanger: 'bg-rose-400',
    dotWarn: 'bg-amber-400',
    dotMuted: 'bg-[#00f3ff]',
    cnBadgeActive: 'rounded bg-white/[0.05] border-white/12 text-[#cbd5e1]',
    cnBadgeNone: 'rounded bg-white/[0.05] border-white/12 text-[#cbd5e1]',
    reviewBadge: 'rounded bg-white/[0.05] border-white/12 text-[#cbd5e1]',
    watchIdle: 'bg-white/[0.05] border-white/14 text-[#edf2f7] hover:border-[#00f3ff]/50 hover:text-white rounded-lg',
    watchDiscount: 'bg-[#00f3ff]/14 border-[#00f3ff]/45 text-[#00f3ff] rounded-lg',
    watchLowest: 'bg-emerald-500/16 border-emerald-400/45 text-emerald-200 rounded-lg',
    primaryBtn: 'rounded-lg bg-[#00f3ff] hover:bg-[#33f6ff] text-[#05070a] font-black shadow-[0_0_24px_rgba(0,243,255,0.2)] hover:shadow-[0_0_32px_rgba(0,243,255,0.35)] disabled:bg-zinc-800 disabled:text-[#cbd5e1] disabled:border disabled:border-zinc-600',
    secondaryBtn: 'rounded-lg bg-white/10 hover:bg-white/20 text-white border-white/15 font-bold',
    successBtn: 'rounded-lg bg-emerald-500 hover:bg-emerald-400 text-black font-bold shadow-[0_0_16px_rgba(16,185,129,0.25)]',
    dangerBtn: 'rounded-lg bg-rose-500/20 hover:bg-rose-500/30 text-rose-100 border-rose-500/45 font-bold',
    stateDeploying: 'bg-[#00f3ff]/[0.04] border-[#00f3ff]/35 rounded-lg',
    stateSuccess: 'bg-emerald-500/[0.06] border-emerald-500/35 rounded-lg',
    stateError: 'bg-rose-500/[0.06] border-rose-500/35 rounded-lg',
    progressTrack: 'bg-white/12',
    progressFill: 'bg-[#00f3ff] shadow-[0_0_10px_#00f3ff]',
    spinnerClass: 'border-zinc-700 border-t-[#00f3ff]',
    mirrorCard: 'rounded-lg bg-white/[0.04] hover:bg-white/[0.08] border-white/10 hover:border-[#00f3ff]/45',
    mirrorIcon: 'rounded bg-black/50 text-[#00f3ff]'
  }
}

const { currentTheme } = useTheme()
const T = computed<ThemeSpec>(() => {
  const key = currentTheme.value as ThemeKey
  return THEME_PRESETS[key] || THEME_PRESETS.titan
})

const fullBleedScrimStyle = computed(() => {
  if (currentTheme.value === 'paper') {
    return { background: 'linear-gradient(180deg, rgba(255,253,247,0.26) 0px, rgba(255,253,247,0.74) 128px, rgba(255,253,247,0.92) 208px, rgba(255,253,247,0.96) 100%)' }
  }
  if (currentTheme.value === 'anime') {
    return { background: 'linear-gradient(180deg, rgba(255,255,255,0.24) 0px, rgba(255,255,255,0.72) 128px, rgba(255,255,255,0.91) 208px, rgba(255,255,255,0.95) 100%)' }
  }
  if (currentTheme.value === 'minimal') {
    return { background: 'linear-gradient(180deg, rgba(9,14,26,0.26) 0px, rgba(9,14,26,0.58) 128px, rgba(9,14,26,0.90) 208px, rgba(9,14,26,0.94) 100%)' }
  }
  return { background: 'linear-gradient(180deg, rgba(10,11,16,0.28) 0px, rgba(10,11,16,0.62) 128px, rgba(10,11,16,0.91) 208px, rgba(10,11,16,0.95) 100%)' }
})

const authStore = useAuthStore()
const searchStore = useSearchStore()
const libraryStore = useLibraryStore()
const transmissionStore = useTransmissionStore()
const feedbackStore = useFeedbackStore()

const isVipUser = computed(() => !!authStore.isVip && (authStore.user?.vipLevel ?? 0) > 0)
const showSponsorModal = ref(false)

const props = defineProps<{
  visible: boolean
  gameId: string
  appId?: string
  cover?: string
  title?: string
  tags?: string[]
  rating?: number
  description?: string
  isInstalled?: boolean
  isInLibrary?: boolean
  isDownloading?: boolean
  isInstalling?: boolean
  progress?: number
  statusText?: string
  downloadText?: string
  installPath?: string
  idShort?: string
  type?: string
  stock?: string
  cnSupport?: number
  reviewPct?: number
  fromSearch?: boolean
  votes?: { up: number; down: number }
  notice?: { text: string; level?: string } | string
}>()

const emit = defineEmits(['close'])

const handleEscKey = (e: KeyboardEvent) => {
  if (e.key === 'Escape' && isOpen.value) {
    if (showSponsorModal.value) return // 赞助弹窗优先响应 ESC
    if (deployState.value === 'deploying') return // 部署中拦截 ESC
    e.preventDefault()
    close()
  }
}

const handleBackdropClick = () => {
  if (deployState.value === 'deploying') return // 部署中拦截遮罩点击
  close()
}

let unsubProtocolLog: (() => void) | null = null

const safeGameId = computed(() => props.gameId || '')
const effectiveAppId = computed(() => {
  const candidates = [
    props.appId,
    safeGameId.value
  ]
  for (const c of candidates) {
    if (!c) continue
    const clean = String(c).replace(/^(steam_gate_|titan_protocol_|game_|patch_)/, '').trim()
    const m = clean.match(/(\d{3,10})/)
    if (m) return m[1]
  }
  const cleanFallback = String(props.appId || safeGameId.value).replace(/^(steam_gate_|titan_protocol_)/, '').trim()
  const mFallback = cleanFallback.match(/(\d+)/)
  return mFallback ? mFallback[1] : cleanFallback
})
const isNumericAppId = computed(() => /^\d+$/.test(effectiveAppId.value))
const showResourceIdRow = computed(() => !!resource.value.id && resource.value.id !== `steam_gate_${effectiveAppId.value}`)
const appIdCopied = ref(false)
let appIdCopyTimer: ReturnType<typeof setTimeout> | null = null

async function copyAppId() {
  const val = effectiveAppId.value
  if (!val) return
  try {
    if (navigator?.clipboard?.writeText) {
      await navigator.clipboard.writeText(val)
      appIdCopied.value = true
      if (appIdCopyTimer) clearTimeout(appIdCopyTimer)
      appIdCopyTimer = setTimeout(() => { appIdCopied.value = false }, 1500)
      showToast(t('hints.copySuccess'), 'success')
    } else {
      throw new Error('Clipboard API unavailable')
    }
  } catch {
    showToast(t('hints.copyFail'), 'warning')
  }
}

function goToArcade() {
  if (deployState.value === 'deploying') return
  emit('close')
  window.dispatchEvent(new CustomEvent('titan-navigate', { detail: { view: 'hajimi_beat' } }))
}
const isProtocol = computed(() => props.type === 'titan_protocol')
const radarStatus = computed(() => searchStore.checkRadarStatus(effectiveAppId.value))
const hasTrainer = computed(() => searchStore.hasTrainer(effectiveAppId.value))

const isOpen = computed(() => props.visible)
const resource = computed(() => {
  let desc = props.description || ''
  if (safeGameId.value.startsWith('steam_gate_') && !desc) {
    desc = t('detail.steamProtocolDesc', { appId: effectiveAppId.value })
  }
  return {
    id: safeGameId.value,
    type: props.type || 'unknown',
    basic: { title: props.title || t('detail.unnamed'), desc: desc, tags: props.tags || [] },
    meta: { description: desc, target_id: effectiveAppId.value }
  }
})

const coverUrl = computed(() => props.cover || '')

// 动态通知
const displayNotice = computed(() => {
  if (typeof props.notice === 'string' && props.notice.trim()) return props.notice.trim()
  if (props.notice && typeof props.notice === 'object' && props.notice.text) return props.notice.text.trim()
  return ''
})

// 社区投票
const upVotes = ref(props.votes?.up ?? 0)
const downVotes = ref(props.votes?.down ?? 0)
const hasVoted = ref(false)

const checkVotedStatus = () => {
  if (!effectiveAppId.value) return
  hasVoted.value = !!localStorage.getItem(`tc_voted_${effectiveAppId.value}`)
}

// TCDB 行情与元数据
const regionCountry = computed(() => (currentLang.value === 'zh-TW' ? 'TW' : currentLang.value === 'en-US' ? 'US' : 'CN'))
const tcdbCnSupport = ref<number | null>(typeof props.cnSupport === 'number' ? props.cnSupport : null)
const tcdbReviewPct = ref<number | null>(typeof props.reviewPct === 'number' ? props.reviewPct : null)
const tcdbAiContent = ref(false)
const tcdbMarketRaw = ref<{
  priceCur: string
  priceOrig: string
  priceLow: string
  discountPct: number | null
  isLowest: boolean | null
}>({
  priceCur: '',
  priceOrig: '',
  priceLow: '',
  discountPct: null,
  isLowest: null
})

const cnSupportLabel = computed(() => {
  if (tcdbCnSupport.value === null) return ''
  if (tcdbCnSupport.value === 3) return t('detail.langCnBoth')
  if (tcdbCnSupport.value === 1) return t('detail.langCnSimp')
  if (tcdbCnSupport.value === 2) return t('detail.langCnTrad')
  return t('detail.langCnNone')
})

function extractPriceNumber(text: string): number | null {
  const m = text.match(/([0-9]+(?:\.[0-9]+)?)/)
  if (!m) return null
  const val = Number(m[1])
  return Number.isFinite(val) ? val : null
}

const parsedMarket = computed(() => {
  const rawCur = (tcdbMarketRaw.value.priceCur || '').trim()
  const rawLow = (tcdbMarketRaw.value.priceLow || '').trim()

  let hasPrice = false
  let isFree = false
  let currentPriceDisplay = '—'
  let discountPct = typeof tcdbMarketRaw.value.discountPct === 'number' ? tcdbMarketRaw.value.discountPct : 0
  let originalPrice = tcdbMarketRaw.value.priceOrig.trim()

  if (rawCur && !rawCur.includes('暂无')) {
    if (rawCur === 'FREE' || rawCur.includes('免费') || /free/i.test(rawCur)) {
      hasPrice = true
      isFree = true
      currentPriceDisplay = t('detail.freeToPlay')
      discountPct = 0
    } else {
      hasPrice = true
      const discMatch = rawCur.match(/-(\d+)%/)
      if (!discountPct && discMatch) discountPct = Number(discMatch[1])
      const origMatch = rawCur.match(/-\d+%\s*·\s*(?:原价\s*)?([^\s)]+)/) || rawCur.match(/原价\s*([^\s)]+)/)
      if (!originalPrice && origMatch) originalPrice = origMatch[1]
      const priceHead = rawCur.split('(')[0].trim()
      currentPriceDisplay = priceHead || rawCur
    }
  }

  let hasLow = false
  let lowPriceDisplay = '—'
  let lowMeta = ''
  if (rawLow && !rawLow.includes('暂无')) {
    hasLow = true
    const parenIdx = rawLow.indexOf('(')
    if (parenIdx > -1) {
      lowPriceDisplay = rawLow.slice(0, parenIdx).trim() || rawLow
      lowMeta = rawLow.slice(parenIdx + 1).replace(/\)\s*$/, '').trim()
    } else {
      lowPriceDisplay = rawLow
    }
  }

  const curNum = extractPriceNumber(currentPriceDisplay)
  const lowNum = extractPriceNumber(lowPriceDisplay)
  const isLowest = typeof tcdbMarketRaw.value.isLowest === 'boolean'
    ? tcdbMarketRaw.value.isLowest
    : (hasPrice && !isFree && curNum !== null && lowNum !== null && curNum <= lowNum && discountPct > 0)

  return {
    rawPriceCur: rawCur,
    rawPriceLow: rawLow,
    hasPrice,
    isFree,
    currentPriceDisplay,
    discountPct,
    originalPrice,
    hasLow,
    lowPriceDisplay,
    lowMeta,
    isLowest
  }
})

const priceTooltip = computed(() => {
  const parts: string[] = []
  if (parsedMarket.value.originalPrice) {
    parts.push(`${t('detail.originalPrice')} ${parsedMarket.value.originalPrice}`)
  }
  if (parsedMarket.value.hasLow) {
    const lowDetail = parsedMarket.value.lowMeta
      ? `${parsedMarket.value.lowPriceDisplay} (${parsedMarket.value.lowMeta})`
      : parsedMarket.value.lowPriceDisplay
    parts.push(`${t('detail.historyLow')}：${lowDetail}`)
  }
  return parts.join(' · ')
})

// Price Watch subscription
const watchMode = computed<'off' | 'discount' | 'lowest'>(() => {
  if (!effectiveAppId.value) return 'off'
  return feedbackStore.getPriceWatch(effectiveAppId.value)?.mode || 'off'
})

const watchBtnLabel = computed(() => {
  if (watchMode.value === 'discount') return t('detail.watchDiscount')
  if (watchMode.value === 'lowest') return t('detail.watchLowest')
  return t('detail.watchOff')
})

const watchBtnClass = computed(() => {
  if (watchMode.value === 'lowest') return T.value.watchLowest
  if (watchMode.value === 'discount') return T.value.watchDiscount
  return T.value.watchIdle
})

async function cyclePriceWatch() {
  if (!isNumericAppId.value) return
  if (!authStore.isLoggedIn) {
    showToast(t('detail.watchLoginRequired'), 'info')
    return
  }
  const nextMode: 'discount' | 'lowest' | null =
    watchMode.value === 'off' ? 'discount' : watchMode.value === 'discount' ? 'lowest' : null
  const syncRes = await feedbackStore.setPriceWatch(
    { appId: effectiveAppId.value, title: props.title || `App ${effectiveAppId.value}`, cover: props.cover || '' },
    nextMode
  )
  if (!syncRes.success) {
    if (syncRes.code === 'LIMIT_REACHED') {
      showToast(
        syncRes.isVip
          ? t('detail.watchLimitReachedVip', { limit: syncRes.limit || 200 })
          : t('detail.watchLimitReached', { limit: syncRes.limit || 10 }),
        'error'
      )
    } else if (syncRes.code === 'UNAUTHORIZED') {
      showToast(t('detail.watchLoginRequired'), 'info')
    } else {
      showToast(t('detail.watchSyncFailed'), 'error')
    }
    return
  }
  if (nextMode === 'discount') {
    showToast(t('detail.watchDiscountToast'), 'success')
  } else if (nextMode === 'lowest') {
    showToast(t('detail.watchLowestToast'), 'info')
  } else {
    showToast(t('detail.watchOffToast'), 'info')
  }
  if (nextMode && parsedMarket.value.hasPrice && !parsedMarket.value.isFree) {
    await feedbackStore.evaluatePriceAlert({
      appId: effectiveAppId.value,
      title: props.title || `App ${effectiveAppId.value}`,
      priceCur: parsedMarket.value.rawPriceCur,
      priceLow: parsedMarket.value.rawPriceLow,
      discountPct: parsedMarket.value.discountPct,
      isLowest: parsedMarket.value.isLowest
    })
  }
}

async function openSteamStore() {
  if (!isNumericAppId.value) return
  try {
    await window.electron.invoke('sys:open-external', `https://store.steampowered.com/app/${effectiveAppId.value}/`)
  } catch {}
}

const loadTcdbMetaFromServer = async () => {
  tcdbCnSupport.value = typeof props.cnSupport === 'number' ? props.cnSupport : null
  tcdbReviewPct.value = typeof props.reviewPct === 'number' ? props.reviewPct : null
  tcdbAiContent.value = false
  tcdbMarketRaw.value = { priceCur: '', priceOrig: '', priceLow: '', discountPct: null, isLowest: null }
  const targetAppId = effectiveAppId.value
  const targetCountry = regionCountry.value
  if (!targetAppId || !/^\d+$/.test(targetAppId)) return
  try {
    if (window.electron?.invoke) {
      const res = await window.electron.invoke('sys:get-tcdb-meta', targetAppId, targetCountry)
      if (effectiveAppId.value !== targetAppId || regionCountry.value !== targetCountry) return
      if (res?.success && res.meta) {
        const m = res.meta as Record<string, any>
        if (typeof m.cn_support === 'number') tcdbCnSupport.value = m.cn_support
        if (typeof m.review_pct === 'number') tcdbReviewPct.value = m.review_pct
        tcdbAiContent.value = Number(m.ai_content || 0) === 1
        tcdbMarketRaw.value = {
          priceCur: typeof m.price_cur === 'string' ? m.price_cur : '',
          priceOrig: typeof m.price_orig === 'string' ? m.price_orig : '',
          priceLow: typeof m.price_low === 'string' ? m.price_low : '',
          discountPct: typeof m.discount_pct === 'number' ? m.discount_pct : null,
          isLowest: typeof m.is_lowest === 'boolean' ? m.is_lowest : null
        }
        if (parsedMarket.value.hasPrice && !parsedMarket.value.isFree) {
          await feedbackStore.evaluatePriceAlert({
            appId: targetAppId,
            title: props.title || `App ${targetAppId}`,
            priceCur: parsedMarket.value.rawPriceCur,
            priceLow: parsedMarket.value.rawPriceLow,
            discountPct: parsedMarket.value.discountPct,
            isLowest: parsedMarket.value.isLowest
          })
        }
      }
    }
  } catch {}
}

const loadVotesFromServer = async () => {
  if (!effectiveAppId.value) return
  checkVotedStatus()
  if (props.votes) {
    upVotes.value = props.votes.up ?? 0
    downVotes.value = props.votes.down ?? 0
  }
  try {
    if (window.electron?.invoke) {
      const res = await window.electron.invoke('sys:get-votes', effectiveAppId.value)
      if (res?.success && res.votes) {
        upVotes.value = res.votes.up ?? 0
        downVotes.value = res.votes.down ?? 0
      }
    }
  } catch {}
}

const castVote = async (type: 'up' | 'down') => {
  if (hasVoted.value || !effectiveAppId.value) return
  if (type === 'up') upVotes.value++
  else downVotes.value++
  hasVoted.value = true
  localStorage.setItem(`tc_voted_${effectiveAppId.value}`, type)

  try {
    if (window.electron?.invoke) {
      const res = await window.electron.invoke('sys:vote-game', { appId: effectiveAppId.value, type })
      if (res?.success && res.data?.votes) {
        upVotes.value = res.data.votes.up ?? upVotes.value
        downVotes.value = res.data.votes.down ?? downVotes.value
      }
    }
  } catch {}
}

// 库存与错误上下文判定
const stockMissFromProp = computed(() => props.stock === 'miss' || props.stock === 'dead')
const stockRestockingFromProp = computed(() => props.stock === 'restocking')
const deployStockKind = ref<'miss' | 'restocking' | null>(null)
const effectiveStockIssue = computed<'miss' | 'restocking' | null>(() => {
  if (deployStockKind.value) return deployStockKind.value
  if (stockRestockingFromProp.value) return 'restocking'
  if (stockMissFromProp.value) return 'miss'
  return null
})
const isStockOutIdle = computed(() => stockMissFromProp.value || stockRestockingFromProp.value)
const restockButtonLabel = computed(() =>
  effectiveStockIssue.value === 'restocking' ? t('detail.restockReportRestockingBtn') : t('detail.restockReportBtn')
)

// 部署按钮文案与自愈型置灰逻辑
const isDeployBtnDisabled = computed(() => {
  if (!authStore.isLoggedIn) return true
  if (deployState.value === 'deploying') return true
  if (isFetching.value && !isProtocol.value) return true
  if (!!quotaError.value && (safeRemaining.value + safeExtraRemaining.value) < quotaCost.value) return true
  if (props.stock === 'dead' || props.stock === 'miss' || props.stock === 'restocking') return true
  return false
})

const deployBtnText = computed(() => {
  if (quotaError.value && (safeRemaining.value + safeExtraRemaining.value) < quotaCost.value) return t('detail.quotaExhausted')
  if (props.stock === 'dead' || props.stock === 'miss') return t('detail.resNotListed')
  if (props.stock === 'restocking') return t('detail.resRestocking')
  return isProtocol.value ? t('detail.deployNow') : t('detail.fetchLink')
})

const localMirrors = ref<any[]>([])
const isFetching = ref(false)
const processingMirrors = ref<Set<string>>(new Set())

// ===== 原位状态机核心 =====
type DeployState = 'idle' | 'deploying' | 'success' | 'error'
const deployState = ref<DeployState>('idle')
const localProgressPercent = ref(0)
const currentStatusText = ref('')
const lastErrorCode = ref('')
const lastErrorLog = ref('')
const lastErrorHint = ref('')
const rawLogsHistory = ref<Array<{ ts: string; msg: string; type: string }>>([])
const needRestartSteam = ref(false)

// 工单上报状态与防重复提交
const isSubmittingReport = ref(false)
const submittedReportMap = ref<Record<string, { id: number; kind: 'restock' | 'bug' }>>({})
const latestReportReceipt = computed(() => {
  const bugKey = `${effectiveAppId.value}:bug`
  const restockKey = `${effectiveAppId.value}:restock`
  if (deployState.value === 'error' && submittedReportMap.value[bugKey]) return submittedReportMap.value[bugKey]
  return submittedReportMap.value[restockKey] || submittedReportMap.value[bugKey] || null
})

function trimUtf8Bytes(input: string, maxBytes: number): string {
  const encoder = new TextEncoder()
  if (encoder.encode(input).length <= maxBytes) return input
  let out = ''
  for (const ch of input) {
    if (encoder.encode(out + ch).length > maxBytes) break
    out += ch
  }
  return out
}

async function submitFeedbackReport(kind: 'restock' | 'bug') {
  if (!authStore.isLoggedIn) {
    showLoginToast()
    return
  }
  if (isSubmittingReport.value) return
  const key = `${effectiveAppId.value}:${kind}`
  if (submittedReportMap.value[key]) {
    showToast(t('detail.reportDuplicate'), 'warning')
    return
  }

  isSubmittingReport.value = true
  try {
    const title = resource.value.basic?.title || t('detail.unknownResource')
    const rawContact = String(authStore.user?.username || authStore.user?.email || `UID:${authStore.user?.id || 0}`).slice(0, 120)
    const contact = rawContact.toUpperCase() === 'HAJIMI' ? 'USER' : rawContact
    const lines = kind === 'restock'
      ? [
          `[详情页一键${effectiveStockIssue.value === 'restocking' ? '催补库存' : '缺货'}上报]`,
          `游戏名称: ${title}`,
          `AppID: ${effectiveAppId.value || 'N/A'}`,
          `资源ID: ${resource.value.id || 'N/A'}`,
          `当前库存标记: ${props.stock || effectiveStockIssue.value || 'unknown'}`,
          lastErrorCode.value ? `返回码: ${lastErrorCode.value}` : '',
          lastErrorLog.value ? `提示: ${lastErrorLog.value}` : ''
        ]
      : [
          `[详情页一键问题上报]`,
          `游戏名称: ${title}`,
          `AppID: ${effectiveAppId.value || 'N/A'}`,
          `资源ID: ${resource.value.id || 'N/A'}`,
          `错误码: ${lastErrorCode.value || 'N/A'}`,
          `错误详情: ${lastErrorLog.value || 'N/A'}`,
          ...rawLogsHistory.value.slice(-5).map(l => `[${l.ts}] ${l.msg}`)
        ]
    const safeContent = trimUtf8Bytes(lines.filter(Boolean).join('\n'), 1700)
    const newId = await feedbackStore.submitRoot({
      type: 'bug',
      contact,
      content: safeContent,
      uid: authStore.user?.id || 0,
      parent_id: 0
    })
    submittedReportMap.value = {
      ...submittedReportMap.value,
      [key]: { id: newId, kind }
    }
    showToast(t('detail.reportSuccess', { id: newId }), 'success')
  } catch (e: any) {
    showToast(sanitizeUiErrorToast(e?.message, 'app.unknownError'), 'error')
  } finally {
    isSubmittingReport.value = false
  }
}

function goToFeedbackCenter() {
  if (deployState.value === 'deploying') return
  emit('close')
  window.dispatchEvent(new CustomEvent('titan-navigate', { detail: { view: 'uplink' } }))
}

const copyGuide = ref<{ title: string; intro: string; steps: string[] } | null>(null)
const displayGuideTitle = computed(() => t('detail.guideTitle'))
const displayGuideSteps = computed(() => {
  if (Array.isArray(copyGuide.value?.steps) && copyGuide.value!.steps.length > 0) {
    const hasStale = copyGuide.value!.steps.some(s => s.includes('数字仓库'))
    if (!hasStale) return copyGuide.value!.steps
  }
  return [
    t('detail.guideStep1'),
    t('detail.guideStep2')
  ]
})

const quotaError = ref('')
const quotaDepletedByServer = ref(false)
const quotaCost = computed(() => (isProtocol.value ? 1 : 5))

const safeRemaining = computed(() => Math.max(0, authStore.dailyQuota?.remaining ?? 0))
const safeLimit = computed(() => authStore.dailyQuota?.limit ?? 0)
const safeExtraRemaining = computed(() => Math.max(0, authStore.dailyQuota?.extraRemaining ?? 0))
const quotaLoaded = computed(() => !!authStore.dailyQuota?.limit)

watch([safeRemaining, safeExtraRemaining, quotaCost], ([rem, extra, cost]) => {
  if (quotaDepletedByServer.value && (rem + extra) >= cost) {
    quotaDepletedByServer.value = false
    quotaError.value = ''
  }
})
const isQuotaExhausted = computed(() => {
  if (!authStore.isLoggedIn) return false
  if (quotaDepletedByServer.value) return true
  return quotaLoaded.value && (safeRemaining.value + safeExtraRemaining.value) < quotaCost.value
})
const quotaColorClass = computed(() => {
  return safeRemaining.value <= 0 ? T.value.dangerText : T.value.successText
})

const displayMirrors = computed(() => {
  if (!resource.value) return []
  if (localMirrors.value.length > 0) return localMirrors.value
  return resource.value.meta?.download_mirrors || []
})

const close = () => {
  if (deployState.value === 'deploying') return
  emit('close')
}

// 统一状态清理函数
const resetDeploymentState = () => {
  deployState.value = 'idle'
  localProgressPercent.value = 0
  currentStatusText.value = ''
  lastErrorCode.value = ''
  lastErrorLog.value = ''
  lastErrorHint.value = ''
  deployStockKind.value = null
  rawLogsHistory.value = []
  needRestartSteam.value = false
  quotaError.value = ''
  quotaDepletedByServer.value = false
  appIdCopied.value = false
  processingMirrors.value.clear()
  localMirrors.value = []
  isFetching.value = false
}

// 格式化后端日志为口语人话
function formatProtocolMsg(rawMsg: any): string {
  if (!rawMsg) return ''
  let key = ''
  let params: Record<string, any> = {}

  if (typeof rawMsg === 'object' && rawMsg !== null) {
    key = rawMsg.key || ''
    params = rawMsg.params || {}
  } else if (typeof rawMsg === 'string') {
    const trimmed = rawMsg.trim()
    if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
      try {
        const parsed = JSON.parse(trimmed)
        key = parsed.key || ''
        params = parsed.params || {}
      } catch {
        key = trimmed
      }
    } else if (trimmed.includes(':') && trimmed.startsWith('protocol.STATUS_')) {
      const colonIdx = trimmed.indexOf(':')
      key = trimmed.substring(0, colonIdx)
      const val = trimmed.substring(colonIdx + 1)
      params = { value: val, count: val, appId: val, engine: val, msg: val, node: val }
    } else {
      key = trimmed
    }
  }

  if (key) {
    try {
      const translated = t(key, params)
      if (translated && translated !== key && !translated.startsWith('protocol.STATUS_')) {
        return translated
      }
    } catch {}
  }

  const fallbackMap: Record<string, string | ((p: any) => string)> = {
    'protocol.STATUS_CHECK_ENV': t('detail.stCheckEnv'),
    'protocol.STATUS_ENV_GREEN': t('detail.stEnvGreen'),
    'protocol.STATUS_DOWNLOAD_NODE': (p) => t('detail.stDownloadNode', { node: p.node || t('detail.mainNode') }),
    'protocol.STATUS_EXTRACT_MANIFEST': t('detail.stExtractManifest'),
    'protocol.STATUS_DEPLOY_DONE': t('detail.stDeployDone'),
    'protocol.STATUS_CLEAN_COMPONENTS': (p) => t('detail.stCleanComponents', { count: p.count || p.value || '' }),
    'protocol.STATUS_CLEAN_MANIFEST': (p) => t('detail.stCleanManifest', { count: p.count || p.value || '' }),
    'protocol.STATUS_MIGRATE_LUA': t('detail.stMigrateLua'),
    'protocol.STATUS_UNINSTALL_INIT': t('detail.stUninstallInit'),
    'protocol.STATUS_CLEAN_LUA': t('detail.stCleanLua'),
    'protocol.STATUS_DEPLOY_ENGINE_DONE': (p) => t('detail.stEngineDone', { engine: p.engine || p.value || 'OK' }),
    'protocol.STATUS_HEAL_PATTERN': t('detail.stHealPattern'),
    'protocol.STATUS_RESTART_STEAM_HINT': t('detail.stRestartSteamHint'),
  }

  if (fallbackMap[key]) {
    const handler = fallbackMap[key]
    return typeof handler === 'function' ? handler(params) : handler
  }

  if (/^protocol\./i.test(key) || /^[A-Z][A-Z0-9_]{2,}(:|$)/.test(key)) {
    return ''
  }
  return key || ''
}

function resolveDeployError(rawErr: string): { message: string; hint: string; stockKind?: 'miss' | 'restocking' } {
  const err = String(rawErr || '').trim()
  const errUpper = err.toUpperCase()
  const codeHead = (errUpper.split(':')[0] || errUpper).trim()

  if (
    codeHead !== 'ERR_RACE_ALL_FAILED' &&
    (errUpper.includes('RESOURCE_NOT_FOUND') || codeHead === '404' || codeHead === 'HTTP_404')
  ) {
    return { message: t('detail.logNoStock'), hint: '', stockKind: 'miss' }
  }
  if (
    codeHead !== 'ERR_RACE_ALL_FAILED' &&
    (errUpper.includes('RESTOCKING') || codeHead === '503' || codeHead === 'HTTP_503')
  ) {
    return { message: t('detail.logRestocking'), hint: '', stockKind: 'restocking' }
  }
  if (codeHead === 'DEPLOY_IN_PROGRESS' || codeHead === 'BUSY_DEPLOYING' || codeHead === 'MODE_SWITCHING') {
    return { message: t('detail.errBusyMsg'), hint: t('detail.errBusyHint') }
  }
  if (
    codeHead === 'ERR_STEAM_LOCKING' ||
    codeHead === 'STEAM_STILL_RUNNING' ||
    errUpper.includes('EBUSY') ||
    errUpper.includes('LOCKED') ||
    codeHead === 'BUSY'
  ) {
    return { message: t('detail.errLockedMsg'), hint: t('detail.errLockedHint') }
  }
  if (
    codeHead === 'ERR_STEAM_MISSING' ||
    codeHead === 'ERR_DEPLOY_NO_STEAM' ||
    codeHead === 'STEAM_NOT_FOUND' ||
    codeHead === 'STEAM_NOT_FOUND_EXE'
  ) {
    return { message: t('detail.errNoSteamMsg'), hint: t('detail.errNoSteamHint') }
  }
  if (
    codeHead === 'ERR_DIR_PERMISSION' ||
    codeHead === 'ENV_WRITE_FAIL' ||
    errUpper.includes('EACCES') ||
    errUpper.includes('EPERM') ||
    errUpper.includes('PERMISSION DENIED') ||
    errUpper.includes('ACCESS DENIED')
  ) {
    return { message: t('detail.errPermMsg'), hint: t('detail.errPermHint') }
  }
  if (
    errUpper.includes('UNABLE_TO_GET_ISSUER_CERT') ||
    errUpper.includes('SELF_SIGNED_CERT') ||
    errUpper.includes('UNABLE_TO_VERIFY_LEAF_SIGNATURE') ||
    errUpper.includes('CERT_HAS_EXPIRED') ||
    errUpper.includes('CERT_NOT_YET_VALID') ||
    errUpper.includes('ERR_TLS_CERT_')
  ) {
    return { message: t('errors.tlsCertMismatch'), hint: '' }
  }
  if (
    codeHead === 'ERR_RACE_ALL_FAILED' ||
    codeHead === 'ERR_ALL_NODES_DOWN' ||
    codeHead === 'ERR_NO_NODE' ||
    codeHead === 'ERR_NO_TOOL_NODE' ||
    codeHead === 'ERR_NO_URLS' ||
    codeHead === 'ERR_NETWORK_ERROR' ||
    codeHead === 'NETWORK_ERROR' ||
    codeHead === 'ERR_SERVER_REQUIRED' ||
    codeHead === 'ERR_OFFLINE_MODE' ||
    errUpper.includes('TIMEOUT') ||
    errUpper.includes('ETIMEDOUT') ||
    errUpper.includes('ECONN') ||
    errUpper.includes('ENOTFOUND') ||
    errUpper.includes('FETCH FAILED')
  ) {
    return { message: t('detail.errNetMsg'), hint: t('detail.errNetHint') }
  }
  if (
    codeHead === 'ERR_UNZIP_EXIT' ||
    codeHead === 'ERR_INVALID_ARCHIVE' ||
    codeHead === 'ERR_INVALID_ZIP_HEADER' ||
    codeHead === 'ERR_SHA256_MISMATCH' ||
    codeHead === 'ERR_SIZE_TOO_SMALL' ||
    codeHead === 'TOOLS_PULL_FAIL' ||
    codeHead === 'TOOLS_PULL_INCOMPLETE' ||
    codeHead === 'TOOLS_MISSING' ||
    codeHead === 'ERR_LOCAL_COMPONENT_MISSING' ||
    codeHead === 'ERR_DEPLOY_NO_ENGINE' ||
    codeHead === 'ERR_DEPLOY_NO_MANIFEST' ||
    errUpper.includes('7Z_EXTRACT_FAILED')
  ) {
    return { message: t('detail.errArchiveMsg'), hint: t('detail.errArchiveHint') }
  }
  if (
    codeHead === '401' ||
    codeHead === '403' ||
    errUpper.includes('UNAUTHORIZED') ||
    codeHead === 'ERR_LOGIN_REQUIRED' ||
    codeHead === 'ERR_OFFLINE_OR_UNAUTHORIZED' ||
    codeHead.startsWith('ERR_SESSION_') ||
    codeHead.startsWith('ERR_TICKET_')
  ) {
    return { message: t('detail.errAuthMsg'), hint: t('detail.errAuthHint') }
  }
  if (
    codeHead === 'ERR_SERVER_MAINTENANCE' ||
    codeHead === 'ERR_SERVER_BUSY' ||
    codeHead === 'ERR_SERVER_RESPONSE' ||
    codeHead === 'ERR_SERVER_RESPONSE_ERROR' ||
    codeHead === 'ERR_GATEWAY_EXCEPTION' ||
    errUpper.startsWith('ERR_REQUEST:5') ||
    errUpper.startsWith('ERR_REQUEST_ERROR:5') ||
    errUpper.startsWith('HTTP_5')
  ) {
    return { message: t('detail.errServerMsg'), hint: t('detail.errServerHint') }
  }
  return { message: t('detail.errGenericMsg'), hint: t('detail.errGenericHint') }
}

function sanitizeUiErrorToast(raw: unknown, fallbackKey: string): string {
  const str = String(raw ?? '').trim()
  if (!str) return t(fallbackKey)
  const looksTechnical =
    /^([A-Z][A-Z0-9_]{2,})(:|$)/.test(str) ||
    /Error invoking|AxiosError|Request failed|ECONN|ETIMEDOUT|EBUSY|ENOENT|EACCES|EPERM|HTTP_\d+/i.test(str)
  if (looksTechnical) {
    const resolved = resolveDeployError(str)
    if (resolved.message !== t('detail.errGenericMsg')) return resolved.message
    const translated = t(str)
    if (translated && translated !== str && !/^([A-Z][A-Z0-9_]{2,})(:|$)/.test(translated)) {
      return translated.replace(/\s*[（(](?:ERR_|HTTP_)[A-Z0-9_:\-,\s]+[)）]/gi, '').trim()
    }
    return t(fallbackKey)
  }
  return str
    .replace(/\s*[（(](?:ERR_|HTTP_)[A-Z0-9_:\-,\s]+[)）]/gi, '')
    .replace(/\s*[（(]\d{3}[)）]/g, '')
    .trim() || t(fallbackKey)
}

function showToast(title: string, icon: 'success' | 'error' | 'warning' | 'info' = 'success') {
  tcToast(title, '', icon)
}

function showLoginToast() {
  showToast(t('detail.loginFirst'), 'warning')
}

const isProcessingMirror = (mirrorId: string | undefined): boolean => {
  const id = mirrorId || ''
  return processingMirrors.value.has(id)
}

// 🟢 执行部署（防状态泄漏）
async function handleDeploy() {
  if (!resource.value) return
  if (!authStore.isLoggedIn) return showLoginToast()
  if (deployState.value === 'deploying') return

  const appId = effectiveAppId.value
  if (!appId) {
    deployState.value = 'error'
    lastErrorLog.value = t('detail.appidMissing')
    return
  }

  // 初始化执行态
  deployState.value = 'deploying'
  localProgressPercent.value = 10
  currentStatusText.value = t('detail.syncingRepo')
  lastErrorCode.value = ''
  lastErrorLog.value = ''
  lastErrorHint.value = ''
  deployStockKind.value = null
  quotaError.value = ''
  rawLogsHistory.value = []

  let rollbackNeeded = false
  if (!props.isInLibrary) {
    try {
      await libraryStore.toggleItem(safeGameId.value, {
        title: props.title || '',
        type: 'titan_protocol',
        cover: props.cover || ''
      })
      rollbackNeeded = true
    } catch {}
  }

  try {
    const res = await window.electron.invoke('titan:deploy-game', appId)

    // 关键拦截：如果此时用户已经不在该弹窗，强行掐断后续状态赋值，杜绝跨游戏污染
    if (!isOpen.value || effectiveAppId.value !== appId) return

    if (res?.success) {
      needRestartSteam.value = !!res?.needRestartSteam
      localProgressPercent.value = 100
      libraryStore.updateItem(safeGameId.value, { installed: true, isDownloading: false })

      // 更新配额
      const dq = (res as any)?.quota
      if (dq && authStore.updateDailyQuota) {
        authStore.updateDailyQuota({
          remaining: dq.remaining ?? 0,
          limit: dq.limit ?? 0,
          used: dq.used ?? 0
        })
      }

      deployState.value = 'success'
      if (needRestartSteam.value) {
        showToast(t('detail.deployDoneRestartSteam') || t('detail.deployDone'), 'info')
      } else {
        showToast(t('detail.deployDone'), 'success')
      }
    } else {
      const err = String(res?.msg || 'ERR_DEPLOY_UNKNOWN')
      const errUpper = err.toUpperCase()
      const errCodeHead = (errUpper.split(':')[0] || errUpper).trim()
      lastErrorCode.value = errCodeHead.slice(0, 40)
      rawLogsHistory.value.push({ ts: new Date().toLocaleTimeString(), msg: err, type: 'error' })

      const isQuotaError = errCodeHead !== 'ERR_RACE_ALL_FAILED' && (
        errCodeHead === '429' ||
        errCodeHead === 'QUOTA_EXHAUSTED' ||
        errUpper.includes('QUOTA') ||
        err.includes('额度不足') ||
        err.includes('配额已耗尽')
      )
      if (isQuotaError) {
        quotaDepletedByServer.value = true
        lastErrorLog.value = t('detail.logQuotaGone')
        const remaining = safeRemaining.value + safeExtraRemaining.value
        quotaError.value = t('detail.quotaShort', { cost: quotaCost.value, remaining })
        deployState.value = 'idle'
        if (rollbackNeeded) {
          try { await libraryStore.removeItem(safeGameId.value) } catch {}
        }
        return
      }

      const resolved = resolveDeployError(err)
      deployStockKind.value = resolved.stockKind || null
      lastErrorLog.value = resolved.message
      lastErrorHint.value = resolved.hint

      deployState.value = 'error'
      if (rollbackNeeded) {
        try { await libraryStore.removeItem(safeGameId.value) } catch {}
      }
    }
  } catch (e: any) {
    if (!isOpen.value || effectiveAppId.value !== appId) return
    const rawMsg = String((e && e.message) || 'ERR_DEPLOY_UNKNOWN')
    deployState.value = 'error'
    lastErrorCode.value = rawMsg.toUpperCase().split(':')[0].slice(0, 40)
    rawLogsHistory.value.push({ ts: new Date().toLocaleTimeString(), msg: rawMsg, type: 'error' })
    const resolved = resolveDeployError(rawMsg)
    deployStockKind.value = resolved.stockKind || null
    lastErrorLog.value = resolved.message
    lastErrorHint.value = resolved.hint
    if (rollbackNeeded) {
      try { await libraryStore.removeItem(safeGameId.value) } catch {}
    }
  }
}

// 复制诊断报告（纯文本结构化，售后秒查）
async function copyDiagnosticReport() {
  const report = [
    `=== ${t('app.diagTitle')} ===`,
    `Time: ${new Date().toLocaleString()}`,
    `AppID: ${effectiveAppId.value}`,
    `ResourceID: ${resource.value.id}`,
    `Error Code: ${lastErrorCode.value || 'N/A'}`,
    `Error Message: ${lastErrorLog.value || 'N/A'}`,
    `Logs Trail:`,
    ...rawLogsHistory.value.map(l => `[${l.ts}] [${l.type}] ${l.msg}`),
    `========================================`
  ].join('\n')

  try {
    if (navigator?.clipboard?.writeText) {
      await navigator.clipboard.writeText(report)
      showToast(t('hints.copySuccess'), 'success')
    } else {
      throw new Error('Clipboard API unavailable')
    }
  } catch {
    showToast(t('hints.copyFail'), 'warning')
  }
}

async function fetchLinks() {
  if (!resource.value) return
  if (!authStore.isLoggedIn) return showLoginToast()
  if (isFetching.value) return

  const cached = transmissionStore.getLinkCache(resource.value.id)
  if (cached) {
    localMirrors.value = cached
    return
  }

  isFetching.value = true
  try {
    const result = await window.electron.invoke('sys:fetch-secure-link', resource.value.id)
    if (result?.success) {
      localMirrors.value = result.mirrors?.length > 0 ? result.mirrors : []
      if (result.mirrors?.length > 0) {
        transmissionStore.setLinkCache(resource.value.id, result.mirrors)
      }
      const rawQuota = (result.quota || {}) as any
      if (authStore.updateDailyQuota) {
        authStore.updateDailyQuota({
          remaining: rawQuota.remaining ?? rawQuota.quota_remaining,
          limit: rawQuota.limit ?? rawQuota.quota_limit,
          used: Math.max(0, (rawQuota.limit ?? rawQuota.quota_limit) - (rawQuota.remaining ?? rawQuota.quota_remaining))
        })
      }
    } else {
      const errMsg = String(result?.msg || '')
      if (errMsg.includes('额度不足') || errMsg.toUpperCase().includes('QUOTA') || errMsg.includes('429')) {
        quotaDepletedByServer.value = true
        const remaining = safeRemaining.value + safeExtraRemaining.value
        quotaError.value = t('detail.quotaShort', { cost: quotaCost.value, remaining })
        showToast(quotaError.value, 'error')
      } else {
        showToast(sanitizeUiErrorToast(result?.msg, 'detail.fetchLinkFailed'), 'error')
      }
    }
  } catch (error: any) {
    showToast(sanitizeUiErrorToast(error?.message, 'app.unknownError'), 'error')
  } finally {
    isFetching.value = false
  }
}

async function triggerDownload(mirror: any) {
  if (!resource.value) return
  if (!authStore.isLoggedIn) return showLoginToast()

  const mirrorId = mirror.id || mirror.url || ''
  if (processingMirrors.value.has(mirrorId)) return

  processingMirrors.value.add(mirrorId)
  try {
    const url = mirror.url || mirror
    if (mirror.type === 'cloud_drive') {
      await window.electron.invoke('sys:open-external', url)
      showToast(t('detail.driveOpened'), 'success')
      close()
      return
    }

    let downloadDir = ''
    try {
      const savedPath = await window.electron.invoke('sys:get-config', 'download_path')
      if (savedPath) downloadDir = savedPath
    } catch {}

    await libraryStore.toggleItem(resource.value.id, {
      title: props.title || '',
      type: props.type || 'game',
      cover: props.cover || '',
      desc: resource.value.basic?.desc || ''
    })

    await transmissionStore.addTask(url, downloadDir, resource.value.id, props.title || '')
    showToast(t('detail.taskQueued', { title: props.title || '' }))
    close()
  } catch (e: any) {
    showToast(sanitizeUiErrorToast(e?.message, 'app.unknownError'), 'error')
  } finally {
    setTimeout(() => processingMirrors.value.delete(mirrorId), 1000)
  }
}

onMounted(() => {
  searchStore.initRadar()
  loadVotesFromServer()
  loadTcdbMetaFromServer()
  window.electron.invoke('sys:get-config', 'copy_guide').then((g: any) => {
    if (g && typeof g === 'object' && g.title) copyGuide.value = g
  }).catch(() => {})
  window.addEventListener('keydown', handleEscKey)

  // 接收原生执行流，原位更新状态
  if (window.electron?.on) {
    unsubProtocolLog = window.electron.on('titan:protocol-log', (data: any) => {
      if (deployState.value === 'deploying') {
        if (data.progress >= 0) localProgressPercent.value = data.progress
        const text = formatProtocolMsg(data.msg)
        currentStatusText.value = text
        rawLogsHistory.value.push({
          ts: new Date().toLocaleTimeString(),
          msg: text,
          type: data.step || 'info'
        })
        if (rawLogsHistory.value.length > 200) {
          rawLogsHistory.value = rawLogsHistory.value.slice(-200)
        }
      }
    })
  }
})

// 🟢 弹窗开关状态同步（无论打开还是关闭，全部重置部署状态，防止状态幽灵残留）
watch(isOpen, (val) => {
  resetDeploymentState()
  if (val) {
    searchStore.initRadar()
    loadVotesFromServer()
    loadTcdbMetaFromServer()
  }
})

// 🟢 切换游戏（即使弹窗保持开启，也立刻清空上一款游戏的状态）
watch(effectiveAppId, () => {
  resetDeploymentState()
  loadVotesFromServer()
  loadTcdbMetaFromServer()
})

watch(regionCountry, () => {
  if (isOpen.value) {
    loadTcdbMetaFromServer()
  }
})

onUnmounted(() => {
  if (appIdCopyTimer) clearTimeout(appIdCopyTimer)
  window.removeEventListener('keydown', handleEscKey)
  unsubProtocolLog?.()
})
</script>

<style scoped>
.modal-enter-active, .modal-leave-active { transition: opacity 0.25s cubic-bezier(0.16, 1, 0.3, 1); }
.modal-enter-from, .modal-leave-to { opacity: 0; }

.animate-scale-in { animation: scaleIn 0.25s cubic-bezier(0.16, 1, 0.3, 1) both; }
@keyframes scaleIn {
  0% { transform: scale(0.97) translateY(8px); opacity: 0; }
  100% { transform: scale(1) translateY(0); opacity: 1; }
}

.animate-fade-in { animation: fadeIn 0.2s cubic-bezier(0.16, 1, 0.3, 1) both; }
@keyframes fadeIn {
  0% { opacity: 0; transform: translateY(4px); }
  100% { opacity: 1; transform: translateY(0); }
}

.custom-scrollbar::-webkit-scrollbar { width: 6px; }
.custom-scrollbar::-webkit-scrollbar-track { background: transparent; }
.custom-scrollbar::-webkit-scrollbar-thumb { background: rgba(186, 230, 253, 0.28); border-radius: 999px; }
.custom-scrollbar::-webkit-scrollbar-thumb:hover { background: rgba(186, 230, 253, 0.5); }

:global([data-theme='paper']) .custom-scrollbar::-webkit-scrollbar-thumb { background: rgba(90, 78, 56, 0.24); }
:global([data-theme='paper']) .custom-scrollbar::-webkit-scrollbar-thumb:hover { background: rgba(102, 123, 72, 0.55); }
:global([data-theme='anime']) .custom-scrollbar::-webkit-scrollbar-thumb { background: rgba(255, 126, 179, 0.32); }
:global([data-theme='anime']) .custom-scrollbar::-webkit-scrollbar-thumb:hover { background: rgba(255, 126, 179, 0.6); }
:global([data-theme='minimal']) .custom-scrollbar::-webkit-scrollbar-thumb { background: rgba(200, 230, 255, 0.28); }
:global([data-theme='minimal']) .custom-scrollbar::-webkit-scrollbar-thumb:hover { background: rgba(200, 230, 255, 0.52); }
</style>