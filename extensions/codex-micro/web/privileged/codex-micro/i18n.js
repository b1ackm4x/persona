// Trilingual human-friendly localization (zh-Hans, en, ja) for the v3 Codex Micro Settings UI.
// Zero raw hardware or wire-protocol tokens appear in any user-facing string.

export function normalizeLocale(locale) {
  const raw = String(locale || "").trim().toLowerCase();
  if (raw.startsWith("zh")) return "zh-Hans";
  if (raw.startsWith("ja")) return "ja";
  return "en";
}

export function detectBrowserLocale(nav = typeof navigator !== "undefined" ? navigator : null) {
  const candidate =
    (Array.isArray(nav?.languages) && nav.languages.find((item) => typeof item === "string" && item.trim())) ||
    (typeof nav?.language === "string" ? nav.language : "");
  return normalizeLocale(candidate || "en");
}

export function htmlLangForLocale(locale) {
  const norm = normalizeLocale(locale);
  if (norm === "zh-Hans") return "zh-CN";
  if (norm === "ja") return "ja";
  return "en";
}

const CATALOG = {
  "zh-Hans": {
    appTitle: "本机小键盘",
    appSubtitle: "连接外接小键盘，快捷预览、切换对话并同步按键状态灯。",
    defaultProductName: "本机小键盘",
    tocTitle: "本页目录",
    sectionDevice: "设备",
    sectionKeys: "按键与对话",
    sectionLights: "灯光",
    sectionAdvanced: "高级",

    // Section 1: Device card & inline notice
    connOnline: "已连接",
    connOffline: "未连接",
    connNoMachine: "未选择小键盘所在电脑",
    transportUsb: "USB",
    transportBle: "蓝牙",
    transportDual: "在线",
    transportOffline: "离线",
    stripEditableHint: "配置仍可编辑，连接后自动同步灯光",
    stripBoundCount: (count) => `已绑 ${count}/6`,
    stripReplicaBadge: "兼容 Codex Micro",
    batteryText: (pct, charging) => (charging ? `${pct}% · 充电中` : `${pct}%`),
    firmwareOfficial: (ver) => (ver ? `官方固件 v${ver}` : "官方固件"),
    firmwareCommunity: (ver) => (ver ? `兼容固件 v${ver}` : "兼容版固件"),
    firmwareGeneric: (ver) => (ver ? `固件 v${ver}` : "标准固件"),
    btnReconnect: "一键重连",
    btnReconnecting: "重连中…",
    moreMenuAria: "更多操作",
    dismissNoticeAria: "关闭提示",

    // Friendly Error & Permission Guidance
    errNoMachine: "尚未选择连接小键盘的电脑。请在此扩展的配置中选择连接了小键盘的 Mac 或 Linux 电脑。",
    errMacInputMonitoring:
      "macOS 访问蓝牙小键盘需要一次性开启「输入监控」授权：请在「系统设置 › 隐私与安全性 › 输入监控」中开启对应程序，完成后点击“一键重连”。",
    formatMacInputMonitoring: (progName) => {
      const name = typeof progName === "string" ? progName.trim() : "";
      return name
        ? `macOS 访问蓝牙小键盘需要一次性开启「输入监控」授权：请在系统设置中勾选允许「${name}」，完成后点击“一键重连”。`
        : "macOS 访问蓝牙小键盘需要一次性开启「输入监控」授权：请在「系统设置 › 隐私与安全性 › 输入监控」中开启对应程序，完成后点击“一键重连”。";
    },
    btnOpenPrivacySettings: "打开授权设置",
    errLinuxPermission: "所选电脑尚未授予小键盘访问权限，请配置本地设备读写规则后点击“一键重连”。",
    errNotAttached: "小键盘已断开连接，挂起的手势和预览已清空。需要时可点击“一键重连”。",
    errNodeOffline: "所选电脑当前不在线，请确认该电脑上的 Persona Link 正在运行。",
    errDisconnectedGeneric: "小键盘已断开连接，挂起的手势和预览已清空。需要时可点击“一键重连”。",
    errLightSync: "暂时未能刷新小键盘状态灯，按键操作不受影响，可稍后重连再试。",
    uncalibratedNotice: "该设备的灯位尚未完成校准验证，为避免亮错位置暂不自动写灯。",
    btnStartCalibrationShort: "开始校准",

    // Section 2: Keys & Conversations toolbar & calibration
    btnClearAllBindings: "清空对话绑定",
    presetGroupLabel: "键位预设",
    presetConversations: "对话",
    presetNavigation: "导航",
    presetCustom: "自定义",
    btnUndoShort: "撤销",
    btnUndo: "撤销上一步",
    btnKeyLocateCalibrate: "按键定位",
    btnCalibratingActive: "校准中",
    btnImportExport: "导入 / 导出配置",

    calActiveBadge: (stepNum) => `灯光校准 · 第 ${stepNum} / 6 步`,
    calActiveTitle: "哪颗键亮了？点选小键盘上当前亮灯的对话键",
    calActiveBody: "实体小键盘上正有一颗对话键亮起，请点击下方 4×4 画布上的对应键帽（或快捷按钮）确认位置；点击已确认的步骤圆点可单独重测该步。",
    calStepPipAria: (stepNum, done) => (done ? `重新校准第 ${stepNum} 步` : `第 ${stepNum} 步`),
    calSlotConfirmed: (slotNum) => `对话键 ${slotNum} ✓`,
    calSlotPick: (slotNum) => `对话键 ${slotNum}`,
    calKeyCandidate: "是它？",
    calKeyLed: (num) => `灯 ${num}`,
    btnRetryStep: "重新点亮当前步",
    btnCancelCalibration: "退出校准",

    // Left Column: 4x4 Hardware Stage
    canvasPromptConfigure: "点按键帽进行配置",
    canvasPromptCalibrate: "点选亮灯的那颗对话键",
    canvasViewBadge: "俯视图 · 实际布局",
    rotaryGroupTitle: "旋钮",
    rotaryCcwShort: "左转",
    rotaryPressShort: "按下",
    rotaryCwShort: "右转",
    joystickShort: "四向摇杆",
    statusBayLabel: "状态指示与电源模式键",
    statusLedConn: "连接指示灯",
    statusLedAttn: "待处理指示灯",
    statusLedRgb: "状态灯同步指示",

    // Concise 5-tier status words (matching v3 keycaps & conversation rows)
    statusLabels: {
      needs_you: "需要你",
      blocked: "受阻",
      working: "进行中",
      unread: "未读",
      idle: "空闲",
      offline: "离线",
      missing: "已失效",
      unbound: "未绑定",
    },
    legendHintNormal: "切换预设不会清空对话绑定",
    legendHintCalibrating: "校准完成后状态灯自动开启",

    // Short 2-4 char keycap labels for command keys & gesture summary
    unboundKeyAction: "未设置",
    actionShort: {
      "slot.preview": "预览",
      "slot.open": "打开",
      "nav.persona": "主对话",
      "attention.next_global": "待处理",
      "attention.next_bound": "已绑待办",
      "conv.new_draft": "新草稿",
      "nav.jump": "跳转",
      "nav.commands": "命令",
      "nav.prev_tab": "上个标签",
      "nav.next_tab": "下个标签",
      "nav.prev_row": "上一项",
      "nav.next_row": "下一项",
      "nav.settings": "设置",
      "page.focus_input": "输入框",
      "page.focus_card": "待处理卡",
      "page.right_panel": "右面板",
      "page.left_sidebar": "左边栏",
      "page.terminal_chat": "终端",
    },
    settingsShort: {
      general: "常规",
      appearance: "外观",
      "interface-layout": "界面布局",
      notifications: "通知",
      shortcuts: "快捷键",
      assistant: "助手",
      memory: "记忆",
      knowledge: "知识库",
      automation: "自动化",
      safety: "权限",
      "background-ai": "后台智能",
      models: "模型",
      agents: "智能体",
      repositories: "仓库",
      skills: "技能",
      integrations: "集成",
      devices: "设备",
      hub: "服务器",
      labs: "实验室",
      workbench: "小键盘",
    },

    // Friendly Key Identities (16 inputs + Joystick)
    slotTitle: (n) => `对话键 ${n}`,
    slotCompactBadge: (n) => `键${n}`,
    slotSyncSub: (st) => `${st} · 键灯同步此对话状态`,
    slotOffSub: "未绑定 · 灯光熄灭",
    keys: {
      ENC_CCW: { title: "旋钮左转", short: "左转", desc: "向左转动左上角金属旋钮一格时触发" },
      ENC_CLK: { title: "旋钮按下", short: "按下", desc: "垂直按下左上角金属旋钮时触发" },
      ENC_CW: { title: "旋钮右转", short: "右转", desc: "向右转动左上角金属旋钮一格时触发" },
      ACT06: { title: "闪电键", short: "闪电键", desc: "快速跳转到需要你处理的对话" },
      ACT07: { title: "确认键", short: "确认键", desc: "只读导航按键，绝不自动批准审批卡" },
      ACT08: { title: "取消键", short: "取消键", desc: "只读导航按键，绝不删除或归档对话" },
      ACT09: { title: "分支键", short: "分支键", desc: "快速定位待处理卡片或切换标签页" },
      ACT10: { title: "语音键", short: "语音键", desc: "快速聚焦消息输入框，准备语音或文字输入" },
      ACT11: { title: "新建键", short: "新建键", desc: "切换详情侧栏或快捷创建草稿" },
      ACT12: { title: "快捷命令键", short: "命令键", desc: "一键打开命令面板或小键盘设置" },
      JOYSTICK: { title: "四向摇杆", short: "四向摇杆", desc: "右上角四向摇杆 · 系统级方向键直通" },
    },
    knobHeaderTitle: "旋钮",
    knobHeaderSub: "左转 · 按下 · 右转 三个动作",
    cmdHeaderSub: "命令键",

    // Right Column: Contextual Inspector
    followedConvLabel: "跟随的对话",
    groupAssistant: "助手对话",
    groupAgents: "智能体会话",
    autoFilledSuffix: "自动跟随",
    btnUnbind: "解绑",
    btnPinCurrent: "固定",
    emptyBoundHint: "还没有绑定对话 — 从下方点选一个",
    missingBoundHint: "该绑定对话已不存在或无权访问，按键不会自动改指其他对话。",
    convSearchPlaceholder: "搜索对话…",
    noConversationsHint: "暂无可绑定的活跃对话，打开对话后即可在此点选绑定。",
    convNoMatch: (q) => `没有匹配“${q}”的对话`,
    convShowAll: (count) => `显示全部 ${count} 个对话`,

    gesturesToggleLabel: "按键手势",
    modePreviewDouble: "预览 + 打开",
    modeDirectOpen: "单击直接打开",
    modeInstantHint: "按下瞬间零延迟响应",
    modeCustomHint: "当前使用自定义按键手势",
    btnApplyAllSix: "应用到全部 6 颗对话键",
    btnTestKeyLight: "测试此键灯光",
    btnTestingLight: "点亮中…",
    testLightOfflineHint: "连接小键盘后可测试此键灯光",

    sectionGestures: "按下时执行",
    gestureTap: "单击",
    gestureDouble: "双击",
    gestureHold: "长按",
    gestureRotate: "转动",
    rotaryPulseNote: "每转一格立即触发一次，转动不支持双击或长按；按下旋钮支持单击、双击与长按。",
    actionUnboundOption: "未设置",
    pickerTargetSettingsLabel: "跳转到哪个设置页",
    pickerTargetSlotLabel: "目标对话键",
    btnSaveBinding: "保存",
    btnResetDraft: "还原",
    bindingSavedBadge: "已保存",
    bindingDirtyBadge: "待保存",

    joystickNoteTitle: "系统级方向键直通",
    joystickNoteBody:
      "右上角四向摇杆由硬件直接输出系统上下左右方向键（↑ ↓ ← →），可用于上下浏览列表、滚动消息和移动光标，无需额外配置。",
    safetyNoteTitle: "只读安全说明",
    safetyNoteBody:
      "仅支持导航、预览、聚焦等安全动作，绝不会发送消息、自动审批卡片、删除对话或修改权限。",

    // Action Groups & 18 Safe Read-Only Actions
    actionGroups: {
      conversations: "对话",
      navigation: "导航",
      page: "页面",
    },
    safeActions: {
      "slot.preview": {
        label: "预览对话",
        description: "弹出目标对话键的实时状态预览浮层",
      },
      "slot.open": {
        label: "打开对话",
        description: "直接跳转到目标对话键跟随的对话",
      },
      "nav.persona": {
        label: "回到主对话",
        description: "一键切回 Persona 主助手对话",
      },
      "attention.next_global": {
        label: "下一个待处理 · 全部",
        description: "在所有活跃对话中切到下一个需要你处理的项",
      },
      "attention.next_bound": {
        label: "下一个待处理 · 已绑",
        description: "在 6 颗对话键中切到下一个需要你处理的项",
      },
      "conv.new_draft": {
        label: "新建空白草稿",
        description: "打开主对话并将焦点移入输入框（不自动发送）",
      },
      "nav.jump": {
        label: "快速跳转",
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
        label: "上一项",
        description: "在当前列表中选中上一条项目",
      },
      "nav.next_row": {
        label: "下一项",
        description: "在当前列表中选中下一条项目",
      },
      "nav.settings": {
        label: "打开设置页",
        description: "跳转到指定设置页面或小键盘设置",
      },
      "page.focus_input": {
        label: "聚焦输入框",
        description: "将光标移入消息输入框（不自动发送）",
      },
      "page.focus_card": {
        label: "聚焦待处理卡片",
        description: "滚动并定位到当前待确认卡片（不自动批准）",
      },
      "page.right_panel": {
        label: "切换右侧面板",
        description: "展开或收起右侧详情面板",
      },
      "page.left_sidebar": {
        label: "切换左侧边栏",
        description: "展开或收起左侧主导航栏",
      },
      "page.terminal_chat": {
        label: "切换终端与对话",
        description: "在对话视图与终端视图之间切换",
      },
    },

    // All 20 Allowed nav.settings Targets
    settingsTargets: {
      general: "常规",
      appearance: "外观",
      "interface-layout": "界面布局",
      notifications: "通知",
      shortcuts: "快捷键",
      assistant: "助手",
      memory: "记忆",
      knowledge: "知识库",
      automation: "自动化",
      safety: "权限",
      "background-ai": "后台智能",
      models: "模型",
      agents: "智能体",
      repositories: "仓库",
      skills: "技能与工具",
      integrations: "集成",
      devices: "设备",
      hub: "Persona 服务器",
      labs: "实验室",
      workbench: "本机小键盘",
    },

    // Section 3: Lighting rows
    lightsEnabledLabel: "启用 RGB 状态灯",
    lightsEnabledHint: "用颜色同步 6 颗对话键的实时状态",
    brightnessLabel: "灯光亮度",
    brightnessDownAria: "降低灯光亮度",
    brightnessUpAria: "提高灯光亮度",
    btnApplyBrightness: "应用",
    autoFillLabel: "自动填充空闲对话键",
    autoFillHint: "未固定对话的按键自动按优先级跟随活跃对话",
    calRowTitle: "复刻版 6 键灯光校准",
    calRowHint: "灯亮错位置或使用兼容固件时校准一次，约 20 秒",
    calVerifiedBadge: "已校准",
    calUnverifiedBadge: "未校准",
    btnRecalibrate: "重新校准",

    // Section 4: Advanced rows & Modal
    advFirmwareLabel: "固件与设备摘要",
    advFirmwareOffline: "连接小键盘后显示硬件与固件信息",
    advUndoHint: "恢复最近一次键位、预设或导入修改",
    advImportExportLabel: "导入 / 导出配置 JSON",
    advImportExportHint: "备份当前键位与对话槽位配置，或粘贴已有配置导入",

    modalImportExportTitle: "导入 / 导出配置 JSON",
    modalImportExportDesc: "复制下方配置文本进行备份，或粘贴已有配置后点击“导入并应用”（支持一键撤销）。",
    modalTextareaLabel: "键位配置 JSON",
    modalTextareaPlaceholder: "粘贴导出的配置 JSON…",
    btnRefreshExport: "重新读取",
    btnCopyJson: "复制 JSON",
    btnCopiedJson: "已复制",
    btnApplyImport: "导入并应用",
    btnCloseModal: "关闭",
    importEmptyErr: "请先粘贴要导入的配置内容。",

    // Loading, Empty & Toasts
    loadingText: "正在加载本机小键盘设置…",
    loadErrorTitle: "暂时无法加载小键盘设置",
    loadErrorBody: "请确认扩展服务正在运行，随后点击重试。",
    btnRetryLoad: "重试",
    toastBindingSaved: "按键手势已保存",
    toastPresetApplied: "预设方案已切换",
    toastSlotModeSaved: "对话键触发方式已更新",
    toastAllSlotModeSaved: "已应用到全部 6 颗对话键",
    toastUndone: "已撤销上一步更改",
    toastSlotAssigned: "跟随的对话已更新",
    toastSlotsCleared: "已清空固定的对话绑定",
    toastLightsUpdated: "灯光设置已更新",
    toastReconnectSent: "已发起一键重连",
    toastPrivacyOpened: "已在所选 Mac 上打开输入监控授权设置",
    toastTestLedOk: "已点亮测试灯光",
    toastTestLedFail: "设备暂未确认本次灯光测试",
    toastCalibrationDone: "灯位校准完成，状态灯已开启",
    toastCalibrationStep: (done) => `已确认第 ${done} / 6 颗灯位`,
    toastCalibrationRetried: "已重新点亮目标灯位",
    toastCalibrationCancelled: "已退出灯位校准",
    toastImported: "配置已导入并应用",
    toastCopied: "配置 JSON 已复制",
    errForbiddenAction: "该动作属于受限高危类别，只读安全策略禁止绑定。",
    errNothingToUndo: "当前没有可撤销的修改。",
    errCalibrationInactive: "当前未处于灯位校准模式。",
    errInvalidImport: "配置格式校验未通过，请检查字段名称与安全动作列表。",
    errGeneric: "操作未能完成，请重试。",
  },

  en: {
    appTitle: "Codex Micro",
    appSubtitle: "Connect your external keypad to preview, switch conversations, and sync live status lights.",
    defaultProductName: "Codex Micro",
    tocTitle: "On this page",
    sectionDevice: "Device",
    sectionKeys: "Keys & conversations",
    sectionLights: "Lighting",
    sectionAdvanced: "Advanced",

    connOnline: "Connected",
    connOffline: "Not connected",
    connNoMachine: "No computer selected",
    transportUsb: "USB",
    transportBle: "Bluetooth",
    transportDual: "Online",
    transportOffline: "Offline",
    stripEditableHint: "Bindings stay editable and lights sync once connected",
    stripBoundCount: (count) => `${count}/6 bound`,
    stripReplicaBadge: "Codex Micro compatible",
    batteryText: (pct, charging) => (charging ? `${pct}% · Charging` : `${pct}%`),
    firmwareOfficial: (ver) => (ver ? `Official v${ver}` : "Official"),
    firmwareCommunity: (ver) => (ver ? `Compatible v${ver}` : "Compatible replica"),
    firmwareGeneric: (ver) => (ver ? `Firmware v${ver}` : "Standard firmware"),
    btnReconnect: "Reconnect",
    btnReconnecting: "Reconnecting…",
    moreMenuAria: "More actions",
    dismissNoticeAria: "Dismiss notice",

    errNoMachine:
      "No computer selected yet. Choose the Mac or Linux computer connected to your keypad in this extension’s configuration.",
    errMacInputMonitoring:
      "Bluetooth keypad access on macOS needs one-time Input Monitoring approval in System Settings › Privacy & Security › Input Monitoring, then click Reconnect.",
    formatMacInputMonitoring: (progName) => {
      const name = typeof progName === "string" ? progName.trim() : "";
      return name
        ? `Bluetooth keypad access on macOS needs one-time Input Monitoring approval for “${name}”. Enable it in System Settings, then click Reconnect.`
        : "Bluetooth keypad access on macOS needs one-time Input Monitoring approval in System Settings › Privacy & Security › Input Monitoring, then click Reconnect.";
    },
    btnOpenPrivacySettings: "Open Privacy Settings",
    errLinuxPermission: "Device access permission is missing on the selected Linux computer. Configure local device access and click Reconnect.",
    errNotAttached: "The keypad disconnected and pending gestures were cleared. Click Reconnect when ready.",
    errNodeOffline: "The selected computer is offline. Confirm Persona Link is running on that computer.",
    errDisconnectedGeneric: "The keypad disconnected and pending gestures were cleared. Click Reconnect when ready.",
    errLightSync: "Could not confirm the latest light update. Key presses continue to work normally.",
    uncalibratedNotice: "Light positions on this device are not verified yet, so automatic lighting stays paused.",
    btnStartCalibrationShort: "Start calibration",

    btnClearAllBindings: "Clear conversation bindings",
    presetGroupLabel: "Key presets",
    presetConversations: "Conversations",
    presetNavigation: "Navigation",
    presetCustom: "Custom",
    btnUndoShort: "Undo",
    btnUndo: "Undo last change",
    btnKeyLocateCalibrate: "Locate keys",
    btnCalibratingActive: "Calibrating",
    btnImportExport: "Import / export JSON",

    calActiveBadge: (stepNum) => `Light calibration · Step ${stepNum} / 6`,
    calActiveTitle: "Which key lit up? Click the glowing conversation key",
    calActiveBody: "One conversation key is lit on your physical keypad. Click its matching keycap on the 4×4 canvas (or quick slot button) to pair it, or click a completed step dot to re-test that step.",
    calStepPipAria: (stepNum, done) => (done ? `Re-test step ${stepNum}` : `Step ${stepNum}`),
    calSlotConfirmed: (slotNum) => `Chat key ${slotNum} ✓`,
    calSlotPick: (slotNum) => `Chat key ${slotNum}`,
    calKeyCandidate: "This one?",
    calKeyLed: (num) => `Light ${num}`,
    btnRetryStep: "Retry current step",
    btnCancelCalibration: "Exit calibration",

    canvasPromptConfigure: "Click any keycap to configure",
    canvasPromptCalibrate: "Click the lit conversation key",
    canvasViewBadge: "Top view · Physical layout",
    rotaryGroupTitle: "Knob",
    rotaryCcwShort: "Left",
    rotaryPressShort: "Press",
    rotaryCwShort: "Right",
    joystickShort: "4-way joystick",
    statusBayLabel: "Status indicators and power button",
    statusLedConn: "Connection indicator",
    statusLedAttn: "Attention indicator",
    statusLedRgb: "Status light sync indicator",

    statusLabels: {
      needs_you: "Needs you",
      blocked: "Blocked",
      working: "Working",
      unread: "Unread",
      idle: "Idle",
      offline: "Offline",
      missing: "Unavailable",
      unbound: "Unbound",
    },
    legendHintNormal: "Switching presets keeps your bound conversations",
    legendHintCalibrating: "Status lights turn on automatically once calibrated",

    unboundKeyAction: "Not set",
    actionShort: {
      "slot.preview": "Preview",
      "slot.open": "Open",
      "nav.persona": "Main",
      "attention.next_global": "Attention",
      "attention.next_bound": "Bound",
      "conv.new_draft": "Draft",
      "nav.jump": "Jump",
      "nav.commands": "Palette",
      "nav.prev_tab": "Prev tab",
      "nav.next_tab": "Next tab",
      "nav.prev_row": "Prev row",
      "nav.next_row": "Next row",
      "nav.settings": "Settings",
      "page.focus_input": "Input",
      "page.focus_card": "Card",
      "page.right_panel": "Right",
      "page.left_sidebar": "Sidebar",
      "page.terminal_chat": "Terminal",
    },
    settingsShort: {
      general: "General",
      appearance: "Theme",
      "interface-layout": "Layout",
      notifications: "Alerts",
      shortcuts: "Keys",
      assistant: "Assistant",
      memory: "Memory",
      knowledge: "KB",
      automation: "Auto",
      safety: "Perms",
      "background-ai": "Bg AI",
      models: "Models",
      agents: "Agents",
      repositories: "Repos",
      skills: "Skills",
      integrations: "Integr.",
      devices: "Devices",
      hub: "Server",
      labs: "Labs",
      workbench: "Keypad",
    },

    slotTitle: (n) => `Chat key ${n}`,
    slotCompactBadge: (n) => `K${n}`,
    slotSyncSub: (st) => `${st} · Key light follows this chat`,
    slotOffSub: "Unbound · Light off",
    keys: {
      ENC_CCW: { title: "Knob left", short: "Left", desc: "Triggered on each counter-clockwise step" },
      ENC_CLK: { title: "Knob press", short: "Press", desc: "Triggered when pressing the rotary knob down" },
      ENC_CW: { title: "Knob right", short: "Right", desc: "Triggered on each clockwise step" },
      ACT06: { title: "Lightning key", short: "Lightning", desc: "Jump directly to conversations needing your attention" },
      ACT07: { title: "Confirm key", short: "Confirm", desc: "Read-only navigation key; never auto-approves prompts" },
      ACT08: { title: "Cancel key", short: "Cancel", desc: "Read-only navigation key; never deletes or archives chats" },
      ACT09: { title: "Branch key", short: "Branch", desc: "Focus waiting cards or switch workspace tabs" },
      ACT10: { title: "Voice key", short: "Voice", desc: "Focus the message box for voice or text input" },
      ACT11: { title: "Compose key", short: "Compose", desc: "Toggle detail panels or start a fresh draft" },
      ACT12: { title: "Quick command key", short: "Command", desc: "Open the command palette or keypad settings" },
      JOYSTICK: { title: "4-way joystick", short: "Joystick", desc: "Top-right 4-way hat · Native OS arrow output" },
    },
    knobHeaderTitle: "Knob",
    knobHeaderSub: "Turn left · Press · Turn right",
    cmdHeaderSub: "Command key",

    followedConvLabel: "Followed conversation",
    groupAssistant: "Assistant conversations",
    groupAgents: "Agent sessions",
    autoFilledSuffix: "Auto",
    btnUnbind: "Unbind",
    btnPinCurrent: "Pin",
    emptyBoundHint: "No conversation bound — pick one below",
    missingBoundHint: "This bound conversation is no longer available. The key will not open another chat.",
    convSearchPlaceholder: "Search conversations…",
    noConversationsHint: "No active conversations loaded yet. Open a chat to assign it here.",
    convNoMatch: (q) => `No conversations matching “${q}”`,
    convShowAll: (count) => `Show all ${count} conversations`,

    gesturesToggleLabel: "Key gestures",
    modePreviewDouble: "Preview + Open",
    modeDirectOpen: "Tap to open directly",
    modeInstantHint: "Zero-latency response on press",
    modeCustomHint: "Using custom key gestures",
    btnApplyAllSix: "Apply to all 6 chat keys",
    btnTestKeyLight: "Test key light",
    btnTestingLight: "Testing…",
    testLightOfflineHint: "Connect the keypad to test this key light",

    sectionGestures: "When pressed",
    gestureTap: "Tap",
    gestureDouble: "Double",
    gestureHold: "Hold",
    gestureRotate: "Turn",
    rotaryPulseNote: "Each detent step triggers immediately; turning does not support double or long press.",
    actionUnboundOption: "Not set",
    pickerTargetSettingsLabel: "Which settings page to open",
    pickerTargetSlotLabel: "Target chat key",
    btnSaveBinding: "Save",
    btnResetDraft: "Reset",
    bindingSavedBadge: "Saved",
    bindingDirtyBadge: "Unsaved",

    joystickNoteTitle: "Native OS directional arrows",
    joystickNoteBody:
      "The top-right 4-way joystick sends standard operating-system arrow keys (↑ ↓ ← →) directly from hardware for browsing lists and moving the cursor.",
    safetyNoteTitle: "Read-only safety guarantee",
    safetyNoteBody:
      "Only safe navigation, preview, and focus actions are allowed—never sending messages, approving cards, deleting chats, or changing permissions.",

    actionGroups: {
      conversations: "Conversations",
      navigation: "Navigation",
      page: "Page",
    },
    safeActions: {
      "slot.preview": {
        label: "Preview chat",
        description: "Show the live status preview card for the target chat key",
      },
      "slot.open": {
        label: "Open chat",
        description: "Navigate directly to the conversation assigned to the target key",
      },
      "nav.persona": {
        label: "Go to main chat",
        description: "Jump back to the main Persona Assistant conversation",
      },
      "attention.next_global": {
        label: "Next needing you · All",
        description: "Cycle to the next conversation awaiting your input across all sessions",
      },
      "attention.next_bound": {
        label: "Next needing you · Bound",
        description: "Cycle to the next conversation needing you among the 6 chat keys",
      },
      "conv.new_draft": {
        label: "New empty draft",
        description: "Open main chat and focus the composer without sending",
      },
      "nav.jump": {
        label: "Quick jump",
        description: "Toggle the quick jump search palette",
      },
      "nav.commands": {
        label: "Command palette",
        description: "Open the read-only command palette",
      },
      "nav.prev_tab": {
        label: "Previous tab",
        description: "Switch to the previous workspace tab",
      },
      "nav.next_tab": {
        label: "Next tab",
        description: "Switch to the next workspace tab",
      },
      "nav.prev_row": {
        label: "Previous item",
        description: "Select the previous item in the current list",
      },
      "nav.next_row": {
        label: "Next item",
        description: "Select the next item in the current list",
      },
      "nav.settings": {
        label: "Open settings page",
        description: "Navigate to an allowed Settings category or keypad settings",
      },
      "page.focus_input": {
        label: "Focus message box",
        description: "Move cursor focus into the message composer without submitting",
      },
      "page.focus_card": {
        label: "Focus waiting card",
        description: "Scroll to and focus the active waiting card without approving it",
      },
      "page.right_panel": {
        label: "Toggle right panel",
        description: "Show or hide the right detail panel",
      },
      "page.left_sidebar": {
        label: "Toggle left sidebar",
        description: "Show or hide the left navigation sidebar",
      },
      "page.terminal_chat": {
        label: "Switch terminal & chat",
        description: "Toggle between chat and terminal views",
      },
    },

    settingsTargets: {
      general: "General",
      appearance: "Appearance",
      "interface-layout": "Interface Layout",
      notifications: "Notifications",
      shortcuts: "Shortcuts",
      assistant: "Assistant",
      memory: "Memory",
      knowledge: "Knowledge",
      automation: "Automation",
      safety: "Permissions",
      "background-ai": "Background AI",
      models: "Models",
      agents: "Agents",
      repositories: "Repositories",
      skills: "Skills & Tools",
      integrations: "Integrations",
      devices: "Devices",
      hub: "Persona Server",
      labs: "Labs",
      workbench: "Local keypad",
    },

    lightsEnabledLabel: "Enable RGB status lights",
    lightsEnabledHint: "Sync live status colors across your 6 conversation keys",
    brightnessLabel: "Light brightness",
    brightnessDownAria: "Decrease light brightness",
    brightnessUpAria: "Increase light brightness",
    btnApplyBrightness: "Apply",
    autoFillLabel: "Auto-fill unbound chat keys",
    autoFillHint: "Unpinned chat keys automatically track active sessions by priority",
    calRowTitle: "Replica 6-key light calibration",
    calRowHint: "Calibrate once if lights appear on the wrong keys (~20 s)",
    calVerifiedBadge: "Verified",
    calUnverifiedBadge: "Uncalibrated",
    btnRecalibrate: "Recalibrate",

    advFirmwareLabel: "Firmware & device summary",
    advFirmwareOffline: "Shown when keypad is connected",
    advUndoHint: "Restore the previous key binding, preset, or imported config",
    advImportExportLabel: "Import / export JSON config",
    advImportExportHint: "Back up your current keymap or paste a saved JSON config",

    modalImportExportTitle: "Import / export JSON config",
    modalImportExportDesc: "Copy your current JSON config as a backup, or paste a saved JSON document below and click Import & apply (reversible with Undo).",
    modalTextareaLabel: "Keymap JSON",
    modalTextareaPlaceholder: "Paste exported config JSON here…",
    btnRefreshExport: "Reload",
    btnCopyJson: "Copy JSON",
    btnCopiedJson: "Copied",
    btnApplyImport: "Import & apply",
    btnCloseModal: "Close",
    importEmptyErr: "Paste a config JSON document before importing.",

    loadingText: "Loading keypad settings…",
    loadErrorTitle: "Unable to load keypad settings",
    loadErrorBody: "Confirm the extension service is running and try again.",
    btnRetryLoad: "Retry",
    toastBindingSaved: "Key gestures saved",
    toastPresetApplied: "Key preset applied",
    toastSlotModeSaved: "Press mode updated",
    toastAllSlotModeSaved: "Applied to all 6 chat keys",
    toastUndone: "Restored previous configuration",
    toastSlotAssigned: "Followed conversation updated",
    toastSlotsCleared: "Cleared pinned conversation bindings",
    toastLightsUpdated: "Lighting settings updated",
    toastReconnectSent: "Reconnect requested",
    toastPrivacyOpened: "Opened Input Monitoring settings on your Mac",
    toastTestLedOk: "Key light test triggered",
    toastTestLedFail: "Device did not acknowledge the light test",
    toastCalibrationDone: "6-key light calibration complete — status lights enabled",
    toastCalibrationStep: (done) => `Confirmed light ${done} of 6`,
    toastCalibrationRetried: "Re-lit target calibration step",
    toastCalibrationCancelled: "Exited light calibration",
    toastImported: "Configuration imported and applied",
    toastCopied: "Config JSON copied",
    errForbiddenAction: "That action category is blocked by the read-only keypad safety policy.",
    errNothingToUndo: "Nothing to undo.",
    errCalibrationInactive: "Light calibration is not currently active.",
    errInvalidImport: "Config JSON validation failed. Check field names and allowed actions.",
    errGeneric: "Could not complete the request. Please try again.",
  },

  ja: {
    appTitle: "ローカルキーパッド",
    appSubtitle: "外付けキーパッドを接続し、会話のプレビュー・切り替えとステータスライト同期を行います。",
    defaultProductName: "ローカルキーパッド",
    tocTitle: "このページの内容",
    sectionDevice: "デバイス",
    sectionKeys: "キーと会話",
    sectionLights: "ライト",
    sectionAdvanced: "詳細設定",

    connOnline: "接続済み",
    connOffline: "未接続",
    connNoMachine: "パソコン未選択",
    transportUsb: "USB",
    transportBle: "Bluetooth",
    transportDual: "オンライン",
    transportOffline: "オフライン",
    stripEditableHint: "設定はそのまま編集でき、接続後にライトを同期します",
    stripBoundCount: (count) => `${count}/6 割当済`,
    stripReplicaBadge: "Codex Micro 互換",
    batteryText: (pct, charging) => (charging ? `${pct}% · 充電中` : `${pct}%`),
    firmwareOfficial: (ver) => (ver ? `公式ファームウェア v${ver}` : "公式ファームウェア"),
    firmwareCommunity: (ver) => (ver ? `互換ファームウェア v${ver}` : "互換機ファームウェア"),
    firmwareGeneric: (ver) => (ver ? `ファームウェア v${ver}` : "標準ファームウェア"),
    btnReconnect: "再接続",
    btnReconnecting: "再接続中…",
    moreMenuAria: "その他の操作",
    dismissNoticeAria: "通知を閉じる",

    errNoMachine:
      "キーパッドを接続するパソコンが未選択です。この拡張機能の設定から Mac または Linux パソコンを選択してください。",
    errMacInputMonitoring:
      "macOS で Bluetooth キーパッドを使うには一度だけ「システム設定 › プライバシーとセキュリティ › 入力監視」での許可が必要です。許可後に「再接続」を押してください。",
    formatMacInputMonitoring: (progName) => {
      const name = typeof progName === "string" ? progName.trim() : "";
      return name
        ? `macOS で Bluetooth キーパッドを使うには一度だけ「${name}」への「入力監視」の許可が必要です。システム設定でオンにしてから「再接続」を押してください。`
        : "macOS で Bluetooth キーパッドを使うには一度だけ「システム設定 › プライバシーとセキュリティ › 入力監視」での許可が必要です。許可後に「再接続」を押してください。";
    },
    btnOpenPrivacySettings: "プライバシー設定を開く",
    errLinuxPermission: "選択された Linux コンピュータでデバイスのアクセス権限が不足しています。設定後に「再接続」を押してください。",
    errNotAttached: "キーパッドが切断され、保留中の操作をクリアしました。必要に応じて「再接続」を押してください。",
    errNodeOffline: "選択されたコンピュータがオフラインです。Persona Link の起動を確認してください。",
    errDisconnectedGeneric: "キーパッドが切断され、保留中の操作をクリアしました。必要に応じて「再接続」を押してください。",
    errLightSync: "ライトの更新応答を確認できませんでしたが、キー入力は引き続き利用できます。",
    uncalibratedNotice: "この機器のライト位置が未確認のため自動点灯を一時停止しています。",
    btnStartCalibrationShort: "調整を開始",

    btnClearAllBindings: "会話の割り当てを解除",
    presetGroupLabel: "キーのプリセット",
    presetConversations: "会話",
    presetNavigation: "ナビゲーション",
    presetCustom: "カスタム",
    btnUndoShort: "元に戻す",
    btnUndo: "直前の変更を元に戻す",
    btnKeyLocateCalibrate: "キー位置確認",
    btnCalibratingActive: "調整中",
    btnImportExport: "設定 JSON の読込・書出",

    calActiveBadge: (stepNum) => `ライト位置調整 · ${stepNum} / 6`,
    calActiveTitle: "どのキーが光りましたか？点灯中の会話キーを選択してください",
    calActiveBody: "実機で点灯している会話キーと同じ位置を 4×4 キャンバス（またはボタン）からクリックしてください。完了済みステップの点をクリックするとそのステップだけ再点灯できます。",
    calStepPipAria: (stepNum, done) => (done ? `ステップ ${stepNum} を再テスト` : `ステップ ${stepNum}`),
    calSlotConfirmed: (slotNum) => `会話キー ${slotNum} ✓`,
    calSlotPick: (slotNum) => `会話キー ${slotNum}`,
    calKeyCandidate: "これ？",
    calKeyLed: (num) => `ライト ${num}`,
    btnRetryStep: "現在のステップを再点灯",
    btnCancelCalibration: "調整を終了",

    canvasPromptConfigure: "キーを押して設定",
    canvasPromptCalibrate: "光っている会話キーをクリック",
    canvasViewBadge: "上面図 · 実機配置",
    rotaryGroupTitle: "ノブ",
    rotaryCcwShort: "左回し",
    rotaryPressShort: "押す",
    rotaryCwShort: "右回し",
    joystickShort: "4方向スティック",
    statusBayLabel: "ステータスランプと電源ボタン",
    statusLedConn: "接続ランプ",
    statusLedAttn: "要対応ランプ",
    statusLedRgb: "ライト同期ランプ",

    statusLabels: {
      needs_you: "要対応",
      blocked: "ブロック中",
      working: "作業中",
      unread: "未読",
      idle: "待機中",
      offline: "オフライン",
      missing: "利用不可",
      unbound: "未割当",
    },
    legendHintNormal: "プリセットを切り替えても会話の割り当ては保持されます",
    legendHintCalibrating: "調整が完了するとステータスライトが自動でオンになります",

    unboundKeyAction: "未設定",
    actionShort: {
      "slot.preview": "プレビュー",
      "slot.open": "開く",
      "nav.persona": "メイン",
      "attention.next_global": "要対応",
      "attention.next_bound": "割当要対応",
      "conv.new_draft": "下書き",
      "nav.jump": "ジャンプ",
      "nav.commands": "コマンド",
      "nav.prev_tab": "前のタブ",
      "nav.next_tab": "次のタブ",
      "nav.prev_row": "前の項目",
      "nav.next_row": "次の項目",
      "nav.settings": "設定",
      "page.focus_input": "入力欄",
      "page.focus_card": "待機カード",
      "page.right_panel": "右パネル",
      "page.left_sidebar": "左バー",
      "page.terminal_chat": "ターミナル",
    },
    settingsShort: {
      general: "一般",
      appearance: "外観",
      "interface-layout": "配置",
      notifications: "通知",
      shortcuts: "キー",
      assistant: "アシスタント",
      memory: "メモリ",
      knowledge: "ナレッジ",
      automation: "自動化",
      safety: "権限",
      "background-ai": "裏AI",
      models: "モデル",
      agents: "エージェント",
      repositories: "リポジトリ",
      skills: "スキル",
      integrations: "連携",
      devices: "デバイス",
      hub: "サーバー",
      labs: "ラボ",
      workbench: "キーパッド",
    },

    slotTitle: (n) => `会話キー ${n}`,
    slotCompactBadge: (n) => `キー${n}`,
    slotSyncSub: (st) => `${st} · ライトがこの会話の状態に連動`,
    slotOffSub: "未割当 · 消灯",
    keys: {
      ENC_CCW: { title: "ノブ左回し", short: "左回し", desc: "左上ノブを反時計回りに1ステップ回したときに実行" },
      ENC_CLK: { title: "ノブ押し", short: "押す", desc: "左上ノブを押し込んだときに実行" },
      ENC_CW: { title: "ノブ右回し", short: "右回し", desc: "左上ノブを時計回りに1ステップ回したときに実行" },
      ACT06: { title: "フラッシュキー", short: "フラッシュ", desc: "対応が必要な会話へすばやく移動します" },
      ACT07: { title: "決定キー", short: "決定キー", desc: "読み取り専用ナビゲーション（自動承認は行いません）" },
      ACT08: { title: "キャンセルキー", short: "キャンセル", desc: "読み取り専用ナビゲーション（削除やアーカイブは行いません）" },
      ACT09: { title: "分岐キー", short: "分岐キー", desc: "待機カードへの移動やタブ切り替えを行います" },
      ACT10: { title: "音声キー", short: "音声キー", desc: "メッセージ入力欄へすばやくフォーカスします" },
      ACT11: { title: "新規作成キー", short: "作成キー", desc: "パネル開閉や下書き作成を行います" },
      ACT12: { title: "クイックコマンドキー", short: "コマンド", desc: "コマンドパレットやキーパッド設定を開きます" },
      JOYSTICK: { title: "4方向ジョイスティック", short: "スティック", desc: "右上の4方向スティック · OS標準の矢印キー出力" },
    },
    knobHeaderTitle: "ノブ",
    knobHeaderSub: "左回し · 押す · 右回し の 3 動作",
    cmdHeaderSub: "コマンドキー",

    followedConvLabel: "連動する会話",
    groupAssistant: "アシスタント会話",
    groupAgents: "エージェントセッション",
    autoFilledSuffix: "自動連動",
    btnUnbind: "解除",
    btnPinCurrent: "固定",
    emptyBoundHint: "会話が未割当です — 下から選択してください",
    missingBoundHint: "割り当て先の会話が見つからないため無効です。別の会話へ自動変更されません。",
    convSearchPlaceholder: "会話を検索…",
    noConversationsHint: "割り当て可能な会話がまだありません。会話を開くとここに表示されます。",
    convNoMatch: (q) => `「${q}」に一致する会話はありません`,
    convShowAll: (count) => `すべての会話（${count} 件）を表示`,

    gesturesToggleLabel: "キージェスチャー",
    modePreviewDouble: "プレビュー + 開く",
    modeDirectOpen: "短押しですぐ開く",
    modeInstantHint: "押した瞬間に遅延ゼロで反応",
    modeCustomHint: "カスタムジェスチャーを使用中",
    btnApplyAllSix: "6 つの会話キーすべてに適用",
    btnTestKeyLight: "このキーのライトをテスト",
    btnTestingLight: "点灯中…",
    testLightOfflineHint: "接続中にキーライトをテストできます",

    sectionGestures: "押したときの動作",
    gestureTap: "短押し",
    gestureDouble: "2回押し",
    gestureHold: "長押し",
    gestureRotate: "回転",
    rotaryPulseNote: "ノブ回転は1ステップごとに即時実行されます（2回押し・長押しなし）。",
    actionUnboundOption: "未設定",
    pickerTargetSettingsLabel: "開く設定ページ",
    pickerTargetSlotLabel: "対象の会話キー",
    btnSaveBinding: "保存",
    btnResetDraft: "戻す",
    bindingSavedBadge: "保存済",
    bindingDirtyBadge: "未保存",

    joystickNoteTitle: "OS標準の方向キー出力",
    joystickNoteBody:
      "右上の4方向ジョイスティックは本体から直接 OS 標準の矢印キー（↑ ↓ ← →）を出力し、一覧の移動やカーソル操作に使えます。",
    safetyNoteTitle: "読み取り専用の安全設計",
    safetyNoteBody:
      "移動・プレビュー・フォーカスなどの安全な操作のみ対応し、メッセージ送信・自動承認・会話削除・権限変更は行いません。",

    actionGroups: {
      conversations: "会話",
      navigation: "ナビゲーション",
      page: "ページ",
    },
    safeActions: {
      "slot.preview": {
        label: "会話をプレビュー",
        description: "対象キーの会話ステータスをオーバーレイ表示します",
      },
      "slot.open": {
        label: "会話を開く",
        description: "対象キーに割り当てた会話画面へ直接移動します",
      },
      "nav.persona": {
        label: "メイン会話へ戻る",
        description: "Persona メインアシスタントの会話へ移動します",
      },
      "attention.next_global": {
        label: "次の要対応 · すべて",
        description: "全セッションから次に対応が必要な会話へ移動します",
      },
      "attention.next_bound": {
        label: "次の要対応 · 割当済",
        description: "6つの会話キーから次に対応が必要な会話へ移動します",
      },
      "conv.new_draft": {
        label: "新しい下書きを作成",
        description: "メイン会話を開き送信せずに入力欄へフォーカスします",
      },
      "nav.jump": {
        label: "クイックジャンプ",
        description: "クイックジャンプ検索を開閉します",
      },
      "nav.commands": {
        label: "コマンドパレット",
        description: "読み取り専用のコマンドパレットを開きます",
      },
      "nav.prev_tab": {
        label: "前のタブ",
        description: "前のワークスペースタブへ切り替えます",
      },
      "nav.next_tab": {
        label: "次のタブ",
        description: "次のワークスペースタブへ切り替えます",
      },
      "nav.prev_row": {
        label: "前の項目",
        description: "一覧の一つ上の項目を選択します",
      },
      "nav.next_row": {
        label: "次の項目",
        description: "一覧の一つ下の項目を選択します",
      },
      "nav.settings": {
        label: "設定ページを開く",
        description: "指定した設定セクションまたはキーパッド設定を開きます",
      },
      "page.focus_input": {
        label: "入力欄にフォーカス",
        description: "送信せずにメッセージ入力欄へカーソルを移動します",
      },
      "page.focus_card": {
        label: "待機カードにフォーカス",
        description: "承認せずに待機中のカード位置へ移動します",
      },
      "page.right_panel": {
        label: "右パネルを切替",
        description: "右側の詳細パネルを表示・非表示にします",
      },
      "page.left_sidebar": {
        label: "左サイドバーを切替",
        description: "左側のナビゲーションバーを開閉します",
      },
      "page.terminal_chat": {
        label: "ターミナルと会話を切替",
        description: "チャット表示とターミナル表示を切り替えます",
      },
    },

    settingsTargets: {
      general: "一般",
      appearance: "外観",
      "interface-layout": "インターフェース配置",
      notifications: "通知",
      shortcuts: "ショートカット",
      assistant: "アシスタント",
      memory: "メモリ",
      knowledge: "ナレッジ",
      automation: "自動化",
      safety: "権限",
      "background-ai": "バックグラウンド AI",
      models: "モデル",
      agents: "エージェント",
      repositories: "リポジトリ",
      skills: "スキルとツール",
      integrations: "連携",
      devices: "デバイス",
      hub: "Persona サーバー",
      labs: "ラボ",
      workbench: "ローカルキーパッド",
    },

    lightsEnabledLabel: "RGB ステータスライトを有効化",
    lightsEnabledHint: "6 つの会話キーの状態をライトの色で同期表示します",
    brightnessLabel: "ライトの明るさ",
    brightnessDownAria: "ライトの明るさを下げる",
    brightnessUpAria: "ライトの明るさを上げる",
    btnApplyBrightness: "適用",
    autoFillLabel: "空き会話キーを自動割当",
    autoFillHint: "未固定のキーへ優先度順にアクティブな会話を割り当てます",
    calRowTitle: "互換機 6キーライト位置調整",
    calRowHint: "点灯位置がずれている場合に1回調整します（約20秒）",
    calVerifiedBadge: "確認済",
    calUnverifiedBadge: "未調整",
    btnRecalibrate: "再調整",

    advFirmwareLabel: "ファームウェア・デバイス概要",
    advFirmwareOffline: "接続中にハードウェアとファームウェア情報を表示します",
    advUndoHint: "直前のキー設定・プリセット・読み込みを元に戻します",
    advImportExportLabel: "設定 JSON の読込・書出",
    advImportExportHint: "現在の設定をバックアップ、または保存済み JSON を読み込みます",

    modalImportExportTitle: "設定 JSON の読込・書出",
    modalImportExportDesc: "下の JSON をコピーしてバックアップするか、保存済みの設定 JSON を貼り付けて「読み込んで適用」を押してください。",
    modalTextareaLabel: "キー設定 JSON",
    modalTextareaPlaceholder: "書き出した設定 JSON をここに貼り付け…",
    btnRefreshExport: "再読込",
    btnCopyJson: "JSON をコピー",
    btnCopiedJson: "コピー済",
    btnApplyImport: "読み込んで適用",
    btnCloseModal: "閉じる",
    importEmptyErr: "読み込む設定 JSON を貼り付けてください。",

    loadingText: "ローカルキーパッド設定を読み込み中…",
    loadErrorTitle: "キーパッド設定を読み込めませんでした",
    loadErrorBody: "拡張機能サービスが動作しているか確認してから再試行してください。",
    btnRetryLoad: "再試行",
    toastBindingSaved: "キージェスチャーを保存しました",
    toastPresetApplied: "プリセットを切り替えました",
    toastSlotModeSaved: "反応方式を更新しました",
    toastAllSlotModeSaved: "6 つの会話キーすべてに適用しました",
    toastUndone: "直前の設定に戻しました",
    toastSlotAssigned: "連動する会話を更新しました",
    toastSlotsCleared: "固定された会話の割り当てを解除しました",
    toastLightsUpdated: "ライト設定を更新しました",
    toastReconnectSent: "再接続をリクエストしました",
    toastPrivacyOpened: "Mac で入力監視の設定画面を開きました",
    toastTestLedOk: "テスト点灯を送信しました",
    toastTestLedFail: "テスト点灯の応答を確認できませんでした",
    toastCalibrationDone: "6キーライト調整が完了し、ステータスライトが有効になりました",
    toastCalibrationStep: (done) => `ライト ${done} / 6 を確認しました`,
    toastCalibrationRetried: "対象ステップのライトを再点灯しました",
    toastCalibrationCancelled: "ライト位置調整を終了しました",
    toastImported: "設定を読み込んで適用しました",
    toastCopied: "設定 JSON をコピーしました",
    errForbiddenAction: "この操作は読み取り専用の安全ポリシーにより禁止されています。",
    errNothingToUndo: "元に戻せる変更がありません。",
    errCalibrationInactive: "現在ライト位置調整モードではありません。",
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
  if (!String(state?.machine_id || "").trim()) {
    return { kind: "no_machine", text: s.errNoMachine };
  }
  const dev = state?.device || {};
  const raw = String(dev.last_error || "").toLowerCase();
  if (dev.needs_input_monitoring || raw.includes("input monitoring") || raw.includes("not permitted")) {
    const progName = String(dev.privacy_program_name || "").trim();
    const text =
      typeof s.formatMacInputMonitoring === "function"
        ? s.formatMacInputMonitoring(progName)
        : s.errMacInputMonitoring;
    return { kind: "input_monitoring", text };
  }
  if (!raw) {
    return { kind: "disconnected", text: s.errDisconnectedGeneric };
  }
  if (raw.includes("no host computer") || raw.includes("no node configured")) {
    return { kind: "no_machine", text: s.errNoMachine };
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

export function formatActionShortLabel(actionId, target, s) {
  if (!actionId) return s.unboundKeyAction;
  if (actionId === "nav.settings" && target) {
    return s.settingsShort?.[target] || s.settingsTargets?.[target] || s.actionShort?.["nav.settings"] || s.unboundKeyAction;
  }
  return s.actionShort?.[actionId] || s.safeActions?.[actionId]?.label || s.unboundKeyAction;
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
