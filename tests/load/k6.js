// k6 (https://k6.io): k6 run -e BASE=https://staging.example tests/load/k6.js
// Escalones de carga; los umbrales hacen fallar la ejecución si la plataforma no los cumple.
import http from 'k6/http';
import { check, sleep } from 'k6';

const BASE = __ENV.BASE || 'http://127.0.0.1:8099';
export const options = {
  stages: [{ duration: '30s', target: 20 }, { duration: '1m', target: 50 }, { duration: '30s', target: 100 }, { duration: '20s', target: 0 }],
  thresholds: { http_req_failed: ['rate<0.01'], http_req_duration: ['p(95)<800'] },
};

export default function () {
  for (const path of ['/', '/components/platform-tools.js', '/api/constancia/ledger-head']) {
    const res = http.get(BASE + path, { redirects: 0 });
    check(res, { [path + ' < 500']: (r) => r.status < 500 });
  }
  sleep(1);
}
