
  import { compileLocalH3Prompt } from 'file:///F:/work/huobao/huobao-drama/backend/src/services/h3-prompt.ts';
  const cases = {"legacy15":"【信息头】S01-15｜medium eye_level static｜时长 3.8 秒｜画面内：吕小鱼、吕树\n【时间帧】\n【口播｜第 1/2 句，0.0–0.5 秒】吕小鱼 逐字说出：「好吃！」\n【口播｜第 2/2 句，0.8–1.3 秒】吕树 逐字说出：「吃货。」\n台词按上述时间窗先后说出，每句只说一次。\n0.0–0.5秒：吕小鱼 抬起右手，嘴张开说出「好吃！」。\n0.8–1.3秒：吕树 伸手接过竹签，嘴张开说出「吃货。」。\n2.4–3.8秒：吕小鱼 仰头看吕树。","fixed15":"【信息头】S01-15｜medium eye_level static｜时长 3.8 秒｜画面内：吕小鱼、吕树\n【时间帧】\n画内对白只写在所属时间帧行内，每句只说一次；其它行与【口播】行不得重复台词原文。\n0.0–0.5秒：吕小鱼 抬起右手，嘴张开，吕小鱼 开口说：「好吃！」。\n0.8–1.3秒：吕树 伸手接过竹签，嘴张开，吕树 开口说：「吃货。」。\n2.4–3.8秒：吕小鱼 仰头看吕树。","innerOs":"【时间帧】\n0.0–2.0秒：吕树 眼神停顿，嘴唇闭合。\n【口播｜画外音｜0.0–3.8 秒】吕树（内心OS，嘴唇闭合） 说：「这钱不能这么花。」","narration":"【时间帧】\n0.0–2.0秒：庙会街道人流走过。\n【口播｜画外音｜0.0–3.8 秒】旁白 说：「那一夜他没有睡。」","silentShot":"【时间帧】\n0.0–2.0秒：吕小鱼 仰头看吕树，两人站定。\n2.0–3.8秒：糖葫芦车玻璃窗反光。"};
  const out = {};
  for (const [key, value] of Object.entries(cases)) {
    out[key] = await compileLocalH3Prompt(value, 'native', { translationEnabled: false });
  }
  out.__silentMode = await compileLocalH3Prompt(cases.silentShot, 'silent', { translationEnabled: false });
  console.log(JSON.stringify(out));
