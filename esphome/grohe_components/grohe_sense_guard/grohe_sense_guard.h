#pragma once

#include "esphome/core/component.h"
#include "esphome/core/log.h"
#include "esphome/components/uart/uart.h"
#include "esphome/components/sensor/sensor.h"
#include "esphome/components/binary_sensor/binary_sensor.h"
#include "esphome/components/text_sensor/text_sensor.h"
#include "esphome/core/helpers.h"
#include "grohe_link.h"
#include "grohe_protocol.h"
#include <functional>
#include <string>
#include <vector>

namespace esphome {
namespace grohe_sense_guard {

static const char *const TAG = "grohe";

class GroheSenseGuard : public Component, public uart::UARTDevice {
 public:
  void set_mode(LinkMode mode) { link_.mode = mode; }
  void set_wifi_uart(uart::UARTComponent *u) { wifi_uart_ = u; }

  // ── Sensor setters (called from sensor.py / binary_sensor.py) ────────────
  void set_valve_open(binary_sensor::BinarySensor *s)   { valve_open_ = s; }
  void set_pressure(sensor::Sensor *s)         { pressure_ = s; }
  void set_temperature(sensor::Sensor *s)      { temperature_ = s; }
  void set_flow(sensor::Sensor *s)             { flow_ = s; }
  void set_water_total(sensor::Sensor *s)      { water_total_ = s; }
  void set_withdrawal_volume(sensor::Sensor *s)   { withdrawal_volume_ = s; }
  void set_withdrawal_duration(sensor::Sensor *s) { withdrawal_duration_ = s; }
  void set_withdrawal_max_flow(sensor::Sensor *s) { withdrawal_max_flow_ = s; }
  void set_withdrawal_limit(sensor::Sensor *s) { withdrawal_limit_ = s; }

  void set_sprinkler_monday(binary_sensor::BinarySensor *s)    { sprinkler_days_[0] = s; }
  void set_sprinkler_tuesday(binary_sensor::BinarySensor *s)   { sprinkler_days_[1] = s; }
  void set_sprinkler_wednesday(binary_sensor::BinarySensor *s) { sprinkler_days_[2] = s; }
  void set_sprinkler_thursday(binary_sensor::BinarySensor *s)  { sprinkler_days_[3] = s; }
  void set_sprinkler_friday(binary_sensor::BinarySensor *s)    { sprinkler_days_[4] = s; }
  void set_sprinkler_saturday(binary_sensor::BinarySensor *s)  { sprinkler_days_[5] = s; }
  void set_sprinkler_sunday(binary_sensor::BinarySensor *s)    { sprinkler_days_[6] = s; }

  void set_sprinkler_start(sensor::Sensor *s) { sprinkler_start_ = s; }
  void set_sprinkler_stop(sensor::Sensor *s)  { sprinkler_stop_ = s; }
  void set_firmware_version(text_sensor::TextSensor *s) { firmware_version_ = s; }

  // Raw frame capture – every received frame as hex string
  void set_last_raw_frame(text_sensor::TextSensor *s)     { last_raw_frame_ = s; }
  // Unknown frame types only
  void set_last_unknown_frame(text_sensor::TextSensor *s) { last_unknown_frame_ = s; }

  // Callback: fires for every successfully parsed frame (type, flags, hex payload)
  // Register from YAML via on_frame automation trigger (future).
  void add_on_frame_callback(std::function<void(uint8_t, uint8_t, std::string)> cb) {
    on_frame_callbacks_.push_back(std::move(cb));
  }

  // ── ESPHome lifecycle ────────────────────────────────────────────────────
  void setup() override;
  void loop() override;
  float get_setup_priority() const override { return setup_priority::DATA; }
  void dump_config() override;

  // ── Command API ──────────────────────────────────────────────────────────
  void valve_open();
  void valve_close();
  void set_sprinkler(uint16_t start_min, uint16_t stop_min, bool days[7]);
  void sprinkler_off();

 protected:
  // ── Transport ────────────────────────────────────────────────────────────
  GroheLink link_;
  uart::UARTComponent *wifi_uart_{nullptr};
  HighFrequencyLoopRequester high_freq_;

  // ── Last known device address ────────────────────────────────────────────
  uint8_t dev_addr_[6]{0x99, 0x99, 0x99, 0x99, 0x99, 0x99};
  uint8_t command_counter_{0};

  // ── Last known config/status payloads (used for partial writes) ─────────
  std::vector<uint8_t> last_config_payload_;
  std::vector<uint8_t> last_status_payload_;

  // ── Water consumption since the start of the ESP32 ───────────────────────
  std::vector<uint8_t> last_withdrawal_payload_;
  uint32_t water_total_dl_{0};  // 0.1 l

  // ── Sensors ─────────────────────────────────────────────────────────────
  binary_sensor::BinarySensor *valve_open_{nullptr};
  sensor::Sensor *pressure_{nullptr};
  sensor::Sensor *temperature_{nullptr};
  sensor::Sensor *flow_{nullptr};
  sensor::Sensor *water_total_{nullptr};
  sensor::Sensor *withdrawal_volume_{nullptr};
  sensor::Sensor *withdrawal_duration_{nullptr};
  sensor::Sensor *withdrawal_max_flow_{nullptr};
  sensor::Sensor *withdrawal_limit_{nullptr};
  binary_sensor::BinarySensor *sprinkler_days_[7]{};
  sensor::Sensor *sprinkler_start_{nullptr};
  sensor::Sensor *sprinkler_stop_{nullptr};
  text_sensor::TextSensor *firmware_version_{nullptr};
  text_sensor::TextSensor *last_raw_frame_{nullptr};
  text_sensor::TextSensor *last_unknown_frame_{nullptr};

  std::vector<std::function<void(uint8_t, uint8_t, std::string)>> on_frame_callbacks_;

  // ── Internal helpers ─────────────────────────────────────────────────────
  void process_frame_(const std::vector<uint8_t> &raw);
  void handle_info_(const GroheFrame &f);
  void handle_measurement_(const GroheFrame &f);
  void handle_withdrawals_(const GroheFrame &f);
  void handle_status_(const GroheFrame &f);
  void handle_config_(const GroheFrame &f);
  void send_valve_(bool open);
  void send_frame_(const std::vector<uint8_t> &frame);

  // Convert a byte vector to a hex string like "FE FE 68 ..."
  static std::string to_hex_(const std::vector<uint8_t> &data);
  // Publish frame to raw sensors and fire callbacks
  void publish_raw_frame_(const GroheFrame &f, const std::vector<uint8_t> &raw);
};

}  // namespace grohe_sense_guard
}  // namespace esphome
