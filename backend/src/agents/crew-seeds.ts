import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { skillsManagerWorkspace, refreshSkillWorkspaces } from './skills.js'
import { loadKnowledgeIndex, createKnowledge, registerExistingKnowledge } from './knowledge.js'

/** Copy-once defaults; never replace an existing file, assignment or disabled entry. */
export async function ensureProfessionalCrewDefaults() {
  const fsm = skillsManagerWorkspace.filesystem!
  const templateRoot = process.env.HUOBAO_WORKSPACE_TEMPLATE
    || fileURLToPath(new URL('../../workspace/', import.meta.url))
  for (const id of ['photography', 'script-supervisor', 'action-director', 'effects-director', 'producer', 'sound-designer', 'editor']) {
    const target = `skills/${id}/SKILL.md`
    if (!await fsm.exists(target)) {
      const content = await fs.readFile(path.join(templateRoot, target), 'utf8')
      await fsm.writeFile(target, content, { recursive: true, overwrite: false })
    }
  }
  const index = await loadKnowledgeIndex()
  for (const [agent, id, name] of [
    ['photography', 'photography-opening', '起始构图与参考用途'],
    ['script_supervisor', 'script-supervision', '连戏证据与独立审核'],
    ['action_director', 'action-direction', '动作表演与镜头衔接'],
    ['effects_director', 'effects-direction', '特效时序与空间锚点'],
    ['producer', 'production-coordination', '制片派工与交付跟踪'],
    ['sound_designer', 'sound-production', '声音设计与混音交付'],
    ['editor', 'editing-production', '剪辑节奏与媒体依据'],
  ]) {
    // Existing assignments, including an intentional disabled assignment, are authoritative.
    if (index.items.some(item => item.agents.includes(agent) || item.id === id)) continue
    const target = `knowledge/${id}.md`
    if (await fsm.exists(target)) {
      await registerExistingKnowledge({ id, name, description: '', agents: [agent], required: true, enabled: true })
      continue
    }
    const content = await fs.readFile(path.join(templateRoot, target), 'utf8')
    await createKnowledge({ id, name, agents: [agent], required: true, enabled: true, content })
  }
  await refreshSkillWorkspaces()
}
