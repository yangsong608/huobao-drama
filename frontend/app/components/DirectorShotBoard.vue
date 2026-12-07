<template>
  <section class="director-shot-board">
    <div class="director-board-head">
      <div>
        <h3>{{ t('storyboardV2.preview.directorBoardTitle') }}（{{ shots.length }}）</h3>
        <p>{{ t('storyboardV2.preview.directorBoardHint') }}</p>
      </div>
      <div class="director-board-views" role="group" :aria-label="t('storyboardV2.preview.directorBoardTitle')">
        <button type="button" class="btn btn-sm" :class="{ 'btn-primary': viewMode === 'stage' }" @click="setView('stage')">
          {{ t('storyboardV2.preview.directorBoardStageView') }}
        </button>
        <button type="button" class="btn btn-sm" :class="{ 'btn-primary': viewMode === 'camera' }" @click="setView('camera')">
          {{ t('storyboardV2.preview.directorBoardCameraView') }}
        </button>
      </div>
    </div>

    <div ref="stageHost" class="director-shot-stage" :class="{ 'is-camera': viewMode === 'camera', 'is-failed': Boolean(error) }">
      <canvas ref="canvasRef" class="director-shot-canvas" :aria-label="t('storyboardV2.preview.directorBoardTitle')"></canvas>
      <div class="director-shot-frame" :style="{ aspectRatio: normalizedAspect }"></div>
      <div v-if="selected" class="director-shot-hud">
        <div class="director-shot-hud-top">
          <strong>{{ selected.meta.directorShotId }}</strong>
          <span class="tag mono">{{ selected.meta.sceneKey }}</span>
          <span v-if="selected.sketchUrl" class="tag tag-success">{{ t('storyboardV2.preview.directorBoardSketch') }}</span>
        </div>
        <p class="director-shot-purpose"><span class="director-shot-purpose-label">{{ t('storyboardV2.preview.directorBoardPurpose') }}</span>{{ selected.meta.purpose }}</p>
        <div class="director-shot-chips">
          <span>{{ t('storyboardV2.preview.directorBoardShotSize') }} · {{ sizeLabel(selected.meta.shotSize) }}</span>
          <span>{{ t('storyboardV2.preview.directorBoardAngle') }} · {{ angleLabel(selected.meta.angle) }}</span>
          <span>{{ t('storyboardV2.preview.directorBoardMovement') }} · {{ movementLabel(selected.meta.movement) }}</span>
          <span v-if="selected.meta.cameraSide">{{ t('storyboardV2.preview.directorBoardCameraSide') }} · {{ selected.meta.cameraSide }}</span>
          <span v-if="selected.meta.axisSide">{{ t('storyboardV2.preview.directorBoardAxis') }} · {{ selected.meta.axisSide }}</span>
        </div>
        <p v-if="selected.blockingText" class="director-shot-blocking">{{ selected.blockingText }}</p>
      </div>
      <div v-if="selected?.sketchUrl" class="director-shot-sketch-inset">
        <img :src="selected.sketchUrl" alt="" />
      </div>
      <div v-if="!shots.length" class="director-shot-empty">{{ t('storyboardV2.preview.directorBoardNoShots') }}</div>
      <div v-if="error" class="director-shot-empty is-error">{{ error }}</div>
      <div class="director-shot-schematic">{{ t('storyboardV2.preview.directorBoardSchematic') }}</div>
    </div>

    <div v-if="selected" class="director-shot-facts">
      <span><b>{{ t('storyboardV2.preview.directorBoardShotSize') }}</b>{{ sizeLabel(selected.meta.shotSize) }}</span>
      <span><b>{{ t('storyboardV2.preview.directorBoardAngle') }}</b>{{ angleLabel(selected.meta.angle) }}</span>
      <span><b>{{ t('storyboardV2.preview.directorBoardMovement') }}</b>{{ movementLabel(selected.meta.movement) }}</span>
      <span><b>{{ tiltLabel(selected.layout.camera.angleDegrees) }}</b>{{ Math.abs(selected.layout.camera.angleDegrees) }}°</span>
      <span><b>{{ t('storyboardV2.preview.directorBoardCameraSide') }}</b>{{ selected.meta.cameraSide || '—' }}</span>
      <span><b>{{ t('storyboardV2.preview.directorBoardScreenLeft') }}</b>{{ selected.meta.screenLeft.join('、') || '—' }}{{ selected.meta.screenLeftInferred ? `（${t('storyboardV2.preview.directorBoardInferred')}）` : '' }}</span>
      <span><b>{{ t('storyboardV2.preview.directorBoardScreenRight') }}</b>{{ selected.meta.screenRight.join('、') || '—' }}{{ selected.meta.screenRightInferred ? `（${t('storyboardV2.preview.directorBoardInferred')}）` : '' }}</span>
      <span><b>{{ t('storyboardV2.preview.directorBoardEntryExit') }}</b>{{ selected.entryExitText }}</span>
      <span class="is-wide"><b>{{ t('storyboardV2.preview.directorBoardBlocking') }}</b>{{ selected.blockingText || t('storyboardV2.preview.directorBoardNoBlocking') }}</span>
    </div>
    <p v-if="selected && !selected.layout.entryExitKnown" class="director-shot-note">{{ t('storyboardV2.preview.directorBoardEntryUnrecordedHint') }}</p>

    <div v-if="shotRecipe" class="director-shot-recipe">
      <div class="director-shot-recipe-head">
        <strong>{{ t('storyboardV2.preview.directorBoardRecipeTitle') }}</strong>
        <span>{{ t('storyboardV2.preview.directorBoardRecipeHint') }}</span>
      </div>
      <p><b>{{ t('storyboardV2.preview.directorBoardRecipeCameraLabel') }}</b>{{ shotRecipe.camera }}</p>
      <p><b>{{ t('storyboardV2.preview.directorBoardRecipeFramingLabel') }}</b>{{ shotRecipe.framing }}</p>
      <p><b>{{ t('storyboardV2.preview.directorBoardRecipeBlockingLabel') }}</b>{{ shotRecipe.blocking }}</p>
      <p><b>{{ t('storyboardV2.preview.directorBoardRecipeMovementLabel') }}</b>{{ shotRecipe.movement }}</p>
      <div v-if="selected.meta.coverageSteps?.length" class="director-coverage-sequence">
        <b>{{ t('storyboardV2.preview.directorBoardCoverageSequence') }}</b>
        <span v-for="(step, index) in selected.meta.coverageSteps" :key="index">
          {{ index ? ' → ' : '' }}{{ step.text }}
          <small>({{ step.shotSize ? sizeLabel(step.shotSize) : '—' }} / {{ step.angle ? angleLabel(step.angle) : '—' }} / {{ step.movement ? movementLabel(step.movement) : '—' }})</small>
        </span>
      </div>
    </div>

    <div v-if="planDiagram && angleDiagram" class="director-shot-diagrams">
      <figure>
        <figcaption>{{ t('storyboardV2.preview.directorBoardPlanTitle') }}</figcaption>
        <svg :viewBox="`0 0 ${planDiagram.width} ${planDiagram.height}`" role="img" :aria-label="t('storyboardV2.preview.directorBoardPlanTitle')">
          <defs>
            <marker id="director-board-arrowhead" markerWidth="7" markerHeight="7" refX="6" refY="3.5" orient="auto">
              <path d="M0,0 L7,3.5 L0,7 Z" fill="#d97706" />
            </marker>
          </defs>
          <path v-for="arrow in planDiagram.entryArrows" :key="arrow.key" class="diagram-entry-arrow" :d="arrow.d" marker-end="url(#director-board-arrowhead)" />
          <line class="diagram-axis" :x1="planDiagram.axisLeft" :y1="planDiagram.actorY" :x2="planDiagram.axisRight" :y2="planDiagram.actorY" />
          <line class="diagram-frame" :x1="planDiagram.frameLeft" :y1="planDiagram.actorY - 16" :x2="planDiagram.frameRight" :y2="planDiagram.actorY - 16" />
          <polygon class="diagram-cone" :points="planDiagram.cone" />
          <rect class="diagram-camera" :x="planDiagram.cameraX - 11" :y="planDiagram.cameraY - 8" width="22" height="16" rx="3" />
          <text class="diagram-label" :x="planDiagram.cameraX" :y="planDiagram.cameraY + 26" text-anchor="middle">{{ t('storyboardV2.preview.directorBoardCameraLabel') }}</text>
          <text class="diagram-label" x="18" :y="planDiagram.actorY - 20">{{ t('storyboardV2.preview.directorBoardScreenLeft') }}</text>
          <text class="diagram-label" :x="planDiagram.width - 18" :y="planDiagram.actorY - 20" text-anchor="end">{{ t('storyboardV2.preview.directorBoardScreenRight') }}</text>
          <text class="diagram-note" x="18" :y="planDiagram.actorY + 26">{{ planDiagram.screenLeft }}</text>
          <text class="diagram-note" :x="planDiagram.width - 18" :y="planDiagram.actorY + 26" text-anchor="end">{{ planDiagram.screenRight }}</text>
          <g v-for="actor in planDiagram.actors" :key="actor.id">
            <circle :cx="actor.px" :cy="actor.py" r="13" :fill="['#e58a55', '#5e8bd6', '#6cae88', '#b47ad6'][actor.colorIndex]" />
            <text class="diagram-actor" :x="actor.px" :y="actor.py + 30" text-anchor="middle">{{ actor.name }}</text>
            <text v-if="actor.entrance || actor.exit" class="diagram-note" :x="actor.px" :y="actor.py - 20" text-anchor="middle">{{ actor.entrance ? t('storyboardV2.preview.directorBoardEntry') : '' }}{{ actor.exit ? t('storyboardV2.preview.directorBoardExit') : '' }}</text>
          </g>
        </svg>
        <p>{{ t('storyboardV2.preview.directorBoardPlanHint') }}</p>
      </figure>
      <figure>
        <figcaption>{{ t('storyboardV2.preview.directorBoardAngleTitle') }}</figcaption>
        <svg :viewBox="`0 0 ${angleDiagram.width} ${angleDiagram.height}`" role="img" :aria-label="t('storyboardV2.preview.directorBoardAngleTitle')">
          <line class="diagram-ground" :x1="32" :y1="angleDiagram.groundY" :x2="angleDiagram.width - 32" :y2="angleDiagram.groundY" />
          <line class="diagram-drop" :x1="angleDiagram.cameraX" :y1="angleDiagram.cameraY" :x2="angleDiagram.cameraX" :y2="angleDiagram.groundY" />
          <line class="diagram-drop" :x1="angleDiagram.targetX" :y1="angleDiagram.targetY" :x2="angleDiagram.targetX" :y2="angleDiagram.groundY" />
          <line class="diagram-sight" :x1="angleDiagram.cameraX" :y1="angleDiagram.cameraY" :x2="angleDiagram.targetX" :y2="angleDiagram.targetY" />
          <line class="diagram-level" :x1="angleDiagram.cameraX" :y1="angleDiagram.cameraY" :x2="angleDiagram.targetX" :y2="angleDiagram.cameraY" />
          <path class="diagram-arc" :d="angleDiagram.arcPath" />
          <rect class="diagram-camera" :x="angleDiagram.cameraX - 12" :y="angleDiagram.cameraY - 9" width="24" height="18" rx="3" />
          <circle class="diagram-target" :cx="angleDiagram.targetX" :cy="angleDiagram.targetY" r="10" />
          <text class="diagram-label" :x="angleDiagram.cameraX" :y="angleDiagram.groundY + 20" text-anchor="middle">{{ t('storyboardV2.preview.directorBoardCameraLabel') }}</text>
          <text class="diagram-label" :x="angleDiagram.labelX" :y="angleDiagram.labelY">{{ tiltText(selected.layout.camera.angleDegrees) }}</text>
          <text class="diagram-note" :x="angleDiagram.cameraX - 30" :y="angleDiagram.cameraY - 8" text-anchor="end">{{ selected.layout.camera.height.toFixed(2) }}m</text>
          <text class="diagram-note" :x="angleDiagram.targetX + 16" :y="angleDiagram.targetY - 8">{{ selected.layout.camera.targetHeight.toFixed(2) }}m</text>
          <text class="diagram-note" :x="angleDiagram.width - 40" :y="angleDiagram.groundY + 20" text-anchor="end">{{ t('storyboardV2.preview.directorBoardDistance') }} {{ selected.layout.camera.distance.toFixed(2) }}m</text>
        </svg>
        <p>{{ t('storyboardV2.preview.directorBoardAngleHint') }}</p>
      </figure>
    </div>

    <div v-if="cards.length" class="director-shot-cards">
      <button
        v-for="(card, index) in cards"
        :key="card.key"
        type="button"
        class="director-shot-card"
        :class="{ selected: index === selectedIndex }"
        :aria-pressed="index === selectedIndex"
        @click="selectShot(index)"
      >
        <span class="director-shot-thumb" :style="{ aspectRatio: normalizedAspect }">
          <img v-if="thumbs[index]" :src="thumbs[index]" alt="" />
          <span v-else class="director-shot-thumb-placeholder">{{ index + 1 }}</span>
          <img v-if="card.sketchUrl" :src="card.sketchUrl" class="director-shot-sketch-thumb" alt="" />
        </span>
        <span class="director-shot-card-body">
          <span class="director-shot-card-top">
            <strong>{{ t('storyboardV2.preview.directorBoardShotLabel', { n: index + 1 }) }}</strong>
            <span class="tag mono">{{ card.meta.sceneKey }}</span>
          </span>
          <span class="director-shot-card-meta">{{ sizeLabel(card.meta.shotSize) }} · {{ angleLabel(card.meta.angle) }} · {{ movementLabel(card.meta.movement) }} · {{ card.layout.camera.angleDegrees }}°</span>
          <span class="director-shot-card-purpose">{{ card.meta.purpose }}</span>
          <span class="director-shot-card-cast">{{ t('storyboardV2.preview.directorBoardCast') }} · {{ card.meta.cast.join('、') || '—' }}</span>
          <span class="director-shot-card-blocking">{{ card.entryExitText }} · {{ card.blockingText || t('storyboardV2.preview.directorBoardNoBlocking') }}</span>
        </span>
      </button>
    </div>

    <div v-if="cards.length" class="director-shot-schedule">
      <div class="director-shot-schedule-head">
        <h4>{{ t('storyboardV2.preview.directorBoardScheduleTitle') }}</h4>
        <span>{{ t('storyboardV2.preview.directorBoardScheduleHint') }}</span>
      </div>
      <div class="director-schedule-scroll">
        <div class="director-schedule-row is-head">
          <span>#</span>
          <span>{{ t('storyboardV2.preview.directorBoardScheduleScene') }}</span>
          <span>{{ t('storyboardV2.preview.directorBoardShotSize') }} / {{ t('storyboardV2.preview.directorBoardAngle') }}</span>
          <span>{{ t('storyboardV2.preview.directorBoardMovement') }}</span>
          <span>{{ t('storyboardV2.preview.directorBoardScreenLeft') }} / {{ t('storyboardV2.preview.directorBoardScreenRight') }}</span>
          <span>{{ t('storyboardV2.preview.directorBoardEntryExit') }}</span>
          <span>{{ t('storyboardV2.preview.directorBoardPurpose') }}</span>
        </div>
        <button
          v-for="(card, index) in cards"
          :key="`schedule-${card.key}`"
          type="button"
          class="director-schedule-row"
          :class="{ selected: index === selectedIndex }"
          :aria-pressed="index === selectedIndex"
          @click="selectShot(index)"
        >
          <span class="mono">#{{ index + 1 }}</span>
          <span class="mono">{{ card.meta.sceneKey }}</span>
          <span>{{ sizeLabel(card.meta.shotSize) }} / {{ angleLabel(card.meta.angle) }}</span>
          <span>{{ movementLabel(card.meta.movement) }}</span>
          <span :title="`${card.meta.screenLeft.join('、') || '—'} / ${card.meta.screenRight.join('、') || '—'}`">{{ card.meta.screenLeft.join('、') || '—' }} / {{ card.meta.screenRight.join('、') || '—' }}</span>
          <span :title="card.entryExitText">{{ card.entryExitText }}</span>
          <span :title="card.meta.purpose">{{ card.meta.purpose }}</span>
        </button>
      </div>
    </div>
  </section>
</template>

<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { buildDirectorStageLayout, facingYaw } from '~/utils/director-blocking-layout'

const props = defineProps({
  shots: { type: Array, default: () => [] },
  scenes: { type: Array, default: () => [] },
  aspectRatio: { type: String, default: '16:9' },
  sketchUrls: { type: Object, default: () => ({}) },
  characterModels: { type: Object, default: () => ({}) },
})

const { t } = useI18n()
const canvasRef = ref(null)
const stageHost = ref(null)
const selectedIndex = ref(0)
const viewMode = ref('stage')
const thumbs = ref([])
const error = ref('')

let THREE = null
let OrbitControls = null
let RoundedBoxGeometry = null
let GLTFLoader = null
const modelCache = new Map()
let renderer = null
let scene = null
let stageCamera = null
let shotCamera = null
let controls = null
let resizeObserver = null
let currentGroup = null
let mounted = true
let initialized = false

const normalizedAspect = computed(() => {
  const raw = String(props.aspectRatio || '16:9').trim()
  return /^\d+(\.\d+)?\s*:\s*\d+(\.\d+)?$/.test(raw) ? raw.replace(':', ' / ') : '16 / 9'
})

const aspectValue = computed(() => {
  const [width, height] = normalizedAspect.value.split('/').map(value => Number(value.trim()))
  return width && height ? width / height : 16 / 9
})

const sceneMap = computed(() => {
  const map = new Map()
  for (const scene of props.scenes || []) {
    if (scene?.sceneKey) map.set(scene.sceneKey, scene)
  }
  return map
})

const cards = computed(() => (props.shots || []).map((shot, index) => {
  const scene = sceneMap.value.get(shot?.sceneKey) || null
  const layout = buildDirectorStageLayout(shot, scene, { aspectRatio: props.aspectRatio })
  return {
    key: shot?.directorShotId || `shot-${index + 1}`,
    shot,
    layout,
    meta: layout.meta,
    blockingText: layout.meta.blockingText || '',
    entryExitText: entryExitTextOf(layout),
    sketchUrl: props.sketchUrls?.[shot?.directorShotId] || '',
  }
}))

const selected = computed(() => cards.value[selectedIndex.value] || null)

function tiltText(degrees) {
  const value = Number(degrees) || 0
  return value < 0
    ? t('storyboardV2.preview.directorBoardTiltUp', { n: Math.abs(value) })
    : t('storyboardV2.preview.directorBoardTiltDown', { n: value })
}

function tiltLabel(degrees) {
  return Number(degrees) < 0
    ? t('storyboardV2.preview.directorBoardTiltUpLabel')
    : t('storyboardV2.preview.directorBoardTilt')
}

function movementDetail(movement) {
  if (movement === 'follow') return t('storyboardV2.preview.directorBoardMovementFollowDetail')
  if (movement === 'push_in') return t('storyboardV2.preview.directorBoardMovementPushDetail')
  return t('storyboardV2.preview.directorBoardMovementStaticDetail')
}

const shotRecipe = computed(() => {
  const card = selected.value
  if (!card) return null
  const meta = card.meta
  const camera = card.layout.camera
  const left = `${meta.screenLeft.join('、') || '—'}${meta.screenLeftInferred ? `（${t('storyboardV2.preview.directorBoardInferred')}）` : ''}`
  const right = `${meta.screenRight.join('、') || '—'}${meta.screenRightInferred ? `（${t('storyboardV2.preview.directorBoardInferred')}）` : ''}`
  return {
    camera: t('storyboardV2.preview.directorBoardRecipeCamera', {
      size: sizeLabel(meta.shotSize),
      angle: angleLabel(meta.angle),
      height: camera.height.toFixed(2),
      distance: camera.distance.toFixed(2),
      tilt: tiltText(camera.angleDegrees),
      side: meta.cameraSide || '—',
    }),
    framing: t('storyboardV2.preview.directorBoardRecipeFraming', {
      left,
      right,
      shoulder: meta.foregroundShoulder
        ? t('storyboardV2.preview.directorBoardOverShoulderName', { name: meta.foregroundShoulder })
        : meta.angle === 'over_shoulder'
          ? t('storyboardV2.preview.directorBoardOverShoulderUnassigned')
          : t('storyboardV2.preview.directorBoardNoShoulder'),
      axis: meta.axisSide || (card.layout.axis ? t('storyboardV2.preview.directorBoardAxisDefault') : t('storyboardV2.preview.directorBoardAxisUnknown')),
    }),
    blocking: t('storyboardV2.preview.directorBoardRecipeBlocking', {
      entryExit: card.entryExitText,
      blocking: (card.blockingText || t('storyboardV2.preview.directorBoardNoBlocking')).replace(/[。；;]+$/, ''),
    }),
    movement: t('storyboardV2.preview.directorBoardRecipeMovement', {
      movement: movementLabel(meta.movement),
      detail: movementDetail(meta.movement),
    }),
  }
})

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value))
}

const planDiagram = computed(() => {
  const layout = selected.value?.layout
  if (!layout) return null
  const width = 620
  const height = 230
  const centerX = width / 2
  const actorY = 104
  const xScale = 76
  const zScale = 14
  const actors = layout.actors.map(actor => ({
    ...actor,
    px: centerX + actor.x * xScale,
    py: actorY + actor.z * zScale,
  }))
  const cameraX = clamp(centerX + layout.camera.position[0] * xScale, 32, width - 32)
  const cameraY = clamp(actorY + layout.camera.position[2] * zScale, actorY + 28, height - 24)
  const frameHalf = 148
  const frameLeftX = centerX - frameHalf
  const frameRightX = centerX + frameHalf
  const entryArrows = []
  for (const actor of actors) {
    const edgeX = actor.px < centerX ? frameLeftX - 26 : frameRightX + 26
    if (actor.entrance) entryArrows.push({ key: `entry-${actor.id}`, d: `M ${edgeX} ${actor.py} L ${actor.px} ${actor.py}` })
    if (actor.exit) entryArrows.push({ key: `exit-${actor.id}`, d: `M ${actor.px} ${actor.py} L ${edgeX} ${actor.py}` })
  }
  return {
    width,
    height,
    actorY,
    actors,
    cameraX,
    cameraY,
    cone: `${cameraX},${cameraY} ${frameLeftX},${actorY - 16} ${frameRightX},${actorY - 16}`,
    frameLeft: frameLeftX,
    frameRight: frameRightX,
    axisLeft: centerX - 175,
    axisRight: centerX + 175,
    screenLeft: (layout.meta.screenLeft || []).join('、') || '—',
    screenRight: (layout.meta.screenRight || []).join('、') || '—',
    entryArrows,
  }
})

const angleDiagram = computed(() => {
  const layout = selected.value?.layout
  if (!layout) return null
  const width = 620
  const height = 180
  const groundY = 146
  const cameraX = 82
  const targetX = 520
  const targetY = groundY - 44
  const cameraY = groundY - clamp(layout.camera.height, 0.4, 3.6) * 28
  const dx = targetX - cameraX
  const dy = targetY - cameraY
  const angle = Math.atan2(dy, dx)
  const radius = 66
  const startX = cameraX + radius
  const startY = cameraY
  const endX = cameraX + Math.cos(angle) * radius
  const endY = cameraY + Math.sin(angle) * radius
  return {
    width,
    height: 190,
    groundY,
    cameraX,
    cameraY,
    targetX,
    targetY,
    arcPath: `M ${startX} ${startY} A ${radius} ${radius} 0 0 1 ${endX.toFixed(2)} ${endY.toFixed(2)}`,
    labelX: cameraX + radius + 8,
    labelY: cameraY + Math.sin(angle / 2) * radius - 8,
  }
})

const sizeLabels = {
  wide: 'directorBoardWide',
  medium: 'directorBoardMedium',
  medium_close: 'directorBoardMediumClose',
  close_up: 'directorBoardCloseUp',
}
const angleLabels = {
  eye_level: 'directorBoardEyeLevel',
  high_angle: 'directorBoardHighAngle',
  low_angle: 'directorBoardLowAngle',
  over_shoulder: 'directorBoardOverShoulder',
}
const movementLabels = {
  static: 'directorBoardStatic',
  follow: 'directorBoardFollow',
  push_in: 'directorBoardPushIn',
}

function sizeLabel(value) {
  return t(`storyboardV2.preview.${sizeLabels[value] || sizeLabels.medium}`)
}

function angleLabel(value) {
  return t(`storyboardV2.preview.${angleLabels[value] || angleLabels.eye_level}`)
}

function movementLabel(value) {
  return t(`storyboardV2.preview.${movementLabels[value] || movementLabels.static}`)
}

function entryExitTextOf(layout) {
  if (!layout?.entryExitKnown) return t('storyboardV2.preview.directorBoardEntryUnrecorded')
  return layout.actors
    .filter(actor => actor.entrance || actor.exit)
    .map(actor => `${actor.name} ${actor.entrance ? t('storyboardV2.preview.directorBoardEntry') : ''}${actor.exit ? t('storyboardV2.preview.directorBoardExit') : ''}`.trim())
    .join('；')
}

async function ensureThree() {
  if (THREE) return
  THREE = await import('three')
  const controlsModule = await import('three/examples/jsm/controls/OrbitControls.js')
  OrbitControls = controlsModule.OrbitControls
  const roundedModule = await import('three/examples/jsm/geometries/RoundedBoxGeometry.js')
  RoundedBoxGeometry = roundedModule.RoundedBoxGeometry
  const gltfModule = await import('three/examples/jsm/loaders/GLTFLoader.js')
  GLTFLoader = gltfModule.GLTFLoader
}

function normalizeModelUrl(url) {
  const raw = String(url || '').trim()
  if (!raw) return ''
  return /^(https?:|data:|\/)/.test(raw) ? raw : `/${raw}`
}

async function preloadCharacterModels() {
  const urls = [...new Set(Object.values(props.characterModels || {}).filter(Boolean))]
  await Promise.all(urls.map(async (raw) => {
    if (modelCache.has(raw)) return
    try {
      const gltf = await new GLTFLoader().loadAsync(normalizeModelUrl(raw))
      const box = new THREE.Box3().setFromObject(gltf.scene)
      const size = box.getSize(new THREE.Vector3())
      modelCache.set(raw, { scene: gltf.scene, height: Math.max(0.9, size.y) })
    } catch {
      modelCache.set(raw, null)
    }
  }))
}

function cloneCharacterModel(rawUrl) {
  const cached = modelCache.get(rawUrl)
  if (!cached) return null
  const object = cached.scene.clone(true)
  object.traverse((child) => {
    if (!child.isMesh) return
    child.geometry = child.geometry.clone()
    child.material = Array.isArray(child.material)
      ? child.material.map(material => material.clone())
      : child.material.clone()
  })
  return { object, height: cached.height }
}

function themePalette() {
  const dark = typeof document !== 'undefined' && document.documentElement.dataset.theme === 'dark'
  return dark
    ? {
        dark: true,
        background: 0x0f1620,
        ground: 0x131c26,
        stage: 0x1e2a37,
        gridA: 0x2c3c4d,
        gridB: 0x1b2632,
        backdrop: 0x1a2837,
        text: '#edf2f7',
        accent: 0xf59e0b,
        rim: 0x7aa2ff,
      }
    : {
        dark: false,
        background: 0xe9eef4,
        ground: 0xd8e0e9,
        stage: 0xe2e9f1,
        gridA: 0xaebac7,
        gridB: 0xc8d2dc,
        backdrop: 0xd3dee9,
        text: '#1f2a36',
        accent: 0xe07a2a,
        rim: 0x8fa9d8,
      }
}

function disposeObject(object) {
  if (!object) return
  object.traverse?.((child) => {
    child.geometry?.dispose?.()
    const materials = Array.isArray(child.material) ? child.material : child.material ? [child.material] : []
    for (const material of materials) {
      material.map?.dispose?.()
      material.dispose?.()
    }
  })
}

function clearCurrentGroup() {
  if (!currentGroup || !scene) return
  scene.remove(currentGroup)
  disposeObject(currentGroup)
  currentGroup = null
}

function makeLabel(text, color, dotColor) {
  const canvas = document.createElement('canvas')
  canvas.width = 360
  canvas.height = 72
  const context = canvas.getContext('2d')
  context.fillStyle = 'rgba(10, 15, 22, 0.88)'
  context.beginPath()
  context.roundRect?.(4, 4, 352, 64, 18)
  context.fill()
  context.strokeStyle = 'rgba(255, 255, 255, 0.16)'
  context.lineWidth = 2
  context.stroke()
  if (dotColor) {
    context.fillStyle = dotColor
    context.beginPath()
    context.arc(34, 36, 7, 0, Math.PI * 2)
    context.fill()
  }
  let label = String(text).slice(0, 12)
  let fontSize = 27
  context.font = `600 ${fontSize}px system-ui, -apple-system, sans-serif`
  while (context.measureText(label).width > 270 && fontSize > 16) {
    fontSize -= 2
    context.font = `600 ${fontSize}px system-ui, -apple-system, sans-serif`
  }
  context.fillStyle = color
  context.textAlign = 'center'
  context.textBaseline = 'middle'
  context.fillText(label, 190, 37)
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  const material = new THREE.SpriteMaterial({ map: texture, transparent: true, depthTest: false })
  const sprite = new THREE.Sprite(material)
  sprite.scale.set(1.4, 0.28, 1)
  sprite.position.set(0, 2.02, 0)
  return sprite
}

function makeShadowTexture() {
  const canvas = document.createElement('canvas')
  canvas.width = 128
  canvas.height = 128
  const context = canvas.getContext('2d')
  const gradient = context.createRadialGradient(64, 64, 4, 64, 64, 62)
  gradient.addColorStop(0, 'rgba(0, 0, 0, 0.55)')
  gradient.addColorStop(0.55, 'rgba(0, 0, 0, 0.2)')
  gradient.addColorStop(1, 'rgba(0, 0, 0, 0)')
  context.fillStyle = gradient
  context.fillRect(0, 0, 128, 128)
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  return texture
}

function makeGlowTexture() {
  const canvas = document.createElement('canvas')
  canvas.width = 256
  canvas.height = 256
  const context = canvas.getContext('2d')
  const gradient = context.createRadialGradient(128, 128, 12, 128, 128, 124)
  gradient.addColorStop(0, 'rgba(255, 226, 178, 0.55)')
  gradient.addColorStop(0.5, 'rgba(255, 205, 150, 0.18)')
  gradient.addColorStop(1, 'rgba(255, 190, 120, 0)')
  context.fillStyle = gradient
  context.fillRect(0, 0, 256, 256)
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  return texture
}

const ACTOR_HAIR = [0x2a211c, 0x3b2a1f, 0x202833, 0x3a2320]

function makeActor(actor, palette, index, model = null) {
  const group = new THREE.Group()
  const color = new THREE.Color([0xf09a5c, 0x6fa4ea, 0x7fc59b, 0xc38fe0, 0xd9b45a][index % 5])
  function add(mesh, x, y, z) {
    mesh.position.set(x, y, z)
    group.add(mesh)
    return mesh
  }
  if (model) group.add(model.object)
  if (!model) {
  const cloth = new THREE.MeshStandardMaterial({ color, roughness: 0.62, metalness: 0.02 })
  const clothShade = new THREE.MeshStandardMaterial({ color: color.clone().multiplyScalar(0.55), roughness: 0.72 })
  const skin = new THREE.MeshStandardMaterial({ color: 0xf0c6a3, roughness: 0.78 })
  const hair = new THREE.MeshStandardMaterial({ color: ACTOR_HAIR[index % ACTOR_HAIR.length], roughness: 0.62 })
  const shoe = new THREE.MeshStandardMaterial({ color: 0x20262e, roughness: 0.6 })
  const dark = new THREE.MeshStandardMaterial({ color: 0x2a3038, roughness: 0.5, metalness: 0.2 })

  for (const side of [-1, 1]) {
    add(new THREE.Mesh(new THREE.CapsuleGeometry(0.068, 0.6, 6, 16), clothShade), side * 0.085, 0.45, 0)
    add(new THREE.Mesh(new RoundedBoxGeometry(0.12, 0.07, 0.24, 2, 0.02), shoe), side * 0.085, 0.045, 0.04)
  }
  const hips = add(new THREE.Mesh(new THREE.CapsuleGeometry(0.145, 0.06, 6, 18), clothShade), 0, 0.84, 0)
  hips.scale.z = 0.84
  const belt = add(new THREE.Mesh(new THREE.TorusGeometry(0.172, 0.013, 8, 28), dark), 0, 0.95, 0)
  belt.rotation.x = Math.PI / 2
  belt.scale.z = 0.84
  const torso = add(new THREE.Mesh(new THREE.CapsuleGeometry(0.17, 0.18, 8, 22), cloth), 0, 1.08, 0)
  torso.scale.set(1.06, 1, 0.8)
  for (const side of [-1, 1]) {
    add(new THREE.Mesh(new THREE.SphereGeometry(0.085, 18, 12), cloth), side * 0.18, 1.24, 0)
    const arm = add(new THREE.Mesh(new THREE.CapsuleGeometry(0.05, 0.34, 6, 16), clothShade), side * 0.235, 1.02, 0.01)
    arm.rotation.z = side * -0.14
    add(new THREE.Mesh(new THREE.SphereGeometry(0.055, 14, 10), skin), side * 0.255, 0.8, 0.02)
  }
  add(new THREE.Mesh(new THREE.CylinderGeometry(0.052, 0.058, 0.08, 14), skin), 0, 1.36, 0)
  const collar = add(new THREE.Mesh(new THREE.TorusGeometry(0.072, 0.014, 8, 24), clothShade), 0, 1.34, 0)
  collar.rotation.x = Math.PI / 2
  collar.scale.z = 0.86
  const head = add(new THREE.Mesh(new THREE.SphereGeometry(0.145, 32, 24), skin), 0, 1.485, 0)
  head.scale.set(0.96, 1.08, 0.96)
  add(new THREE.Mesh(new THREE.SphereGeometry(0.152, 24, 16, 0, Math.PI * 2, 0, Math.PI * 0.36), hair), 0, 1.49, -0.004)
  const hairBack = add(new THREE.Mesh(new THREE.SphereGeometry(0.135, 24, 16), hair), 0, 1.47, -0.07)
  hairBack.scale.set(0.95, 0.9, 0.6)
  const fringe = add(new THREE.Mesh(new THREE.SphereGeometry(0.07, 16, 12), hair), 0, 1.582, 0.105)
  fringe.scale.set(1.45, 0.32, 0.5)
  for (const side of [-1, 1]) {
    const ear = add(new THREE.Mesh(new THREE.SphereGeometry(0.026, 12, 8), skin), side * 0.139, 1.48, 0.004)
    ear.scale.z = 0.55
    const eye = add(new THREE.Mesh(new THREE.SphereGeometry(0.021, 12, 8), new THREE.MeshBasicMaterial({ color: 0xf8f4ee })), side * 0.055, 1.505, 0.129)
    eye.scale.z = 0.45
    const pupil = add(new THREE.Mesh(new THREE.SphereGeometry(0.0085, 10, 8), new THREE.MeshBasicMaterial({ color: 0x241a16 })), side * 0.055, 1.505, 0.142)
    pupil.scale.z = 0.5
  }
  const nose = add(new THREE.Mesh(new THREE.ConeGeometry(0.022, 0.06, 12), skin), 0, 1.472, 0.148)
  nose.rotation.x = Math.PI / 2
  add(new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.01, 0.008), new THREE.MeshBasicMaterial({ color: 0xc98778 })), 0, 1.435, 0.141)
  }

  const shadow = add(new THREE.Mesh(
    new THREE.PlaneGeometry(0.95, 0.95),
    new THREE.MeshBasicMaterial({ map: makeShadowTexture(), transparent: true, opacity: 0.55, depthWrite: false }),
  ), 0, 0.004, 0)
  shadow.rotation.x = -Math.PI / 2
  const marker = add(new THREE.Mesh(
    new THREE.RingGeometry(0.26, 0.31, 32),
    new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.5, side: THREE.DoubleSide }),
  ), 0, 0.008, 0)
  marker.rotation.x = -Math.PI / 2
  const label = makeLabel(
    actor.placeholder ? t('storyboardV2.preview.directorBoardPlaceholderCast') : actor.name,
    palette.text,
    `#${color.getHexString()}`,
  )
  label.position.y = model ? model.height + 0.28 : 2.02
  group.add(label)
  group.position.set(actor.x, 0, actor.z)
  const towardCamera = actor.facing === 'right' ? -0.8 : actor.facing === 'left' ? 0.8 : 0
  group.rotation.y = facingYaw(actor.facing) + towardCamera
  if (actor.foregroundShoulder) group.scale.setScalar(1.04)
  return group
}

function applyShotCamera(layout) {
  shotCamera.fov = layout.camera.fov
  shotCamera.aspect = aspectValue.value
  shotCamera.near = 0.1
  shotCamera.far = Math.max(5, layout.camera.distance * 1.7)
  shotCamera.position.set(...layout.camera.position)
  shotCamera.lookAt(new THREE.Vector3(...layout.camera.target))
  shotCamera.updateProjectionMatrix()
}

function makeAimLine(card, palette) {
  const geometry = new THREE.BufferGeometry().setFromPoints([
    new THREE.Vector3(...card.layout.camera.position),
    new THREE.Vector3(...card.layout.camera.target),
  ])
  const material = new THREE.LineDashedMaterial({ color: palette.accent, dashSize: 0.12, gapSize: 0.1, transparent: true, opacity: 0.32 })
  const line = new THREE.Line(geometry, material)
  line.computeLineDistances()
  return line
}

function makeCameraRig(card, palette) {
  const group = new THREE.Group()
  group.position.set(...card.layout.camera.position)
  group.lookAt(new THREE.Vector3(...card.layout.camera.target))
  const bodyMaterial = new THREE.MeshStandardMaterial({ color: 0x4a5563, roughness: 0.44, metalness: 0.16 })
  const metalMaterial = new THREE.MeshStandardMaterial({ color: 0x67727f, roughness: 0.32, metalness: 0.45 })
  const accentMaterial = new THREE.MeshStandardMaterial({ color: palette.accent, roughness: 0.42, metalness: 0.12 })
  group.add(new THREE.Mesh(new RoundedBoxGeometry(0.34, 0.22, 0.4, 3, 0.03), bodyMaterial))
  const lens = new THREE.Mesh(new THREE.CylinderGeometry(0.085, 0.095, 0.14, 24), metalMaterial)
  lens.rotation.x = Math.PI / 2
  lens.position.z = 0.255
  group.add(lens)
  const ring = new THREE.Mesh(new THREE.TorusGeometry(0.09, 0.012, 8, 24), accentMaterial)
  ring.position.z = 0.326
  group.add(ring)
  const glass = new THREE.Mesh(new THREE.CircleGeometry(0.072, 24), new THREE.MeshBasicMaterial({ color: 0x10263a }))
  glass.position.z = 0.327
  group.add(glass)
  const topPlate = new THREE.Mesh(new RoundedBoxGeometry(0.16, 0.045, 0.1, 2, 0.014), accentMaterial)
  topPlate.position.set(-0.06, 0.132, -0.02)
  group.add(topPlate)
  const finder = new THREE.Mesh(new RoundedBoxGeometry(0.09, 0.055, 0.08, 2, 0.012), bodyMaterial)
  finder.position.set(0.13, 0.136, -0.02)
  group.add(finder)
  const tally = new THREE.Mesh(new THREE.SphereGeometry(0.014, 10, 8), new THREE.MeshBasicMaterial({ color: 0xff5a4f }))
  tally.position.set(-0.145, 0.12, 0.2)
  group.add(tally)
  const monitor = new THREE.Mesh(new RoundedBoxGeometry(0.2, 0.13, 0.012, 2, 0.008), bodyMaterial)
  monitor.position.set(0, 0, -0.207)
  group.add(monitor)
  const screen = new THREE.Mesh(new THREE.PlaneGeometry(0.16, 0.09), new THREE.MeshBasicMaterial({ color: 0x2f7f8c }))
  screen.position.set(0, 0, -0.214)
  screen.rotation.y = Math.PI
  group.add(screen)
  const backTally = new THREE.Mesh(new THREE.SphereGeometry(0.012, 10, 8), new THREE.MeshBasicMaterial({ color: 0xff5a4f }))
  backTally.position.set(0.14, 0.07, -0.214)
  group.add(backTally)
  return group
}

function makeCameraStand(card) {
  const [x, y, z] = card.layout.camera.position
  const height = Math.max(0.2, y - 0.14)
  const metalMaterial = new THREE.MeshStandardMaterial({ color: 0x4d5865, roughness: 0.38, metalness: 0.45 })
  const stand = new THREE.Group()
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.024, height, 10), metalMaterial)
  pole.position.set(x, height / 2, z - 0.08)
  stand.add(pole)
  const base = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.15, 0.03, 24), metalMaterial)
  base.position.set(x, 0.015, z - 0.08)
  stand.add(base)
  return stand
}

function makeMovementArrow(card, palette) {
  if (card.meta.movement === 'static') return null
  const origin = new THREE.Vector3(...card.layout.camera.position)
  const direction = new THREE.Vector3(...card.layout.camera.target).sub(origin).normalize()
  const length = card.meta.movement === 'push_in' ? Math.min(1.6, card.layout.camera.distance * 0.38) : 1.3
  return new THREE.ArrowHelper(direction, origin.clone().add(new THREE.Vector3(0, 0.36, 0)), length, palette.accent, 0.24, 0.13)
}

function makeEntryArrow(actor, palette) {
  const sign = actor.x > 0 ? 1 : -1
  const exitOnly = actor.exit && !actor.entrance
  const direction = new THREE.Vector3(exitOnly ? sign : -sign, 0, 0)
  const from = new THREE.Vector3(actor.x + (exitOnly ? 0 : sign * 1.5), 0.07, actor.z + 0.2)
  return new THREE.ArrowHelper(direction, from, 1.3, palette.accent, 0.18, 0.11)
}

function buildShotGroup(card, includeRig = true) {
  const group = new THREE.Group()
  const palette = themePalette()
  const glow = new THREE.Mesh(
    new THREE.PlaneGeometry(5.2, 3.6),
    new THREE.MeshBasicMaterial({
      map: makeGlowTexture(),
      transparent: true,
      opacity: palette.dark ? 0.28 : 0.16,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  )
  glow.rotation.x = -Math.PI / 2
  glow.position.y = 0.002
  glow.position.z = 0.2
  if (includeRig) group.add(glow)
  for (const [index, actor] of card.layout.actors.entries()) {
    const modelUrl = props.characterModels?.[actor.name]
    const model = modelUrl ? cloneCharacterModel(modelUrl) : null
    group.add(makeActor(actor, palette, index, model))
    if (includeRig && (actor.entrance || actor.exit)) group.add(makeEntryArrow(actor, palette))
  }
  if (includeRig) {
    if (card.layout.axis) {
      const { from, to } = card.layout.axis
      const geometry = new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(...from),
        new THREE.Vector3(...to),
      ])
      const material = new THREE.LineDashedMaterial({ color: palette.accent, dashSize: 0.12, gapSize: 0.12, transparent: true, opacity: 0.32 })
      const line = new THREE.Line(geometry, material)
      line.computeLineDistances()
      group.add(line)
    }
    const movementArrow = makeMovementArrow(card, palette)
    if (movementArrow) group.add(movementArrow)
    group.add(makeCameraRig(card, palette))
    group.add(makeCameraStand(card))
    group.add(makeAimLine(card, palette))
  }
  return group
}

function setupScene() {
  const palette = themePalette()
  scene = new THREE.Scene()
  scene.background = new THREE.Color(palette.background)
  scene.fog = new THREE.Fog(palette.background, 12, 26)

  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(36, 36),
    new THREE.MeshStandardMaterial({ color: palette.ground, roughness: 1, metalness: 0 }),
  )
  ground.rotation.x = -Math.PI / 2
  scene.add(ground)

  const stage = new THREE.Mesh(
    new THREE.CylinderGeometry(3.5, 3.56, 0.08, 64),
    new THREE.MeshStandardMaterial({ color: palette.stage, roughness: 0.92, metalness: 0.02 }),
  )
  stage.position.y = -0.04
  scene.add(stage)
  const stageRim = new THREE.Mesh(
    new THREE.RingGeometry(3.44, 3.49, 64),
    new THREE.MeshBasicMaterial({ color: palette.accent, transparent: true, opacity: 0.2, side: THREE.DoubleSide }),
  )
  stageRim.rotation.x = -Math.PI / 2
  stageRim.position.y = 0.006
  scene.add(stageRim)

  const grid = new THREE.GridHelper(24, 24, palette.gridA, palette.gridB)
  grid.position.y = 0.004
  grid.material.transparent = true
  grid.material.opacity = 0.24
  scene.add(grid)

  const backdrop = new THREE.Mesh(
    new THREE.PlaneGeometry(18, 8),
    new THREE.MeshBasicMaterial({ color: palette.backdrop, transparent: true, opacity: 0.5 }),
  )
  backdrop.position.set(0, 3.6, -6)
  scene.add(backdrop)

  const hemi = new THREE.HemisphereLight(0xffffff, palette.ground, 1.9)
  scene.add(hemi)
  const key = new THREE.DirectionalLight(0xfff3e2, 2.7)
  key.position.set(4.5, 7, 5.5)
  scene.add(key)
  const rim = new THREE.DirectionalLight(palette.rim, 1.6)
  rim.position.set(-5, 4, -5)
  scene.add(rim)
  const fill = new THREE.DirectionalLight(0xffd9b8, 1.1)
  fill.position.set(-2.5, 3, 6)
  scene.add(fill)

  stageCamera = new THREE.PerspectiveCamera(35, 16 / 9, 0.1, 100)
  stageCamera.position.set(4.0, 2.7, 7.2)
  stageCamera.lookAt(new THREE.Vector3(0, 1.0, 0))
  shotCamera = new THREE.PerspectiveCamera(48, 16 / 9, 0.1, 100)

  controls = new OrbitControls(stageCamera, canvasRef.value)
  controls.target.set(0, 1.0, 0)
  controls.enableDamping = false
  controls.enablePan = false
  controls.minDistance = 3
  controls.maxDistance = 16
  controls.maxPolarAngle = Math.PI * 0.48
  controls.addEventListener('change', () => {
    if (viewMode.value === 'stage') renderFrame()
  })
}

function renderFrame() {
  if (!renderer || !scene) return
  const canvas = canvasRef.value
  const width = canvas?.clientWidth || 1
  const height = canvas?.clientHeight || 1
  if (viewMode.value !== 'camera') {
    renderer.setScissorTest(false)
    renderer.setViewport(0, 0, width, height)
    renderer.render(scene, stageCamera)
    return
  }
  const frame = stageHost.value?.querySelector('.director-shot-frame')
  if (!canvas || !frame) return
  const canvasRect = canvas.getBoundingClientRect()
  const frameRect = frame.getBoundingClientRect()
  const viewport = {
    x: Math.max(0, Math.round(frameRect.left - canvasRect.left)),
    y: Math.max(0, Math.round(canvasRect.bottom - frameRect.bottom)),
    width: Math.max(1, Math.round(frameRect.width)),
    height: Math.max(1, Math.round(frameRect.height)),
  }
  renderer.setScissorTest(false)
  renderer.setClearColor(themePalette().background, 1)
  renderer.clear()
  renderer.setScissorTest(true)
  renderer.setScissor(viewport.x, viewport.y, viewport.width, viewport.height)
  renderer.setViewport(viewport.x, viewport.y, viewport.width, viewport.height)
  renderer.render(scene, shotCamera)
  renderer.setScissorTest(false)
  renderer.setViewport(0, 0, width, height)
}

function rebuildCurrent() {
  if (!scene || !shotCamera || !selected.value) {
    renderFrame()
    return
  }
  clearCurrentGroup()
  applyShotCamera(selected.value.layout)
  currentGroup = buildShotGroup(selected.value, viewMode.value === 'stage')
  scene.add(currentGroup)
  renderFrame()
}

async function renderThumbnails() {
  if (!cards.value.length) {
    thumbs.value = []
    return
  }
  const width = 360
  const height = Math.max(200, Math.round(width / aspectValue.value))
  const canvas = document.createElement('canvas')
  const rendererForThumbs = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, preserveDrawingBuffer: true })
  rendererForThumbs.setPixelRatio(1)
  rendererForThumbs.setSize(width, height, false)
  rendererForThumbs.outputColorSpace = THREE.SRGBColorSpace
  rendererForThumbs.toneMapping = THREE.ACESFilmicToneMapping
  rendererForThumbs.toneMappingExposure = 1.18
  const urls = []
  try {
    for (const card of cards.value) {
      clearCurrentGroup()
      applyShotCamera(card.layout)
      const group = buildShotGroup(card, false)
      scene.add(group)
      rendererForThumbs.render(scene, shotCamera)
      urls.push(canvas.toDataURL('image/webp', 0.82))
      scene.remove(group)
      disposeObject(group)
    }
  } finally {
    rendererForThumbs.dispose()
    rendererForThumbs.forceContextLoss?.()
  }
  thumbs.value = urls
}

function resize() {
  if (!renderer || !stageHost.value || !stageCamera || !shotCamera) return
  const rect = stageHost.value.getBoundingClientRect()
  const width = Math.max(1, Math.round(rect.width))
  const height = Math.max(1, Math.round(rect.height))
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
  renderer.setSize(width, height, false)
  stageCamera.aspect = width / height
  stageCamera.updateProjectionMatrix()
  shotCamera.aspect = aspectValue.value
  shotCamera.updateProjectionMatrix()
  rebuildCurrent()
}

async function initialize() {
  if (initialized || !canvasRef.value || !stageHost.value || !mounted) return
  initialized = true
  try {
    await ensureThree()
    if (!mounted || !canvasRef.value || !stageHost.value) return
    renderer = new THREE.WebGLRenderer({
      canvas: canvasRef.value,
      antialias: true,
      alpha: true,
      preserveDrawingBuffer: true,
    })
    renderer.outputColorSpace = THREE.SRGBColorSpace
    renderer.toneMapping = THREE.ACESFilmicToneMapping
    renderer.toneMappingExposure = 1.18
    setupScene()
    resizeObserver = new ResizeObserver(() => resize())
    resizeObserver.observe(stageHost.value)
    await preloadCharacterModels()
    await renderThumbnails()
    resize()
  } catch (err) {
    error.value = t('storyboardV2.preview.directorBoardWebGL')
  }
}

function dispose() {
  mounted = false
  resizeObserver?.disconnect()
  resizeObserver = null
  controls?.dispose()
  controls = null
  clearCurrentGroup()
  for (const entry of modelCache.values()) {
    if (entry?.scene) disposeObject(entry.scene)
  }
  modelCache.clear()
  disposeObject(scene)
  scene = null
  renderer?.dispose()
  renderer?.forceContextLoss?.()
  renderer = null
}

function selectShot(index) {
  if (index < 0 || index >= cards.value.length) return
  selectedIndex.value = index
  viewMode.value = 'stage'
  if (controls) controls.enabled = true
  rebuildCurrent()
}

function setView(mode) {
  const next = mode === 'camera' ? 'camera' : 'stage'
  if (viewMode.value === next || !selected.value) return
  viewMode.value = next
  if (controls) controls.enabled = next === 'stage'
  if (next === 'camera') {
    clearCurrentGroup()
    applyShotCamera(selected.value?.layout || cards.value[0]?.layout)
    currentGroup = buildShotGroup(selected.value || cards.value[0], false)
    if (currentGroup) scene.add(currentGroup)
  } else {
    rebuildCurrent()
  }
  renderFrame()
}

watch(
  () => [props.shots.map(shot => shot?.directorShotId || '').join('|'), props.aspectRatio, JSON.stringify(props.characterModels || {})].join('::'),
  () => {
    selectedIndex.value = 0
    viewMode.value = 'stage'
    if (initialized) {
      void nextTick().then(async () => {
        try {
          await preloadCharacterModels()
          await renderThumbnails()
          resize()
        } catch {
          error.value = t('storyboardV2.preview.directorBoardWebGL')
        }
      })
    }
  },
)

onMounted(() => {
  void initialize()
})

onBeforeUnmount(dispose)
</script>

<style scoped>
.director-shot-board { display: flex; flex-direction: column; gap: 10px; min-width: 0; }
.director-board-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; }
.director-board-head h3 { margin: 0 0 3px; font-size: 12px; }
.director-board-head p { margin: 0; color: var(--text-2); font-size: 11px; line-height: 1.45; }
.director-board-views { display: flex; gap: 5px; flex: 0 0 auto; }
.director-shot-stage { position: relative; min-height: 320px; height: clamp(320px, 36vw, 430px); overflow: hidden; border: 1px solid var(--border); border-radius: 11px; background: var(--bg-2); }
.director-shot-canvas { display: block; width: 100%; height: 100%; touch-action: none; }
.director-shot-frame { position: absolute; top: 12px; bottom: 12px; left: 50%; transform: translateX(-50%); max-width: calc(100% - 24px); height: calc(100% - 24px); border: 1px solid rgba(255, 255, 255, 0.46); box-shadow: 0 0 0 9999px rgba(4, 8, 14, 0.14); pointer-events: none; }
.director-shot-hud { position: absolute; left: 14px; bottom: 14px; max-width: min(520px, calc(100% - 120px)); padding: 10px 12px; border: 1px solid rgba(255, 255, 255, 0.16); border-radius: 9px; background: rgba(12, 17, 24, 0.8); color: #f5f7fa; backdrop-filter: blur(8px); pointer-events: none; }
.director-shot-hud-top { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.director-shot-hud-top .tag { border-color: rgba(255, 255, 255, 0.18); background: rgba(255, 255, 255, 0.08); color: #f5f7fa; }
.director-shot-purpose { margin: 6px 0; font-size: 12px; line-height: 1.45; color: #f5f7fa; }
.director-shot-purpose-label { display: inline-block; margin-right: 6px; padding: 1px 5px; border-radius: 4px; background: rgba(255, 255, 255, 0.14); color: #c7d1dc; font-size: 10px; vertical-align: 1px; }
.director-shot-chips { display: flex; gap: 5px; flex-wrap: wrap; font-size: 10px; color: #c7d1dc; }
.director-shot-chips span { padding: 2px 6px; border-radius: 999px; background: rgba(255, 255, 255, 0.12); }
.director-shot-blocking { margin: 7px 0 0; font-size: 10px; line-height: 1.45; color: #d8e0e9; }
.director-shot-sketch-inset { position: absolute; top: 14px; right: 14px; width: 116px; padding: 4px; border: 1px solid rgba(255, 255, 255, 0.28); border-radius: 7px; background: rgba(9, 14, 20, 0.72); pointer-events: none; }
.director-shot-sketch-inset img { display: block; width: 100%; height: auto; border-radius: 4px; }
.director-shot-schematic { position: absolute; top: 14px; right: 14px; padding: 3px 7px; border-radius: 999px; background: rgba(12, 17, 24, 0.68); color: #dbe3eb; font-size: 10px; pointer-events: none; }
.director-shot-stage:has(.director-shot-sketch-inset) .director-shot-schematic { right: 142px; }
.director-shot-empty { position: absolute; inset: 0; display: grid; place-items: center; padding: 24px; color: var(--text-2); font-size: 12px; text-align: center; background: rgba(15, 20, 28, 0.22); }
.director-shot-empty.is-error { color: var(--error); }
/* 三维初始化失败时不要留一块巨大的灰板：收成一条提示，把镜头信息按普通卡片排在下面 */
.director-shot-stage.is-failed { display: grid; gap: 8px; height: auto; min-height: 0; padding: 12px; align-content: start; }
.director-shot-stage.is-failed .director-shot-canvas,
.director-shot-stage.is-failed .director-shot-frame,
.director-shot-stage.is-failed .director-shot-schematic { display: none; }
.director-shot-stage.is-failed .director-shot-empty.is-error { position: static; display: block; padding: 0; background: none; text-align: left; font-size: 11.5px; }
.director-shot-stage.is-failed .director-shot-hud { position: static; max-width: none; border-color: var(--border); background: var(--surface-soft); color: var(--text-1); padding: 9px 11px; }
.director-shot-stage.is-failed .director-shot-hud .tag { border-color: var(--border); background: var(--surface); color: var(--text-2); }
.director-shot-stage.is-failed .director-shot-purpose,
.director-shot-stage.is-failed .director-shot-blocking { color: var(--text-2); }
.director-shot-stage.is-failed .director-shot-purpose-label { background: var(--surface); color: var(--text-2); }
.director-shot-stage.is-failed .director-shot-chips { color: var(--text-3); }
.director-shot-stage.is-failed .director-shot-chips span { background: color-mix(in srgb, var(--accent) 8%, transparent); }
.director-shot-stage.is-failed .director-shot-sketch-inset { position: static; width: 100%; max-width: 200px; background: var(--surface); border-color: var(--border); }
.director-shot-facts { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 6px 12px; padding: 9px 11px; border: 1px solid var(--border); border-radius: 9px; background: var(--surface-soft); }
.director-shot-facts span { min-width: 0; overflow: hidden; color: var(--text-2); font-size: 10px; line-height: 1.45; text-overflow: ellipsis; white-space: nowrap; }
.director-shot-facts span.is-wide { grid-column: span 2; }
.director-shot-facts b { display: inline-block; min-width: 46px; margin-right: 5px; color: var(--text-3); font-weight: 500; }
.director-shot-note { margin: 0; color: var(--warning); font-size: 10px; line-height: 1.45; }
.director-shot-diagrams { display: grid; grid-template-columns: 1fr; gap: 8px; }
.director-shot-diagrams figure { min-width: 0; padding: 8px 10px 9px; border: 1px solid var(--border); border-radius: 9px; background: var(--surface-soft); }
.director-shot-diagrams figcaption { margin-bottom: 4px; color: var(--text-2); font-size: 11px; font-weight: 600; }
.director-shot-diagrams p { margin: 3px 0 0; color: var(--text-3); font-size: 10px; line-height: 1.4; }
.director-shot-diagrams svg { display: block; width: 100%; height: 190px; overflow: visible; }
.director-shot-diagrams figure:first-of-type svg { height: 230px; }
.diagram-axis, .diagram-frame, .diagram-level, .diagram-drop { fill: none; stroke: var(--border-strong); stroke-width: 1; stroke-dasharray: 4 4; }
.diagram-drop { stroke-dasharray: 3 4; opacity: 0.85; }
.diagram-ground { stroke: var(--border-strong); stroke-width: 1; }
.diagram-cone { fill: var(--accent-bg); stroke: var(--accent); stroke-width: 1; opacity: 0.75; }
.diagram-camera { fill: var(--accent); }
.diagram-target { fill: var(--accent); opacity: 0.72; }
.diagram-sight { stroke: var(--accent); stroke-width: 1.4; }
.diagram-arc { fill: none; stroke: var(--warning); stroke-width: 1.4; }
.diagram-entry-arrow { fill: none; stroke: var(--warning); stroke-width: 1.6; stroke-dasharray: 5 4; }
.diagram-label, .diagram-note, .diagram-actor { fill: var(--text-3); font-family: inherit; }
.diagram-label { font-size: 12px; }
.diagram-note { font-size: 10.5px; }
.diagram-actor { fill: var(--text-2); font-size: 11px; font-weight: 600; }
.director-shot-recipe { display: flex; flex-direction: column; gap: 4px; padding: 10px 12px; border: 1px solid var(--border); border-left: 3px solid var(--accent); border-radius: 9px; background: var(--surface-soft); }
.director-shot-recipe-head { display: flex; align-items: baseline; gap: 8px; flex-wrap: wrap; }
.director-shot-recipe-head strong { font-size: 12px; }
.director-shot-recipe-head span { color: var(--text-3); font-size: 10px; }
.director-shot-recipe p { margin: 0; color: var(--text-2); font-size: 11px; line-height: 1.55; }
.director-shot-recipe p b { display: inline-block; min-width: 66px; margin-right: 5px; color: var(--text-3); font-weight: 500; }
.director-coverage-sequence { padding-top: 5px; border-top: 1px dashed var(--border); color: var(--text-2); font-size: 11px; line-height: 1.6; }
.director-coverage-sequence b { display: inline-block; min-width: 66px; margin-right: 5px; color: var(--text-3); font-weight: 500; }
.director-shot-schedule { display: flex; flex-direction: column; gap: 6px; }
.director-shot-schedule-head { display: flex; align-items: baseline; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
.director-shot-schedule-head h4 { margin: 0; font-size: 12px; }
.director-shot-schedule-head span { color: var(--text-3); font-size: 10px; }
.director-schedule-scroll { overflow-x: auto; border: 1px solid var(--border); border-radius: 9px; background: var(--surface-raised); }
.director-schedule-row { display: grid; grid-template-columns: 34px 64px 100px 58px 150px 120px minmax(180px, 1fr); gap: 8px; align-items: center; min-width: 840px; width: 100%; padding: 7px 10px; border: 0; border-bottom: 1px solid var(--border); background: transparent; color: var(--text-2); font-size: 10px; line-height: 1.35; text-align: left; cursor: pointer; }
.director-schedule-row:last-child { border-bottom: 0; }
.director-schedule-row.is-head { position: sticky; top: 0; z-index: 1; color: var(--text-3); font-weight: 600; background: var(--surface-soft); cursor: default; }
.director-schedule-row:not(.is-head):hover, .director-schedule-row.selected { background: var(--accent-bg); }
.director-schedule-row span { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.director-schedule-row .mono { font-family: var(--font-mono); }
.director-shot-cards { display: grid; grid-template-columns: repeat(auto-fill, minmax(210px, 1fr)); gap: 8px; }
.director-shot-card { display: flex; flex-direction: column; gap: 7px; min-width: 0; padding: 0; overflow: hidden; text-align: left; border: 1px solid var(--border); border-radius: 9px; background: var(--surface-raised); color: var(--text-1); cursor: pointer; transition: border-color 0.15s ease, box-shadow 0.15s ease, transform 0.15s ease; }
.director-shot-card:hover { border-color: var(--accent); }
.director-shot-card.selected { border-color: var(--accent); box-shadow: 0 0 0 2px var(--accent-bg); }
.director-shot-thumb { position: relative; display: block; width: 100%; aspect-ratio: 16 / 9; overflow: hidden; background: #131a24; }
.director-shot-thumb img { display: block; width: 100%; height: 100%; object-fit: cover; }
.director-shot-thumb-placeholder { display: grid; place-items: center; width: 100%; height: 100%; color: #9aa9ba; font-size: 22px; font-weight: 700; }
.director-shot-sketch-thumb { position: absolute; right: 6px; bottom: 6px; width: 58px; height: 38px; object-fit: cover; border: 1px solid rgba(255, 255, 255, 0.55); border-radius: 4px; background: #111; }
.director-shot-card-body { display: flex; flex-direction: column; gap: 3px; padding: 0 9px 9px; min-width: 0; }
.director-shot-card-top { display: flex; align-items: center; justify-content: space-between; gap: 6px; }
.director-shot-card-top strong { font-size: 11px; }
.director-shot-card-meta, .director-shot-card-cast { overflow: hidden; color: var(--text-3); font-size: 10px; text-overflow: ellipsis; white-space: nowrap; }
.director-shot-card-purpose { display: -webkit-box; overflow: hidden; color: var(--text-2); font-size: 10px; line-height: 1.4; -webkit-box-orient: vertical; -webkit-line-clamp: 2; }
.director-shot-card-blocking { overflow: hidden; color: var(--text-3); font-size: 9px; line-height: 1.35; text-overflow: ellipsis; white-space: nowrap; }
@media (max-width: 744px) {
  .director-shot-facts { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .director-shot-facts span.is-wide { grid-column: span 2; }
  .director-shot-diagrams { grid-template-columns: 1fr; }
  .director-shot-diagrams svg { height: 150px; }
  .director-shot-diagrams figure:first-of-type svg { height: 180px; }
  .director-board-head { flex-direction: column; }
  .director-shot-stage { min-height: 280px; height: 300px; }
  .director-shot-hud { right: 12px; max-width: calc(100% - 24px); }
  .director-shot-sketch-inset { width: 86px; }
  .director-shot-cards { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .director-shot-card-body { padding: 0 7px 7px; }
}
</style>
