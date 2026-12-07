import { Hono } from 'hono'
import { db } from '../db/index.js'
import { success, badRequest } from '../utils/response.js'
import { crewDirectory } from '../agents/crew-directory.js'
import { validAgentTypes, DEFAULT_PROMPTS } from '../agents/index.js'
import { usesPublishedCrewProfile } from '../agents/crew-runtime.js'
import { projectProfileSelection, selectProjectProfile } from '../services/crew-profiles.js'
import { captureCrewPackage, validateCrewPackageModels } from '../agents/crew-package.js'
import { CrewConflict, profileState, saveProfileDraft, updateProfileDraftModelBindings, updateProfileDraftBudget, publishProfileWithValidation, readProfileVersion, selectProfileVersion } from '../services/crew-profiles.js'
import { listProfileTrials, runProfileTrial } from '../services/crew-profile-trials.js'

const app = new Hono()
app.post('/defaults', async c => {
  const { ensureProfessionalCrewDefaults } = await import('../agents/crew-seeds.js')
  const { ensureCrewProfilesPublished } = await import('../services/crew-defaults.js')
  await ensureProfessionalCrewDefaults()
  return success(c, await ensureCrewProfilesPublished())
})
app.get('/directory', c => success(c, { roles: crewDirectory, executors: validAgentTypes.map(type => ({ type, name: DEFAULT_PROMPTS[type].name })) }))
app.use('/:type/*', async (c, next) => {
  if (!validAgentTypes.includes(c.req.param('type')!)) return badRequest(c, '未知执行器')
  await next()
})
app.get('/:type/state', c => {
  const type = c.req.param('type')
  return success(c, { ...profileState(type), runtimeMode: usesPublishedCrewProfile(type) ? 'published_snapshot' : 'legacy_live' })
})
app.get('/:type/effective', c => success(c, readProfileVersion(c.req.param('type'))))
app.get('/:type/trials', c => success(c, listProfileTrials(c.req.param('type'))))
app.post('/:type/trials', async c => {
  try {
    const body = await c.req.json()
    return success(c, await runProfileTrial(c.req.param('type'), body.draft_revision, body.language, c.req.raw.signal))
  } catch (error) {
    if (error instanceof CrewConflict) return c.json({ code: 409, error_code: 'CREW_REVISION_CHANGED', message: error.message }, 409)
    return badRequest(c, (error as Error).message)
  }
})
app.get('/:type/projects/:dramaId', c => {
  try { return success(c, projectProfileSelection(Number(c.req.param('dramaId')), c.req.param('type'))) }
  catch (error) { return badRequest(c, (error as Error).message) }
})
app.put('/:type/projects/:dramaId', async c => {
  try {
    const body = await c.req.json()
    return success(c, selectProjectProfile(Number(c.req.param('dramaId')), c.req.param('type'), body.version_id, body.expected_generation))
  } catch (error) {
    if (error instanceof CrewConflict) return c.json({ code: 409, message: error.message }, 409)
    return badRequest(c, (error as Error).message)
  }
})
app.put('/:type/budget', async c => {
  try {
    const data = await c.req.json()
    return success(c, updateProfileDraftBudget(c.req.param('type')!, data.budget, data.expected_draft_revision))
  } catch (error) {
    if (error instanceof CrewConflict) return c.json({ code: 409, error_code: 'CREW_REVISION_CHANGED', message: error.message }, 409)
    return badRequest(c, (error as Error).message)
  }
})
app.put('/:type/model-bindings', async c => {
  try {
    const type = c.req.param('type')!
    const data = await c.req.json()
    const current = profileState(type)
    if (!current.draft || current.draft.revision !== data.expected_draft_revision) throw new CrewConflict('岗位设置已变化，请刷新后重试')
    await validateCrewPackageModels({ ...current.draft.content, model: '', modelBindings: data.model_bindings })
      const { publishProfile } = await import('../services/crew-profiles.js')
      const result = db.transaction(() => {
        const draft = updateProfileDraftModelBindings(type, data.model_bindings, data.expected_draft_revision)
        const published = publishProfile(type, draft.revision, current.head?.generation || 0, () => {})
        return { ...draft, ...published }
      })
      return success(c, result)
  } catch (error) {
    if (error instanceof CrewConflict) return c.json({ code: 409, error_code: 'CREW_REVISION_CHANGED', message: error.message }, 409)
    return badRequest(c, (error as Error).message)
  }
})
app.get('/:type/versions/:id', c => {
  try { return success(c, readProfileVersion(c.req.param('type'), Number(c.req.param('id')))) }
  catch (error) { return badRequest(c, (error as Error).message) }
})
for (const command of ['capture', 'publish', 'select'] as const) {
  app.post(`/:type/${command}`, async c => {
    try {
      const type = c.req.param('type')!
      const body = await c.req.json()
      if (command === 'capture') {
        const content = await captureCrewPackage(type)
        const existing = profileState(type).draft?.content
        if (existing?.modelBindings) content.modelBindings = existing.modelBindings
        if (existing?.budget) content.budget = existing.budget
        return success(c, saveProfileDraft(content, body.expected_draft_revision))
      }
      if (command === 'publish') {
        return success(c, await publishProfileWithValidation(type, body.draft_revision, body.expected_generation, validateCrewPackageModels))
      }
      return success(c, selectProfileVersion(type, body.version_id, body.expected_generation))
    } catch (error) {
      if (error instanceof CrewConflict) return c.json({ code: 409, error_code: 'CREW_REVISION_CHANGED', message: error.message }, 409)
      return badRequest(c, (error as Error).message)
    }
  })
}
export default app
