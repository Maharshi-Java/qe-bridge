import { readFileSync } from 'node:fs';
import { once } from 'node:events';
import type { Server } from 'node:http';
import { afterAll, beforeAll, expect, test, vi } from 'vitest';
import { createApp, type AccessEvent, type ApiOptions } from '../backend/src/app.js';
import { limits } from '../backend/src/contracts.js';

const servers: Server[] = [];
const events: AccessEvent[] = [];
const input = {
  filename: 'demo.feature',
  source: "Feature: Catalog\nScenario: Items\n* url 'https://demo.invalid'\n* method get\n* status 200",
};
const unresolved = { ...input, source: input.source + '\n* match response contains deep { id: 3 }' };
const assisted = { ...unresolved, mode: 'ai-assisted', aiOptIn: true, dataClassification: 'synthetic' };
const environment = {
  AI_ENABLED: 'true', GROQ_API_KEY: 'gsk_synthetic-transport-only', AI_MAX_RETRIES: '0',
  QE_CORS_ORIGINS: 'http://localhost:4555',
};

const transport = vi.fn<typeof fetch>(async (_url, init) => {
  const request = JSON.parse(JSON.parse(String(init?.body)).messages[1].content);
  return Response.json({ choices: [{
    finish_reason: 'stop', message: { role: 'assistant', content: JSON.stringify({
      mappings: [{
        itemId: request.itemId, stepId: request.stepId, assertionIds: [request.assertionId],
        fragment: 'expect(body).toMatchObject({id:3});',
        assertionMappings: [{ assertionId: request.assertionId, statements: [1] }], warnings: [], limitations: [],
      }],
    }) },
  }] });
});

async function listen(options: ApiOptions) {
  const server = createApp({ ...options, log: event => events.push(event) }).listen(0, '127.0.0.1');
  servers.push(server);
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Loopback server unavailable');
  return `http://127.0.0.1:${address.port}/api/`;
}
let base: string;
beforeAll(async () => { base = await listen({ environment, transport }); });
afterAll(async () => {
  await Promise.all(servers.map(server => new Promise<void>(resolve => server.close(() => resolve()))));
});

async function post(route: string, body: unknown, root = base) {
  const response = await fetch(root + route, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
  const data = await response.json();
  expect(response.headers.get('x-request-id')).toBe(data.requestId);
  return { status: response.status, data };
}

test('health is safe, request IDs are server generated and CORS is restricted', async () => {
  const health = await fetch(base + 'health', { headers: { 'X-Request-ID': 'untrusted' } });
  const data = await health.json();
  expect(data).toMatchObject({ status: 'healthy', capabilities: { aiEnabled: true } });
  expect(data.requestId).not.toBe('untrusted');
  expect(JSON.stringify(data)).not.toMatch(/synthetic-transport-only|XAI|grok|groq/i);
  const origin = 'http://localhost:4555';
  const allowed = await fetch(base + 'convert', { method: 'OPTIONS', headers: { Origin: origin } });
  expect(allowed.status).toBe(204);
  expect(allowed.headers.get('access-control-allow-origin')).toBe(origin);
  for (const Origin of ['null', 'https://demo.invalid', 'http://localhost:5173']) {
    const denied = await fetch(base + 'health', { headers: { Origin } });
    expect(denied.status).toBe(403);
    expect(denied.headers.has('access-control-allow-origin')).toBe(false);
  }
});

test('parse preserves unexpanded IDs, Examples and unknown step locations', async () => {
  const { status, data } = await post('parse', {
    ...input, source: 'Feature: Test\nBackground:\n* custom x\nScenario Outline: Row\n* status <id>\nExamples:\n| id |\n| 200 |',
  });
  expect(status).toBe(200);
  expect(data.feature.featureId).toBe('demo.feature:feature:1');
  expect(data.feature.background.steps[0].stepId).toBe('demo.feature:feature:1:step:3');
  expect(data.feature.scenarios[0].examples[0].rows[0].examplesRowId).toContain(':scenario:4:row:8');
  expect(data.diagnostics[0]).toMatchObject({ line: 3, code: 'UNSUPPORTED_STEP' });
});

test('default conversion and edited-code validation use deterministic mappings and never contact AI', async () => {
  transport.mockClear();
  const { data, status } = await post('convert', input);
  expect(status).toBe(200);
  expect(data).toMatchObject({ complete: true, mode: 'deterministic', aiOptIn: false });
  expect(data.report.parity.matched).toBe(1);
  expect(data.generatedCode).toContain('response4.status()');
  const valid = await post('validate', { ...input, generatedCode: data.generatedCode });
  expect(valid.data.complete).toBe(true);
  const edit = await post('validate', { ...input, generatedCode: data.generatedCode.replace(/.*status\(\).*/, '') });
  expect(edit.status).toBe(200);
  expect(edit.data.complete).toBe(false);
  expect(edit.data.report.unresolvedItems[0]).toMatchObject({
    category: 'MISSING_ASSERTION', sourceLine: 5, stepId: data.steps[2].stepId,
  });
  const broken = await post('validate', { ...input, generatedCode: data.generatedCode + '\nconst invalid = ;' });
  expect(broken.data.report.status).toBe('INVALID');
  expect(broken.data.report.typescript.syntaxValid).toBe(false);
  const partial = await post('convert', unresolved);
  expect(partial.data.complete).toBe(false);
  expect(partial.data.report.unresolvedItems[0].category).toBe('UNSUPPORTED_ASSERTION');
  expect(transport).not.toHaveBeenCalled();
}, 30000);

test('AI requires explicit opt-in and server enablement, and preserves deterministic results', async () => {
  transport.mockClear();
  const disabled = await listen({ environment: {}, transport });
  const denied = await post('convert', assisted, disabled);
  expect(denied.data.modeWarnings).toEqual(['AI_DISABLED']);
  const missing = await listen({ environment: { AI_ENABLED: 'true' }, transport });
  const health = await fetch(missing + 'health');
  expect((await health.json()).capabilities.aiEnabled).toBe(false);
  const fallback = await post('convert', assisted, missing);
  expect(fallback.data.report.ai.warnings).toContain('CONFIGURATION');
  expect(transport).not.toHaveBeenCalled();
  const result = await post('convert', assisted);
  expect(transport).toHaveBeenCalledTimes(1);
  expect(result.data.report.ai.accepted).toHaveLength(1);
  expect(result.data.report.humanReviewRequired).toBe(true);
  expect(result.data.report.origins.at(-1).origin).toBe('AI_ASSISTED');
  expect(result.data.deterministic.generatedCode).toContain('Unsupported step');
  expect(result.data.generatedCode).toContain('toMatchObject');
  expect(JSON.stringify(result.data)).not.toMatch(/synthetic-transport-only|karate_mapping/);
}, 30000);

test('provider failure is a successful HTTP response with safe, incomplete output', async () => {
  transport.mockResolvedValueOnce(new Response('never-return-this', { status: 401 }));
  const { status, data } = await post('convert', assisted);
  expect(status).toBe(200);
  expect(data.complete).toBe(false);
  expect(data.report.ai.warnings).toEqual(['UNAUTHORIZED']);
  expect(data.generatedCode).toContain('Unsupported step');
  expect(JSON.stringify(data)).not.toContain('never-return-this');
}, 15000);

test('bounded batches preserve order, failures and unresolved cross-file calls', async () => {
  const other = { filename: 'other.feature', source: "Feature: Call\nScenario: Use\n* call read('demo.feature')" };
  const batch = await post('convert', { files: [input, { filename: 'bad.feature', source: 'Scenario: Bad' }, other, input] });
  expect(batch.status).toBe(200);
  expect(batch.data.summary).toMatchObject({ total: 4, succeeded: 2, failed: 2, incomplete: 1 });
  expect(batch.data.results.map((r: { filename: string }) => r.filename))
    .toEqual(['demo.feature', 'bad.feature', 'other.feature', 'demo.feature']);
  expect(batch.data.results[1].error.code).toBe('INVALID_KARATE');
  expect(batch.data.results[2].unresolvedDependencies[0].line).toBe(3);
  expect(batch.data.results[2].report.unresolvedItems[0].stepId).toContain('other.feature');
  expect(batch.data.results[3].error.code).toBe('DUPLICATE_FILENAME');
}, 20000);

test('request validation rejects malformed requests and unsafe references', async () => {
  const cases: [string, unknown, number, string][] = [
    ['parse', '{"bad"', 400, 'INVALID_JSON'],
    ['parse', {}, 400, 'INVALID_SCHEMA'],
    ['parse', { ...input, filename: '../demo.feature' }, 400, 'UNSAFE_FILENAME'],
    ['parse', { ...input, filename: 'https://demo.invalid/demo.feature' }, 400, 'UNSAFE_FILENAME'],
    ['parse', { ...input, source: ' ' }, 400, 'EMPTY_INPUT'],
    ['parse', { ...input, source: 'Scenario: Missing' }, 422, 'INVALID_KARATE'],
    ['convert', { ...input, mode: 'anything' }, 400, 'UNSUPPORTED_MODE'],
    ['convert', { ...assisted, aiOptIn: false }, 400, 'AI_OPT_IN_REQUIRED'],
    ['convert', { ...assisted, apiKey: 'synthetic' }, 400, 'INVALID_SCHEMA'],
    ['convert', { ...assisted, providerUrl: 'https://demo.invalid' }, 400, 'INVALID_SCHEMA'],
    ['validate', { ...input, generatedCode: 'import "./other";' }, 400, 'UNSAFE_REFERENCE'],
    ['validate', { ...input, generatedCode: '/// <reference path="other.ts" />' }, 400, 'UNSAFE_REFERENCE'],
    ['validate', assisted, 400, 'INVALID_SCHEMA'],
    ['parse', { files: Array(limits.files + 1).fill(input) }, 413, 'TOO_LARGE'],
    ['parse', { ...input, source: 'x'.repeat(limits.sourceBytes + 1) }, 413, 'TOO_LARGE'],
    ['validate', { ...input, generatedCode: 'x'.repeat(limits.generatedBytes + 1) }, 413, 'TOO_LARGE'],
    ['parse', { ...input, source: 'x'.repeat(limits.jsonBytes) }, 413, 'TOO_LARGE'],
  ];
  for (const [route, body, expected, code] of cases) {
    const { status, data } = await post(route, body);
    expect(status, code).toBe(expected);
    expect(data.error.code).toBe(code);
  }
  expect((await fetch(base + 'convert', { method: 'POST', body: 'plain' })).status).toBe(415);
});

test('detected values stay out of responses and access logs', async () => {
  transport.mockClear();
  const marker = 'synthetic-sensitive-marker';
  for (const [route, body] of [
    ['parse', { ...input, source: '# password=' + marker + '\n' + input.source }],
    ['convert', { ...assisted, source: '# API_KEY=' + marker + '\n' + assisted.source }],
    ['validate', { ...input, generatedCode: 'const password = "' + marker + '";' }],
  ] as const) {
    const { status, data } = await post(route, body);
    expect(status).toBe(422);
    expect(data.error.securityFindings[0].redacted).toBe('[REDACTED]');
    expect(JSON.stringify(data)).not.toContain(marker);
  }
  expect(transport).not.toHaveBeenCalled();
  expect(events.length).toBeGreaterThan(0);
  expect(JSON.stringify(events)).not.toMatch(/sensitive-marker|transport-only|Feature:|demo\.invalid|response4|Authorization/);
  expect(Object.keys(events[0]).sort()).toEqual(['durationMs', 'operation', 'requestId', 'status']);
});
test('validation accepts the existing advanced spec and preserves row-specific mappings', async () => {
  const { status, data } = await post('validate', {
    filename: 'advanced.feature', source: readFileSync('samples/karate/advanced.feature', 'utf8'),
    generatedCode: readFileSync('samples/playwright/advanced.spec.ts', 'utf8'),
  });
  expect(status).toBe(200);
  expect(data.report.parity).toMatchObject({ total: 26, matched: 26 });
  expect(data.report.assertions[0].examplesRowId).toContain('advanced.feature:');
}, 20000);

test('unexpected server errors return only a stable error code and safe message', async () => {
  const root = await listen({ environment: {
    get AI_ENABLED(): string { throw new Error('private-synthetic-message'); },
  }, transport });
  const response = await fetch(root + 'health');
  expect(response.status).toBe(500);
  const data = await response.json();
  expect(data.error.code).toBe('INTERNAL');
  expect(JSON.stringify([data, events])).not.toContain('private-synthetic-message');
});

test('busy conversion slots reject excess work and release after completion', async () => {
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  let entered = 0;
  const root = await listen({
    environment: { ...environment, AI_TIMEOUT_MS: '30000' },
    transport: async () => {
      entered++;
      await gate;
      return new Response(null, { status: 401 });
    },
  });
  const jobs = Array.from({ length: limits.concurrent }, () => post('convert', assisted, root));
  try {
    await vi.waitFor(() => expect(entered).toBe(limits.concurrent), { timeout: 20000 });
    expect((await post('convert', input, root)).status).toBe(429);
    expect((await fetch(root + 'health')).status).toBe(200);
  } finally {
    release();
    await Promise.all(jobs);
  }
  expect((await post('parse', input, root)).status).toBe(200);
}, 35000);

test('outline expansion is bounded before conversion', async () => {
  const rows = '| 1 |\n'.repeat(limits.executions + 1);
  const source = 'Feature: Test\nScenario Outline: Data\n* def id = <id>\nExamples:\n| id |\n' + rows;
  expect((await post('convert', { ...input, source })).status).toBe(413);
});


test('project endpoints stay offline with AI enabled and return only safe inventory', async () => {
  const calls = transport.mock.calls.length;
  const body = { name: 'synthetic', files: [
    { path: 'demo.feature', data: Buffer.from(unresolved.source).toString('base64') },
    { path: '.env', size: 18 },
    { path: 'private.json', data: Buffer.from('password=PROJECT_SENTINEL').toString('base64') },
  ] };
  for (const action of ['import','analyze']) {
    const { status, data } = await post('project/' + action, body);
    expect(status).toBe(200);
    expect(data.project.summary).toMatchObject({ features: 1, blocked: 1, excluded: 1, scenarios: action === 'import' ? 0 : 1 });
    expect(JSON.stringify([data,events])).not.toContain('PROJECT_SENTINEL');
  }
  expect(transport.mock.calls.length).toBe(calls);
  expect((await post('project/import', { ...body, url: 'https://demo.invalid' })).status).toBe(400);
  expect((await post('project/import', { name: 'bad', zip: 'AAAA' })).data.error.code).toBe('INVALID_ARCHIVE');
  expect((await post('project/analyze', { name: 'bad', files: [{ path: '../bad', data: '' }] })).data.error.code).toBe('UNSAFE_PATH');
});


test('project analysis returns revision-scoped dependency planning without Groq calls', async () => {
  const calls = transport.mock.calls.length;
  const files = [
    { path: 'one.feature', data: Buffer.from(input.source + "\n* def x = read('data.json')\n* call read('one.feature')").toString('base64') },
    { path: 'data.json', data: Buffer.from('{}').toString('base64') },
  ];
  const { status, data } = await post('project/analyze', { name: 'plan', files });
  expect(status).toBe(200);
  expect(data.project.dependencies).toMatchObject({ revision: data.project.revision,
    summary: { resolved: 2, cycleGroups: 1, blockedFiles: 1 }, graph: { migrationOrder: ['data.json'] } });
  expect(data.project.complexity).toBe('HIGH');
  expect(transport.mock.calls.length).toBe(calls);
});


test('project conversion requires a fresh revision and scoped opt-in before mocked Groq assistance', {timeout:30000}, async () => {
  const project = { name: 'synthetic', files: [
    { path:'suite/item.feature', data:Buffer.from(unresolved.source).toString('base64') },
    { path:'private/data.json', data:Buffer.from('{"note":"unrelated"}').toString('base64') },
  ] };
  const { data } = await post('project/import', project);
  const body = { project, revision:data.project.revision };
  transport.mockClear();
  expect((await post('project/convert', {...body,revision:'stale'})).status).toBe(409);
  expect((await post('project/convert', {...body,mode:'ai-assisted'})).status).toBe(400);
  const first = await post('project/convert', body);
  expect(first.data.candidate.summary.partial).toBe(1);
  expect(transport).not.toHaveBeenCalled();
  const second = await post('project/convert',{...body,mode:'ai-assisted',aiOptIn:true,dataClassification:'synthetic'});
  expect(second.status).toBe(200);
  const result = second.data.candidate.results[0];
  expect(result.ai.accepted).toHaveLength(1);
  const {files,generatedRevision,provenance} = second.data.candidate;
  const validation = {...body,generatedRevision,provenance,files:files.map(({path,content}:{path:string;content:string})=>({path,content}))};
  const calls = transport.mock.calls.length;
  const checked = await post("project/validate",validation);
  expect(checked.status).toBe(200);
  expect(checked.data.report.assertions.some((a:{origin:string})=>a.origin === "AI_ASSISTED")).toBe(true);
  expect((await post("project/validate",{...validation,provenance:provenance+"x"})).status).toBe(409);
  expect(transport.mock.calls.length).toBe(calls);
  expect(result.deterministic.generatedCode).toBe(first.data.candidate.files.find((f:{kind:string}) => f.kind === 'TEST').content);
  expect(second.data.candidate.files.find((f:{kind:string}) => f.kind === 'TEST').content).toContain('test.skip(');
  expect(JSON.stringify(transport.mock.calls[0][1]?.body)).not.toMatch(/unrelated|suite\/item|demo.invalid/);
});


test('project review verifies AI decisions, restores one baseline, protects other mappings and gates skip release', {timeout:60000}, async()=>{
  const source=unresolved.source+"\n* url 'https://demo.invalid'\n* method get\n* match response contains deep { id: 3 }";
  const project={name:'review',files:[{path:'item.feature',data:Buffer.from(source).toString('base64')}]};
  const revision=(await post('project/import',project)).data.project.revision;
  const converted=await post('project/convert',{project,revision,mode:'ai-assisted',aiOptIn:true,dataClassification:'synthetic'});
  const {candidate:c}=converted.data;
  const files=c.files.map(({path,content}:{path:string;content:string})=>({path,content}));
  const input={project,revision,generatedRevision:c.generatedRevision,provenance:c.provenance,files};
  const calls=transport.mock.calls.length;
  const validation=(await post("project/validate",input)).data.report;
  const exported=await post("project/export/preview",{input,mode:"review",validationId:validation.validationId});
  expect(exported.status).toBe(200);
  const reports=JSON.stringify(exported.data.preview.reports);
  expect(reports).toContain("AI_ASSISTED");
  expect(reports).not.toContain(c.provenance);
  expect(reports).not.toContain("match response contains");
  expect(transport.mock.calls.length).toBe(calls);
  const start=async()=> (await post('project/review',{input,validationId:validation.validationId})).data.review;
  const r=await start();
  type Report=import('../backend/src/review-items.js').ReviewReport;
  function binding({session,version,validationId,generatedRevision,profile}:Report) {
    return {session,version,validationId,revision,generatedRevision,profile};
  }
  const decide=(report:Report,item:Report['items'][number],decision:string)=>post('project/review/decision',{
    ...binding(report),itemId:item.id,fingerprint:item.fingerprint,decision,reason:'Checked synthetic assertion',
    input:decision==='ACCEPTED'?undefined:input});
  const ai=(r as Report).items.filter(i=>i.category==='AI_MAPPING');
  expect(ai).toHaveLength(2);
  const accepted=(await decide(r,ai[1],'ACCEPTED')).data.review;
  const rollback=await decide(accepted,ai[0],'REJECTED');
  expect(rollback.status).toBe(200);
  expect(rollback.data.update.file.content).toContain('Unsupported step at line 6');
  expect(rollback.data.update.file.content).toContain('test.skip(');
  expect(rollback.data.update.report.assertions.filter((a:{origin:string})=>a.origin==='AI_ASSISTED')).toHaveLength(1);
  expect(rollback.data.review.readiness).toBe('NOT_READY');
  let next:Report=await start();
  const skip=next.items.find(i=>i.category==='MIGRATION_SKIP')!;
  expect((await decide(next,skip,'REMOVE_SKIP')).status).toBe(400);
  for (const i of next.items) if (i.category!=='MIGRATION_SKIP') next=(await decide(next,i,'ACCEPTED')).data.review;
  const released=await decide(next,skip,'REMOVE_SKIP');
  expect(released.status).toBe(200);
  expect(released.data.update.file.content).not.toContain('test.skip(');
  expect(released.data.review.counts.stale).toBeGreaterThan(0);
  expect(transport.mock.calls.length).toBe(calls);
});



test('project export provides a verified ZIP only after preview and acknowledgment without Groq', {timeout:30000},async()=>{
  const calls=transport.mock.calls.length;
  const project={name:'demo',files:[{path:'one.feature',data:Buffer.from(input.source).toString('base64')}]};
  const revision=(await post('project/import',project)).data.project.revision;
  const {candidate:c}=(await post('project/convert',{project,revision})).data;
  const validation={project,revision,generatedRevision:c.generatedRevision,
    files:c.files.map(({path,content}:{path:string;content:string})=>({path,content}))};
  const {validationId}=(await post('project/validate',validation)).data.report;
  const body={input:validation,mode:'review',validationId};
  const {preview}=(await post('project/export/preview',body)).data;
  expect(preview.eligible).toBe(true);
  expect((await post('project/export',{...body,previewId:preview.previewId})).status).toBe(400);
  const res=await fetch(base+'project/export',{method:'POST',headers:{'content-type':'application/json'},
    body:JSON.stringify({...body,previewId:preview.previewId,acknowledged:true})});
  expect(res.status).toBe(200);
  expect(res.headers.get('content-disposition')).toContain(preview.filename);
  expect(res.headers.get('content-type')).toContain('application/zip');
  expect((await res.arrayBuffer()).byteLength).toBe(preview.bytes);
  expect(transport.mock.calls.length).toBe(calls);
});



test('ISSUE-001 redacted locations survive synthetic opt-in and recovery without provider calls',async()=>{
  const calls=transport.mock.calls.length;
  const source=input.source+"\r\n* def password = 'SYNTHETIC_SENTINEL'\r\n* def contact = 'sample@example.invalid'\n* match response.id != 7";
  const body={...assisted,source,dataClassification:'synthetic'};
  const blocked=await post('convert',body);
  expect(blocked.status).toBe(422);
  const findings=blocked.data.error.securityFindings;
  expect(findings[0]).toMatchObject({filename:input.filename,line:6,category:'PASSWORD',severity:'HIGH',blocking:true,
    status:'BLOCKING',excerpt:'L6 [REDACTED]',policy:{local:'BLOCKED',groq:'BLOCKED',export:'BLOCKED',runtime:'NOT_AUTHORIZED'}});
  expect(findings[1]).toMatchObject({line:7,category:'PERSONAL_DATA',pattern:'EMAIL'});
  expect(new Set(findings.map((f:{id:string})=>f.id)).size).toBe(findings.length);
  const parsed=(await post("parse",{...input,source})).data.error.securityFindings;
  expect(parsed).toEqual(findings.map((f:object)=>({...f,declaredClassification:"unspecified"})));
  expect(findings[0]).toMatchObject({declaredClassification:"synthetic",risk:"POTENTIAL_CREDENTIAL"});
  expect(findings[1].risk).toBe("POSSIBLE_PERSONAL_INFORMATION");
  expect(JSON.stringify([blocked.data,events])).not.toMatch(/SYNTHETIC_SENTINEL|sample@example/);
  const clean={...input,source:input.source+"\n* def username = 'demo.user_42'"};
  expect((await post('parse',clean)).status).toBe(200);
  expect((await post('convert',clean)).status).toBe(200);
  expect((await post('convert',{...body,source:clean.source})).status).toBe(200);
  expect(transport.mock.calls.length).toBe(calls);
},30000);



test('ISSUE-001 distinguishes ambiguous and high-risk signals from ordinary user identifiers',async()=>{
  const calls=transport.mock.calls.length;
  const source=input.source+"\n# Basic example\n# -----BEGIN PRIVATE KEY-----\n* def username = 'demo_user.42'";
  const {data}=await post('convert',{...assisted,source,dataClassification:'approved-sanitized'});
  expect(data.error.securityFindings).toMatchObject([
    {risk:'UNCERTAIN',category:'TOKEN',line:6,declaredClassification:'approved-sanitized',blocking:true},
    {risk:'HIGH_RISK_PATTERN',category:'PRIVATE_KEY',severity:'CRITICAL',line:7,blocking:true},
  ]);
  expect(JSON.stringify(data)).not.toContain('BEGIN PRIVATE KEY');
  expect(transport.mock.calls.length).toBe(calls);
});


test('ISSUE-002 converts locally, preserves checks and never sends the original to Groq',async()=>{
  const source="Feature: Demo\nBackground:\n* def email = 'alice@example.invalid'\n* url 'https://demo.invalid'\n"+
    ["Signup","Duplicate"].map(name=>"Scenario: "+name+"\n* def password = 'SYNTHETIC_ONLY'\n* header Authorization = 'Bearer SYNTHETIC_TEST'\n* request {email:'#(email)',password:'#(password)',count:2}\n* method post\n* match response.email == email\n* match response.id != 4").join("\n");
  const before=transport.mock.calls.length;
  const body={...input,source,parameterize:true};
  const res=await post('convert',{...assisted,...body});
  expect(transport.mock.calls.length).toBe(before);
  expect(JSON.stringify(res.data)).not.toMatch(/alice@|SYNTHETIC_ONLY|SYNTHETIC_TEST/);
  expect(res.data.error).toBeUndefined();
  expect(res.data.remediations).toHaveLength(5);
  const [email,password]=res.data.remediations;
  expect(email.references.filter((r:{assertionId?:string})=>r.assertionId)).toHaveLength(2);
  expect(email.policy.groq).toBe('BLOCKED');
  expect(password.reviewReason).toBe('CONFIRM_RELATIONSHIP');
  expect(res.data.environmentExample.split('\n')).toContain(email.variable+'=');
  expect(res.data.report.typescript.typeValid).toBe(true);
  expect(res.data.generatedCode).toContain('Missing required configuration');
  expect(res.data.generatedCode.match(/process.env.TEST_EMAIL/g)).toHaveLength(2);
  expect(res.data.report.parity.matched).toBe(2);
  expect((await post('convert',body)).data.generatedCode).toBe(res.data.generatedCode);
  expect((await post('validate',{...body,generatedCode:res.data.generatedCode})).data.report.parity.matched).toBe(2);
  expect((await post('parse',{...body,source:source+"\n* def password = 123"})).status).toBe(422);
},30000);


test('authorization scanner allows local response bindings and keeps authentication context out of Groq',async()=>{
  const calls=transport.mock.calls.length;
  const source=input.source+"\n* def authToken = response.token\n* header Authorization = 'Bearer ' + authToken\n* method get\n* match response.id != 4";
  const {data}=await post('convert',{...assisted,source});
  expect(data.ok).toBe(true);
  expect(data.report.securityFindings).toEqual([]);
  expect(data.report.ai.attempted).toBe(false);
  expect(data.report.typescript.typeValid).toBe(true);
  expect(data.steps.find((s:{line:number})=>s.line===7).status).toBe('CONVERTED');
  for(const scheme of ['Basic','Bearer']){
    const blocked=await post('convert',{...assisted,source:input.source+"\n* header Authorization = '"+scheme+" SYNTHETIC_ONLY'"});
    expect(blocked.status).toBe(422);
    expect(blocked.data.error.securityFindings).toHaveLength(1);
    expect(JSON.stringify(blocked.data)).not.toContain('SYNTHETIC_ONLY');
  }
  expect(transport.mock.calls.length).toBe(calls);
},30000);

test('admit descriptive authorization prose through parse, analyze and conversion',async()=>{
  const source="Feature: Demo\n\nScenario: Extract the user from bearer token\n* url 'https://demo.invalid'\n* method get\n* status 200";
  for(const parameterize of [false,true]){
    const body={...input,source,parameterize};
    expect((await post('parse',body)).status).toBe(200);
    const res=await post('convert',body);
    expect(res.data.complete).toBe(true);
    expect(res.data.report.parity.matched).toBe(1);
  }
  expect((await post('convert',{...input,source:'# Basic checks\n'+source})).data.complete).toBe(true);
  for(const extra of ['# Basic checks Bearer SYNTHETIC_ONLY','# Basic SYNTHETIC_ONLY','# -----BEGIN PRIVATE KEY-----',"* def password = 'SYNTHETIC_ONLY'"]){
    expect((await post('parse',{...input,source:source+'\n'+extra})).status).toBe(422);
  }
});


test('blocked working copies return progress without exposing input or contacting a provider',async()=>{
  const source=input.source+"\n* def email = 'fiction@example.invalid'\n* def password = make(value)";
  const before=transport.mock.calls.length;
  const result=await post('convert',{...assisted,source,parameterize:true});
  expect(result.status).toBe(422);
  expect(result.data.error).toMatchObject({stage:'INPUT',recovery:[{status:'REPLACED',sourceLine:6}],
    securityFindings:[{line:7,category:'PASSWORD',stage:'INPUT',blocking:true}]});
  expect(JSON.stringify(result.data)).not.toMatch(/fiction@|make\(|generatedCode/);
  expect(transport.mock.calls.length).toBe(before);
  const output=await post('validate',{...input,generatedCode:"const password = 'DEMO_ONLY';"});
  expect(output.status).toBe(422);
  expect(output.data.error).toMatchObject({stage:'OUTPUT',securityFindings:[{recoveryAction:'CORRECT_OUTPUT',line:1}]});
  expect(JSON.stringify(output.data)).not.toContain('DEMO_ONLY');
});
