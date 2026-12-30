#include <Arduino.h>
#include <driver/i2s.h>
#include <esp32-hal-cpu.h>
#include <esp32-hal-timer.h>
#include <math.h>

#include "config.h"
#include "settings.h"
#include <Preferences.h>

Settings cfg = defaults;
Preferences storage;
bool storageOK = false;
bool pwmOK = false;
bool keysReleased = false;
bool audioOK = false;
bool timerOK = false;
int centerDuty, minDuty, maxDuty;
float spanDuty, audioScale;
uint32_t peak = 0, clipped = 0;


namespace {
constexpr i2s_port_t I2S_PORT = I2S_NUM_0;
constexpr uint64_t TIMER_ALARM_TICKS =
    TIMER_TICK_FREQUENCY_HZ / AUDIO_SAMPLE_RATE_HZ;
uint32_t phaseStep;
constexpr uint32_t CW_PHASE_HALF_CYCLE_MASK = 1UL << 31;
constexpr float TWO_PI_RADIANS = 6.28318530717958647692f;

static_assert(TIMER_ALARM_TICKS == 125,
              "The proven 16 kHz timer alarm must remain 125 ticks");
static_assert(CW_SINE_TABLE_SIZE == 256,
              "The CW phase index shift requires a 256-entry table");

int32_t rawSampleBlock[AUDIO_BLOCK_SAMPLE_COUNT];
uint16_t dutyBlock[AUDIO_BLOCK_SAMPLE_COUNT];
uint16_t cwSineDuty[CW_SINE_TABLE_SIZE];
int32_t fixedDcOffset = 0;
hw_timer_t* audioTimer = nullptr;
portMUX_TYPE timerMux = portMUX_INITIALIZER_UNLOCKED;
volatile uint32_t pendingTimerTicks = 0;
volatile uint32_t timerTickCount = 0;
volatile uint32_t missedTimerTickCount = 0;
bool txEnabled = false;
uint16_t pttLowTicks = 0;
bool cwEnabled = false;
uint16_t cwKeyLowTicks = 0;
uint32_t cwPhaseAccumulator = 0;

void IRAM_ATTR onAudioTimer() {
  portENTER_CRITICAL_ISR(&timerMux);
  ++timerTickCount;
  if (pendingTimerTicks != 0) {
    ++missedTimerTickCount;
  }
  if (pendingTimerTicks != UINT32_MAX) {
    ++pendingTimerTicks;
  }
  portEXIT_CRITICAL_ISR(&timerMux);
}

bool initializeMicrophone() {
  i2s_config_t config{};
  config.mode = static_cast<i2s_mode_t>(I2S_MODE_MASTER | I2S_MODE_RX);
  config.sample_rate = AUDIO_SAMPLE_RATE_HZ;
  config.bits_per_sample = I2S_BITS_PER_SAMPLE_32BIT;
  config.channel_format = I2S_CHANNEL_FMT_ONLY_LEFT;
  config.communication_format = I2S_COMM_FORMAT_STAND_I2S;
  config.intr_alloc_flags = ESP_INTR_FLAG_LEVEL1;
  config.dma_buf_count = I2S_DMA_BUFFER_COUNT;
  config.dma_buf_len = I2S_DMA_BUFFER_LENGTH;
  config.use_apll = false;
  config.tx_desc_auto_clear = false;
  config.fixed_mclk = 0;

  i2s_pin_config_t pins{};
  pins.bck_io_num = I2S_SCK_PIN;
  pins.ws_io_num = I2S_WS_PIN;
  pins.data_out_num = I2S_PIN_NO_CHANGE;
  pins.data_in_num = I2S_SD_PIN;

  esp_err_t result = i2s_driver_install(I2S_PORT, &config, 0, nullptr);
  if (result != ESP_OK) {
    return false;
  }

  result = i2s_set_pin(I2S_PORT, &pins);
  if (result != ESP_OK) {
    i2s_driver_uninstall(I2S_PORT);
    return false;
  }
  return true;
}

bool readExactSamples(int32_t* samples, size_t sampleCount) {
  size_t totalBytesRead = 0;
  const size_t requestedBytes = sampleCount * sizeof(samples[0]);
  while (totalBytesRead < requestedBytes) {
    size_t bytesRead = 0;
    const esp_err_t result = i2s_read(
        I2S_PORT,
        reinterpret_cast<uint8_t*>(samples) + totalBytesRead,
        requestedBytes - totalBytesRead, &bytesRead, pdMS_TO_TICKS(40));
    if (result != ESP_OK || bytesRead == 0) {
      return false;
    }
    totalBytesRead += bytesRead;
  }
  return true;
}

bool calibrateFixedDcOffset() {
  int64_t sampleSum = 0;
  size_t sampleCount = 0;
  while (sampleCount < DC_CALIBRATION_SAMPLE_COUNT) {
    int32_t rawSample = 0;
    if (!readExactSamples(&rawSample, 1)) {
      return false;
    }
    sampleSum += rawSample >> I2S_SAMPLE_SHIFT_BITS;
    ++sampleCount;
  }
  fixedDcOffset =
      static_cast<int32_t>(sampleSum / DC_CALIBRATION_SAMPLE_COUNT);
  return true;
}

void processAudioBlock() {
  for (size_t index = 0; index < AUDIO_BLOCK_SAMPLE_COUNT; ++index) {
    const int32_t sample24 =
        rawSampleBlock[index] >> I2S_SAMPLE_SHIFT_BITS;
    const int32_t correctedSample = sample24 - fixedDcOffset;

    const float normalizedUnclamped =
        static_cast<float>(correctedSample) * audioScale;
    const uint32_t magnitude = abs(correctedSample);
    if (magnitude > peak) peak = magnitude;
    if (fabsf(normalizedUnclamped) >= 1.0f) ++clipped;
    float normalized = normalizedUnclamped;
    if (normalized < -1.0f) {
      normalized = -1.0f;
    } else if (normalized > 1.0f) {
      normalized = 1.0f;
    }

    // Map hard-clamped microphone audio across the configured optical range.
    const long mappedDuty =
        lroundf(centerDuty + normalized * spanDuty);
    if (mappedDuty < minDuty) {
      dutyBlock[index] = minDuty;
    } else if (mappedDuty > maxDuty) {
      dutyBlock[index] = maxDuty;
    } else {
      dutyBlock[index] = static_cast<uint16_t>(mappedDuty);
    }
  }
}

void waitForTimerTick() {
  while (true) {
    bool tickAvailable = false;
    portENTER_CRITICAL(&timerMux);
    if (pendingTimerTicks != 0) {
      --pendingTimerTicks;
      tickAvailable = true;
    }
    portEXIT_CRITICAL(&timerMux);
    if (tickAvailable) {
      return;
    }
  }
}

void initializeCwSineTable() {
  for (size_t index = 0; index < CW_SINE_TABLE_SIZE; ++index) {
    const float phase =
        TWO_PI_RADIANS * static_cast<float>(index) / CW_SINE_TABLE_SIZE;
    const long duty =
        lroundf(centerDuty + spanDuty * cfg.cwDepth * 0.01f * sinf(phase));
    cwSineDuty[index] = static_cast<uint16_t>(duty);
  }
}

void updateControlInputs() {
  const bool pttPressed = digitalRead(PTT_PIN) == LOW;
  const bool cwKeyPressed = digitalRead(CW_KEY_PIN) == LOW;
  if (!keysReleased) {
    keysReleased = !pttPressed && !cwKeyPressed;
    return;
  }
  if (!pttPressed) {
    pttLowTicks = 0;
    txEnabled = false;
  } else if (!txEnabled) {
    if (pttLowTicks < cfg.pttMs * 16) {
      ++pttLowTicks;
    }
    if (pttLowTicks == cfg.pttMs * 16) {
      txEnabled = true;
    }
  }

  if (!cwKeyPressed) {
    cwKeyLowTicks = 0;
    cwEnabled = false;
    return;
  }

  if (!cwEnabled) {
    if (cwKeyLowTicks < cfg.keyMs * 16) {
      ++cwKeyLowTicks;
    }
    if (cwKeyLowTicks == cfg.keyMs * 16) {
      cwEnabled = true;
      cwPhaseAccumulator = 0;
    }
  }
}

void replayDutyBlock() {
  for (size_t index = 0; index < AUDIO_BLOCK_SAMPLE_COUNT; ++index) {
    // The hardware timer, not DMA delivery cadence, paces every PWM update.
    waitForTimerTick();
    updateControlInputs();
    if (!cfg.enabled || !pwmOK || !audioOK) continue;

    const uint16_t currentAudioDuty = dutyBlock[index];
    if (cwEnabled) {
      const uint32_t currentCwPhase = cwPhaseAccumulator;
      const uint8_t tableIndex =
          static_cast<uint8_t>(currentCwPhase >> CW_PHASE_INDEX_SHIFT);
      ledcWrite(PWM_CHANNEL, cwSineDuty[tableIndex]);
      // The phase MSB produces a synchronized 50% duty CW sidetone.
      digitalWrite(SIDETONE_PIN,
                   cfg.monitor && (currentCwPhase & CW_PHASE_HALF_CYCLE_MASK) == 0
                       ? HIGH
                       : LOW);
      cwPhaseAccumulator += phaseStep;
    } else if (txEnabled) {
      ledcWrite(PWM_CHANNEL, currentAudioDuty);
      digitalWrite(SIDETONE_PIN, LOW);
    } else {
      ledcWrite(PWM_CHANNEL, PWM_OFF_DUTY);
      digitalWrite(SIDETONE_PIN, LOW);
    }
  }
}

bool initializeAudioTimer(uint32_t& apbFrequency,
                          uint16_t& timerDivider,
                          uint32_t& timerTickFrequency) {
  apbFrequency = getApbFrequency();
  if (apbFrequency % TIMER_TICK_FREQUENCY_HZ != 0) {
    return false;
  }

  const uint32_t calculatedDivider =
      apbFrequency / TIMER_TICK_FREQUENCY_HZ;
  if (calculatedDivider < 2 || calculatedDivider > UINT16_MAX) {
    return false;
  }

  timerDivider = static_cast<uint16_t>(calculatedDivider);
  timerTickFrequency = apbFrequency / timerDivider;
  if (timerTickFrequency != TIMER_TICK_FREQUENCY_HZ ||
      timerTickFrequency % AUDIO_SAMPLE_RATE_HZ != 0) {
    return false;
  }

  audioTimer = timerBegin(AUDIO_TIMER_INDEX, timerDivider, true);
  if (audioTimer == nullptr) {
    return false;
  }
  timerAttachInterrupt(audioTimer, &onAudioTimer, true);
  timerAlarmWrite(audioTimer, TIMER_ALARM_TICKS, true);
  return true;
}
void off() {
  ledcWrite(PWM_CHANNEL, 0);
  digitalWrite(SIDETONE_PIN, LOW);
  keysReleased = txEnabled = cwEnabled = false;
  pttLowTicks = cwKeyLowTicks = 0;
}

bool applySettings(const Settings& values) {
  off();
  // C3 LEDC can use the 40 MHz crystal. Higher carriers require one less bit.
  const int bits = values.carrier <= 39000 ? PWM_RESOLUTION_BITS : 9;
  const int steps = 1 << bits;
  double actual = ledcSetup(PWM_CHANNEL, values.carrier, bits);
  if (!actual || fabs(actual - values.carrier) > values.carrier * 0.01) return false;
  cfg = values;
  minDuty = lroundf(steps * cfg.low / 100.f);
  maxDuty = lroundf(steps * cfg.high / 100.f);
  centerDuty = (minDuty + maxDuty) / 2;
  spanDuty = min(centerDuty - minDuty, maxDuty - centerDuty);
  audioScale = powf(10.f, cfg.gain / 20.f) / AUDIO_REFERENCE;
  phaseStep = lround(4294967296.0 * cfg.tone / AUDIO_SAMPLE_RATE_HZ);
  initializeCwSineTable();
  peak = clipped = 0;
  return true;
}

void report() {
  Serial.printf("LF2 CFG V0.1 %d %d %d %d %d %d %d %d %d %d %d %d %d\n",
    cfg.carrier, cfg.low, cfg.high, cfg.gain, cfg.tone, cfg.cwDepth,
    cfg.monitor, cfg.pttMs, cfg.keyMs, cfg.enabled, storageOK, pwmOK, audioOK);
}

void command(const char* line) {
  if (txEnabled || cwEnabled || !digitalRead(PTT_PIN) || !digitalRead(CW_KEY_PIN)) {
    Serial.println("LF2 ERR BUSY");
    return;
  }
  if (!strcmp(line, "LF2 GET")) {
    report();
    return;
  }
  if (!strcmp(line, "LF2 LEVEL")) {
    Serial.printf("LF2 LEVEL %u %u\n", unsigned(peak), unsigned(clipped));
    peak = clipped = 0;
    return;
  }
  bool save = !strncmp(line, "LF2 SAVE ", 9);
  bool trial = !strncmp(line, "LF2 TRY ", 8);
  Settings next{};
  char extra;
  if ((!save && !trial) ||
      sscanf(line + (save ? 9 : 8), "%d %d %d %d %d %d %d %d %d %d%c",
             &next.carrier,&next.low,&next.high,&next.gain,&next.tone,
             &next.cwDepth,&next.monitor,&next.pttMs,&next.keyMs,&next.enabled,&extra)
             != 10 || !next.valid()) {
    Serial.println("LF2 ERR RANGE");
    return;
  }
  Settings before = cfg;
  pwmOK = applySettings(next);
  if (!pwmOK) {
    pwmOK = applySettings(before);
    Serial.println("LF2 ERR PWM");
    return;
  }
  if (save) {
    Settings check{};
    if (!storageOK || storage.putBytes("profile", &next, sizeof(next)) != sizeof(next) ||
        storage.getBytes("profile", &check, sizeof(check)) != sizeof(check) ||
        memcmp(&next, &check, sizeof(check))) {
      applySettings(before);
      Serial.println("LF2 ERR NVS");
      return;
    }
  }
  report();
}

void serviceUSB() {
  static char line[80];
  static size_t n = 0;
  static bool bad = false;
  for (int i = 0; i < 96 && Serial.available() > 0; ++i) {
    int c = Serial.read();
    if (c == '\n') {
      line[n] = 0;
      if (n && !bad) command(line);
      bad = false;
      n = 0;
    } else if (c != '\r') {
      if (c <= 0 || n >= sizeof(line)-1) bad = true;
      else line[n++] = char(c);
    }
  }
}
}  // namespace

void setup() {
  pinMode(LASER_PWM_PIN, OUTPUT);
  digitalWrite(LASER_PWM_PIN, LOW);
  pinMode(SIDETONE_PIN, OUTPUT);
  digitalWrite(SIDETONE_PIN, LOW);
  pinMode(PTT_PIN, INPUT_PULLUP);
  pinMode(CW_KEY_PIN, INPUT_PULLUP);

  Serial.begin(115200);
  storageOK = storage.begin("lichtfunk2", false);
  Settings stored{};
  if (storageOK && storage.getBytesLength("profile") == sizeof(stored) &&
      storage.getBytes("profile", &stored, sizeof(stored)) == sizeof(stored) &&
      stored.valid()) cfg = stored;
  pwmOK = applySettings(cfg);
  if (!pwmOK) {
    pwmOK = applySettings(defaults);
    if (!pwmOK) return;
  }
  ledcAttachPin(LASER_PWM_PIN, PWM_CHANNEL);
  if (!initializeMicrophone()) return;
  delay(DC_CALIBRATION_DELAY_MS);
  if (!calibrateFixedDcOffset()) return;
  if (!readExactSamples(rawSampleBlock, AUDIO_BLOCK_SAMPLE_COUNT)) return;
  processAudioBlock();
  uint32_t apbFrequency, timerTickFrequency;
  uint16_t timerDivider;
  timerOK = initializeAudioTimer(apbFrequency, timerDivider, timerTickFrequency);
  if (!timerOK) return;
  timerWrite(audioTimer, 0);
  timerAlarmEnable(audioTimer);
  audioOK = true;
}

void loop() {
  if (!timerOK) {
    serviceUSB();
    delay(5);
    return;
  }
  replayDutyBlock();
  if (readExactSamples(rawSampleBlock, AUDIO_BLOCK_SAMPLE_COUNT)) {
    audioOK = true;
    processAudioBlock();
  } else {
    off();
    audioOK = false;
  }
  if (Serial.available() > 0) {
    serviceUSB();
    portENTER_CRITICAL(&timerMux);
    pendingTimerTicks = 0;
    portEXIT_CRITICAL(&timerMux);
  }
}
