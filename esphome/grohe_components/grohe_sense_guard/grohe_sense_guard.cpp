#include "grohe_sense_guard.h"
#include "esphome/core/hal.h"
#include <algorithm>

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
  link_.on_confirmed = [](const std::vector<uint8_t> &) { ESP_LOGI(TAG, "Command confirmed by the MCU"); };
  link_.on_lost = [](const std::vector<uint8_t> &d) {
    ESP_LOGW(TAG, "Command not confirmed by the MCU: %s", to_hex_(d).c_str());
  };
  // Relayed frames should reach the other side without waiting for the 16 ms loop interval
  if (link_.mode == LINK_BRIDGE) high_freq_.start();
}

void GroheSenseGuard::dump_config() {
  static const char *const MODE_NAMES[] = {"listen", "bridge", "inject"};
  ESP_LOGCONFIG(TAG, "Grohe Sense Guard:\n  Mode: %s", MODE_NAMES[link_.mode]);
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

  switch (frame.msg_type) {
    case MSG_INFO:
      // The same type is used for the identification at the start and for the measurements
      if (frame.flags == FLAG_REPORT) handle_measurement_(frame);
      else handle_info_(frame);
      break;
    case MSG_STATUS:    handle_status_(frame);  break;
    case MSG_CONFIG:
    case MSG_CONFIG_RESP: handle_config_(frame); break;
    case MSG_NETWORK:
      // Without FLAG_REPORT it is a request, answered by the WiFi module
      if (frame.flags == FLAG_REPORT) handle_withdrawals_(frame);
      break;
    case MSG_TIME:        // request, answered by the WiFi module
    case MSG_WATER_DATA:  // content not decoded yet, see the log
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
  // Printable text with firmware version and serial number, starts with "^1Z"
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
// Measurement (every 15 minutes and after the start)
// ─────────────────────────────────────────────────────────────────────────────

void GroheSenseGuard::handle_measurement_(const GroheFrame &f) {
  if (f.payload.size() < MEAS_SIZE) {
    ESP_LOGW(TAG, "Measurement packet too short: %u", (unsigned)f.payload.size());
    return;
  }
  const float pressure = read_u16(f.payload, MEAS_PRESSURE) / 10.0f;
  const float temperature = read_u16(f.payload, MEAS_TEMPERATURE) / 10.0f;
  const float flow = read_u16(f.payload, MEAS_FLOW) / 10.0f;
  ESP_LOGI(TAG, "Measurement: %.1f bar, %.1f °C, %.1f l/min", pressure, temperature, flow);
  if (flow_)        flow_->publish_state(flow);
  if (pressure_)    pressure_->publish_state(pressure);
  if (temperature_) temperature_->publish_state(temperature);
}

// ─────────────────────────────────────────────────────────────────────────────
// Finished withdrawals (sent together with the measurement)
// ─────────────────────────────────────────────────────────────────────────────

void GroheSenseGuard::handle_withdrawals_(const GroheFrame &f) {
  std::vector<Withdrawal> withdrawals;
  if (!parse_withdrawals(f.payload, withdrawals)) {
    ESP_LOGW(TAG, "Unexpected size of the withdrawal report: %u", (unsigned)f.payload.size());
    return;
  }
  // The MCU repeats a report that was not acknowledged in time: do not count it twice
  if (f.payload == last_withdrawal_payload_) return;
  last_withdrawal_payload_ = f.payload;

  for (const auto &w : withdrawals) {
    const float volume = w.volume / 10.0f, max_flow = w.max_flow / 10.0f;
    ESP_LOGI(TAG, "Withdrawal: %.1f l in %u s, max. %.1f l/min", volume, (unsigned)w.duration, max_flow);
    water_total_dl_ += w.volume;
    if (withdrawal_volume_)   withdrawal_volume_->publish_state(volume);
    if (withdrawal_duration_) withdrawal_duration_->publish_state(w.duration);
    if (withdrawal_max_flow_) withdrawal_max_flow_->publish_state(max_flow);
  }
  if (water_total_) water_total_->publish_state(water_total_dl_ / 10.0f);
}

// ─────────────────────────────────────────────────────────────────────────────
// Status packet (valve)
// ─────────────────────────────────────────────────────────────────────────────

void GroheSenseGuard::handle_status_(const GroheFrame &f) {
  const auto &p = f.payload;

  if (p.size() < STATUS_SIZE) {
    ESP_LOGW(TAG, "Status packet too short: %u", (unsigned)p.size());
    return;
  }

  last_status_payload_ = p;
  command_counter_ = p[STATUS_COUNTER];

  bool vopen  = (p[STATUS_VALVE_STATE]   == 0x01);

  ESP_LOGI(TAG, "Status: valve=%s", vopen ? "OPEN" : "CLOSED");

  if (valve_open_)    valve_open_->publish_state(vopen);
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

  if (withdrawal_limit_) withdrawal_limit_->publish_state(read_u16(p, CFG_WITHDRAWAL_LIMIT));
  if (sprinkler_start_) sprinkler_start_->publish_state(start_min);
  if (sprinkler_stop_)  sprinkler_stop_->publish_state(stop_min);
}

// ─────────────────────────────────────────────────────────────────────────────
// Commands
// ─────────────────────────────────────────────────────────────────────────────

// Turns the payload of a report of the MCU into one of a command, as the WiFi module sends it.
static void make_command(std::vector<uint8_t> &payload) {
  std::fill(payload.begin(), payload.begin() + PAY_CONTENT, 0x00);
  payload[PAY_ORIGIN] = 0x01;
}

void GroheSenseGuard::valve_open() { send_valve_(true); }
void GroheSenseGuard::valve_close() { send_valve_(false); }

void GroheSenseGuard::send_valve_(bool open) {
  ESP_LOGI(TAG, "CMD: valve %s", open ? "open" : "close");
  std::vector<uint8_t> payload = last_status_payload_;
  if (payload.empty()) {
    // No report received yet: the frame which the app sent for a valve command
    payload.assign(STATUS_SIZE, 0x00);
    payload[15] = 0x02;
  }
  make_command(payload);
  payload[STATUS_VALVE_STATE] = open ? 0x01 : 0x00;
  command_counter_ = (command_counter_ + 1) % STATUS_COUNTER_MOD;
  payload[STATUS_COUNTER] = command_counter_;
  send_frame_(build_frame(dev_addr_, MSG_STATUS, FLAG_COMMAND, payload));
}

// ─────────────────────────────────────────────────────────────────────────────
// Command: Sprinkler configure
// ─────────────────────────────────────────────────────────────────────────────

void GroheSenseGuard::set_sprinkler(uint16_t start_min, uint16_t stop_min, bool days[7]) {
  if (last_config_payload_.size() <= CFG_SPRINKLER_SUN) {
    ESP_LOGW(TAG, "Config not received yet (size=%u, need>%u) – change a setting in the app first",
             (unsigned)last_config_payload_.size(), (unsigned)CFG_SPRINKLER_SUN);
    return;
  }

  // Modify a copy of the last known config
  std::vector<uint8_t> payload = last_config_payload_;
  make_command(payload);
  payload[CFG_SPRINKLER_START]     = start_min >> 8;      // big-endian
  payload[CFG_SPRINKLER_START + 1] = start_min & 0xFF;
  payload[CFG_SPRINKLER_STOP]      = stop_min >> 8;
  payload[CFG_SPRINKLER_STOP + 1]  = stop_min & 0xFF;
  for (int d = 0; d < 7; d++)
    payload[CFG_SPRINKLER_MON + d] = days[d] ? 0x01 : 0x00;

  ESP_LOGI(TAG, "CMD: sprinkler %02u:%02u – %02u:%02u",
           start_min / 60, start_min % 60,
           stop_min  / 60, stop_min  % 60);

  send_frame_(build_frame(dev_addr_, MSG_CONFIG, FLAG_COMMAND, payload));
}

// ─────────────────────────────────────────────────────────────────────────────
// Command: Sprinkler off (all days disabled)
// ─────────────────────────────────────────────────────────────────────────────

void GroheSenseGuard::sprinkler_off() {
  bool days[7] = {false, false, false, false, false, false, false};
  uint16_t start = 0, stop = 0;
  // Like the app: only the days are cleared, the times stay
  if (last_config_payload_.size() > CFG_SPRINKLER_SUN) {
    start = read_u16(last_config_payload_, CFG_SPRINKLER_START);
    stop = read_u16(last_config_payload_, CFG_SPRINKLER_STOP);
  }
  set_sprinkler(start, stop, days);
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
    ESP_LOGW(TAG, "Command ignored: not possible with mode: listen");
  } else if (!link_.send(frame, millis())) {
    ESP_LOGW(TAG, "Command ignored: too many commands waiting");
  }
}

}  // namespace grohe_sense_guard
}  // namespace esphome
