import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  buildCharacterModel3d,
  characterModel3dRelativePath,
  pickCharacterPalette,
} from '../src/services/character-model3d.js'

const child = {
  name: '吕小鱼',
  role: '主角',
  appearance: '十岁，白净，身形单薄',
  styling: '黑发，白色羽绒服，深色裤子',
}

test('从原文外观选择3D配色：白发/白羽绒服与深色头发', () => {
  const palette = pickCharacterPalette(child)
  const white = palette.outfit
  assert.ok(white.r > 0.6 && white.g > 0.6 && white.b > 0.6)
  assert.ok(palette.hair.r < 0.25 && palette.hair.g < 0.25 && palette.hair.b < 0.25)
  assert.ok(palette.scale < 1, '十岁角色应比成人矮')
})

test('生成可被Three.js加载的glTF 2.0资产', () => {
  const gltf: any = buildCharacterModel3d(child)
  assert.equal(gltf.asset.version, '2.0')
  assert.ok(gltf.scenes?.length === 1)
  assert.ok(gltf.nodes.length >= 15)
  assert.ok(gltf.meshes.length >= 15)
  assert.ok(gltf.materials.length >= 5)
  assert.ok(gltf.accessors.length >= gltf.meshes.length * 3)
  assert.match(gltf.buffers[0].uri, /^data:application\/octet-stream;base64,/)
  const bytes = Buffer.from(gltf.buffers[0].uri.split(',')[1], 'base64')
  assert.equal(bytes.length, gltf.buffers[0].byteLength)
  for (const accessor of gltf.accessors) {
    assert.ok(accessor.count > 0)
    if (accessor.type === 'VEC3' && accessor.min) {
      assert.equal(accessor.min.length, 3)
      assert.equal(accessor.max.length, 3)
    }
  }
  const nodeNames = gltf.nodes.map((node: any) => node.name)
  assert.ok(nodeNames.includes('head'))
  assert.ok(nodeNames.includes('torso'))
  assert.ok(nodeNames.includes('hair'))
})

test('模型路径落在项目 models3d 目录', () => {
  assert.equal(
    characterModel3dRelativePath(17, 42),
    'static/projects/17/models3d/character-42.gltf',
  )
})