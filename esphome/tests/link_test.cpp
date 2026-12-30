// Unit tests of the protocol and the transport, without ESPHome or hardware:
//   g++ -std=c++17 -Wall -Wextra -o /tmp/link_test esphome/tests/link_test.cpp && /tmp/link_test
#include <cstdio>
#include <cstdlib>
#include "../grohe_components/grohe_sense_guard/grohe_link.h"

using namespace esphome::grohe_sense_guard;
using Bytes = std::vector<uint8_t>;

#define CHECK(cond) \
  do { \
    if (!(cond)) { \
      printf("FAILED %s:%d: %s\n", __FILE__, __LINE__, #cond); \
      exit(1); \
    } \
  } while (0)

static const uint8_t ADDR[6] = {0x99, 0x99, 0x99, 0x99, 0x99, 0x99};

static Bytes make(uint8_t type, uint8_t flags, uint8_t seq, size_t size = 16) {
  Bytes data(size, 0x00);
  data[PAY_SEQ] = seq;
  return build_frame(ADDR, type, flags, data);
}

struct Rig {
  GroheLink link;
  std::vector<Bytes> to_mcu, to_module, seen, seen_module, confirmed, lost;
  explicit Rig(LinkMode mode) {
    link.mode = mode;
    link.write_mcu = [this](const Bytes &d) { to_mcu.push_back(d); };
    link.write_module = [this](const Bytes &d) { to_module.push_back(d); };
    link.on_mcu_data = [this](const Bytes &d) { seen.push_back(d); };
    link.on_module_data = [this](const Bytes &d) { seen_module.push_back(d); };
    link.on_confirmed = [this](const Bytes &d) { confirmed.push_back(d); };
    link.on_lost = [this](const Bytes &d) { lost.push_back(d); };
  }
  void mcu(const Bytes &d, uint32_t now) { for (uint8_t b : d) link.rx_mcu(b, now); }
  void module(const Bytes &d, uint32_t now) { for (uint8_t b : d) link.rx_module(b, now); }
};

static void test_checksum() {
  // For the address 99..99 the sum equals the captured rule "sum from the second 0x68, minus 2"
  const Bytes f = make(MSG_STATUS, FLAG_COMMAND, 9);
  uint8_t captured = 0;
  for (size_t i = 11; i < f.size() - 2; i++) captured += f[i];
  CHECK(f[f.size() - 2] == static_cast<uint8_t>(captured - 2));
  CHECK(f.size() == 39);

  GroheFrame frame;
  CHECK(parse_frame(f, frame) && frame.seq == 9 && frame.payload.size() == 16);
  Bytes broken = f;
  broken[25] ^= 0x01;
  CHECK(!parse_frame(broken, frame));
  for (size_t n = 0; n < f.size(); n++) {
    Bytes cut(f.begin(), f.begin() + n);
    CHECK(!parse_frame(cut, frame));
    cut.push_back(GROHE_STOP_BYTE);
    parse_frame(cut, frame);  // must not read out of bounds
  }
}

static void test_stop_byte_inside_frame() {
  Rig r(LINK_LISTEN);
  const Bytes f = make(MSG_CONFIG, FLAG_REPORT, GROHE_STOP_BYTE, 85);
  r.mcu(f, 1000);
  r.mcu(f, 1000);
  CHECK(r.seen.size() == 2 && r.seen[0] == f && r.seen[1] == f);
}

static void test_listen_never_transmits() {
  Rig r(LINK_LISTEN);
  CHECK(!r.link.send(make(MSG_STATUS, FLAG_COMMAND, 1), 1000));
  r.mcu(make(MSG_WATER_DATA, FLAG_REPORT, 0), 1000);
  r.module(make(MSG_STATUS, FLAG_COMMAND, 2), 1000);
  r.link.poll(5000);
  CHECK(r.seen.size() == 1 && r.seen_module.size() == 1);
  CHECK(r.to_mcu.empty() && r.to_module.empty());
}

static void test_bridge_is_transparent() {
  Rig r(LINK_BRIDGE);
  const Bytes f = make(MSG_STATUS, FLAG_REPORT, 3), junk = {0x01, 0x68, 0xFE, 0x16, 0x42};
  r.mcu(f, 1000);
  CHECK(r.to_module.size() == 1 && r.to_module[0] == f);
  r.module(junk, 1000);
  r.link.poll(1050);
  CHECK(r.to_mcu.empty());
  r.link.poll(1051);
  CHECK(r.to_mcu.size() == 1 && r.to_mcu[0] == junk);
  Bytes longjunk(2000, 0x55), out;
  r.to_mcu.clear();
  r.module(longjunk, 2000);
  r.link.poll(3000);
  for (auto &c : r.to_mcu) out.insert(out.end(), c.begin(), c.end());
  CHECK(out == longjunk);
}

static void test_bridge_waits_for_quiet_line() {
  Rig r(LINK_BRIDGE);
  const Bytes f = make(MSG_STATUS, FLAG_REPORT, 3), cmd = make(MSG_STATUS, FLAG_COMMAND, 50);
  Bytes half(f.begin(), f.begin() + 20), rest(f.begin() + 20, f.end());
  r.module(half, 1000);
  CHECK(r.link.send(cmd, 1000));
  r.link.poll(1010);
  CHECK(r.to_mcu.empty());
  r.module(rest, 1020);
  r.link.poll(1100);
  CHECK(r.to_mcu.size() == 1 && r.to_mcu[0] == f);
  r.link.poll(1719);
  CHECK(r.to_mcu.size() == 1);
  r.link.poll(1720);
  CHECK(r.to_mcu.size() == 2 && r.to_mcu[1] == cmd);
}

// Captured on a real device: valve commands of the app and the report of the MCU for the last one
static const Bytes APP_CLOSE = {0xFE, 0xFE, 0xFE, 0xFE, 0x68, 0x99, 0x99, 0x99, 0x99, 0x99, 0x99, 0x68, 0x1F,
                                0x15, 0x00, 0x00, 0x15, 0x0C, 0x61, 0x05, 0x22, 0x00, 0x00, 0x00, 0x00, 0x00,
                                0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x02, 0x47, 0x16};
static const Bytes APP_OPEN = {0xFE, 0xFE, 0xFE, 0xFE, 0x68, 0x99, 0x99, 0x99, 0x99, 0x99, 0x99, 0x68, 0x1F,
                               0x15, 0x00, 0x00, 0x15, 0x0C, 0x61, 0x05, 0x22, 0x00, 0x00, 0x00, 0x00, 0x00,
                               0x01, 0x00, 0x01, 0x00, 0x00, 0x00, 0x00, 0x03, 0x00, 0x00, 0x02, 0x4A, 0x16};
static const Bytes MCU_OPEN = {0xFE, 0xFE, 0xFE, 0xFE, 0x68, 0x99, 0x99, 0x99, 0x99, 0x99, 0x99, 0x68, 0x1F,
                               0x15, 0x00, 0x00, 0x15, 0x0C, 0x61, 0x05, 0x20, 0x00, 0x00, 0x0E, 0x00, 0x00,
                               0x00, 0x07, 0x01, 0x00, 0x00, 0x00, 0x00, 0x03, 0x00, 0x00, 0x02, 0x5C, 0x16};

static void test_captured_frames() {
  Bytes data(STATUS_SIZE, 0x00);
  data[PAY_ORIGIN] = 0x01;
  data[STATUS_COUNTER] = 1;
  data[15] = 0x02;
  CHECK(build_frame(ADDR, MSG_STATUS, FLAG_COMMAND, data) == APP_CLOSE);
  GroheFrame frame;
  CHECK(parse_frame(MCU_OPEN, frame));
  CHECK(frame.flags == FLAG_REPORT && frame.seq == 14 && frame.payload[STATUS_VALVE_STATE] == 1);
}

static void test_captured_measurement() {
  // The app showed 4.8 bar and 12.2 °C shortly afterwards
  const Bytes raw = {0xFE, 0xFE, 0xFE, 0xFE, 0x68, 0x99, 0x99, 0x99, 0x99, 0x99, 0x99, 0x68, 0x1F, 0x20, 0x00, 0x00, 0x20,
                     0x0C, 0x61, 0x01, 0x20, 0x00, 0x00, 0x08, 0x00, 0x00, 0x00, 0x07, 0x00, 0x00, 0x00, 0x00, 0x6B, 0x34,
                     0x24, 0xE0, 0x00, 0x00, 0x03, 0x84, 0x00, 0x01, 0x00, 0x00, 0x00, 0x31, 0x00, 0x7D, 0x3B, 0x16};
  GroheFrame frame;
  CHECK(parse_frame(raw, frame) && frame.flags == FLAG_REPORT);
  Measurement m;
  CHECK(parse_measurement(frame.payload, m));
  CHECK(m.flow == 0);
  CHECK(m.pressure == 49);
  CHECK(m.temperature == 125);
}

// The previous report was damaged on the line and not acknowledged, so the next one contained both.
static void test_two_measurements() {
  Bytes payload = {0x00, 0x00, 0x49, 0x00, 0x00, 0x00, 0x07, 0x00, 0x00, 0x00, 0x00, 0x6B, 0x34, 0xC9, 0xD9, 0x00, 0x00,
                   0x03, 0x84, 0x00, 0x02, 0x00, 0x00, 0x00, 0x31, 0x00, 0x6E, 0x00, 0x00, 0x00, 0x31, 0x00, 0x6E};
  Measurement m;
  payload[28] = 0x05;  // the captured records were identical
  payload[30] = 0x29;
  payload[32] = 0x73;
  CHECK(parse_measurement(payload, m) && m.flow == 5 && m.pressure == 41 && m.temperature == 115);
  payload.pop_back();
  CHECK(!parse_measurement(payload, m));
  payload.assign(MEAS_FIRST, 0x00);  // no record at all
  CHECK(!parse_measurement(payload, m));
}

static void test_captured_withdrawals() {
  // The last one was a test with about 1 l
  const Bytes raw = {0xFE, 0xFE, 0xFE, 0xFE, 0x68, 0x99, 0x99, 0x99, 0x99, 0x99, 0x99, 0x68, 0x1F, 0x50, 0x00, 0x00, 0x50,
                     0x0C, 0x61, 0x02, 0x20, 0x00, 0x00, 0x15, 0x00, 0x00, 0x00, 0x07, 0x00, 0x03, 0x00, 0x00, 0x00, 0x00,
                     0x6B, 0x34, 0x40, 0xC5, 0x00, 0x00, 0x00, 0x00, 0x6B, 0x34, 0x40, 0xDD, 0x00, 0x00, 0x00, 0x0D, 0x00,
                     0x33, 0x00, 0x00, 0x00, 0x00, 0x6B, 0x34, 0x40, 0xF6, 0x00, 0x00, 0x00, 0x00, 0x6B, 0x34, 0x40, 0xF7,
                     0x00, 0x00, 0x00, 0x02, 0x00, 0x81, 0x00, 0x00, 0x00, 0x00, 0x6B, 0x34, 0x43, 0x5C, 0x00, 0x00, 0x00,
                     0x00, 0x6B, 0x34, 0x43, 0x67, 0x00, 0x00, 0x00, 0x09, 0x00, 0x32, 0x63, 0x16};
  GroheFrame frame;
  std::vector<Withdrawal> w;
  CHECK(parse_frame(raw, frame) && frame.msg_type == MSG_NETWORK && frame.flags == FLAG_REPORT);
  CHECK(parse_withdrawals(frame.payload, w) && w.size() == 3);
  CHECK(w[0].duration == 24 && w[0].volume == 13 && w[0].max_flow == 51);
  CHECK(w[1].duration == 1 && w[1].volume == 2 && w[1].max_flow == 129);
  CHECK(w[2].duration == 11 && w[2].volume == 9 && w[2].max_flow == 50);
  // The number of records must match the size
  for (size_t n = 0; n < frame.payload.size(); n++)
    CHECK(!parse_withdrawals(Bytes(frame.payload.begin(), frame.payload.begin() + n), w));
  frame.payload[WITHDRAWAL_COUNT] = 0xFF;
  CHECK(!parse_withdrawals(frame.payload, w) && w.empty());
}

static void test_bridge_confirms_by_report() {
  Rig r(LINK_BRIDGE);
  r.link.send(APP_OPEN, 1000);
  r.link.send(APP_CLOSE, 1000);
  r.link.poll(1000);
  r.link.poll(1500);
  CHECK(r.to_mcu.size() == 1 && r.to_mcu[0] == APP_OPEN);  // one at a time
  Bytes other = make(MSG_STATUS, FLAG_REPORT, 13);  // report of another state
  r.mcu(other, 1500);
  CHECK(r.confirmed.empty());
  r.mcu(MCU_OPEN, 1510);
  CHECK(r.confirmed.size() == 1 && r.confirmed[0] == APP_OPEN);
  // The WiFi module gets every report, and acknowledges it before the next own command
  CHECK(r.to_module.size() == 2 && r.to_module[1] == MCU_OPEN);
  const Bytes ack = make(MSG_STATUS, FLAG_ACK, 14, 7);
  r.module(ack, 2100);
  CHECK(r.to_mcu.size() == 2 && r.to_mcu[1] == ack);
  r.link.poll(2300);
  CHECK(r.to_mcu.size() == 2);
  r.link.poll(2800);
  CHECK(r.to_mcu.size() == 3 && r.to_mcu[2] == APP_CLOSE);
  r.link.poll(3801);
  CHECK(r.lost.size() == 1 && r.lost[0] == APP_CLOSE);
}

static void test_inject_does_not_relay() {
  Rig r(LINK_INJECT);
  const Bytes app = make(MSG_STATUS, FLAG_COMMAND, 0);
  CHECK(r.link.send(APP_OPEN, 1000));
  r.module(app, 1000);
  r.link.poll(1699);
  CHECK(r.seen_module.size() == 1 && r.to_mcu.empty());  // not into the conversation of the app
  r.link.poll(1700);
  CHECK(r.to_mcu.size() == 1 && r.to_mcu[0] == APP_OPEN);
  r.mcu(MCU_OPEN, 1750);
  CHECK(r.confirmed.size() == 1 && r.lost.empty());
  // Both devices are still connected to each other
  CHECK(r.to_module.empty() && r.to_mcu.size() == 1);
}

static void test_stale_command_is_dropped() {
  Rig r(LINK_BRIDGE);
  r.link.send(make(MSG_STATUS, FLAG_COMMAND, 50), 1000);
  for (uint32_t t = 1000; t <= 11050; t += 50) {
    r.module({0x55}, t);
    r.link.poll(t);
  }
  r.to_mcu.clear();
  r.link.poll(20000);
  r.link.poll(20200);
  CHECK(r.lost.size() == 1);
  for (auto &c : r.to_mcu) CHECK(c[0] == 0x55);  // only relayed bytes, not the command
}

static void test_clock_overflow() {
  Rig r(LINK_BRIDGE);
  r.mcu(make(MSG_STATUS, FLAG_REPORT, 3), 0xFFFFFFF0u);
  r.module(make(MSG_STATUS, FLAG_ACK, 3, 7), 0xFFFFFFF0u);
  r.to_mcu.clear();
  r.link.send(APP_OPEN, 0xFFFFFFF0u);
  r.link.poll(10);
  CHECK(r.to_mcu.empty());
  r.link.poll(700);
  CHECK(r.to_mcu.size() == 1 && r.lost.empty());
}

int main() {
  test_checksum();
  test_stop_byte_inside_frame();
  test_listen_never_transmits();
  test_bridge_is_transparent();
  test_bridge_waits_for_quiet_line();
  test_captured_frames();
  test_captured_measurement();
  test_two_measurements();
  test_captured_withdrawals();
  test_bridge_confirms_by_report();
  test_inject_does_not_relay();
  test_stale_command_is_dropped();
  test_clock_overflow();
  printf("all tests passed\n");
}
