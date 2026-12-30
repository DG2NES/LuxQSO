#pragma once

#include <stddef.h>
#include <stdint.h>

// Hardware assignments.
constexpr uint8_t PTT_PIN = 1;
constexpr uint8_t CW_KEY_PIN = 3;
constexpr int I2S_SCK_PIN = 4;
constexpr int I2S_WS_PIN = 5;
constexpr int I2S_SD_PIN = 6;
constexpr uint8_t LASER_PWM_PIN = 7;
constexpr uint8_t SIDETONE_PIN = 10;

// Audio acquisition and block processing.
constexpr uint32_t AUDIO_SAMPLE_RATE_HZ = 16000;
constexpr size_t AUDIO_BLOCK_SAMPLE_COUNT = 128;
constexpr size_t DC_CALIBRATION_SAMPLE_COUNT = 512;
constexpr uint32_t DC_CALIBRATION_DELAY_MS = 1000;
constexpr uint8_t I2S_DMA_BUFFER_COUNT = 4;
constexpr uint16_t I2S_DMA_BUFFER_LENGTH = 256;
constexpr uint8_t I2S_SAMPLE_SHIFT_BITS = 8;
constexpr float AUDIO_REFERENCE = 150000.0f;

// Laser PWM carrier and audio modulation range.
constexpr uint8_t PWM_RESOLUTION_BITS = 10;
constexpr uint8_t PWM_CHANNEL = 0;
constexpr uint16_t PWM_OFF_DUTY = 0;

// Hardware timer, key handling, and CW tone.
constexpr uint8_t AUDIO_TIMER_INDEX = 0;
constexpr uint32_t TIMER_TICK_FREQUENCY_HZ = 2000000;
constexpr size_t CW_SINE_TABLE_SIZE = 256;
constexpr uint8_t CW_PHASE_INDEX_SHIFT = 24;


static_assert(TIMER_TICK_FREQUENCY_HZ % AUDIO_SAMPLE_RATE_HZ == 0,
              "Timer clock must divide exactly to the audio update rate");
