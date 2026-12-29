#include "grohe_sense_guard.h"
#include "esphome/core/hal.h"

namespace esphome {
namespace grohe_sense_guard {

// ─────────────────────────────────────────────────────────────────────────────
// Setup / Loop
// ─────────────────────────────────────────────────────────────────────────────

void GroheSenseGuard::setup() {
  link_.write_mcu = [this](const std::vector<uint8_t> &d) { this->write_array(d); };
  link_.write_module = [this](const std::vector<uint8_t> &d) { wifi_uart_->write_array(d); };
  link_.on_mcu_data = [this](const std::vector<uint8_t> &d) { process_frame_(d); };
  link_.on_module_data = [](const std::vector<uint8_t> &d) {
    // Commands of the app: the reference for the frames built here
    ESP_LOGD(TAG, "WiFi module -> MCU: %s", to_hex_(d).c_str());
  };
  link_.on_ack = [this](const std::vector<uint8_t> &d) { handle_ack_(d); };
  link_.on_lost = [](const std::vector<uint8_t> &d) {
    ESP_LOGW(TAG, "Command not confirmed by the MCU: %s", to_hex_(d).c_str());
  };
  // Relayed frames should reach the other side without waiting for the 16 ms loop interval
  if (link_.mode == LINK_BRIDGE) high_freq_.start();
}

void GroheSenseGuard::dump_config() {
  static const char *const MODE_NAMES[] = {"listen", "bridge", "standalone"};
  ESP_LOGCONFIG(TAG, "Grohe Sense Guard:\n  Mode: %s", MODE_NAMES[link_.mode]);
}

void GroheSenseGuard::request_status() {
  ESP_LOGI(TAG, "CMD: request status");
  // Send a minimal STATUS read request to ask MCU for current state.
  std::vector<uint8_t> data(7, 0x00);
  data[PAY_SEQ] = next_seq_();
  send_frame_(build_frame(dev_addr_, MSG_STATUS, FLAG_READ, data));
}

void GroheSenseGuard::loop() {
  const uint32_t now = millis();
  uint8_t byte;
  while (available() && read_byte(&byte)) link_.rx_mcu(byte, now);
  if (wifi_uart_ != nullptr) {
    while (wifi_uart_->available() && wifi_uart_->read_byte(&byte)) link_.rx_module(byte, now);
  }
  link_.poll(now);
}

// ─────────────────────────────────────────────────────────────────────────────
// Frame parser dispatcher
// ─────────────────────────────────────────────────────────────────────────────

void GroheSenseGuard::process_frame_(const std::vector<uint8_t> &raw) {
  GroheFrame frame;
  if (!parse_frame(raw, frame)) {
    ESP_LOGW(TAG, "Ignoring invalid data from the MCU: %s", to_hex_(raw).c_str());
    return;
  }

  // Remember device address for sending commands back
  memcpy(dev_addr_, frame.addr, 6);

  ESP_LOGD(TAG, "Frame: type=0x%02X flags=0x%02X seq=%u payload=%u bytes",
           frame.msg_type, frame.flags, frame.seq, (unsigned)frame.payload.size());

  // Publish to raw sensors + fire callbacks for every frame
  publish_raw_frame_(frame, raw);

  if (frame.is_ack()) {
    ESP_LOGD(TAG, "ACK: type=0x%02X seq=%u", frame.msg_type, frame.seq);
    return;
  }

  switch (frame.msg_type) {
    case MSG_INFO:      handle_info_(frame);    break;
    case MSG_STATUS:    handle_status_(frame);  break;
    case MSG_CONFIG:
    case MSG_CONFIG_RESP: handle_config_(frame); break;
    case MSG_HEARTBEAT:
      ESP_LOGD(TAG, "Heartbeat seq=%u", frame.seq);
      break;
    case MSG_WATER_DATA:
      handle_water_data_(frame);
      break;
    default:
      ESP_LOGW(TAG, "UNKNOWN type=0x%02X flags=0x%02X seq=%u payload: %s",
               frame.msg_type, frame.flags, frame.seq,
               to_hex_(frame.payload).c_str());
      if (last_unknown_frame_)
        last_unknown_frame_->publish_state(to_hex_(raw));
      break;
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Info packet (firmware version, device serial)
// ─────────────────────────────────────────────────────────────────────────────

void GroheSenseGuard::handle_info_(const GroheFrame &f) {
  // ASCII identifier starts at payload[13] (after fixed header fields)
  // "^1Z16010C186E000200040004" = firmware/serial string
  if (firmware_version_ && f.payload.size() >= 14) {
    std::string ver;
    for (size_t i = 13; i < f.payload.size(); i++) {
      uint8_t b = f.payload[i];
      if (b == 0x00) break;
      if (b >= 0x20 && b < 0x7F) ver += static_cast<char>(b);
    }
    if (!ver.empty()) {
      ESP_LOGI(TAG, "Firmware/ID: %s", ver.c_str());
      firmware_version_->publish_state(ver);
    }
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Status packet (valve, snooze, pressure test)
// ─────────────────────────────────────────────────────────────────────────────

void GroheSenseGuard::handle_water_data_(const GroheFrame &f) {
  // Periodic MCU heartbeat (type=0x03). Counter byte increments each frame.
  // Only answered if there is no WiFi module which does it: two answers confuse the MCU.
  if (link_.mode != LINK_STANDALONE) return;
  // The MCU answers a type=0x03 frame with another one. Without a limit this would go back and forth forever.
  const uint32_t now = millis();
  if (last_echo_ms_ != 0 && now - last_echo_ms_ < 1000) return;
  last_echo_ms_ = now;

  const auto &p = f.payload;
  uint8_t counter = p.empty() ? 0x01 : p.back();
  ESP_LOGD(TAG, "WaterData heartbeat counter=0x%02X – echoing back", counter);

  // Echo: same payload format the MCU sent, counter unchanged
  std::vector<uint8_t> reply(p.size(), 0x00);
  if (!reply.empty()) reply.back() = counter;
  // Not queued: the MCU does not confirm it with an ACK
  this->write_array(build_frame(dev_addr_, MSG_WATER_DATA, FLAG_READ, reply));
}

void GroheSenseGuard::handle_status_(const GroheFrame &f) {
  const auto &p = f.payload;

  if (p.size() <= STATUS_SNOOZE) {
    ESP_LOGW(TAG, "Status packet too short: %u", (unsigned)p.size());
    return;
  }

  // Cache for use as write template (mirrors CONFIG cache pattern)
  last_status_payload_ = p;

  bool ptest  = (p[STATUS_PRESSURE_TEST] == 0x08);
  bool vopen  = (p[STATUS_VALVE_STATE]   == 0x01);
  // Snooze is encoded in both flags bit 1 (0x02) and payload[STATUS_SNOOZE].
  // Use flags as primary since it appears in every status frame.
  bool snooze = (f.flags & 0x02) || (p[STATUS_SNOOZE] == 0x01);

  ESP_LOGI(TAG, "Status: valve=%s snooze=%s pressure_test=%s flags=0x%02X",
           vopen ? "OPEN" : "CLOSED",
           snooze ? "ON" : "OFF",
           ptest ? "RUNNING" : "idle",
           f.flags);

  if (valve_open_)    valve_open_->publish_state(vopen);
  if (snooze_active_) snooze_active_->publish_state(snooze);
  if (pressure_test_) pressure_test_->publish_state(ptest);
}

// ─────────────────────────────────────────────────────────────────────────────
// Config packet (sprinkler times and days)
// ─────────────────────────────────────────────────────────────────────────────

void GroheSenseGuard::handle_config_(const GroheFrame &f) {
  const auto &p = f.payload;

  if (p.size() <= CFG_SPRINKLER_SUN) {
    ESP_LOGW(TAG, "Config packet too short: %u", (unsigned)p.size());
    return;
  }

  // Cache config for later partial writes (e.g. only change sprinkler days)
  last_config_payload_ = p;

  // Sprinkler times are stored big-endian (high byte first) in the CONFIG payload.
  uint16_t start_min = (static_cast<uint16_t>(p[CFG_SPRINKLER_START]) << 8)
                      | p[CFG_SPRINKLER_START + 1];
  uint16_t stop_min  = (static_cast<uint16_t>(p[CFG_SPRINKLER_STOP]) << 8)
                      | p[CFG_SPRINKLER_STOP + 1];

  ESP_LOGI(TAG, "Config: sprinkler %02u:%02u – %02u:%02u  days=",
           start_min / 60, start_min % 60,
           stop_min  / 60, stop_min  % 60);

  static const char *day_names[] = {"Mon","Tue","Wed","Thu","Fri","Sat","Sun"};
  for (int d = 0; d < 7; d++) {
    bool active = (p[CFG_SPRINKLER_MON + d] == 0x01);
    ESP_LOGI(TAG, "  %s: %s", day_names[d], active ? "ON" : "off");
    if (sprinkler_days_[d]) sprinkler_days_[d]->publish_state(active);
  }

  if (sprinkler_start_) sprinkler_start_->publish_state(start_min);
  if (sprinkler_stop_)  sprinkler_stop_->publish_state(stop_min);
}

// ─────────────────────────────────────────────────────────────────────────────
// Command: Valve open
// ─────────────────────────────────────────────────────────────────────────────

// Build a write-STATUS payload from the last received STATUS, changing only
// the requested fields. Returns false if no STATUS has been cached yet.
bool GroheSenseGuard::build_status_cmd_(std::vector<uint8_t> &payload,
                                         int valve,   // -1=keep, 0=close, 1=open
                                         int snooze,  // -1=keep, 0=off, 1=on
                                         uint16_t snooze_min) {
  if (last_status_payload_.size() <= STATUS_SNOOZE) {
    // The frame always carries valve and snooze together: without the current valve state,
    // changing the snooze would also move the valve.
    if (valve < 0) {
      ESP_LOGW(TAG, "Command ignored: no STATUS received yet, current valve state unknown");
      return false;
    }
    // Default matching the observed app frames, which all had payload[12]=0x01 (snooze).
    // Not cached, so that it is never mistaken for the real state of the device.
    ESP_LOGW(TAG, "No STATUS received yet, using the default frame; this may also start the snooze");
    payload.assign(16, 0x00);
    payload[STATUS_SNOOZE] = 0x01;
    payload[15] = 0x02;
  } else {
    payload = last_status_payload_;
  }
  payload[PAY_SEQ] = next_seq_();
  // App write commands always use payload[5]=0x00, payload[6]=0x07.
  // The MCU uses [5]=0x01, [6]=0x00 in broadcasts — override for commands.
  payload[5] = 0x00;
  payload[6] = 0x07;
  if (valve  >= 0) payload[STATUS_VALVE_STATE] = valve  ? 0x01 : 0x00;
  if (snooze >= 0) {
    payload[STATUS_SNOOZE] = snooze ? 0x01 : 0x00;
    if (snooze && payload.size() > STATUS_SNOOZE + 2) {
      payload[STATUS_SNOOZE + 1] = static_cast<uint8_t>(snooze_min & 0xFF);
      payload[STATUS_SNOOZE + 2] = static_cast<uint8_t>(snooze_min >> 8);
    }
  }
  return true;
}

void GroheSenseGuard::valve_open() {
  ESP_LOGI(TAG, "CMD: valve open");
  std::vector<uint8_t> data;
  if (!build_status_cmd_(data, 1, -1)) return;
  send_frame_(build_frame(dev_addr_, MSG_STATUS, FLAG_WRITE, data));
}

// ─────────────────────────────────────────────────────────────────────────────
// Command: Valve close
// ─────────────────────────────────────────────────────────────────────────────

void GroheSenseGuard::valve_close() {
  ESP_LOGI(TAG, "CMD: valve close");
  std::vector<uint8_t> data;
  if (!build_status_cmd_(data, 0, -1)) return;
  send_frame_(build_frame(dev_addr_, MSG_STATUS, FLAG_WRITE, data));
}

// ─────────────────────────────────────────────────────────────────────────────
// Command: Snooze start
// ─────────────────────────────────────────────────────────────────────────────

void GroheSenseGuard::snooze_start(uint16_t duration_minutes) {
  ESP_LOGI(TAG, "CMD: snooze start %u min", duration_minutes);
  std::vector<uint8_t> data;
  if (!build_status_cmd_(data, -1, 1, duration_minutes)) return;
  send_frame_(build_frame(dev_addr_, MSG_STATUS, FLAG_WRITE, data));
}

// ─────────────────────────────────────────────────────────────────────────────
// Command: Snooze stop
// ─────────────────────────────────────────────────────────────────────────────

void GroheSenseGuard::snooze_stop() {
  ESP_LOGI(TAG, "CMD: snooze stop");
  std::vector<uint8_t> data;
  if (!build_status_cmd_(data, -1, 0)) return;
  send_frame_(build_frame(dev_addr_, MSG_STATUS, FLAG_WRITE, data));
}

// ─────────────────────────────────────────────────────────────────────────────
// Command: Sprinkler configure
// ─────────────────────────────────────────────────────────────────────────────

void GroheSenseGuard::set_sprinkler(uint16_t start_min, uint16_t stop_min, bool days[7]) {
  if (last_config_payload_.size() <= CFG_SPRINKLER_SUN) {
    ESP_LOGW(TAG, "Config not received yet (size=%u, need>%u) – trigger a config read first",
             (unsigned)last_config_payload_.size(), (unsigned)CFG_SPRINKLER_SUN);
    return;
  }

  // Modify a copy of the last known config
  std::vector<uint8_t> payload = last_config_payload_;
  payload[PAY_SEQ] = next_seq_();
  payload[5] = 0x00;
  payload[6] = 0x07; // app write commands always set this byte
  payload[CFG_SPRINKLER_START]     = start_min >> 8;      // big-endian
  payload[CFG_SPRINKLER_START + 1] = start_min & 0xFF;
  payload[CFG_SPRINKLER_STOP]      = stop_min >> 8;
  payload[CFG_SPRINKLER_STOP + 1]  = stop_min & 0xFF;
  for (int d = 0; d < 7; d++)
    payload[CFG_SPRINKLER_MON + d] = days[d] ? 0x01 : 0x00;

  ESP_LOGI(TAG, "CMD: sprinkler %02u:%02u – %02u:%02u",
           start_min / 60, start_min % 60,
           stop_min  / 60, stop_min  % 60);

  send_frame_(build_frame(dev_addr_, MSG_CONFIG, FLAG_WRITE, payload));
}

// ─────────────────────────────────────────────────────────────────────────────
// Command: Sprinkler off (all days disabled)
// ─────────────────────────────────────────────────────────────────────────────

void GroheSenseGuard::sprinkler_off() {
  bool days[7] = {false, false, false, false, false, false, false};
  set_sprinkler(0, 0, days);
}

// ─────────────────────────────────────────────────────────────────────────────
// Hex helper + raw frame publisher
// ─────────────────────────────────────────────────────────────────────────────

std::string GroheSenseGuard::to_hex_(const std::vector<uint8_t> &data) {
  std::string out;
  out.reserve(data.size() * 3);
  char buf[4];
  for (size_t i = 0; i < data.size(); i++) {
    snprintf(buf, sizeof(buf), i ? " %02X" : "%02X", data[i]);
    out += buf;
  }
  return out;
}

void GroheSenseGuard::publish_raw_frame_(const GroheFrame &f,
                                          const std::vector<uint8_t> &raw) {
  // Format: "type=0x04 flags=0x20 seq=11 | FE FE FE FE 68 ..."
  char header[48];
  snprintf(header, sizeof(header), "type=0x%02X flags=0x%02X seq=%u | ",
           f.msg_type, f.flags, f.seq);
  std::string full = std::string(header) + to_hex_(raw);

  // In the log, because Home Assistant cuts off states above 255 characters (CONFIG frames are longer)
  ESP_LOGD(TAG, "MCU -> WiFi module: %s", full.c_str());

  if (last_raw_frame_)
    last_raw_frame_->publish_state(full);

  // Fire registered callbacks
  for (auto &cb : on_frame_callbacks_)
    cb(f.msg_type, f.flags, to_hex_(raw));
}

void GroheSenseGuard::send_frame_(const std::vector<uint8_t> &frame) {
  if (link_.mode == LINK_LISTEN) {
    ESP_LOGW(TAG, "Command ignored: mode is listen");
  } else if (!link_.send(frame, millis())) {
    ESP_LOGW(TAG, "Command ignored: too many commands waiting");
  }
}

void GroheSenseGuard::handle_ack_(const std::vector<uint8_t> &raw) {
  GroheFrame cmd;
  if (!parse_frame(raw, cmd)) return;
  ESP_LOGI(TAG, "Command confirmed: type=0x%02X seq=%u", cmd.msg_type, cmd.seq);
  // Keep the template current until the next STATUS arrives: otherwise "pause" right after
  // "close valve" would send the old valve state and open it again.
  if (cmd.msg_type == MSG_STATUS && cmd.payload.size() > STATUS_SNOOZE &&
      last_status_payload_.size() > STATUS_SNOOZE) {
    last_status_payload_[STATUS_VALVE_STATE] = cmd.payload[STATUS_VALVE_STATE];
    last_status_payload_[STATUS_SNOOZE] = cmd.payload[STATUS_SNOOZE];
  }
}

}  // namespace grohe_sense_guard
}  // namespace esphome
