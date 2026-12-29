import { expect, test } from 'vitest';
import { convertProject } from '../backend/src/convert-project.js';
import { project } from '../backend/src/project.js';
import { validateProject } from '../backend/src/validate-project.js';
import { revisionOf } from '../backend/src/provenance.js';
import type { Profile } from '../backend/src/profiles.js';

function input(entries: Record<string,string>) {
  const projectInput = { name: 'synthetic', files: Object.entries(entries).map(([path, text]) =>
    ({ path, data: Buffer.from(text).toString('base64') })) };
  return { project: projectInput, revision: project(projectInput,false).revision };
}

const scenario = (...steps: string[]) => 'Feature: Demo\nScenario: Check\n' + steps.map(s => '* ' + s).join('\n');
const basic = scenario("url 'https://demo.invalid'",'method get','status 200');
const shared = {
  'svc/items.feature': scenario("def item = call read('../common/lookup.feature@fetch') { id: 4 }", 'match item.value == 4'),
  'common/lookup.feature': "@ignore\nFeature: Lookup\n@fetch\nScenario: Get\n* url 'https://demo.invalid'\n* path 'items', id\n* method get\n* status 200\n* def value = response.id",
  'other/items.feature': scenario("def item = karate.call('classpath:common/lookup.feature', {id: 7})", 'match item.value == 7'),
};


async function prepare(entries:Record<string,string>,profile:Profile = 'standard') {
  const original = input(entries);
  const c = await convertProject({...original,profile},{environment:{}},true);
  const files = c.files.map(({path,content})=>({path,content}));
  const request = () => ({...original,profile,files,generatedRevision:revisionOf(original.revision,profile,c.settings,files)});
  return {files,request,check:()=>validateProject(request()),file:(part:string)=>files.find(f=>f.path.includes(part))!};
}

test.each(['standard','fixture','api-client'] as const)('validates both helper invocation contexts in %s',async profile=>{
  const r = await (await prepare(shared,profile)).check();
  expect(r.typescript.diagnostics).toEqual([]);
  expect(r.unresolvedItems).toEqual([]);
  expect(r.status).toBe('STRUCTURALLY_VALID');
  expect(r.metrics.assertions).toMatchObject({total:4,matched:4});
  expect(new Set(r.assertions.filter(a=>a.source === 'common/lookup.feature').map(a=>a.context)).size).toBe(2);
  expect(r.runtimeVerification).toBe('NOT_PERFORMED');
},30000);

test('rechecks missing calls and incorrect arguments independently and checks cross-file return types',async()=>{
  const p = await prepare(shared);
  const a = p.file('svc/items'), b = p.file('other/items');
  a.content = a.content.replace(/^.*await invoke.*$/m,'');
  b.content = b.content.replace('"id":7','"id":"bad"');
  const r = await p.check();
  expect(r.metrics.dependencies.matched).toBe(0);
  expect(r.metrics.assertions.matched).toBe(0);
  expect(r.typescript.diagnostics.some(d=>d.path===b.path && d.phase==='TYPE')).toBe(true);
  const h = p.file('lookup.ts');
  h.content = h.content.replace('value: v9_value','other: v9_value');
  b.content = b.content.replace('"bad"','7');
  const updated = await p.check();
  expect(updated.validationId).not.toBe(r.validationId);
  expect(updated.typescript.diagnostics.length).toBeGreaterThan(0);
  expect(updated.metrics.dependencies.matched).toBe(0);
},30000);

test('counts missing background, missing Examples execution and absent file in aggregate parity',async()=>{
  const p = await prepare({'a.feature':basic,'b.feature':"Feature: Rows\nBackground:\n* url 'https://demo.invalid'\nScenario Outline: row <n>\n* method get\n* status <n>\nExamples:\n| n |\n| 200 |\n| 201 |"});
  const f = p.file('b.spec');
  expect((await p.check()).metrics.assertions.matched).toBe(3);
  f.content = f.content.replace(/^.*new URL.*$/m,'').replace(/ {2}test\([^\n]*201[\s\S]*?\n {2}}\);/,'');
  p.files.splice(p.files.indexOf(p.file('a.spec')),1);
  const r = await p.check();
  expect(r.metrics.scenarios.missing).toBe(2);
  expect(r.metrics.assertions).toMatchObject({total:3,matched:0,missing:2});
  expect(r.steps.some(s=>s.background && s.status==='MISSING')).toBe(true);
},30000);

test('distinguishes repeated checks from duplicate, missing and wrong response assertions',async()=>{
  const p = await prepare({'one.feature':basic+'\n* status 200','two.feature':basic,'three.feature':basic});
  const f = p.file('two.spec');
  const clean = await p.check();
  expect(clean.metrics.definite).toBe(0);
  f.content = f.content.replace(/(.*expect\(.*)/,'$1\n$1');
  p.file('three.spec').content = p.file('three.spec').content.replace(/.*expect\(.*/,'');
  const r = await p.check();
  expect(r.duplicates.some(d=>d.category==='ASSERTION')).toBe(true);
  expect(r.metrics.assertions).toMatchObject({total:4,matched:3,missing:1,coverage:0.75});
  f.content = f.content.replaceAll('response4.status','response9.status');
  expect((await p.check()).assertions.find(a=>a.source==='two.feature')?.status).not.toBe('MATCHED');
},30000);

test('detects changed request, data, auth extraction, fixture, import and configuration',async()=>{
  const p = await prepare({'data.json':'{"id":1}', 'post.feature':scenario("def payload = read('data.json')","url 'https://demo.invalid'",'request payload','method post','status 201'),
    'identity.feature':'@authentication\n'+basic+'\n* def access = response.accessToken',
    'auth.feature':scenario("def auth = call read('identity.feature')","url 'https://demo.invalid'",
      "header X-Session = 'Bearer ' + auth.access",'method get','status 200')});
  p.files.splice(p.files.indexOf(p.file('test-data/')),1);
  const post = p.file('post.spec');
  post.content = post.content.replace('.post(','.put(').replace('data: v3_result','data: {}').replace('data.json.reader','unknown');
  p.file('.env.example').content = '';
  const auth = p.file('identity.ts');
  auth.content = auth.content.replace('accessToken','other');
  const r = await p.check();
  expect(r.metrics.configuration.coverage).toBeLessThan(1);
  expect(r.metrics.dependencies.matched).toBe(0);
  expect(r.requests.some(a=>a.command==='method' && a.status!=='MATCHED')).toBe(true);
  expect(r.typescript.diagnostics.some(d=>d.code===2307)).toBe(true);
  expect(r.metrics.assertions.partial).toBeGreaterThan(0);
},30000);

test('blocked dependencies and lifecycle keep known source counts and unknown denominators explicit',async()=>{
  const p = await prepare({'a.feature':basic,'b.feature':scenario("def x = karate.callSingle('a.feature')",'status 200'),
    'c.feature':scenario("call read('missing.feature')",'status 200')});
  const r = await p.check();
  expect(r.metrics.assertions.unsupported).toBeGreaterThanOrEqual(2);
  expect(r.unresolvedItems.some(i=>i.category==='LIFECYCLE')).toBe(true);
  expect((await (await prepare({'bad.feature':'Scenario: malformed'})).check()).metrics.steps.coverage).toBeNull();
  expect((await (await prepare({'none.feature':scenario('def x = 1')})).check()).metrics.assertions.coverage).toBeNull();
},30000);

test('rejects stale revisions, unsafe paths and forged reports, quarantines secrets and escaping imports',async()=>{
  const p = await prepare({'one.feature':basic});
  const body = p.request();
  const f = p.file('one.spec');
  f.content += '\nthrow new Error("never run");';
  await expect(validateProject(body)).rejects.toBeDefined();
  await expect(validateProject({...p.request(),profile:'fixture'})).rejects.toBeDefined();
  await expect(validateProject({...p.request(),status:'MATCHED'})).rejects.toBeDefined();
  expect((await p.check()).status).not.toBe('STRUCTURALLY_VALID');
  f.content += '\nconst password = "PROJECT_SENTINEL";';
  p.files.push({path:'extra.ts',content:'import x from "../../file";'});
  const r = await p.check();
  expect(r.status).toBe('SECURITY_REVIEW');
  expect(r.securityFindings.length).toBe(2);
  expect(JSON.stringify(r)).not.toContain('PROJECT_SENTINEL');
  f.path = '../unsafe.ts';
  await expect(p.check()).rejects.toBeDefined();
},30000);

test('flags duplicate paths, removed skip guards, invalid syntax and unexpected files',async()=>{
  const p = await prepare({'one.feature':basic+'\n* custom step','two.feature':basic});
  const f = p.file('one.spec');
  f.content = f.content.replace('test.skip(','test(');
  p.files.push({...p.file('two.spec')},{path:'extra.ts',content:'const x = ;'});
  const r = await p.check();
  expect(r.status).toBe('INVALID');
  expect(r.unresolvedItems.some(i=>i.category==='SKIP')).toBe(true);
  expect(r.metrics.definite).toBe(1);
  expect(r.typescript.syntaxValid).toBe(false);
},30000);

test('helper checks cannot move to callers or hide behind guards and repeated calls are reported',async()=>{
  const p = await prepare(shared);
  const helper = p.file('lookup.ts'), caller = p.file('svc/items');
  const check = helper.content.match(/expect\(response7.*;/)![0];
  helper.content = helper.content.replace(check,'');
  caller.content = caller.content.replace(/(.*await invoke3.*)/,'$1\n$1\n'+check);
  const moved = await p.check();
  expect(moved.assertions.filter(a=>a.source==='common/lookup.feature').every(a=>a.status==='MISSING')).toBe(true);
  expect(moved.duplicates.some(d=>d.category==='INVOCATION')).toBe(true);
  const simple = await prepare({'plain.feature':basic});
  const f = simple.file('plain.spec');
  const original = f.content;
  f.content = original.replace(/(expect\(.*;)/,'if (false) { $1 }');
  expect((await simple.check()).metrics.assertions.matched).toBe(0);
  f.content = original.replace('toBe(200)','toBe(204)');
  expect((await simple.check()).metrics.assertions.partial).toBe(1);
},30000);

test('detects duplicated executions without removing original mappings',async()=>{
  const p = await prepare({'plain.feature':basic});
  const f = p.file('plain.spec');
  f.content = f.content.replace(/( {2}test\([\s\S]*?\n {2}}\);)/,'$1\n$1');
  const report = await p.check();
  expect(report.duplicates.some(d=>d.category==='SCENARIO')).toBe(true);
  expect(report.metrics.scenarios.total).toBe(1);
  expect(report.status).toBe('INVALID');
},30000);


test('supply a scoped login helper and map external expectations, then check all request stages',async()=>{
  const setup="* def loginResult = call read('login-helper.feature')";
  const auth="* url baseUrl\n* path 'api','user'\n* header Authorization = 'Bearer ' + loginResult.authToken";
  const source=`Feature: Conduit
Scenario: Extract the user from bearer token
${setup}
${auth}
* method get
* status 200
* assert response.user.email == conduitEmail
* assert response.user.username == 'example'
Scenario: Update bio
* def newBio = 'Updated ' + new Date().toISOString()
${setup}
${auth}
* request {user:{bio:'#(newBio)'}}
* method put
* status 200
* match response.user.bio == newBio
${auth}
* method get
* status 200
* match response.user.bio == newBio
Scenario Outline: Reject <testCase>
* url baseUrl
* path 'api','user'
* headers requestHeaders
* method get
* status 401
Examples:
| testCase | requestHeaders |
| missing token | {} |`;
  const original=input({'svc/login.feature':source}).project;
  const before=project(original,true);
  expect(before.dependencies?.graph.edges.map(e=>e.suggestedPaths)).toEqual([['svc/login-helper.feature'],['svc/login-helper.feature']]);
  expect(before.choices.map(c=>c.name)).toEqual(['conduitEmail']);
  const additions=input({'svc/login-helper.feature':"@ignore\nFeature: Login\nScenario: Setup\n* url baseUrl\n* method post\n* status 200\n* def authToken = response.user.token"}).project.files;
  const variable=before.choices[0].variable;
  const body={...original,additions,mappings:[variable]};
  const revision=project(body,true).revision;
  expect(revision).not.toBe(project({...original,additions},true).revision);
  const request={project:body,revision,profile:'standard'};
  const c=await convertProject(request,{environment:{}});
  expect(c.dependencies.map(d=>d.status)).toEqual(['MAPPED','MAPPED']);
  const caller=c.results.find(f=>f.source==='svc/login.feature')!;
  expect(caller.mappings?.warnings).toEqual([]);
  expect(c.files.find(f=>f.kind==='TEST')?.content).toContain('test.skip(');
  expect(c.files.find(f=>f.sources.includes('svc/login-helper.feature'))?.content).toContain('qeEnv(process.env.QE_BASE_URL');
  expect(caller.validation?.parity).toMatchObject({total:8,matched:8});
  expect(c.files.find(f=>f.kind==='TEST')?.content).toContain('process.env.'+variable);
  const files=c.files.map(({path,content})=>({path,content}));
  const report=await validateProject({...request,files,generatedRevision:revisionOf(revision,'standard',c.settings,files)});
  expect(report.typescript.diagnostics).toEqual([]);
  expect(report.metrics.assertions).toMatchObject({total:10,matched:10});
  expect(report.runtimeVerification).toBe('NOT_PERFORMED');
},30000);

test('supplemental imports repeat path, collision, quarantine and mapping checks',()=>{
  const original=input({'caller.feature':scenario("def x = call read('nested/helper.feature')")}).project;
  const supplement=(path:string)=>({...original,additions:input({[path]:basic+'\n# -----BEGIN PRIVATE KEY-----'}).project.files});
  expect(()=>project(supplement('../helper.feature'),true)).toThrow();
  expect(()=>project(supplement('Caller.feature'),true)).toThrow();
  expect(()=>project({...original,mappings:['TEST_INPUT_0000000000000000']},true)).toThrow();
  const blocked=project(supplement('nested/helper.feature'),true);
  expect(blocked.files.map(f=>f.migrationState)).toEqual(['DEPENDENCY_BLOCKED','QUARANTINED']);
  expect(blocked.files[1].source).toBeUndefined();
});

test('Articles timestamp preserves CRUD requests and assertion contexts with redacted print',async()=>{
  const url="url 'https://demo.invalid'";
  const lines=(...steps:string[])=>steps.map(s=>/^(?:@|Scenario:|Feature:)/.test(s)?s:'* '+s).join('\n');
  const login="def loginResult = call read('login-helper.feature')",
    base='url baseUrl',path="path 'api','articles',articleSlug",
    auth="header Authorization = 'Bearer ' +loginResult.authToken",
    get=[base,path,'method get'],del=[base,path,auth,'method delete',
    'status 204'],title='match response.article.title == articleTitle',desc='match response.article.description == articleDescription';
  const page=(offset:number)=>[url,"path 'api','articles'",
    'param limit = 5',
    'param offset = '+offset,'method GET',
    'status 200',"match response.articles == '#array'",
    'assert response.articles.length <=5'];
  const source=lines('Feature: Articles',
    '@ignore',
    'Scenario: First',...page(0),'Scenario: Second',...page(5),'@Current',
    'Scenario: By slug',url,"path 'api','articles'",
    'param limit = 1',
    'param offset = 0',
    'method get',
    'status 200',
    'assert response.articles.length > 0',"match response.articles[0].slug == '#string'",
    'def articleSlug = response.articles[0].slug',url,path,'method get',
    'status 200',
    'match response.article.slug == articleSlug',
    'Scenario: CRUD',login,"def articleTitle = 'Demo' +Date.now()",
    "def articleDescription = 'First'",
    base,"path 'api','articles'",
    auth,`request
"""
{"article":{"title":'#(articleTitle)',"description":'#(articleDescription)',"body":'Synthetic',"tagList":[]}}
"""`,'method post',
    'status 201',title,"match response.article.slug == '#string'",
    'assert response.article.slug.length > 0',
    'def articleSlug = response.article.slug',...get,'status 200',
    'match response.article.slug == articleSlug',title,"def articleDescription = 'Second'",
    base,path,auth,"request {article:{description:'#(articleDescription)'}}",
    'method put',
    'status 200',desc,...get,'status 200',desc,"print 'Updated:', response.article",
    ...del,...get,'status 404',
    'Scenario: Cleanup',"def articleSlug = 'demo'",
    "def expectedTitle = 'Demo'",
    login,...get,'status 200',
    'match response.article.title == expectedTitle',"match response.article.author.username == 'tester'",
    ...del,...get,'status 404');

  const projectFiles={'articles.feature':source,'login-helper.feature':lines('Feature: Login','Scenario: Get',base,'method post','status 200','def authToken = response.user.token')};
  const prepared=await prepare(projectFiles);
  const caller=prepared.file('articles.spec.ts');
  expect(caller.content.match(/Date\.now\(\)/g)).toHaveLength(1);
  expect(caller.content.match(/await request\.(get|post|put|delete)\(/g)).toHaveLength(13);
  expect(caller.content).toContain('test.skip("CRUD"');
  const report=await prepared.check();
  expect(report.typescript.diagnostics).toEqual([]);
  const assertions=report.assertions.filter(a=>a.source==='articles.feature');
  expect(assertions).toHaveLength(29);
  expect(assertions.every(a=>a.generatedLines.length>0)).toBe(true);
  expect(assertions.filter(a=>a.status==='MATCHED')).toHaveLength(29);
  expect(report.steps.filter(s=>s.source==='articles.feature' && s.status!=='MATCHED')).toEqual([]);
  expect(caller.content).toContain('Karate print L');
  expect(caller.content).not.toContain('Updated:');
  const unsafe=await prepare({...projectFiles,'articles.feature':source.replace("print 'Updated:', response.article","print custom()")});
  const partial=await unsafe.check();
  expect(partial.steps.filter(s=>s.source==='articles.feature' && s.status!=='MATCHED').map(s=>[s.command,s.status])).toEqual([
    ['print','UNSUPPORTED'],['status','PARTIALLY_CONVERTED'],['status','PARTIALLY_CONVERTED']
  ]);
  const control=await prepare({...projectFiles,'articles.feature':source.replace("* print 'Updated:', response.article",'')});
  const clean=await control.check();
  expect(clean.assertions.filter(a=>a.source==='articles.feature' && a.status==='MATCHED')).toHaveLength(29);
  expect(report.runtimeVerification).toBe('NOT_PERFORMED');
},30000);


test.each(['standard','fixture','api-client'] as const)('keeps unsupported helper writes out of caller parity in %s',async profile=>{
  const p=await prepare({...shared,'common/lookup.feature':shared['common/lookup.feature'].replace(
    '* method get','* def body = {n:1}\n* set body.n = 2\n* request body\n* method post'
  ),'independent.feature':basic},profile);
  const report=await p.check();
  expect(report.status).not.toBe('STRUCTURALLY_VALID');
  expect(report.assertions.filter(a=>a.status==='MATCHED').map(a=>a.source)).toEqual(['independent.feature']);
  expect(report.unresolvedItems.length).toBeGreaterThan(0);
},30000);



test.each(['standard','fixture','api-client'] as const)('helper preserves rebinding and document fields in %s',async profile=>{
  const p=await prepare({
    'caller.feature':scenario("def result = call read('shared.feature')",'match result.n == 3','match result.data.code == 3'),
    'shared.feature':scenario('def n = 2','def n = n + 1','def data =\n"""\n{code: "#(n)"}\n"""')
  },profile);
  const r=await p.check();
  expect(r.typescript.diagnostics).toEqual([]);
  expect(r.metrics.assertions).toMatchObject({matched:2,total:2});
  expect(p.file('shared').content).toContain('n: v4_n');
},30000);

