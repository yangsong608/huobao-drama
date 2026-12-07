/**
 * Retired storyboardId-based specialist work orders.
 *
 * V3 specialist production is addressed by
 * `planId + planVersion + planShotId` in production-contracts.ts. Retaining
 * executable legacy methods here would permit a second writer and late
 * attachments after prompt approval.
 */
export type SpecialistRole = 'action' | 'effects'

function retired(): never {
  const error = new Error('旧落镜后专业工单已退役；武指与特效必须按 planId + planVersion + planShotId 提交并合入唯一计划') as Error & { code: string }
  error.code = 'GONE'
  throw error
}

export function listShotSpecialists(_storyboardId: number): never { return retired() }
export function approveSpecialistNeeds(_storyboardId: number, _raw: unknown): never { return retired() }
export async function reviewShotSpecialist(_storyboardId: number, _id: number, _revision: number): Promise<never> { return retired() }
export function requestShotSpecialist(_storyboardId: number, _raw: unknown): never { return retired() }
export function updateShotSpecialist(_storyboardId: number, _id: number, _raw: unknown): never { return retired() }
export async function generateShotSpecialist(
  _storyboardId: number,
  _id: number,
  _revision: number,
  _execute?: (...args: any[]) => Promise<{ text?: string }>,
): Promise<never> { return retired() }
export function markInterruptedSpecialists(): never { return retired() }
export function compileShotSpecialists(_storyboardId: number, _prompt: string): never { return retired() }
export function assertShotSpecialistsCurrent(_storyboardId: number, _snapshot: unknown): never { return retired() }
export async function ensureShotSpecialists(_storyboardId: number): Promise<never> { return retired() }
