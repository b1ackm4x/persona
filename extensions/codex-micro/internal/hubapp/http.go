package hubapp

import (
	"encoding/json"
	"net/http"
)

// SanitizedSlotStatus is one slot entry in GET /api/v1/codex-micro/status.
type SanitizedSlotStatus struct {
	Slot       int      `json:"slot"`
	Key        string   `json:"key"`
	Mode       string   `json:"mode"`
	Bound      bool     `json:"bound"`
	Pinned     bool     `json:"pinned"`
	AutoFilled bool     `json:"auto_filled"`
	Status     string   `json:"status"`
	RGB        [3]uint8 `json:"rgb"`
}

// PublicStatusResponse is returned by GET /api/v1/codex-micro/status.
// It intentionally omits tokens, filesystem paths, and sensitive session text.
type PublicStatusResponse struct {
	OK                bool                   `json:"ok"`
	Extension         string                 `json:"extension"`
	Version           string                 `json:"version"`
	MachineConfigured bool                   `json:"machine_configured"`
	Connected         bool                   `json:"connected"`
	Transport         string                 `json:"transport"`
	Product           string                 `json:"product,omitempty"`
	FirmwareVersion   string                 `json:"firmware_version,omitempty"`
	IsReplica         bool                   `json:"is_replica"`
	Battery           int                    `json:"battery"`
	IsCharging        bool                   `json:"is_charging"`
	LightsEnabled     bool                   `json:"lights_enabled"`
	LightsVerified    bool                   `json:"lights_verified"`
	Brightness        int                    `json:"brightness"`
	ActivePreset      string                 `json:"active_preset"`
	CalibrationActive bool                   `json:"calibration_active"`
	Slots             [6]SanitizedSlotStatus `json:"slots"`
}

// HTTPHandler serves GET /api/v1/codex-micro/status on the extension HTTP socket.
func (c *Controller) HTTPHandler() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /api/v1/codex-micro/status", c.handleHTTPStatus)
	mux.HandleFunc("GET /status", c.handleHTTPStatus)
	return mux
}

func (c *Controller) handleHTTPStatus(w http.ResponseWriter, _ *http.Request) {
	c.mu.RLock()
	machine := c.cfg.SelectedMachine()
	dev := c.device
	slots := c.resolvedSlots
	kmState, _, cal := c.store.Snapshot()
	verified := c.store.EffectiveLightsVerified(dev.IsReplica, dev.FirmwareVersion)
	c.mu.RUnlock()

	var pubSlots [6]SanitizedSlotStatus
	for i, sl := range slots {
		pubSlots[i] = SanitizedSlotStatus{
			Slot:       sl.Slot,
			Key:        sl.Key,
			Mode:       sl.Mode,
			Bound:      sl.MachineID != "" && sl.SessionID != "",
			Pinned:     sl.Pinned,
			AutoFilled: sl.AutoFilled,
			Status:     string(sl.Status),
			RGB:        sl.RGB,
		}
	}

	resp := PublicStatusResponse{
		OK:                true,
		Extension:         c.extID,
		Version:           c.version,
		MachineConfigured: machine != "",
		Connected:         dev.Connected,
		Transport:         dev.Transport,
		Product:           dev.Product,
		FirmwareVersion:   dev.FirmwareVersion,
		IsReplica:         dev.IsReplica,
		Battery:           dev.Battery,
		IsCharging:        dev.IsCharging,
		LightsEnabled:     kmState.Lights.Enabled,
		LightsVerified:    verified,
		Brightness:        kmState.Lights.Brightness,
		ActivePreset:      kmState.ActivePreset,
		CalibrationActive: cal.Active,
		Slots:             pubSlots,
	}

	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(http.StatusOK)
	_ = json.NewEncoder(w).Encode(resp)
}
