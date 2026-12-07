<template>
  <section class="delivery-quality" :aria-label="t('episode.deliveryReview.title')">
    <header class="delivery-quality-head">
      <div>
        <strong>{{ t('episode.deliveryReview.title') }}</strong>
        <p>{{ t('episode.deliveryReview.hint') }}</p>
      </div>
      <button type="button" class="btn btn-sm" :disabled="busy || loading" @click="load">
        <RefreshCw :size="13" :class="{ 'animate-spin': loading }" />
        {{ t('episode.deliveryReview.refresh') }}
      </button>
    </header>

    <p v-if="error" class="delivery-quality-error" role="alert">{{ error }}</p>
    <p v-if="loading && !films.length" role="status">{{ t('episode.deliveryReview.loading') }}</p>

    <label class="delivery-quality-field">
      <span>{{ t('episode.deliveryReview.film') }}</span>
      <select v-model.number="filmId">
        <option :value="null">{{ t('episode.deliveryReview.chooseFilm') }}</option>
        <option v-for="film in films" :key="film.id" :value="film.id">
          #{{ film.id }} {{ film.title || '' }}
        </option>
      </select>
    </label>

    <video v-if="selectedFilm?.url" :src="mediaUrl(selectedFilm.url)" controls preload="metadata" />

    <div v-if="quality && filmId" class="delivery-quality-state">
      <span>{{ t('episode.deliveryReview.fileHash') }}：<code>{{ quality.fileHash || '-' }}</code></span>
      <span>{{ t('episode.deliveryReview.exportVersion') }}：{{ selectedFilm?.export_id ? `#${selectedFilm.export_id}` : '-' }}</span>
      <span>{{ t('episode.deliveryReview.qualityRevision') }}：{{ quality.latest?.revision || 0 }}</span>
      <span :class="['delivery-confirmation', { confirmed: confirmation?.confirmed }]">
        <ShieldCheck :size="12" />
        {{ confirmation?.confirmed ? t('episode.deliveryReview.confirmed') : t('episode.deliveryReview.pending') }}
      </span>
    </div>

    <form v-if="filmId" class="delivery-quality-form" @submit.prevent="saveHint">
      <header>
        <strong>{{ t('episode.deliveryReview.reportTitle') }}</strong>
        <span>{{ t('episode.deliveryReview.reportHint') }}</span>
      </header>

      <div class="delivery-quality-grid">
        <label class="delivery-quality-field">
          <span>{{ t('episode.deliveryReview.storyboard') }}</span>
          <select v-model.number="draft.storyboardId" required>
            <option :value="null">{{ t('episode.deliveryReview.chooseStoryboard') }}</option>
            <option v-for="shot in storyboards" :key="shot.id" :value="shot.id">
              #{{ shot.storyboard_number }} · {{ shot.plan_unit_id || `storyboard:${shot.id}` }}
            </option>
          </select>
        </label>

        <label class="delivery-quality-field">
          <span>{{ t('episode.deliveryReview.responsibility') }}</span>
          <select v-model="draft.responsibility" required>
            <option v-for="role in responsibilities" :key="role" :value="role">
              {{ responsibilityLabel(role) }}
            </option>
          </select>
        </label>

        <label class="delivery-quality-field">
          <span>{{ t('episode.deliveryReview.startTimecode') }}</span>
          <input v-model="draft.start" inputmode="decimal" placeholder="00:12.500" required />
        </label>

        <label class="delivery-quality-field">
          <span>{{ t('episode.deliveryReview.endTimecode') }}</span>
          <input v-model="draft.end" inputmode="decimal" placeholder="00:15.000" />
        </label>
      </div>

      <label class="delivery-quality-field">
        <span>{{ t('episode.deliveryReview.expected') }}</span>
        <textarea v-model="draft.expected" rows="2" maxlength="4000" required />
      </label>

      <label class="delivery-quality-field">
        <span>{{ t('episode.deliveryReview.observed') }}</span>
        <textarea v-model="draft.observed" rows="2" maxlength="4000" required />
      </label>

      <fieldset class="delivery-quality-coverage">
        <legend>{{ t('episode.deliveryReview.coverage') }}</legend>
        <label v-for="dimension in dimensions" :key="dimension">
          <input v-model="draft.checkedDimensions" type="checkbox" :value="dimension" />
          <span>{{ dimensionLabel(dimension) }}</span>
        </label>
        <small>{{ t('episode.deliveryReview.coverageHint') }}</small>
      </fieldset>

      <label class="delivery-quality-reviewed">
        <input v-model="draft.mediaReviewed" type="checkbox" />
        <span>{{ t('episode.deliveryReview.mediaReviewed') }}</span>
      </label>

      <p v-if="formError" class="delivery-quality-error" role="status">{{ formError }}</p>
      <button type="submit" class="btn btn-sm" :disabled="busy || !canSave">
        <ClipboardCheck :size="13" />
        {{ t('episode.deliveryReview.save') }}
      </button>
    </form>

    <details v-if="quality?.latest" class="delivery-quality-report">
      <summary>{{ t('episode.deliveryReview.latestTitle', { n: quality.latest.revision }) }}</summary>
      <div v-if="latestReport" class="delivery-quality-report-body">
        <dl>
          <template v-if="latestReport.storyboardId">
            <dt>{{ t('episode.deliveryReview.storyboard') }}</dt>
            <dd>#{{ storyboardNumber(latestReport.storyboardId) }} · {{ latestReport.planShotId || latestReport.storyboardId }}</dd>
          </template>
          <template v-if="latestReport.timecode">
            <dt>{{ t('episode.deliveryReview.timecode') }}</dt>
            <dd>
              {{ formatPrecise(latestReport.timecode.startMs) }}
              <template v-if="latestReport.timecode.endMs != null"> - {{ formatPrecise(latestReport.timecode.endMs) }}</template>
            </dd>
          </template>
          <template v-if="latestReport.responsibility">
            <dt>{{ t('episode.deliveryReview.responsibility') }}</dt>
            <dd>{{ responsibilityLabel(latestReport.responsibility) }}</dd>
          </template>
          <template v-if="latestReport.expected">
            <dt>{{ t('episode.deliveryReview.expected') }}</dt>
            <dd>{{ latestReport.expected }}</dd>
          </template>
          <template v-if="latestReport.observed">
            <dt>{{ t('episode.deliveryReview.observed') }}</dt>
            <dd>{{ latestReport.observed }}</dd>
          </template>
          <template v-if="latestReport.checkedDimensions">
            <dt>{{ t('episode.deliveryReview.checked') }}</dt>
            <dd>{{ latestReport.checkedDimensions.map(dimensionLabel).join('、') }}</dd>
          </template>
          <template v-if="latestReport.uncheckedDimensions?.length">
            <dt>{{ t('episode.deliveryReview.unchecked') }}</dt>
            <dd>{{ latestReport.uncheckedDimensions.map(dimensionLabel).join('、') }}</dd>
          </template>
          <template v-if="latestReport.observedAt">
            <dt>{{ t('episode.deliveryReview.observedAt') }}</dt>
            <dd>{{ formatObservedAt(latestReport.observedAt) }}</dd>
          </template>
        </dl>
      </div>
      <pre v-else>{{ JSON.stringify(quality.latest.report, null, 2) }}</pre>
      <p class="delivery-quality-history">{{ t('episode.deliveryReview.historyCount', { n: quality.history?.length || 0 }) }}</p>
    </details>

    <section class="delivery-quality-confirm">
      <header>
        <strong>{{ t('episode.deliveryReview.confirmTitle') }}</strong>
        <p>{{ t('episode.deliveryReview.confirmHint') }}</p>
      </header>
      <label class="delivery-quality-field">
        <span>{{ t('episode.deliveryReview.confirmUser') }}</span>
        <input v-model="userId" maxlength="200" autocomplete="name" />
      </label>
      <button type="button" class="btn btn-primary" :disabled="busy || confirmation?.confirmed || !userId.trim()" @click="confirmDelivery">
        <Check :size="14" />
        {{ confirmation?.confirmed ? t('episode.deliveryReview.confirmedAction') : t('episode.deliveryReview.confirm') }}
      </button>
    </section>
  </section>
</template>

<script setup>
import { computed, reactive, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { Check, ClipboardCheck, RefreshCw, ShieldCheck } from 'lucide-vue-next'
import { api } from '~/composables/useApi'
import { mediaUrl } from '~/utils/edit-plan'
import { formatPrecise, parseClockMs } from '~/utils/edit-timecode'

const props = defineProps({ episodeId: { type: Number, required: true } })
const emit = defineEmits(['changed'])
const { t } = useI18n()

const dimensions = ['visual', 'dialogue', 'subtitles', 'timing', 'readability']
const responsibilities = [
  'storyboard_director',
  'action_director',
  'effects_director',
  'photography',
  'generation',
  'sound_designer',
  'voice_designer',
  'editor',
  'subtitle_editor',
  'producer',
]
const films = ref([])
const storyboards = ref([])
const filmId = ref(null)
const quality = ref(null)
const confirmation = ref(null)
const userId = ref('')
const busy = ref(false)
const loading = ref(false)
const error = ref('')
const draft = reactive({
  storyboardId: null,
  responsibility: 'storyboard_director',
  start: '',
  end: '',
  expected: '',
  observed: '',
  checkedDimensions: [],
  mediaReviewed: false,
})

const selectedFilm = computed(() => films.value.find(film => Number(film.id) === Number(filmId.value)) || null)
const latestReport = computed(() => {
  const report = quality.value?.latest?.report
  return report && typeof report === 'object' && !Array.isArray(report) ? report : null
})
const parsedStartMs = computed(() => parseClockMs(draft.start))
const parsedEndMs = computed(() => draft.end.trim() ? parseClockMs(draft.end) : null)
const formError = computed(() => {
  if (!draft.storyboardId) return t('episode.deliveryReview.errors.storyboard')
  if (!Number.isFinite(parsedStartMs.value)) return t('episode.deliveryReview.errors.start')
  if (parsedEndMs.value != null && !Number.isFinite(parsedEndMs.value)) return t('episode.deliveryReview.errors.end')
  if (parsedEndMs.value != null && parsedEndMs.value < parsedStartMs.value) return t('episode.deliveryReview.errors.range')
  if (draft.expected.trim().length < 2) return t('episode.deliveryReview.errors.expected')
  if (draft.observed.trim().length < 2) return t('episode.deliveryReview.errors.observed')
  if (!draft.checkedDimensions.length) return t('episode.deliveryReview.errors.coverage')
  if (!draft.mediaReviewed) return t('episode.deliveryReview.errors.reviewed')
  return ''
})
const canSave = computed(() => Boolean(quality.value?.fileHash) && !formError.value)
const selectedStoryboard = computed(() => storyboards.value.find(shot => Number(shot.id) === Number(draft.storyboardId)) || null)

function storedUserId() {
  if (typeof localStorage === 'undefined') return ''
  return localStorage.getItem('huobao.delivery.userId') || ''
}

function dimensionLabel(value) {
  return t(`episode.deliveryReview.dimensions.${value}`)
}

function responsibilityLabel(value) {
  return t(`episode.deliveryReview.responsibilities.${value}`)
}

function storyboardNumber(id) {
  return storyboards.value.find(shot => Number(shot.id) === Number(id))?.storyboard_number || id
}

function formatObservedAt(value) {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleString()
}

async function loadFilms() {
  const data = await api.get(`/episodes/${props.episodeId}/films`)
  films.value = data.films || []
  if (!filmId.value) {
    const current = data.current_film_id ?? data.currentFilmId
    filmId.value = films.value.find(film => Number(film.id) === Number(current))?.id || films.value[0]?.id || null
  }
}

async function loadStoryboards() {
  const data = await api.get(`/episodes/${props.episodeId}/storyboards`)
  storyboards.value = Array.isArray(data) ? data : []
}

async function load() {
  if (loading.value) return
  const episodeId = props.episodeId
  loading.value = true
  error.value = ''
  try {
    await Promise.all([loadFilms(), loadStoryboards()])
    if (episodeId !== props.episodeId) return
    if (!filmId.value) {
      quality.value = null
      confirmation.value = null
      return
    }
    const [hintState, confirmationState] = await Promise.all([
      api.get(`/episodes/${episodeId}/quality-hints?film_id=${filmId.value}`),
      api.get(`/episodes/${episodeId}/delivery-confirmation?film_id=${filmId.value}`),
    ])
    if (episodeId !== props.episodeId) return
    quality.value = hintState
    confirmation.value = confirmationState
  } catch (err) {
    if (episodeId === props.episodeId) error.value = err.message
  } finally {
    if (episodeId === props.episodeId) loading.value = false
  }
}

function resetReportDraft() {
  draft.start = ''
  draft.end = ''
  draft.expected = ''
  draft.observed = ''
  draft.checkedDimensions = []
  draft.mediaReviewed = false
}

async function saveHint() {
  if (busy.value || !filmId.value || !canSave.value || !selectedStoryboard.value) return
  busy.value = true
  error.value = ''
  try {
    const checked = dimensions.filter(item => draft.checkedDimensions.includes(item))
    await api.post(`/episodes/${props.episodeId}/quality-hints`, {
      filmId: filmId.value,
      exportId: selectedFilm.value?.export_id || null,
      fileHash: quality.value.fileHash,
      report: {
        source: 'user',
        storyboardId: Number(draft.storyboardId),
        planShotId: selectedStoryboard.value.plan_unit_id || null,
        timecode: {
          startMs: parsedStartMs.value,
          endMs: parsedEndMs.value,
        },
        expected: draft.expected.trim(),
        observed: draft.observed.trim(),
        responsibility: draft.responsibility,
        checkedDimensions: checked,
        uncheckedDimensions: dimensions.filter(item => !checked.includes(item)),
        mediaReviewed: true,
        observedAt: new Date().toISOString(),
      },
    })
    resetReportDraft()
    await load()
    emit('changed')
  } catch (err) {
    error.value = err.message
  } finally {
    busy.value = false
  }
}

async function confirmDelivery() {
  if (busy.value || !filmId.value || !userId.value.trim()) return
  busy.value = true
  error.value = ''
  try {
    const ticket = await api.post(`/episodes/${props.episodeId}/delivery-confirmation-ticket`, {
      filmId: filmId.value,
    })
    await api.post(`/episodes/${props.episodeId}/delivery-confirmation`, {
      ticket: ticket.ticket,
      userId: userId.value.trim(),
      idempotencyKey: crypto.randomUUID(),
    })
    if (typeof localStorage !== 'undefined') localStorage.setItem('huobao.delivery.userId', userId.value.trim())
    await load()
    emit('changed')
  } catch (err) {
    error.value = err.message
  } finally {
    busy.value = false
  }
}

watch(() => props.episodeId, () => {
  films.value = []
  storyboards.value = []
  filmId.value = null
  quality.value = null
  confirmation.value = null
  error.value = ''
  userId.value = storedUserId()
  resetReportDraft()
  load()
}, { immediate: true })

watch(filmId, (value, previous) => {
  if (value === previous) return
  quality.value = null
  confirmation.value = null
  resetReportDraft()
  load()
})
</script>

<style scoped>
.delivery-quality { display: grid; gap: 12px; padding: 14px; border: 1px solid var(--border); border-radius: 8px; background: var(--bg-1); }
.delivery-quality-head, .delivery-quality-state, .delivery-quality-confirm header { display: flex; gap: 10px; align-items: center; justify-content: space-between; flex-wrap: wrap; }
.delivery-quality-head p, .delivery-quality-confirm p { margin: 4px 0 0; color: var(--text-2); font-size: 11.5px; line-height: 1.5; }
.delivery-quality-field { display: grid; gap: 6px; min-width: 0; font-size: 12px; }
.delivery-quality-field input, .delivery-quality-field textarea, .delivery-quality-field select { width: 100%; box-sizing: border-box; padding: 8px; color: var(--text-0); background: var(--bg-0); border: 1px solid var(--border); border-radius: 4px; }
.delivery-quality-state { justify-content: flex-start; font-size: 11.5px; }
.delivery-quality-state code { overflow-wrap: anywhere; }
.delivery-confirmation { display: inline-flex; gap: 4px; align-items: center; padding: 3px 7px; border-radius: 999px; background: var(--bg-0); }
.delivery-confirmation.confirmed { color: #1b7f4a; background: #e9f7ef; }
.delivery-quality-error { margin: 0; color: #b42318; overflow-wrap: anywhere; }
.delivery-quality video { width: 100%; max-height: 340px; background: #000; }
.delivery-quality-form { display: grid; gap: 10px; padding: 12px; border: 1px solid var(--border); border-radius: 7px; background: var(--surface); }
.delivery-quality-form > header { display: flex; align-items: baseline; gap: 8px; flex-wrap: wrap; }
.delivery-quality-form > header span { color: var(--text-3); font-size: 11px; }
.delivery-quality-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }
.delivery-quality-coverage { display: flex; flex-wrap: wrap; gap: 8px 14px; margin: 0; padding: 10px; border: 1px solid var(--border); border-radius: 6px; }
.delivery-quality-coverage legend { padding: 0 4px; font-size: 12px; font-weight: 700; }
.delivery-quality-coverage label, .delivery-quality-reviewed { display: inline-flex; align-items: center; gap: 6px; font-size: 12px; }
.delivery-quality-coverage small { flex-basis: 100%; color: var(--text-3); line-height: 1.45; }
.delivery-quality-reviewed { padding: 2px 0; }
.delivery-quality-report { border-top: 1px solid var(--border); padding-top: 8px; font-size: 12px; }
.delivery-quality-report summary { cursor: pointer; font-weight: 700; }
.delivery-quality-report-body dl { display: grid; grid-template-columns: max-content minmax(0, 1fr); gap: 6px 12px; margin: 9px 0 0; }
.delivery-quality-report-body dt { color: var(--text-3); }
.delivery-quality-report-body dd { margin: 0; color: var(--text-1); white-space: pre-wrap; overflow-wrap: anywhere; }
.delivery-quality-report pre { max-height: 260px; overflow: auto; white-space: pre-wrap; overflow-wrap: anywhere; }
.delivery-quality-history { margin: 9px 0 0; color: var(--text-3); font-size: 11px; }
.delivery-quality-confirm { display: grid; gap: 10px; padding-top: 12px; border-top: 1px solid var(--border); }
@media (max-width: 640px) {
  .delivery-quality { padding: 11px; }
  .delivery-quality-head { align-items: stretch; flex-direction: column; }
  .delivery-quality-grid, .delivery-quality-report-body dl { grid-template-columns: 1fr; }
}
</style>
