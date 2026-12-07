
    import { cameraFactFailureReasons } from 'file:///F:/work/huobao/huobao-drama/backend/src/services/post-generation-validation.ts';
    
    const base = {"id":1,"storyboard_id":301,"verdict":"fail","checks":[],"issues":[],"evidence":[],"audio":null,"model":"m","provider":"p","video_url":"v","created_at":""};
    const camera = { ...base, checks: [{ key: 'camera_motion', label: '运镜', verdict: 'fail', detail: '后拉未发生' }] };
    const size = { ...base, issues: [{ code: 'accept_shot_size', severity: 'error', message: '全景拍成中景' }] };
    const lip = { ...base, checks: [{ key: 'lip', label: '口型', verdict: 'fail', detail: '听者跟着动嘴' }] };
    const audio = { ...base, checks: [{ key: 'audio', label: '声音', verdict: 'fail', detail: '台词窗静音' }] };
    const subtitle = { ...base, checks: [{ key: 'subtitle', label: '字幕烧入', verdict: 'warn', detail: '底部烧字' }] };
    console.log(JSON.stringify({
      camera: cameraFactFailureReasons(camera),
      size: cameraFactFailureReasons(size),
      lip: cameraFactFailureReasons(lip),
      audio: cameraFactFailureReasons(audio),
      subtitle: cameraFactFailureReasons(subtitle),
    }));
  
  