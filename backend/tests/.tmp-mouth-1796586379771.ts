
  import { ensureMouthContract, ensureDialogueVerbatim } from 'file:///F:/work/huobao/huobao-drama/backend/src/services/video-prompt-dialogue.ts';
  import { compileH3Prompt } from 'file:///F:/work/huobao/huobao-drama/backend/src/services/h3-prompt.ts';
  const noLine = "【信息头】S01-06｜medium eye_level follow｜时长 9.8 秒｜轴线 A｜画面内：@吕树｜道具：@夹核桃糖葫芦\n【时间帧】\n0–1.0秒：@吕树 穿旧棉服站在画右，头微转向画右后方。\n1.0–2.0秒：@吕树 目光停在糖葫芦车上，喉头动一下。\n2.0–2.8秒：@吕树 视线仍朝画右后糖葫芦车，下颌微收。\n【负面约束】不得出现计划外人物";
  const dialogue = "【信息头】S01-06｜medium eye_level follow｜时长 9.8 秒｜轴线 A｜画面内：@吕树、@吕小鱼、@糖葫芦老板｜道具：@夹核桃糖葫芦\n【时间帧】\n0–1.6秒：@吕树 在画右偏中站定，头转向画右后方的 @糖葫芦车。\n7.2–8.6秒：@吕树 目光停在老板脸上，开口说：「老板，夹核桃的这种多少钱？」。\n8.6–9.8秒：@糖葫芦老板 嘴角上扬，开口说：「5块，给妹妹买一串吧。」。\n【负面约束】不得出现计划外人物";
  const dialogueDesc = "吕树：「老板，夹核桃的这种多少钱？」 糖葫芦老板：「5块，给妹妹买一串吧。」";
  const osPrompt = "【信息头】S01-06｜medium eye_level follow｜时长 9.8 秒｜轴线 A｜画面内：@吕树、@吕小鱼｜道具：@夹核桃糖葫芦\n【时间帧】\n0–3.8秒：@吕树 站在画右，视线落向画左的 @吕小鱼。\n【口播｜画外音｜0.0–3.8 秒】吕树（内心OS，嘴唇闭合） 说：「这价钱有点贵。」\n【负面约束】不得出现计划外人物";
  const osDesc = "吕树（内心OS，嘴唇闭合）：「这价钱有点贵。」";
  const multi = "【信息头】S01-06｜medium eye_level follow｜时长 9.8 秒｜轴线 A｜画面内：@吕树、@吕小鱼｜道具：@夹核桃糖葫芦\n【时间帧】\n0–3.8秒：@吕树 转头看向 @吕小鱼，@吕树 开口说：「快走。」，@吕小鱼 开口说：「哥你呢？」。\n【负面约束】不得出现计划外人物";
  const multiDesc = "吕树：「快走。」 吕小鱼：「哥你呢？」";
  const narration = "【信息头】S01-06｜medium eye_level follow｜时长 9.8 秒｜轴线 A｜画面内：@吕树｜道具：@夹核桃糖葫芦\n【时间帧】\n0–3.8秒：@吕树 站在桥头，雨水打湿肩头。\n【负面约束】x";
  const empty = "【信息头】S01-01｜wide eye_level static｜时长 3 秒｜画面内：无\n【时间帧】\n0–3秒：雨夜石桥空镜，雨水打在石板上。\n【负面约束】x";
  const legacy = "【信息头】S01-06｜medium eye_level follow｜时长 9.8 秒｜轴线 A｜画面内：@吕树｜道具：@夹核桃糖葫芦\n【时间帧】\n0–1.0秒：@吕树 穿旧棉服站在画右，头微转向画右后方。\n1.0–2.0秒：@吕树 目光停在糖葫芦车上，喉头动一下。\n2.0–2.8秒：@吕树 视线仍朝画右后糖葫芦车，下颌微收。口型：@吕树 嘴唇闭合。\n【负面约束】不得出现计划外人物";
  const once = ensureDialogueVerbatim(dialogue, dialogueDesc, 9.8);
  console.log(JSON.stringify({
    noLine: ensureMouthContract(noLine),
    dialogue: once,
    twice: ensureDialogueVerbatim(once, dialogueDesc, 9.8),
    multi: ensureDialogueVerbatim(multi, multiDesc, 3.8),
    empty: ensureMouthContract(empty),
    emptyUnchanged: ensureMouthContract(empty) === empty,
    os: ensureDialogueVerbatim(osPrompt, osDesc, 3.8),
    narration: ensureDialogueVerbatim(narration, '旁白（画外音）：「三年前的雨夜，他还在这里。」', 3.8),
    legacy: ensureMouthContract(legacy),
    compiled: compileH3Prompt(once, 'native'),
  }));
