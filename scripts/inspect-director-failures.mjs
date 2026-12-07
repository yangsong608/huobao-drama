import { createRequire } from 'node:module'
import { alignDirectorSourceReferences, sourceReferenceValid } from '../backend/src/services/director-source-references.ts'
const require = createRequire(new URL('../backend/package.json', import.meta.url))
const Database = require('better-sqlite3')
const database = new Database(process.env.HUOBAO_INSPECT_DB || 'C:/Users/Administrator/AppData/Roaming/HuobaoDrama/data/huobao.sqlite3', { readonly: true })
for (const row of database.prepare("SELECT * FROM storyboard_v2_plans WHERE plan_kind='director' ORDER BY id DESC LIMIT 10").all()) {
  const result = { id: row.id, episode: row.episode_id, stage: row.stage, status: row.status }
  const issues = JSON.parse(row.issues_json || '[]')
  result.issues = issues.reduce((counts, issue) => ({ ...counts, [issue.ruleId]: (counts[issue.ruleId] || 0) + 1 }), {})
  const raw = row.document_json || row.plan_json || row.content_json
  if (raw) {
    const value = JSON.parse(raw); const source = value.source?.snapshot || ''; const plan = value.plan || value
    const countInvalid = input => {
      let invalid = 0
      const visit = object => { if (!object || typeof object !== 'object') return; if (Array.isArray(object.sourceRefs)) invalid += object.sourceRefs.filter(ref => !sourceReferenceValid(ref, source)).length; for (const child of Object.values(object)) if (child && typeof child === 'object') visit(child) }
      visit(input); return invalid
    }
    if (row.stage === 'preproduction') result.referenceAlignment = { invalidBefore: countInvalid(plan), invalidAfter: countInvalid(alignDirectorSourceReferences(plan, source)), sourceLength: source.length }
  }
  console.log(JSON.stringify(result))
}
for (const row of database.prepare("SELECT key,value FROM app_settings WHERE key LIKE 'crew.director.review.%' ORDER BY updated_at DESC LIMIT 6").all()) {
  const value = JSON.parse(row.value)
  console.log(JSON.stringify({ key: row.key, qualityPassed: value.qualityPassed, attempts: value.attempts.map(attempt => ({ planId: attempt.planId, verdict: attempt.review?.verdict, issues: attempt.review?.issues?.length, repairFailed: attempt.repairFailed })) }))
}
database.close()
