// Unit tests of the protocol and the transport, without ESPHome or hardware:
//   g++ -std=c++17 -Wall -Wextra -o /tmp/link_test esphome/tests/link_test.cpp && /tmp/link_test
#include <cstdio>
#include <cstdlib>
#include "../components/grohe_sense_guard/grohe_link.h"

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
  std::vector<Bytes> to_mcu, to_module, seen, seen_module, acked, lost;
  explicit Rig(LinkMode mode) {
    link.mode = mode;
    link.write_mcu = [this](const Bytes &d) { to_mcu.push_back(d); };
    link.write_module = [this](const Bytes &d) { to_module.push_back(d); };
    link.on_mcu_data = [this](const Bytes &d) { seen.push_back(d); };
    link.on_module_data = [this](const Bytes &d) { seen_module.push_back(d); };
    link.on_ack = [this](const Bytes &d) { acked.push_back(d); };
    link.on_lost = [this](const Bytes &d) { lost.push_back(d); };
  }
  void mcu(const Bytes &d, uint32_t now) { for (uint8_t b : d) link.rx_mcu(b, now); }
  void module(const Bytes &d, uint32_t now) { for (uint8_t b : d) link.rx_module(b, now); }
};

static void test_checksum() {
  // For the address 99..99 the sum equals the captured rule "sum from the second 0x68, minus 2"
  const Bytes f = make(MSG_STATUS, FLAG_WRITE, 9);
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
  const Bytes f = make(MSG_CONFIG, FLAG_READ, GROHE_STOP_BYTE, 85);
  r.mcu(f, 1000);
  r.mcu(f, 1000);
  CHECK(r.seen.size() == 2 && r.seen[0] == f && r.seen[1] == f);
}

static void test_listen_never_transmits() {
  Rig r(LINK_LISTEN);
  CHECK(!r.link.send(make(MSG_STATUS, FLAG_WRITE, 1), 1000));
  r.mcu(make(MSG_WATER_DATA, FLAG_READ, 0), 1000);
  r.module(make(MSG_STATUS, FLAG_WRITE, 2), 1000);
  r.link.poll(5000);
  CHECK(r.seen.size() == 1 && r.seen_module.size() == 1);
  CHECK(r.to_mcu.empty() && r.to_module.empty());
}

static void test_bridge_is_transparent() {
  Rig r(LINK_BRIDGE);
  const Bytes f = make(MSG_STATUS, FLAG_READ, 3), junk = {0x01, 0x68, 0xFE, 0x16, 0x42};
  r.mcu(f, 1000);
  CHECK(r.to_module.size() == 1 && r.to_module[0] == f);
  r.module(junk, 1000);
  r.link.poll(1050);
  CHECK(r.to_mcu.empty());
  r.link.poll(1051);
  CHECK(r.to_mcu.size() == 1 && r.to_mcu[0] == junk);
  // An ACK for a command of the WiFi module has to reach it
  const Bytes ack = make(MSG_STATUS, 0x21, 7, 7);
  r.mcu(ack, 1100);
  CHECK(r.to_module.size() == 2 && r.to_module[1] == ack && r.acked.empty());

  Bytes longjunk(2000, 0x55), out;
  r.to_mcu.clear();
  r.module(longjunk, 2000);
  r.link.poll(3000);
  for (auto &c : r.to_mcu) out.insert(out.end(), c.begin(), c.end());
  CHECK(out == longjunk);
}

static void test_bridge_waits_for_quiet_line() {
  Rig r(LINK_BRIDGE);
  const Bytes f = make(MSG_STATUS, FLAG_READ, 3), cmd = make(MSG_STATUS, FLAG_WRITE, 50);
  Bytes half(f.begin(), f.begin() + 20), rest(f.begin() + 20, f.end());
  r.module(half, 1000);
  CHECK(r.link.send(cmd, 1000));
  r.link.poll(1010);
  CHECK(r.to_mcu.empty());
  r.module(rest, 1020);
  r.link.poll(1100);
  CHECK(r.to_mcu.size() == 1 && r.to_mcu[0] == f);
  r.link.poll(1120);
  CHECK(r.to_mcu.size() == 2 && r.to_mcu[1] == cmd);
}

static void test_bridge_hides_own_ack() {
  Rig r(LINK_BRIDGE);
  const Bytes a = make(MSG_STATUS, FLAG_WRITE, 50), b = make(MSG_CONFIG, FLAG_WRITE, 51, 85);
  r.link.send(a, 1000);
  r.link.send(b, 1000);
  r.link.poll(1000);
  r.link.poll(1500);
  CHECK(r.to_mcu.size() == 1);  // one at a time
  const Bytes status = make(MSG_STATUS, FLAG_READ, 50);
  r.mcu(status, 1500);  // a broadcast is not an ACK
  CHECK(r.to_module.size() == 1 && r.acked.empty());
  r.mcu(make(MSG_STATUS, 0x21, 50, 7), 1510);
  CHECK(r.to_module.size() == 1 && r.acked.size() == 1 && r.acked[0] == a);
  r.link.poll(1610);
  CHECK(r.to_mcu.size() == 2 && r.to_mcu[1] == b);
  r.link.poll(2700);
  CHECK(r.lost.size() == 1 && r.lost[0] == b);
}

static void test_stale_command_is_dropped() {
  Rig r(LINK_BRIDGE);
  r.link.send(make(MSG_STATUS, FLAG_WRITE, 50), 1000);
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
  Rig r(LINK_STANDALONE);
  r.mcu(make(MSG_STATUS, FLAG_READ, 3), 0xFFFFFFF0u);
  r.link.send(make(MSG_STATUS, FLAG_WRITE, 50), 0xFFFFFFF0u);
  r.link.poll(10);
  CHECK(r.to_mcu.empty());
  r.link.poll(100);
  CHECK(r.to_mcu.size() == 1 && r.lost.empty());
}

int main() {
  test_checksum();
  test_stop_byte_inside_frame();
  test_listen_never_transmits();
  test_bridge_is_transparent();
  test_bridge_waits_for_quiet_line();
  test_bridge_hides_own_ack();
  test_stale_command_is_dropped();
  test_clock_overflow();
  printf("all tests passed\n");
}
