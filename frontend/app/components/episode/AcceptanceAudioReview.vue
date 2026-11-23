<script setup>
import { useI18n } from 'vue-i18n'

defineProps({
  cues: { type: Array, default: () => [] },
  summary: { type: Object, default: () => ({}) },
  audioCueAction: { type: Function, required: true },
  reviewAudioCue: { type: Function, required: true },
})

const { t } = useI18n()
</script>

<template>
  <div v-if="cues.length" class="visual-check-audio">
    <div class="visual-check-row">
      <span class="visual-check-name">{{ t('episode.visualCheck.audioReview') }}</span>
      <span class="dim">{{ t('episode.visualCheck.audioReviewSummary', { total: cues.length, pending: cues.filter(cue => cue.status === 'pending').length }) }}</span>
      <span v-if="summary.meanVolumeDb != null || summary.maxVolumeDb != null" class="dim">{{ t('episode.visualCheck.audioLoudness', { mean: summary.meanVolumeDb ?? '—', peak: summary.maxVolumeDb ?? '—' }) }}</span>
    </div>
    <div v-for="cue in cues" :key="cue.cueKey" class="visual-check-audio-cue">
      <div>
        <span class="dim">{{ (cue.startMs / 1000).toFixed(2) }}-{{ (cue.endMs / 1000).toFixed(2) }}s</span>
        <strong>{{ cue.speaker }}</strong>
        <span>{{ cue.text }}</span>
        <span class="tag">{{ t(`episode.visualCheck.audioSource.${cue.source}`) }}</span>
      </div>
      <div class="visual-check-audio-meta">
        <span>{{ t('episode.visualCheck.audioSpeaker') }}：{{ t(`episode.visualCheck.audioMatch.${cue.speakerStatus}`) }}</span>
        <span>{{ t('episode.visualCheck.audioContent') }}：{{ t(`episode.visualCheck.audioMatch.${cue.contentStatus}`) }}</span>
        <span>{{ t('episode.visualCheck.audioTiming') }}：{{ t(`episode.visualCheck.audioMatch.${cue.timingStatus}`) }}</span>
        <span>{{ t('episode.visualCheck.audioOverlap') }}：{{ t(`episode.visualCheck.audioMatch.${cue.overlapStatus}`) }}</span>
        <select :value="audioCueAction(cue)" @change="reviewAudioCue(cue, $event.target.value, $event)">
          <option value="pending">{{ t('episode.visualCheck.audioAction.pending') }}</option>
          <option value="accepted">{{ t('episode.visualCheck.audioAction.accepted') }}</option>
          <option value="speaker_mismatch">{{ t('episode.visualCheck.audioAction.speakerMismatch') }}</option>
          <option value="content_mismatch">{{ t('episode.visualCheck.audioAction.contentMismatch') }}</option>
          <option value="timing_mismatch">{{ t('episode.visualCheck.audioAction.timingMismatch') }}</option>
          <option value="overlap_mismatch">{{ t('episode.visualCheck.audioAction.overlapMismatch') }}</option>
          <option value="retry">{{ t('episode.visualCheck.audioAction.retry') }}</option>
          <option value="rejected">{{ t('episode.visualCheck.audioAction.rejected') }}</option>
        </select>
      </div>
      <small v-if="cue.note">{{ cue.note }}</small>
    </div>
  </div>
</template>