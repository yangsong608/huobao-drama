/**
 * 角色 3D 白模生成
 *
 * 不依赖外部 3D 模型服务：从原文提取出的外观/妆造文本推导一套稳定的低模人形，
 * 输出 glTF 2.0（buffer 内嵌 base64），前端 Three.js 用 GLTFLoader 直接加载。
 * 这是示意图资产，不是写实角色重建；有 3D 时导演预演优先使用它，失败回退内置白模。
 */
import { projectStorageRelative } from './project-storage.js'

export interface CharacterModelSource {
  id?: number
  dramaId?: number
  name: string
  role?: string | null
  description?: string | null
  appearance?: string | null
  styling?: string | null
}

export interface ModelColor {
  r: number
  g: number
  b: number
  hex: number
}

export interface CharacterModelPalette {
  outfit: ModelColor
  outfitDark: ModelColor
  hair: ModelColor
  skin: ModelColor
  shoe: ModelColor
  belt: ModelColor
  eyeWhite: ModelColor
  pupil: ModelColor
  mouth: ModelColor
  scale: number
  height: number
}

interface GeometryData {
  positions: number[]
  normals: number[]
  indices: number[]
}

interface PartDefinition {
  name: string
  geometry: GeometryData
  material: string
  translation: [number, number, number]
  rotation?: [number, number, number, number]
  scale?: [number, number, number]
}

const OUTFIT_FALLBACKS = [0xb95b4a, 0x4f72b8, 0x4f8a63, 0x8a5fa8, 0xb08a3e, 0x5a6f7a]

function clampByte(value: number) {
  return Math.max(0, Math.min(255, Math.round(value)))
}

function srgbToLinear(channel: number): number {
  const c = channel / 255
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
}

function modelColor(hex: number): ModelColor {
  const r = (hex >> 16) & 255
  const g = (hex >> 8) & 255
  const b = hex & 255
  return { r: srgbToLinear(r), g: srgbToLinear(g), b: srgbToLinear(b), hex }
}

function darken(color: ModelColor, factor: number): ModelColor {
  const toHex = (value: number) => clampByte((value <= 0.0031308 ? value * 12.92 : 1.055 * value ** (1 / 2.4) - 0.055) * 255)
  const hex = (toHex(color.r * factor) << 16) | (toHex(color.g * factor) << 8) | toHex(color.b * factor)
  return modelColor(hex)
}

function stableHash(text: string): number {
  let hash = 0
  for (const char of text) hash = (hash * 31 + char.codePointAt(0)!) % 2147483647
  return Math.abs(hash)
}

const COLOR_WORDS: Array<{ pattern: RegExp; hex: number }> = [
  { pattern: /黑|墨|乌/, hex: 0x211b18 },
  { pattern: /白|银|雪/, hex: 0xe7e4de },
  { pattern: /红|朱|赤|绯/, hex: 0xb43a3a },
  { pattern: /蓝|靛|青/, hex: 0x4a6fb5 },
  { pattern: /绿|翠/, hex: 0x4d8a63 },
  { pattern: /黄|金/, hex: 0xd1a541 },
  { pattern: /粉|桃/, hex: 0xd58aa8 },
  { pattern: /紫/, hex: 0x7d5aa6 },
  { pattern: /灰/, hex: 0x7a7f87 },
  { pattern: /棕|褐|栗/, hex: 0x6b4a34 },
]

const CLOTHING_WORDS = /(羽绒服|外套|上衣|衬衫|T恤|卫衣|夹克|风衣|制服|旗袍|裙|袍|背心|马甲|大衣|棉袄|长衫|衣)/

function hairColor(text: string): number | null {
  const direct = /(黑|墨|乌|白|银|金|红|棕|栗|灰)[色]?(?:的)?(?:头发|发|长发|短发|卷发|直发)/.exec(text)
  if (direct) {
    const word = COLOR_WORDS.find(item => item.pattern.test(direct[1]))
    if (word) return word.hex
  }
  const reverse = /(?:头发|发型|发色)[^，。；\n]{0,6}(黑|墨|乌|白|银|金|红|棕|栗|灰)/.exec(text)
  if (reverse) {
    const word = COLOR_WORDS.find(item => item.pattern.test(reverse[1]))
    if (word) return word.hex
  }
  return null
}

function skinColor(text: string): number | null {
  if (/白皙|白净|雪白|瓷白/.test(text)) return 0xf0d2b8
  if (/小麦|蜜色|古铜/.test(text)) return 0xc98f63
  if (/黝黑|深色皮肤/.test(text)) return 0x9a6a48
  return null
}

function outfitColor(text: string): number | null {
  const colorToken = '(黑|墨|乌|白|银|雪|红|朱|赤|绯|蓝|靛|青|绿|翠|黄|金|粉|桃|紫|灰|棕|褐|栗)'
  const clothingToken = '(羽绒服|外套|上衣|衬衫|T恤|卫衣|夹克|风衣|制服|旗袍|裙子|裙|袍|背心|马甲|大衣|棉袄|长衫|衣)'
  const direct = new RegExp(`${colorToken}[色]?(?:的)?[^，。；\\n]{0,6}?${clothingToken}`).exec(text)
  if (direct) {
    const word = COLOR_WORDS.find(item => item.pattern.test(direct[1]))
    if (word) return word.hex
  }
  const reverse = new RegExp(`${clothingToken}[^，。；\\n]{0,4}?${colorToken}[色]?`).exec(text)
  if (reverse) {
    const word = COLOR_WORDS.find(item => item.pattern.test(reverse[2]))
    if (word) return word.hex
  }
  for (let index = 0; index < text.length; index++) {
    const window = text.slice(Math.max(0, index - 8), index + 16)
    if (!CLOTHING_WORDS.test(window)) continue
    let nearest: { distance: number; hex: number } | null = null
    for (const word of COLOR_WORDS) {
      const match = word.pattern.exec(window)
      if (match) {
        const distance = Math.abs(match.index - index)
        if (!nearest || distance < nearest.distance) nearest = { distance, hex: word.hex }
      }
    }
    if (nearest) return nearest.hex
  }
  return null
}

const CHINESE_DIGITS: Record<string, number> = {
  一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10,
}

function ageFromText(text: string): number | null {
  const arabic = /(\d{1,2})\s*岁/.exec(text)
  if (arabic) return Number(arabic[1])
  const chinese = /([一二三四五六七八九十]{1,3})\s*岁/.exec(text)
  if (!chinese) return null
  const raw = chinese[1]
  if (raw.length === 1) return CHINESE_DIGITS[raw] ?? null
  if (raw[0] === '十') return 10 + (CHINESE_DIGITS[raw[1]] || 0)
  if (raw[1] === '十') return (CHINESE_DIGITS[raw[0]] || 0) * 10 + (CHINESE_DIGITS[raw[2]] || 0)
  return null
}

export function pickCharacterPalette(character: CharacterModelSource): CharacterModelPalette {
  const text = [character.role, character.description, character.appearance, character.styling].filter(Boolean).join(' ')
  const hash = stableHash(character.name || 'character')
  const outfit = modelColor(outfitColor(text) ?? OUTFIT_FALLBACKS[hash % OUTFIT_FALLBACKS.length])
  const hairHex = hairColor(text) ?? (hash % 5 === 0 ? 0x3b2a1f : 0x211b18)
  const skinHex = skinColor(text) ?? 0xe8c4a4
  const age = ageFromText(text)
  let scale = 1
  if (age !== null) {
    if (age <= 12) scale = 0.8
    else if (age <= 15) scale = 0.88
    else if (age <= 17) scale = 0.95
  } else if (/孩童|小孩|女童|男童|幼童/.test(text)) {
    scale = 0.8
  }
  return {
    outfit,
    outfitDark: darken(outfit, 0.55),
    hair: modelColor(hairHex),
    skin: modelColor(skinHex),
    shoe: modelColor(0x23272e),
    belt: modelColor(0x2b2f36),
    eyeWhite: modelColor(0xf8f4ee),
    pupil: modelColor(0x241a16),
    mouth: modelColor(0xc98778),
    scale,
    height: Math.round(172 * scale) / 100,
  }
}

function box(width: number, height: number, depth: number): GeometryData {
  const x = width / 2
  const y = height / 2
  const z = depth / 2
  const faces: Array<{ normal: [number, number, number]; vertices: Array<[number, number, number]> }> = [
    { normal: [0, 0, 1], vertices: [[-x, -y, z], [x, -y, z], [x, y, z], [-x, y, z]] },
    { normal: [0, 0, -1], vertices: [[x, -y, -z], [-x, -y, -z], [-x, y, -z], [x, y, -z]] },
    { normal: [1, 0, 0], vertices: [[x, -y, z], [x, -y, -z], [x, y, -z], [x, y, z]] },
    { normal: [-1, 0, 0], vertices: [[-x, -y, -z], [-x, -y, z], [-x, y, z], [-x, y, -z]] },
    { normal: [0, 1, 0], vertices: [[-x, y, z], [x, y, z], [x, y, -z], [-x, y, -z]] },
    { normal: [0, -1, 0], vertices: [[-x, -y, -z], [x, -y, -z], [x, -y, z], [-x, -y, z]] },
  ]
  const positions: number[] = []
  const normals: number[] = []
  const indices: number[] = []
  for (const face of faces) {
    const base = positions.length / 3
    for (const vertex of face.vertices) {
      positions.push(...vertex)
      normals.push(...face.normal)
    }
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3)
  }
  return { positions, normals, indices }
}

function cylinder(radiusTop: number, radiusBottom: number, height: number, segments = 12): GeometryData {
  const half = height / 2
  const positions: number[] = []
  const normals: number[] = []
  const indices: number[] = []
  for (let index = 0; index < segments; index++) {
    const angle = (index / segments) * Math.PI * 2
    const next = ((index + 1) / segments) * Math.PI * 2
    const ring: Array<[number, number, number]> = [
      [angle, radiusTop, half],
      [next, radiusTop, half],
      [next, radiusBottom, -half],
      [angle, radiusBottom, -half],
    ]
    for (const [a, r, y] of ring) {
      const nx = Math.cos(a)
      const nz = Math.sin(a)
      positions.push(nx * r, y, nz * r)
      normals.push(nx, 0, nz)
    }
    const base = positions.length / 3 - 4
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3)
  }
  for (const [sign, radius] of [[1, radiusTop], [-1, radiusBottom]] as const) {
    const centerIndex = positions.length / 3
    positions.push(0, sign * half, 0)
    normals.push(0, sign, 0)
    for (let index = 0; index <= segments; index++) {
      const angle = (index / segments) * Math.PI * 2
      positions.push(Math.cos(angle) * radius, sign * half, Math.sin(angle) * radius)
      normals.push(0, sign, 0)
    }
    for (let index = 0; index < segments; index++) {
      if (sign > 0) indices.push(centerIndex, centerIndex + index + 2, centerIndex + index + 1)
      else indices.push(centerIndex, centerIndex + index + 1, centerIndex + index + 2)
    }
  }
  return { positions, normals, indices }
}

function sphere(radius: number, widthSegments = 16, heightSegments = 12, thetaLength = Math.PI): GeometryData {
  const positions: number[] = []
  const normals: number[] = []
  const indices: number[] = []
  for (let y = 0; y <= heightSegments; y++) {
    const theta = (y / heightSegments) * thetaLength
    const sinTheta = Math.sin(theta)
    const cosTheta = Math.cos(theta)
    for (let x = 0; x <= widthSegments; x++) {
      const phi = (x / widthSegments) * Math.PI * 2
      const nx = sinTheta * Math.sin(phi)
      const ny = cosTheta
      const nz = sinTheta * Math.cos(phi)
      positions.push(nx * radius, ny * radius, nz * radius)
      normals.push(nx, ny, nz)
    }
  }
  for (let y = 0; y < heightSegments; y++) {
    for (let x = 0; x < widthSegments; x++) {
      const a = y * (widthSegments + 1) + x
      const b = a + widthSegments + 1
      if (y !== 0) indices.push(a, b, a + 1)
      if (y !== heightSegments - 1) indices.push(a + 1, b, b + 1)
    }
  }
  return { positions, normals, indices }
}

function quaternionZ(angle: number): [number, number, number, number] {
  return [0, 0, Math.sin(angle / 2), Math.cos(angle / 2)]
}

function avatarParts(): PartDefinition[] {
  const parts: PartDefinition[] = [
    { name: 'shoe-l', geometry: box(0.12, 0.08, 0.26), material: 'shoe', translation: [-0.1, 0.04, 0.04] },
    { name: 'shoe-r', geometry: box(0.12, 0.08, 0.26), material: 'shoe', translation: [0.1, 0.04, 0.04] },
    { name: 'leg-l', geometry: cylinder(0.07, 0.07, 0.66, 10), material: 'outfitDark', translation: [-0.1, 0.45, 0] },
    { name: 'leg-r', geometry: cylinder(0.07, 0.07, 0.66, 10), material: 'outfitDark', translation: [0.1, 0.45, 0] },
    { name: 'hips', geometry: box(0.3, 0.16, 0.24), material: 'outfitDark', translation: [0, 0.87, 0] },
    { name: 'belt', geometry: box(0.34, 0.05, 0.26), material: 'belt', translation: [0, 0.96, 0] },
    { name: 'torso', geometry: cylinder(0.19, 0.15, 0.5, 14), material: 'outfit', translation: [0, 1.2, 0], scale: [1, 1, 0.78] },
    { name: 'shoulder-l', geometry: sphere(0.08, 12, 8), material: 'outfit', translation: [-0.19, 1.37, 0] },
    { name: 'shoulder-r', geometry: sphere(0.08, 12, 8), material: 'outfit', translation: [0.19, 1.37, 0] },
    { name: 'arm-l', geometry: cylinder(0.05, 0.05, 0.42, 8), material: 'outfit', translation: [-0.26, 1.12, 0], rotation: quaternionZ(0.08) },
    { name: 'arm-r', geometry: cylinder(0.05, 0.05, 0.42, 8), material: 'outfit', translation: [0.26, 1.12, 0], rotation: quaternionZ(-0.08) },
    { name: 'hand-l', geometry: sphere(0.055, 10, 8), material: 'skin', translation: [-0.28, 0.88, 0.01] },
    { name: 'hand-r', geometry: sphere(0.055, 10, 8), material: 'skin', translation: [0.28, 0.88, 0.01] },
    { name: 'neck', geometry: cylinder(0.05, 0.055, 0.09, 8), material: 'skin', translation: [0, 1.46, 0] },
    { name: 'head', geometry: sphere(0.15, 20, 16), material: 'skin', translation: [0, 1.58, 0], scale: [0.96, 1.08, 0.96] },
    { name: 'hair', geometry: sphere(0.155, 20, 10, Math.PI * 0.36), material: 'hair', translation: [0, 1.585, -0.005] },
    { name: 'hair-back', geometry: sphere(0.135, 18, 12), material: 'hair', translation: [0, 1.56, -0.07], scale: [0.95, 0.9, 0.6] },
    { name: 'fringe', geometry: sphere(0.07, 12, 8), material: 'hair', translation: [0, 1.67, 0.1], scale: [1.4, 0.35, 0.5] },
    { name: 'eye-l', geometry: sphere(0.02, 8, 6), material: 'eyeWhite', translation: [-0.055, 1.6, 0.13] },
    { name: 'eye-r', geometry: sphere(0.02, 8, 6), material: 'eyeWhite', translation: [0.055, 1.6, 0.13] },
    { name: 'pupil-l', geometry: sphere(0.009, 8, 6), material: 'pupil', translation: [-0.055, 1.6, 0.145] },
    { name: 'pupil-r', geometry: sphere(0.009, 8, 6), material: 'pupil', translation: [0.055, 1.6, 0.145] },
    { name: 'mouth', geometry: box(0.05, 0.01, 0.008), material: 'mouth', translation: [0, 1.52, 0.14] },
    { name: 'nose', geometry: sphere(0.022, 8, 6), material: 'skin', translation: [0, 1.55, 0.15] },
  ]
  return parts
}

function materialDefs(palette: CharacterModelPalette): Record<string, { color: ModelColor; roughness: number; metallic: number }> {
  return {
    outfit: { color: palette.outfit, roughness: 0.72, metallic: 0.02 },
    outfitDark: { color: palette.outfitDark, roughness: 0.76, metallic: 0.02 },
    hair: { color: palette.hair, roughness: 0.65, metallic: 0 },
    skin: { color: palette.skin, roughness: 0.8, metallic: 0 },
    shoe: { color: palette.shoe, roughness: 0.6, metallic: 0.05 },
    belt: { color: palette.belt, roughness: 0.55, metallic: 0.15 },
    eyeWhite: { color: palette.eyeWhite, roughness: 0.5, metallic: 0 },
    pupil: { color: palette.pupil, roughness: 0.5, metallic: 0 },
    mouth: { color: palette.mouth, roughness: 0.7, metallic: 0 },
  }
}

function align4(value: number) {
  return (value + 3) & ~3
}

export function buildCharacterModel3d(character: CharacterModelSource): Record<string, any> {
  const palette = pickCharacterPalette(character)
  const parts = avatarParts()
  const materials = materialDefs(palette)
  const materialNames = Object.keys(materials)
  const binChunks: Buffer[] = []
  let byteLength = 0

  function appendBuffer(data: Buffer): { offset: number; length: number } {
    const padding = align4(byteLength) - byteLength
    if (padding > 0) {
      binChunks.push(Buffer.alloc(padding))
      byteLength += padding
    }
    const offset = byteLength
    binChunks.push(data)
    byteLength += data.length
    return { offset, length: data.length }
  }

  const bufferViews: any[] = []
  const accessors: any[] = []
  const meshes: any[] = []
  const nodes: any[] = []

  function addView(data: Buffer, target?: number): number {
    const view = appendBuffer(data)
    bufferViews.push({ buffer: 0, byteOffset: view.offset, byteLength: view.length, ...(target ? { target } : {}) })
    return bufferViews.length - 1
  }

  for (const part of parts) {
    const positions = Float32Array.from(part.geometry.positions)
    const normals = Float32Array.from(part.geometry.normals)
    const indices = Uint16Array.from(part.geometry.indices)
    const min = [Infinity, Infinity, Infinity]
    const max = [-Infinity, -Infinity, -Infinity]
    for (let index = 0; index < part.geometry.positions.length; index += 3) {
      for (let axis = 0; axis < 3; axis++) {
        const value = part.geometry.positions[index + axis]
        if (value < min[axis]) min[axis] = value
        if (value > max[axis]) max[axis] = value
      }
    }
    const positionAccessor = accessors.push({
      bufferView: addView(Buffer.from(positions.buffer), 34962),
      componentType: 5126,
      count: positions.length / 3,
      type: 'VEC3',
      min,
      max,
    }) - 1
    const normalAccessor = accessors.push({
      bufferView: addView(Buffer.from(normals.buffer), 34962),
      componentType: 5126,
      count: normals.length / 3,
      type: 'VEC3',
    }) - 1
    const indexAccessor = accessors.push({
      bufferView: addView(Buffer.from(indices.buffer), 34963),
      componentType: 5123,
      count: indices.length,
      type: 'SCALAR',
    }) - 1
    const meshIndex = meshes.push({
      name: part.name,
      primitives: [{
        attributes: { POSITION: positionAccessor, NORMAL: normalAccessor },
        indices: indexAccessor,
        material: materialNames.indexOf(part.material),
      }],
    }) - 1
    nodes.push({
      name: part.name,
      mesh: meshIndex,
      translation: part.translation,
      ...(part.rotation ? { rotation: part.rotation } : {}),
      ...(part.scale ? { scale: part.scale } : {}),
    })
  }

  const buffer = Buffer.concat(binChunks)
  const sceneNodes = nodes.map((_, index) => index + 1)
  return {
    asset: { version: '2.0', generator: 'HuobaoDrama character-model3d' },
    scene: 0,
    scenes: [{ name: character.name || 'character', nodes: [0] }],
    nodes: [{ name: `${character.name || 'character'}-root`, children: sceneNodes, scale: [palette.scale, palette.scale, palette.scale] }, ...nodes],
    meshes,
    materials: materialNames.map(name => ({
      name,
      doubleSided: true,
      pbrMetallicRoughness: {
        baseColorFactor: [materials[name].color.r, materials[name].color.g, materials[name].color.b, 1],
        metallicFactor: materials[name].metallic,
        roughnessFactor: materials[name].roughness,
      },
    })),
    accessors,
    bufferViews,
    buffers: [{ byteLength: buffer.length, uri: `data:application/octet-stream;base64,${buffer.toString('base64')}` }],
    extras: {
      source: 'procedural-from-script',
      character: character.name || '',
      palette: {
        outfit: `#${palette.outfit.hex.toString(16).padStart(6, '0')}`,
        hair: `#${palette.hair.hex.toString(16).padStart(6, '0')}`,
        skin: `#${palette.skin.hex.toString(16).padStart(6, '0')}`,
      },
      height: palette.height,
      scale: palette.scale,
    },
  }
}

export function characterModel3dFilename(characterId: number): string {
  return `character-${characterId}.gltf`
}

export function characterModel3dRelativePath(dramaId: number, characterId: number): string {
  return projectStorageRelative(dramaId, 'models3d', characterModel3dFilename(characterId))
}