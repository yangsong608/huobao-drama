# S02 完成后页面未刷新

生产库任务 #3/#4 都为 done，无 error_msg，S02 已生成 17 镜（编号 13–29），提示词 17/17。script-segments 接口返回 S02 shot_count=17。

页面 applySplitJob 只比较 prevStatus 是否 done，忽略任务 ID。连续任务均完成时会跳过完成分支；完成镜数相同也不触发增量刷新。创建响应静默应用还可能吞掉直接返回的失败提示。

修复：完成边界同时比较任务 ID 和状态；完成时必定刷新；本次主动创建的单段响应正常显示成功或失败。恢复历史任务仍保留静默模式。

新增执行真实处理函数的回归：done→done 新任务、running→done 同镜数、创建直接失败。连同分段结构和流水线 UI 测试共 39 项通过，Nuxt generate 成功。安装包 huobao-split-refresh-20261127；安装前备份 before-split-refresh-install-20261127.sqlite3。没有重生成用户分镜或调用模型。
