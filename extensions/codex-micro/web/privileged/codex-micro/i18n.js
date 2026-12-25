// Trilingual human-friendly localization (zh-Hans, en, ja) driven by state.locale.
// Zero raw hardware or wire-protocol tokens appear in any user-facing string.

export function normalizeLocale(locale) {
  const raw = String(locale || "").trim().toLowerCase();
  if (raw.startsWith("zh")) return "zh-Hans";
  if (raw.startsWith("ja")) return "ja";
  return "en";
}

export function htmlLangForLocale(locale) {
  const norm = normalizeLocale(locale);
  if (norm === "zh-Hans") return "zh-CN";
  if (norm === "ja") return "ja";
  return "en";
}

const CATALOG = {
  "zh-Hans": {
    appTitle: "Codex Micro 小键盘",
    appSubtitle: "4×4 桌面硬件工作台",
    defaultProductName: "Codex Micro",

    // Connection & Hardware Badges
    connUsb: "USB 已连接",
    connBle: "蓝牙已连接",
    connOnline: "已连接",
    connOffline: "未连接",
    chargingTag: "充电中",
    batteryText: (pct, charging) => (charging ? `${pct}% · 充电中` : `${pct}%`),
    firmwareOfficial: (ver) => (ver ? `官方固件 v${ver}` : "官方固件"),
    firmwareCommunity: (ver) => (ver ? `社区版固件 v${ver}` : "社区复刻版"),
    firmwareGeneric: (ver) => `固件 v${ver}`,
    btnReconnect: "重新连接",
    btnReconnecting: "重连中…",

    // Friendly Error & Permission Guidance
    errNoMachine: "尚未指定连接小键盘的电脑，请在扩展设置中选择一台 Mac 或 Linux 电脑。",
    errMacInputMonitoring:
      "需要开启 macOS「输入监控」权限：前往「系统设置 › 隐私与安全性 › 输入监控」，开启 Persona Link（或运行宿主的终端）后点击「重新连接」。",
    errLinuxPermission: "当前电脑尚未授予小键盘读写权限，请配置本地设备访问规则后点击「重新连接」。",
    errNotAttached: "未检测到小键盘，请检查 USB 数据线或系统蓝牙配对状态。",
    errNodeOffline: "所选电脑当前不在线，请确认该电脑上的 Persona Link 正在运行。",
    errDisconnectedGeneric: "小键盘连接已断开，点击「重新连接」即可重试。",
    errLightSync: "状态灯同步暂时未收到小键盘确认，按键功能仍可正常使用。",

    // Top Controls: Lights, Brightness, Auto-fill, Presets, Undo, Import/Export
    lightsSwitchLabel: "状态背光",
    lightsOn: "已开启",
    lightsOff: "已关闭",
    brightnessLabel: "亮度",
    brightnessDownAria: "降低灯光亮度",
    brightnessUpAria: "提高灯光亮度",
    autoFillLabel: "自动填充空闲键",
    presetGroupLabel: "预设方案",
    presetConversations: "对话优先",
    presetNavigation: "导航优先",
    presetCustom: "自定义",
    btnUndo: "撤销上一步",
    btnImportExport: "导入 / 导出",

    // Replica Calibration Banner & Interactive 6-Key Stepper
    calBannerTitle: "待完成一次性 6 键灯光校准",
    calBannerBody:
      "检测到当前固件尚未验证灯位顺序。为避免状态灯颜色错位，校准完成前背光将保持熄灭；按键操作不受影响。",
    btnStartCalibration: "开始 6 键灯光校准",
    calActiveBadge: (stepNum) => `灯光校准 · 第 ${stepNum} / 6 步`,
    calActiveTitle: "观察实体小键盘，点选当前亮起白光的对话键",
    calActiveBody:
      "实体小键盘上正有一颗对话键亮起白光。请在下方 4×4 面板（或右侧快捷按钮）中点击对应的位置完成配对。",
    calSlotConfirmed: (slotNum) => `对话 ${slotNum} ✓`,
    calSlotPick: (slotNum) => `点亮的是对话 ${slotNum}`,
    btnRetryStep: "重新点亮当前步",
    btnCancelCalibration: "退出校准",

    // 4x4 Hardware Canvas
    canvasHeading: "1:1 实体键位视图",
    canvasHintCalibration: "校准模式：请直接点击下方亮起白光的那颗对话键",
    canvasHintNormal: "点击任意按键、旋钮方向或摇杆即可在右侧查看与定制",
    rotaryGroupTitle: "顶部旋钮",
    rotaryCcwShort: "左旋",
    rotaryPressShort: "按下",
    rotaryCwShort: "右旋",
    joystickShort: "四向摇杆",
    joystickSub: "方向键",
    statusBayLabel: "状态指示",
    statusLedConn: "连接状态灯",
    statusLedAttn: "待处理提示灯",
    statusLedRgb: "背光同步灯",
    powerPillOnline: "在线",
    powerPillOffline: "待机",

    // Slot Statuses & Mode Badges (5-Tier RGB)
    statusLabels: {
      needs_you: "待你确认",
      blocked: "执行受阻",
      working: "运行中",
      unread: "有新回复",
      idle: "空闲在线",
      offline: "电脑离线",
      missing: "会话已归档",
      unbound: "未分配对话",
    },
    legendTitle: "5 级背光状态说明",
    modePreviewShort: "单击预览",
    modeDirectShort: "单击直达",
    modeCustomShort: "自定义",
    pinTagPinned: "已固定",
    pinTagAuto: "自动",
    calMappedBadge: "已配对",
    calTapToMatch: "点击配对",
    unboundKeyAction: "未绑定动作",

    // Friendly Key Identities (16 inputs + Joystick)
    slotTitle: (n) => `对话 ${n}`,
    slotDesc: (n) => `第 ${n} 颗对话状态键 · 实时同步 5 级背光`,
    keys: {
      ENC_CCW: { title: "旋钮逆时针旋转", short: "左旋", desc: "向左拧动左上角金属旋钮一格时触发" },
      ENC_CLK: { title: "按下顶部旋钮", short: "按压", desc: "垂直按下左上角金属旋钮时触发" },
      ENC_CW: { title: "旋钮顺时针旋转", short: "右旋", desc: "向右拧动左上角金属旋钮一格时触发" },
      ACT06: { title: "快捷动作键", short: "快捷动作", desc: "第三排左一闪电键 · 常用于快速切到待处理对话" },
      ACT07: { title: "确认键", short: "确认键", desc: "第三排左二圆环勾选键 · 只读导航，绝不自动批准审批卡" },
      ACT08: { title: "取消键", short: "取消键", desc: "第三排左三圆环关闭键 · 只读导航，绝不删除或归档对话" },
      ACT09: { title: "分支键", short: "分支键", desc: "第三排右一分支键 · 快速定位待确认卡片或切换标签" },
      ACT10: { title: "语音键", short: "语音键", desc: "底部中左麦克风键 · 快速聚焦输入框准备语音或文字输入" },
      ACT11: { title: "编辑键", short: "编辑键", desc: "底部中右铅笔键 · 切换侧边栏或详情面板" },
      ACT12: { title: "命令键", short: "命令键", desc: "右下角快捷命令键 · 一键打开工作台或命令面板" },
      JOYSTICK: { title: "四向方向摇杆", short: "四向摇杆", desc: "右上角五向帽摇杆 · 系统原生方向键输出" },
    },

    // Contextual Inspector
    inspectorEyebrowSlot: "对话槽位与灯光",
    inspectorEyebrowEncoder: "顶部金属旋钮",
    inspectorEyebrowAction: "功能动作键",
    inspectorEyebrowJoystick: "硬件原生输入",
    btnTestKeyLight: "测试此键灯光",
    btnTestingLight: "闪烁中…",
    testLightOfflineHint: "连接小键盘后可点亮此键进行灯光测试",

    sectionSessionAssign: "绑定对话",
    sessionAssignHint: "可将任意活跃对话固定到此键，或留空由系统按优先级自动填充。",
    optionAutoFill: "自动填充活跃对话（不固定）",
    optionUnassigned: "不分配对话（保持空闲）",
    optionPinnedMissing: (title) => `${title}（当前离线）`,
    btnUnpinSlot: "解除固定",
    currentBoundEmpty: "当前未分配活跃对话",
    assistantTag: "主助手",

    sectionClickMode: "按键触发方式",
    modePreviewTitle: "预览 + 打开",
    modePreviewDesc: "单击弹出状态预览浮层，双击直达对话",
    modeDirectTitle: "单击直接打开",
    modeDirectDesc: "单击立即进入该对话页面",
    btnApplyAllSix: "应用到全部 6 颗对话键",

    sectionGestures: "手势动作定制",
    sectionGesturesCollapsible: "高级手势定制（单击 / 双击 / 长按）",
    gestureTap: "单击",
    gestureDouble: "双击",
    gestureHold: "长按",
    gestureRotate: "旋转触发",
    rotaryPulseNote: "旋钮左右旋转为瞬时刻度信号，仅需配置单次旋转动作；按压旋钮支持单击、双击与长按。",
    actionUnboundOption: "不执行动作（未绑定）",
    pickerTargetSettingsLabel: "打开目标页面",
    pickerTargetSlotLabel: "目标对话键",
    btnSaveBinding: "保存按键绑定",
    btnResetDraft: "还原修改",
    bindingSavedBadge: "已同步",
    bindingDirtyBadge: "有未保存更改",

    joystickNoteTitle: "系统级方向键直通",
    joystickNoteBody:
      "右上角四向摇杆在硬件层直接向操作系统发送上下左右方向键（↑ ↓ ← →），可用于浏览对话列表、滚动消息及移动输入框光标，无需在工作台中额外绑定。",
    safetyNoteTitle: "只读安全承诺",
    safetyNoteBody:
      "小键盘所有按键仅执行页面跳转、焦点定位与状态预览，绝不会自动批准审批卡、发送消息、删除对话或更改权限模式。",

    // Action Groups & 18 Safe Read-Only Actions
    actionGroups: {
      conversations: "对话与待处理",
      navigation: "全局导航",
      page: "当前页面视图",
    },
    safeActions: {
      "slot.preview": {
        label: "浮层预览槽位对话",
        description: "在屏幕上方弹出目标对话键的实时状态预览卡片",
      },
      "slot.open": {
        label: "直接打开槽位对话",
        description: "立即跳转到目标对话键绑定的会话页面",
      },
      "nav.persona": {
        label: "回到主助手对话",
        description: "一键切回 Persona 主助手对话",
      },
      "attention.next_global": {
        label: "下一个待处理对话（全部）",
        description: "在所有活跃会话中切到下一个需要你确认的对话",
      },
      "attention.next_bound": {
        label: "下一个待处理对话（6 颗对话键）",
        description: "在 6 颗对话键绑定的会话中切到下一个待处理项",
      },
      "conv.new_draft": {
        label: "新建对话草稿",
        description: "打开主助手页面并将光标移入输入框（不自动发送）",
      },
      "nav.jump": {
        label: "快速跳转面板",
        description: "打开或收起快速搜索跳转面板",
      },
      "nav.commands": {
        label: "命令面板",
        description: "打开只读快捷命令面板",
      },
      "nav.prev_tab": {
        label: "上一个标签页",
        description: "切换到上一个工作区标签页",
      },
      "nav.next_tab": {
        label: "下一个标签页",
        description: "切换到下一个工作区标签页",
      },
      "nav.prev_row": {
        label: "上一条对话",
        description: "在当前列表中选中上一条对话",
      },
      "nav.next_row": {
        label: "下一条对话",
        description: "在当前列表中选中下一条对话",
      },
      "nav.settings": {
        label: "打开设置或小键盘工作台",
        description: "跳转到指定设置分类或本小键盘工作台",
      },
      "page.focus_input": {
        label: "聚焦消息输入框",
        description: "将键盘光标移入当前消息输入框（不自动提交）",
      },
      "page.focus_card": {
        label: "定位待确认卡片",
        description: "滚动并定位到当前等待处理的卡片（不自动批准）",
      },
      "page.right_panel": {
        label: "切换右侧详情栏",
        description: "展开或收起右侧详情面板",
      },
      "page.left_sidebar": {
        label: "切换左侧导航栏",
        description: "展开或收起左侧主导航边栏",
      },
      "page.terminal_chat": {
        label: "切换终端与对话视图",
        description: "在对话视图与终端输出视图之间切换",
      },
    },

    // All 20 Allowed nav.settings Targets (19 Settings v2 categories + workbench)
    settingsTargets: {
      general: "通用",
      appearance: "外观",
      "interface-layout": "界面与布局",
      notifications: "通知",
      shortcuts: "快捷键",
      assistant: "助手",
      memory: "记忆",
      knowledge: "知识库",
      automation: "自动化",
      safety: "安全与权限",
      "background-ai": "后台智能",
      models: "模型",
      agents: "智能体",
      repositories: "代码仓库",
      skills: "技能",
      integrations: "集成与扩展",
      devices: "电脑与设备",
      hub: "服务器中枢",
      labs: "实验功能",
      workbench: "小键盘工作台",
    },

    // Import / Export Modal (pure div + textarea + buttons)
    modalImportExportTitle: "导入 / 导出键位配置",
    modalImportExportDesc: "复制下方配置文本进行备份，或粘贴已有键位配置并点击「导入并应用」（支持一键撤销）。",
    modalTextareaLabel: "键位配置内容",
    modalTextareaPlaceholder: "在此粘贴键位配置 JSON…",
    btnRefreshExport: "重新读取当前配置",
    btnCopyJson: "复制配置",
    btnCopiedJson: "已复制",
    btnApplyImport: "导入并应用",
    btnCloseModal: "关闭",
    importEmptyErr: "请先粘贴要导入的键位配置内容。",

    // Loading, Empty & Toasts
    loadingText: "正在加载小键盘工作台…",
    loadErrorTitle: "无法加载小键盘工作台",
    btnRetryLoad: "重试",
    toastBindingSaved: "按键绑定已保存",
    toastPresetApplied: "预设方案已切换",
    toastSlotModeSaved: "对话键触发方式已更新",
    toastAllSlotModeSaved: "已应用到全部 6 颗对话键",
    toastUndone: "已恢复上一步键位配置",
    toastSlotAssigned: "对话槽位已更新",
    toastLightsUpdated: "灯光与槽位设置已更新",
    toastReconnectSent: "已发送重新连接请求",
    toastTestLedOk: "已点亮目标按键灯光",
    toastTestLedFail: "灯光测试未收到小键盘确认",
    toastCalibrationDone: "6 键灯光校准已完成，状态背光已启用",
    toastCalibrationStep: (done) => `已记录第 ${done} / 6 颗按键灯位`,
    toastCalibrationCancelled: "已退出灯光校准",
    toastImported: "键位配置导入成功",
    toastCopied: "配置已复制到剪贴板",
    errForbiddenAction: "该动作属于受限高危类别，只读安全策略禁止绑定。",
    errNothingToUndo: "当前没有可撤销的更改。",
    errInvalidImport: "配置格式校验未通过，请检查字段名称与动作列表。",
    errGeneric: "操作未完成，请稍后重试。",
  },

  en: {
    appTitle: "Codex Micro Keypad",
    appSubtitle: "4×4 Desktop Hardware Workbench",
    defaultProductName: "Codex Micro",

    connUsb: "USB Connected",
    connBle: "Bluetooth Connected",
    connOnline: "Connected",
    connOffline: "Offline",
    chargingTag: "Charging",
    batteryText: (pct, charging) => (charging ? `${pct}% · Charging` : `${pct}%`),
    firmwareOfficial: (ver) => (ver ? `Official v${ver}` : "Official"),
    firmwareCommunity: (ver) => (ver ? `Community v${ver}` : "Community Replica"),
    firmwareGeneric: (ver) => `Firmware v${ver}`,
    btnReconnect: "Reconnect",
    btnReconnecting: "Reconnecting…",

    errNoMachine: "No computer selected yet. Open extension settings and choose the Mac or Linux computer where your keypad is connected.",
    errMacInputMonitoring:
      "macOS Input Monitoring permission required: open System Settings › Privacy & Security › Input Monitoring, enable Persona Link (or your terminal), then click Reconnect.",
    errLinuxPermission: "Device read/write permission is missing on the selected Linux computer. Configure local device access and click Reconnect.",
    errNotAttached: "Keypad not detected. Check your USB cable or Bluetooth pairing.",
    errNodeOffline: "The selected computer is offline. Make sure Persona Link is running on that computer.",
    errDisconnectedGeneric: "Keypad is currently disconnected. Click Reconnect to try again.",
    errLightSync: "Status light update did not receive an acknowledgement; key presses remain active.",

    lightsSwitchLabel: "RGB Lights",
    lightsOn: "On",
    lightsOff: "Off",
    brightnessLabel: "Brightness",
    brightnessDownAria: "Decrease light brightness",
    brightnessUpAria: "Increase light brightness",
    autoFillLabel: "Auto-fill unbound keys",
    presetGroupLabel: "Preset",
    presetConversations: "Conversations",
    presetNavigation: "Navigation",
    presetCustom: "Custom",
    btnUndo: "Undo",
    btnImportExport: "Import / Export",

    calBannerTitle: "One-time 6-key light calibration needed",
    calBannerBody:
      "Status lights stay paused on uncalibrated community firmware so colors never appear on the wrong keys. Key presses already work normally.",
    btnStartCalibration: "Start 6-Key Calibration",
    calActiveBadge: (stepNum) => `Light Calibration · Step ${stepNum} / 6`,
    calActiveTitle: "Click the conversation key glowing white on your physical keypad",
    calActiveBody:
      "One conversation key on your physical keypad is currently lit bright white. Click that matching key on the 4×4 canvas below (or choose its slot button) to pair it.",
    calSlotConfirmed: (slotNum) => `Slot ${slotNum} ✓`,
    calSlotPick: (slotNum) => `Glowing key is Slot ${slotNum}`,
    btnRetryStep: "Retry Step",
    btnCancelCalibration: "Cancel",

    canvasHeading: "1:1 Physical Keypad Layout",
    canvasHintCalibration: "Calibration active: click the glowing conversation key on the 4×4 pad below",
    canvasHintNormal: "Select any key, rotary direction, or the joystick to inspect and customize",
    rotaryGroupTitle: "Rotary Knob",
    rotaryCcwShort: "Left",
    rotaryPressShort: "Press",
    rotaryCwShort: "Right",
    joystickShort: "Joystick",
    joystickSub: "Arrows",
    statusBayLabel: "Status LEDs",
    statusLedConn: "Connection indicator",
    statusLedAttn: "Attention indicator",
    statusLedRgb: "Light sync indicator",
    powerPillOnline: "Online",
    powerPillOffline: "Standby",

    statusLabels: {
      needs_you: "Needs You",
      blocked: "Blocked",
      working: "Working",
      unread: "Unread",
      idle: "Idle",
      offline: "Offline",
      missing: "Archived",
      unbound: "Unassigned",
    },
    legendTitle: "5-Tier Under-Glow Legend",
    modePreviewShort: "Preview+Open",
    modeDirectShort: "Direct Open",
    modeCustomShort: "Custom",
    pinTagPinned: "Pinned",
    pinTagAuto: "Auto",
    calMappedBadge: "Mapped",
    calTapToMatch: "Click to pair",
    unboundKeyAction: "Unassigned",

    slotTitle: (n) => `Slot ${n}`,
    slotDesc: (n) => `Conversation key ${n} · Live 5-tier status under-glow`,
    keys: {
      ENC_CCW: { title: "Rotary Knob · Turn Left", short: "Turn Left", desc: "Triggered on each counter-clockwise detent tick" },
      ENC_CLK: { title: "Rotary Knob · Press", short: "Press Knob", desc: "Triggered when pressing the top-left dial straight down" },
      ENC_CW: { title: "Rotary Knob · Turn Right", short: "Turn Right", desc: "Triggered on each clockwise detent tick" },
      ACT06: { title: "Quick Action Key", short: "Quick Action", desc: "Row 3 left lightning key · Ideal for jumping to conversations needing attention" },
      ACT07: { title: "Confirm Key", short: "Confirm", desc: "Row 3 circle-check key · Read-only navigation, never auto-approves cards" },
      ACT08: { title: "Cancel Key", short: "Cancel", desc: "Row 3 circle-close key · Read-only navigation, never deletes or archives" },
      ACT09: { title: "Branch Key", short: "Branch", desc: "Row 3 right branch key · Focus waiting cards or switch workspace tabs" },
      ACT10: { title: "Voice Key", short: "Voice", desc: "Bottom microphone key · Focus the message composer for voice or typing" },
      ACT11: { title: "Edit Key", short: "Edit", desc: "Bottom pencil key · Toggle sidebars or detail panels" },
      ACT12: { title: "Quick Command Key", short: "Command", desc: "Bottom-right command key · Open the workbench or command palette" },
      JOYSTICK: { title: "4-Way Joystick", short: "Joystick", desc: "Top-right 4-way directional hat · Native OS arrow keys" },
    },

    inspectorEyebrowSlot: "Conversation Key & Light",
    inspectorEyebrowEncoder: "Top-Left Rotary Knob",
    inspectorEyebrowAction: "Function Action Key",
    inspectorEyebrowJoystick: "Native Hardware Input",
    btnTestKeyLight: "Test Key Light",
    btnTestingLight: "Flashing…",
    testLightOfflineHint: "Connect your keypad to flash and test this key light",

    sectionSessionAssign: "Assigned Conversation",
    sessionAssignHint: "Pin any active conversation to this key, or leave on auto-fill to track active sessions by priority.",
    optionAutoFill: "Auto-fill active conversation (unpinned)",
    optionUnassigned: "Unassigned (leave empty)",
    optionPinnedMissing: (title) => `${title} (offline)`,
    btnUnpinSlot: "Unpin",
    currentBoundEmpty: "No active conversation assigned",
    assistantTag: "Assistant",

    sectionClickMode: "Click Mode",
    modePreviewTitle: "Preview + Open",
    modePreviewDesc: "Single-press previews status card; double-press opens conversation",
    modeDirectTitle: "Direct Open",
    modeDirectDesc: "Single-press opens the bound conversation immediately",
    btnApplyAllSix: "Apply to all 6 keys",

    sectionGestures: "Gesture Bindings",
    sectionGesturesCollapsible: "Gesture Bindings (Tap / Double / Hold)",
    gestureTap: "Single Press",
    gestureDouble: "Double Press",
    gestureHold: "Long Hold",
    gestureRotate: "On Detent Turn",
    rotaryPulseNote: "Left and right rotary ticks are instantaneous pulses and take a single turn action; pressing the knob supports single, double, and hold gestures.",
    actionUnboundOption: "No action (unassigned)",
    pickerTargetSettingsLabel: "Settings Destination",
    pickerTargetSlotLabel: "Target Slot",
    btnSaveBinding: "Save Binding",
    btnResetDraft: "Reset",
    bindingSavedBadge: "Saved",
    bindingDirtyBadge: "Unsaved edits",

    joystickNoteTitle: "Native OS Directional Arrows",
    joystickNoteBody:
      "The top-right 4-way joystick sends standard operating-system arrow keys (↑ ↓ ← →) directly from the keypad hardware for scrolling lists and moving the text cursor—no custom driver mapping needed.",
    safetyNoteTitle: "Read-Only Safety Guarantee",
    safetyNoteBody:
      "Keypad actions only navigate, focus, or preview conversations. They never auto-approve cards, send messages, delete conversations, or alter permission modes.",

    actionGroups: {
      conversations: "Conversations & Attention",
      navigation: "Workspace Navigation",
      page: "Current Page View",
    },
    safeActions: {
      "slot.preview": {
        label: "Preview Slot Conversation",
        description: "Show the floating live status card for the target conversation slot",
      },
      "slot.open": {
        label: "Open Slot Conversation",
        description: "Navigate directly to the conversation assigned to the target slot",
      },
      "nav.persona": {
        label: "Open Persona Assistant",
        description: "Jump to the main Persona Assistant conversation",
      },
      "attention.next_global": {
        label: "Next Needs-Attention (All)",
        description: "Jump to the next conversation awaiting your input across all sessions",
      },
      "attention.next_bound": {
        label: "Next Needs-Attention (Slots 1–6)",
        description: "Jump to the next conversation needing attention among the 6 keypad slots",
      },
      "conv.new_draft": {
        label: "New Conversation Draft",
        description: "Open Persona Assistant and focus the message input without sending",
      },
      "nav.jump": {
        label: "Quick Jump",
        description: "Toggle the quick jump search palette",
      },
      "nav.commands": {
        label: "Command Palette",
        description: "Open the read-only command palette",
      },
      "nav.prev_tab": {
        label: "Previous Tab",
        description: "Switch to the previous workspace tab",
      },
      "nav.next_tab": {
        label: "Next Tab",
        description: "Switch to the next workspace tab",
      },
      "nav.prev_row": {
        label: "Previous Conversation Row",
        description: "Move selection to the previous row in the current list",
      },
      "nav.next_row": {
        label: "Next Conversation Row",
        description: "Move selection to the next row in the current list",
      },
      "nav.settings": {
        label: "Open Settings or Workbench",
        description: "Navigate to a specific Settings section or the Keypad Workbench",
      },
      "page.focus_input": {
        label: "Focus Message Input",
        description: "Move keyboard focus to the message composer without submitting",
      },
      "page.focus_card": {
        label: "Focus Waiting Card",
        description: "Scroll to and focus the active waiting card without approving it",
      },
      "page.right_panel": {
        label: "Toggle Right Panel",
        description: "Show or hide the right detail panel",
      },
      "page.left_sidebar": {
        label: "Toggle Left Sidebar",
        description: "Show or hide the left navigation sidebar",
      },
      "page.terminal_chat": {
        label: "Toggle Terminal / Chat View",
        description: "Switch between chat and terminal presentation",
      },
    },

    settingsTargets: {
      general: "General",
      appearance: "Appearance",
      "interface-layout": "Interface & Layout",
      notifications: "Notifications",
      shortcuts: "Shortcuts",
      assistant: "Assistant",
      memory: "Memory",
      knowledge: "Knowledge",
      automation: "Automation",
      safety: "Safety",
      "background-ai": "Background AI",
      models: "Models",
      agents: "Agents",
      repositories: "Repositories",
      skills: "Skills",
      integrations: "Integrations",
      devices: "Computers & Devices",
      hub: "Persona Server",
      labs: "Labs",
      workbench: "Keypad Workbench",
    },

    modalImportExportTitle: "Import / Export Keymap",
    modalImportExportDesc: "Copy your current JSON layout as a backup, or paste a saved layout below and click Import Layout (reversible with single-step Undo).",
    modalTextareaLabel: "Keymap JSON",
    modalTextareaPlaceholder: "Paste Keymap JSON here…",
    btnRefreshExport: "Reload Current",
    btnCopyJson: "Copy JSON",
    btnCopiedJson: "Copied",
    btnApplyImport: "Import Layout",
    btnCloseModal: "Close",
    importEmptyErr: "Paste a keymap JSON document before importing.",

    loadingText: "Loading Codex Micro Workbench…",
    loadErrorTitle: "Unable to load Keypad Workbench",
    btnRetryLoad: "Try Again",
    toastBindingSaved: "Key binding saved",
    toastPresetApplied: "Keymap preset applied",
    toastSlotModeSaved: "Click mode updated",
    toastAllSlotModeSaved: "Click mode applied to all 6 conversation keys",
    toastUndone: "Previous keymap restored",
    toastSlotAssigned: "Conversation slot updated",
    toastLightsUpdated: "Lighting preferences updated",
    toastReconnectSent: "Reconnect requested",
    toastTestLedOk: "Key light test triggered",
    toastTestLedFail: "Key light test did not receive device confirmation",
    toastCalibrationDone: "6-key light calibration complete — RGB lights enabled",
    toastCalibrationStep: (done) => `Paired key ${done} of 6`,
    toastCalibrationCancelled: "Light calibration cancelled",
    toastImported: "Keymap imported",
    toastCopied: "Keymap JSON copied to clipboard",
    errForbiddenAction: "That action category is blocked by the read-only keypad safety policy.",
    errNothingToUndo: "Nothing to undo.",
    errInvalidImport: "Keymap JSON failed validation. Check field names and allowed actions.",
    errGeneric: "Could not complete action. Please try again.",
  },

  ja: {
    appTitle: "Codex Micro キーパッド",
    appSubtitle: "4×4 デスクトップハードウェアワークベンチ",
    defaultProductName: "Codex Micro",

    connUsb: "USB 接続中",
    connBle: "Bluetooth 接続中",
    connOnline: "接続中",
    connOffline: "未接続",
    chargingTag: "充電中",
    batteryText: (pct, charging) => (charging ? `${pct}% · 充電中` : `${pct}%`),
    firmwareOfficial: (ver) => (ver ? `公式ファームウェア v${ver}` : "公式ファームウェア"),
    firmwareCommunity: (ver) => (ver ? `コミュニティ版 v${ver}` : "コミュニティ互換機"),
    firmwareGeneric: (ver) => `ファームウェア v${ver}`,
    btnReconnect: "再接続",
    btnReconnecting: "再接続中…",

    errNoMachine: "接続先のコンピュータが未選択です。拡張機能の設定からキーパッドを接続した Mac または Linux を選択してください。",
    errMacInputMonitoring:
      "macOS の「入力監視」権限が必要です：「システム設定 › プライバシーとセキュリティ › 入力監視」で Persona Link（またはターミナル）を許可してから「再接続」をクリックしてください。",
    errLinuxPermission: "選択された Linux コンピュータでデバイスの読み書き権限が不足しています。アクセス権を設定してから「再接続」をクリックしてください。",
    errNotAttached: "キーパッドが検出されません。USB ケーブルまたは Bluetooth ペアリングを確認してください。",
    errNodeOffline: "選択されたコンピュータがオフラインです。Persona Link が起動しているか確認してください。",
    errDisconnectedGeneric: "キーパッドが切断されています。「再接続」をクリックして再試行してください。",
    errLightSync: "ライト更新の応答を確認できませんでしたが、キー操作は引き続き利用できます。",

    lightsSwitchLabel: "ステータスライト",
    lightsOn: "オン",
    lightsOff: "オフ",
    brightnessLabel: "明るさ",
    brightnessDownAria: "ライトの明るさを下げる",
    brightnessUpAria: "ライトの明るさを上げる",
    autoFillLabel: "空きスロットを自動割当",
    presetGroupLabel: "プリセット",
    presetConversations: "会話優先",
    presetNavigation: "ナビ優先",
    presetCustom: "カスタム",
    btnUndo: "元に戻す",
    btnImportExport: "読み込み / 書き出し",

    calBannerTitle: "初回 6キーライト校正が必要です",
    calBannerBody:
      "未校正の互換ファームウェアでは配色の入れ替わりを防ぐためライトを一時停止しています。キー入力はそのまま利用できます。",
    btnStartCalibration: "6キーライト校正を開始",
    calActiveBadge: (stepNum) => `ライト校正 · ステップ ${stepNum} / 6`,
    calActiveTitle: "実機で白く点灯している会話キーをクリックしてください",
    calActiveBody:
      "実機のキーパッドで1つの会話キーが白く点灯しています。下の 4×4 パッド（またはスロットボタン）から同じ位置のキーを選んでペアリングしてください。",
    calSlotConfirmed: (slotNum) => `スロット ${slotNum} ✓`,
    calSlotPick: (slotNum) => `点灯中はスロット ${slotNum}`,
    btnRetryStep: "このステップを再点灯",
    btnCancelCalibration: "キャンセル",

    canvasHeading: "1:1 実機キーレイアウト",
    canvasHintCalibration: "校正モード中：白く光っている会話キーを下の 4×4 パッドからクリックしてください",
    canvasHintNormal: "キー・ノブ回転方向・ジョイスティックを選択して右パネルで設定できます",
    rotaryGroupTitle: "ロータリーノブ",
    rotaryCcwShort: "左回転",
    rotaryPressShort: "押下",
    rotaryCwShort: "右回転",
    joystickShort: "ジョイスティック",
    joystickSub: "方向キー",
    statusBayLabel: "状態ランプ",
    statusLedConn: "接続ランプ",
    statusLedAttn: "要確認ランプ",
    statusLedRgb: "ライト同期ランプ",
    powerPillOnline: "オンライン",
    powerPillOffline: "待機中",

    statusLabels: {
      needs_you: "確認待ち",
      blocked: "ブロック中",
      working: "実行中",
      unread: "未読あり",
      idle: "待機中",
      offline: "オフライン",
      missing: "アーカイブ済",
      unbound: "未割り当て",
    },
    legendTitle: "5段階ステータスライト凡例",
    modePreviewShort: "プレビュー+開く",
    modeDirectShort: "直接開く",
    modeCustomShort: "カスタム",
    pinTagPinned: "固定",
    pinTagAuto: "自動",
    calMappedBadge: "完了",
    calTapToMatch: "クリックして登録",
    unboundKeyAction: "未設定",

    slotTitle: (n) => `スロット ${n}`,
    slotDesc: (n) => `会話キー ${n} · 5段階ステータスバックライト連動`,
    keys: {
      ENC_CCW: { title: "ロータリーノブ · 左回転", short: "左回転", desc: "左上ダイヤルを反時計回りに1目盛り回したときに実行" },
      ENC_CLK: { title: "ロータリーノブ · 押下", short: "ノブ押下", desc: "左上ダイヤルを押し込んだときに実行" },
      ENC_CW: { title: "ロータリーノブ · 右回転", short: "右回転", desc: "左上ダイヤルを時計回りに1目盛り回したときに実行" },
      ACT06: { title: "クイック操作キー", short: "クイック操作", desc: "3段目左端の稲妻キー · 確認待ちの会話への移動に最適" },
      ACT07: { title: "確認キー", short: "確認キー", desc: "3段目のチェックキー · 読み取り専用移動のみ（自動承認は行いません）" },
      ACT08: { title: "キャンセルキー", short: "キャンセル", desc: "3段目のクローズキー · 読み取り専用移動のみ（削除やアーカイブは行いません）" },
      ACT09: { title: "ブランチキー", short: "ブランチ", desc: "3段目右端のブランチキー · 確認待ちカードの表示やタブ切替に利用" },
      ACT10: { title: "音声キー", short: "音声キー", desc: "下段のマイクキー · 入力欄に素早くフォーカス" },
      ACT11: { title: "編集キー", short: "編集キー", desc: "下段のペンシルキー · サイドバーや詳細パネルを開閉" },
      ACT12: { title: "コマンドキー", short: "コマンド", desc: "右下のコマンドキー · ワークベンチやコマンドパレットを表示" },
      JOYSTICK: { title: "4方向ジョイスティック", short: "ジョイスティック", desc: "右上の4方向スティック · OS標準の矢印キー出力" },
    },

    inspectorEyebrowSlot: "会話スロットとライト",
    inspectorEyebrowEncoder: "左上ロータリーノブ",
    inspectorEyebrowAction: "ファンクションキー",
    inspectorEyebrowJoystick: "標準ハードウェア入力",
    btnTestKeyLight: "キーライトをテスト",
    btnTestingLight: "点灯中…",
    testLightOfflineHint: "キーパッド接続中にこのキーのライトをテスト点灯できます",

    sectionSessionAssign: "割り当てる会話",
    sessionAssignHint: "特定の会話をこのキーに固定するか、自動割り当てで優先度順に追跡できます。",
    optionAutoFill: "アクティブな会話を自動割り当て（固定しない）",
    optionUnassigned: "未割り当て（空のままにする）",
    optionPinnedMissing: (title) => `${title}（オフライン）`,
    btnUnpinSlot: "固定を解除",
    currentBoundEmpty: "割り当てられた会話はありません",
    assistantTag: "アシスタント",

    sectionClickMode: "クリック動作モード",
    modePreviewTitle: "プレビュー + 開く",
    modePreviewDesc: "1回押しでステータスをプレビュー、2回押しで会話を開く",
    modeDirectTitle: "1回押しで直接開く",
    modeDirectDesc: "1回押すだけで割り当てた会話画面へ移動します",
    btnApplyAllSix: "全6キーに適用",

    sectionGestures: "ジェスチャー割り当て",
    sectionGesturesCollapsible: "ジェスチャー詳細設定（単押し / 2回押し / 長押し）",
    gestureTap: "1回押し",
    gestureDouble: "2回押し",
    gestureHold: "長押し",
    gestureRotate: "回転時の動作",
    rotaryPulseNote: "ノブの左右回転はパルス入力のため単一アクションのみ設定できます。ノブ押下は1回押し・2回押し・長押しに対応しています。",
    actionUnboundOption: "動作なし（未設定）",
    pickerTargetSettingsLabel: "開く設定ページ",
    pickerTargetSlotLabel: "対象スロット",
    btnSaveBinding: "割り当てを保存",
    btnResetDraft: "リセット",
    bindingSavedBadge: "保存済み",
    bindingDirtyBadge: "未保存の変更",

    joystickNoteTitle: "OS標準の方向キー出力",
    joystickNoteBody:
      "右上の4方向ジョイスティックはハードウェアから直接 OS 標準の矢印キー（↑ ↓ ← →）を送信します。リストの上下移動やテキストカーソル操作にそのまま使えます。",
    safetyNoteTitle: "読み取り専用の安全設計",
    safetyNoteBody:
      "キーパッドの操作は画面移動・フォーカス・プレビュー表示のみを行います。カードの自動承認、メッセージ送信、会話の削除、権限モード変更は一切行いません。",

    actionGroups: {
      conversations: "会話と要確認ジャンプ",
      navigation: "画面ナビゲーション",
      page: "ページ内表示・フォーカス",
    },
    safeActions: {
      "slot.preview": {
        label: "スロット会話をプレビュー",
        description: "対象スロットの会話ステータスをオーバーレイで表示します",
      },
      "slot.open": {
        label: "スロット会話を開く",
        description: "対象スロットに割り当てられた会話へ直接移動します",
      },
      "nav.persona": {
        label: "メインアシスタントを開く",
        description: "Persona メインアシスタントの会話画面へ移動します",
      },
      "attention.next_global": {
        label: "次の要確認会話（全体）",
        description: "全セッションの中から次に確認が必要な会話へ移動します",
      },
      "attention.next_bound": {
        label: "次の要確認会話（スロット 1–6）",
        description: "6つの会話キーの中から次に確認が必要な会話へ移動します",
      },
      "conv.new_draft": {
        label: "新規会話の下書き",
        description: "アシスタント画面を開き送信せずに入力欄へフォーカスします",
      },
      "nav.jump": {
        label: "クイックジャンプ",
        description: "クイックジャンプ検索パネルを開閉します",
      },
      "nav.commands": {
        label: "コマンドパレット",
        description: "読み取り専用のコマンドパレットを開きます",
      },
      "nav.prev_tab": {
        label: "前のタブ",
        description: "前のワークスペースタブに切り替えます",
      },
      "nav.next_tab": {
        label: "次のタブ",
        description: "次のワークスペースタブに切り替えます",
      },
      "nav.prev_row": {
        label: "前の会話項目",
        description: "現在のリストで1つ上の項目を選択します",
      },
      "nav.next_row": {
        label: "次の会話項目",
        description: "現在のリストで1つ下の項目を選択します",
      },
      "nav.settings": {
        label: "設定またはワークベンチを開く",
        description: "指定した設定セクションまたはキーパッドワークベンチを開きます",
      },
      "page.focus_input": {
        label: "メッセージ入力欄にフォーカス",
        description: "送信せずにメッセージ入力欄へカーソルを移動します",
      },
      "page.focus_card": {
        label: "確認待ちカードにフォーカス",
        description: "承認せず確認待ちカードの位置へスクロールします",
      },
      "page.right_panel": {
        label: "右パネルを開閉",
        description: "右側の詳細パネルを表示または非表示にします",
      },
      "page.left_sidebar": {
        label: "左サイドバーを開閉",
        description: "左側のナビゲーションサイドバーを開閉します",
      },
      "page.terminal_chat": {
        label: "ターミナル／チャット表示切替",
        description: "チャット表示とターミナル表示を切り替えます",
      },
    },

    settingsTargets: {
      general: "一般",
      appearance: "外観",
      "interface-layout": "インターフェースとレイアウト",
      notifications: "通知",
      shortcuts: "ショートカット",
      assistant: "アシスタント",
      memory: "メモリ",
      knowledge: "ナレッジ",
      automation: "オートメーション",
      safety: "セーフティ",
      "background-ai": "バックグラウンドAI",
      models: "モデル",
      agents: "エージェント",
      repositories: "リポジトリ",
      skills: "スキル",
      integrations: "連携と拡張機能",
      devices: "コンピュータとデバイス",
      hub: "Persona サーバー",
      labs: "ラボ",
      workbench: "キーパッドワークベンチ",
    },

    modalImportExportTitle: "キー配置の読み込み / 書き出し",
    modalImportExportDesc: "現在の設定 JSON をコピーしてバックアップするか、保存済みの JSON を貼り付けて適用できます（元に戻すボタンで復元可能）。",
    modalTextareaLabel: "キー配置 JSON",
    modalTextareaPlaceholder: "ここにキー配置 JSON を貼り付け…",
    btnRefreshExport: "現在の設定を再取得",
    btnCopyJson: "JSON をコピー",
    btnCopiedJson: "コピー済み",
    btnApplyImport: "読み込んで適用",
    btnCloseModal: "閉じる",
    importEmptyErr: "読み込む JSON を貼り付けてください。",

    loadingText: "キーパッドワークベンチを読み込み中…",
    loadErrorTitle: "ワークベンチを読み込めませんでした",
    btnRetryLoad: "再試行",
    toastBindingSaved: "キー割り当てを保存しました",
    toastPresetApplied: "プリセットを適用しました",
    toastSlotModeSaved: "クリック動作を更新しました",
    toastAllSlotModeSaved: "全6キーにクリック動作を適用しました",
    toastUndone: "直前のキー配置に戻しました",
    toastSlotAssigned: "会話スロットを更新しました",
    toastLightsUpdated: "ライト設定を更新しました",
    toastReconnectSent: "再接続をリクエストしました",
    toastTestLedOk: "キーライトのテスト点灯を送信しました",
    toastTestLedFail: "ライト応答を確認できませんでした",
    toastCalibrationDone: "6キーライト校正が完了し、ステータスライトが有効になりました",
    toastCalibrationStep: (done) => `${done} / 6 キーのライト位置を登録しました`,
    toastCalibrationCancelled: "ライト校正をキャンセルしました",
    toastImported: "キー配置を読み込みました",
    toastCopied: "JSON をクリップボードにコピーしました",
    errForbiddenAction: "この操作は読み取り専用の安全ポリシーにより禁止されています。",
    errNothingToUndo: "元に戻せる変更がありません。",
    errInvalidImport: "JSON の検証に失敗しました。項目名とアクションを確認してください。",
    errGeneric: "操作を完了できませんでした。もう一度お試しください。",
  },
};

export const SUPPORTED_LOCALES = Object.freeze(["zh-Hans", "en", "ja"]);

export function createI18n(locale) {
  return CATALOG[normalizeLocale(locale)] || CATALOG.en;
}

export function cleanFirmwareVersion(rawVersion) {
  const raw = String(rawVersion || "").trim();
  if (!raw) return "";
  const match = raw.match(/^v?(\d+\.\d+\.\d+)/i);
  return match ? match[1] : "";
}

export function formatFriendlyDeviceError(state, s) {
  if (!state?.machine_id) {
    return { kind: "no_machine", text: s.errNoMachine };
  }
  const raw = String(state?.device?.last_error || "").toLowerCase();
  if (!raw) {
    return { kind: "disconnected", text: s.errDisconnectedGeneric };
  }
  if (raw.includes("no host computer") || raw.includes("no node configured")) {
    return { kind: "no_machine", text: s.errNoMachine };
  }
  if (raw.includes("input monitoring") || raw.includes("not permitted")) {
    return { kind: "input_monitoring", text: s.errMacInputMonitoring };
  }
  if (raw.includes("permission denied") || raw.includes("udev")) {
    return { kind: "linux_permission", text: s.errLinuxPermission };
  }
  if (raw.includes("node unreachable")) {
    return { kind: "node_offline", text: s.errNodeOffline };
  }
  if (raw.includes("not attached") || raw.includes("disconnected")) {
    return { kind: "not_attached", text: s.errNotAttached };
  }
  return { kind: "disconnected", text: s.errDisconnectedGeneric };
}

export function formatActionLabel(actionId, target, slot, s) {
  if (!actionId) return s.unboundKeyAction;
  const meta = s.safeActions[actionId];
  const base = meta ? meta.label : s.unboundKeyAction;
  if (actionId === "nav.settings" && target) {
    const tLabel = s.settingsTargets[target] || target;
    return `${base} · ${tLabel}`;
  }
  if ((actionId === "slot.preview" || actionId === "slot.open") && typeof slot === "number" && slot >= 0 && slot < 6) {
    return `${base} · ${s.slotTitle(slot + 1)}`;
  }
  return base;
}
