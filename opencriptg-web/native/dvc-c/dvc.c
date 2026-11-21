#include "dvc.h"

static double g_in[DVC_MAX_VALUES];
static double g_out[4 * DVC_MAX_VALUES];

double *dvc_in(void) { return g_in; }
double *dvc_out(void) { return g_out; }
int dvc_max(void) { return DVC_MAX_VALUES; }
int dvc_version(void) { return 10000; }

/* __builtin_sqrt → instrucción f64.sqrt de WebAssembly (correctamente redondeada, IEEE-754). */
static int finite_nonneg(double x) { return x == x && x >= 0.0 && x <= 1.7976931348623157e308; }

int dvc_compute(int n, double a, double b, int single) {
    int i;
    if (n < 0 || n > DVC_MAX_VALUES) return DVC_ERR_TOO_MANY;
    if (!(finite_nonneg(a) && finite_nonneg(b) && a > 0.0 && b > 0.0)) return DVC_ERR_BASIS;
    for (i = 0; i < n; i++) {
        double v = g_in[i];
        double *o = &g_out[4 * i];
        if (!finite_nonneg(v)) return DVC_ERR_VALUE;
        if (single) {
            float nf = (float)v, af = (float)a, bf = (float)b;
            float ra = __builtin_sqrtf(af * af + nf * nf);
            float rb = __builtin_sqrtf(bf * bf + nf * nf);
            o[0] = (double)(af / ra); o[1] = (double)(nf / ra);
            o[2] = (double)(bf / rb); o[3] = (double)(nf / rb);
        } else {
            double ra = __builtin_sqrt(a * a + v * v);
            double rb = __builtin_sqrt(b * b + v * v);
            o[0] = a / ra; o[1] = v / ra;
            o[2] = b / rb; o[3] = v / rb;
        }
    }
    return DVC_OK;
}
