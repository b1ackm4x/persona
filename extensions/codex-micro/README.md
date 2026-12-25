# Codex Micro Keypad (`codex-micro`)

Connect the **Codex Micro** desktop macro keypad (USB HID and Bluetooth LE HID) to Persona with live 5-tier RGB conversation status lights, zero-latency single-press preview, double-press direct open, rotary navigation, and a replica LED calibration wizard.

## Architecture

`codex-micro` ships as a single pure-Go (`CGO_ENABLED=0`) dual-mode binary across `linux-amd64`, `linux-arm64`, `darwin-amd64`, and `darwin-arm64`:

- **Node Resident Supervisor (`codex-micro node`)**: Runs on the paired Mac or Linux computer selected in extension settings (`machines`). Enumerates USB and Bluetooth LE HID devices (`0x303A:0x8360`, vendor usage page `0xFF00 / 0x01`) using `/dev/hidraw*` ioctls on Linux and `purego` IOKit (`IOHIDManager` / `CoreFoundation`) on macOS. Maintains automatic reconnect with bounded exponential backoff, `device.status` keepalive, coalesced `v.oai.thstatus` RGB writes, and instant `v.oai.hid` key streaming.
- **Hub Controller (`codex-micro`)**: Subscribes to `agent.changed`, `agent.needs_you`, and `agent.finished` (with fallback polling via `agents.read`), projects up to 6 active or pinned conversations onto slots `AG00`–`AG05`, computes 5-tier RGB colors with 800 ms anti-flicker downgrade hold and 220 ms press acknowledgement flash, and broadcasts validated `client_surface_command` v1 navigation/preview events to focused Web sessions via `api.broadcast`.

## Supported Hardware & Firmwares

- **Official Codex Micro**: Firmware `0.4.1`, `0.6.1`, `0.6.3` over USB HID or Bluetooth LE (HOGP).
- **Community / Replica Units**: Firmware `0.1.46-ai-micro-idf-nimble` (`Project2077` over USB / `Codex Micro` over BLE), including method-less `{"id": N, "result": true}` light acknowledgements and interactive 6-key RGB LED calibration.

### Host Setup

- **macOS**: Plug-and-play over USB-C or macOS Bluetooth settings. The extension opens only the matched vendor HID device (`0xFF00 / 0x01`) via targeted `IOHIDDeviceOpen` with `kIOHIDOptionsTypeNone` (without calling blanket `IOHIDManagerOpen` or seizing the keyboard interface); if macOS TCC denies access (`kIOReturnNotPermitted` / `0xE00002E2`), it triggers a one-shot `IOHIDRequestAccess` prompt and surfaces a one-click **Open Privacy Settings** action in the workbench to open **System Settings > Privacy & Security > Input Monitoring** and reveal the host program in Finder.
- **Linux**: Grant read/write access to the vendor `hidraw` device node with a udev rule (`/etc/udev/rules.d/70-codex-micro.rules`):

  ```udev
  KERNEL=="hidraw*", SUBSYSTEM=="hidraw", ATTRS{idVendor}=="303a", ATTRS{idProduct}=="8360", MODE="0660", TAG+="uaccess"
  ```

  Reload udev rules with `sudo udevadm control --reload-rules && sudo udevadm trigger`.

## 5-Tier RGB Conversation Status

| Priority | Status | RGB Tuple | Meaning |
| --- | --- | --- | --- |
| 5 | `needs_you` | `[230, 138, 0]` | Pending approval or question card awaiting your input |
| 4 | `blocked` | `[220, 38, 38]` | Start or turn error needing intervention |
| 3 | `working` | `[37, 99, 235]` | Agent actively thinking, running tools, or streaming |
| 2 | `unread` | `[16, 163, 127]` | Turn completed with unread updates |
| 1 | `idle` | `[36, 40, 48]` | Connected idle conversation |
| 0 | `unbound` / `offline` | `[0, 0, 0]` | Unassigned slot or offline session |

## Safety & Read-Only Action Model

Keymap v2 is stored in `data_dir/keymap.json` with atomic writes and single-step undo. Only the closed allowlist of **18 safe read-only navigation/focus actions** and **20 `nav.settings` targets** (the 19 Settings v2 categories plus `"workbench"`) are permitted. Five categories are unconditionally banned at runtime:

1. Approving, rejecting, or answering confirmation/question cards
2. Sending messages or submitting composer drafts
3. Deleting or archiving conversations
4. Changing agent permission or bypass modes
5. Synthesizing raw DOM `KeyboardEvent` keystrokes

## UI RPC Contract (`codex-micro`)

- **`ui.query`**: `"workbench_state"` returns live device status, 16 key bindings, 6 resolved slots, candidate sessions, 18 safe actions, 20 settings targets, undo availability, lights config, and 6-step calibration progress.
- **`ui.action`**: `save_binding`, `apply_preset`, `set_slot_mode`, `apply_all_slot_mode`, `undo_keymap`, `set_lights_config`, `assign_slot`, `start_calibration`, `advance_calibration`, `retry_calibration_step`, `cancel_calibration`, `test_led`, `reconnect_device`, `open_privacy_settings`, `import_keymap`, `export_keymap` (plus declarative fallback actions for mobile and older hubs).
