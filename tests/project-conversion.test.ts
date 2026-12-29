import { expect, test } from 'vitest';
import { convertProject } from '../backend/src/convert-project.js';
import { project } from '../backend/src/project.js';
import { checkOutputs } from '../backend/src/profiles.js';

function input(entries: Record<string,string>) {
  const projectInput = { name: 'synthetic', files: Object.entries(entries).map(([path, text]) =>
    ({ path, data: Buffer.from(text).toString('base64') })) };
  return { project: projectInput, revision: project(projectInput,false).revision };
}
function convert(files: Record<string,string>, options = {}) {
  return convertProject({ ...input(files), ...options }, { environment: {} });
}
const scenario = (...steps: string[]) => 'Feature: Demo\nScenario: Check\n' + steps.map(s => '* ' + s).join('\n');
const basic = scenario("url 'https://demo.invalid'",'method get','status 200');
const shared = {
  'svc/items.feature': scenario("def item = call read('../common/lookup.feature@fetch') { id: 4 }", 'match item.value == 4'),
  'common/lookup.feature': "@ignore\nFeature: Lookup\n@fetch\nScenario: Get\n* url 'https://demo.invalid'\n* path 'items', id\n* method get\n* status 200\n* def value = response.id",
  'other/items.feature': scenario("def item = karate.call('classpath:common/lookup.feature', {id: 7})", 'match item.value == 7'),
};

test.each(['standard','api-client','fixture'])('profile %s preserves nested paths, helper inputs, return fields and source lines', async profile => {
  const c = await convert(shared, {profile});
  expect(c.summary).toMatchObject({ converted: 3, tests: 2, helpers: 1, unresolvedDependencies: 0 });
  expect(c.preliminary.issues).toEqual([]);
  expect(c.results[0].source).toBe('common/lookup.feature');
  const helper = c.files.find(f => f.kind === 'HELPER')!;
  expect(helper.content).toContain('args: { id: number }');
  expect(helper.content).toContain('value: v9_value');
  expect(helper.content).toContain('expect(response7.status()).toBe(200)');
  expect(helper.content.includes('client(request).get')).toBe(profile === 'api-client');
  const dir = profile === 'api-client' ? 'tests/api' : 'tests';
  expect(c.files.map(f => f.path)).toEqual(expect.arrayContaining([dir + '/svc/items.spec.ts',dir + '/other/items.spec.ts']));
  for (const result of c.results) {
    const out = c.files.find(f => f.path === result.output)!;
    const assertion = result.mappings!.assertions[0];
    expect(assertion.assertionId).toContain(result.source);
    expect(out.content.split('\n')[assertion.generatedLines[0]-1]).toContain('expect(');
    expect(result.origins?.every(o => o.origin === 'DETERMINISTIC')).toBe(true);
    if (out.kind === 'TEST') {
      expect(out.content).toContain('await invoke3(request, {"id":');
      expect(out.content.includes('api: request')).toBe(profile === 'fixture');
    }
  }
});

test('a missing dependency, parse failure, cycles and unsupported Java or JS cannot disable independent files', async () => {
  const c = await convert({
    'ok.feature': basic, 'broken.feature': 'Scenario: invalid', 'missing.feature': scenario("call read('missing.feature')"),
    'cycle.feature': scenario("call read('cycle.feature')"), 'unsafe.js': 'throw new Error("never evaluate");',
    'use.feature': scenario("def helper = read('unsafe.js')"), 'Demo.java': 'package sample; public class Demo {}',
    'java.feature': scenario("def d = Java.type('sample.Demo')"),
  });
  expect(c.summary).toMatchObject({tests:1, features:6, converted:1, failed:1, blocked:4});
  expect(c.unresolved).toHaveLength(4);
  expect(c.files.some(f => f.content.includes('never evaluate'))).toBe(false);
  expect(c.files.find(f => f.kind === 'TEST')?.path).toBe('tests/ok.spec.ts');
});

test('pure callonce is shared in a feature while network setup and global caching stay blocked', async () => {
  const c = await convert({
    'constants.feature': scenario('def seed = 7'),
    'use.feature': 'Feature: Read\nBackground:\n* callonce read("constants.feature")\nScenario: One\n* match seed == 7\nScenario: Two\n* match seed == 7',
    'remote.feature': basic,
    'once.feature': 'Feature: Remote\nBackground:\n* def r = callonce read("remote.feature")\nScenario: Get\n* match r.id == 1',
    'global.feature': scenario("def r = karate.callSingle('remote.feature')"),
  });
  const code = c.files.find(f => f.path === 'tests/use.spec.ts')!.content;
  expect(code.match(/invoke3\(\)/g)).toHaveLength(1);
  expect(code.match(/= shared3;/g)).toHaveLength(2);
  expect(c.results.filter(r => r.status === 'BLOCKED').map(r => r.source).sort()).toEqual(['global.feature','once.feature']);
  expect(c.unresolved.map(u => u.reason).join(' ')).toMatch(/callSingle/);
});

test('session helper is invoked per request context without shared credentials', async () => {
  const c = await convert({
    'identity.feature': '@authentication\n' + basic + '\n* def access = response.accessToken',
    'use.feature': scenario("def auth = call read('identity.feature')","url 'https://demo.invalid'",
      "header X-Session = 'Bearer ' + auth.access",'method get','status 200'),
  });
  expect(c.summary).toMatchObject({fixtures:1, converted:2});
  expect(c.files.find(f => f.kind === 'FIXTURE')?.content).toContain('response5.json()');
  expect(c.files.find(f => f.kind === 'TEST')?.content).toContain('"Bearer " + String(');
});

test('data relationships and security checks survive custom directories', async () => {
  const c = await convert({ 'data/a.json':'{"id":1}', 'data/b.xml':'<demo/>', 'data/c.csv':'id\n1',
    'bad.json':'{"password":"SYNTHETIC_BLOCKED"}', '.env':'ignored', 'fault.json':'{',
    'Post Items.feature':scenario("def body = read('data/a.json')","url 'https://demo.invalid'",'request body','method post','status 201') },
  { settings:{ testDir:'suite/test', dataDir:'resources', helperDir:'lib', imports:'js', naming:'kebab' } });
  expect(c.summary).toMatchObject({data:3, converted:1});
  expect(c.files.map(f => f.path)).toContain('resources/data/a.json');
  expect(c.files.find(f => f.path === 'suite/test/post-items.spec.ts')?.content).toContain('../../lib/data/');
  expect(c.files.find(f => f.kind === 'TEST')?.content).toContain('.js"');
  expect(JSON.stringify(c)).not.toContain('SYNTHETIC_BLOCKED');
  expect(checkOutputs(c.files.filter(f => f.kind !== 'DATA')).syntaxAndLinksValid).toBe(false);
  expect(checkOutputs(c.files.filter(f => f.kind !== 'HELPER')).syntaxAndLinksValid).toBe(false);
  expect(checkOutputs(c.files.filter(f => f.path !== '.env.example')).syntaxAndLinksValid).toBe(false);
});

test('maps config without copying active endpoints and gates incomplete scenarios', async () => {
  const c = await convert({ 'karate-config.js': "function fn(){ const baseUrl = karate.env; return {baseUrl}; }",
    'config.feature':scenario('url baseUrl','method get','status 200'),
    'fixed.feature':scenario("url 'https://demo.example.org'",'method get','status 200') });
  expect(c.summary.partial).toBe(2);
  expect(c.configuration.variables).toContain('QE_BASE_URL');
  expect(c.configuration.manual.length).toBeGreaterThan(0);
  expect(c.files.every(f => !f.content.includes('demo.example.org'))).toBe(true);
  expect(c.files.filter(f => f.kind === 'TEST').every(f => f.content.includes('test.skip('))).toBe(true);
});

test('rejects unsafe settings, client-provided graphs, revisions and collisions', async () => {
  for (const options of [{profile:'custom'}, {settings:{testDir:'../outside'}}, {settings:{imports:'remote'}},
    {settings:{template:'hello'}}, {revision:'stale'}, {graph:{}}, {settings:{helperDir:'tests'}}]) {
    await expect(convert({'x.feature':basic},options)).rejects.toThrow();
  }
  await expect(convert({'A B.feature':basic,'a-b.feature':basic},{settings:{naming:'kebab'}})).rejects.toMatchObject({code:'OUTPUT_COLLISION'});
});


test('tagged calls select one helper while preserving other source scenarios for review', async () => {
  const c = await convert({
    'lib.feature': 'Feature: Choices\n@one\nScenario: First\n* def choice = 1\n@two\nScenario: Second\n* def choice = 2',
    'main.feature': scenario("def chosen = call read('lib.feature@two')",'match chosen.choice == 2'),
  });
  expect(c.taggedHelpers[0].mappings.scenarios.map(s => s.title)).toEqual(['Second']);
  expect(c.results.find(f => f.source === 'lib.feature')?.mappings?.scenarios).toHaveLength(2);
  expect(c.dependencies[0]).toMatchObject({ status:'MAPPED', generated:'helpers/lib.L6.ts' });
  expect(c.files.find(f => f.path === 'tests/main.spec.ts')?.content).toContain('../helpers/lib.L6');
});

test('direct request reads preserve data locations and assertion parity across Examples', async () => {
  const c = await convert({
    'data.json': '{"x":1}',
    'cases.feature': "Feature: Cases\nBackground:\n* url 'https://demo.invalid'\nScenario Outline: row <id>\n* path <id>\n* request read('data.json')\n* method post\n* status 200\nExamples:\n| id |\n| 1 |\n| 2 |",
  });
  expect(c.results[0].status).toBe('CONVERTED');
  expect(c.results[0].validation?.parity.matched).toBe(2);
  expect(c.assertionOrigins).toHaveLength(2);
  expect(c.files.find(f => f.kind === 'TEST')?.content.match(/data: load6\(\)/g)).toHaveLength(2);
});

test('unresolved global authentication prevents runnable outputs', async () => {
  const c = await convert({ 'karate-config.js': "function fn(){ const auth = karate.callSingle('missing.feature'); return {auth}; }",
    'protected.feature': basic });
  expect(c.summary).toMatchObject({ tests:0, blocked:1 });
  expect(c.results[0].reason).toContain('Global authentication');
});

test('a helper returning the result of an inner call uses the actual generated binding', async () => {
  const c = await convert({
    'inner.feature':scenario('def item = 1'),
    'middle.feature':scenario("def obj = call read('inner.feature')"),
    'main.feature':scenario("def output = call read('middle.feature')", 'match output.obj.item == 1'),
  });
  expect(c.summary.converted).toBe(3);
  expect(c.files.find(f => f.path === 'helpers/middle.ts')?.content).toContain('obj: v3_result');
});


test('terminal shared calls may run their own checks but later consumers require scoped results', async () => {
  const c = await convert({
    'inner.feature':basic,
    'terminal.feature':scenario("call read('inner.feature')"),
    'later.feature':scenario("call read('inner.feature')",'status 200'),
  });
  expect(c.results.find(f => f.source === 'terminal.feature')?.status).toBe('CONVERTED');
  expect(c.results.find(f => f.source === 'later.feature')?.status).toBe('BLOCKED');
  expect(c.blockedSteps.map(s => s.line)).toEqual([3,4]);
});

test('unsafe profile traversal and excluded helper code cannot enter a generated bundle', async () => {
  const c = await convert({ 'test.feature':basic, 'lib.js':'throw new Error("must not run")',
    'secret.json':'{"password":"SYNTHETIC_ONLY"}', 'a.feature':scenario("def body = read('secret.json')") });
  expect(c.results.find(r => r.source === 'a.feature')?.status).toBe('BLOCKED');
  expect(c.files.every(f => !f.content.includes('SYNTHETIC_ONLY') && !f.content.includes('must not run'))).toBe(true);
  expect(c.unresolved[0].resolution).toBe('SECURITY_BLOCKED');
  expect(() => checkOutputs([{ ...c.files[0],path:'../escape.ts' }])).toThrow();
});


test('authorization scanner preserves session helper result through generated Authorization header', async () => {
  const c=await convert({
    'identity.feature':'@authentication\n'+basic+'\n* def authToken = response.user.token',
    'use.feature':scenario("def loginResult = call read('identity.feature')","url 'https://demo.invalid'",
      "header Authorization = 'Bearer ' + loginResult.authToken",'method get','status 200'),
  });
  expect(c.securityFindings).toEqual([]);
  expect(c.summary).toMatchObject({fixtures:1,converted:2});
  expect(c.files.find(f=>f.kind==='TEST')?.content).toContain('"Bearer " + String(');
});

test('ambiguous configuration cannot select a shared environment variable',()=>{
  const config=(body:string)=>"function fn(){ var System = Java.type('java.lang.System'); "+body+" }";
  const ret="return {conduitEmail: System.getenv('CONDUIT_EMAIL')};";
  for(const body of [ret, "if(flag) return {}; "+ret,"System = another; "+ret,
    "return {conduitEmail: System.getenv('OTHER_ACCOUNT')};",
    "return {conduitEmail: System.getenv('CONDUIT_EMAIL'), ...other};"]){
    const p=input({'karate-config.js':config(body)}).project;
    expect(project(p,true).dependencies?.configurationInputs.length).toBe(body===ret?1:0);
  }
  const p=input({'karate-config.js':config(ret),'karate-config-test.js':config(ret)}).project;
  expect(project(p,true).dependencies?.configurationInputs).toEqual([]);
});
