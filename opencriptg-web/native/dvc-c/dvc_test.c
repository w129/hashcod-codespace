/* Pruebas nativas del motor C (gcc -Wall -Wextra -Werror -ffp-contract=off). */
#include <assert.h>
#include <math.h>
#include <stdio.h>
#include "dvc.h"

int main(void) {
    int i;
    double *in = dvc_in(), *out = dvc_out();
    for (i = 0; i < 256; i++) in[i] = (double)i;
    assert(dvc_compute(256, 2.0, 4.0, 0) == DVC_OK);
    assert(out[0] == 1.0 && out[1] == 0.0 && out[2] == 1.0 && out[3] == 0.0); /* n = 0 */
    for (i = 0; i < 256; i++) {
        const double *o = &out[4 * i];
        assert(fabs(sqrt(o[0] * o[0] + o[1] * o[1]) - 1.0) < 1e-15);
        assert(fabs(sqrt(o[2] * o[2] + o[3] * o[3]) - 1.0) < 1e-15);
        assert(fabs(2.0 * o[1] / o[0] - (double)i) < 1e-9); /* recuperación de n */
    }
    assert(out[4 * 2 + 0] == 2.0 / sqrt(8.0));
    assert(dvc_compute(1, 0.0, 4.0, 0) == DVC_ERR_BASIS);
    assert(dvc_compute(DVC_MAX_VALUES + 1, 2.0, 4.0, 0) == DVC_ERR_TOO_MANY);
    in[0] = -1.0; assert(dvc_compute(1, 2.0, 4.0, 0) == DVC_ERR_VALUE);
    in[0] = NAN;  assert(dvc_compute(1, 2.0, 4.0, 0) == DVC_ERR_VALUE);
    in[0] = 137.0;
    assert(dvc_compute(1, 2.0, 4.0, 1) == DVC_OK);
    assert(out[1] != 137.0 / sqrt(4.0 + 137.0 * 137.0)); /* float ≠ double: detectable */
    puts("dvc_test: ok");
    return 0;
}
