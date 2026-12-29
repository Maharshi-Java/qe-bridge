import { definition, encode, expression, literal, type Scope } from './expressions.js';

interface Checks {
  lines: string[];
  unresolved?: string;
}

function compare(actual: string, expected: unknown, contains: boolean, scope: Scope): Checks {
  if (typeof expected === 'string' && expected.startsWith('#') && !expected.startsWith('#(')) {
    const optional = expected.startsWith('##');
    const marker = expected.slice(optional ? 2 : 1);
    let check: string;
    switch (marker) {
      case 'string': case 'number': case 'boolean':
        check = `expect(typeof ${actual}).toBe("${marker}");`;
        break;
      case 'array': case '[]': check = `expect(Array.isArray(${actual})).toBe(true);`; break;
      case 'object': check = `expect(Object.prototype.toString.call(${actual})).toBe("[object Object]");`; break;
      case 'null': check = `expect(${actual}).toBeNull();`; break;
      case 'notnull': check = `expect(${actual} != null).toBe(true);`; break;
      case 'present': check = `expect(${actual}).toBeDefined();`; break;
      case 'notpresent': check = `expect(${actual}).toBeUndefined();`; break;
      default: return { lines: [], unresolved: `Unsupported marker ${expected}` };
    }
    if (optional && !['string', 'number', 'boolean', 'array', 'object'].includes(marker)) {
      return { lines: [], unresolved: 'Unsupported optional marker' };
    }
    return { lines: [optional ? `if (${actual} != null) { ${check} }` : check] };
  }
  if (expected && typeof expected === 'object' && !Array.isArray(expected)) {
    const entries = Object.entries(expected);
    const plain = contains && encode(expected, scope);
    if (plain) return equality(actual, plain, true);
    const subject = contains ? 'candidate' : actual;
    const lines = [`expect(Object.prototype.toString.call(${subject})).toBe("[object Object]");`];
    const keys = JSON.stringify(Object.keys(expected));
    const exact = `expect(Object.keys(Object(${subject})).filter(key => !new Set<string>(${keys}).has(key))).toEqual([]);`;
    lines.push(contains ? `if (exact) { ${exact} }` : exact);
    let unresolved: string | undefined;
    for (const [key, value] of entries) {
      if (key.includes('#(')) {
        unresolved = 'Dynamic keys are unsupported';
        continue;
      }
      const part = compare(`readField(${subject}, [${JSON.stringify(key)}])`, value, false, scope);
      lines.push(...part.lines);
      unresolved ??= part.unresolved;
    }
    if (contains) {
      return { unresolved, lines: [
        `await checkContainedObject(${actual}, async (candidate, exact) => {`,
        ...lines.map(line => '  ' + line), '});',
      ] };
    }
    return { lines, unresolved };
  }
  const value = encode(expected, scope);
  if (!value) return { lines: [], unresolved: 'Unsupported expected value' };
  return equality(actual, value, contains);
}

function equality(actual: string, expected: string, contains: boolean): Checks {
  return { lines: [contains ? `expectContains(${actual}, ${expected});` : `expect(${actual}).toEqual(${expected});`] };
}

// Only plain JSON object trees have an unambiguous recursive subset
// mapping here. Nested arrays and Karate markers need other match rules.
function plainTree(value: unknown): boolean {
  if (typeof value === 'string') return !value.startsWith('#') && !value.includes('#(');
  if (value === null || typeof value !== 'object') return true;
  return !Array.isArray(value) && Object.values(value).every(plainTree);
}

export function documentAssertion(text: string, content: string, scope: Scope): Checks {
  const unsupported = { lines: [], unresolved: 'Expected a supported JSON object match' };
  const parts = /^(response(?:\.\w+|\[\d+\])*)\s+(contains deep|contains|==)$/.exec(text);
  if (!parts) return unsupported;
  const actual = expression(parts[1], scope);
  if (!actual) return unsupported;
  let expected: unknown;
  try {
    expected = literal(content);
  } catch {
    return unsupported;
  }
  if (!expected || typeof expected !== 'object' || Array.isArray(expected)) return unsupported;
  if (parts[2] !== 'contains deep') return compare(actual, expected, parts[2] === 'contains', scope);
  const object = plainTree(expected) && encode(expected, scope);
  return object ? { lines: [`expect(${actual}).toMatchObject(${object});`] } : unsupported;
}

export function assertion(text: string, scope: Scope, match: boolean, header: boolean): Checks {
  const invalid = { lines: [], unresolved: 'Unsupported assertion expression or missing reference' };
  const projection=match && /^(response(?:\.\w+)*)\[\*\]\.([a-zA-Z_]\w*)\s+(!?contains|==)\s+(.+)$/.exec(text);
  if(projection){
    const [,path,key,op,rhs]=projection;
    const actual=expression(path,scope);
    if(!actual || key in Object.prototype) return invalid;
    const values='projectFields('+actual+', '+JSON.stringify(key)+')';
    if(op==='==') return /^(?:'#\[\]'|"#\[\]")$/.test(rhs)
      ? {lines:['expect(Array.isArray('+values+')).toBe(true);']} : invalid;
    if(!/^(?:[a-zA-Z_]\w*|-?\d+(?:\.\d+)?|'[^'#\\]*'|"[^"#\\]*")$/.test(rhs)) return invalid;
    const expected=expression(rhs,scope);
    if(!expected) return invalid;
    return {lines:['expect('+values+').'+(op==='!contains'?'not.':'')+'toContainEqual(requiredValue('+expected+'));']};
  }
  const trim=!match && /^(response(?:\.\w+|\[\d+\])+)\.trim\(\)\.length\s*>\s*0$/.exec(text);
  if(trim){
    const value=expression(trim[1],scope);
    return value ? {lines:['expect(nonblankLength('+value+')).toBeGreaterThan(0);']} : invalid;
  }
  // Restrict comparisons to a response path and a finite decimal literal or typed numeric binding.
  const comparison=!match && /^(response(?:\.[a-zA-Z_]\w*|\[\d+\])*)\s*(>=|<=|>|<)\s*(-?(?:0|[1-9]\d*)(?:\.\d+)?|[a-zA-Z_]\w*)$/.exec(text);
  if(comparison){
    const [,path,operator,value]=comparison;
    const length=path.endsWith('.length');
    const actual=expression(length?path.slice(0,-7):path,scope);
    const bound=scope.types.get(value)==='number' ? scope.variables.get(value) : undefined;
    if(!actual || (!bound && (!Number.isFinite(Number(value)) || Math.abs(Number(value))>Number.MAX_SAFE_INTEGER))) return invalid;
    const matcher=new Map([['>','toBeGreaterThan'],['>=','toBeGreaterThanOrEqual'],['<','toBeLessThan'],['<=','toBeLessThanOrEqual']]).get(operator);
    return {lines:['expect('+ (length?'checkedLength('+actual+')':actual) +').'+matcher+'('+(bound??value)+');']};
  }
  const parts = /^(each\s+)?(.+?)(?:\s*(==)\s*|\s+(contains)\s+)(.+)$/.exec(text);
  if (!parts || (!match && (parts[1] || parts[4]))) return invalid;
  if (parts[4] && /^['"]#/.test(parts[5])) return invalid;
  const target = header ? `responseHeaders[${JSON.stringify(parts[2].trim())}][0]` : parts[2];
  const actual = expression(target, scope);
  if (!actual) return invalid;
  const each = !!parts[1];
  const contains = !!parts[4];
  if (!match && /^(?:\[|\{)/.test(parts[5])) return invalid;
  const subject = each ? 'item' : actual;
  let checks: Checks;
  try {
    const value = literal(parts[5]);
    if (!match && typeof value === 'string' && value.startsWith('#')) return invalid;
    checks = compare(subject, value, contains, scope);
  } catch {
    let expected = expression(parts[5], scope);
    if(!expected && !contains && !each && !header){
      const rhs=parts[5];
      // Delegate pure scalar operations to the same typed translator as def.
      if(!/[()]/.test(rhs)) expected=definition(rhs,scope)?.code;
      const increment=/^([a-zA-Z_]\w*)\s*([+-])\s*(\d{1,12})$/.exec(rhs);
      if(!expected && increment && scope.types.get(increment[1])==='unknown'){
        const base=expression(increment[1],scope);
        if(base) expected='checkedNumber('+base+') '+increment[2]+' '+Number(increment[3]);
      }
    }
    if (!expected) return invalid;
    checks = equality(subject, expected, contains);
  }
  if (!each || !checks.lines.length) return checks;
  return { ...checks, lines: [
    `for (const item of nonEmptyArray(${actual})) {`,
    ...checks.lines.map(line => '  ' + line), '}',
  ] };
}

// Emit only the helpers used by this standalone spec.
const helpers = {
  checkedNumber: `function checkedNumber(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) throw new Error("Expected a finite numeric operand");
  return value;
}`,
  nonblankLength: `function nonblankLength(value: unknown): number {
  if (typeof value !== "string") throw new Error("Expected a string to trim");
  return value.trim().length;
}`,
  projectFields: `function projectFields(value: unknown, key: string): unknown[] {
  if (!Array.isArray(value)) throw new Error("Expected an array for projection");
  const fields: unknown[] = [];
  for (const item of value) {
    if (item !== null && typeof item === "object" && Object.hasOwn(item, key))
      fields.push((item as Record<string, unknown>)[key]);
  }
  return fields;
}`,
  checkedLength: `function checkedLength(value: unknown): number {
  if (typeof value !== "string" && !Array.isArray(value)) throw new Error("Expected a string or array for length comparison");
  return value.length;
}`,
  checkContainedObject: `async function checkContainedObject(
  actual: unknown, check: (candidate: unknown, exact: boolean) => Promise<void>,
) {
  if (!Array.isArray(actual)) return check(actual, false);
  // An array must contain a whole matching element, not a subset of its keys.
  let failure: unknown = new Error("Expected a matching array element");
  for (const item of actual) {
    try {
      await check(item, true);
      return;
    } catch (error) {
      failure = error;
    }
  }
  throw failure;
}`,
  requiredValue: `function requiredValue<T>(value: T): Exclude<T, undefined> {
  if (value === undefined) throw new Error("Missing embedded JSON value");
  return value as Exclude<T, undefined>;
}`,
  readField: `function readField(value: unknown, keys: string[]): unknown {
  for (const key of keys) {
    if (value === null || typeof value !== "object" || !Object.hasOwn(value, key)) return undefined;
    value = (value as Record<string, unknown>)[key];
  }
  return value;
}`,
  headerValues: `function headerValues(headers: { name: string; value: string }[], name: string) {
  const values = headers.filter(h => h.name.toLowerCase() === name).map(h => h.value);
  return values.length ? values : undefined;
}`,
  nonEmptyArray: `function nonEmptyArray(value: unknown): unknown[] {
  if (!Array.isArray(value) || !value.length) throw new Error("match each requires a non-empty array");
  return value;
}`,
  expectContains: `import { isDeepStrictEqual } from "node:util";

function expectContains(actual: unknown, expected: unknown) {
  if (Array.isArray(actual)) {
    const remaining = [...actual];
    for (const value of Array.isArray(expected) ? expected : [expected]) {
      const index = remaining.findIndex(item => isDeepStrictEqual(item, value));
      expect(index).toBeGreaterThanOrEqual(0);
      remaining.splice(index, 1);
    }
  } else if (typeof actual === "string" && typeof expected === "string") {
    expect(actual).toContain(expected);
  } else if (actual && expected && typeof actual === "object" && typeof expected === "object" && !Array.isArray(expected)) {
    for (const [key, value] of Object.entries(expected)) {
      expect(Object.hasOwn(actual, key)).toBe(true);
      expect((actual as Record<string, unknown>)[key]).toStrictEqual(value);
    }
  } else {
    expect(actual).toStrictEqual(expected);
  }
}`,
};

export function helperLines(lines: string[]): string[] {
  return Object.entries(helpers).filter(([name]) => lines.some(line => line.includes(name + '(')))
    .flatMap(([, source]) => [...source.split('\n'), '']);
}
