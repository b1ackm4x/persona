# Codex Micro 小键盘（`codex-micro`）

将 **Codex Micro** 桌面宏小键盘（支持 USB HID 与蓝牙 LE HID）接入 Persona：6 颗对话键实时同步 5 级 RGB 状态灯，单击零延迟弹出预览浮层、双击直达目标对话，配合旋钮与动作键完成只读安全导航，并提供复刻版 6 键 RGB 灯光校准向导。

## 架构概览

`codex-micro` 采用纯 Go（`CGO_ENABLED=0`）单二进制双模架构，跨平台支持 `linux-amd64`、`linux-arm64`、`darwin-amd64` 与 `darwin-arm64`：

- **节点常驻守护进程（`codex-micro node`）**：运行在扩展设置（`machines`）所选的 Mac 或 Linux 电脑上。Linux 通过 `/dev/hidraw*` 与 `ioctl` 校验 `0x303A:0x8360` 及顶层 `0xFF00 / 0x01` 应用集合；macOS 通过 `purego` 直接调用 `IOKit` 与 `CoreFoundation`（同时兼容 USB HID 与蓝牙 LE HOGP）。内置有界指数退避自动重连、`device.status` 心跳保活、合并式 `v.oai.thstatus` 灯光队列与 `v.oai.hid` 按键事件转发。
- **中枢控制器（`codex-micro`）**：订阅 `agent.changed`、`agent.needs_you` 与 `agent.finished` 事件（并以 `agents.read` 最小只读权限低频兜底同步），将 6 个固定或自动填充的活跃对话投影至 `AG00`–`AG05` 槽位，执行 5 级状态颜色计算（含 800 ms 降级防抖保持与 220 ms 按键白光闪烁确认），并通过 `api.broadcast` 向当前聚焦的 Web 页面发送 `client_surface_command` v1 控制事件。

## 硬件与固件兼容

- **官方固件**：`0.4.1`、`0.6.1`、`0.6.3`（USB HID / 蓝牙 LE）。
- **社区与复刻版硬件**：`0.1.46-ai-micro-idf-nimble`（USB 端 `Project2077` / 蓝牙端 `Codex Micro`），原生兼容无 `method` 字段的 `{"id": N, "result": true}` 灯光确认包及 6 键物理灯位校准。

### 主机配置

- **macOS**：通过 USB-C 插入或在系统蓝牙中配对后即插即用。驱动仅针对匹配的 `0xFF00 / 0x01` 厂商自定义设备调用精确级 `IOHIDDeviceOpen`（`kIOHIDOptionsTypeNone`，不调用全局 `IOHIDManagerOpen`，不抢占标准键盘接口）；若受管环境中的 macOS TCC 返回权限拒绝（`kIOReturnNotPermitted` / `0xE00002E2`），节点将单次触发 `IOHIDRequestAccess` 自动向系统登记，并在工作台提供一键“打开授权设置”按钮直达 **系统设置 > 隐私与安全性 > 输入监控** 并自动在访达中定位对应程序。
- **Linux**：为当前登录用户开放 `hidraw` 设备读写权限（新建 `/etc/udev/rules.d/70-codex-micro.rules`）：

  ```udev
  KERNEL=="hidraw*", SUBSYSTEM=="hidraw", ATTRS{idVendor}=="303a", ATTRS{idProduct}=="8360", MODE="0660", TAG+="uaccess"
  ```

  保存后执行 `sudo udevadm control --reload-rules && sudo udevadm trigger` 即可生效。

## 5 级 RGB 对话状态灯

| 优先级 | 状态 | RGB 颜色值 | 含义 |
| --- | --- | --- | --- |
| 5 | `needs_you` | `[230, 138, 0]` | 存在待确认审批卡或待回答问题 |
| 4 | `blocked` | `[220, 38, 38]` | 启动失败或执行报错阻塞 |
| 3 | `working` | `[37, 99, 235]` | Agent 正在思考、调用工具或流式输出 |
| 2 | `unread` | `[16, 163, 127]` | 本轮已完成且有未读更新 |
| 1 | `idle` | `[36, 40, 48]` | 已绑定且处于空闲在线状态 |
| 0 | `unbound` / `offline` | `[0, 0, 0]` | 槽位未绑定或会话离线 |

## 安全边界与只读动作模型

Keymap v2 通过原子写持久化在 `data_dir/keymap.json` 中，支持单步原子撤销与校验导入导出。运行时严格限制在 **18 项只读安全导航/聚焦动作** 与 **20 项 `nav.settings` 设置目标**（19 个 Settings v2 分类 + `"workbench"`），并在运行时永久禁止以下 5 类高危操作：

1. 批准、拒绝或回答审批卡/问题卡
2. 发送消息或提交输入框草稿
3. 删除或归档任何对话
4. 修改 Agent 权限模式或绕过开关
5. 合成底层 DOM `KeyboardEvent` 键盘事件

## UI RPC 接口契约（`codex-micro`）

- **`ui.query`**：`"workbench_state"` 返回实时连接/电量/固件信息、16 颗物理键位绑定、6 个对话槽位与 RGB 状态、候选活跃会话列表、18 项安全动作元数据、20 个设置页目标、撤销状态及 6 步灯光校准进度。
- **`ui.action`**：支持 `save_binding`、`apply_preset`、`set_slot_mode`、`apply_all_slot_mode`、`undo_keymap`、`set_lights_config`、`assign_slot`、`start_calibration`、`advance_calibration`、`retry_calibration_step`、`cancel_calibration`、`test_led`、`reconnect_device`、`open_privacy_settings`、`import_keymap`、`export_keymap` 共 16 项工作台变更动作，并同时提供移动端与旧版中枢的声明式回退视图动作。
