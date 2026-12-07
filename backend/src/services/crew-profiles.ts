import { createHash } from 'node:crypto'
import { eq, desc, like } from 'drizzle-orm'
import { z } from 'zod'
import { db, schema } from '../db/index.js'
import { publishedCrewProfileTypes } from '../agents/crew-runtime.js'

const locale = z.object({
  requestedLanguage: z.enum(['zh', 'en', 'ja', 'ko']),
  effectivePromptLanguage: z.enum(['zh', 'en', 'ja', 'ko']),
  base: z.string().min(1), knowledge: z.string(), knowledgeIds: z.array(z.string()),
  skills: z.string(),
}).strict()
export const crewBudgetSchema = z.object({
  maxAttempts: z.number().int().min(1).max(10),
  monetary: z.object({ currency: z.enum(['CNY', 'USD']),
    scopeLimitMinor: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
    reservationMinor: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
    episodeLimitMinor: z.number().int().positive().max(Number.MAX_SAFE_INTEGER).optional(),
    projectLimitMinor: z.number().int().positive().max(Number.MAX_SAFE_INTEGER).optional(),
  }).strict().refine(value => value.reservationMinor <= value.scopeLimitMinor
    && (value.episodeLimitMinor === undefined || value.reservationMinor <= value.episodeLimitMinor)
    && (value.projectLimitMinor === undefined || value.reservationMinor <= value.projectLimitMinor), '单次预占不能超过范围预算').optional(),
}).strict()
export const crewPackageSchema = z.object({
  schemaVersion: z.union([z.literal(1), z.literal(2)]), agentType: z.string().min(1), roleId: z.string().min(1),
  model: z.string(), tools: z.array(z.string()), reviewerRoleId: z.string().min(1).nullable(),
  modelBindings: z.object({ textConfigId: z.number().int().positive().nullable(), imageConfigId: z.number().int().positive().nullable(), visionConfigId: z.number().int().positive().nullable(),
    textModel: z.string().optional(), visionModel: z.string().optional(), imageModel: z.string().optional() }).strict().optional(),
  capabilities: z.array(z.enum(['text', 'vision', 'audio'])),
  outputContract: z.string().min(1), rubric: z.string().min(1),
  examples: z.object({ pass: z.string().min(1), reject: z.string().min(1) }).strict(),
  budget: crewBudgetSchema,
  locales: z.object({ zh: locale, en: locale, ja: locale, ko: locale }).strict(),
}).strict()
export type CrewPackage = z.infer<typeof crewPackageSchema>
export class CrewConflict extends Error {}

export function profileState(agentType: string) {
  const draft = db.select().from(schema.crewProfileDrafts).where(eq(schema.crewProfileDrafts.agentType, agentType)).get() || null
  const head = db.select().from(schema.crewProfileHeads).where(eq(schema.crewProfileHeads.agentType, agentType)).get() || null
  const versions = db.select().from(schema.crewProfileVersions).where(eq(schema.crewProfileVersions.agentType, agentType)).orderBy(desc(schema.crewProfileVersions.revision)).all()
  return { draft: draft ? { ...draft, content: JSON.parse(draft.contentJson), contentJson: undefined } : null,
    head, versions: versions.map(({ contentJson, ...version }) => version) }
}

function expectedRevision(value: number) {
  if (!Number.isSafeInteger(value) || value < 0) throw new Error('expected revision must be a non-negative integer')
}

export function saveProfileDraft(content: CrewPackage, expected: number) {
  expectedRevision(expected)
  const parsed = crewPackageSchema.parse(content)
  return db.transaction(tx => {
    const old = tx.select().from(schema.crewProfileDrafts).where(eq(schema.crewProfileDrafts.agentType, parsed.agentType)).get()
    if ((old?.revision || 0) !== expected) throw new CrewConflict('草稿已变化，请重新读取后比较')
    const row = { agentType: parsed.agentType, revision: expected + 1, contentJson: JSON.stringify(parsed), updatedAt: new Date().toISOString() }
    tx.insert(schema.crewProfileDrafts).values(row).onConflictDoUpdate({ target: schema.crewProfileDrafts.agentType, set: row }).run()
    return { revision: row.revision }
  })
}

export function updateProfileDraftModelBindings(agentType: string, bindings: NonNullable<CrewPackage['modelBindings']>, expected: number) {
  expectedRevision(expected)
  const old = db.select().from(schema.crewProfileDrafts).where(eq(schema.crewProfileDrafts.agentType, agentType)).get()
  if (!old || old.revision !== expected) throw new CrewConflict('草稿已变化，请重新读取后比较')
  const content = crewPackageSchema.parse(JSON.parse(old.contentJson))
  const updated = crewPackageSchema.parse({ ...content, schemaVersion: 2, model: '', modelBindings: bindings })
  return saveProfileDraft(updated, expected)
}

export function updateProfileDraftBudget(agentType: string, budget: CrewPackage['budget'], expected: number) {
  expectedRevision(expected)
  const old = db.select().from(schema.crewProfileDrafts).where(eq(schema.crewProfileDrafts.agentType, agentType)).get()
  if (!old || old.revision !== expected) throw new CrewConflict('草稿已变化，请重新读取后比较')
  const content = crewPackageSchema.parse(JSON.parse(old.contentJson))
  return saveProfileDraft({ ...content, budget: crewBudgetSchema.parse(budget) }, expected)
}

export function publishProfile(agentType: string, draftRevision: number, generation: number, validate: (content: CrewPackage) => void) {
  expectedRevision(draftRevision)
  expectedRevision(generation)
  return db.transaction(tx => {
    const draft = tx.select().from(schema.crewProfileDrafts).where(eq(schema.crewProfileDrafts.agentType, agentType)).get()
    const head = tx.select().from(schema.crewProfileHeads).where(eq(schema.crewProfileHeads.agentType, agentType)).get()
    if (!draft || draft.revision !== draftRevision || (head?.generation || 0) !== generation) throw new CrewConflict('发布版本或草稿已变化，草稿已保留')
    const content = crewPackageSchema.parse(JSON.parse(draft.contentJson))
    if (content.agentType !== agentType) throw new Error('工作包岗位不匹配')
    validate(content)
    const last = tx.select().from(schema.crewProfileVersions).where(eq(schema.crewProfileVersions.agentType, agentType)).orderBy(desc(schema.crewProfileVersions.revision)).get()
    const createdAt = new Date().toISOString()
    const version = tx.insert(schema.crewProfileVersions).values({ agentType, revision: (last?.revision || 0) + 1, contentJson: draft.contentJson,
      contentHash: createHash('sha256').update(draft.contentJson).digest('hex'), createdAt }).returning().get()
    const selection = { agentType, generation: generation + 1, versionId: version.id, updatedAt: createdAt }
    tx.insert(schema.crewProfileHeads).values(selection).onConflictDoUpdate({ target: schema.crewProfileHeads.agentType, set: selection }).run()
    return { ...selection, revision: version.revision, contentHash: version.contentHash }
  })
}

export async function publishProfileWithValidation(agentType: string, draftRevision: number, generation: number,
  validate: (content: CrewPackage) => void | Promise<void>) {
  expectedRevision(draftRevision)
  expectedRevision(generation)
  const draft = db.select().from(schema.crewProfileDrafts).where(eq(schema.crewProfileDrafts.agentType, agentType)).get()
  const head = db.select().from(schema.crewProfileHeads).where(eq(schema.crewProfileHeads.agentType, agentType)).get()
  if (!draft || draft.revision !== draftRevision || (head?.generation || 0) !== generation) throw new CrewConflict('发布版本或草稿已变化，草稿已保留')
  const draftHash = createHash('sha256').update(draft.contentJson).digest('hex')
  const content = crewPackageSchema.parse(JSON.parse(draft.contentJson))
  if (content.agentType !== agentType) throw new Error('工作包岗位不匹配')
  await validate(content)
  return db.transaction(tx => {
    const latestDraft = tx.select().from(schema.crewProfileDrafts).where(eq(schema.crewProfileDrafts.agentType, agentType)).get()
    const latestHead = tx.select().from(schema.crewProfileHeads).where(eq(schema.crewProfileHeads.agentType, agentType)).get()
    if (!latestDraft || latestDraft.revision !== draftRevision || createHash('sha256').update(latestDraft.contentJson).digest('hex') !== draftHash
      || (latestHead?.generation || 0) !== generation) throw new CrewConflict('模型验证期间草稿或生效版已变化，草稿已保留')
    const last = tx.select().from(schema.crewProfileVersions).where(eq(schema.crewProfileVersions.agentType, agentType)).orderBy(desc(schema.crewProfileVersions.revision)).get()
    const createdAt = new Date().toISOString()
    const version = tx.insert(schema.crewProfileVersions).values({ agentType, revision: (last?.revision || 0) + 1, contentJson: latestDraft.contentJson,
      contentHash: draftHash, createdAt }).returning().get()
    const selection = { agentType, generation: generation + 1, versionId: version.id, updatedAt: createdAt }
    tx.insert(schema.crewProfileHeads).values(selection).onConflictDoUpdate({ target: schema.crewProfileHeads.agentType, set: selection }).run()
    return { ...selection, revision: version.revision, contentHash: version.contentHash }
  })
}

export function readProfileVersion(agentType: string, versionId?: number) {
  if (versionId !== undefined && (!Number.isSafeInteger(versionId) || versionId <= 0)) throw new Error('非法岗位版本ID')
  const selected = versionId ?? db.select().from(schema.crewProfileHeads).where(eq(schema.crewProfileHeads.agentType, agentType)).get()?.versionId
  if (!selected) return null
  const version = db.select().from(schema.crewProfileVersions).where(eq(schema.crewProfileVersions.id, selected)).get()
  if (!version || version.agentType !== agentType) throw new Error('岗位发布版不存在或不属于当前岗位')
  if (createHash('sha256').update(version.contentJson).digest('hex') !== version.contentHash) throw new Error('岗位工作包校验失败')
  return { ...version, content: crewPackageSchema.parse(JSON.parse(version.contentJson)) }
}

/** Runtime tool upgrades preserve published content, draft edits and immutable history. */
export function alignProfileTools(agentType: string, tools: string[]) {
  return db.transaction(tx => {
    const current = readProfileVersion(agentType)
    if (!current || JSON.stringify([...current.content.tools].sort()) === JSON.stringify([...tools].sort())) return false
    const content = crewPackageSchema.parse({ ...current.content, tools })
    const contentJson = JSON.stringify(content)
    const createdAt = new Date().toISOString()
    const head = tx.select().from(schema.crewProfileHeads).where(eq(schema.crewProfileHeads.agentType, agentType)).get()!
    const last = tx.select().from(schema.crewProfileVersions).where(eq(schema.crewProfileVersions.agentType, agentType))
      .orderBy(desc(schema.crewProfileVersions.revision)).get()!
    const next = tx.insert(schema.crewProfileVersions).values({ agentType, revision: last.revision + 1, contentJson,
      contentHash: createHash('sha256').update(contentJson).digest('hex'), createdAt }).returning().get()
    tx.update(schema.crewProfileHeads).set({ versionId: next.id, generation: head.generation + 1, updatedAt: createdAt })
      .where(eq(schema.crewProfileHeads.agentType, agentType)).run()
    const draft = tx.select().from(schema.crewProfileDrafts).where(eq(schema.crewProfileDrafts.agentType, agentType)).get()
    if (draft) {
      const draftContent = crewPackageSchema.parse({ ...JSON.parse(draft.contentJson), tools })
      tx.update(schema.crewProfileDrafts).set({ contentJson: JSON.stringify(draftContent), revision: draft.revision + 1, updatedAt: createdAt })
        .where(eq(schema.crewProfileDrafts.agentType, agentType)).run()
    }
    return true
  })
}

export function projectProfileSelection(dramaId: number, agentType: string) {
  if (!Number.isSafeInteger(dramaId) || dramaId <= 0) throw new Error('项目ID无效')
  const drama = db.select().from(schema.dramas).where(eq(schema.dramas.id, dramaId)).get()
  if (!drama || drama.deletedAt) throw new Error('项目不存在')
  const row = db.select().from(schema.appSettings).where(eq(schema.appSettings.key, `crew.project.${dramaId}.${agentType}`)).get()
  const selection = row ? z.object({ generation: z.number().int().nonnegative(), versionId: z.number().int().positive().nullable() })
    .strict().parse(JSON.parse(row.value)) : { generation: 0, versionId: null }
  const effective = readProfileVersion(agentType, selection.versionId ?? undefined)
  return { ...selection, effectiveVersionId: effective?.id ?? null, contentHash: effective?.contentHash ?? null }
}

export function selectProjectProfile(dramaId: number, agentType: string, versionId: number | null, generation: number) {
  expectedRevision(generation)
  return db.transaction(tx => {
    const current = projectProfileSelection(dramaId, agentType)
    if (current.generation !== generation) throw new CrewConflict('项目岗位选择已变化，请重新读取后比较')
    if (versionId !== null && !readProfileVersion(agentType, versionId)) throw new Error('岗位发布版不存在')
    const selection = { generation: generation + 1, versionId }
    const row = { key: `crew.project.${dramaId}.${agentType}`, value: JSON.stringify(selection), updatedAt: new Date().toISOString() }
    tx.insert(schema.appSettings).values(row).onConflictDoUpdate({ target: schema.appSettings.key, set: row }).run()
    return projectProfileSelection(dramaId, agentType)
  }, { behavior: 'immediate' })
}

export function readProjectProfile(agentType: string, dramaId?: number, versionId?: number) {
  if (versionId !== undefined) return readProfileVersion(agentType, versionId)
  if (!dramaId) return readProfileVersion(agentType)
  const row = db.select().from(schema.appSettings).where(eq(schema.appSettings.key, `crew.project.${dramaId}.${agentType}`)).get()
  if (!row) return readProfileVersion(agentType)
  return readProfileVersion(agentType, projectProfileSelection(dramaId, agentType).versionId ?? undefined)
}

export function captureProjectProfileVersions(dramaId: number): Record<string, number | null> {
  if (!Number.isSafeInteger(dramaId) || dramaId <= 0) return {}
  return db.transaction(() => {
    const prefix = `crew.project.${dramaId}.`
    const settings = db.select().from(schema.appSettings).where(like(schema.appSettings.key, `${prefix}%`)).all()
    const versions: Record<string, number | null> = Object.fromEntries(publishedCrewProfileTypes.map(type => [type, null]))
    for (const head of db.select().from(schema.crewProfileHeads).all()) versions[head.agentType] = head.versionId
    for (const row of settings) {
      const type = row.key.slice(prefix.length)
      versions[type] = projectProfileSelection(dramaId, type).effectiveVersionId
    }
    return versions
  })
}

export function selectProfileVersion(agentType: string, versionId: number, generation: number) {
  expectedRevision(generation)
  if (!Number.isSafeInteger(versionId) || versionId <= 0) throw new Error('非法岗位版本ID')
  return db.transaction(tx => {
    const version = readProfileVersion(agentType, versionId)
    if (!version) throw new Error('岗位发布版不存在')
    const head = tx.select().from(schema.crewProfileHeads).where(eq(schema.crewProfileHeads.agentType, agentType)).get()
    if ((head?.generation || 0) !== generation) throw new CrewConflict('生效版本已变化，请重新读取')
    const selection = { agentType, generation: generation + 1, versionId, updatedAt: new Date().toISOString() }
    tx.insert(schema.crewProfileHeads).values(selection).onConflictDoUpdate({ target: schema.crewProfileHeads.agentType, set: selection }).run()
    return selection
  })
}
