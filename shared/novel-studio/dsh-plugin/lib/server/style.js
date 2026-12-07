import { readFileSync } from 'node:fs';

const packs = JSON.parse(readFileSync(new URL('./style-packs.json', import.meta.url), 'utf8'));
const labels = { tone: '语调', pov: '叙述视角', pacing: '节奏', taboo: '禁忌', prompt: '写作手法', sample: '作者样本' };

function isLayer(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function hasValue(value) {
  return value !== undefined && value !== null
    && !(typeof value === 'string' && value.trim() === '')
    && !(Array.isArray(value) && value.length === 0);
}

/** Pass layers from least to most specific: global, world meta, world setting, novel setting. */
export function resolveStyle(...layers) {
  let result = {};
  for (const layer of layers) {
    if (!isLayer(layer)) continue;
    if (layer.inherit === false) result = {};
    for (const [key, value] of Object.entries(layer)) {
      if (hasValue(value)) {
        // Define own fields so unknown keys (including __proto__) remain data.
        Object.defineProperty(result, key, { value: structuredClone(value), enumerable: true, writable: true, configurable: true });
      }
    }
  }
  return result;
}

function display(value) {
  if (Array.isArray(value)) return value.map(display).join('；');
  return typeof value === 'object' ? JSON.stringify(value) : String(value);
}

/** Render local pack data only; this function never loads skills or calls a model. */
export function stylePrompt(style) {
  const resolved = resolveStyle(style);
  const ids = Array.isArray(resolved.skills) ? resolved.skills : typeof resolved.skills === 'string' ? [resolved.skills] : [];
  const sections = [];
  for (const id of new Set(ids.filter(id => typeof id === 'string' && id.trim()))) {
    const pack = Object.hasOwn(packs, id) ? packs[id] : undefined;
    if (!pack) {
      sections.push(`风格包 ${id}：未知 ID，无内容；不推测或伪造其规则。`);
      continue;
    }
    sections.push([
      `风格包 ${id}（${pack.name}）默认规则：`,
      ...['prompt', 'tone', 'pov', 'pacing', 'taboo'].filter(key => hasValue(pack[key])).map(key => `${labels[key]}：${display(pack[key])}`),
    ].join('\n'));
  }
  const manual = Object.entries(resolved).filter(([key]) => key !== 'skills' && key !== 'inherit');
  if (manual.length) {
    sections.push([
      '手工风格设置（优先于所有风格包默认规则；同一字段发生冲突时，以此处为准）：',
      ...manual.map(([key, value]) => `${Object.hasOwn(labels, key) ? labels[key] : key}：${display(value)}`),
    ].join('\n'));
  }
  if (!sections.length) return '';
  return [
    '【写作风格】',
    '只学习风格包的高层叙事手法，不复制原句、专名或独有桥段；所有表达、人物与设定以当前作品为准。包内具体意象仅作手法参考，不得据此搬入原作专名与设定。',
    ...sections,
  ].join('\n\n');
}
