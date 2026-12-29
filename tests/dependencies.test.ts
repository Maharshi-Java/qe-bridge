import { expect, test } from 'vitest';
import { project } from '../backend/src/project.js';

function analyze(input: Record<string, string>) {
  const files = Object.entries(input).map(([path, source]) => ({ path, data: Buffer.from(source).toString('base64') }));
  return project({ name: 'demo', files }, true).dependencies!;
}
const feature = (...steps: string[]) => 'Feature: Demo\nScenario: Case\n' + steps.map(s => '* ' + s).join('\n');
const auth = '@authentication\nFeature: Session\n@positive\nScenario: Open\n* status 200';

test('tracks distinct calls, scenario tags, scoped constants, this and project paths', () => {
  const input = {
    'suite/api/main.feature': feature("def path = '../shared/start.feature@positive'", 'call read(path)',
      "callonce read('this:../shared/start.feature')", "def x = karate.call('file:suite/shared/start.feature')",
      "def data = read('this:nested/item.json')", "def fn = read('../shared/start.feature')", 'call fn'),
    'suite/api/nested/item.json': '{}', 'suite/shared/start.feature': auth,
    'other/start.feature': feature('status 201'), 'other/item.json': '{}',
  };
  const r = analyze(input);
  expect(r.summary.resolved).toBe(6);
  const [a,b,c,d] = r.graph.edges;
  expect(a).toMatchObject({ sourcePath: 'suite/api/main.feature', operation: 'CALL', type: 'AUTHENTICATION_HELPER',
    scope: 'RELATIVE', targetPath: 'suite/shared/start.feature', targetLine: 4, tag: '@positive', line: 4,
    stepId: expect.stringContaining('step:4'), scenarioId: expect.any(String), targetScenarioId: expect.any(String) });
  expect(b).toMatchObject({ type: 'FEATURE_CALL_ONCE', scope: 'THIS' });
  expect(c).toMatchObject({ operation: 'KARATE_CALL', scope: 'PROJECT' });
  expect(d).toMatchObject({ targetPath: 'suite/api/nested/item.json', type: 'JSON_DATA' });
  expect(new Set(r.graph.edges.map(e => e.id)).size).toBe(6);
  expect(analyze(input).graph.edges).toEqual(r.graph.edges);
  const changed = analyze({ ...input, 'suite/api/nested/item.json': '{"id":3}' });
  expect(changed.revision).not.toEqual(r.revision);
  expect(changed.graph.edges.every(e => e.revision === changed.revision)).toBe(true);
});

test('does not guess by basename or infer authentication from a filename', () => {
  const r = analyze({ 'other/login.feature': auth, 'login.feature': feature('status 200'),
    'top.feature': feature("call read('login.feature')"), 'sub/use.feature': feature("call read('login.feature')") });
  expect(r.graph.edges.map(e => e.status)).toEqual(['MISSING','RESOLVED']);
  expect(r.graph.edges[1].type).toBe('FEATURE_CALL');
});

test('Maven, Gradle and conventional classpaths report conflicts and support multiline calls', () => {
  const r = analyze({
    'pom.xml': '<project><build><testResources><testResource><directory>qa</directory></testResource></testResources></build></project>',
    'lib/build.gradle': "sourceSets { test { resources { srcDirs = ['fixtures'] } } }",
    'qa/common.feature': auth, 'lib/fixtures/common.feature': auth,
    'src/test/resources/data.csv': 'id,name\n1,"synthetic, example"', 'src/test/java/nested/x.xml': '<root/>',
    'karate-config.js': "function fn() {\n karate.callSingle(\n 'classpath:common.feature'\n );\n return {};\n}",
    'read.feature': feature("def csv = read('classpath:data.csv')","def xml = read('classpath:nested/x.xml')"),
  });
  expect(r.resourceRoots).toEqual(expect.arrayContaining(['qa','lib/fixtures','src/test/resources','src/test/java']));
  expect(r.graph.edges[0]).toMatchObject({ operation: 'CALL_SINGLE', type: 'GLOBAL_CALL_SINGLE', line: 2,
    status: 'AMBIGUOUS', alternatives: ['lib/fixtures/common.feature','qa/common.feature'] });
  expect(r.graph.edges.slice(1).map(e => e.type)).toEqual(['CSV_DATA','XML_DATA']);
  expect(r.summary).toMatchObject({ resolved: 2, ambiguous: 1 });
  expect(r.facts.filter(f => f.dataStatus).map(f => f.dataStatus)).toEqual(['VALID','VALID']);
});

test('reads helper signatures, static object keys and permitted config metadata without invoking scripts', () => {
  const r = analyze({
    'karate-config-qa.js': "function fn(){ const tries = 3; const baseUrl = karate.env; const authHelper = read('lib.js'); return {baseUrl, tries}; }",
    'lib.js': "export function helper(id, extra){ return { id, ok: true }; }\nthrow new Error('never run')",
    'java/Demo.java': 'package demo; public class Demo { public static String get(int n) { return null; } }',
    'test.properties': 'retries=2\nbaseUrl=https://demo.invalid\nprofile=\u0024{PROFILE}',
    'main.feature': feature("def demo = Java.type('demo.Demo')","def helper = read('lib.js')"),
  });
  expect(r.graph.edges.map(e => e.type)).toEqual(['AUTHENTICATION_HELPER','JAVA_HELPER','JAVASCRIPT_HELPER']);
  expect(r.facts.find(f => f.path === 'lib.js')!.declarations[0]).toMatchObject({
    name: 'helper', parameters: ['id','extra'], exported: true, returns: ['id','ok'] });
  expect(r.facts[0]).toMatchObject({ classes: ['demo.Demo'], declarations: [{ name: 'get', parameters: ['n'] }] });
  const config = r.facts.find(f => f.path.endsWith('qa.js'))!;
  expect(config.environment).toContain('karate.env');
  expect(config.bindings).toContainEqual(expect.objectContaining({ name: 'tries', literal: 3 }));
  expect(config.baseUrls).toContain('baseUrl');
  expect(config.authentication).toContain('authHelper');
  expect(r.facts.find(f => f.path.endsWith('properties'))!.environment).toContain('PROFILE');
  expect(JSON.stringify(r)).not.toContain('demo.invalid');
});

test('invalid data and unsafe XML are blocked for planning independently of lookup', () => {
  const r = analyze({ 'bad.json': '{', 'bad.csv': 'a,b\n1', 'bad.xml': '<a></b>',
    'entity.xml': '<!DOCTYPE root SYSTEM "https://demo.invalid"><root/>',
    'use.feature': feature("def x = read('bad.json')") });
  expect(r.summary).toMatchObject({ resolved: 1, blockedFiles: 5 });
  expect(r.facts.map(f => f.dataStatus)).toEqual(['INVALID','INVALID','INVALID','UNSUPPORTED',undefined]);
  expect(JSON.stringify(r)).not.toContain('demo.invalid');
});

test('constant scope cannot cross scenario boundaries or resolve runtime expressions', () => {
  const r = analyze({ 'x.json': '{}', 'a.feature': feature("def p = 'x.json'", 'def a = read(p)',
    "def p = base + '.json'", 'def b = read(p)', "def c = read('x' + '.json')") + '\nScenario: Next\n* def d = read(p)' });
  expect(r.summary).toMatchObject({ resolved: 1, dynamic: 3 });
});

test('sensitive resources, escapes and remote targets stay redacted in dependency report', () => {
  const paths = ['/absolute.json','C:/demo.csv','C:\\local\\data.json','\\\\share\\helper.js','file:/x','../outside','https://demo.invalid','classpath:../secret',
    'private.json','.env','data.pem'];
  const r = analyze({ 'private.json': '{"password":"SYNTHETIC_SENTINEL"}',
    'caller.feature': feature(...paths.map(p => "def x = read('" + p + "')")) });
  expect(r.summary.securityBlocked).toBe(paths.length);
  expect(r.securityFindings).toHaveLength(paths.length);
  expect(JSON.stringify(r)).not.toMatch(/SYNTHETIC_SENTINEL|demo\.invalid|private\.json/);
});

test('retains parallel edges and computes transitive, reverse and shared helpers before consumers', () => {
  const r = analyze({ 'top.feature': feature("call read('a.feature')", "call read('b.feature')"),
    'a.feature': feature("call read('identity.feature')","callonce read('identity.feature')"),
    'b.feature': feature("call read('identity.feature')"), 'identity.feature': auth });
  expect(r.graph.layers).toEqual([['identity.feature'],['a.feature','b.feature'],['top.feature']]);
  expect(r.graph.edges).toHaveLength(5);
  expect(r.graph.sharedHelpers).toEqual(['identity.feature']);
  expect(r.graph.nodes.find(n => n.id === 'identity.feature')!.reverse).toEqual(['a.feature','b.feature']);
  expect(r.graph.nodes.find(n => n.id === 'top.feature')!.transitive).toContain('identity.feature');
});

test('separates self, direct and indirect cycles and propagates blocked dependencies', () => {
  const call = (target: string) => feature("call read('" + target + ".feature')");
  const r = analyze({ 'a.feature': call('b'), 'b.feature': call('a'), 'c.feature': call('c'),
    'd.feature': call('e'), 'e.feature': call('f'), 'f.feature': call('d'), 'g.feature': call('a'),
    'h.feature': call('missing'), 'i.feature': call('h'), 'ok.feature': feature('status 200') });
  expect(r.graph.cycles.map(c => c.path)).toEqual([['a.feature','b.feature','a.feature'],['c.feature','c.feature'],
    ['d.feature','e.feature','f.feature','d.feature']]);
  expect(r.graph.edges.filter(e => e.circular && e.status === 'RESOLVED')).toHaveLength(6);
  expect(r.graph.blocked).toHaveLength(9);
  expect(r.graph.migrationOrder).toEqual(['ok.feature']);
});

test('bounded iterative traversal visits each file once at the inventory limit', () => {
  const files = Object.fromEntries(Array.from({ length: 512 }, (_, n) =>
    [n + '.feature', feature(n ? "call read('" + (n - 1) + ".feature')" : 'status 200')]));
  const r = analyze(files);
  expect(r.graph.layers).toHaveLength(512);
  expect(r.graph.nodes.find(n => n.id === '511.feature')!.transitive).toHaveLength(511);
  expect(() => analyze({ ...files, 'more.feature': auth })).toThrow();
});


test('uses explicit this scope when the caller and called feature have different resources', () => {
  const r = analyze({
    'start.feature': feature("call read('nested/child.feature')"),
    'nested/child.feature': feature("def a = read('item.json')", "def b = read('this:item.json')"),
    'item.json': '{}', 'nested/item.json': '{}',
  });
  expect(r.graph.edges[0]).toMatchObject({ status: 'AMBIGUOUS', alternatives: ['nested/item.json','item.json'] });
  expect(r.graph.edges[1]).toMatchObject({ status: 'RESOLVED', targetPath: 'nested/item.json' });
});

test('reports missing, ambiguous and unsupported selectors without assuming scenario behavior', () => {
  const r = analyze({ 'main.feature': feature("call read('x.feature@missing')", "call read('x.feature@both')",
    "call read('x.feature@both@other')"), 'x.feature': 'Feature: X\n@both\nScenario: A\n@both\nScenario: B' });
  expect(r.graph.edges.map(e => e.status)).toEqual(['MISSING','AMBIGUOUS','UNSUPPORTED']);
  expect(r.graph.migrationOrder).toEqual(['x.feature']);
});

test('rejects excessive traversal work even within project file limits', () => {
  const files = Object.fromEntries(Array.from({ length: 150 }, (_, i) => [i + '/src/test/resources/i.json','{}']));
  const many = feature(...Array.from({ length: 700 }, () => "def x = read('classpath:i.json')"));
  expect(() => analyze({ ...files, 'main.feature': many })).toThrow();
});
