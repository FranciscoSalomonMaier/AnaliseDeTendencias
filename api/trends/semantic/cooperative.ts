// Sequential, bounded CPU batches. No worker threads or changes to arithmetic order.
export class CooperativeBudget {
  private deadline = performance.now() + 8;
  due() {
    return performance.now() >= this.deadline;
  }
  async yield() {
    await new Promise<void>((resolve) => setImmediate(resolve));
    this.deadline = performance.now() + 8;
  }
  async map<T, R>(
    input: readonly T[],
    fn: (item: T, index: number) => R,
  ): Promise<R[]> {
    const output: R[] = [];
    for (let i = 0; i < input.length; i++) {
      if (this.due()) await this.yield();
      output.push(fn(input[i], i));
    }
    return output;
  }
}
export async function cooperativeSort<T>(
  input: readonly T[],
  compare: (a: T, b: T) => number,
  budget = new CooperativeBudget(),
): Promise<T[]> {
  let source = [...input],
    target = new Array<T>(input.length);
  for (let width = 1; width < source.length; width *= 2) {
    for (let start = 0; start < source.length; start += width * 2) {
      let a = start,
        b = Math.min(start + width, source.length);
      const aEnd = b,
        bEnd = Math.min(start + width * 2, source.length);
      for (let i = start; i < bEnd; i++) {
        if (budget.due()) await budget.yield();
        target[i] =
          a < aEnd && (b >= bEnd || compare(source[a], source[b]) <= 0)
            ? source[a++]
            : source[b++];
      }
    }
    [source, target] = [target, source];
  }
  return source;
}
export function* centroidSteps(
  vectors: number[][],
): Generator<void, number[], void> {
  if (!vectors.length) return [];
  const dimensions = vectors[0].length;
  if (!dimensions) throw Error('Invalid embedding dimensions');
  for (const v of vectors) {
    yield;
    if (v.length !== dimensions || v.some((x) => !Number.isFinite(x)))
      throw Error('Invalid embedding dimensions');
  }
  const result: number[] = [];
  for (let i = 0; i < dimensions; i++) {
    yield;
    let sum = 0;
    for (const v of vectors) sum += v[i];
    result.push(sum / vectors.length);
  }
  const norm = Math.sqrt(result.reduce((sum, v) => sum + v ** 2, 0));
  return norm ? result.map((v) => v / norm) : result;
}
export async function cooperativeCentroid(
  vectors: number[][],
  budget = new CooperativeBudget(),
): Promise<number[]> {
  const steps = centroidSteps(vectors);
  let next = steps.next();
  while (!next.done) {
    if (budget.due()) await budget.yield();
    next = steps.next();
  }
  return next.value;
}
function* jsonParts(
  value: any,
  key: string,
  ancestors: Set<object>,
): Generator<string> {
  if (value && typeof value.toJSON === 'function') value = value.toJSON(key);
  if (value === null || typeof value !== 'object') {
    yield JSON.stringify(value) ?? 'null';
    return;
  }
  if (ancestors.has(value))
    throw TypeError('Converting circular structure to JSON');
  ancestors.add(value);
  if (Array.isArray(value)) {
    yield '[';
    for (let i = 0; i < value.length; i++) {
      if (i) yield ',';
      yield* jsonParts(value[i], String(i), ancestors);
    }
    yield ']';
  } else {
    yield '{';
    let first = true;
    for (const name of Object.keys(value)) {
      const item = value[name];
      if (
        item === undefined ||
        typeof item === 'function' ||
        typeof item === 'symbol'
      )
        continue;
      if (!first) yield ',';
      first = false;
      yield JSON.stringify(name);
      yield ':';
      yield* jsonParts(item, name, ancestors);
    }
    yield '}';
  }
  ancestors.delete(value);
}
// Plain persisted DTOs and Dates; byte-compatible with JSON.stringify for this domain.
export async function cooperativeStringify(
  value: unknown,
  budget = new CooperativeBudget(),
): Promise<string> {
  const chunks: string[] = [];
  let chunk = '';
  for (const part of jsonParts(value, '', new Set())) {
    if (budget.due()) await budget.yield();
    chunk += part;
    if (chunk.length >= 65536) {
      chunks.push(chunk);
      chunk = '';
    }
  }
  chunks.push(chunk);
  return chunks.join('');
}
