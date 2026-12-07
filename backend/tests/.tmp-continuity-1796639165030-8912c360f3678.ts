
    import { explainShotFirstFrameDecision } from 'file:///F:/work/huobao/huobao-drama/backend/src/services/shot-continuity.ts';
    const shots = [{"sceneId":1,"sceneLabel":"S01","function":"ots","flags":["scene_opening"],"camera":{"shotSize":"medium_close","angle":"over_shoulder","movement":"static"},"axisSide":"A","subject":"陆昭","speaker":"陆昭","blockingStart":"陆昭把枪口抬高半寸。","blockingEnd":"陆昭说完这一句。","shotId":"S02-01"},{"sceneId":1,"sceneLabel":"S01","function":"ots","flags":[],"camera":{"shotSize":"medium_close","angle":"over_shoulder","movement":"static"},"axisSide":"A","subject":"陆昭","speaker":"陆昭","blockingStart":"陆昭把枪口抬高半寸。","blockingEnd":"陆昭说完这一句。","shotId":"S02-02"}];
    console.log(JSON.stringify(explainShotFirstFrameDecision(shots, 'S02-02')));
  