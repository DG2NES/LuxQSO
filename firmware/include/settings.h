#pragma once
#include <stdint.h>

// LF2 settings order is shared with the USB page. Store one complete record.
struct Settings {
  int32_t carrier, low, high, gain, tone, cwDepth, monitor, pttMs, keyMs, enabled;

  bool valid() const {
    return carrier >= 16000 && carrier <= 75000 &&
           low >= 1 && high <= 99 && high - low >= 2 &&
           gain >= -24 && gain <= 30 && tone >= 300 && tone <= 1500 &&
           cwDepth >= 10 && cwDepth <= 100 && monitor >= 0 && monitor <= 1 &&
           pttMs >= 1 && pttMs <= 40 && keyMs >= 1 && keyMs <= 40 &&
           enabled >= 0 && enabled <= 1;
  }
};
constexpr Settings defaults = {25000, 10, 90, 0, 700, 100, 1, 8, 8, 0};

