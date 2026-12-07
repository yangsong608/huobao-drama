
    import { explainShotFirstFrameDecision } from 'file:///F:/work/huobao/huobao-drama/backend/src/services/shot-continuity.ts';
    const shots = [{"sceneId":1,"sceneLabel":"S01","function":"master","flags":["scene_opening"],"camera":{"shotSize":"medium","angle":"eye_level","movement":"static"},"axisSide":"A","subject":"陆昭","speaker":"陆昭","blockingStart":"陆昭把枪口抬高半寸。","blockingEnd":"陆昭说完这一句。","shotId":"S01-01"},{"sceneId":1,"sceneLabel":"S01","function":"ots","flags":[],"camera":{"shotSize":"medium_close","angle":"over_shoulder","movement":"static"},"axisSide":"A","subject":"郑铎","speaker":"郑铎","blockingStart":"陆昭把枪口抬高半寸。","blockingEnd":"陆昭说完这一句。","shotId":"S01-02","requiredCutEnd":true}];
    console.log(JSON.stringify(explainShotFirstFrameDecision(shots, 'S01-02')));
  