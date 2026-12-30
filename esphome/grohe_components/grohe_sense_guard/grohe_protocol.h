#pragma once
#include <vector>
#include <cstdint>

namespace esphome {
namespace grohe_sense_guard {

// Frame constants
static const uint8_t GROHE_WAKE_BYTE   = 0xFE;
static const uint8_t GROHE_START_BYTE  = 0x68;
static const uint8_t GROHE_START2_ACK  = 0x6A;
static const uint8_t GROHE_STOP_BYTE   = 0x16;
static const uint8_t GROHE_CI_SUB      = 0x0C;
static const uint8_t GROHE_CI_APP      = 0x61;
static const uint8_t GROHE_CTRL        = 0x1F;

// Message types
static const uint8_t MSG_INFO          = 0x01;
static const uint8_t MSG_NETWORK       = 0x02;  // with FLAG_REPORT: finished withdrawals
static const uint8_t MSG_WATER_DATA    = 0x03;
static const uint8_t MSG_CONFIG        = 0x04;
static const uint8_t MSG_STATUS        = 0x05;
static const uint8_t MSG_TIME          = 0x06;
static const uint8_t MSG_CONFIG_RESP   = 0x0C;

// Flags. Measured on both lines at the same time, see "Protocol" in esphome/README.md.
static const uint8_t FLAG_REPORT       = 0x20;  // MCU -> WiFi module, numbered, answered with an ACK
static const uint8_t FLAG_ACK          = 0x21;  // WiFi module -> MCU, repeats type and number of the report
static const uint8_t FLAG_COMMAND      = 0x22;  // WiFi module -> MCU, number is always 0

// Payload offsets (relative to start of payload, after flags byte)
// Payload layout: 00 00 [seq] [data...]
static const uint8_t PAY_SEQ           = 2;  // sequence number
static const uint8_t PAY_ORIGIN        = 5;  // 01 00 = sent by the WiFi module, 00 07 = sent by the MCU
static const uint8_t PAY_CONTENT       = 7;  // from here on, a report repeats the command which caused it

// Measurement (MSG_INFO with FLAG_REPORT) payload offsets, all uint16 BE
static const uint8_t MEAS_COUNT        = 19; // number of records, more than one after a report without ACK
static const uint8_t MEAS_FIRST        = 21; // first (oldest) record
static const uint8_t MEAS_RECORD_SIZE  = 6;  // flow in 0.1 l/min, pressure in 0.1 bar, temperature in 0.1 °C

// Withdrawals (MSG_NETWORK with FLAG_REPORT): number of records, then the records
static const uint8_t WITHDRAWAL_COUNT  = 7;  // uint16 BE
static const uint8_t WITHDRAWAL_FIRST  = 9;
static const uint8_t WITHDRAWAL_SIZE   = 22; // start and end (uint64 BE, local time), volume (uint32 BE), flow (uint16 BE)

// Status packet (MSG_STATUS) payload offsets
static const uint8_t STATUS_VALVE_STATE   = 7;  // 0x01 = open, 0x00 = closed
static const uint8_t STATUS_COUNTER       = 12; // counts 0..4 with the commands of the app
static const uint8_t STATUS_COUNTER_MOD   = 5;
static const uint8_t STATUS_SIZE          = 16;

// Config packet (MSG_CONFIG) payload offsets
static const uint8_t CFG_TIMESTAMP    = 11; // uint32 LE, Unix timestamp
static const uint8_t CFG_FLOW_LIMIT   = 15; // uint16 LE, l/h * 10
static const uint8_t CFG_PRESS_MAX    = 19; // uint16 LE, mbar
static const uint8_t CFG_TIME_LIMIT   = 23; // uint16 LE, minutes
static const uint8_t CFG_WITHDRAWAL_LIMIT = 71; // uint16 BE, litres
static const uint8_t CFG_SPRINKLER_START = 73; // uint16 BE, minutes from midnight
static const uint8_t CFG_SPRINKLER_STOP  = 75; // uint16 BE, minutes from midnight
static const uint8_t CFG_SPRINKLER_MON  = 77;
static const uint8_t CFG_SPRINKLER_TUE  = 78;
static const uint8_t CFG_SPRINKLER_WED  = 79;
static const uint8_t CFG_SPRINKLER_THU  = 80;
static const uint8_t CFG_SPRINKLER_FRI  = 81;
static const uint8_t CFG_SPRINKLER_SAT  = 82;
static const uint8_t CFG_SPRINKLER_SUN  = 83;

inline uint16_t read_u16(const std::vector<uint8_t> &data, size_t offset) {
  return static_cast<uint16_t>((data[offset] << 8) | data[offset + 1]);
}

inline uint32_t read_u32(const std::vector<uint8_t> &data, size_t offset) {
  return (static_cast<uint32_t>(read_u16(data, offset)) << 16) | read_u16(data, offset + 2);
}

struct Measurement {
  uint16_t flow;         // 0.1 l/min, at the moment of the measurement
  uint16_t pressure;     // 0.1 bar
  uint16_t temperature;  // 0.1 °C
};

// Newest record of a measurement report. Returns false if the size does not fit.
inline bool parse_measurement(const std::vector<uint8_t> &payload, Measurement &out) {
  if (payload.size() < MEAS_FIRST) return false;
  const size_t count = read_u16(payload, MEAS_COUNT);
  if (count == 0 || payload.size() != MEAS_FIRST + count * MEAS_RECORD_SIZE) return false;
  const size_t pos = MEAS_FIRST + (count - 1) * MEAS_RECORD_SIZE;
  out = {read_u16(payload, pos), read_u16(payload, pos + 2), read_u16(payload, pos + 4)};
  return true;
}

struct Withdrawal {
  uint32_t duration;  // s
  uint32_t volume;    // 0.1 l
  uint16_t max_flow;  // 0.1 l/min
};

// Returns false if the payload does not have the size which its number of records requires.
inline bool parse_withdrawals(const std::vector<uint8_t> &payload, std::vector<Withdrawal> &out) {
  out.clear();
  if (payload.size() < WITHDRAWAL_FIRST) return false;
  const size_t count = read_u16(payload, WITHDRAWAL_COUNT);
  if (payload.size() != WITHDRAWAL_FIRST + count * WITHDRAWAL_SIZE) return false;
  for (size_t pos = WITHDRAWAL_FIRST; pos < payload.size(); pos += WITHDRAWAL_SIZE) {
    // The upper halves of the timestamps are always 0
    const uint32_t start = read_u32(payload, pos + 4), end = read_u32(payload, pos + 12);
    // The clock of the device can be set back during a withdrawal
    out.push_back({end >= start ? end - start : 0, read_u32(payload, pos + 16), read_u16(payload, pos + 20)});
  }
  return true;
}

struct GroheFrame {
  uint8_t  addr[6]{};
  uint8_t  frame2{0};       // 0x68 or 0x6A
  uint8_t  length{0};
  uint8_t  msg_type{0};
  uint8_t  flags{0};
  uint8_t  seq{0};
  std::vector<uint8_t> payload; // full payload incl. 00 00 seq prefix
  bool     valid{false};
};

// Total length of the frame starting at buf[start] (first 0x68 up to the stop byte),
// or 0 if the header is incomplete or not a Grohe frame.
// The stop byte value 0x16 also occurs inside of frames (e.g. sequence number 22), so only the
// length field tells where a frame ends.
inline size_t frame_length(const std::vector<uint8_t> &buf, size_t start) {
  if (buf.size() < start + 13) return 0;
  if (buf[start] != GROHE_START_BYTE) return 0;
  if (buf[start + 7] != GROHE_START_BYTE && buf[start + 7] != GROHE_START2_ACK) return 0;
  if (buf[start + 8] != GROHE_CTRL || buf[start + 9] != buf[start + 12]) return 0;
  return static_cast<size_t>(buf[start + 9]) + 14;
}

// Sum of all bytes from the first 0x68 (including the address) up to the checksum, mod 256.
inline uint8_t frame_checksum(const std::vector<uint8_t> &buf, size_t start, size_t end) {
  uint8_t cs = 0;
  for (size_t i = start; i < end; i++) cs += buf[i];
  return cs;
}

// Parse a complete frame from a byte buffer.
// Returns true and fills frame on success.
inline bool parse_frame(const std::vector<uint8_t> &buf, GroheFrame &frame) {
  frame.valid = false;

  // Find first 0x68
  size_t pos = 0;
  while (pos < buf.size() && buf[pos] != GROHE_START_BYTE) pos++;
  // 17 bytes up to the flags, checksum and stop byte
  if (pos + 19 > buf.size()) return false;

  // Addr (6 bytes)
  for (int i = 0; i < 6; i++) frame.addr[i] = buf[pos + 1 + i];

  // Second start byte
  frame.frame2 = buf[pos + 7];
  if (frame.frame2 != GROHE_START_BYTE && frame.frame2 != GROHE_START2_ACK)
    return false;

  // ctrl(1F), length, 00, 00, length2, CI_SUB(0C), CI_APP(61), type, flags
  if (buf[pos + 8] != GROHE_CTRL) return false;
  frame.length    = buf[pos + 9];
  // buf[pos+10] buf[pos+11] = 00 00
  // buf[pos+12] = length echo
  if (buf[pos + 13] != GROHE_CI_SUB) return false;
  if (buf[pos + 14] != GROHE_CI_APP) return false;

  frame.msg_type = buf[pos + 15];
  frame.flags    = buf[pos + 16];

  // Payload starts at pos+17, ends before CS and stop byte
  if (buf.back() != GROHE_STOP_BYTE) return false;
  // CS = buf[buf.size()-2], stop = buf[buf.size()-1]
  if (frame_checksum(buf, pos, buf.size() - 2) != buf[buf.size() - 2]) return false;
  frame.payload.assign(buf.begin() + pos + 17, buf.end() - 2);

  if (frame.payload.size() > PAY_SEQ)
    frame.seq = frame.payload[PAY_SEQ];

  frame.valid = true;
  return true;
}

// Build a frame to send to MCU.
// data = complete payload including the leading 00 00 seq prefix.
// L = CI_SUB + CI_APP + type + flags + data = 4 + data.size() + 1 = data.size() + 5
// (empirically verified: STATUS 16-byte payload → L=21, CONFIG 85-byte → L=90)
inline std::vector<uint8_t> build_frame(
    const uint8_t *addr,
    uint8_t msg_type,
    uint8_t flags,
    const std::vector<uint8_t> &data)
{
  std::vector<uint8_t> frame;

  // Wake preamble
  frame.insert(frame.end(), 4, GROHE_WAKE_BYTE);

  uint8_t length = static_cast<uint8_t>(data.size() + 5);

  frame.push_back(GROHE_START_BYTE);
  for (int i = 0; i < 6; i++) frame.push_back(addr[i]);
  frame.push_back(GROHE_START_BYTE);
  frame.push_back(GROHE_CTRL);
  frame.push_back(length);
  frame.push_back(0x00);
  frame.push_back(0x00);
  frame.push_back(length);
  frame.push_back(GROHE_CI_SUB);
  frame.push_back(GROHE_CI_APP);
  frame.push_back(msg_type);
  frame.push_back(flags);
  // data contains the complete payload (00 00 seq prefix is part of data, not added separately)
  frame.insert(frame.end(), data.begin(), data.end());

  // The wake bytes are not part of the checksum
  const uint8_t cs = frame_checksum(frame, 4, frame.size());
  frame.push_back(cs);
  frame.push_back(GROHE_STOP_BYTE);

  return frame;
}

}  // namespace grohe_sense_guard
}  // namespace esphome
