#pragma once
#include <cstdint>
#include <deque>
#include <functional>
#include <utility>
#include <vector>
#include "grohe_protocol.h"

// Transport between the MCU, the original WiFi module and this ESP32.
// Free of ESPHome includes and with the clock passed in, so it can be tested on a PC (esphome/tests).

namespace esphome {
namespace grohe_sense_guard {

enum LinkMode : uint8_t {
  LINK_LISTEN = 0,      // read only, never transmits
  LINK_BRIDGE = 1,      // ESP32 sits between WiFi module and MCU and relays both directions
  LINK_STANDALONE = 2,  // WiFi module disconnected, the ESP32 is the only controller
};

// Cuts a byte stream into frames. Every byte is handed on exactly once and in order, also those which
// are not part of a known frame, so that a relay built on it is transparent.
class FrameSplitter {
 public:
  using Sink = std::function<void(const std::vector<uint8_t> &)>;

  void push(uint8_t byte, uint32_t now, const Sink &sink) {
    buf_.push_back(byte);
    last_byte_ms_ = now;
    if (frame_complete_() || buf_.size() >= MAX_CHUNK)
      emit_(sink);
  }

  // Hands on whatever is left once the line went quiet.
  void poll(uint32_t now, const Sink &sink) {
    if (!buf_.empty() && now - last_byte_ms_ > GAP_MS)
      emit_(sink);
  }

  bool idle(uint32_t now, uint32_t quiet_ms) const { return buf_.empty() && now - last_byte_ms_ >= quiet_ms; }

 protected:
  static constexpr size_t MAX_CHUNK = 512;
  static constexpr uint32_t GAP_MS = 50;

  bool frame_complete_() const {
    size_t start = 0;
    while (start < buf_.size() && buf_[start] == GROHE_WAKE_BYTE)
      start++;
    const size_t total = frame_length(buf_, start);
    return total != 0 && buf_.size() - start == total && buf_.back() == GROHE_STOP_BYTE;
  }

  void emit_(const Sink &sink) {
    std::vector<uint8_t> chunk;
    chunk.swap(buf_);
    sink(chunk);
  }

  std::vector<uint8_t> buf_;
  uint32_t last_byte_ms_{0};
};

class GroheLink {
 public:
  using Sink = FrameSplitter::Sink;

  LinkMode mode{LINK_LISTEN};
  Sink write_mcu;       // send to the MCU
  Sink write_module;    // send to the WiFi module (bridge only)
  Sink on_mcu_data;     // frame (or unknown bytes) received from the MCU
  Sink on_module_data;  // frame (or unknown bytes) received from the WiFi module
  Sink on_ack;          // own command confirmed by the MCU
  Sink on_lost;         // own command not confirmed, or never sent because the line was busy

  void rx_mcu(uint8_t byte, uint32_t now) {
    mcu_.push(byte, now, [this](const std::vector<uint8_t> &d) { from_mcu_(d); });
  }
  void rx_module(uint8_t byte, uint32_t now) {
    module_.push(byte, now, [this](const std::vector<uint8_t> &d) { from_module_(d); });
  }

  // Queues an own command. Returns false if it cannot be sent in this mode or the queue is full.
  bool send(const std::vector<uint8_t> &frame, uint32_t now) {
    if (mode == LINK_LISTEN || queue_.size() >= MAX_QUEUE)
      return false;
    queue_.push_back({frame, now});
    return true;
  }

  void poll(uint32_t now) {
    mcu_.poll(now, [this](const std::vector<uint8_t> &d) { from_mcu_(d); });
    module_.poll(now, [this](const std::vector<uint8_t> &d) { from_module_(d); });

    if (!pending_.empty() && now - pending_ms_ > ACK_TIMEOUT_MS)
      finish_pending_(on_lost);

    // A valve command must not be carried out long after the user gave it.
    while (!queue_.empty() && now - queue_.front().queued_ms > MAX_WAIT_MS) {
      const std::vector<uint8_t> frame = std::move(queue_.front().frame);
      queue_.pop_front();
      on_lost(frame);
    }

    // Only one own command at a time, and never into a conversation between MCU and WiFi module.
    if (queue_.empty() || !pending_.empty() || !mcu_.idle(now, QUIET_MS))
      return;
    if (mode == LINK_BRIDGE && !module_.idle(now, QUIET_MS))
      return;
    pending_ = std::move(queue_.front().frame);
    pending_ms_ = now;
    queue_.pop_front();
    write_mcu(pending_);
  }

 protected:
  static constexpr size_t MAX_QUEUE = 8;
  static constexpr uint32_t QUIET_MS = 100;
  static constexpr uint32_t ACK_TIMEOUT_MS = 1000;
  static constexpr uint32_t MAX_WAIT_MS = 10000;

  struct Queued {
    std::vector<uint8_t> frame;
    uint32_t queued_ms;
  };

  void from_mcu_(const std::vector<uint8_t> &data) {
    const bool own_ack = is_own_ack_(data);
    // The WiFi module never sent this command, so it must not see the answer to it.
    if (mode == LINK_BRIDGE && !own_ack)
      write_module(data);
    on_mcu_data(data);
    if (own_ack)
      finish_pending_(on_ack);
  }

  void from_module_(const std::vector<uint8_t> &data) {
    if (mode != LINK_BRIDGE)
      return;
    write_mcu(data);
    on_module_data(data);
  }

  bool is_own_ack_(const std::vector<uint8_t> &data) const {
    GroheFrame ack, cmd;
    return !pending_.empty() && parse_frame(data, ack) && parse_frame(pending_, cmd) && ack.is_ack() &&
           ack.msg_type == cmd.msg_type && ack.seq == cmd.seq;
  }

  void finish_pending_(const Sink &sink) {
    std::vector<uint8_t> frame;
    frame.swap(pending_);
    sink(frame);
  }

  FrameSplitter mcu_;
  FrameSplitter module_;
  std::deque<Queued> queue_;
  std::vector<uint8_t> pending_;
  uint32_t pending_ms_{0};
};

}  // namespace grohe_sense_guard
}  // namespace esphome
