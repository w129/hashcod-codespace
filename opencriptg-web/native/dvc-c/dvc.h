/* OpencriptG · DVC — motor en C (compilado a WebAssembly sin libc).
 * û(n) = (a,0,n)/√(a²+n²) · v̂(n) = (0,b,n)/√(b²+n²) · ŵ = (0,0,1)
 * Salida por vector: [u_x, u_z, v_y, v_z]. Compilar SIEMPRE con -ffp-contract=off para que
 * a*a + n*n no se fusione en una FMA (cambiaría el último bit respecto a los demás motores). */
#ifndef OCG_DVC_H
#define OCG_DVC_H

#define DVC_MAX_VALUES 16384

enum { DVC_OK = 0, DVC_ERR_TOO_MANY = -2, DVC_ERR_BASIS = -3, DVC_ERR_VALUE = -4 };

/* Búferes estáticos (sin malloc): entrada de DVC_MAX_VALUES y salida de 4×DVC_MAX_VALUES. */
double *dvc_in(void);
double *dvc_out(void);
int dvc_max(void);
int dvc_version(void);
/* Calcula n vectores desde dvc_in() hacia dvc_out(). single≠0 → precisión simple (float). */
int dvc_compute(int n, double a, double b, int single);

#endif
