#define _CRT_SECURE_NO_WARNINGS
#include <node_api.h>
#include <algorithm>
#include <array>
#include <atomic>
#include <cmath>
#include <condition_variable>
#include <cstdint>
#include <cstdlib>
#include <cstring>
#include <functional>
#include <mutex>
#include <string>
#include <thread>
#include <unordered_map>
#include <vector>

#if defined(_WIN32)
#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include <windows.h>
#include <intrin.h>
#if defined(_MSC_VER)
#include <delayimp.h>
static FARPROC WINAPI keyo_win_delay_load_hook(unsigned int event, DelayLoadInfo *info) {
  if (event != dliNotePreLoadLibrary) return nullptr;
  if (_stricmp(info->szDll, "node.exe") != 0) return nullptr;
  return reinterpret_cast<FARPROC>(GetModuleHandleW(nullptr));
}
extern "C" const PfnDliHook __pfnDliNotifyHook2 = keyo_win_delay_load_hook;
#endif
#else
#include <fcntl.h>
#include <sys/mman.h>
#include <sys/stat.h>
#include <unistd.h>
#endif

#if defined(__x86_64__) || defined(_M_X64)
#include <immintrin.h>
#define KEYO_X86_64 1
#endif

#if defined(__aarch64__) || defined(_M_ARM64)
#include <arm_neon.h>
#define KEYO_ARM64 1
#endif

#if defined(__GNUC__) || defined(__clang__)
#define KEYO_AVX2_TARGET __attribute__((target("avx2,fma")))
#else
#define KEYO_AVX2_TARGET
#endif

// KEYO's own CPU kernel: scalar + runtime-dispatched AVX2/NEON quantized
// dot products, persistent thread pool, and mmap weight access.
// No external inference or math runtime is linked.

static const std::array<float, 65536> half_table = [] {
  std::array<float, 65536> table{};
  for (unsigned n = 0; n < table.size(); ++n) {
    const int exponent = (n >> 10) & 31, fraction = n & 1023;
    float value = exponent == 31 ? (fraction ? NAN : INFINITY)
      : exponent == 0 ? std::ldexp(float(fraction), -24)
      : std::ldexp(float(1024 + fraction), exponent - 25);
    table[n] = n & 32768 ? -value : value;
  }
  return table;
}();

static inline uint16_t read_u16(const uint8_t *p) {
  return uint16_t(p[0]) | (uint16_t(p[1]) << 8);
}

static inline float read_f16(const uint8_t *p) {
  return half_table[read_u16(p)];
}

static inline float read_bf16(const uint8_t *p) {
  uint32_t bits = uint32_t(read_u16(p)) << 16;
  float v;
  std::memcpy(&v, &bits, sizeof(v));
  return v;
}

static inline float read_f32(const uint8_t *p) {
  float v;
  std::memcpy(&v, p, sizeof(v));
  return v;
}

static constexpr int8_t KVALUES_IQ4NL[16] = {
  -127, -104, -83, -65, -49, -35, -22, -10, 1, 13, 25, 38, 53, 69, 89, 113
};

static bool has_avx2() {
  if (const char *env = std::getenv("KEYO_SIMD")) {
    if (std::strcmp(env, "scalar") == 0) return false;
  }
#if defined(KEYO_X86_64) && (defined(__GNUC__) || defined(__clang__))
  static const bool supported = [] {
    __builtin_cpu_init();
    return __builtin_cpu_supports("avx2") && __builtin_cpu_supports("fma");
  }();
  return supported;
#elif defined(KEYO_X86_64) && defined(_MSC_VER)
  static const bool supported = [] {
    int regs[4] = {0, 0, 0, 0};
    __cpuid(regs, 0);
    if (regs[0] < 7) return false;
    __cpuid(regs, 1);
    const bool osxsave = (regs[2] & (1 << 27)) != 0;
    const bool avx = (regs[2] & (1 << 28)) != 0;
    const bool fma = (regs[2] & (1 << 12)) != 0;
    if (!osxsave || !avx || !fma) return false;
    const unsigned long long xcr0 = _xgetbv(0);
    if ((xcr0 & 0x6) != 0x6) return false;
    int regs7[4] = {0, 0, 0, 0};
    __cpuidex(regs7, 7, 0);
    return (regs7[1] & (1 << 5)) != 0;
  }();
  return supported;
#else
  return false;
#endif
}

static bool has_neon() {
  if (const char *env = std::getenv("KEYO_SIMD")) {
    if (std::strcmp(env, "scalar") == 0) return false;
  }
#if defined(KEYO_ARM64)
  return true;
#else
  return false;
#endif
}

static const char *active_simd_name() {
#if defined(KEYO_X86_64)
  return has_avx2() ? "avx2" : "scalar";
#elif defined(KEYO_ARM64)
  return has_neon() ? "neon" : "scalar";
#else
  return "scalar";
#endif
}

// ---------- Persistent Worker Thread Pool (Hybrid Spin-Then-Sleep) ----------
static inline void cpu_relax() {
#if defined(KEYO_X86_64)
  _mm_pause();
#elif defined(KEYO_ARM64) && (defined(__GNUC__) || defined(__clang__))
  asm volatile("yield" ::: "memory");
#elif defined(_MSC_VER) && defined(KEYO_ARM64)
  __yield();
#else
  std::this_thread::yield();
#endif
}

class ThreadPool {
public:
  ThreadPool() {
    unsigned hw = std::thread::hardware_concurrency();
    if (hw == 0) hw = 1;
    if (const char *env = std::getenv("KEYO_THREADS")) {
      int req = std::atoi(env);
      if (req >= 1 && req <= 64) hw = unsigned(req);
    } else if (hw > 16) {
      hw = 16;
    }
    num_threads_ = hw;
    if (num_threads_ > 1) {
      workers_.reserve(num_threads_ - 1);
      for (unsigned i = 1; i < num_threads_; ++i) {
        workers_.emplace_back([this, i] { worker_loop(i); });
      }
    }
  }

  ~ThreadPool() {
    {
      std::lock_guard<std::mutex> lock(mu_);
      stop_.store(true, std::memory_order_release);
      generation_.fetch_add(1, std::memory_order_release);
    }
    cv_start_.notify_all();
    for (auto &t : workers_) {
      if (t.joinable()) t.join();
    }
  }

  unsigned threads() const { return num_threads_; }

  void parallel_for(size_t total, const std::function<void(size_t, size_t)> &fn) {
    if (num_threads_ <= 1 || total < 32) {
      fn(0, total);
      return;
    }
    std::unique_lock<std::mutex> lock(call_mu_);
    task_fn_ = &fn;
    total_ = total;
    active_workers_.store(num_threads_ - 1, std::memory_order_release);
    generation_.fetch_add(1, std::memory_order_release);
    if (sleeping_.load(std::memory_order_acquire) > 0) {
      std::lock_guard<std::mutex> qlock(mu_);
      cv_start_.notify_all();
    }

    // Main thread executes chunk 0
    size_t chunk = (total + num_threads_ - 1) / num_threads_;
    size_t end0 = std::min(chunk, total);
    if (0 < end0) fn(0, end0);

    // Spin briefly for workers to finish before sleeping on cv_done_
    for (int spin = 0; spin < 4000; ++spin) {
      if (active_workers_.load(std::memory_order_acquire) == 0) return;
      cpu_relax();
    }
    std::unique_lock<std::mutex> done_lock(mu_);
    cv_done_.wait(done_lock, [this] { return active_workers_.load(std::memory_order_acquire) == 0; });
  }

private:
  void worker_loop(unsigned tid) {
    uint64_t seen = 0;
    for (;;) {
      uint64_t g = generation_.load(std::memory_order_acquire);
      if (g == seen) {
        // Spin briefly between consecutive layer matmuls to avoid futex latency
        for (int spin = 0; spin < 4000; ++spin) {
          g = generation_.load(std::memory_order_acquire);
          if (g != seen) break;
          cpu_relax();
        }
        if (g == seen) {
          std::unique_lock<std::mutex> lock(mu_);
          sleeping_.fetch_add(1, std::memory_order_release);
          cv_start_.wait(lock, [this, seen] { return generation_.load(std::memory_order_acquire) != seen; });
          sleeping_.fetch_sub(1, std::memory_order_release);
          g = generation_.load(std::memory_order_acquire);
        }
      }
      seen = g;
      if (stop_.load(std::memory_order_acquire)) return;

      size_t total = total_;
      size_t chunk = (total + num_threads_ - 1) / num_threads_;
      size_t start = size_t(tid) * chunk;
      size_t end = std::min(start + chunk, total);
      if (start < end) {
        (*task_fn_)(start, end);
      }
      if (active_workers_.fetch_sub(1, std::memory_order_acq_rel) == 1) {
        std::lock_guard<std::mutex> lock(mu_);
        cv_done_.notify_one();
      }
    }
  }

  unsigned num_threads_ = 1;
  std::vector<std::thread> workers_;
  std::mutex call_mu_;
  std::mutex mu_;
  std::condition_variable cv_start_;
  std::condition_variable cv_done_;
  std::atomic<uint64_t> generation_{0};
  std::atomic<unsigned> active_workers_{0};
  std::atomic<unsigned> sleeping_{0};
  std::atomic<bool> stop_{false};
  size_t total_ = 0;
  const std::function<void(size_t, size_t)> *task_fn_ = nullptr;
};

static ThreadPool &pool() {
  static ThreadPool instance;
  return instance;
}

// ---------- Activation Quantization Blocks ----------
struct BlockQ8_0 {
  float d;
  int8_t qs[32];
};

struct BlockQ8_K {
  float d;
  int8_t qs[256];
  int16_t bsums[16];
};

static void quantize_row_q8_0(const float *x, BlockQ8_0 *y, size_t k) {
  const size_t nb = k / 32;
  for (size_t i = 0; i < nb; ++i) {
    const float *xb = x + i * 32;
    float amax = 0.0f;
    for (int j = 0; j < 32; ++j) {
      float a = std::fabs(xb[j]);
      if (a > amax) amax = a;
    }
    const float d = amax / 127.0f;
    const float id = d != 0.0f ? 1.0f / d : 0.0f;
    y[i].d = d;
    for (int j = 0; j < 32; ++j) {
      int q = int(std::lrintf(xb[j] * id));
      if (q > 127) q = 127;
      else if (q < -127) q = -127;
      y[i].qs[j] = int8_t(q);
    }
  }
}

static void quantize_row_q8_K(const float *x, BlockQ8_K *y, size_t k) {
  const size_t nb = k / 256;
  for (size_t i = 0; i < nb; ++i) {
    const float *xb = x + i * 256;
    float max_val = 0.0f, amax = 0.0f;
    for (int j = 0; j < 256; ++j) {
      float a = std::fabs(xb[j]);
      if (a > amax) { amax = a; max_val = xb[j]; }
    }
    if (amax == 0.0f) {
      y[i].d = 0.0f;
      std::memset(y[i].qs, 0, sizeof(y[i].qs));
      std::memset(y[i].bsums, 0, sizeof(y[i].bsums));
      continue;
    }
    const float iscale = -127.0f / max_val;
    for (int j = 0; j < 256; ++j) {
      int q = int(std::lrintf(iscale * xb[j]));
      if (q > 127) q = 127;
      else if (q < -127) q = -127;
      y[i].qs[j] = int8_t(q);
    }
    for (int j = 0; j < 16; ++j) {
      int sum = 0;
      for (int l = 0; l < 16; ++l) sum += y[i].qs[j * 16 + l];
      y[i].bsums[j] = int16_t(sum);
    }
    y[i].d = 1.0f / iscale;
  }
}

// ---------- SIMD Integer & Float Dot Helpers ----------
#if defined(KEYO_X86_64)
KEYO_AVX2_TARGET
static inline float hsum_avx2(__m256 v) {
  __m128 lo = _mm256_castps256_ps128(v);
  __m128 hi = _mm256_extractf128_ps(v, 1);
  __m128 s = _mm_add_ps(lo, hi);
  __m128 shuf = _mm_movehdup_ps(s);
  s = _mm_add_ps(s, shuf);
  shuf = _mm_movehl_ps(shuf, s);
  s = _mm_add_ss(s, shuf);
  return _mm_cvtss_f32(s);
}

KEYO_AVX2_TARGET
static inline __m256i mul_sum_i8_pairs_avx2(__m256i x, __m256i y) {
  __m256i ax = _mm256_sign_epi8(x, x);
  __m256i sy = _mm256_sign_epi8(y, x);
  __m256i prod16 = _mm256_maddubs_epi16(ax, sy);
  return _mm256_madd_epi16(prod16, _mm256_set1_epi16(1));
}

KEYO_AVX2_TARGET
static inline __m256i mul_sum_u8_i8_pairs_avx2(__m256i u, __m256i s) {
  __m256i prod16 = _mm256_maddubs_epi16(u, s);
  return _mm256_madd_epi16(prod16, _mm256_set1_epi16(1));
}

KEYO_AVX2_TARGET
static inline __m256i unpack_q5_0_avx2(const uint8_t *blk) {
  uint32_t qh = 0;
  std::memcpy(&qh, blk + 2, 4);
  __m128i qs = _mm_loadu_si128(reinterpret_cast<const __m128i *>(blk + 6));
  const __m128i m4 = _mm_set1_epi8(0x0F);
  __m128i lo = _mm_and_si128(qs, m4);
  __m128i hi = _mm_and_si128(_mm_srli_epi16(qs, 4), m4);
  __m256i q32 = _mm256_set_m128i(hi, lo);
  const __m256i shuf_qh = _mm256_setr_epi8(
      0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 1, 1, 1, 1,
      2, 2, 2, 2, 2, 2, 2, 2, 3, 3, 3, 3, 3, 3, 3, 3);
  const __m256i bit_mask = _mm256_setr_epi8(
      1, 2, 4, 8, 16, 32, 64, -128, 1, 2, 4, 8, 16, 32, 64, -128,
      1, 2, 4, 8, 16, 32, 64, -128, 1, 2, 4, 8, 16, 32, 64, -128);
  __m256i qh_b = _mm256_shuffle_epi8(_mm256_set1_epi32(int32_t(qh)), shuf_qh);
  __m256i hb = _mm256_and_si256(_mm256_cmpeq_epi8(_mm256_and_si256(qh_b, bit_mask), bit_mask), _mm256_set1_epi8(16));
  return _mm256_sub_epi8(_mm256_or_si256(q32, hb), _mm256_set1_epi8(16));
}

KEYO_AVX2_TARGET
static inline __m256i unpack_q4_0_avx2(const uint8_t *blk) {
  __m128i qs = _mm_loadu_si128(reinterpret_cast<const __m128i *>(blk + 2));
  const __m128i m4 = _mm_set1_epi8(0x0F);
  __m128i lo = _mm_and_si128(qs, m4);
  __m128i hi = _mm_and_si128(_mm_srli_epi16(qs, 4), m4);
  return _mm256_sub_epi8(_mm256_set_m128i(hi, lo), _mm256_set1_epi8(8));
}

// --- Vectorized AVX2+FMA Row Dot Products (1-token and 4-token weight-reusing tiles) ---
template <int NT>
KEYO_AVX2_TARGET
static void dot_q8_0_q8_0_avx2_tile(const uint8_t *w_row, const BlockQ8_0 *const x_ptrs[NT], size_t cols, float out[NT]) {
  const size_t nb = cols / 32;
  __m256 acc[NT];
  for (int t = 0; t < NT; ++t) acc[t] = _mm256_setzero_ps();
  for (size_t b = 0; b < nb; ++b) {
    const uint8_t *blk = w_row + b * 34;
    const float dw = read_f16(blk);
    __m256i qw = _mm256_loadu_si256(reinterpret_cast<const __m256i *>(blk + 2));
    __m256i aw = _mm256_sign_epi8(qw, qw);
    for (int t = 0; t < NT; ++t) {
      __m256i qx = _mm256_loadu_si256(reinterpret_cast<const __m256i *>(x_ptrs[t][b].qs));
      __m256i sx = _mm256_sign_epi8(qx, qw);
      __m256i p32 = _mm256_madd_epi16(_mm256_maddubs_epi16(aw, sx), _mm256_set1_epi16(1));
      acc[t] = _mm256_fmadd_ps(_mm256_set1_ps(dw * x_ptrs[t][b].d), _mm256_cvtepi32_ps(p32), acc[t]);
    }
  }
  for (int t = 0; t < NT; ++t) out[t] = hsum_avx2(acc[t]);
}

template <int NT>
KEYO_AVX2_TARGET
static void dot_q4_0_q8_0_avx2_tile(const uint8_t *w_row, const BlockQ8_0 *const x_ptrs[NT], size_t cols, float out[NT]) {
  const size_t nb = cols / 32;
  __m256 acc[NT];
  for (int t = 0; t < NT; ++t) acc[t] = _mm256_setzero_ps();
  for (size_t b = 0; b < nb; ++b) {
    const uint8_t *blk = w_row + b * 18;
    const float dw = read_f16(blk);
    __m256i qw = unpack_q4_0_avx2(blk);
    __m256i aw = _mm256_sign_epi8(qw, qw);
    for (int t = 0; t < NT; ++t) {
      __m256i qx = _mm256_loadu_si256(reinterpret_cast<const __m256i *>(x_ptrs[t][b].qs));
      __m256i sx = _mm256_sign_epi8(qx, qw);
      __m256i p32 = _mm256_madd_epi16(_mm256_maddubs_epi16(aw, sx), _mm256_set1_epi16(1));
      acc[t] = _mm256_fmadd_ps(_mm256_set1_ps(dw * x_ptrs[t][b].d), _mm256_cvtepi32_ps(p32), acc[t]);
    }
  }
  for (int t = 0; t < NT; ++t) out[t] = hsum_avx2(acc[t]);
}

template <int NT>
KEYO_AVX2_TARGET
static void dot_q5_0_q8_0_avx2_tile(const uint8_t *w_row, const BlockQ8_0 *const x_ptrs[NT], size_t cols, float out[NT]) {
  const size_t nb = cols / 32;
  __m256 acc[NT];
  for (int t = 0; t < NT; ++t) acc[t] = _mm256_setzero_ps();
  for (size_t b = 0; b < nb; ++b) {
    const uint8_t *blk = w_row + b * 22;
    const float dw = read_f16(blk);
    __m256i qw = unpack_q5_0_avx2(blk);
    __m256i aw = _mm256_sign_epi8(qw, qw);
    for (int t = 0; t < NT; ++t) {
      __m256i qx = _mm256_loadu_si256(reinterpret_cast<const __m256i *>(x_ptrs[t][b].qs));
      __m256i sx = _mm256_sign_epi8(qx, qw);
      __m256i p32 = _mm256_madd_epi16(_mm256_maddubs_epi16(aw, sx), _mm256_set1_epi16(1));
      acc[t] = _mm256_fmadd_ps(_mm256_set1_ps(dw * x_ptrs[t][b].d), _mm256_cvtepi32_ps(p32), acc[t]);
    }
  }
  for (int t = 0; t < NT; ++t) out[t] = hsum_avx2(acc[t]);
}

template <int NT>
KEYO_AVX2_TARGET
static void dot_q4_K_q8_K_avx2_tile(const uint8_t *w_row, const BlockQ8_K *const x_ptrs[NT], size_t cols, float out[NT]) {
  const size_t nb = cols / 256;
  const __m256i m4 = _mm256_set1_epi8(0x0F);
  __m256 acc[NT];
  float min_sum[NT];
  for (int t = 0; t < NT; ++t) { acc[t] = _mm256_setzero_ps(); min_sum[t] = 0.0f; }

  for (size_t b = 0; b < nb; ++b) {
    const uint8_t *blk = w_row + b * 144;
    const float d = read_f16(blk);
    const float dmin = read_f16(blk + 2);
    const uint8_t *scales = blk + 4;
    const uint8_t *qs = blk + 16;

    __m256i sumi[NT];
    int32_t sum_mins[NT];
    for (int t = 0; t < NT; ++t) { sumi[t] = _mm256_setzero_si256(); sum_mins[t] = 0; }

    for (int j = 0; j < 4; ++j) {
      uint8_t sc1, m1, sc2, m2;
      if (2 * j < 4) { sc1 = scales[2 * j] & 63; m1 = scales[2 * j + 4] & 63; }
      else { sc1 = (scales[2 * j + 4] & 0xF) | ((scales[2 * j - 4] >> 6) << 4); m1 = (scales[2 * j + 4] >> 4) | ((scales[2 * j] >> 6) << 4); }
      if (2 * j + 1 < 4) { sc2 = scales[2 * j + 1] & 63; m2 = scales[2 * j + 5] & 63; }
      else { sc2 = (scales[2 * j + 5] & 0xF) | ((scales[2 * j - 3] >> 6) << 4); m2 = (scales[2 * j + 5] >> 4) | ((scales[2 * j + 1] >> 6) << 4); }

      const __m256i qbytes = _mm256_loadu_si256(reinterpret_cast<const __m256i *>(qs + j * 32));
      const __m256i qlo = _mm256_and_si256(qbytes, m4);
      const __m256i qhi = _mm256_and_si256(_mm256_srli_epi16(qbytes, 4), m4);
      const __m256i vsc1 = _mm256_set1_epi32(int32_t(sc1));
      const __m256i vsc2 = _mm256_set1_epi32(int32_t(sc2));

      for (int t = 0; t < NT; ++t) {
        const BlockQ8_K &xb = x_ptrs[t][b];
        sum_mins[t] += int32_t(m1) * (int32_t(xb.bsums[4 * j]) + int32_t(xb.bsums[4 * j + 1]));
        sum_mins[t] += int32_t(m2) * (int32_t(xb.bsums[4 * j + 2]) + int32_t(xb.bsums[4 * j + 3]));
        __m256i xlo = _mm256_loadu_si256(reinterpret_cast<const __m256i *>(xb.qs + j * 64));
        __m256i xhi = _mm256_loadu_si256(reinterpret_cast<const __m256i *>(xb.qs + j * 64 + 32));
        __m256i p1 = mul_sum_u8_i8_pairs_avx2(qlo, xlo);
        __m256i p2 = mul_sum_u8_i8_pairs_avx2(qhi, xhi);
        sumi[t] = _mm256_add_epi32(sumi[t], _mm256_add_epi32(_mm256_mullo_epi32(p1, vsc1), _mm256_mullo_epi32(p2, vsc2)));
      }
    }
    for (int t = 0; t < NT; ++t) {
      const float xd = x_ptrs[t][b].d;
      acc[t] = _mm256_fmadd_ps(_mm256_set1_ps(xd * d), _mm256_cvtepi32_ps(sumi[t]), acc[t]);
      min_sum[t] += (xd * dmin) * float(sum_mins[t]);
    }
  }
  for (int t = 0; t < NT; ++t) out[t] = hsum_avx2(acc[t]) - min_sum[t];
}

template <int NT>
KEYO_AVX2_TARGET
static void dot_q5_K_q8_K_avx2_tile(const uint8_t *w_row, const BlockQ8_K *const x_ptrs[NT], size_t cols, float out[NT]) {
  const size_t nb = cols / 256;
  const __m256i m4 = _mm256_set1_epi8(0x0F);
  const __m256i v16 = _mm256_set1_epi8(16);
  __m256 acc[NT];
  float min_sum[NT];
  for (int t = 0; t < NT; ++t) { acc[t] = _mm256_setzero_ps(); min_sum[t] = 0.0f; }

  for (size_t b = 0; b < nb; ++b) {
    const uint8_t *blk = w_row + b * 176;
    const float d = read_f16(blk);
    const float dmin = read_f16(blk + 2);
    const uint8_t *scales = blk + 4;
    const __m256i qh_v = _mm256_loadu_si256(reinterpret_cast<const __m256i *>(blk + 16));
    const uint8_t *ql = blk + 48;

    __m256i sumi[NT];
    int32_t sum_mins[NT];
    for (int t = 0; t < NT; ++t) { sumi[t] = _mm256_setzero_si256(); sum_mins[t] = 0; }

    uint8_t u1 = 1, u2 = 2;
    for (int j = 0; j < 4; ++j) {
      uint8_t sc1, m1, sc2, m2;
      if (2 * j < 4) { sc1 = scales[2 * j] & 63; m1 = scales[2 * j + 4] & 63; }
      else { sc1 = (scales[2 * j + 4] & 0xF) | ((scales[2 * j - 4] >> 6) << 4); m1 = (scales[2 * j + 4] >> 4) | ((scales[2 * j] >> 6) << 4); }
      if (2 * j + 1 < 4) { sc2 = scales[2 * j + 1] & 63; m2 = scales[2 * j + 5] & 63; }
      else { sc2 = (scales[2 * j + 5] & 0xF) | ((scales[2 * j - 3] >> 6) << 4); m2 = (scales[2 * j + 5] >> 4) | ((scales[2 * j + 1] >> 6) << 4); }

      const __m256i qbytes = _mm256_loadu_si256(reinterpret_cast<const __m256i *>(ql + j * 32));
      const __m256i vu1 = _mm256_set1_epi8(int8_t(u1));
      const __m256i vu2 = _mm256_set1_epi8(int8_t(u2));
      const __m256i hb1 = _mm256_and_si256(_mm256_cmpeq_epi8(_mm256_and_si256(qh_v, vu1), vu1), v16);
      const __m256i hb2 = _mm256_and_si256(_mm256_cmpeq_epi8(_mm256_and_si256(qh_v, vu2), vu2), v16);
      const __m256i qlo = _mm256_or_si256(_mm256_and_si256(qbytes, m4), hb1);
      const __m256i qhi = _mm256_or_si256(_mm256_and_si256(_mm256_srli_epi16(qbytes, 4), m4), hb2);
      const __m256i vsc1 = _mm256_set1_epi32(int32_t(sc1));
      const __m256i vsc2 = _mm256_set1_epi32(int32_t(sc2));

      for (int t = 0; t < NT; ++t) {
        const BlockQ8_K &xb = x_ptrs[t][b];
        sum_mins[t] += int32_t(m1) * (int32_t(xb.bsums[4 * j]) + int32_t(xb.bsums[4 * j + 1]));
        sum_mins[t] += int32_t(m2) * (int32_t(xb.bsums[4 * j + 2]) + int32_t(xb.bsums[4 * j + 3]));
        __m256i xlo = _mm256_loadu_si256(reinterpret_cast<const __m256i *>(xb.qs + j * 64));
        __m256i xhi = _mm256_loadu_si256(reinterpret_cast<const __m256i *>(xb.qs + j * 64 + 32));
        __m256i p1 = mul_sum_u8_i8_pairs_avx2(qlo, xlo);
        __m256i p2 = mul_sum_u8_i8_pairs_avx2(qhi, xhi);
        sumi[t] = _mm256_add_epi32(sumi[t], _mm256_add_epi32(_mm256_mullo_epi32(p1, vsc1), _mm256_mullo_epi32(p2, vsc2)));
      }
      u1 <<= 2;
      u2 <<= 2;
    }
    for (int t = 0; t < NT; ++t) {
      const float xd = x_ptrs[t][b].d;
      acc[t] = _mm256_fmadd_ps(_mm256_set1_ps(xd * d), _mm256_cvtepi32_ps(sumi[t]), acc[t]);
      min_sum[t] += (xd * dmin) * float(sum_mins[t]);
    }
  }
  for (int t = 0; t < NT; ++t) out[t] = hsum_avx2(acc[t]) - min_sum[t];
}

template <int NT>
KEYO_AVX2_TARGET
static void dot_q6_K_q8_K_avx2_tile(const uint8_t *w_row, const BlockQ8_K *const x_ptrs[NT], size_t cols, float out[NT]) {
  const size_t nb = cols / 256;
  const __m256i m4 = _mm256_set1_epi8(0x0F);
  const __m256i m2 = _mm256_set1_epi8(0x30);
  const __m256i ones16 = _mm256_set1_epi16(1);
  __m256 acc[NT];
  float bias_sum[NT];
  for (int t = 0; t < NT; ++t) { acc[t] = _mm256_setzero_ps(); bias_sum[t] = 0.0f; }

  for (size_t b = 0; b < nb; ++b) {
    const uint8_t *blk = w_row + b * 210;
    const uint8_t *ql = blk;
    const uint8_t *qh = blk + 128;
    const int8_t *sc = reinterpret_cast<const int8_t *>(blk + 192);
    const float d = read_f16(blk + 208);

    __m256i sumi[NT];
    int32_t bias_i[NT];
    for (int t = 0; t < NT; ++t) { sumi[t] = _mm256_setzero_si256(); bias_i[t] = 0; }

    for (int half128 = 0; half128 < 2; ++half128) {
      const __m256i ql0 = _mm256_loadu_si256(reinterpret_cast<const __m256i *>(ql));
      const __m256i ql1 = _mm256_loadu_si256(reinterpret_cast<const __m256i *>(ql + 32));
      const __m256i qhv = _mm256_loadu_si256(reinterpret_cast<const __m256i *>(qh));

      // Keep q1..q4 unsigned in [0, 63] so maddubs_epi16 runs directly with zero sign_epi8 overhead,
      // and subtract 32 * sc[k] * bsums[k] once per half.
      const __m256i q1 = _mm256_or_si256(_mm256_and_si256(ql0, m4), _mm256_and_si256(_mm256_slli_epi16(qhv, 4), m2));
      const __m256i q2 = _mm256_or_si256(_mm256_and_si256(ql1, m4), _mm256_and_si256(_mm256_slli_epi16(qhv, 2), m2));
      const __m256i q3 = _mm256_or_si256(_mm256_and_si256(_mm256_srli_epi16(ql0, 4), m4), _mm256_and_si256(qhv, m2));
      const __m256i q4 = _mm256_or_si256(_mm256_and_si256(_mm256_srli_epi16(ql1, 4), m4), _mm256_and_si256(_mm256_srli_epi16(qhv, 2), m2));

      const __m256i vs01 = _mm256_setr_epi32(sc[0], sc[0], sc[0], sc[0], sc[1], sc[1], sc[1], sc[1]);
      const __m256i vs23 = _mm256_setr_epi32(sc[2], sc[2], sc[2], sc[2], sc[3], sc[3], sc[3], sc[3]);
      const __m256i vs45 = _mm256_setr_epi32(sc[4], sc[4], sc[4], sc[4], sc[5], sc[5], sc[5], sc[5]);
      const __m256i vs67 = _mm256_setr_epi32(sc[6], sc[6], sc[6], sc[6], sc[7], sc[7], sc[7], sc[7]);
      const size_t xoff = size_t(half128) * 128;
      const int boff = half128 * 8;

      for (int t = 0; t < NT; ++t) {
        const BlockQ8_K &xb = x_ptrs[t][b];
        const int8_t *xq = xb.qs + xoff;
        for (int k = 0; k < 8; ++k) bias_i[t] += int32_t(sc[k]) * int32_t(xb.bsums[boff + k]);

        __m256i x0 = _mm256_loadu_si256(reinterpret_cast<const __m256i *>(xq));
        __m256i x1 = _mm256_loadu_si256(reinterpret_cast<const __m256i *>(xq + 32));
        __m256i x2 = _mm256_loadu_si256(reinterpret_cast<const __m256i *>(xq + 64));
        __m256i x3 = _mm256_loadu_si256(reinterpret_cast<const __m256i *>(xq + 96));

        __m256i p1 = _mm256_madd_epi16(_mm256_maddubs_epi16(q1, x0), ones16);
        __m256i p2 = _mm256_madd_epi16(_mm256_maddubs_epi16(q2, x1), ones16);
        __m256i p3 = _mm256_madd_epi16(_mm256_maddubs_epi16(q3, x2), ones16);
        __m256i p4 = _mm256_madd_epi16(_mm256_maddubs_epi16(q4, x3), ones16);

        __m256i s12 = _mm256_add_epi32(_mm256_mullo_epi32(p1, vs01), _mm256_mullo_epi32(p2, vs23));
        __m256i s34 = _mm256_add_epi32(_mm256_mullo_epi32(p3, vs45), _mm256_mullo_epi32(p4, vs67));
        sumi[t] = _mm256_add_epi32(sumi[t], _mm256_add_epi32(s12, s34));
      }
      ql += 64;
      qh += 32;
      sc += 8;
    }
    for (int t = 0; t < NT; ++t) {
      const float scale = d * x_ptrs[t][b].d;
      acc[t] = _mm256_fmadd_ps(_mm256_set1_ps(scale), _mm256_cvtepi32_ps(sumi[t]), acc[t]);
      bias_sum[t] += scale * float(32 * bias_i[t]);
    }
  }
  for (int t = 0; t < NT; ++t) out[t] = hsum_avx2(acc[t]) - bias_sum[t];
}

template <int NT>
KEYO_AVX2_TARGET
static void dot_f32_avx2_tile(const float *w_row, const float *const x_ptrs[NT], size_t cols, float out[NT]) {
  __m256 acc[NT];
  for (int t = 0; t < NT; ++t) acc[t] = _mm256_setzero_ps();
  size_t c = 0;
  for (; c + 8 <= cols; c += 8) {
    __m256 wv = _mm256_loadu_ps(w_row + c);
    for (int t = 0; t < NT; ++t) {
      acc[t] = _mm256_fmadd_ps(wv, _mm256_loadu_ps(x_ptrs[t] + c), acc[t]);
    }
  }
  for (int t = 0; t < NT; ++t) {
    float s = hsum_avx2(acc[t]);
    for (size_t k = c; k < cols; ++k) s += w_row[k] * x_ptrs[t][k];
    out[t] = s;
  }
}

template <int NT>
KEYO_AVX2_TARGET
static void dot_iq4_nl_q8_0_avx2_tile(const uint8_t *w_row, const BlockQ8_0 *const x_ptrs[NT], size_t cols, float out[NT]) {
  const size_t nb = cols / 32;
  const __m128i lut128 = _mm_loadu_si128(reinterpret_cast<const __m128i *>(KVALUES_IQ4NL));
  const __m256i lut = _mm256_broadcastsi128_si256(lut128);
  const __m128i m4 = _mm_set1_epi8(0x0F);
  __m256 acc[NT];
  for (int t = 0; t < NT; ++t) acc[t] = _mm256_setzero_ps();
  for (size_t b = 0; b < nb; ++b) {
    const uint8_t *blk = w_row + b * 18;
    const float dw = read_f16(blk);
    __m128i qs = _mm_loadu_si128(reinterpret_cast<const __m128i *>(blk + 2));
    __m128i lo = _mm_and_si128(qs, m4);
    __m128i hi = _mm_and_si128(_mm_srli_epi16(qs, 4), m4);
    __m256i qw = _mm256_shuffle_epi8(lut, _mm256_set_m128i(hi, lo));
    __m256i aw = _mm256_sign_epi8(qw, qw);
    for (int t = 0; t < NT; ++t) {
      __m256i qx = _mm256_loadu_si256(reinterpret_cast<const __m256i *>(x_ptrs[t][b].qs));
      __m256i sx = _mm256_sign_epi8(qx, qw);
      __m256i p32 = _mm256_madd_epi16(_mm256_maddubs_epi16(aw, sx), _mm256_set1_epi16(1));
      acc[t] = _mm256_fmadd_ps(_mm256_set1_ps(dw * x_ptrs[t][b].d), _mm256_cvtepi32_ps(p32), acc[t]);
    }
  }
  for (int t = 0; t < NT; ++t) out[t] = hsum_avx2(acc[t]);
}

template <int NT>
KEYO_AVX2_TARGET
static void dot_iq4_xs_q8_K_avx2_tile(const uint8_t *w_row, const BlockQ8_K *const x_ptrs[NT], size_t cols, float out[NT]) {
  const size_t nb = cols / 256;
  const __m128i lut128 = _mm_loadu_si128(reinterpret_cast<const __m128i *>(KVALUES_IQ4NL));
  const __m256i lut = _mm256_broadcastsi128_si256(lut128);
  const __m128i m4 = _mm_set1_epi8(0x0F);
  __m256 acc[NT];
  for (int t = 0; t < NT; ++t) acc[t] = _mm256_setzero_ps();
  for (size_t b = 0; b < nb; ++b) {
    const uint8_t *blk = w_row + b * 136;
    const float d = read_f16(blk);
    const uint16_t scales_h = read_u16(blk + 2);
    const uint8_t *scales_l = blk + 4;
    const uint8_t *qs = blk + 8;
    __m256i sumi[NT];
    for (int t = 0; t < NT; ++t) sumi[t] = _mm256_setzero_si256();
    for (int ib = 0; ib < 8; ++ib) {
      const int ls = int(((scales_l[ib >> 1] >> (4 * (ib & 1))) & 0x0F) | (((scales_h >> (2 * ib)) & 3) << 4)) - 32;
      const __m256i vls = _mm256_set1_epi32(ls);
      __m128i q = _mm_loadu_si128(reinterpret_cast<const __m128i *>(qs + ib * 16));
      __m256i qw = _mm256_shuffle_epi8(lut, _mm256_set_m128i(_mm_and_si128(_mm_srli_epi16(q, 4), m4), _mm_and_si128(q, m4)));
      __m256i aw = _mm256_sign_epi8(qw, qw);
      for (int t = 0; t < NT; ++t) {
        __m256i qx = _mm256_loadu_si256(reinterpret_cast<const __m256i *>(x_ptrs[t][b].qs + ib * 32));
        __m256i sx = _mm256_sign_epi8(qx, qw);
        __m256i p32 = _mm256_madd_epi16(_mm256_maddubs_epi16(aw, sx), _mm256_set1_epi16(1));
        sumi[t] = _mm256_add_epi32(sumi[t], _mm256_mullo_epi32(p32, vls));
      }
    }
    for (int t = 0; t < NT; ++t) {
      acc[t] = _mm256_fmadd_ps(_mm256_set1_ps(d * x_ptrs[t][b].d), _mm256_cvtepi32_ps(sumi[t]), acc[t]);
    }
  }
  for (int t = 0; t < NT; ++t) out[t] = hsum_avx2(acc[t]);
}

template <int NT>
KEYO_AVX2_TARGET
static void dot_q2_K_q8_K_avx2_tile(const uint8_t *w_row, const BlockQ8_K *const x_ptrs[NT], size_t cols, float out[NT]) {
  const size_t nb = cols / 256;
  const __m256i m2 = _mm256_set1_epi8(3);
  __m256 acc[NT];
  float min_sum[NT];
  for (int t = 0; t < NT; ++t) { acc[t] = _mm256_setzero_ps(); min_sum[t] = 0.0f; }
  for (size_t b = 0; b < nb; ++b) {
    const uint8_t *blk = w_row + b * 84;
    const uint8_t *scales = blk;
    const uint8_t *qs = blk + 16;
    const float d = read_f16(blk + 80);
    const float dmin = read_f16(blk + 82);
    __m256i sumi[NT];
    int32_t sum_mins[NT];
    for (int t = 0; t < NT; ++t) {
      sumi[t] = _mm256_setzero_si256();
      int32_t sm = 0;
      const BlockQ8_K &xb = x_ptrs[t][b];
      for (int k = 0; k < 16; ++k) sm += int32_t(scales[k] >> 4) * int32_t(xb.bsums[k]);
      sum_mins[t] = sm;
    }
    int is = 0;
    for (int half128 = 0; half128 < 2; ++half128) {
      const __m256i qbytes = _mm256_loadu_si256(reinterpret_cast<const __m256i *>(qs + half128 * 32));
      for (int j = 0; j < 4; ++j) {
        const __m256i qv = _mm256_and_si256(_mm256_srli_epi16(qbytes, j * 2), m2);
        const __m256i vsc = _mm256_set_m128i(_mm_set1_epi32(int32_t(scales[is + 1] & 15)), _mm_set1_epi32(int32_t(scales[is] & 15)));
        const size_t xoff = size_t(half128) * 128 + size_t(j) * 32;
        for (int t = 0; t < NT; ++t) {
          __m256i xv = _mm256_loadu_si256(reinterpret_cast<const __m256i *>(x_ptrs[t][b].qs + xoff));
          __m256i p32 = mul_sum_u8_i8_pairs_avx2(qv, xv);
          sumi[t] = _mm256_add_epi32(sumi[t], _mm256_mullo_epi32(p32, vsc));
        }
        is += 2;
      }
    }
    for (int t = 0; t < NT; ++t) {
      const float xd = x_ptrs[t][b].d;
      acc[t] = _mm256_fmadd_ps(_mm256_set1_ps(xd * d), _mm256_cvtepi32_ps(sumi[t]), acc[t]);
      min_sum[t] += (xd * dmin) * float(sum_mins[t]);
    }
  }
  for (int t = 0; t < NT; ++t) out[t] = hsum_avx2(acc[t]) - min_sum[t];
}

template <int NT>
KEYO_AVX2_TARGET
static void dot_q3_K_q8_K_avx2_tile(const uint8_t *w_row, const BlockQ8_K *const x_ptrs[NT], size_t cols, float out[NT]) {
  const size_t nb = cols / 256;
  const __m256i m2 = _mm256_set1_epi8(3);
  const __m256i v4 = _mm256_set1_epi8(4);
  const __m256i zero = _mm256_setzero_si256();
  __m256 acc[NT];
  for (int t = 0; t < NT; ++t) acc[t] = _mm256_setzero_ps();
  for (size_t b = 0; b < nb; ++b) {
    const uint8_t *blk = w_row + b * 110;
    const __m256i hmask = _mm256_loadu_si256(reinterpret_cast<const __m256i *>(blk));
    const uint8_t *qs = blk + 32;
    uint32_t aux[4];
    std::memcpy(aux, blk + 96, 12);
    const uint32_t tmp = aux[2];
    const uint32_t kmask1 = 0x03030303u, kmask2 = 0x0f0f0f0fu;
    const uint32_t a0 = aux[0], a1 = aux[1];
    aux[0] = (a0 & kmask2) | (((tmp >> 0) & kmask1) << 4);
    aux[1] = (a1 & kmask2) | (((tmp >> 2) & kmask1) << 4);
    aux[2] = ((a0 >> 4) & kmask2) | (((tmp >> 4) & kmask1) << 4);
    aux[3] = ((a1 >> 4) & kmask2) | (((tmp >> 6) & kmask1) << 4);
    const uint8_t *raw_sc = reinterpret_cast<const uint8_t *>(aux);
    const float d = read_f16(blk + 108);

    __m256i sumi[NT];
    for (int t = 0; t < NT; ++t) sumi[t] = _mm256_setzero_si256();
    int is = 0;
    uint8_t m = 1;
    for (int half128 = 0; half128 < 2; ++half128) {
      const __m256i qbytes = _mm256_loadu_si256(reinterpret_cast<const __m256i *>(qs + half128 * 32));
      for (int j = 0; j < 4; ++j) {
        const __m256i qlow = _mm256_and_si256(_mm256_srli_epi16(qbytes, j * 2), m2);
        const __m256i vm = _mm256_set1_epi8(char(m));
        const __m256i hzero = _mm256_cmpeq_epi8(_mm256_and_si256(hmask, vm), zero);
        const __m256i qw = _mm256_sub_epi8(qlow, _mm256_and_si256(hzero, v4));
        const __m256i aw = _mm256_sign_epi8(qw, qw);
        const __m256i vsc = _mm256_set_m128i(_mm_set1_epi32(int32_t(raw_sc[is + 1]) - 32), _mm_set1_epi32(int32_t(raw_sc[is]) - 32));
        const size_t xoff = size_t(half128) * 128 + size_t(j) * 32;
        for (int t = 0; t < NT; ++t) {
          __m256i qx = _mm256_loadu_si256(reinterpret_cast<const __m256i *>(x_ptrs[t][b].qs + xoff));
          __m256i sx = _mm256_sign_epi8(qx, qw);
          __m256i p32 = _mm256_madd_epi16(_mm256_maddubs_epi16(aw, sx), _mm256_set1_epi16(1));
          sumi[t] = _mm256_add_epi32(sumi[t], _mm256_mullo_epi32(p32, vsc));
        }
        is += 2;
        m <<= 1;
      }
    }
    for (int t = 0; t < NT; ++t) {
      acc[t] = _mm256_fmadd_ps(_mm256_set1_ps(d * x_ptrs[t][b].d), _mm256_cvtepi32_ps(sumi[t]), acc[t]);
    }
  }
  for (int t = 0; t < NT; ++t) out[t] = hsum_avx2(acc[t]);
}
#endif

#if defined(KEYO_ARM64)
static inline int32x4_t dot16_i8_i8_neon(int8x16_t a, int8x16_t b) {
  int16x8_t p0 = vmull_s8(vget_low_s8(a), vget_low_s8(b));
  int16x8_t p1 = vmull_s8(vget_high_s8(a), vget_high_s8(b));
  return vaddq_s32(vpaddlq_s16(p0), vpaddlq_s16(p1));
}

template <int NT>
static void dot_q8_0_q8_0_neon_tile(const uint8_t *w_row, const BlockQ8_0 *const x_ptrs[NT], size_t cols, float out[NT]) {
  const size_t nb = cols / 32;
  float32x4_t acc[NT];
  for (int t = 0; t < NT; ++t) acc[t] = vdupq_n_f32(0.0f);
  for (size_t b = 0; b < nb; ++b) {
    const uint8_t *blk = w_row + b * 34;
    const float dw = read_f16(blk);
    const int8_t *qw = reinterpret_cast<const int8_t *>(blk + 2);
    const int8x16_t w0 = vld1q_s8(qw);
    const int8x16_t w1 = vld1q_s8(qw + 16);
    for (int t = 0; t < NT; ++t) {
      const int8_t *qx = x_ptrs[t][b].qs;
      int32x4_t s = vaddq_s32(dot16_i8_i8_neon(w0, vld1q_s8(qx)), dot16_i8_i8_neon(w1, vld1q_s8(qx + 16)));
      acc[t] = vfmaq_f32(acc[t], vdupq_n_f32(dw * x_ptrs[t][b].d), vcvtq_f32_s32(s));
    }
  }
  for (int t = 0; t < NT; ++t) out[t] = vaddvq_f32(acc[t]);
}

template <int NT>
static void dot_q4_0_q8_0_neon_tile(const uint8_t *w_row, const BlockQ8_0 *const x_ptrs[NT], size_t cols, float out[NT]) {
  const size_t nb = cols / 32;
  const uint8x16_t m4 = vdupq_n_u8(0x0F);
  const int8x16_t v8 = vdupq_n_s8(8);
  float32x4_t acc[NT];
  for (int t = 0; t < NT; ++t) acc[t] = vdupq_n_f32(0.0f);
  for (size_t b = 0; b < nb; ++b) {
    const uint8_t *blk = w_row + b * 18;
    const float dw = read_f16(blk);
    const uint8x16_t qs = vld1q_u8(blk + 2);
    const int8x16_t w0 = vsubq_s8(vreinterpretq_s8_u8(vandq_u8(qs, m4)), v8);
    const int8x16_t w1 = vsubq_s8(vreinterpretq_s8_u8(vshrq_n_u8(qs, 4)), v8);
    for (int t = 0; t < NT; ++t) {
      const int8_t *qx = x_ptrs[t][b].qs;
      int32x4_t s = vaddq_s32(dot16_i8_i8_neon(w0, vld1q_s8(qx)), dot16_i8_i8_neon(w1, vld1q_s8(qx + 16)));
      acc[t] = vfmaq_f32(acc[t], vdupq_n_f32(dw * x_ptrs[t][b].d), vcvtq_f32_s32(s));
    }
  }
  for (int t = 0; t < NT; ++t) out[t] = vaddvq_f32(acc[t]);
}

template <int NT>
static void dot_q5_0_q8_0_neon_tile(const uint8_t *w_row, const BlockQ8_0 *const x_ptrs[NT], size_t cols, float out[NT]) {
  const size_t nb = cols / 32;
  const uint8x16_t m4 = vdupq_n_u8(0x0F);
  const int8x16_t v16 = vdupq_n_s8(16);
  const uint8x16_t v16u = vdupq_n_u8(16);
  const uint8_t bit_mask_arr[16] = {1, 2, 4, 8, 16, 32, 64, 128, 1, 2, 4, 8, 16, 32, 64, 128};
  const uint8x16_t bit_mask = vld1q_u8(bit_mask_arr);
  float32x4_t acc[NT];
  for (int t = 0; t < NT; ++t) acc[t] = vdupq_n_f32(0.0f);
  for (size_t b = 0; b < nb; ++b) {
    const uint8_t *blk = w_row + b * 22;
    const float dw = read_f16(blk);
    const uint8_t qh0 = blk[2], qh1 = blk[3], qh2 = blk[4], qh3 = blk[5];
    const uint8x16_t qh_lo_b = vcombine_u8(vdup_n_u8(qh0), vdup_n_u8(qh1));
    const uint8x16_t qh_hi_b = vcombine_u8(vdup_n_u8(qh2), vdup_n_u8(qh3));
    const uint8x16_t hb0 = vandq_u8(vceqq_u8(vandq_u8(qh_lo_b, bit_mask), bit_mask), v16u);
    const uint8x16_t hb1 = vandq_u8(vceqq_u8(vandq_u8(qh_hi_b, bit_mask), bit_mask), v16u);
    const uint8x16_t qs = vld1q_u8(blk + 6);
    const int8x16_t w0 = vsubq_s8(vreinterpretq_s8_u8(vorrq_u8(vandq_u8(qs, m4), hb0)), v16);
    const int8x16_t w1 = vsubq_s8(vreinterpretq_s8_u8(vorrq_u8(vshrq_n_u8(qs, 4), hb1)), v16);
    for (int t = 0; t < NT; ++t) {
      const int8_t *qx = x_ptrs[t][b].qs;
      int32x4_t s = vaddq_s32(dot16_i8_i8_neon(w0, vld1q_s8(qx)), dot16_i8_i8_neon(w1, vld1q_s8(qx + 16)));
      acc[t] = vfmaq_f32(acc[t], vdupq_n_f32(dw * x_ptrs[t][b].d), vcvtq_f32_s32(s));
    }
  }
  for (int t = 0; t < NT; ++t) out[t] = vaddvq_f32(acc[t]);
}

template <int NT>
static void dot_q4_K_q8_K_neon_tile(const uint8_t *w_row, const BlockQ8_K *const x_ptrs[NT], size_t cols, float out[NT]) {
  const size_t nb = cols / 256;
  const uint8x16_t m4 = vdupq_n_u8(0x0F);
  float32x4_t acc[NT];
  float min_sum[NT];
  for (int t = 0; t < NT; ++t) { acc[t] = vdupq_n_f32(0.0f); min_sum[t] = 0.0f; }

  for (size_t b = 0; b < nb; ++b) {
    const uint8_t *blk = w_row + b * 144;
    const float d = read_f16(blk);
    const float dmin = read_f16(blk + 2);
    const uint8_t *scales = blk + 4;
    const uint8_t *qs = blk + 16;

    int32x4_t sumi[NT];
    int32_t sum_mins[NT];
    for (int t = 0; t < NT; ++t) { sumi[t] = vdupq_n_s32(0); sum_mins[t] = 0; }

    for (int j = 0; j < 4; ++j) {
      uint8_t sc1, m1, sc2, m2;
      if (2 * j < 4) { sc1 = scales[2 * j] & 63; m1 = scales[2 * j + 4] & 63; }
      else { sc1 = (scales[2 * j + 4] & 0xF) | ((scales[2 * j - 4] >> 6) << 4); m1 = (scales[2 * j + 4] >> 4) | ((scales[2 * j] >> 6) << 4); }
      if (2 * j + 1 < 4) { sc2 = scales[2 * j + 1] & 63; m2 = scales[2 * j + 5] & 63; }
      else { sc2 = (scales[2 * j + 5] & 0xF) | ((scales[2 * j - 3] >> 6) << 4); m2 = (scales[2 * j + 5] >> 4) | ((scales[2 * j + 1] >> 6) << 4); }

      const uint8x16_t qb0 = vld1q_u8(qs + j * 32);
      const uint8x16_t qb1 = vld1q_u8(qs + j * 32 + 16);
      const int8x16_t qlo0 = vreinterpretq_s8_u8(vandq_u8(qb0, m4));
      const int8x16_t qlo1 = vreinterpretq_s8_u8(vandq_u8(qb1, m4));
      const int8x16_t qhi0 = vreinterpretq_s8_u8(vshrq_n_u8(qb0, 4));
      const int8x16_t qhi1 = vreinterpretq_s8_u8(vshrq_n_u8(qb1, 4));
      const int32x4_t vsc1 = vdupq_n_s32(int32_t(sc1));
      const int32x4_t vsc2 = vdupq_n_s32(int32_t(sc2));

      for (int t = 0; t < NT; ++t) {
        const BlockQ8_K &xb = x_ptrs[t][b];
        sum_mins[t] += int32_t(m1) * (int32_t(xb.bsums[4 * j]) + int32_t(xb.bsums[4 * j + 1]));
        sum_mins[t] += int32_t(m2) * (int32_t(xb.bsums[4 * j + 2]) + int32_t(xb.bsums[4 * j + 3]));
        const int8_t *xq = xb.qs + j * 64;
        int32x4_t p1 = vaddq_s32(dot16_i8_i8_neon(qlo0, vld1q_s8(xq)), dot16_i8_i8_neon(qlo1, vld1q_s8(xq + 16)));
        int32x4_t p2 = vaddq_s32(dot16_i8_i8_neon(qhi0, vld1q_s8(xq + 32)), dot16_i8_i8_neon(qhi1, vld1q_s8(xq + 48)));
        sumi[t] = vmlaq_s32(sumi[t], p1, vsc1);
        sumi[t] = vmlaq_s32(sumi[t], p2, vsc2);
      }
    }
    for (int t = 0; t < NT; ++t) {
      const float xd = x_ptrs[t][b].d;
      acc[t] = vfmaq_f32(acc[t], vdupq_n_f32(xd * d), vcvtq_f32_s32(sumi[t]));
      min_sum[t] += (xd * dmin) * float(sum_mins[t]);
    }
  }
  for (int t = 0; t < NT; ++t) out[t] = vaddvq_f32(acc[t]) - min_sum[t];
}

template <int NT>
static void dot_q5_K_q8_K_neon_tile(const uint8_t *w_row, const BlockQ8_K *const x_ptrs[NT], size_t cols, float out[NT]) {
  const size_t nb = cols / 256;
  const uint8x16_t m4 = vdupq_n_u8(0x0F);
  const uint8x16_t v16 = vdupq_n_u8(16);
  float32x4_t acc[NT];
  float min_sum[NT];
  for (int t = 0; t < NT; ++t) { acc[t] = vdupq_n_f32(0.0f); min_sum[t] = 0.0f; }

  for (size_t b = 0; b < nb; ++b) {
    const uint8_t *blk = w_row + b * 176;
    const float d = read_f16(blk);
    const float dmin = read_f16(blk + 2);
    const uint8_t *scales = blk + 4;
    const uint8x16_t qh0 = vld1q_u8(blk + 16);
    const uint8x16_t qh1 = vld1q_u8(blk + 32);
    const uint8_t *ql = blk + 48;

    int32x4_t sumi[NT];
    int32_t sum_mins[NT];
    for (int t = 0; t < NT; ++t) { sumi[t] = vdupq_n_s32(0); sum_mins[t] = 0; }

    uint8_t u1 = 1, u2 = 2;
    for (int j = 0; j < 4; ++j) {
      uint8_t sc1, m1, sc2, m2;
      if (2 * j < 4) { sc1 = scales[2 * j] & 63; m1 = scales[2 * j + 4] & 63; }
      else { sc1 = (scales[2 * j + 4] & 0xF) | ((scales[2 * j - 4] >> 6) << 4); m1 = (scales[2 * j + 4] >> 4) | ((scales[2 * j] >> 6) << 4); }
      if (2 * j + 1 < 4) { sc2 = scales[2 * j + 1] & 63; m2 = scales[2 * j + 5] & 63; }
      else { sc2 = (scales[2 * j + 5] & 0xF) | ((scales[2 * j - 3] >> 6) << 4); m2 = (scales[2 * j + 5] >> 4) | ((scales[2 * j + 1] >> 6) << 4); }

      const uint8x16_t qb0 = vld1q_u8(ql + j * 32);
      const uint8x16_t qb1 = vld1q_u8(ql + j * 32 + 16);
      const uint8x16_t vu1 = vdupq_n_u8(u1);
      const uint8x16_t vu2 = vdupq_n_u8(u2);
      const int8x16_t qlo0 = vreinterpretq_s8_u8(vorrq_u8(vandq_u8(qb0, m4), vandq_u8(vceqq_u8(vandq_u8(qh0, vu1), vu1), v16)));
      const int8x16_t qlo1 = vreinterpretq_s8_u8(vorrq_u8(vandq_u8(qb1, m4), vandq_u8(vceqq_u8(vandq_u8(qh1, vu1), vu1), v16)));
      const int8x16_t qhi0 = vreinterpretq_s8_u8(vorrq_u8(vshrq_n_u8(qb0, 4), vandq_u8(vceqq_u8(vandq_u8(qh0, vu2), vu2), v16)));
      const int8x16_t qhi1 = vreinterpretq_s8_u8(vorrq_u8(vshrq_n_u8(qb1, 4), vandq_u8(vceqq_u8(vandq_u8(qh1, vu2), vu2), v16)));
      const int32x4_t vsc1 = vdupq_n_s32(int32_t(sc1));
      const int32x4_t vsc2 = vdupq_n_s32(int32_t(sc2));

      for (int t = 0; t < NT; ++t) {
        const BlockQ8_K &xb = x_ptrs[t][b];
        sum_mins[t] += int32_t(m1) * (int32_t(xb.bsums[4 * j]) + int32_t(xb.bsums[4 * j + 1]));
        sum_mins[t] += int32_t(m2) * (int32_t(xb.bsums[4 * j + 2]) + int32_t(xb.bsums[4 * j + 3]));
        const int8_t *xq = xb.qs + j * 64;
        int32x4_t p1 = vaddq_s32(dot16_i8_i8_neon(qlo0, vld1q_s8(xq)), dot16_i8_i8_neon(qlo1, vld1q_s8(xq + 16)));
        int32x4_t p2 = vaddq_s32(dot16_i8_i8_neon(qhi0, vld1q_s8(xq + 32)), dot16_i8_i8_neon(qhi1, vld1q_s8(xq + 48)));
        sumi[t] = vmlaq_s32(sumi[t], p1, vsc1);
        sumi[t] = vmlaq_s32(sumi[t], p2, vsc2);
      }
      u1 <<= 2;
      u2 <<= 2;
    }
    for (int t = 0; t < NT; ++t) {
      const float xd = x_ptrs[t][b].d;
      acc[t] = vfmaq_f32(acc[t], vdupq_n_f32(xd * d), vcvtq_f32_s32(sumi[t]));
      min_sum[t] += (xd * dmin) * float(sum_mins[t]);
    }
  }
  for (int t = 0; t < NT; ++t) out[t] = vaddvq_f32(acc[t]) - min_sum[t];
}

template <int NT>
static void dot_q6_K_q8_K_neon_tile(const uint8_t *w_row, const BlockQ8_K *const x_ptrs[NT], size_t cols, float out[NT]) {
  const size_t nb = cols / 256;
  const uint8x16_t m4 = vdupq_n_u8(0x0F);
  const uint8x16_t m2 = vdupq_n_u8(0x30);
  float32x4_t acc[NT];
  float bias_sum[NT];
  for (int t = 0; t < NT; ++t) { acc[t] = vdupq_n_f32(0.0f); bias_sum[t] = 0.0f; }

  for (size_t b = 0; b < nb; ++b) {
    const uint8_t *blk = w_row + b * 210;
    const uint8_t *ql = blk;
    const uint8_t *qh = blk + 128;
    const int8_t *sc = reinterpret_cast<const int8_t *>(blk + 192);
    const float d = read_f16(blk + 208);

    int32x4_t sumi[NT];
    int32_t bias_i[NT];
    for (int t = 0; t < NT; ++t) { sumi[t] = vdupq_n_s32(0); bias_i[t] = 0; }

    for (int half128 = 0; half128 < 2; ++half128) {
      const size_t xoff = size_t(half128) * 128;
      const int boff = half128 * 8;
      for (int t = 0; t < NT; ++t) {
        const BlockQ8_K &xb = x_ptrs[t][b];
        for (int k = 0; k < 8; ++k) bias_i[t] += int32_t(sc[k]) * int32_t(xb.bsums[boff + k]);
      }
      // Process l=0..15 (is=0 -> sc[0,2,4,6]) and l=16..31 (is=1 -> sc[1,3,5,7])
      for (int is = 0; is < 2; ++is) {
        const uint8x16_t ql0 = vld1q_u8(ql + is * 16);
        const uint8x16_t ql1 = vld1q_u8(ql + 32 + is * 16);
        const uint8x16_t qhv = vld1q_u8(qh + is * 16);

        const int8x16_t q1 = vreinterpretq_s8_u8(vorrq_u8(vandq_u8(ql0, m4), vandq_u8(vshlq_n_u8(qhv, 4), m2)));
        const int8x16_t q2 = vreinterpretq_s8_u8(vorrq_u8(vandq_u8(ql1, m4), vandq_u8(vshlq_n_u8(qhv, 2), m2)));
        const int8x16_t q3 = vreinterpretq_s8_u8(vorrq_u8(vshrq_n_u8(ql0, 4), vandq_u8(qhv, m2)));
        const int8x16_t q4 = vreinterpretq_s8_u8(vorrq_u8(vshrq_n_u8(ql1, 4), vandq_u8(vshrq_n_u8(qhv, 2), m2)));

        const int32x4_t vs0 = vdupq_n_s32(int32_t(sc[is + 0]));
        const int32x4_t vs2 = vdupq_n_s32(int32_t(sc[is + 2]));
        const int32x4_t vs4 = vdupq_n_s32(int32_t(sc[is + 4]));
        const int32x4_t vs6 = vdupq_n_s32(int32_t(sc[is + 6]));

        for (int t = 0; t < NT; ++t) {
          const int8_t *xq = x_ptrs[t][b].qs + xoff + is * 16;
          sumi[t] = vmlaq_s32(sumi[t], dot16_i8_i8_neon(q1, vld1q_s8(xq)), vs0);
          sumi[t] = vmlaq_s32(sumi[t], dot16_i8_i8_neon(q2, vld1q_s8(xq + 32)), vs2);
          sumi[t] = vmlaq_s32(sumi[t], dot16_i8_i8_neon(q3, vld1q_s8(xq + 64)), vs4);
          sumi[t] = vmlaq_s32(sumi[t], dot16_i8_i8_neon(q4, vld1q_s8(xq + 96)), vs6);
        }
      }
      ql += 64;
      qh += 32;
      sc += 8;
    }
    for (int t = 0; t < NT; ++t) {
      const float scale = d * x_ptrs[t][b].d;
      acc[t] = vfmaq_f32(acc[t], vdupq_n_f32(scale), vcvtq_f32_s32(sumi[t]));
      bias_sum[t] += scale * float(32 * bias_i[t]);
    }
  }
  for (int t = 0; t < NT; ++t) out[t] = vaddvq_f32(acc[t]) - bias_sum[t];
}

template <int NT>
static void dot_f32_neon_tile(const float *w_row, const float *const x_ptrs[NT], size_t cols, float out[NT]) {
  float32x4_t acc[NT];
  for (int t = 0; t < NT; ++t) acc[t] = vdupq_n_f32(0.0f);
  size_t c = 0;
  for (; c + 4 <= cols; c += 4) {
    float32x4_t wv = vld1q_f32(w_row + c);
    for (int t = 0; t < NT; ++t) {
      acc[t] = vfmaq_f32(acc[t], wv, vld1q_f32(x_ptrs[t] + c));
    }
  }
  for (int t = 0; t < NT; ++t) {
    float s = vaddvq_f32(acc[t]);
    for (size_t k = c; k < cols; ++k) s += w_row[k] * x_ptrs[t][k];
    out[t] = s;
  }
}

template <int NT>
static void dot_iq4_nl_q8_0_neon_tile(const uint8_t *w_row, const BlockQ8_0 *const x_ptrs[NT], size_t cols, float out[NT]) {
  const size_t nb = cols / 32;
  const int8x16_t lut = vld1q_s8(KVALUES_IQ4NL);
  const uint8x16_t m4 = vdupq_n_u8(0x0F);
  float32x4_t acc[NT];
  for (int t = 0; t < NT; ++t) acc[t] = vdupq_n_f32(0.0f);
  for (size_t b = 0; b < nb; ++b) {
    const uint8_t *blk = w_row + b * 18;
    const float dw = read_f16(blk);
    const uint8x16_t qs = vld1q_u8(blk + 2);
    const int8x16_t w0 = vqtbl1q_s8(lut, vandq_u8(qs, m4));
    const int8x16_t w1 = vqtbl1q_s8(lut, vshrq_n_u8(qs, 4));
    for (int t = 0; t < NT; ++t) {
      const int8_t *qx = x_ptrs[t][b].qs;
      int32x4_t s = vaddq_s32(dot16_i8_i8_neon(w0, vld1q_s8(qx)), dot16_i8_i8_neon(w1, vld1q_s8(qx + 16)));
      acc[t] = vfmaq_f32(acc[t], vdupq_n_f32(dw * x_ptrs[t][b].d), vcvtq_f32_s32(s));
    }
  }
  for (int t = 0; t < NT; ++t) out[t] = vaddvq_f32(acc[t]);
}

template <int NT>
static void dot_iq4_xs_q8_K_neon_tile(const uint8_t *w_row, const BlockQ8_K *const x_ptrs[NT], size_t cols, float out[NT]) {
  const size_t nb = cols / 256;
  const int8x16_t lut = vld1q_s8(KVALUES_IQ4NL);
  const uint8x16_t m4 = vdupq_n_u8(0x0F);
  float32x4_t acc[NT];
  for (int t = 0; t < NT; ++t) acc[t] = vdupq_n_f32(0.0f);
  for (size_t b = 0; b < nb; ++b) {
    const uint8_t *blk = w_row + b * 136;
    const float d = read_f16(blk);
    const uint16_t scales_h = read_u16(blk + 2);
    const uint8_t *scales_l = blk + 4;
    const uint8_t *qs = blk + 8;
    int32x4_t sumi[NT];
    for (int t = 0; t < NT; ++t) sumi[t] = vdupq_n_s32(0);
    for (int ib = 0; ib < 8; ++ib) {
      const int32_t ls = int32_t(((scales_l[ib >> 1] >> (4 * (ib & 1))) & 0x0F) | (((scales_h >> (2 * ib)) & 3) << 4)) - 32;
      const int32x4_t vls = vdupq_n_s32(ls);
      const uint8x16_t q = vld1q_u8(qs + ib * 16);
      const int8x16_t w0 = vqtbl1q_s8(lut, vandq_u8(q, m4));
      const int8x16_t w1 = vqtbl1q_s8(lut, vshrq_n_u8(q, 4));
      for (int t = 0; t < NT; ++t) {
        const int8_t *qx = x_ptrs[t][b].qs + ib * 32;
        int32x4_t s = vaddq_s32(dot16_i8_i8_neon(w0, vld1q_s8(qx)), dot16_i8_i8_neon(w1, vld1q_s8(qx + 16)));
        sumi[t] = vmlaq_s32(sumi[t], s, vls);
      }
    }
    for (int t = 0; t < NT; ++t) {
      acc[t] = vfmaq_f32(acc[t], vdupq_n_f32(d * x_ptrs[t][b].d), vcvtq_f32_s32(sumi[t]));
    }
  }
  for (int t = 0; t < NT; ++t) out[t] = vaddvq_f32(acc[t]);
}

template <int NT>
static void dot_q2_K_q8_K_neon_tile(const uint8_t *w_row, const BlockQ8_K *const x_ptrs[NT], size_t cols, float out[NT]) {
  const size_t nb = cols / 256;
  const uint8x16_t m2 = vdupq_n_u8(3);
  float32x4_t acc[NT];
  float min_sum[NT];
  for (int t = 0; t < NT; ++t) { acc[t] = vdupq_n_f32(0.0f); min_sum[t] = 0.0f; }
  for (size_t b = 0; b < nb; ++b) {
    const uint8_t *blk = w_row + b * 84;
    const uint8_t *scales = blk;
    const uint8_t *qs = blk + 16;
    const float d = read_f16(blk + 80);
    const float dmin = read_f16(blk + 82);
    int32x4_t sumi[NT];
    int32_t sum_mins[NT];
    for (int t = 0; t < NT; ++t) {
      sumi[t] = vdupq_n_s32(0);
      int32_t sm = 0;
      const BlockQ8_K &xb = x_ptrs[t][b];
      for (int k = 0; k < 16; ++k) sm += int32_t(scales[k] >> 4) * int32_t(xb.bsums[k]);
      sum_mins[t] = sm;
    }
    int is = 0;
    for (int half128 = 0; half128 < 2; ++half128) {
      const uint8x16_t qb0 = vld1q_u8(qs + half128 * 32);
      const uint8x16_t qb1 = vld1q_u8(qs + half128 * 32 + 16);
      for (int j = 0; j < 4; ++j) {
        const int8x16_t shift_v = vdupq_n_s8(int8_t(-j * 2));
        const int8x16_t q0 = vreinterpretq_s8_u8(vandq_u8(vshlq_u8(qb0, shift_v), m2));
        const int8x16_t q1 = vreinterpretq_s8_u8(vandq_u8(vshlq_u8(qb1, shift_v), m2));
        const int32x4_t vs0 = vdupq_n_s32(int32_t(scales[is] & 15));
        const int32x4_t vs1 = vdupq_n_s32(int32_t(scales[is + 1] & 15));
        const size_t xoff = size_t(half128) * 128 + size_t(j) * 32;
        for (int t = 0; t < NT; ++t) {
          const int8_t *xq = x_ptrs[t][b].qs + xoff;
          sumi[t] = vmlaq_s32(sumi[t], dot16_i8_i8_neon(q0, vld1q_s8(xq)), vs0);
          sumi[t] = vmlaq_s32(sumi[t], dot16_i8_i8_neon(q1, vld1q_s8(xq + 16)), vs1);
        }
        is += 2;
      }
    }
    for (int t = 0; t < NT; ++t) {
      const float xd = x_ptrs[t][b].d;
      acc[t] = vfmaq_f32(acc[t], vdupq_n_f32(xd * d), vcvtq_f32_s32(sumi[t]));
      min_sum[t] += (xd * dmin) * float(sum_mins[t]);
    }
  }
  for (int t = 0; t < NT; ++t) out[t] = vaddvq_f32(acc[t]) - min_sum[t];
}

template <int NT>
static void dot_q3_K_q8_K_neon_tile(const uint8_t *w_row, const BlockQ8_K *const x_ptrs[NT], size_t cols, float out[NT]) {
  const size_t nb = cols / 256;
  const uint8x16_t m2 = vdupq_n_u8(3);
  const uint8x16_t v4 = vdupq_n_u8(4);
  const uint8x16_t zero = vdupq_n_u8(0);
  float32x4_t acc[NT];
  for (int t = 0; t < NT; ++t) acc[t] = vdupq_n_f32(0.0f);
  for (size_t b = 0; b < nb; ++b) {
    const uint8_t *blk = w_row + b * 110;
    const uint8x16_t hm0 = vld1q_u8(blk);
    const uint8x16_t hm1 = vld1q_u8(blk + 16);
    const uint8_t *qs = blk + 32;
    uint32_t aux[4];
    std::memcpy(aux, blk + 96, 12);
    const uint32_t tmp = aux[2];
    const uint32_t kmask1 = 0x03030303u, kmask2 = 0x0f0f0f0fu;
    const uint32_t a0 = aux[0], a1 = aux[1];
    aux[0] = (a0 & kmask2) | (((tmp >> 0) & kmask1) << 4);
    aux[1] = (a1 & kmask2) | (((tmp >> 2) & kmask1) << 4);
    aux[2] = ((a0 >> 4) & kmask2) | (((tmp >> 4) & kmask1) << 4);
    aux[3] = ((a1 >> 4) & kmask2) | (((tmp >> 6) & kmask1) << 4);
    const uint8_t *raw_sc = reinterpret_cast<const uint8_t *>(aux);
    const float d = read_f16(blk + 108);

    int32x4_t sumi[NT];
    for (int t = 0; t < NT; ++t) sumi[t] = vdupq_n_s32(0);
    int is = 0;
    uint8_t m = 1;
    for (int half128 = 0; half128 < 2; ++half128) {
      const uint8x16_t qb0 = vld1q_u8(qs + half128 * 32);
      const uint8x16_t qb1 = vld1q_u8(qs + half128 * 32 + 16);
      for (int j = 0; j < 4; ++j) {
        const int8x16_t shift_v = vdupq_n_s8(int8_t(-j * 2));
        const uint8x16_t vm = vdupq_n_u8(m);
        const uint8x16_t q0u = vandq_u8(vshlq_u8(qb0, shift_v), m2);
        const uint8x16_t q1u = vandq_u8(vshlq_u8(qb1, shift_v), m2);
        const int8x16_t w0 = vsubq_s8(vreinterpretq_s8_u8(q0u), vreinterpretq_s8_u8(vandq_u8(vceqq_u8(vandq_u8(hm0, vm), zero), v4)));
        const int8x16_t w1 = vsubq_s8(vreinterpretq_s8_u8(q1u), vreinterpretq_s8_u8(vandq_u8(vceqq_u8(vandq_u8(hm1, vm), zero), v4)));
        const int32x4_t vs0 = vdupq_n_s32(int32_t(raw_sc[is]) - 32);
        const int32x4_t vs1 = vdupq_n_s32(int32_t(raw_sc[is + 1]) - 32);
        const size_t xoff = size_t(half128) * 128 + size_t(j) * 32;
        for (int t = 0; t < NT; ++t) {
          const int8_t *xq = x_ptrs[t][b].qs + xoff;
          sumi[t] = vmlaq_s32(sumi[t], dot16_i8_i8_neon(w0, vld1q_s8(xq)), vs0);
          sumi[t] = vmlaq_s32(sumi[t], dot16_i8_i8_neon(w1, vld1q_s8(xq + 16)), vs1);
        }
        is += 2;
        m <<= 1;
      }
    }
    for (int t = 0; t < NT; ++t) {
      acc[t] = vfmaq_f32(acc[t], vdupq_n_f32(d * x_ptrs[t][b].d), vcvtq_f32_s32(sumi[t]));
    }
  }
  for (int t = 0; t < NT; ++t) out[t] = vaddvq_f32(acc[t]);
}
#endif

static inline int32_t dot32_i8_i8_scalar(const int8_t *a, const int8_t *b) {
  int32_t s = 0;
  for (int j = 0; j < 32; ++j) s += int32_t(a[j]) * int32_t(b[j]);
  return s;
}

static inline int32_t dot32_u8_i8_scalar(const uint8_t *u, const int8_t *s) {
  int32_t sum = 0;
  for (int j = 0; j < 32; ++j) sum += int32_t(u[j]) * int32_t(s[j]);
  return sum;
}

// ---------- Quantized Row Dot Products ----------
static inline void get_scale_min_k4(int j, const uint8_t *q, uint8_t &d, uint8_t &m) {
  if (j < 4) {
    d = q[j] & 63;
    m = q[j + 4] & 63;
  } else {
    d = (q[j + 4] & 0xF) | ((q[j - 4] >> 6) << 4);
    m = (q[j + 4] >> 4) | ((q[j] >> 6) << 4);
  }
}

static float vec_dot_q8_0_q8_0_scalar(const uint8_t *w_row, const BlockQ8_0 *x_blocks, size_t cols) {
  const size_t nb = cols / 32;
  float sumf = 0.0f;
  for (size_t b = 0; b < nb; ++b) {
    const uint8_t *blk = w_row + b * 34;
    const float dw = read_f16(blk);
    const int8_t *qw = reinterpret_cast<const int8_t *>(blk + 2);
    sumf += (dw * x_blocks[b].d) * float(dot32_i8_i8_scalar(qw, x_blocks[b].qs));
  }
  return sumf;
}

static float vec_dot_q4_0_q8_0_scalar(const uint8_t *w_row, const BlockQ8_0 *x_blocks, size_t cols) {
  const size_t nb = cols / 32;
  float sumf = 0.0f;
  alignas(32) int8_t qw[32];
  for (size_t b = 0; b < nb; ++b) {
    const uint8_t *blk = w_row + b * 18;
    const float dw = read_f16(blk);
    const uint8_t *qs = blk + 2;
    for (int j = 0; j < 16; ++j) {
      qw[j] = int8_t((qs[j] & 0x0F) - 8);
      qw[j + 16] = int8_t((qs[j] >> 4) - 8);
    }
    sumf += (dw * x_blocks[b].d) * float(dot32_i8_i8_scalar(qw, x_blocks[b].qs));
  }
  return sumf;
}

static float vec_dot_q4_K_q8_K_scalar(const uint8_t *w_row, const BlockQ8_K *x_blocks, size_t cols) {
  const size_t nb = cols / 256;
  float sumf = 0.0f;
  alignas(32) uint8_t qlo[32];
  alignas(32) uint8_t qhi[32];
  for (size_t b = 0; b < nb; ++b) {
    const uint8_t *blk = w_row + b * 144;
    const float d = read_f16(blk);
    const float dmin = read_f16(blk + 2);
    const uint8_t *scales = blk + 4;
    const uint8_t *qs = blk + 16;
    const BlockQ8_K &xb = x_blocks[b];

    int32_t sum_mins = 0;
    int32_t sum_vals = 0;
    for (int j = 0; j < 4; ++j) {
      uint8_t sc1, m1, sc2, m2;
      get_scale_min_k4(2 * j, scales, sc1, m1);
      get_scale_min_k4(2 * j + 1, scales, sc2, m2);

      sum_mins += int32_t(m1) * (int32_t(xb.bsums[4 * j]) + int32_t(xb.bsums[4 * j + 1]));
      sum_mins += int32_t(m2) * (int32_t(xb.bsums[4 * j + 2]) + int32_t(xb.bsums[4 * j + 3]));

      const uint8_t *qsrc = qs + j * 32;
      for (int l = 0; l < 32; ++l) {
        qlo[l] = qsrc[l] & 0x0F;
        qhi[l] = qsrc[l] >> 4;
      }
      int32_t s1 = dot32_u8_i8_scalar(qlo, xb.qs + j * 64);
      int32_t s2 = dot32_u8_i8_scalar(qhi, xb.qs + j * 64 + 32);
      sum_vals += int32_t(sc1) * s1 + int32_t(sc2) * s2;
    }
    sumf += xb.d * (d * float(sum_vals) - dmin * float(sum_mins));
  }
  return sumf;
}

static float vec_dot_q5_K_q8_K_scalar(const uint8_t *w_row, const BlockQ8_K *x_blocks, size_t cols) {
  const size_t nb = cols / 256;
  float sumf = 0.0f;
  alignas(32) uint8_t qlo[32];
  alignas(32) uint8_t qhi[32];
  for (size_t b = 0; b < nb; ++b) {
    const uint8_t *blk = w_row + b * 176;
    const float d = read_f16(blk);
    const float dmin = read_f16(blk + 2);
    const uint8_t *scales = blk + 4;
    const uint8_t *qh = blk + 16;
    const uint8_t *ql = blk + 48;
    const BlockQ8_K &xb = x_blocks[b];

    int32_t sum_mins = 0;
    int32_t sum_vals = 0;
    uint8_t u1 = 1, u2 = 2;
    for (int j = 0; j < 4; ++j) {
      uint8_t sc1, m1, sc2, m2;
      get_scale_min_k4(2 * j, scales, sc1, m1);
      get_scale_min_k4(2 * j + 1, scales, sc2, m2);

      sum_mins += int32_t(m1) * (int32_t(xb.bsums[4 * j]) + int32_t(xb.bsums[4 * j + 1]));
      sum_mins += int32_t(m2) * (int32_t(xb.bsums[4 * j + 2]) + int32_t(xb.bsums[4 * j + 3]));

      const uint8_t *qsrc = ql + j * 32;
      for (int l = 0; l < 32; ++l) {
        qlo[l] = (qsrc[l] & 0x0F) + ((qh[l] & u1) ? 16 : 0);
        qhi[l] = (qsrc[l] >> 4) + ((qh[l] & u2) ? 16 : 0);
      }
      int32_t s1 = dot32_u8_i8_scalar(qlo, xb.qs + j * 64);
      int32_t s2 = dot32_u8_i8_scalar(qhi, xb.qs + j * 64 + 32);
      sum_vals += int32_t(sc1) * s1 + int32_t(sc2) * s2;
      u1 <<= 2;
      u2 <<= 2;
    }
    sumf += xb.d * (d * float(sum_vals) - dmin * float(sum_mins));
  }
  return sumf;
}

static float vec_dot_q6_K_q8_K_scalar(const uint8_t *w_row, const BlockQ8_K *x_blocks, size_t cols) {
  const size_t nb = cols / 256;
  float sumf = 0.0f;
  for (size_t b = 0; b < nb; ++b) {
    const uint8_t *blk = w_row + b * 210;
    const uint8_t *ql = blk;
    const uint8_t *qh = blk + 128;
    const int8_t *sc = reinterpret_cast<const int8_t *>(blk + 192);
    const float d = read_f16(blk + 208);
    const BlockQ8_K &xb = x_blocks[b];
    const int8_t *xq = xb.qs;

    int32_t sum_blk = 0;
    for (int half128 = 0; half128 < 2; ++half128) {
      int32_t s[8] = {0, 0, 0, 0, 0, 0, 0, 0};
      for (int l = 0; l < 32; ++l) {
        const int is = l >> 4;
        const uint8_t h = qh[l];
        const int32_t q1 = int32_t((ql[l] & 0x0F) | (((h >> 0) & 3) << 4)) - 32;
        const int32_t q2 = int32_t((ql[l + 32] & 0x0F) | (((h >> 2) & 3) << 4)) - 32;
        const int32_t q3 = int32_t((ql[l] >> 4) | (((h >> 4) & 3) << 4)) - 32;
        const int32_t q4 = int32_t((ql[l + 32] >> 4) | (((h >> 6) & 3) << 4)) - 32;
        s[is + 0] += q1 * int32_t(xq[l]);
        s[is + 2] += q2 * int32_t(xq[l + 32]);
        s[is + 4] += q3 * int32_t(xq[l + 64]);
        s[is + 6] += q4 * int32_t(xq[l + 96]);
      }
      for (int k = 0; k < 8; ++k) sum_blk += int32_t(sc[k]) * s[k];
      ql += 64;
      qh += 32;
      sc += 8;
      xq += 128;
    }
    sumf += (d * xb.d) * float(sum_blk);
  }
  return sumf;
}

static float vec_dot_q5_0_q8_0_scalar(const uint8_t *w_row, const BlockQ8_0 *x_blocks, size_t cols) {
  const size_t nb = cols / 32;
  float sumf = 0.0f;
  alignas(32) int8_t qw[32];
  for (size_t b = 0; b < nb; ++b) {
    const uint8_t *blk = w_row + b * 22;
    const float dw = read_f16(blk);
    uint32_t qh = 0;
    std::memcpy(&qh, blk + 2, 4);
    const uint8_t *qs = blk + 6;
    for (int j = 0; j < 16; ++j) {
      const int lo = (qs[j] & 0x0F) | (((qh >> j) << 4) & 16);
      const int hi = (qs[j] >> 4) | ((qh >> (j + 12)) & 16);
      qw[j] = int8_t(lo - 16);
      qw[j + 16] = int8_t(hi - 16);
    }
    sumf += (dw * x_blocks[b].d) * float(dot32_i8_i8_scalar(qw, x_blocks[b].qs));
  }
  return sumf;
}

static float vec_dot_iq4_nl_q8_0_scalar(const uint8_t *w_row, const BlockQ8_0 *x_blocks, size_t cols) {
  const size_t nb = cols / 32;
  float sumf = 0.0f;
  int8_t qw[32];
  for (size_t b = 0; b < nb; ++b) {
    const uint8_t *blk = w_row + b * 18;
    const float dw = read_f16(blk);
    const uint8_t *qs = blk + 2;
    for (int j = 0; j < 16; ++j) {
      qw[j] = KVALUES_IQ4NL[qs[j] & 0x0F];
      qw[j + 16] = KVALUES_IQ4NL[qs[j] >> 4];
    }
    sumf += (dw * x_blocks[b].d) * float(dot32_i8_i8_scalar(qw, x_blocks[b].qs));
  }
  return sumf;
}

static float vec_dot_iq4_xs_q8_K_scalar(const uint8_t *w_row, const BlockQ8_K *x_blocks, size_t cols) {
  const size_t nb = cols / 256;
  float sumf = 0.0f;
  int8_t qw[32];
  for (size_t b = 0; b < nb; ++b) {
    const uint8_t *blk = w_row + b * 136;
    const float d = read_f16(blk);
    const uint16_t scales_h = read_u16(blk + 2);
    const uint8_t *scales_l = blk + 4;
    const uint8_t *qs = blk + 8;
    const BlockQ8_K &xb = x_blocks[b];
    int32_t sum_blk = 0;
    for (int ib = 0; ib < 8; ++ib) {
      const int32_t ls = int32_t(((scales_l[ib >> 1] >> (4 * (ib & 1))) & 0x0F) | (((scales_h >> (2 * ib)) & 3) << 4)) - 32;
      const uint8_t *q = qs + ib * 16;
      for (int j = 0; j < 16; ++j) {
        qw[j] = KVALUES_IQ4NL[q[j] & 0x0F];
        qw[j + 16] = KVALUES_IQ4NL[q[j] >> 4];
      }
      sum_blk += ls * dot32_i8_i8_scalar(qw, xb.qs + ib * 32);
    }
    sumf += (d * xb.d) * float(sum_blk);
  }
  return sumf;
}

static float vec_dot_q2_K_q8_K_scalar(const uint8_t *w_row, const BlockQ8_K *x_blocks, size_t cols) {
  const size_t nb = cols / 256;
  float sumf = 0.0f;
  for (size_t b = 0; b < nb; ++b) {
    const uint8_t *blk = w_row + b * 84;
    const uint8_t *scales = blk;
    const uint8_t *qs = blk + 16;
    const float d = read_f16(blk + 80);
    const float dmin = read_f16(blk + 82);
    const BlockQ8_K &xb = x_blocks[b];
    int32_t sum_mins = 0;
    for (int k = 0; k < 16; ++k) sum_mins += int32_t(scales[k] >> 4) * int32_t(xb.bsums[k]);
    int32_t sum_vals = 0;
    int is = 0;
    for (int half128 = 0; half128 < 2; ++half128) {
      const uint8_t *q = qs + half128 * 32;
      for (int j = 0; j < 4; ++j) {
        const int shift = j * 2;
        const int8_t *xq = xb.qs + half128 * 128 + j * 32;
        int32_t s0 = 0, s1 = 0;
        for (int l = 0; l < 16; ++l) {
          s0 += int32_t((q[l] >> shift) & 3) * int32_t(xq[l]);
          s1 += int32_t((q[l + 16] >> shift) & 3) * int32_t(xq[l + 16]);
        }
        sum_vals += int32_t(scales[is] & 15) * s0 + int32_t(scales[is + 1] & 15) * s1;
        is += 2;
      }
    }
    sumf += xb.d * (d * float(sum_vals) - dmin * float(sum_mins));
  }
  return sumf;
}

static float vec_dot_q3_K_q8_K_scalar(const uint8_t *w_row, const BlockQ8_K *x_blocks, size_t cols) {
  const size_t nb = cols / 256;
  float sumf = 0.0f;
  for (size_t b = 0; b < nb; ++b) {
    const uint8_t *blk = w_row + b * 110;
    const uint8_t *hm = blk;
    const uint8_t *qs = blk + 32;
    uint32_t aux[4];
    std::memcpy(aux, blk + 96, 12);
    const uint32_t tmp = aux[2];
    const uint32_t kmask1 = 0x03030303u, kmask2 = 0x0f0f0f0fu;
    const uint32_t a0 = aux[0], a1 = aux[1];
    aux[0] = (a0 & kmask2) | (((tmp >> 0) & kmask1) << 4);
    aux[1] = (a1 & kmask2) | (((tmp >> 2) & kmask1) << 4);
    aux[2] = ((a0 >> 4) & kmask2) | (((tmp >> 4) & kmask1) << 4);
    aux[3] = ((a1 >> 4) & kmask2) | (((tmp >> 6) & kmask1) << 4);
    const uint8_t *raw_sc = reinterpret_cast<const uint8_t *>(aux);
    const float d = read_f16(blk + 108);
    const BlockQ8_K &xb = x_blocks[b];
    int32_t sum_blk = 0;
    int is = 0;
    uint8_t m = 1;
    for (int half128 = 0; half128 < 2; ++half128) {
      const uint8_t *q = qs + half128 * 32;
      for (int j = 0; j < 4; ++j) {
        const int shift = j * 2;
        const int8_t *xq = xb.qs + half128 * 128 + j * 32;
        int32_t s0 = 0, s1 = 0;
        for (int l = 0; l < 16; ++l) {
          const int32_t q0 = int32_t((q[l] >> shift) & 3) - ((hm[l] & m) ? 0 : 4);
          const int32_t q1 = int32_t((q[l + 16] >> shift) & 3) - ((hm[l + 16] & m) ? 0 : 4);
          s0 += q0 * int32_t(xq[l]);
          s1 += q1 * int32_t(xq[l + 16]);
        }
        sum_blk += (int32_t(raw_sc[is]) - 32) * s0 + (int32_t(raw_sc[is + 1]) - 32) * s1;
        is += 2;
        m <<= 1;
      }
    }
    sumf += (d * xb.d) * float(sum_blk);
  }
  return sumf;
}

static bool gguf_type_layout(int type_id, size_t &block_size, size_t &type_size) {
  switch (type_id) {
    case 0:  block_size = 1;   type_size = 4;   return true; // F32
    case 1:  block_size = 1;   type_size = 2;   return true; // F16
    case 2:  block_size = 32;  type_size = 18;  return true; // Q4_0
    case 6:  block_size = 32;  type_size = 22;  return true; // Q5_0
    case 8:  block_size = 32;  type_size = 34;  return true; // Q8_0
    case 10: block_size = 256; type_size = 84;  return true; // Q2_K
    case 11: block_size = 256; type_size = 110; return true; // Q3_K
    case 12: block_size = 256; type_size = 144; return true; // Q4_K
    case 13: block_size = 256; type_size = 176; return true; // Q5_K
    case 14: block_size = 256; type_size = 210; return true; // Q6_K
    case 20: block_size = 32;  type_size = 18;  return true; // IQ4_NL
    case 23: block_size = 256; type_size = 136; return true; // IQ4_XS
    case 30: block_size = 1;   type_size = 2;   return true; // BF16
    default: return false;
  }
}

static void run_matmul_quant(
    const uint8_t *weights,
    size_t rows,
    size_t cols,
    int type_id,
    const float *inputs,
    size_t batch_size,
    float *outputs) {
  size_t block_size = 0, type_size = 0;
  gguf_type_layout(type_id, block_size, type_size);
  const size_t row_bytes = (cols / block_size) * type_size;
  const bool avx2 = has_avx2();
  const bool neon = has_neon();

  // Pre-quantize activation vectors once for all rows using thread-local scratch buffers
  thread_local std::vector<BlockQ8_0> q8_0_in;
  thread_local std::vector<BlockQ8_K> q8_K_in;
  const size_t nb32 = cols / 32;
  const size_t nb256 = cols / 256;
  if (type_id == 2 || type_id == 6 || type_id == 8 || type_id == 20) {
    q8_0_in.resize(batch_size * nb32);
    for (size_t b = 0; b < batch_size; ++b) {
      quantize_row_q8_0(inputs + b * cols, q8_0_in.data() + b * nb32, cols);
    }
  } else if (type_id == 10 || type_id == 11 || type_id == 12 || type_id == 13 || type_id == 14 || type_id == 23) {
    q8_K_in.resize(batch_size * nb256);
    for (size_t b = 0; b < batch_size; ++b) {
      quantize_row_q8_K(inputs + b * cols, q8_K_in.data() + b * nb256, cols);
    }
  }

  const BlockQ8_0 *q8_0_ptr = q8_0_in.data();
  const BlockQ8_K *q8_K_ptr = q8_K_in.data();

  auto worker = [&](size_t r0, size_t r1) {
#if defined(KEYO_X86_64)
    if (avx2 && (type_id == 0 || type_id == 2 || type_id == 6 || type_id == 8 || type_id == 10 || type_id == 11 || type_id == 12 || type_id == 13 || type_id == 14 || type_id == 20 || type_id == 23)) {
      // Weight-reusing 4-token tiled prefill + fast 1-token decode path
      for (size_t b = 0; b < batch_size; ) {
        if (b + 4 <= batch_size) {
          if (type_id == 0) {
            const float *xp[4] = { inputs + b * cols, inputs + (b + 1) * cols, inputs + (b + 2) * cols, inputs + (b + 3) * cols };
            for (size_t r = r0; r < r1; ++r) {
              float out4[4];
              dot_f32_avx2_tile<4>(reinterpret_cast<const float *>(weights + r * row_bytes), xp, cols, out4);
              outputs[b * rows + r] = out4[0]; outputs[(b + 1) * rows + r] = out4[1];
              outputs[(b + 2) * rows + r] = out4[2]; outputs[(b + 3) * rows + r] = out4[3];
            }
          } else if (type_id == 8 || type_id == 2 || type_id == 6 || type_id == 20) {
            const BlockQ8_0 *xp[4] = { q8_0_ptr + b * nb32, q8_0_ptr + (b + 1) * nb32, q8_0_ptr + (b + 2) * nb32, q8_0_ptr + (b + 3) * nb32 };
            for (size_t r = r0; r < r1; ++r) {
              const uint8_t *w_row = weights + r * row_bytes;
              float out4[4];
              if (type_id == 8) dot_q8_0_q8_0_avx2_tile<4>(w_row, xp, cols, out4);
              else if (type_id == 2) dot_q4_0_q8_0_avx2_tile<4>(w_row, xp, cols, out4);
              else if (type_id == 6) dot_q5_0_q8_0_avx2_tile<4>(w_row, xp, cols, out4);
              else dot_iq4_nl_q8_0_avx2_tile<4>(w_row, xp, cols, out4);
              outputs[b * rows + r] = out4[0]; outputs[(b + 1) * rows + r] = out4[1];
              outputs[(b + 2) * rows + r] = out4[2]; outputs[(b + 3) * rows + r] = out4[3];
            }
          } else {
            const BlockQ8_K *xp[4] = { q8_K_ptr + b * nb256, q8_K_ptr + (b + 1) * nb256, q8_K_ptr + (b + 2) * nb256, q8_K_ptr + (b + 3) * nb256 };
            for (size_t r = r0; r < r1; ++r) {
              const uint8_t *w_row = weights + r * row_bytes;
              float out4[4];
              if (type_id == 10) dot_q2_K_q8_K_avx2_tile<4>(w_row, xp, cols, out4);
              else if (type_id == 11) dot_q3_K_q8_K_avx2_tile<4>(w_row, xp, cols, out4);
              else if (type_id == 12) dot_q4_K_q8_K_avx2_tile<4>(w_row, xp, cols, out4);
              else if (type_id == 13) dot_q5_K_q8_K_avx2_tile<4>(w_row, xp, cols, out4);
              else if (type_id == 14) dot_q6_K_q8_K_avx2_tile<4>(w_row, xp, cols, out4);
              else dot_iq4_xs_q8_K_avx2_tile<4>(w_row, xp, cols, out4);
              outputs[b * rows + r] = out4[0]; outputs[(b + 1) * rows + r] = out4[1];
              outputs[(b + 2) * rows + r] = out4[2]; outputs[(b + 3) * rows + r] = out4[3];
            }
          }
          b += 4;
        } else {
          if (type_id == 0) {
            const float *xp[1] = { inputs + b * cols };
            for (size_t r = r0; r < r1; ++r) {
              float out1[1];
              dot_f32_avx2_tile<1>(reinterpret_cast<const float *>(weights + r * row_bytes), xp, cols, out1);
              outputs[b * rows + r] = out1[0];
            }
          } else if (type_id == 8 || type_id == 2 || type_id == 6 || type_id == 20) {
            const BlockQ8_0 *xp[1] = { q8_0_ptr + b * nb32 };
            for (size_t r = r0; r < r1; ++r) {
              const uint8_t *w_row = weights + r * row_bytes;
              float out1[1];
              if (type_id == 8) dot_q8_0_q8_0_avx2_tile<1>(w_row, xp, cols, out1);
              else if (type_id == 2) dot_q4_0_q8_0_avx2_tile<1>(w_row, xp, cols, out1);
              else if (type_id == 6) dot_q5_0_q8_0_avx2_tile<1>(w_row, xp, cols, out1);
              else dot_iq4_nl_q8_0_avx2_tile<1>(w_row, xp, cols, out1);
              outputs[b * rows + r] = out1[0];
            }
          } else {
            const BlockQ8_K *xp[1] = { q8_K_ptr + b * nb256 };
            for (size_t r = r0; r < r1; ++r) {
              const uint8_t *w_row = weights + r * row_bytes;
              float out1[1];
              if (type_id == 10) dot_q2_K_q8_K_avx2_tile<1>(w_row, xp, cols, out1);
              else if (type_id == 11) dot_q3_K_q8_K_avx2_tile<1>(w_row, xp, cols, out1);
              else if (type_id == 12) dot_q4_K_q8_K_avx2_tile<1>(w_row, xp, cols, out1);
              else if (type_id == 13) dot_q5_K_q8_K_avx2_tile<1>(w_row, xp, cols, out1);
              else if (type_id == 14) dot_q6_K_q8_K_avx2_tile<1>(w_row, xp, cols, out1);
              else dot_iq4_xs_q8_K_avx2_tile<1>(w_row, xp, cols, out1);
              outputs[b * rows + r] = out1[0];
            }
          }
          b += 1;
        }
      }
      return;
    }
#elif defined(KEYO_ARM64)
    if (neon && (type_id == 0 || type_id == 2 || type_id == 6 || type_id == 8 || type_id == 10 || type_id == 11 || type_id == 12 || type_id == 13 || type_id == 14 || type_id == 20 || type_id == 23)) {
      for (size_t b = 0; b < batch_size; ) {
        if (b + 4 <= batch_size) {
          if (type_id == 0) {
            const float *xp[4] = { inputs + b * cols, inputs + (b + 1) * cols, inputs + (b + 2) * cols, inputs + (b + 3) * cols };
            for (size_t r = r0; r < r1; ++r) {
              float out4[4];
              dot_f32_neon_tile<4>(reinterpret_cast<const float *>(weights + r * row_bytes), xp, cols, out4);
              outputs[b * rows + r] = out4[0]; outputs[(b + 1) * rows + r] = out4[1];
              outputs[(b + 2) * rows + r] = out4[2]; outputs[(b + 3) * rows + r] = out4[3];
            }
          } else if (type_id == 8 || type_id == 2 || type_id == 6 || type_id == 20) {
            const BlockQ8_0 *xp[4] = { q8_0_ptr + b * nb32, q8_0_ptr + (b + 1) * nb32, q8_0_ptr + (b + 2) * nb32, q8_0_ptr + (b + 3) * nb32 };
            for (size_t r = r0; r < r1; ++r) {
              const uint8_t *w_row = weights + r * row_bytes;
              float out4[4];
              if (type_id == 8) dot_q8_0_q8_0_neon_tile<4>(w_row, xp, cols, out4);
              else if (type_id == 2) dot_q4_0_q8_0_neon_tile<4>(w_row, xp, cols, out4);
              else if (type_id == 6) dot_q5_0_q8_0_neon_tile<4>(w_row, xp, cols, out4);
              else dot_iq4_nl_q8_0_neon_tile<4>(w_row, xp, cols, out4);
              outputs[b * rows + r] = out4[0]; outputs[(b + 1) * rows + r] = out4[1];
              outputs[(b + 2) * rows + r] = out4[2]; outputs[(b + 3) * rows + r] = out4[3];
            }
          } else {
            const BlockQ8_K *xp[4] = { q8_K_ptr + b * nb256, q8_K_ptr + (b + 1) * nb256, q8_K_ptr + (b + 2) * nb256, q8_K_ptr + (b + 3) * nb256 };
            for (size_t r = r0; r < r1; ++r) {
              const uint8_t *w_row = weights + r * row_bytes;
              float out4[4];
              if (type_id == 10) dot_q2_K_q8_K_neon_tile<4>(w_row, xp, cols, out4);
              else if (type_id == 11) dot_q3_K_q8_K_neon_tile<4>(w_row, xp, cols, out4);
              else if (type_id == 12) dot_q4_K_q8_K_neon_tile<4>(w_row, xp, cols, out4);
              else if (type_id == 13) dot_q5_K_q8_K_neon_tile<4>(w_row, xp, cols, out4);
              else if (type_id == 14) dot_q6_K_q8_K_neon_tile<4>(w_row, xp, cols, out4);
              else dot_iq4_xs_q8_K_neon_tile<4>(w_row, xp, cols, out4);
              outputs[b * rows + r] = out4[0]; outputs[(b + 1) * rows + r] = out4[1];
              outputs[(b + 2) * rows + r] = out4[2]; outputs[(b + 3) * rows + r] = out4[3];
            }
          }
          b += 4;
        } else {
          if (type_id == 0) {
            const float *xp[1] = { inputs + b * cols };
            for (size_t r = r0; r < r1; ++r) {
              float out1[1];
              dot_f32_neon_tile<1>(reinterpret_cast<const float *>(weights + r * row_bytes), xp, cols, out1);
              outputs[b * rows + r] = out1[0];
            }
          } else if (type_id == 8 || type_id == 2 || type_id == 6 || type_id == 20) {
            const BlockQ8_0 *xp[1] = { q8_0_ptr + b * nb32 };
            for (size_t r = r0; r < r1; ++r) {
              const uint8_t *w_row = weights + r * row_bytes;
              float out1[1];
              if (type_id == 8) dot_q8_0_q8_0_neon_tile<1>(w_row, xp, cols, out1);
              else if (type_id == 2) dot_q4_0_q8_0_neon_tile<1>(w_row, xp, cols, out1);
              else if (type_id == 6) dot_q5_0_q8_0_neon_tile<1>(w_row, xp, cols, out1);
              else dot_iq4_nl_q8_0_neon_tile<1>(w_row, xp, cols, out1);
              outputs[b * rows + r] = out1[0];
            }
          } else {
            const BlockQ8_K *xp[1] = { q8_K_ptr + b * nb256 };
            for (size_t r = r0; r < r1; ++r) {
              const uint8_t *w_row = weights + r * row_bytes;
              float out1[1];
              if (type_id == 10) dot_q2_K_q8_K_neon_tile<1>(w_row, xp, cols, out1);
              else if (type_id == 11) dot_q3_K_q8_K_neon_tile<1>(w_row, xp, cols, out1);
              else if (type_id == 12) dot_q4_K_q8_K_neon_tile<1>(w_row, xp, cols, out1);
              else if (type_id == 13) dot_q5_K_q8_K_neon_tile<1>(w_row, xp, cols, out1);
              else if (type_id == 14) dot_q6_K_q8_K_neon_tile<1>(w_row, xp, cols, out1);
              else dot_iq4_xs_q8_K_neon_tile<1>(w_row, xp, cols, out1);
              outputs[b * rows + r] = out1[0];
            }
          }
          b += 1;
        }
      }
      return;
    }
#endif
    (void)avx2;
    (void)neon;
    for (size_t r = r0; r < r1; ++r) {
      const uint8_t *w_row = weights + r * row_bytes;
      for (size_t b = 0; b < batch_size; ++b) {
        float val = 0.0f;
        if (type_id == 0) {
          const float *in = inputs + b * cols;
          double sum = 0.0;
          for (size_t c = 0; c < cols; ++c) sum += double(read_f32(w_row + c * 4)) * double(in[c]);
          val = float(sum);
        } else if (type_id == 1) {
          const float *in = inputs + b * cols;
          double sum = 0.0;
          for (size_t c = 0; c < cols; ++c) sum += double(read_f16(w_row + c * 2)) * double(in[c]);
          val = float(sum);
        } else if (type_id == 30) {
          const float *in = inputs + b * cols;
          double sum = 0.0;
          for (size_t c = 0; c < cols; ++c) sum += double(read_bf16(w_row + c * 2)) * double(in[c]);
          val = float(sum);
        } else if (type_id == 2) {
          val = vec_dot_q4_0_q8_0_scalar(w_row, q8_0_ptr + b * nb32, cols);
        } else if (type_id == 6) {
          val = vec_dot_q5_0_q8_0_scalar(w_row, q8_0_ptr + b * nb32, cols);
        } else if (type_id == 8) {
          val = vec_dot_q8_0_q8_0_scalar(w_row, q8_0_ptr + b * nb32, cols);
        } else if (type_id == 10) {
          val = vec_dot_q2_K_q8_K_scalar(w_row, q8_K_ptr + b * nb256, cols);
        } else if (type_id == 11) {
          val = vec_dot_q3_K_q8_K_scalar(w_row, q8_K_ptr + b * nb256, cols);
        } else if (type_id == 12) {
          val = vec_dot_q4_K_q8_K_scalar(w_row, q8_K_ptr + b * nb256, cols);
        } else if (type_id == 13) {
          val = vec_dot_q5_K_q8_K_scalar(w_row, q8_K_ptr + b * nb256, cols);
        } else if (type_id == 14) {
          val = vec_dot_q6_K_q8_K_scalar(w_row, q8_K_ptr + b * nb256, cols);
        } else if (type_id == 20) {
          val = vec_dot_iq4_nl_q8_0_scalar(w_row, q8_0_ptr + b * nb32, cols);
        } else if (type_id == 23) {
          val = vec_dot_iq4_xs_q8_K_scalar(w_row, q8_K_ptr + b * nb256, cols);
        }
        outputs[b * rows + r] = val;
      }
    }
  };

  if (rows >= 32 && cols >= 128 && rows * cols * batch_size >= 262144) {
    pool().parallel_for(rows, worker);
  } else {
    worker(0, rows);
  }
}

// ---------- Memory-Mapped File Registry ----------
struct MmapRegion {
  void *base = nullptr;
  size_t size = 0;
#if defined(_WIN32)
  HANDLE hMap = nullptr;
  HANDLE hFile = INVALID_HANDLE_VALUE;
#endif
};

static std::mutex g_mmap_mu;
static uint64_t g_next_mmap_id = 1;
static std::unordered_map<uint64_t, MmapRegion> g_mmaps;

static napi_value fail(napi_env env, const char *msg = "Invalid native matrix block or vector.") {
  napi_throw_type_error(env, nullptr, msg);
  return nullptr;
}

// ---------- Existing Exact Scalar Block Multiply (safetensors parity) ----------
static napi_value multiply(napi_env env, napi_callback_info info) {
  napi_value args[4], buffer;
  size_t argc = 4, count, cols, offset;
  void *weights, *input;
  napi_typedarray_type wt, vt;
  double rowNumber;
  char dtype[8]{}; size_t length;
  if (napi_get_cb_info(env, info, &argc, args, nullptr, nullptr) != napi_ok || argc != 4 ||
      napi_get_typedarray_info(env, args[0], &wt, &count, &weights, &buffer, &offset) != napi_ok ||
      napi_get_typedarray_info(env, args[1], &vt, &cols, &input, &buffer, &offset) != napi_ok ||
      napi_get_value_double(env, args[2], &rowNumber) != napi_ok ||
      napi_get_value_string_utf8(env, args[3], dtype, sizeof(dtype), &length) != napi_ok)
    return fail(env);
  const bool f32 = std::strcmp(dtype, "F32") == 0;
  const bool f16 = std::strcmp(dtype, "F16") == 0;
  const bool bf16 = std::strcmp(dtype, "BF16") == 0;
  if (length != (bf16 ? 4 : 3) || (!f32 && !f16 && !bf16) || vt != napi_float32_array ||
      wt != (f32 ? napi_float32_array : napi_uint16_array) ||
      !std::isfinite(rowNumber) || rowNumber < 1 || rowNumber > 131072 ||
      std::floor(rowNumber) != rowNumber || cols < 1 || cols > 65536 ||
      count != size_t(rowNumber) * cols || count * (f32 ? 4 : 2) > 262144)
    return fail(env);
  const size_t rows = size_t(rowNumber);
  float *output;
  if (napi_create_arraybuffer(env, rows * sizeof(float),
      reinterpret_cast<void **>(&output), &buffer) != napi_ok) return fail(env);
  const auto vector = static_cast<const float *>(input);
  for (size_t row = 0; row < rows; ++row) {
    double sum = 0;
    for (size_t col = 0; col < cols; ++col) {
      const size_t i = row * cols + col;
      float weight;
      if (f32) weight = static_cast<const float *>(weights)[i];
      else if (f16) weight = half_table[static_cast<const unsigned short *>(weights)[i]];
      else {
        unsigned bits = unsigned(static_cast<const unsigned short *>(weights)[i]) << 16;
        std::memcpy(&weight, &bits, sizeof(weight));
      }
      sum += double(weight) * double(vector[col]);
    }
    output[row] = float(sum);
  }
  napi_value result;
  if (napi_create_typedarray(env, napi_float32_array, rows, buffer, 0, &result) != napi_ok)
    return fail(env);
  return result;
}

// ---------- Phase 2 N-API Exports ----------
static napi_value openMmap(napi_env env, napi_callback_info info) {
  napi_value args[1];
  size_t argc = 1, path_len = 0;
  if (napi_get_cb_info(env, info, &argc, args, nullptr, nullptr) != napi_ok || argc != 1)
    return fail(env, "openMmap requires a filename string.");
  if (napi_get_value_string_utf8(env, args[0], nullptr, 0, &path_len) != napi_ok || path_len == 0 || path_len > 4096)
    return fail(env, "Invalid mmap filename.");
  std::string filename(path_len, '\0');
  if (napi_get_value_string_utf8(env, args[0], filename.data(), path_len + 1, &path_len) != napi_ok)
    return fail(env, "Failed to read mmap filename.");

#if defined(_WIN32)
  int wlen = MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, filename.c_str(), int(filename.size()), nullptr, 0);
  if (wlen <= 0) return fail(env, "Invalid UTF-8 mmap filename.");
  std::wstring wpath(size_t(wlen), L'\0');
  MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, filename.c_str(), int(filename.size()), wpath.data(), wlen);

  DWORD attrs = GetFileAttributesW(wpath.c_str());
  if (attrs == INVALID_FILE_ATTRIBUTES || (attrs & FILE_ATTRIBUTE_DIRECTORY) || (attrs & FILE_ATTRIBUTE_REPARSE_POINT)) {
    return fail(env, "Not a regular file for mmap.");
  }
  HANDLE hFile = CreateFileW(wpath.c_str(), GENERIC_READ, FILE_SHARE_READ, nullptr, OPEN_EXISTING,
                             FILE_ATTRIBUTE_NORMAL | FILE_FLAG_RANDOM_ACCESS, nullptr);
  if (hFile == INVALID_HANDLE_VALUE) return fail(env, "Failed to open file for mmap.");
  LARGE_INTEGER liSize{};
  if (!GetFileSizeEx(hFile, &liSize) || liSize.QuadPart <= 0) {
    CloseHandle(hFile);
    return fail(env, "Not a regular non-empty file for mmap.");
  }
  size_t size = size_t(liSize.QuadPart);
  HANDLE hMap = CreateFileMappingW(hFile, nullptr, PAGE_READONLY, 0, 0, nullptr);
  if (!hMap) {
    CloseHandle(hFile);
    return fail(env, "CreateFileMapping failed.");
  }
  void *base = MapViewOfFile(hMap, FILE_MAP_READ, 0, 0, 0);
  if (!base) {
    CloseHandle(hMap);
    CloseHandle(hFile);
    return fail(env, "MapViewOfFile failed.");
  }

  uint64_t handle = 0;
  {
    std::lock_guard<std::mutex> lock(g_mmap_mu);
    handle = g_next_mmap_id++;
    g_mmaps[handle] = MmapRegion{base, size, hMap, hFile};
  }
#else
  int flags = O_RDONLY;
#ifdef O_NOFOLLOW
  flags |= O_NOFOLLOW;
#endif
  int fd = ::open(filename.c_str(), flags);
  if (fd < 0) return fail(env, "Failed to open file for mmap.");
  struct stat st{};
  if (::fstat(fd, &st) != 0 || !S_ISREG(st.st_mode) || st.st_size <= 0) {
    ::close(fd);
    return fail(env, "Not a regular non-empty file for mmap.");
  }
  size_t size = size_t(st.st_size);
  void *base = ::mmap(nullptr, size, PROT_READ, MAP_SHARED, fd, 0);
  ::close(fd);
  if (base == MAP_FAILED) return fail(env, "mmap failed.");
  ::madvise(base, size, MADV_WILLNEED);

  uint64_t handle = 0;
  {
    std::lock_guard<std::mutex> lock(g_mmap_mu);
    handle = g_next_mmap_id++;
    g_mmaps[handle] = MmapRegion{base, size};
  }
#endif
  napi_value out;
  napi_create_double(env, double(handle), &out);
  return out;
}

static napi_value closeMmap(napi_env env, napi_callback_info info) {
  napi_value args[1];
  size_t argc = 1;
  double h = 0;
  if (napi_get_cb_info(env, info, &argc, args, nullptr, nullptr) != napi_ok || argc != 1 ||
      napi_get_value_double(env, args[0], &h) != napi_ok)
    return fail(env, "Invalid mmap handle.");
  MmapRegion region{};
  {
    std::lock_guard<std::mutex> lock(g_mmap_mu);
    auto it = g_mmaps.find(uint64_t(h));
    if (it != g_mmaps.end()) {
      region = it->second;
      g_mmaps.erase(it);
    }
  }
#if defined(_WIN32)
  if (region.base) UnmapViewOfFile(region.base);
  if (region.hMap) CloseHandle(region.hMap);
  if (region.hFile != INVALID_HANDLE_VALUE) CloseHandle(region.hFile);
#else
  if (region.base) ::munmap(region.base, region.size);
#endif
  napi_value undef;
  napi_get_undefined(env, &undef);
  return undef;
}

static napi_value matvecQuant(napi_env env, napi_callback_info info) {
  napi_value args[6], buf;
  size_t argc = 6, raw_len = 0, in_len = 0, out_len = 0, off = 0;
  void *raw_ptr = nullptr, *in_ptr = nullptr, *out_ptr = nullptr;
  napi_typedarray_type rt, it, ot;
  double rows_d = 0, cols_d = 0, type_d = 0;
  if (napi_get_cb_info(env, info, &argc, args, nullptr, nullptr) != napi_ok || argc < 5 ||
      napi_get_typedarray_info(env, args[0], &rt, &raw_len, &raw_ptr, &buf, &off) != napi_ok ||
      napi_get_typedarray_info(env, args[1], &it, &in_len, &in_ptr, &buf, &off) != napi_ok ||
      napi_get_value_double(env, args[2], &rows_d) != napi_ok ||
      napi_get_value_double(env, args[3], &cols_d) != napi_ok ||
      napi_get_value_double(env, args[4], &type_d) != napi_ok)
    return fail(env, "Invalid matvecQuant arguments.");

  if (rt != napi_uint8_array || it != napi_float32_array)
    return fail(env, "matvecQuant expects Uint8Array weights and Float32Array input.");
  size_t rows = size_t(rows_d), cols = size_t(cols_d);
  int type_id = int(type_d);
  size_t block_size = 0, type_size = 0;
  if (!gguf_type_layout(type_id, block_size, type_size) || rows < 1 || cols < 1 ||
      in_len != cols || (cols % block_size) != 0)
    return fail(env, "Unsupported quantized type or invalid dimensions.");
  size_t expected_bytes = rows * (cols / block_size) * type_size;
  if (raw_len < expected_bytes) return fail(env, "Raw quantized buffer is too short.");

  napi_value result = nullptr;
  float *out_f32 = nullptr;
  if (argc >= 6) {
    napi_valuetype vtype;
    napi_typeof(env, args[5], &vtype);
    if (vtype != napi_null && vtype != napi_undefined) {
      if (napi_get_typedarray_info(env, args[5], &ot, &out_len, &out_ptr, &buf, &off) != napi_ok ||
          ot != napi_float32_array || out_len < rows)
        return fail(env, "Invalid output Float32Array.");
      out_f32 = static_cast<float *>(out_ptr);
      result = args[5];
    }
  }
  if (!out_f32) {
    napi_value ab;
    if (napi_create_arraybuffer(env, rows * sizeof(float), reinterpret_cast<void **>(&out_f32), &ab) != napi_ok ||
        napi_create_typedarray(env, napi_float32_array, rows, ab, 0, &result) != napi_ok)
      return fail(env, "Failed to allocate output array.");
  }

  run_matmul_quant(static_cast<const uint8_t *>(raw_ptr), rows, cols, type_id,
                   static_cast<const float *>(in_ptr), 1, out_f32);
  return result;
}

static napi_value mmap_matmul_impl(napi_env env, napi_callback_info info, bool batched) {
  napi_value args[8], buf;
  size_t argc = batched ? 8 : 7;
  if (napi_get_cb_info(env, info, &argc, args, nullptr, nullptr) != napi_ok ||
      argc < (batched ? 7u : 6u))
    return fail(env, "Invalid mmap matmul arguments.");

  double handle_d = 0, byte_off_d = 0, rows_d = 0, cols_d = 0, type_d = 0, batch_d = 1;
  napi_typedarray_type it, ot;
  size_t in_len = 0, out_len = 0, off = 0;
  void *in_ptr = nullptr, *out_ptr = nullptr;

  if (napi_get_value_double(env, args[0], &handle_d) != napi_ok ||
      napi_get_value_double(env, args[1], &byte_off_d) != napi_ok ||
      napi_get_value_double(env, args[2], &rows_d) != napi_ok ||
      napi_get_value_double(env, args[3], &cols_d) != napi_ok ||
      napi_get_value_double(env, args[4], &type_d) != napi_ok ||
      napi_get_typedarray_info(env, args[5], &it, &in_len, &in_ptr, &buf, &off) != napi_ok)
    return fail(env, "Invalid mmap matmul arguments.");

  if (batched) {
    if (napi_get_value_double(env, args[6], &batch_d) != napi_ok)
      return fail(env, "Invalid batch size.");
  }

  if (it != napi_float32_array || byte_off_d < 0 || rows_d < 1 || cols_d < 1 || batch_d < 1)
    return fail(env, "Invalid mmap matmul dimensions.");
  size_t byte_offset = size_t(byte_off_d), rows = size_t(rows_d), cols = size_t(cols_d), batch = size_t(batch_d);
  int type_id = int(type_d);
  size_t block_size = 0, type_size = 0;
  if (!gguf_type_layout(type_id, block_size, type_size) || (cols % block_size) != 0 || in_len != batch * cols)
    return fail(env, "Unsupported type or mismatched input vector length.");

  size_t total_bytes = rows * (cols / block_size) * type_size;
  MmapRegion region{};
  {
    std::lock_guard<std::mutex> lock(g_mmap_mu);
    auto it_map = g_mmaps.find(uint64_t(handle_d));
    if (it_map != g_mmaps.end()) region = it_map->second;
  }
  if (!region.base || byte_offset > region.size || total_bytes > region.size - byte_offset)
    return fail(env, "mmap tensor range is out of bounds or closed.");

  size_t out_arg_idx = batched ? 7 : 6;
  size_t out_elems = batch * rows;
  napi_value result = nullptr;
  float *out_f32 = nullptr;
  if (argc > out_arg_idx) {
    napi_valuetype vtype;
    napi_typeof(env, args[out_arg_idx], &vtype);
    if (vtype != napi_null && vtype != napi_undefined) {
      if (napi_get_typedarray_info(env, args[out_arg_idx], &ot, &out_len, &out_ptr, &buf, &off) != napi_ok ||
          ot != napi_float32_array || out_len < out_elems)
        return fail(env, "Invalid output Float32Array.");
      out_f32 = static_cast<float *>(out_ptr);
      result = args[out_arg_idx];
    }
  }
  if (!out_f32) {
    napi_value ab;
    if (napi_create_arraybuffer(env, out_elems * sizeof(float), reinterpret_cast<void **>(&out_f32), &ab) != napi_ok ||
        napi_create_typedarray(env, napi_float32_array, out_elems, ab, 0, &result) != napi_ok)
      return fail(env, "Failed to allocate output array.");
  }

  const uint8_t *w_ptr = static_cast<const uint8_t *>(region.base) + byte_offset;
  run_matmul_quant(w_ptr, rows, cols, type_id, static_cast<const float *>(in_ptr), batch, out_f32);
  return result;
}

static napi_value matvecMmap(napi_env env, napi_callback_info info) {
  return mmap_matmul_impl(env, info, false);
}

static napi_value matmulMmap(napi_env env, napi_callback_info info) {
  return mmap_matmul_impl(env, info, true);
}

static napi_value kernelInfo(napi_env env, napi_callback_info) {
  napi_value obj, simd_val, threads_val, fma_val;
  napi_create_object(env, &obj);
  napi_create_string_utf8(env, active_simd_name(), NAPI_AUTO_LENGTH, &simd_val);
  napi_create_uint32(env, pool().threads(), &threads_val);
  napi_get_boolean(env, has_avx2() || has_neon(), &fma_val);
  napi_set_named_property(env, obj, "simd", simd_val);
  napi_set_named_property(env, obj, "threads", threads_val);
  napi_set_named_property(env, obj, "fma", fma_val);
  return obj;
}

NAPI_MODULE_INIT() {
  auto add_fn = [&](const char *name, napi_callback cb) {
    napi_value fn;
    if (napi_create_function(env, name, NAPI_AUTO_LENGTH, cb, nullptr, &fn) != napi_ok) return false;
    return napi_set_named_property(env, exports, name, fn) == napi_ok;
  };
  if (!add_fn("multiply", multiply) ||
      !add_fn("openMmap", openMmap) ||
      !add_fn("closeMmap", closeMmap) ||
      !add_fn("matvecQuant", matvecQuant) ||
      !add_fn("matvecMmap", matvecMmap) ||
      !add_fn("matmulMmap", matmulMmap) ||
      !add_fn("kernelInfo", kernelInfo))
    return nullptr;
  return exports;
}
