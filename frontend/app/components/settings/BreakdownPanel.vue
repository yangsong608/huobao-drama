<template>
  <div class="settings-scroll">
    <div class="settings-head">
      <h2 class="settings-title">{{ t('settings.breakdown.title') }}</h2>
      <p class="settings-desc">{{ t('settings.breakdown.subtitle') }}</p>
    </div>

    <section class="card plan-guidance">
      <div class="guidance-head">
        <div>
          <span class="guidance-kicker">{{ t('settings.breakdown.planKicker') }}</span>
          <h3>{{ t('settings.breakdown.planTitle') }}</h3>
        </div>
        <span class="tag tag-success">{{ t('settings.breakdown.readOnly') }}</span>
      </div>
      <p class="guidance-intro">{{ t('settings.breakdown.planIntro') }}</p>

      <ol class="guidance-list">
        <li v-for="key in ruleKeys" :key="key">{{ t(`settings.breakdown.${key}`) }}</li>
      </ol>

      <dl class="guidance-facts">
        <div>
          <dt>{{ t('settings.breakdown.sceneRuleLabel') }}</dt>
          <dd>{{ t('settings.breakdown.sceneRule') }}</dd>
        </div>
        <div>
          <dt>{{ t('settings.breakdown.shotRuleLabel') }}</dt>
          <dd>{{ t('settings.breakdown.shotRule') }}</dd>
        </div>
        <div>
          <dt>{{ t('settings.breakdown.durationRuleLabel') }}</dt>
          <dd>{{ t('settings.breakdown.durationRule') }}</dd>
        </div>
        <div>
          <dt>{{ t('settings.breakdown.approvalRuleLabel') }}</dt>
          <dd>{{ t('settings.breakdown.approvalRule') }}</dd>
        </div>
      </dl>
    </section>
  </div>
</template>

<script setup>
import { useI18n } from 'vue-i18n'

const { t } = useI18n()
const ruleKeys = ['ruleScript', 'rulePlan', 'ruleSpecialists', 'ruleDownstream', 'ruleQuality']
</script>

<style scoped>
.settings-head { margin-bottom: 20px; }
.settings-title { font-size: 22px; font-weight: 800; letter-spacing: 0; }
.settings-desc { font-size: 13px; color: var(--text-2); margin-top: 6px; max-width: 780px; line-height: 1.7; }
.settings-scroll > * { max-width: 1080px; margin-left: auto; margin-right: auto; }
.plan-guidance { padding: 22px; }
.guidance-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 16px; }
.guidance-kicker { display: block; margin-bottom: 5px; color: var(--text-3); font-size: 11px; font-weight: 700; text-transform: uppercase; }
.guidance-head h3 { margin: 0; color: var(--text-0); font-size: 17px; }
.guidance-intro { margin: 12px 0 0; color: var(--text-2); font-size: 13px; line-height: 1.75; }
.guidance-list { margin: 18px 0 0; padding-left: 20px; display: grid; gap: 9px; color: var(--text-1); font-size: 13px; line-height: 1.7; }
.guidance-facts { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; margin: 20px 0 0; }
.guidance-facts > div { padding: 13px 14px; border: 1px solid var(--border); border-radius: 8px; background: var(--surface-2); }
.guidance-facts dt { color: var(--text-0); font-size: 12px; font-weight: 700; }
.guidance-facts dd { margin: 6px 0 0; color: var(--text-2); font-size: 12px; line-height: 1.65; }
@media (max-width: 760px) {
  .plan-guidance { padding: 18px; }
  .guidance-facts { grid-template-columns: 1fr; }
}
</style>
