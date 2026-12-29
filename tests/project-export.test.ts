import { createHash } from 'node:crypto';
import { prepareExport } from '../backend/src/export-project.js';
import { unzip } from '../backend/src/archive.js';
import { packageZip } from '../backend/src/package-zip.js';
import { expect, test } from 'vitest';
import { convertProject } from '../backend/src/convert-project.js';
import { project } from '../backend/src/project.js';
import { validateProject } from '../backend/src/validate-project.js';
import { revisionOf } from '../backend/src/provenance.js';
import { review } from '../backend/src/review.js';
import type { Item,ReviewReport,Decision } from '../backend/src/review-items.js';
import type { ValidationRequest } from '../backend/src/validate-project.js';

function input(entries: Record<string,string>) {
  const projectInput = { name: 'synthetic', files: Object.entries(entries).map(([path, text]) =>
    ({ path, data: Buffer.from(text).toString('base64') })) };
  return { project: projectInput, revision: project(projectInput,false).revision };
}

const scenario = (...steps: string[]) => 'Feature: Demo\nScenario: Check\n' + steps.map(s => '* ' + s).join('\n');
const basic = scenario("url 'https://demo.invalid'",'method get','status 200');

function bind(r:ReviewReport) {
  const {session,version,validationId,revision,generatedRevision,profile}=r;
  return {session,version,validationId,revision,generatedRevision,profile};
}
async function prepare(entries:Record<string,string>={'one.feature':basic}) {
  const source=input(entries);
  const c=await convertProject(source,{environment:{}},true);
  const files=c.files.map(({path,content})=>({path,content}));
  const request=()=>({...source,files,generatedRevision:revisionOf(c.revision,c.profile,c.settings,files)});
  return {request,file:files.find(f=>f.path.endsWith('.spec.ts'))!};
}
async function start(input:ValidationRequest,prior?:ReviewReport) {
  const {validationId}=await validateProject(input);
  return (await review('review',{input,validationId,previous:prior && bind(prior)})).review;
}
function decide(r:ReviewReport,i:Item,decision:Decision='ACCEPTED',input?:ValidationRequest) {
  return review('decision',{...bind(r),itemId:i.id,fingerprint:i.fingerprint,decision,reason:'Checked locally',input});
}
async function accept(r:ReviewReport) {
  for (const i of r.items) if (i.status==='PENDING' && i.category!=='MIGRATION_SKIP') r=(await decide(r,i)).review;
  return r;
}

test.each(['standard','fixture','api-client'] as const)('exact reviewed inventory and controlled templates for %s',async profile=>{
  const source=input({'nested/check.feature':scenario("def body = read('../a.json')","url 'https://demo.invalid'",'request body','method post','status 201'),
    'a.json':'{"id":3}','b.csv':'id\n1','c.xml':'<item/>','ignored.js':'throw new Error("never import");'});
  const c=await convertProject({...source,profile,settings:{testDir:'custom/tests',imports:'js'}},{environment:{}},true);
  const request={...source,profile,settings:c.settings,files:c.files.map(({path,content})=>({path,content})),generatedRevision:c.generatedRevision};
  const validation=await validateProject(request);
  expect(validation.typescript.diagnostics).toEqual([]);
  const {preview,zip}=await prepareExport({input:request,validationId:validation.validationId,mode:'review'});
  const files=new Map(unzip(zip).map(e=>[e.path,e.bytes!.toString()]));
  expect(files.size).toBe(preview.fileCount);
  for (const f of c.files) expect(files.get(f.path)).toBe(f.content);
  expect(files.has('custom/tests/nested/check.spec.ts')).toBe(true);
  for (const path of ['helpers/data/a.json.reader.ts','test-data/a.json','test-data/b.csv','test-data/c.xml','README.md',
    'tsconfig.json','.gitignore','migration/conversion-report.json','migration/source-mapping.json']) expect(files.has(path)).toBe(true);
  expect(files.has('clients/api.ts')).toBe(profile==='api-client');
  expect(files.has('fixtures/api.ts')).toBe(profile==='fixture');
  expect(files.has('ignored.js')).toBe(false);
  expect(files.get('.env.example')).toContain('QE_BASE_URL=\n');
  expect(files.get('playwright.config.ts')).toContain('QE_NON_PRODUCTION');
  expect(files.get('playwright.config.ts')).toContain('workers: 1');
  expect(files.get('playwright.config.ts')).not.toContain('placeholder.invalid');
  const pkg=JSON.parse(files.get('package.json')!);
  expect(pkg.private).toBe(true);
  expect(Object.keys(pkg.scripts)).toEqual(['typecheck','list','test','report']);
  expect(Object.keys(pkg.devDependencies)).toEqual(['@playwright/test','@types/node','typescript']);
  const manifest=JSON.parse(files.get('migration/manifest.json')!);
  expect(manifest.runtimeVerification).toBe('NOT_PERFORMED');
  expect(manifest.files).toHaveLength(files.size-1);
  for (const item of manifest.files) {
    const bytes=Buffer.from(files.get(item.path)!);
    expect(item.size).toBe(bytes.length);
    expect(item.sha256).toBe(createHash('sha256').update(bytes).digest('hex'));
  }
},30000);

test('completed package binds exact session, validation, content and preview without exporting comments',async()=>{
  const p=await prepare();
  const input=p.request();
  const pending=await start(input);
  const body={input,mode:'review-completed',validationId:pending.validationId,review:bind(pending)};
  expect((await prepareExport(body)).preview.eligible).toBe(false);
  const done=(await review('complete',{...bind(await accept(pending)),input})).review;
  await expect(prepareExport(body)).rejects.toMatchObject({code:'STALE_PROJECT'});
  body.review=bind(done);
  const {preview}=await prepareExport(body);
  expect(preview.eligible).toBe(true);
  expect(JSON.stringify(preview.reports)).not.toContain('Checked locally');
  const out=await prepareExport({...body,previewId:preview.previewId},true);
  expect(out.zip.length).toBe(preview.bytes);
  await expect(prepareExport({...body,previewId:'wrong'},true)).rejects.toMatchObject({code:'STALE_PROJECT'});
  p.file.content+='\n// modified';
  await expect(prepareExport(body)).rejects.toMatchObject({code:'STALE_PROJECT'});
  await expect(prepareExport({...body,input:p.request()})).rejects.toMatchObject({code:'STALE_PROJECT'});
},30000);

test('review package reports absent data and unresolved steps and preserves skips',async()=>{
  const p=await prepare({'one.feature':scenario("def x = read('data.json')","url 'https://demo.invalid'",'method get','status 200','custom unexpected'),
    'data.json':'{}'});
  const input=p.request();
  input.files.splice(input.files.findIndex(f=>f.path==='test-data/data.json'),1);
  input.generatedRevision=p.request().generatedRevision;
  const {validationId}=await validateProject(input);
  const body={input,mode:'review',validationId};
  const {preview}=await prepareExport(body);
  expect(preview.warnings.join(' ')).toContain('test-data/data.json');
  expect(JSON.stringify(preview.reports)).not.toContain('custom unexpected');
  const request={...body,previewId:preview.previewId};
  await expect(prepareExport(request,true)).rejects.toBeDefined();
  const {zip}=await prepareExport({...request,acknowledged:true},true);
  expect(unzip(zip).some(e=>e.path.endsWith('.spec.ts') && e.bytes!.toString().includes('test.skip('))).toBe(true);
},30000);

test('rejects unexpected files, credentials, unsafe imports, arbitrary changes and client metadata',async()=>{
  const p=await prepare();
  for (const snippet of ['const password="SYNTHETIC_SENTINEL";','import x from "unapproved";','throw new Error("never run");']) {
    p.file.content=snippet;
    const input=p.request();
    const {validationId}=await validateProject(input);
    await expect(prepareExport({input,validationId,mode:'review'})).rejects.toMatchObject({code:'SECURITY_REVIEW'});
  }
  await expect(prepareExport({input:{...p.request(),profile:'bogus'},validationId:'bad',mode:'review'})).rejects.toMatchObject({code:'INVALID_PROFILE'});
  await expect(prepareExport({input:p.request(),mode:'review',validationId:'bad',filename:'../bad'})).rejects.toBeDefined();
},30000);

test('archive enforces safe paths, report scanning, count, bytes and normalized conflicts',()=>{
  const file={path:'one.ts',content:'// safe'};
  for (const path of ['../a.ts','C:/a.ts','/a.ts','a.zip','node_modules/b.ts','a.js','dir/.env']) {
    expect(()=>packageZip([{...file,path}])).toThrow();
  }
  expect(()=>packageZip([file,{...file,path:'ONE.ts'}])).toThrow();
  expect(()=>packageZip([{path:'migration/report.json',content:'{"password":"SYNTHETIC_SENTINEL"}'}])).toThrow();
  expect(()=>packageZip(Array(1153).fill(file))).toThrow();
  expect(()=>packageZip([{...file,content:'a'.repeat(16777217)}])).toThrow();
});

test('blocks nested package controls even when supplied as JSON data',async()=>{
  const p=await prepare({'one.feature':basic,'nested/package.json':'{"scripts":{"preinstall":"never run"}}'});
  const input=p.request();
  const {validationId}=await validateProject(input);
  await expect(prepareExport({input,mode:'review',validationId})).rejects.toMatchObject({code:'SECURITY_REVIEW'});
},30000);



test('ISSUE-002 project parameterization survives dependency validation, review and export',async()=>{
  const entries={'a.feature':scenario("def payload = read('data.json')","url 'https://demo.invalid'","request payload","method post","status 201","match response.email == payload.email"),
    'data.json':'{"email":"alice@example.invalid","password":"SYNTHETIC_ONLY"}',
    'nested/a.feature':scenario("def email = 'alice@example.invalid'","url 'https://demo.invalid'","method get","match response.email == email")};
  const original={...input(entries).project,parameterize:true};
  const revision=project(original,true).revision;
  expect(project({...original,parameterize:false},true).revision).not.toBe(revision);
  const updated={...input({...entries,'data.json':entries['data.json'].replace('alice','avery')}).project,parameterize:true};
  expect(project(updated,true).revision).not.toBe(revision);
  const c=await convertProject({project:original,revision},{environment:{}});
  expect(c.remediations).toHaveLength(3);
  expect(c.remediations.every(r=>r.generated.length)).toBe(true);
  const request={project:original,revision,files:c.files.map(({path,content})=>({path,content})),generatedRevision:c.generatedRevision};
  const v=await validateProject(request);
  expect(v.typescript.diagnostics).toEqual([]);
  expect(v.metrics.assertions.matched).toBe(3);
  expect(v.metrics.dependencies.coverage).toBe(1);
  expect((await start(request)).items.filter(i=>i.category==='PARAMETER')).toHaveLength(3);
  const removed=request.files.map(f=>f.path!=='.env.example'?f:{...f,content:'QE_BASE_URL=\nQE_NON_PRODUCTION=\n'});
  const changed=await validateProject({...request,files:removed,generatedRevision:revisionOf(revision,c.profile,c.settings,removed)});
  expect(changed.validationId).not.toBe(v.validationId);
  expect(changed.remediations.every(r=>r.status==='MANUAL_REVIEW_REQUIRED')).toBe(true);
  expect(changed.metrics.configuration.missing).toBeGreaterThan(0);
  const {zip}=await prepareExport({input:request,validationId:v.validationId,mode:'review'});
  const files=new Map(unzip(zip).map(e=>[e.path,e.bytes!.toString()]));
  expect(files.has('migration/remediation-report.json')).toBe(true);
  const evidence=JSON.parse(files.get('migration/remediation-report.json')!);
  expect(evidence.items.find((i:{source:string})=>i.source==='nested/a.feature').references)
    .toContainEqual(expect.objectContaining({assertionId:expect.any(String)}));
  expect([...files.keys()].some(path=>/(^|\/)\.env$/i.test(path))).toBe(false);
  expect(files.get('.gitignore')?.split('\n')).toEqual(expect.arrayContaining(['.env','!.env.example']));
  expect(files.get('README.md')).toContain('Never upload or commit .env');
  expect(files.get('.env.example')?.trim().split('\n')).toEqual([...new Set(c.configuration.variables)].map(n=>n+'='));
  for(const name of c.configuration.variables) expect(files.get('README.md')).toContain(name);
  for(const r of c.remediations) expect(files.get('.env.example')).toContain(r.variable+'=\n');
  expect(JSON.stringify([c,v,...files.values()])).not.toMatch(/alice@|SYNTHETIC_ONLY/);
  const mixed={...input({...entries,'bad.feature':basic+'\n# -----BEGIN PRIVATE KEY-----'}).project,parameterize:true};
  const other=await convertProject({project:mixed,revision:project(mixed,true).revision},{environment:{}});
  expect(other.summary.blocked).toBe(1);
  expect(other.summary.tests).toBe(2);
},60000);


test('ISSUE-002 preserves config binding, helper arguments, returns and outline executions',async()=>{
  const entries={'karate-config.js':"function fn() {\nvar config = {};\nconfig.contact = 'alice@example.invalid';\nreturn config;\n}",
    'helper.feature':scenario('def result = name'),
    'signup.feature':scenario("def account = call read('helper.feature') {name:'bob@example.invalid'}","url 'https://demo.invalid'",
      "request {email:'#(contact)',name:'#(account.result)'}","method post","match response.email == contact"),
    'data.feature':"Feature: Cases\nScenario Outline: Signup\n* def email = '<mail>'\n* url 'https://demo.invalid'\n* method get\n* match response.email == email\nExamples:\n| mail |\n| a@example.invalid |\n| b@example.invalid |"};
  const original={...input(entries).project,parameterize:true};
  const revision=project(original,true).revision;
  const c=await convertProject({project:original,revision},{environment:{}});
  expect(c.remediations).toHaveLength(4);
  expect(c.summary.helpers).toBe(1);
  expect(c.summary.unresolvedDependencies).toBe(0);
  expect(c.remediations.filter(r=>!r.generated.length).map(r=>r.source)).toEqual([]);
  const request={project:original,revision,files:c.files.map(({path,content})=>({path,content})),generatedRevision:c.generatedRevision};
  const v=await validateProject(request);
  expect(v.typescript.diagnostics).toEqual([]);
  expect(v.metrics.assertions.matched).toBe(3);
  expect(JSON.stringify([c,v])).not.toContain('@example.invalid');
},30000);


test('quarantine propagates through required calls while independent tests convert and export stays gated',async()=>{
  const entries={'helper.feature':basic+"\n* def email = 'hidden@example.invalid'\n* def password = make(value)",
    'middle.feature':scenario("call read('helper.feature')"),'caller.feature':scenario("call read('middle.feature')"),
    'ok.feature':basic,'cycle.feature':scenario("call read('cycle.feature')"),'missing.feature':scenario("call read('missing.feature')")};
  const p={...input(entries).project,parameterize:true};
  const a=project(p,true);
  expect(a.files.find(f=>f.path==='helper.feature')).toMatchObject({migrationState:'QUARANTINED',recovery:[{status:'REPLACED'}]});
  expect(a.files.find(f=>f.path==='helper.feature')?.source).toBeUndefined();
  const c=await convertProject({project:p,revision:a.revision},{environment:{}});
  for(const source of ['caller.feature','middle.feature','cycle.feature','missing.feature']){
    expect(c.results.find(r=>r.source===source)).toMatchObject({status:'BLOCKED',migrationState:'DEPENDENCY_BLOCKED'});
  }
  expect(c.results.find(r=>r.source==='ok.feature')?.migrationState).toBe('CONVERTED');
  expect(c.summary.tests).toBe(1);
  expect(JSON.stringify([a,c])).not.toMatch(/hidden@|make\(value\)/);
  const request={project:p,revision:a.revision,files:c.files.map(({path,content})=>({path,content})),generatedRevision:c.generatedRevision};
  const v=await validateProject(request);
  expect(v.status).toBe('SECURITY_REVIEW');
  await expect(prepareExport({input:request,validationId:v.validationId,mode:'review'}))
    .rejects.toMatchObject({code:'SECURITY_REVIEW',details:{stage:'EXPORT'}});
  const changed={...input({...entries,'caller.feature':scenario("call read('second.feature')")}).project,parameterize:true};
  await expect(validateProject({...request,project:changed})).rejects.toMatchObject({code:'STALE_PROJECT'});
},60000);

test('package checks retain the file and stage without echoing sensitive content',()=>{
  expect(()=>packageZip([{path:'migration/report.json',content:'{"password":"DEMO_ONLY"}'}]))
    .toThrow(expect.objectContaining({code:'SECURITY_REVIEW',details:expect.objectContaining({stage:'EXPORT',path:'migration/report.json'})}));
});

test('review export distinguishes unexpected package files and checks stale evidence',async()=>{
  const {request}=await prepare();
  const v=await validateProject(request());
  const b=request();
  b.files.push({path:'extra.ts',content:'export {};'});
  await expect(validateProject(b)).rejects.toMatchObject({code:'STALE_PROJECT'});
  const updated=request();
  const u=await validateProject(updated);
  expect(u.validationId).not.toBe(v.validationId);
  await expect(prepareExport({input:updated,validationId:v.validationId,mode:'review'})).rejects.toMatchObject({code:'STALE_PROJECT'});
  await expect(prepareExport({input:updated,validationId:u.validationId,mode:'review'}))
    .rejects.toMatchObject({code:'SECURITY_REVIEW',details:{stage:'PACKAGE_INTEGRITY'}});
},60000);


test('descriptive authorization titles survive validation, review and final ZIP rescan',async()=>{
  const title='Extract the user from bearer token';
  const {request}=await prepare({'demo.feature':'# Basic checks\n'+basic.replace('Scenario: Check','Scenario: '+title)});
  const input=request();
  const v=await validateProject(input);
  expect(v.securityFindings).toEqual([]);
  expect(v.metrics.assertions.matched).toBe(1);
  expect((await start(input)).validationId).toBe(v.validationId);
  const {zip}=await prepareExport({input,validationId:v.validationId,mode:'review'});
  const spec=unzip(zip).find(f=>f.path.endsWith('.spec.ts'));
  expect(spec?.bytes?.toString()).toContain(title);
},30000);

test('Conduit static environment mapping reaches helper, caller, parity and review ZIP', async()=>{
  const source=input({
    'karate-config.js':`function fn() {
      var System = Java.type('java.lang.System');
      var browserMode = System.getenv('KARATE_BROWSER');
      karate.configure('logging', {mask:{headers:['Authorization'],jsonPaths:['$.user.password','$.user.token']}});
      if(browserMode=='true'){ karate.configure('driver',{type:'chrome'}); }
      // Ignore unused setup
      return {
        baseUrl: 'https://demo.invalid',
        conduitEmail: System.getenv('CONDUIT_EMAIL'),
        conduitPassword: System.getenv('CONDUIT_PASSWORD')
      };
    }`,
    'login-helper.feature':scenario('url baseUrl',"path 'api','users','login'",
      "request { user: { email: '#(conduitEmail)', password: '#(conduitPassword)' } }",
      'method post','status 200',"match response.user.token == '#string'",
      'assert response.user.token.length > 0','def authToken = response.user.token'),
    'login.feature':scenario("def loginResult = call read('login-helper.feature')",'url baseUrl',
      "header Authorization = 'Bearer ' + loginResult.authToken",'method get','status 200',
      'assert response.user.email == conduitEmail')
  });
  const inventory=project(source.project,true);
  expect(inventory.summary.blocked).toBe(0);
  expect(inventory.choices).toEqual([]);
  expect(inventory.dependencies?.summary.missing).toBe(0);
  const c=await convertProject(source,{environment:{}});
  expect(c.results.map(f=>[f.source,f.reason]).filter(([s])=>!c.results.find(f=>f.source===s)?.output)).toEqual([]);
  const helper=c.files.find(f=>f.kind==='HELPER')!.content;
  expect(helper).toContain('process.env.CONDUIT_PASSWORD');
  expect(helper).toContain('process.env.CONDUIT_EMAIL');
  expect(helper).toContain('toBeGreaterThan(0)');
  expect(c.files.find(f=>f.kind==='TEST')?.content).toContain('process.env.CONDUIT_EMAIL');
  const request={...source,files:c.files.map(({path,content})=>({path,content})),generatedRevision:c.generatedRevision};
  const v=await validateProject(request);
  expect(v.typescript.diagnostics).toEqual([]);
  expect(v.metrics.assertions).toMatchObject({total:5,matched:5});
  const {zip}=await prepareExport({input:request,validationId:v.validationId,mode:'review'});
  const files=new Map(unzip(zip).map(e=>[e.path,e.bytes!.toString()]));
  expect(files.get('.env.example')).toContain('CONDUIT_PASSWORD=\n');
  expect(files.get('README.md')).not.toContain('CONDUIT_PASSWORD=');
  expect(files.has('karate-config.js')).toBe(false);
},30000);
