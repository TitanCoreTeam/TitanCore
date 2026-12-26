<!-- 文件名: src/themes/minimal/SpatialAmbientLayer.vue -->
<!-- 未来主题 (Future · 磁浮中枢极简深空光学层) -->
<template>
  <div
    ref="rootRef"
    class="pointer-events-none fixed inset-0 z-0 overflow-hidden select-none"
    aria-hidden="true"
  >
    <!-- 1. 顶部极克制冷银微光天光 -->
    <div
      class="absolute inset-x-0 top-0 h-[42vh]"
      style="background: radial-gradient(ellipse 68% 42% at 50% -8%, rgba(186, 230, 253, 0.12) 0%, rgba(125, 211, 252, 0.03) 45%, transparent 72%);"
    ></div>

    <!-- 2. 跟随鼠标的柔和冷银焦散折射 (固定尺寸图层纯位移，零全屏重绘) -->
    <div
      v-if="!performanceMode"
      ref="causticRef"
      class="spatial-cursor-caustic"
    ></div>

    <!-- 3. 底部中枢坞下方地平线漫反射 -->
    <div
      class="absolute inset-x-0 bottom-0 h-32"
      style="background: radial-gradient(ellipse 52% 18% at 50% 100%, rgba(186, 230, 253, 0.11) 0%, transparent 76%);"
    ></div>
  </div>
</template>

<script setup lang="ts">
import { ref, onMounted, onUnmounted, watch, nextTick } from 'vue'

const props = defineProps<{
  performanceMode?: boolean
}>()

const rootRef = ref<HTMLElement | null>(null)
const causticRef = ref<HTMLElement | null>(null)
const CAUSTIC_HALF = 242
let rafId: number | null = null
let latestX = 720
let latestY = 360

function initCausticPos() {
  if (!causticRef.value) return
  causticRef.value.style.transform = `translate3d(${Math.round(window.innerWidth * 0.5 - CAUSTIC_HALF)}px, ${Math.round(window.innerHeight * 0.35 - CAUSTIC_HALF)}px, 0)`
}

watch(() => props.performanceMode, (isPerf) => {
  if (!isPerf) nextTick(initCausticPos)
})

function onWindowMouseMove(e: MouseEvent) {
  if (props.performanceMode || document.hidden) return
  latestX = e.clientX
  latestY = e.clientY
  if (rafId !== null) return
  rafId = requestAnimationFrame(() => {
    rafId = null
    const el = causticRef.value
    if (!el) return
    el.style.transform = `translate3d(${latestX - CAUSTIC_HALF}px, ${latestY - CAUSTIC_HALF}px, 0)`
  })
}

onMounted(() => {
  initCausticPos()
  window.addEventListener('mousemove', onWindowMouseMove, { passive: true })
})

onUnmounted(() => {
  window.removeEventListener('mousemove', onWindowMouseMove)
  if (rafId !== null) {
    cancelAnimationFrame(rafId)
    rafId = null
  }
})
</script>

<style scoped>
.spatial-cursor-caustic {
  position: absolute;
  top: 0;
  left: 0;
  width: 484px;
  height: 484px;
  border-radius: 9999px;
  background: radial-gradient(
    circle,
    rgba(224, 242, 254, 0.055) 0%,
    rgba(186, 230, 253, 0.02) 44%,
    transparent 72%
  );
  will-change: transform;
  transition: opacity 0.3s ease;
}
</style>
