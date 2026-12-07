# 批次23 / P00d Windows数据库测试清理

需求：G0全量门禁，先修复已核实8文件的EBUSY。测试独占SQLite连接在after删除临时目录前关闭，服务端测试先停HTTP服务。无生产代码或真实数据变化。

允许范围：acceptance-audio-review、ai-config-settings、ai-task-runs、asset-extract-dedup、audio-peaks、audio-separation、automation、comfyui-episode测试清理钩子。

验证：对应8文件完整业务测试，保存退出码及日志；隔离UI截图证明运行状态，不把截图当作测试清理证明。其余清理失败逐批处理，全量门禁保持打开。
