package hid

// HasTopLevelApplicationUsage parses a USB/BLE HID 1.11 report descriptor and
// reports whether it declares a top-level Application Collection (0x01) with
// the requested UsagePage and Usage (e.g. 0xFF00 / 0x01 for Codex Micro's
// vendor control channel, distinguishing it from standard keyboard interfaces
// on composite USB devices).
func HasTopLevelApplicationUsage(desc []byte, wantUsagePage, wantUsage uint16) bool {
	type globalState struct {
		usagePage uint16
	}
	var (
		global      globalState
		globalStack []globalState
		localUsages []uint32
		hasUsageMin bool
		usageMin    uint32
		depth       int
	)

	resetLocal := func() {
		localUsages = localUsages[:0]
		hasUsageMin = false
		usageMin = 0
	}

	for i := 0; i < len(desc); {
		prefix := desc[i]
		i++

		// Long item (0xFE): [0xFE, bDataSize, bLongItemTag, ...data].
		if prefix == 0xFE {
			if i+2 > len(desc) {
				return false
			}
			dataLen := int(desc[i])
			i += 2 + dataLen
			continue
		}

		sizeCode := prefix & 0x03
		dataLen := 0
		switch sizeCode {
		case 0:
			dataLen = 0
		case 1:
			dataLen = 1
		case 2:
			dataLen = 2
		case 3:
			dataLen = 4
		}
		if i+dataLen > len(desc) {
			return false
		}
		data := desc[i : i+dataLen]
		i += dataLen

		itemType := (prefix >> 2) & 0x03
		itemTag := (prefix >> 4) & 0x0F

		readUint := func() uint32 {
			var v uint32
			for b := range dataLen {
				v |= uint32(data[b]) << (8 * b)
			}
			return v
		}

		switch itemType {
		case 0: // Main items
			switch itemTag {
			case 0x0A: // Collection
				colType := uint8(0)
				if dataLen >= 1 {
					colType = data[0]
				}
				if depth == 0 && colType == 0x01 { // Top-level Application Collection
					var rawUsage uint32
					switch {
					case len(localUsages) > 0:
						rawUsage = localUsages[0]
					case hasUsageMin:
						rawUsage = usageMin
					}
					effPage := global.usagePage
					effUsage := uint16(rawUsage & 0xFFFF)
					if dataLenUsageHigh := uint16(rawUsage >> 16); dataLenUsageHigh != 0 {
						effPage = dataLenUsageHigh
					}
					if effPage == wantUsagePage && effUsage == wantUsage {
						return true
					}
				}
				depth++
			case 0x0C: // End Collection
				if depth > 0 {
					depth--
				}
			}
			resetLocal()

		case 1: // Global items
			switch itemTag {
			case 0x00: // Usage Page
				global.usagePage = uint16(readUint() & 0xFFFF)
			case 0x0A: // Push
				globalStack = append(globalStack, global)
			case 0x0B: // Pop
				if n := len(globalStack); n > 0 {
					global = globalStack[n-1]
					globalStack = globalStack[:n-1]
				}
			}

		case 2: // Local items
			switch itemTag {
			case 0x00: // Usage
				v := readUint()
				if dataLen == 4 {
					localUsages = append(localUsages, v)
				} else {
					localUsages = append(localUsages, (uint32(global.usagePage)<<16)|(v&0xFFFF))
				}
			case 0x01: // Usage Minimum
				v := readUint()
				hasUsageMin = true
				if dataLen == 4 {
					usageMin = v
				} else {
					usageMin = (uint32(global.usagePage) << 16) | (v & 0xFFFF)
				}
			}
		}
	}
	return false
}
