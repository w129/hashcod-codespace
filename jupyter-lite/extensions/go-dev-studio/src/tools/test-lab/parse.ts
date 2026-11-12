// Turns the output of `go test -v` (what the testing package prints) into structured results, the way cmd/test2json does for
// `go test -json`: tests and subtests with their status, duration and output, benchmarks with their measurements.

export type Status = 'run' | 'pass' | 'fail' | 'skip';

export interface TestNode { name: string; status: Status; seconds?: number; output: string[]; children: TestNode[]; }
export interface BenchResult { name: string; n: number; nsPerOp: number; extra: string; }
export interface Report { tests: TestNode[]; benches: BenchResult[]; passed: number; failed: number; skipped: number; final: 'PASS' | 'FAIL' | ''; noTests: boolean; }

const RUN = /^=== RUN\s+(\S+)/;
const RESULT = /^\s*--- (PASS|FAIL|SKIP): (\S+) \(([\d.]+)s\)/;
const BENCH_NAME = /^(Benchmark\S*)/;
const BENCH_STATS = /^\s*(?:(Benchmark\S*)\s+)?(\d+)\s+([\d.]+) ns\/op(.*)$/;
const NOISE = /^=== (PAUSE|CONT|NAME)\b|^goos:|^goarch:|^pkg:|^cpu:/;

export class TestParser {
  private byName = new Map<string, TestNode>();
  private roots: TestNode[] = [];
  private stack: TestNode[] = [];
  private benches: BenchResult[] = [];
  private pendingBench = '';
  private buf = '';
  private final: 'PASS' | 'FAIL' | '' = '';
  private noTests = false;

  /** knownFiles: the package's file names; «value.go:584:» style prefixes the interpreter adds instead of a real file are removed. */
  constructor(private knownFiles: Set<string> = new Set()) {}

  push(chunk: string): void {
    this.buf += chunk;
    let i: number;
    while ((i = this.buf.indexOf('\n')) >= 0) {
      this.line(this.buf.slice(0, i));
      this.buf = this.buf.slice(i + 1);
    }
  }

  end(): Report {
    if (this.buf) { this.line(this.buf); this.buf = ''; }
    const all = [...this.byName.values()];
    const leaves = all.filter(n => !n.children.length);
    return {
      tests: this.roots, benches: this.benches, final: this.final, noTests: this.noTests,
      passed: leaves.filter(n => n.status === 'pass').length, failed: leaves.filter(n => n.status === 'fail').length, skipped: leaves.filter(n => n.status === 'skip').length,
    };
  }

  private node(name: string): TestNode {
    let n = this.byName.get(name);
    if (n) return n;
    n = { name, status: 'run', output: [], children: [] };
    this.byName.set(name, n);
    const slash = name.lastIndexOf('/');
    const parent = slash > 0 ? this.node(name.slice(0, slash)) : null;
    (parent ? parent.children : this.roots).push(n);
    return n;
  }

  private line(raw: string): void {
    const line = raw.replace(/\r$/, '');
    if (NOISE.test(line)) return;
    let m: RegExpExecArray | null;
    if ((m = RUN.exec(line))) { const n = this.node(m[1]); this.stack.push(n); return; }
    if ((m = RESULT.exec(line))) {
      const n = this.node(m[2]);
      n.status = m[1] === 'PASS' ? 'pass' : m[1] === 'FAIL' ? 'fail' : 'skip';
      n.seconds = parseFloat(m[3]);
      this.stack = this.stack.filter(s => s !== n);
      return;
    }
    if ((m = BENCH_STATS.exec(line)) && (m[1] || this.pendingBench)) {
      this.benches.push({ name: m[1] || this.pendingBench, n: parseInt(m[2], 10), nsPerOp: parseFloat(m[3]), extra: m[4].trim() });
      this.pendingBench = '';
      return;
    }
    if ((m = BENCH_NAME.exec(line)) && !line.includes('ns/op')) { this.pendingBench = m[1].trim(); return; }
    if (line === 'PASS' || line === 'FAIL') { this.final = line; return; }
    if (/^ok\s/.test(line) || /^FAIL\s/.test(line)) return;
    if (line.startsWith('testing: warning: no tests to run')) { this.noTests = true; return; }
    const cur = this.stack[this.stack.length - 1];
    const text = line.replace(/^(\s*)([\w.-]+\.go):(\d+): /, (all, sp: string, file: string) => (this.knownFiles.has(file) ? all : sp));
    if (cur) cur.output.push(text.replace(/^ {4}/, ''));
  }
}

/** The -test.run pattern that selects exactly one test or subtest. */
export function runPattern(name: string): string {
  return name.split('/').map(p => '^' + p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$').join('/');
}
