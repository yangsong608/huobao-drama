/** Runtime contract for voice tokens that photography may preserve in an approved-plan video-prompt candidate. */
const instructions: Record<string, string> = {
  zh: `## 视频提示候选中的角色引用
- 只使用当前获批计划镜及其对白 ID 对应的 canonical 角色。@角色名表示画面身份，#角色名表示已绑定音色；两者都不是声音计划。
- 画内角色才写 @角色名。画外说话人不得为了使用音色而加入画面或人脸参考。
- 对白有可追溯音色时，在说话位置保留准确的 #角色名；没有绑定、已移除或不说话的角色不写 #。
- 不在视频提示候选里设计 BGM、环境声、音效、混音、语气或音色参数；这些由声音导演和配音的独立声音提示负责。
- 不因引用音色新增台词、人物或镜头。对白、说话人和时机以计划及 dialogueId 为准。
- 保存前核对 @画面引用、#音色引用和说话人。提示修订不得写音频 URL、Base64 或供应商音频编号。`,
  en: `## Character references in a video-prompt candidate
- Use only canonical characters attached to the approved plan shot and its dialogue IDs. @Character marks visual identity; #Character marks a bound voice. Neither is a sound plan.
- Only on-screen characters receive @Character. Never pull an off-screen speaker into frame or add a face reference merely to use a voice.
- When a dialogue line has a traceable voice, preserve the exact #Character token at the speaking position. Do not add # for unbound, removed or silent characters.
- Do not design BGM, ambience, effects, mix, acting tone or voice parameters in the video-prompt candidate. The sound director and dubbing role own those through separate sound prompts.
- Never add dialogue, characters or shots to use a voice. Dialogue, speaker and timing follow the approved plan and dialogueId.
- Before saving, verify @visual references, #voice references and speakers. Never store audio URLs, Base64 or provider audio indices in the prompt revision.`,
  ja: `## 動画プロンプト候補内の人物参照
- 承認済み計画カットとその対話 ID に紐づく canonical 人物だけを使います。@人物は画面身分、#人物は紐付け済み音声を表し、どちらも音声計画ではありません。
- @人物は画面内人物だけに付けます。音声を使うためだけに画面外話者を画面へ入れたり顔参照を追加したりしません。
- 追跡可能な音声があるセリフでは、発話位置に正確な #人物 を残します。未紐付け、削除済み、無言の人物には付けません。
- 動画プロンプト候補で BGM、環境音、効果音、ミックス、演技の語気、音色パラメータを設計しません。音声監督と吹替が独立した音声プロンプトで担当します。
- 音声参照のためにセリフ、人物、カットを追加しません。セリフ、話者、タイミングは承認済み計画と dialogueId に従います。
- 保存前に @画面参照、#音声参照、話者を確認します。音声 URL、Base64、提供者側の音声番号を改訂に保存しません。`,
  ko: `## 영상 프롬프트 후보의 캐릭터 참조
- 승인된 계획 샷과 해당 대사 ID에 연결된 canonical 캐릭터만 사용합니다. @캐릭터는 화면 정체성, #캐릭터는 바인딩된 음색을 뜻하며 둘 다 사운드 계획이 아닙니다.
- 화면 안 캐릭터에만 @캐릭터를 씁니다. 음색을 쓰기 위해 화면 밖 화자를 화면이나 얼굴 참고에 추가하지 않습니다.
- 추적 가능한 음색이 있는 대사는 발화 위치에 정확한 #캐릭터 토큰을 유지합니다. 미바인딩, 삭제, 무언 캐릭터에는 #을 쓰지 않습니다.
- 영상 프롬프트 후보에서 BGM, 환경음, 효과음, 믹스, 연기 어조, 음색 파라미터를 설계하지 않습니다. 사운드 감독과 더빙이 별도 사운드 프롬프트로 담당합니다.
- 음색을 쓰기 위해 대사, 캐릭터, 샷을 추가하지 않습니다. 대사, 화자, 시점은 승인 계획과 dialogueId를 따릅니다.
- 저장 전 @화면 참조, #음색 참조, 화자를 확인합니다. 오디오 URL, Base64, 공급자 오디오 번호를 개정에 저장하지 않습니다.`,
}

export function getVoiceReferenceInstructions(
  agentType: string,
  language?: string | null,
  episodeVoiceReferences: string[] = [],
): string {
  if (agentType !== 'photography') return ''
  const base = instructions[language || 'zh'] || instructions.zh
  const dictionary = episodeVoiceReferences.length
    ? `\n- 本集音色字典（仅用于识别；当前镜仍以 readStoryboardContext 返回的 available_voice_references 为准）：${episodeVoiceReferences.join('、')}`
    : ''
  return `${base}${dictionary}`
}
