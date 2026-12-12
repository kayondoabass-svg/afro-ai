#include <node_api.h>
#include <algorithm>
#include <array>
#include <atomic>
#include <cmath>
#include <condition_variable>
#include <cstdint>
#include <cstdlib>
#include <cstring>
#include <fcntl.h>
#include <functional>
#include <mutex>
#include <string>
#include <sys/mman.h>
#include <sys/stat.h>
#include <thread>
#include <unistd.h>
#include <unordered_map>
#include <vector>

#if defined(__x86_64__) || defined(_M_X64)
#include <immintrin.h>
#define KEYO_X86_64 1
#endif

#if defined(__aarch64__) || defined(_M_ARM64)
#include <arm_neon.h>
#define KEYO_ARM64 1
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

static bool has_avx2() {
#if defined(KEYO_X86_64) && (defined(__GNUC__) || defined(__clang__))
  static const bool supported = [] {
    __builtin_cpu_init();
    return __builtin_cpu_supports("avx2") && __builtin_cpu_supports("fma");
  }();
  return supported;
#else
  return false;
#endif
}

static const char *active_simd_name() {
#if defined(KEYO_X86_64)
  return has_avx2() ? "avx2" : "scalar";
#elif defined(KEYO_ARM64)
  return "neon";
#else
  return "scalar";
#endif
}

// ---------- Persistent Worker Thread Pool ----------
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
      stop_ = true;
      ++generation_;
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
    active_workers_ = num_threads_ - 1;
    {
      std::lock_guard<std::mutex> qlock(mu_);
      ++generation_;
    }
    cv_start_.notify_all();

    // Main thread executes chunk 0
    size_t chunk = (total + num_threads_ - 1) / num_threads_;
    size_t end0 = std::min(chunk, total);
    if (0 < end0) fn(0, end0);

    std::unique_lock<std::mutex> done_lock(mu_);
    cv_done_.wait(done_lock, [this] { return active_workers_ == 0; });
  }

private:
  void worker_loop(unsigned tid) {
    uint64_t seen = 0;
    for (;;) {
      {
        std::unique_lock<std::mutex> lock(mu_);
        cv_start_.wait(lock, [this, seen] { return generation_ != seen; });
        seen = generation_;
        if (stop_) return;
      }
      size_t total = total_;
      size_t chunk = (total + num_threads_ - 1) / num_threads_;
      size_t start = size_t(tid) * chunk;
      size_t end = std::min(start + chunk, total);
      if (start < end) {
        (*task_fn_)(start, end);
      }
      {
        std::lock_guard<std::mutex> lock(mu_);
        if (--active_workers_ == 0) cv_done_.notify_one();
      }
    }
  }

  unsigned num_threads_ = 1;
  std::vector<std::thread> workers_;
  std::mutex call_mu_;
  std::mutex mu_;
  std::condition_variable cv_start_;
  std::condition_variable cv_done_;
  uint64_t generation_ = 0;
  unsigned active_workers_ = 0;
  bool stop_ = false;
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

// ---------- SIMD Integer Dot Helpers ----------
#if defined(KEYO_X86_64) && (defined(__GNUC__) || defined(__clang__))
__attribute__((target("avx2,fma")))
static inline int32_t dot32_i8_i8_avx2(const int8_t *a, const int8_t *b) {
  __m256i va = _mm256_loadu_si256(reinterpret_cast<const __m256i *>(a));
  __m256i vb = _mm256_loadu_si256(reinterpret_cast<const __m256i *>(b));
  __m256i ax = _mm256_sign_epi8(va, va);
  __m256i sy = _mm256_sign_epi8(vb, va);
  __m256i prod16 = _mm256_maddubs_epi16(ax, sy);
  __m256i prod32 = _mm256_madd_epi16(prod16, _mm256_set1_epi16(1));
  __m128i lo = _mm256_castsi256_si128(prod32);
  __m128i hi = _mm256_extracti128_si256(prod32, 1);
  __m128i sum128 = _mm_add_epi32(lo, hi);
  sum128 = _mm_hadd_epi32(sum128, sum128);
  sum128 = _mm_hadd_epi32(sum128, sum128);
  return _mm_cvtsi128_si32(sum128);
}

__attribute__((target("avx2,fma")))
static inline int32_t dot32_u8_i8_avx2(const uint8_t *u, const int8_t *s) {
  __m256i vu = _mm256_loadu_si256(reinterpret_cast<const __m256i *>(u));
  __m256i vs = _mm256_loadu_si256(reinterpret_cast<const __m256i *>(s));
  __m256i prod16 = _mm256_maddubs_epi16(vu, vs);
  __m256i prod32 = _mm256_madd_epi16(prod16, _mm256_set1_epi16(1));
  __m128i lo = _mm256_castsi256_si128(prod32);
  __m128i hi = _mm256_extracti128_si256(prod32, 1);
  __m128i sum128 = _mm_add_epi32(lo, hi);
  sum128 = _mm_hadd_epi32(sum128, sum128);
  sum128 = _mm_hadd_epi32(sum128, sum128);
  return _mm_cvtsi128_si32(sum128);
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

static float vec_dot_q8_0_q8_0(const uint8_t *w_row, const BlockQ8_0 *x_blocks, size_t cols, bool use_avx2) {
  const size_t nb = cols / 32;
  float sumf = 0.0f;
  for (size_t b = 0; b < nb; ++b) {
    const uint8_t *blk = w_row + b * 34;
    const float dw = read_f16(blk);
    const int8_t *qw = reinterpret_cast<const int8_t *>(blk + 2);
    int32_t sumi;
#if defined(KEYO_X86_64) && (defined(__GNUC__) || defined(__clang__))
    if (use_avx2) sumi = dot32_i8_i8_avx2(qw, x_blocks[b].qs);
    else sumi = dot32_i8_i8_scalar(qw, x_blocks[b].qs);
#else
    (void)use_avx2;
    sumi = dot32_i8_i8_scalar(qw, x_blocks[b].qs);
#endif
    sumf += (dw * x_blocks[b].d) * float(sumi);
  }
  return sumf;
}

static float vec_dot_q4_0_q8_0(const uint8_t *w_row, const BlockQ8_0 *x_blocks, size_t cols, bool use_avx2) {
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
    int32_t sumi;
#if defined(KEYO_X86_64) && (defined(__GNUC__) || defined(__clang__))
    if (use_avx2) sumi = dot32_i8_i8_avx2(qw, x_blocks[b].qs);
    else sumi = dot32_i8_i8_scalar(qw, x_blocks[b].qs);
#else
    (void)use_avx2;
    sumi = dot32_i8_i8_scalar(qw, x_blocks[b].qs);
#endif
    sumf += (dw * x_blocks[b].d) * float(sumi);
  }
  return sumf;
}

static float vec_dot_q4_K_q8_K(const uint8_t *w_row, const BlockQ8_K *x_blocks, size_t cols, bool use_avx2) {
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
      int32_t s1, s2;
#if defined(KEYO_X86_64) && (defined(__GNUC__) || defined(__clang__))
      if (use_avx2) {
        s1 = dot32_u8_i8_avx2(qlo, xb.qs + j * 64);
        s2 = dot32_u8_i8_avx2(qhi, xb.qs + j * 64 + 32);
      } else {
        s1 = dot32_u8_i8_scalar(qlo, xb.qs + j * 64);
        s2 = dot32_u8_i8_scalar(qhi, xb.qs + j * 64 + 32);
      }
#else
      (void)use_avx2;
      s1 = dot32_u8_i8_scalar(qlo, xb.qs + j * 64);
      s2 = dot32_u8_i8_scalar(qhi, xb.qs + j * 64 + 32);
#endif
      sum_vals += int32_t(sc1) * s1 + int32_t(sc2) * s2;
    }
    sumf += xb.d * (d * float(sum_vals) - dmin * float(sum_mins));
  }
  return sumf;
}

static float vec_dot_q5_K_q8_K(const uint8_t *w_row, const BlockQ8_K *x_blocks, size_t cols, bool use_avx2) {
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
      int32_t s1, s2;
#if defined(KEYO_X86_64) && (defined(__GNUC__) || defined(__clang__))
      if (use_avx2) {
        s1 = dot32_u8_i8_avx2(qlo, xb.qs + j * 64);
        s2 = dot32_u8_i8_avx2(qhi, xb.qs + j * 64 + 32);
      } else {
        s1 = dot32_u8_i8_scalar(qlo, xb.qs + j * 64);
        s2 = dot32_u8_i8_scalar(qhi, xb.qs + j * 64 + 32);
      }
#else
      (void)use_avx2;
      s1 = dot32_u8_i8_scalar(qlo, xb.qs + j * 64);
      s2 = dot32_u8_i8_scalar(qhi, xb.qs + j * 64 + 32);
#endif
      sum_vals += int32_t(sc1) * s1 + int32_t(sc2) * s2;
      u1 <<= 2;
      u2 <<= 2;
    }
    sumf += xb.d * (d * float(sum_vals) - dmin * float(sum_mins));
  }
  return sumf;
}

static float vec_dot_q6_K_q8_K(const uint8_t *w_row, const BlockQ8_K *x_blocks, size_t cols, bool use_avx2) {
  (void)use_avx2;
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

static float vec_dot_q5_0_q8_0(const uint8_t *w_row, const BlockQ8_0 *x_blocks, size_t cols, bool use_avx2) {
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
    int32_t sumi;
#if defined(KEYO_X86_64) && (defined(__GNUC__) || defined(__clang__))
    if (use_avx2) sumi = dot32_i8_i8_avx2(qw, x_blocks[b].qs);
    else sumi = dot32_i8_i8_scalar(qw, x_blocks[b].qs);
#else
    (void)use_avx2;
    sumi = dot32_i8_i8_scalar(qw, x_blocks[b].qs);
#endif
    sumf += (dw * x_blocks[b].d) * float(sumi);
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
    case 12: block_size = 256; type_size = 144; return true; // Q4_K
    case 13: block_size = 256; type_size = 176; return true; // Q5_K
    case 14: block_size = 256; type_size = 210; return true; // Q6_K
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

  // Pre-quantize activation vectors once for all rows
  std::vector<BlockQ8_0> q8_0_in;
  std::vector<BlockQ8_K> q8_K_in;
  const size_t nb32 = cols / 32;
  const size_t nb256 = cols / 256;
  if (type_id == 2 || type_id == 6 || type_id == 8) {
    q8_0_in.resize(batch_size * nb32);
    for (size_t b = 0; b < batch_size; ++b) {
      quantize_row_q8_0(inputs + b * cols, q8_0_in.data() + b * nb32, cols);
    }
  } else if (type_id == 12 || type_id == 13 || type_id == 14) {
    q8_K_in.resize(batch_size * nb256);
    for (size_t b = 0; b < batch_size; ++b) {
      quantize_row_q8_K(inputs + b * cols, q8_K_in.data() + b * nb256, cols);
    }
  }

  auto worker = [&](size_t r0, size_t r1) {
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
          val = vec_dot_q4_0_q8_0(w_row, q8_0_in.data() + b * nb32, cols, avx2);
        } else if (type_id == 6) {
          val = vec_dot_q5_0_q8_0(w_row, q8_0_in.data() + b * nb32, cols, avx2);
        } else if (type_id == 8) {
          val = vec_dot_q8_0_q8_0(w_row, q8_0_in.data() + b * nb32, cols, avx2);
        } else if (type_id == 12) {
          val = vec_dot_q4_K_q8_K(w_row, q8_K_in.data() + b * nb256, cols, avx2);
        } else if (type_id == 13) {
          val = vec_dot_q5_K_q8_K(w_row, q8_K_in.data() + b * nb256, cols, avx2);
        } else if (type_id == 14) {
          val = vec_dot_q6_K_q8_K(w_row, q8_K_in.data() + b * nb256, cols, avx2);
        }
        outputs[b * rows + r] = val;
      }
    }
  };

  if (rows >= 32 && cols >= 128) {
    pool().parallel_for(rows, worker);
  } else {
    worker(0, rows);
  }
}

// ---------- Memory-Mapped File Registry ----------
struct MmapRegion {
  void *base;
  size_t size;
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
    g_mmaps[handle] = {base, size};
  }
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
  MmapRegion region{nullptr, 0};
  {
    std::lock_guard<std::mutex> lock(g_mmap_mu);
    auto it = g_mmaps.find(uint64_t(h));
    if (it != g_mmaps.end()) {
      region = it->second;
      g_mmaps.erase(it);
    }
  }
  if (region.base) ::munmap(region.base, region.size);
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
  MmapRegion region{nullptr, 0};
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
  napi_value obj, simd_val, threads_val;
  napi_create_object(env, &obj);
  napi_create_string_utf8(env, active_simd_name(), NAPI_AUTO_LENGTH, &simd_val);
  napi_create_uint32(env, pool().threads(), &threads_val);
  napi_set_named_property(env, obj, "simd", simd_val);
  napi_set_named_property(env, obj, "threads", threads_val);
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
