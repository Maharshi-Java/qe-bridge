import { fileURLToPath } from 'node:url';
import { failure,readInput } from '../../backend/src/contracts.js';
import { project } from '../../backend/src/project.js';
import { prepareExport } from '../../backend/src/export-project.js';
import { review } from '../../backend/src/review.js';
import { validateProject } from '../../backend/src/validate-project.js';
import { convertProject } from '../../backend/src/convert-project.js';
import { readFile } from 'node:fs/promises';
import { test, expect, type Page } from '@playwright/test';
import { convertKarate, migrateKarate, validateConversion, MockAIProvider } from '@qe-bridge/conversion-core';

const example = "Feature: Example\nScenario: Get one\n* url 'https://demo.invalid'\n* method get\n* status 200";
const unknown = example + '\n* custom operation';
const file = (name: string, source = example) => ({ name, mimeType: 'text/plain', buffer: Buffer.from(source) });

async function open(page: Page, enabled = false, offline = false) {
  const modes: string[] = [];
  const failures: string[] = [];
  page.on('pageerror', error => failures.push(error.name));
  await page.route('http://127.0.0.1:3000/api/**', async route => {
    const request = route.request();
    const action = request.url().split('/').at(-1);
    if (offline) return route.abort();
    const respond = (json: object) => route.fulfill({ json, headers: { 'access-control-allow-origin': '*' } });
    if (action === 'health') return respond({ ok: true, capabilities: { aiEnabled: enabled, limits: { files: 5, sourceBytes: 65536 } } });
    const { filename, source, mode, aiOptIn, dataClassification, generatedCode } = request.postDataJSON();
    if (action === 'parse') return respond({ ok: true, operation: action, summary: { scenarios: 1, steps: 3 }, diagnostics: [] });
    if (filename === 'failed.feature') return respond({ ok: false, error: { code: 'INVALID_KARATE', message: 'internal-stack' } });
    if (filename === 'sensitive.feature') return respond({ ok: false, error: { code: 'SECURITY_REVIEW' } });
    if (action === 'validate') {
      const original = convertKarate(source, filename);
      if (!original.ok) throw new Error('Invalid fixture');
      const report = validateConversion(original, { code: generatedCode });
      return respond({ ok: true, operation: action, report, complete: report.status === 'STRUCTURALLY_VALID' });
    }
    modes.push(mode);
    const provider = new MockAIProvider(r => ({ mappings: [{
      itemId: r.itemId, stepId: r.stepId, assertionIds: [r.assertionId],
      fragment: 'expect(body).toMatchObject({id:3});', warnings: [], limitations: [],
      assertionMappings: [{ assertionId: r.assertionId, statements: [1] }],
    }] }));
    const result = await migrateKarate(source, { filename, enabled: aiOptIn && enabled,
      provider: filename === 'timeout.feature' ? { propose: async () => ({ ok: false, reason: 'TIMEOUT' }) } : provider,
      dataClassification });
    if (!result.ok) return respond({ ok: false, error: { code: 'INVALID_KARATE' } });
    return respond({
      ...result.conversion, ok: true, operation: action, modeWarnings: [], generatedCode: result.code,
      complete: result.report.status === 'STRUCTURALLY_VALID', report: result.report,
    });
  });
  await page.goto('/');
  await expect(page.getByTestId('source').locator('.monaco-editor')).toBeVisible();
  if (!offline) await expect(page.getByText('Structurally valid', { exact: true })).toBeVisible();
  return { modes, failures };
}

async function replace(page: Page, side: 'source' | 'output', text: string) {
  await page.getByTestId(side).locator('.view-lines').click({ position: { x: 30, y: 8 } });
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.insertText(text);
}

test('deterministic sample, parse, linked assertions, copy and downloads', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const state = await open(page);
  expect(state.modes).toEqual(['deterministic']);
  await expect(page.getByRole('button', { name: 'AI-Assisted' })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Deterministic Only' })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'Parse' }).click();
  await expect(page.getByText(/Parsed 1 scenarios/)).toBeVisible();
  await page.getByRole('button', { name: /^Assertions/ }).click();
  await expect(page.getByRole('row')).toHaveCount(3);
  await expect(page.getByText('Matched', { exact: true })).toHaveCount(2);
  await page.getByRole('cell').getByText('L10', { exact: true }).first().click();
  await expect(page.getByTestId('source').locator('.selected-text').first()).toBeVisible();
  await page.getByRole('row').nth(1).getByRole('cell').nth(2).getByRole('button').first().click();
  await expect(page.getByTestId('output').locator('.selected-text').first()).toBeVisible();
  await page.getByRole('button', { name: 'Copy', exact: true }).click();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toContain('request.get');
  for (const [label, name] of [['Download', 'items.spec.ts'], ['Report JSON', 'items.report.json']]) {
    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: label, exact: true }).click();
    const artifact = await download;
    expect(artifact.suggestedFilename()).toBe(name);
    const contents = await readFile(await artifact.path(), 'utf8');
    if (label === 'Report JSON') {
      expect(JSON.parse(contents)).toMatchObject({
        filename: 'items.feature', report: { parity: { matched: 2, total: 2 }, status: 'STRUCTURALLY_VALID' },
      });
    } else {
      const clipboard = await page.evaluate(() => navigator.clipboard.readText());
      expect(contents.replaceAll('\r\n', '\n')).toBe(clipboard.replaceAll('\r\n', '\n'));
    }
  }
  expect(state.failures).toEqual([]);
});

test('multi-file upload keeps independent successes, partial results and failures', async ({ page }) => {
  await open(page);
  await page.getByLabel('Feature files').setInputFiles([
    file('one.feature'), file('two.feature', unknown), file('failed.feature'), file('one.feature'),
  ]);
  await expect(page.getByText(/already open/)).toBeVisible();
  await page.getByRole('button', { name: 'Convert all' }).click();
  await expect(page.getByRole('button', { name: /failed.feature Request failed/ })).toBeVisible();
  await page.getByRole('button', { name: /two.feature Incomplete/ }).click();
  await page.getByRole('button', { name: /^Unresolved/ }).click();
  await expect(page.getByText('Deterministic unresolved')).toBeVisible();
  await expect(page.locator('article code')).toContainText('custom operation');
  let acknowledged = false;
  page.once('dialog', async d => { acknowledged = d.message().includes('Manual migration'); await d.dismiss(); });
  await page.getByRole('button', { name: 'Download', exact: true }).click();
  expect(acknowledged).toBe(true);
  await page.getByRole('button', { name: /failed.feature Request failed/ }).click();
  await expect(page.locator('.banner[role=alert]')).toContainText('Invalid Karate');
  await expect(page.locator('body')).not.toContainText('internal-stack');
  await page.getByRole('button', { name: /one.feature Structurally valid/ }).click();
  await expect(page.getByText('TypeScript passed')).toBeVisible();
});

test('source edits invalidate stale results and output edits require revalidation', async ({ page }) => {
  const { failures } = await open(page);
  await replace(page, 'source', example);
  await expect(page.getByRole('button', { name: 'Copy', exact: true })).toBeDisabled();
  await expect(page.getByText('TypeScript passed')).toHaveCount(0);
  await page.getByRole('button', { name: 'Convert', exact: true }).click();
  await expect(page.getByText('TypeScript passed')).toBeVisible();
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await replace(page, 'output', 'const broken = ;');
  await expect(page.getByText('Unvalidated', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Revalidate' }).click();
  await expect(page.getByText('TypeScript failed')).toBeVisible();
  await page.getByRole('button', { name: /^Diagnostics/ }).click();
  await expect(page.locator('.diagnostics')).toContainText('TS');
  expect(failures).toEqual([]);
});

test('AI is opt-in for each revision, and cancel never transmits a conversion', async ({ page }) => {
  const { modes } = await open(page, true);
  await page.getByLabel('Feature files').setInputFiles(file('row.feature', example + '\n* match response contains deep { id: 3 }'));
  await page.getByRole('button', { name: 'AI-Assisted' }).click();
  await expect(page.getByText(/enterprise-approved AI provider/)).toBeVisible();
  const convert = page.getByRole('button', { name: 'Convert', exact: true });
  page.once('dialog', d => d.dismiss());
  await convert.click();
  expect(modes).toEqual(['deterministic']);
  page.once('dialog', d => d.accept());
  await convert.click();
  await expect(page.getByText(/Human review is required/)).toBeVisible();
  expect(modes).toEqual(['deterministic', 'ai-assisted']);
  await replace(page, 'source', example);
  let prompted = false;
  page.once('dialog', async d => { prompted = true; await d.dismiss(); });
  await convert.click();
  expect(prompted).toBe(true);
  expect(modes).toHaveLength(2);
});

test('backend unavailability is recoverable and disables AI', async ({ page }) => {
  await open(page, false, true);
  await expect(page.getByRole('button', { name: 'Reconnect' })).toBeEnabled();
  await expect(page.getByRole('button', { name: 'AI-Assisted' })).toBeDisabled();
  await page.getByRole('button', { name: 'Convert', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Retry' })).toBeVisible();
});

test('narrow layout stacks editors, security failures and empty files remain visible', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page);
  const top = await page.getByTestId('source').boundingBox();
  const bottom = await page.getByTestId('output').boundingBox();
  expect(bottom!.y).toBeGreaterThan(top!.y + top!.height);
  await page.getByLabel('Feature files').setInputFiles(file('sensitive.feature'));
  await page.getByRole('button', { name: 'Convert', exact: true }).click();
  await expect(page.locator('.banner[role=alert]')).toContainText('Security check');
  await page.getByLabel('Feature files').setInputFiles(file('empty.feature', ''));
  await expect(page.getByText('Enter Karate source to continue.')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
});
test('provider timeout retains incomplete output and rejected mapping for review', async ({ page }) => {
  await open(page, true);
  await page.getByLabel('Feature files').setInputFiles(file('timeout.feature', example + '\n* match response contains deep { id: 3 }'));
  await page.getByRole('button', { name: 'AI-Assisted' }).click();
  page.once('dialog', d => d.accept());
  await page.getByRole('button', { name: 'Convert', exact: true }).click();
  await expect(page.getByText(/provider timed out/)).toBeVisible();
  await page.getByRole('button', { name: /^Unresolved/ }).click();
  await expect(page.getByText('AI rejected')).toBeVisible();
  page.once('dialog', d => d.accept());
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download', exact: true }).click();
  expect((await download).suggestedFilename()).toBe('timeout.spec.ts');
});

test('assisted mode explains why wildcard expressions were not sent', async ({ page }) => {
  await open(page, true);
  await page.getByLabel('Feature files').setInputFiles(file('projection.feature',
    example + "\n* match response[*].email contains '#(^[email protected])'"));
  await page.getByRole('button', { name: 'AI-Assisted' }).click();
  page.once('dialog', d => d.accept());
  await page.getByRole('button', { name: 'Convert', exact: true }).click();
  await expect(page.getByText(/No unresolved items qualified/)).toBeVisible();
  await page.getByRole('button', { name: /^Unresolved/ }).click();
  await expect(page.getByText(/Wildcard projections require manual review/)).toBeVisible();
});

test('pending conversion locks controls and uploaded scripts stay in memory', async ({ page }) => {
  await open(page);
  const marker = 'SyntheticStorageCheck';
  await page.getByLabel('Feature files').setInputFiles(file('memory.feature', example.replace('Example', marker)));
  await expect(page.getByText('memory.feature', { exact: false }).first()).toBeVisible();
  let release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/api/convert', async route => {
    await pending;
    await route.fallback();
  }, { times: 1 });
  const convert = page.getByRole('button', { name: 'Convert', exact: true });
  await convert.click();
  try {
    await expect(page.locator('.status')).toContainText('Converting');
    await expect(convert).toBeDisabled();
  } finally {
    release();
  }
  await expect(page.getByText('Structurally valid', { exact: true })).toBeVisible();
  await expect(convert).toBeEnabled();
  const stored = await page.evaluate(async () => ({
    web: JSON.stringify([localStorage, sessionStorage]),
    databases: await indexedDB.databases(),
  }));
  expect(stored.web).not.toContain(marker);
  expect(stored.databases).toHaveLength(0);
});


// Synthetic ZIP32 containing harmless placeholder text in an excluded file.
const privateZip = 'UEsDBBQAAAAIAEmZlF2WQzDZTQAAAE8AAAAQAAAAYXBpL2RlbW8uZmVhdHVyZXNLTSwpLUq1UgiuzCvJSC3JTOblCk5OzUssysy3Uggoys9KTS7h5dJSSE7MyVEoSk1M0VBPzkksLi5ILMmwyslPz8zTS4OYoa7JywUAUEsDBBQAAAAIAEmZlF3iyUYaEwAAABEAAAAPAAAAYXBpL2JhZC5mZWF0dXJly8wrS8zJTFFIrUjMLchJ5eUCAFBLAwQUAAAACABJmZRd4slGGhMAAAARAAAABAAAAC5lbnbLzCtLzMlMUUitSMwtyEnl5QIAUEsBAhQAFAAAAAgASZmUXZZDMNlNAAAATwAAABAAAAAAAAAAAAAAAAAAAAAAAGFwaS9kZW1vLmZlYXR1cmVQSwECFAAUAAAACABJmZRd4slGGhMAAAARAAAADwAAAAAAAAAAAAAAAAB7AAAAYXBpL2JhZC5mZWF0dXJlUEsBAhQAFAAAAAgASZmUXeLJRhoTAAAAEQAAAAQAAAAAAAAAAAAAAAAAuwAAAC5lbnZQSwUGAAAAAAMAAwCtAAAA8AAAAAAA';

// Preserve directory offsets and CRCs while testing a different excluded name.
const zip=Buffer.from(Buffer.from(privateZip,'base64').toString('latin1').replaceAll('.env','.pem'),'latin1').toString('base64');

test('project mode imports folder and ZIP, navigates partial analysis and preserves the single file', async ({ page }) => {
  const state = await open(page, true);
  await page.route('**/api/project/*', route => {
    const request = route.request();
    const result = project(request.postDataJSON(), request.url().endsWith('/analyze'));
    return route.fulfill({ json: { ok: true, project: result }, headers: { 'access-control-allow-origin': '*' } });
  });
  await page.getByRole('button', { name: 'Complete Project Migration' }).click();
  await expect(page.getByRole('button', { name: 'Convert', exact: true })).toHaveCount(0);
  await page.getByLabel('Project folder').setInputFiles(fileURLToPath(new URL('../../samples/karate', import.meta.url)));
  await expect(page.getByText(/karate .* IMPORTED/)).toBeVisible();
  await page.getByRole('navigation').getByRole('button', { name: /get.feature/ }).click();
  await expect(page.getByTestId('source').locator('.monaco-editor')).toBeVisible();
  await page.getByLabel('Project ZIP').setInputFiles({ name: 'demo.zip', mimeType: 'application/zip', buffer: Buffer.from(zip, 'base64') });
  await expect(page.getByText(/demo .* IMPORTED/)).toBeVisible();
  await page.getByRole('button', { name: 'Analyze project' }).click();
  await expect(page.getByText(/PARTIAL .* Complexity UNKNOWN/)).toBeVisible();
  await expect(page.getByRole('list', { name: 'Import warnings' }).getByText(/Invalid Karate syntax/)).toBeVisible();
  await expect(page.getByText(/Sensitive file excluded/)).toBeVisible();
  const panel = page.getByRole('region', { name: 'Dependencies' });
  await expect(panel.locator('strong').filter({ hasText: 'MISSING' }).first()).toBeVisible();
  await panel.getByText(/Recommended migration order/).click();
  await expect(panel.getByText(/Blocked .* MISSING/)).toBeVisible();
  await panel.getByRole('button', { name: 'api/demo.feature L3' }).first().click();
  await expect(page.getByTestId('source').locator('.selected-text').first()).toBeVisible();
  await page.getByRole('button', { name: 'Single File Migration' }).click();
  await expect(page.getByText('Structurally valid', { exact: true })).toBeVisible();
  expect(state.modes).toEqual(['deterministic']);
});


test('dependency panel links targets and shows circular groups separately from the plan', async ({ page }) => {
  await open(page);
  const files = [
    { path: 'a.feature', data: Buffer.from(example + "\n* call read('b.feature')\n* call read('a.feature')").toString('base64') },
    { path: 'b.feature', data: Buffer.from(example).toString('base64') },
  ];
  await page.route('**/api/project/*', route => {
    const result = project({ name: 'demo', files }, route.request().url().endsWith('/analyze'));
    return route.fulfill({ json: { ok: true, project: result }, headers: { 'access-control-allow-origin': '*' } });
  });
  await page.getByRole('button', { name: 'Complete Project Migration' }).click();
  await page.getByLabel('Project ZIP').setInputFiles({ name: 'demo.zip', mimeType: 'application/zip', buffer: Buffer.from(zip, 'base64') });
  await page.getByRole('button', { name: 'Analyze project' }).click();
  const panel = page.getByRole('region', { name: 'Dependencies' });
  await expect(panel.locator('.counts')).toContainText('resolved 2');
  await expect(panel.getByText(/Circular dependency/)).toBeVisible();
  await panel.getByText(/Recommended migration order/).click();
  await expect(panel.locator('ol')).toContainText('b.feature');
  await panel.getByRole('button', { name: 'Open b.feature' }).click();
  await expect(page.locator('.project-grid > section > h4')).toContainText('b.feature');
  await panel.getByRole('button', { name: 'a.feature L6' }).click();
  await expect(page.locator('.project-grid > section > h4')).toContainText('a.feature');
  await expect(page.getByTestId('source').locator('.selected-text').first()).toBeVisible();
  await panel.getByLabel('Source file').selectOption('b.feature');
  await expect(panel.getByText(/Used by/)).toContainText('a.feature');
});


test('project conversion compares generated files and clears stale profiles without sharing on cancelled consent', async ({ page }) => {
  await open(page, true);
  const projectInput = { name: 'candidate', files: [
    { path: 'api/item.feature', data: Buffer.from(example).toString('base64') },
    { path: 'missing.feature', data: Buffer.from(example + "\n* call read('missing-helper.feature')").toString('base64') },
  ] };
  let conversions = 0;
  await page.route('**/api/project/*', async route => {
    const req = route.request();
    if (req.url().endsWith("/validate")) {
      const report = await validateProject({...req.postDataJSON(), project:projectInput});
      return route.fulfill({json:{ok:true,report},headers:{"access-control-allow-origin":"*"}});
    }
    if (req.url().endsWith("/convert")) {
      conversions++;
      const body = req.postDataJSON();
      expect(body.mode).toBe('deterministic');
      const candidate = await convertProject({ ...body, project: projectInput }, { environment: {} });
      return route.fulfill({ json: { ok: true, candidate }, headers: { 'access-control-allow-origin': '*' } });
    }
    return route.fulfill({ json: { ok: true, project:project(projectInput, req.url().endsWith('/analyze')) },
      headers:{ 'access-control-allow-origin':'*' } });
  });
  await page.getByRole('button', { name:'Complete Project Migration' }).click();
  await page.getByLabel('Project ZIP').setInputFiles({ name:'candidate.zip', mimeType:'application/zip', buffer:Buffer.from(zip,'base64') });
  await page.getByRole('button', { name:'Analyze project' }).click();
  const convert = page.getByRole('button', { name:'Convert Project' });
  await page.getByRole('button', { name:'AI-Assisted' }).click();
  page.once('dialog', dialog => dialog.dismiss());
  await convert.click();
  await page.getByRole('button', { name:'Deterministic Only' }).click();
  expect(conversions).toBe(0);
  await convert.click();
  const generated = page.getByRole('navigation', { name:'Generated files' });
  await expect(generated).toBeVisible();
  await expect(page.getByText(/Preliminary syntax and links passed/)).toBeVisible();
  await expect(page.locator('fieldset.convert-panel')).toContainText('BLOCKED');
  await expect(page.locator('fieldset.convert-panel')).toContainText('Dependency block');
  await expect(page.getByTestId('output').locator('.monaco-editor')).toBeVisible();
  page.once('dialog', dialog => dialog.accept());
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download test' }).click();
  expect((await download).suggestedFilename()).toBe('item.spec.ts');
  await generated.getByRole('button',{ name:/playwright.config.ts/ }).click();
  await expect(page.getByText('Generated framework file')).toBeVisible();
  await page.getByRole('navigation',{ name:'Project files' }).getByRole('button',{ name:/item.feature/ }).click();
  await expect(page.locator('.comparison h4').filter({hasText:'tests/api/item.spec.ts'})).toBeVisible();
  const validation = page.getByRole("region",{name:"Project validation"});
  await validation.getByText("Validate Project",{exact:true}).click();
  await expect(validation).toContainText("Runtime verification not performed");
  await validation.getByRole("button",{name:"Dependencies (1)"}).click();
  await expect(validation.locator("table")).toContainText("MISSING");
  await validation.getByRole("button",{name:"Assertions (2)"}).click();
  await validation.getByLabel("Source file").selectOption("api/item.feature");
  await expect(validation.locator("tbody tr")).toHaveCount(1);
  await validation.locator("td button").first().click();
  await expect(page.getByTestId("source").locator(".selected-text").first()).toBeVisible();
  await validation.locator("td button").last().click();
  await expect(page.getByTestId("output").locator(".selected-text").first()).toBeVisible();
  await page.getByText("Edit generated file").click();
  await validation.locator("td button").last().click();
  await page.keyboard.press("Backspace");
  await expect(validation).toContainText("Validation stale");
  await validation.getByText("Revalidate Project").click();
  await expect(validation.locator("tbody")).toContainText("MISSING");
  await page.getByLabel("Framework profile").selectOption("fixture");
  await expect(generated).toHaveCount(0);
  await convert.click();
  await expect(generated.getByRole('button',{ name:/api.ts/ })).toBeVisible();
  expect(conversions).toBe(2);
});


async function openReview(page:Page,assist=false) {
  await open(page,assist);
  const source=example+(assist?"\n* match response contains deep { id: 3 }\n* url 'https://demo.invalid'\n* method get\n* match response contains deep { id: 3 }":'');
  const original={name:'review',files:[{path:'one.feature',data:Buffer.from(source).toString('base64')}]};
  await page.route('**/api/project/**',async route=>{
    const req=route.request();
    const endpoint=req.url().split('/').at(-1)!;
    const body=req.postDataJSON();
    const respond=(result:object)=>route.fulfill({json:{ok:true,...result},headers:{'access-control-allow-origin':'*'}});
    if (endpoint==='convert') {
      const transport:typeof fetch=async(_url,init)=>{
        const prompt=JSON.parse(JSON.parse(String(init?.body)).messages[1].content);
        return Response.json({choices:[{finish_reason:'stop',message:{role:'assistant',content:JSON.stringify({mappings:[{
          itemId:prompt.itemId,stepId:prompt.stepId,assertionIds:[prompt.assertionId],fragment:'expect(body).toMatchObject({id:3});',
          assertionMappings:[{assertionId:prompt.assertionId,statements:[1]}],warnings:[],limitations:[],
        }]})}}]});
      };
      return respond({candidate:await convertProject({...body,project:original},{environment:assist?
        {AI_ENABLED:'true',GROQ_API_KEY:'gsk_synthetic-transport-only'}:{},transport})});
    }
    if (endpoint==='validate') return respond({report:await validateProject({...body,project:original})});
    if (endpoint==="preview" || endpoint==="export") {
      body.input.project=original;
      const {preview,zip}=await prepareExport(body,endpoint==="export");
      if (endpoint==="preview") return respond({preview});
      return route.fulfill({body:zip,contentType:"application/zip",headers:{"access-control-allow-origin":"*"}});
    }
    if (["review","decision","complete"].includes(endpoint)) {
      if (body.input) body.input.project=original;
      return respond(await review(endpoint,body));
    }
    return respond({project:project(original,endpoint==='analyze')});
  });
  await page.getByRole('button',{name:'Complete Project Migration'}).click();
  await page.getByLabel('Project ZIP').setInputFiles({name:'review.zip',mimeType:'application/zip',buffer:Buffer.from(zip,'base64')});
  await page.getByRole('button',{name:'Analyze project'}).click();
  if (assist) {
    await page.getByRole('button',{name:'AI-Assisted'}).click();
    page.once('dialog',dialog=>dialog.accept());
  }
  await page.getByText('Convert Project',{exact:true}).click();
  await page.getByText('Validate Project',{exact:true}).click();
  await page.getByText('Start Review',{exact:true}).click();
  const panel=page.getByRole('region',{name:'Project review'});
  await expect(panel.getByLabel('Review filter')).toBeVisible();
  return panel;
}

test('review filters, comparison, completion and report expire on manual edits',async({page})=>{
  const panel=await openReview(page);
  await panel.getByLabel('Review filter').selectOption('PENDING');
  await panel.getByText(/Open source/).click();
  await panel.getByText(/Open generated/).click();
  await panel.getByLabel('Compare code').selectOption('current');
  await expect(panel.getByTestId('review-diff').locator('.monaco-diff-editor')).toBeVisible();
  for (let n=0;n<4;n++) {
    await panel.getByLabel('Decision reason').fill('Checked fixture');
    await panel.getByText('Accept mapping').click();
    await expect(panel.locator('option:checked').first()).toHaveText('PENDING');
    await expect(panel.locator('.counts')).toContainText('accepted '+(n+1));
  }
  await panel.getByText('Complete Review').click();
  await expect(panel).toContainText('READY FOR EXECUTION REVIEW');
  const pack=page.getByRole("region",{name:"Project export"});
  await pack.getByLabel("Package mode").selectOption("review-completed");
  await pack.getByText("Preview package").click();
  await expect(pack.getByText("Download Project ZIP")).toBeEnabled();
  const downloaded=page.waitForEvent("download");
  await panel.getByText('Download review JSON').click();
  expect((await downloaded).suggestedFilename()).toBe('project.review.json');
  await page.getByText('Edit generated file').click();
  await page.getByTestId('output').locator('.monaco-editor').click();
  await page.keyboard.press('Control+a');
  await page.keyboard.press('Backspace');
  await expect(panel).toContainText('Review stale');
  await expect(panel).not.toContainText('READY FOR EXECUTION REVIEW');
  await page.getByText('Revalidate Project',{exact:true}).click();
  await panel.getByText('Start Review').click();
  await expect(panel).toContainText('Blocking reasons');
});

test('review accepts and rejects individual assisted mappings with controlled rollback',async({page})=>{
  const panel=await openReview(page,true);
  await panel.getByLabel('Review filter').selectOption('AI_MAPPING');
  await expect(panel).toContainText('Original assisted statements');
  await panel.getByLabel('Compare code').selectOption('ai');
  await expect(panel.getByTestId('review-diff')).toBeVisible();
  await panel.getByLabel('Decision reason').fill('Reviewed proposal');
  await panel.getByText('Accept mapping').click();
  await expect(panel.locator('.counts')).toContainText('accepted 1');
  await panel.getByLabel('Review item').selectOption({index:1});
  await panel.getByLabel('Decision reason').fill('Restore original');
  page.once('dialog',d=>d.accept());
  await panel.getByText('Reject mapping').click();
  await expect(panel.locator('.counts')).toContainText('rejected 1');
  await expect(panel).toContainText('Blocking reasons');
  await expect(panel).toContainText('NOT READY');
});


test('project export previews, gates incomplete downloads, verifies ZIP and clears failed previews',async({page})=>{
  await openReview(page);
  const panel=page.getByRole('region',{name:'Project export'});
  const button=panel.getByText('Download Project ZIP');
  await expect(panel.getByRole('option',{name:'Review-completed package'})).toBeDisabled();
  await panel.getByText('Preview package').click();
  await expect(panel).toContainText('NOT_PERFORMED');
  await panel.getByText(/Package inventory/).click();
  await expect(panel.locator('tbody')).toContainText('migration/manifest.json');
  await expect(button).toBeDisabled();
  await panel.getByRole('checkbox').check();
  const event=page.waitForEvent('download');
  await button.click();
  expect((await event).suggestedFilename()).toMatch(/^qe-standard-review-.*\.zip$/);
  await expect(panel).toContainText('ZIP verified');
  await page.route('**/api/project/export/preview',r=>r.fulfill({status:422,json:{error:{code:'SECURITY_REVIEW'}},
    headers:{'access-control-allow-origin':'*'}}));
  await panel.getByText('Preview package').click();
  await expect(panel.getByRole('alert')).toContainText('security checks');
  await expect(button).toBeDisabled();
});


test('ISSUE-001 navigates redacted source findings and rescans before conversion',async({page})=>{
  await open(page);
  await page.route(/\/api\/(convert|parse)$/,async route=>{
    const body=route.request().postDataJSON();
    try { readInput(body,route.request().url().endsWith('/parse')?'parse':'convert',false); }
    catch(error) {
      return route.fulfill({status:422,json:failure(error,body.filename),headers:{'access-control-allow-origin':'*'}});
    }
    return route.fallback();
  });
  await page.getByLabel('Feature files').setInputFiles(file('blocked.feature',example+"\n* def password = 'SYNTHETIC_TEST_ONLY'"));
  const convert=page.getByRole('button',{name:'Convert',exact:true});
  await convert.click();
  const findings=page.getByRole('region',{name:'Security findings'});
  await expect(findings).toContainText('PASSWORD');
  await expect(findings).not.toContainText('SYNTHETIC_TEST_ONLY');
  await findings.getByRole('button',{name:/INPUT L6/}).click();
  await expect(page.getByTestId('source').locator('.selected-text').first()).toBeVisible();
  await replace(page,'source',example+"\n* def contact = 'fixture@example.invalid'");
  await page.getByText('Rescan source').click();
  await expect(findings).toContainText('PERSONAL_DATA');
  await expect(findings).not.toContainText('fixture@example.invalid');
  await replace(page,'source',example);
  await page.getByText('Rescan source').click();
  await expect(page.getByText(/Parsed 1 scenarios/)).toBeVisible();
  await expect(findings).toHaveCount(0);
  await convert.click();
  await expect(page.getByText('Structurally valid',{exact:true})).toBeVisible();
});

test('ISSUE-001 corrects an in-memory folder file, invalidates review and keeps a second unsafe replacement blocked',async({page})=>{
  await open(page);
  await page.route('**/api/project/**',async route=>{
    const req=route.request(), body=req.postDataJSON(), action=req.url().split('/').at(-1)!;
    const respond=(json:object)=>route.fulfill({json:{ok:true,...json},headers:{'access-control-allow-origin':'*'}});
    if (action==='convert') return respond({candidate:await convertProject(body,{environment:{}})});
    if (action==='validate') return respond({report:await validateProject(body)});
    if (action==='review') return respond(await review(action,body));
    return respond({project:project(body,action==='analyze')});
  });
  await page.getByRole('button',{name:'Complete Project Migration'}).click();
  await page.getByLabel('Parameterize sensitive literals').uncheck();
  await page.getByLabel('Project folder').evaluate((input,source)=>{
    const files=['nested/bad.feature','ok.feature'].map((path,i)=>{
      const f=new File([source+(i?'':"\n* def contact = 'test@example.invalid'")],path.split('/').pop()!);
      Object.defineProperty(f,'webkitRelativePath',{value:'synthetic/'+path});
      return f;
    });
    Object.defineProperty(input,'files',{value:files});
    input.dispatchEvent(new Event('change',{bubbles:true}));
  },example);
  const panel=page.getByRole('region',{name:'Blocked file recovery'});
  await expect(panel).toContainText('Email-shaped');
  await expect(panel).not.toContainText('test@example.invalid');
  await page.getByText('Analyze project',{exact:true}).click();
  await page.getByText('Convert Project',{exact:true}).click();
  await page.getByText('Validate Project',{exact:true}).click();
  await page.getByText('Start Review',{exact:true}).click();
  await expect(page.getByText('Complete Review',{exact:true})).toBeVisible();
  await page.getByRole('button',{name:'nested/bad.feature (1)',exact:true}).click();
  await panel.getByText('Edit local copy',{exact:true}).click();
  await expect(page.getByText('Complete Review',{exact:true})).toBeHidden();
  await panel.getByText('Discard local edits').click();
  await expect(page.getByText('Complete Review',{exact:true})).toBeVisible();
  await panel.getByLabel('Replace and rescan').setInputFiles(file('bad.feature',example+"\n* def password = 'SYNTHETIC_SENTINEL'"));
  await expect(panel).toContainText('PASSWORD');
  await expect(page.getByText('Complete Review',{exact:true})).toHaveCount(0);
  await expect(page.getByText('Preview package',{exact:true})).toHaveCount(0);
  await expect(page.getByRole('navigation',{name:'Generated files'})).toHaveCount(0);
  await panel.getByRole('button',{name:/INPUT L6/}).click();
  await expect(panel.locator('.selected-text').first()).toBeVisible();
  await replace(page,'source',example);
  await panel.getByText('Rescan corrected file').click();
  await expect(panel).toHaveCount(0);
  await page.getByText('Analyze project',{exact:true}).click();
  await page.getByText('Convert Project',{exact:true}).click();
  const generated=page.getByRole("navigation",{name:"Generated files"});
  await generated.locator("summary").filter({hasText:/^nested/}).click();
  await expect(generated.getByText(/bad.spec.ts/)).toBeVisible();
  await expect(generated.getByText(/ok.spec.ts/)).toBeVisible();
  await expect(page.getByText("Start Review",{exact:true})).toHaveCount(0);
});



test('ISSUE-001 ZIP recovery needs a corrected archive and never exposes a quarantined editor',async({page})=>{
  await open(page);
  await page.route('**/api/project/*',route=>{
    const req=route.request();
    const result=project(req.postDataJSON(),req.url().endsWith('/analyze'));
    return route.fulfill({json:{ok:true,project:result},headers:{'access-control-allow-origin':'*'}});
  });
  // Synthetic archives of nested/recover.feature before and after replacing the email with an alias.
  const archives=["UEsDBBQAAAAIAKx0lV24+jxpRwAAAEcAAAAWAAAAbmVzdGVkL3JlY292ZXIuZmVhdHVyZXNLTSwpLUq1UghKTc4vSy2q5ApOTs1LLMrMt1JwSc3N59JSSElNUygtTi1SsFVQT8usACl3SK1IzC3ISdXLzCtLzMlMUQcAUEsBAhQAFAAAAAgArHSVXbj6PGlHAAAARwAAABYAAAAAAAAAAAAAAAAAAAAAAG5lc3RlZC9yZWNvdmVyLmZlYXR1cmVQSwUGAAAAAAEAAQBEAAAAewAAAAAA","UEsDBBQAAAAIAKx0lV3VLlmzNwAAADkAAAAWAAAAbmVzdGVkL3JlY292ZXIuZmVhdHVyZXNLTSwpLUq1UghKTc4vSy2q5ApOTs1LLMrMt1JwSc3N59JSSElNUygtTi1SsFVQTwEKxYM46gBQSwECFAAUAAAACACsdJVd1S5ZszcAAAA5AAAAFgAAAAAAAAAAAAAAAAAAAAAAbmVzdGVkL3JlY292ZXIuZmVhdHVyZVBLBQYAAAAAAQABAEQAAABrAAAAAAA="];
  const archive=(n:number)=>({name:'recovery.zip',mimeType:'application/zip',buffer:Buffer.from(archives[n],'base64')});
  await page.getByRole('button',{name:'Complete Project Migration'}).click();
  await page.getByLabel('Parameterize sensitive literals').uncheck();
  await page.getByLabel('Project ZIP').setInputFiles(archive(0));
  await expect(page.getByRole('region',{name:'Security findings'})).toContainText('L3 [REDACTED]');
  await expect(page.getByTestId('source')).toHaveCount(0);
  await expect(page.getByText('Edit local copy')).toHaveCount(0);
  const chooser=page.waitForEvent('filechooser');
  await page.getByText('Upload corrected ZIP').click();
  await (await chooser).setFiles(archive(1));
  await expect(page.getByTestId('source').locator('.monaco-editor')).toBeVisible();
  await page.getByText('Analyze project',{exact:true}).click();
  await expect(page.getByText(/recovery .* ANALYZED/)).toBeVisible();
  await expect(page.getByRole('region',{name:'Security findings'})).toHaveCount(0);
  await page.getByRole('button',{name:'Clear project'}).click();
  await page.getByLabel('Parameterize sensitive literals').check();
  await page.getByLabel('Project ZIP').setInputFiles(archive(0));
  const panel=page.getByRole('region',{name:'Security remediation'});
  await expect(panel.getByLabel('Environment template')).toContainText('TEST_EMAIL_');
  await expect(panel).toContainText('nested/recover.feature L3');
  await expect(panel).not.toContainText('@example.invalid');
});


test('ISSUE-002 redacted remediation in single and project migration',async({page})=>{
  await open(page);
  const source=example+"\n* def email = 'sample@example.invalid'";
  await page.route('**/api/parse',async route=>{
    const {processFile}=await import('../../backend/src/service.js');
    const input=readInput(route.request().postDataJSON(),'parse',false);
    const json=await processFile('parse',input,{},{environment:{}});
    await route.fulfill({json,headers:{'access-control-allow-origin':'*'}});
  });
  await page.getByLabel('Feature files').setInputFiles(file('demo.feature',source));
  await page.getByLabel('Parameterize sensitive literals').check();
  await page.getByRole('button',{name:'Parse',exact:true}).click();
  const panel=page.getByRole('region',{name:'Security remediation'});
  await expect(panel).toContainText('TEST_EMAIL_');
  await expect(panel).not.toContainText('sample@');
  await page.route('**/api/project/import',async route=>{
    await route.fulfill({json:{ok:true,project:project(route.request().postDataJSON(),false)},headers:{'access-control-allow-origin':'*'}});
  });
  await page.getByRole('button',{name:'Complete Project Migration'}).click();
  await page.getByLabel('Parameterize sensitive literals').check();
  await page.getByLabel('Project folder').evaluate((input,content)=>{
    const f=new File([content],'signup.feature');
    Object.defineProperty(f,'webkitRelativePath',{value:'demo/signup.feature'});
    Object.defineProperty(input,'files',{value:[f]});
    input.dispatchEvent(new Event('change',{bubbles:true}));
  },source);
  await expect(panel).toContainText('signup.feature L6');
  await expect(panel).toContainText('Groq blocked');
  await expect(panel).not.toContainText('sample@');
});


test('ISSUE-002 Analyze pasted source, copy and download an empty template and invalidate it on edit',async({page,context})=>{
  await context.grantPermissions(['clipboard-read','clipboard-write']);
  await open(page,true);
  const source=example+"\n* def email = 'sample@example.invalid'\n* def password = 'SYNTHETIC_ONLY'";
  const requests:string[]=[];
  await page.route(/\/api\/(parse|convert)$/,async route=>{
    const {processFile}=await import('../../backend/src/service.js');
    const req=route.request(), body=req.postDataJSON();
    const action=req.url().endsWith('/parse')?'parse':'convert';
    requests.push(action);
    expect(body.parameterize).toBe(true);
    expect(body.mode).not.toBe('ai-assisted');
    if(requests.length<=2) expect(body.source===source).toBe(true);
    const json=await processFile(action,readInput(body,action,false),{},{environment:{}});
    await route.fulfill({json,headers:{'access-control-allow-origin':'*'}});
  });
  await replace(page,'source',source);
  const analyze=page.getByRole('button',{name:'Analyze',exact:true});
  await analyze.click();
  const panel=page.getByRole('region',{name:'Security remediation'});
  await expect(panel).toContainText('Parameterized 2');
  await expect(panel).not.toContainText('SYNTHETIC_ONLY');
  await expect(panel).not.toContainText('sample@');
  await expect(page.getByRole('button',{name:'AI-Assisted'})).toBeDisabled();
  const template=panel.getByLabel('Environment template');
  const text=await template.textContent();
  expect(text).toMatch(/^TEST_EMAIL_\w+=\nTEST_PASSWORD_\w+=\n$/);
  await panel.getByText('Copy Template').click();
  await expect.poll(async()=> (await page.evaluate(()=>navigator.clipboard.readText())).replaceAll('\r\n','\n')).toBe(text);
  const download=page.waitForEvent('download');
  await page.evaluate(()=>{
    const click=HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click=function(){
      document.documentElement.dataset.templateName=this.download;
      click.call(this);
    };
  });
  await panel.getByText('Download .env.example').click();
  const artifact=await download;
  expect(await page.evaluate(()=>document.documentElement.dataset.templateName)).toBe('.env.example');
  // Chromium may strip the leading dot during filename sanitization.
  expect(artifact.suggestedFilename()).toMatch(/^\.?env\.example$/);
  expect(await readFile(await artifact.path(),'utf8')).toBe(text);
  await page.getByRole('button',{name:'Convert',exact:true}).click();
  await expect(panel).toContainText('spec.ts L');
  expect(await template.textContent()).toBe(text);
  await replace(page,'source',example);
  await expect(template).toHaveCount(0);
  await analyze.click();
  await expect(panel).toContainText('No sensitive literals detected');
  expect(requests).toEqual(['parse','convert','parse']);
});

test('ISSUE-002 protects private ZIPs and summarizes mixed project remediation',async({page})=>{
  await open(page,true);
  let imports=0;
  await page.route('**/api/project/*',async route=>{
    const body=route.request().postDataJSON();
    const action=route.request().url().split('/').at(-1);
    if(action==='import') imports++;
    const data=action==='convert'?{candidate:await convertProject(body,{environment:{}})}:
      {project:project(body,action==='analyze')};
    await route.fulfill({json:{ok:true,...data},headers:{'access-control-allow-origin':'*'}});
  });
  await page.getByRole('button',{name:'Complete Project Migration'}).click();
  await page.getByLabel('Project ZIP').setInputFiles({name:'local.zip',mimeType:'application/zip',buffer:Buffer.from(privateZip,'base64')});
  await expect(page.getByRole('alert').filter({hasText:'ZIP kept local'})).toBeVisible();
  expect(imports).toBe(0);
  await page.getByLabel('Project folder').evaluate((input,source)=>{
    const files=["\n* def email = 'fixture@example.invalid'","\n# -----BEGIN PRIVATE KEY-----"].map((suffix,i)=>{
      const f=new File([source+suffix],i?'blocked.feature':'signup.feature');
      Object.defineProperty(f,'webkitRelativePath',{value:'sample/'+f.name});
      return f;
    });
    Object.defineProperty(input,'files',{value:files});
    input.dispatchEvent(new Event('change',{bubbles:true}));
  },example);
  const panel=page.getByRole('region',{name:'Security remediation'});
  await expect(panel).toContainText('Findings 2');
  await expect(panel).toContainText('Blocked files 1');
  await expect(panel).toContainText('Project export · Blocked');
  await expect(panel).not.toContainText('fixture@');
  await page.getByText('Analyze project',{exact:true}).click();
  await page.getByText('Convert Project',{exact:true}).click();
  await expect(panel.getByLabel('Environment template')).toContainText('QE_BASE_URL=');
  await expect(panel).toContainText('signup.spec.ts L');
  await expect(panel).toContainText('Groq blocked');
});


test('interactive recovery previews a label, preserves negative fixtures and restores original input',async({page})=>{
  await open(page);
  const source="# Basic SYNTHETIC_LABEL\nFeature: Demo\nScenario Outline: Invalid session\n* def headers = <headers>\nExamples:\n| label | headers |\n| invalid token | { Authorization: 'Bearer invalid-test-token' } |";
  const inputs:string[]=[];
  await page.route(/\/api\/parse$/,async route=>{
    const body=route.request().postDataJSON();
    inputs.push(body.source);
    const {processFile}=await import('../../backend/src/service.js');
    const headers={'access-control-allow-origin':'*'};
    try{
      const json=await processFile('parse',readInput(body,'parse',false),{},{environment:{}});
      return route.fulfill({json,headers});
    } catch(error){return route.fulfill({status:422,json:failure(error,body.filename),headers});}
  });
  await replace(page,'source',source);
  await page.getByRole('button',{name:'Analyze',exact:true}).click();
  const panel=page.getByRole('region',{name:'Synthetic replacements'});
  await expect(panel).toContainText('invalid-token row');
  await expect(panel).not.toContainText('invalid-test-token');
  await panel.getByRole('checkbox').check();
  await panel.getByLabel('Replacement L1').fill('Synthetic checks');
  await expect(panel).toContainText('Preview L1');
  expect(inputs).toHaveLength(1);
  await panel.getByText('Apply and rescan').click();
  await expect(page.getByRole('region',{name:'Security remediation'})).toContainText('Parameterized 1');
  expect(inputs[1]===source.replace('Basic SYNTHETIC_LABEL','Synthetic checks')).toBe(true);
  page.once('dialog',d=>d.accept());
  await page.getByText('Restore original source').click();
  await expect(panel).toBeVisible();
  expect(inputs[2]===source).toBe(true);
});

test('interactive folder recovery rescans approved synthetic data',async({page})=>{
  await open(page);
  await page.route('**/api/project/import',route=>route.fulfill({json:{ok:true,project:project(route.request().postDataJSON(),false)},headers:{'access-control-allow-origin':'*'}}));
  await page.getByRole('button',{name:'Complete Project Migration'}).click();
  await page.getByLabel('Parameterize sensitive literals').uncheck();
  await page.getByLabel('Project folder').evaluate((input,source)=>{
    const f=new File([source],'demo.feature');
    Object.defineProperty(f,'webkitRelativePath',{value:'synthetic/demo.feature'});
    Object.defineProperty(input,'files',{value:[f]});
    input.dispatchEvent(new Event('change',{bubbles:true}));
  },example+"\n* def email = 'fixture@example.invalid'");
  await page.getByText('Edit local copy').click();
  const panel=page.getByRole('region',{name:'Synthetic replacements'});
  await panel.getByRole('checkbox').check();
  await panel.getByLabel('Replacement L6').fill('another@example.invalid');
  await panel.getByText('Apply and rescan').click();
  await expect(page.getByRole('region',{name:'Security remediation'})).toContainText('Parameterized 1');
  await expect(page.getByLabel('Parameterize sensitive literals')).toBeChecked();
});


test('blocked scan preserves redacted progress and admits the corrected working copy',async({page})=>{
  await open(page);
  await page.route('**/api/parse',async route=>{
    const {processFile}=await import('../../backend/src/service.js');
    const body=route.request().postDataJSON();
    const headers={'access-control-allow-origin':'*'};
    try{
      const json=await processFile('parse',readInput(body,'parse',false),{},{environment:{}});
      return route.fulfill({json,headers});
    } catch(error){return route.fulfill({status:422,json:failure(error,body.filename),headers});}
  });
  const safe=example.replace('Get one','Extract the user from bearer token')+"\n* def mail = 'fixture@example.invalid'";
  await page.getByLabel('Feature files').setInputFiles(file('mixed.feature',safe+'\n* def password = make(value)'));
  await page.getByRole('button',{name:'Analyze',exact:true}).click();
  const findings=page.getByRole('region',{name:'Security findings'});
  await expect(findings).toContainText('REPLACED');
  await expect(findings).toContainText('INPUT L7');
  await expect(findings).not.toContainText('fixture@');
  await replace(page,'source',safe);
  await page.getByText('Rescan source').click();
  await expect(findings).toHaveCount(0);
  await expect(page.getByRole('region',{name:'Security remediation'})).toContainText('Parameterized 1');
});

async function inlineWorkspace(page:Page){
  await open(page,true);
  await page.route('**/api/parse',async route=>{
    const {processFile}=await import('../../backend/src/service.js');
    const json=await processFile('parse',readInput(route.request().postDataJSON(),'parse',false),{},{environment:{}});
    await route.fulfill({json,headers:{'access-control-allow-origin':'*'}});
  });
  await page.route('**/api/project/*',async route=>{
    const body=route.request().postDataJSON();
    const data=route.request().url().endsWith('/convert')?{candidate:await convertProject(body,{environment:{}})}:
      {project:project(body,true)};
    await route.fulfill({json:{ok:true,...data},headers:{'access-control-allow-origin':'*'}});
  });
}

test('split helper assignments enter prerequisite setup',async({page})=>{
  await inlineWorkspace(page);
  await replace(page,'source',"Feature: Auth\nScenario: Delegated\n* def result =\n  call read('login-helper.feature')\n* def accessToken = result.token\n* header Authorization = 'Bearer ' + accessToken");
  await page.getByRole('button',{name:'Analyze',exact:true}).click();
  await expect(page.getByLabel('Paste dependency')).toHaveAttribute('placeholder','Paste login-helper.feature');
  await expect(page.getByRole('button',{name:'AI-Assisted'})).toBeDisabled();
});

test('single file resolves pasted and uploaded nested helpers with local analysis',async({page})=>{
  await inlineWorkspace(page);
  await replace(page,'source',example+"\n* def result = call read('login-helper.feature')\n* match response.user.email == conduitEmail");
  await page.getByRole('button',{name:'Analyze',exact:true}).click();
  await expect(page.getByRole('button',{name:'Single File Migration'})).toHaveAttribute('aria-pressed','true');
  await expect(page.getByLabel('Paste dependency')).toHaveAttribute('placeholder','Paste login-helper.feature');
  await page.getByLabel('Paste dependency').fill("Feature: Login\nScenario: Retrieve\n* def result = call read('nested.feature')");
  await page.getByText('Add and rescan',{exact:true}).click();
  await expect(page.getByLabel('Paste dependency')).toHaveAttribute('placeholder','Paste nested.feature');
  await page.getByLabel('Upload dependency').setInputFiles(file('nested.feature','Feature: Shared\nScenario: Data\n* def id = 1'));
  await expect(page.getByLabel('Paste dependency')).toHaveAttribute('placeholder','Paste karate-config.js');
  await page.getByRole('checkbox',{name:/conduitEmail/}).check();
  await expect(page.getByRole('checkbox',{name:/conduitEmail/})).toBeChecked();
  await expect(page.getByRole('button',{name:'AI-Assisted'})).toBeDisabled();
  await page.getByRole('button',{name:'Convert',exact:true}).click();
  await expect(page.getByText('Related generated files and configuration')).toBeVisible();
  await expect(page.getByRole('button',{name:'Copy',exact:true})).toBeEnabled();
  await replace(page,'source',example);
  await expect(page.getByLabel('Required dependencies')).toHaveCount(0);
});

test('single file resumes Convert after correcting a blocked helper in place',async({page})=>{
  await inlineWorkspace(page);
  await replace(page,'source',`Feature: Login
Scenario: Extract the user from bearer token
* def loginResult = call read('login-helper.feature')
* url baseUrl
* header Authorization = 'Bearer ' + loginResult.authToken
* method get
* status 200`);
  await page.getByRole('button',{name:'Convert',exact:true}).click();
  const paste=page.getByLabel('Paste dependency');
  await expect(paste).toHaveAttribute('placeholder','Paste login-helper.feature');
  await paste.fill(example+'\n# -----BEGIN PRIVATE KEY-----');
  await page.getByText('Add and rescan',{exact:true}).click();
  await expect(page.getByRole('alert').filter({hasText:'SECURITY_BLOCKED'})).toBeVisible();
  await expect(page.getByRole('button',{name:'Copy',exact:true})).toBeDisabled();
  await page.getByRole('button',{name:'Remove',exact:true}).click();
  await paste.fill(example+'\n* def authToken = response.user.token');
  await page.getByText('Add and rescan',{exact:true}).click();
  await expect(page.getByTestId('output')).toContainText('invoke3');
  await expect(page.getByTestId('source')).toContainText('login-helper.feature');
  await expect(page.getByRole('button',{name:'Single File Migration'})).toHaveAttribute('aria-pressed','true');
  await page.getByRole('button',{name:/^Assertions/}).click();
  await expect(page.getByText('Matched',{exact:true})).toHaveCount(1);
});

test('Conduit prerequisites show shared names and resume without a password prompt',async({page})=>{
  await inlineWorkspace(page);
  await replace(page,'source',`Feature: Conduit
Scenario: Extract the user from bearer token
* def loginResult = call read('login-helper.feature')
* url baseUrl
* header Authorization = 'Bearer ' + loginResult.authToken
* method get
* status 200
* assert response.user.email == conduitEmail`);
  await page.getByRole('button',{name:'Convert',exact:true}).click();
  const paste=page.getByLabel('Paste dependency');
  await paste.fill(`Feature: Login
Scenario: Sign in
* url baseUrl
* request {user:{email:'#(conduitEmail)',password:'#(conduitPassword)'}}
* method post
* status 200
* match response.user.token == '#string'
* assert response.user.token.length > 0
* def authToken = response.user.token`);
  await page.getByText('Add and rescan',{exact:true}).click();
  await expect(paste).toHaveAttribute('placeholder','Paste karate-config.js');
  await paste.fill(`function fn() {
    var System = Java.type('java.lang.System');
    var browserMode = System.getenv('KARATE_BROWSER');
    if(browserMode == 'true'){ karate.configure('driver',{type:'chrome'}); }
    return {
      baseUrl:'https://demo.invalid',
      conduitEmail: System.getenv('CONDUIT_EMAIL'),
      conduitPassword: System.getenv('CONDUIT_PASSWORD')
    };
  }`);
  await page.getByText('Add and rescan',{exact:true}).click();
  const panel=page.getByLabel('Required dependencies');
  await expect(panel.getByText('CONDUIT_PASSWORD',{exact:true})).toBeVisible();
  await expect(panel.getByText('CONDUIT_EMAIL',{exact:true})).toBeVisible();
  await expect(panel.getByText(/TEST_INPUT_/)).toHaveCount(0);
  await expect(page.getByTestId('output')).toContainText('invoke3');
  await expect(panel.getByText('Review required',{exact:true})).toBeVisible();
  for(const width of [1280,390]){
    await page.setViewportSize({width,height:820});
    await expect.poll(()=>panel.evaluate(el=>el.scrollWidth<=el.clientWidth+1 && el.getBoundingClientRect().right<=innerWidth)).toBe(true);
  }
});


const cascade="Feature: Flow\nScenario: Check\n* url 'https://demo.invalid'\n* path 'items'\n* request missing\n* method post\n* status 201";

test('grouped findings retain source navigation and raw diagnostics',async ({page})=>{
  await open(page);
  await page.getByLabel('Feature files').setInputFiles(file('flow.feature',cascade));
  await page.getByRole('button',{name:'Convert',exact:true}).click();
  await page.getByRole('button',{name:/^Unresolved/}).click();
  const group=page.locator('.issues');
  await expect(group).toContainText('1 issue to review · 4 dependent findings');
  await expect(group.locator('article')).toHaveCount(1);
  await expect(group).toContainText('Request setup');
  await expect(group.getByRole('button',{name:'L7'})).toBeHidden();
  await group.locator('.affected > summary').click();
  await group.getByRole('button',{name:'L7'}).click();
  await expect(page.getByTestId('source').locator('.monaco-editor.focused')).toBeVisible();
  await page.getByRole('button',{name:/^Diagnostics/}).click();
  await page.getByRole('button',{name:'Review grouped findings'}).click();
  await expect(group).toContainText('Unresolved request value');
});

test('project grouped findings select the affected source file',async ({page})=>{
  await open(page);
  const input={name:'flow',files:[{path:'a.feature',data:Buffer.from(example).toString('base64')},
    {path:'z.feature',data:Buffer.from(cascade).toString('base64')}]};
  await page.route('**/api/project/*',async route=>{
    const req=route.request();
    const result=req.url().endsWith('/convert')
      ? {candidate:await convertProject({...req.postDataJSON(),project:input},{environment:{}})}
      : {project:project(input,req.url().endsWith('/analyze'))};
    await route.fulfill({json:{ok:true,...result},headers:{'access-control-allow-origin':'*'}});
  });
  await page.getByRole('button',{name:'Complete Project Migration'}).click();
  await page.getByLabel('Project ZIP').setInputFiles({name:'example.zip',mimeType:'application/zip',buffer:Buffer.from(zip,'base64')});
  await page.getByRole('button',{name:'Analyze project'}).click();
  await page.getByRole('button',{name:'Convert Project'}).click();
  const group=page.locator('fieldset .issues');
  await expect(group).toContainText('1 issue to review · 4 dependent findings');
  await group.getByRole('button',{name:'L5'}).click();
  await expect(page.locator('.comparison h4').filter({hasText:'z.feature'})).toBeVisible();
  await expect(page.getByTestId('source').locator('.monaco-editor.focused')).toBeVisible();
});



test('cart config paste maps static fields without exposing the session',async({page})=>{
  await inlineWorkspace(page);
  await replace(page,'source',`Feature: Cart
Background:
* def cfg = call read('classpath:cart/cart-config.js')
* url cfg.cartUrl
* header Cookie = cfg.cartCookie
* header Content-Type = 'application/x-www-form-urlencoded; charset=UTF-8'
Scenario: Add
* form field nonce = cfg.cartNonce
* form field product_id = cfg.productId
* method post
* status 200
* def cart = karate.fromString(response)
* match cart[0].quantity == '1'`);
  await page.getByRole('button',{name:'Convert',exact:true}).click();
  const input=page.getByLabel('Paste dependency');
  await expect(input).toHaveAttribute('placeholder',/cart-config.js/);
  await input.fill(`function fn() {
 var config = {};
 config.cartUrl = 'https://demo.invalid/ajax';
 config.cartCookie = 'SYNTHETIC_COOKIE_VALUE';
 config.cartNonce = 'SYNTHETIC_NONCE_VALUE';
 config.productId = '5';
 return config;
}`);
  await page.getByText('Add and rescan',{exact:true}).click();
  const panel=page.getByLabel('Required dependencies');
  await expect(panel).toContainText('Static configuration mapped');
  await expect(panel).toContainText('TEST_COOKIE_');
  await expect(panel).toContainText('TEST_NONCE_');
  await expect(page.locator('body')).not.toContainText('SYNTHETIC_COOKIE_VALUE');
  await expect(page.getByRole('button',{name:'AI-Assisted'})).toBeDisabled();
  await page.getByRole('button',{name:/^Assertions/}).click();
  await expect(page.getByText('Matched',{exact:true})).toHaveCount(2);
});
