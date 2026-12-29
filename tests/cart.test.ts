import {expect,test} from 'vitest';
import {convertKarate,scanSecrets} from '@qe-bridge/conversion-core';
import {prepareExport} from '../backend/src/export-project.js';
import {unzip} from '../backend/src/archive.js';
import {project} from '../backend/src/project.js';
import {convertProject} from '../backend/src/convert-project.js';
import {validateProject} from '../backend/src/validate-project.js';

const config=`function fn() {
 var config = {};
 // Synthetic session
 config.cartUrl = 'https://cart.invalid/ajax';
 config.cartCookie = 'session=SYNTHETIC_SESSION; demo=fixture';
 config.addToCartNonce = 'SYNTHETIC_NONCE';
 config.productId = '5';
 config.modelNumber = 'fixture';
 config.addQuantity = '1';
 config.cartNonce = 'SYNTHETIC_UNUSED';
 return config;
}`;
const source=`Feature: Add item
Background:
* def cartConfig = call read('classpath:cart/cart-config.js')
* url cartConfig.cartUrl
* header Content-Type = 'application/x-www-form-urlencoded; charset=UTF-8'
* header Cookie = cartConfig.cartCookie
* header X-Requested-With = 'XMLHttpRequest'
* header Referer = 'https://cart.invalid/shop/'
Scenario: Add
* form field action = 'add'
* form field product_id = cartConfig.productId
* form field model_number = cartConfig.modelNumber
* form field quantity = cartConfig.addQuantity
* form field nonce = cartConfig.addToCartNonce
* method post
* status 200
* print 'Status:', responseStatus
* print 'Body:', response
* def cartResponse = karate.fromString(response)
* match cartResponse[0].title == 'Shoes'
* match cartResponse[0].price == '$45.00'
* match cartResponse[0].quantity == '1'
* match cartResponse[0].link == 'https://cart.invalid/shoes'
* match cartResponse[0].total_items == '#number'
* match cartResponse[0].total_price == '$45.00'
* print 'Product:', cartResponse[0].title`;

async function run(js=config,feature=source,profile='standard'){
  const input={name:'demo',parameterize:true,files:Object.entries({
    'items.feature':feature,'cart/cart-config.js':js,
    'other.feature':"Feature: Independent\nScenario: Get\n* url 'https://demo.invalid'\n* method get\n* status 200"
  }).map(([path,value])=>({path,data:Buffer.from(value).toString('base64')}))};
  const inventory=project(input,true);
  const request={project:input,revision:inventory.revision,profile};
  const c=await convertProject(request,{environment:{}});
  expect(JSON.stringify([inventory,c])).not.toMatch(/SYNTHETIC_(SESSION|NONCE|UNUSED)/);
  expect(c.results.find(f=>f.source==='other.feature')?.output).toBeDefined();
  return {request,c,inventory,file:c.results.find(f=>f.source==='items.feature')!};
}

test.each(['standard','fixture','api-client'])('statically migrates cart and keeps environment review gates in %s',async profile=>{
  const {c,file,request}=await run(config,source,profile);
  expect(file.reason).toMatch(/Review configuration/);
  expect(file.validation?.unresolvedItems).toEqual([]);
  expect(c.remediations).toHaveLength(3);
  const code=c.files.find(f=>f.path===file.output)!.content;
  expect(code).toContain('test.skip');
  expect(code).toContain('form:');
  expect(code).toContain('application/x-www-form-urlencoded; charset=UTF-8');
  expect(code).toContain('JSON.parse');
  expect(c.dependencies[0].status).toBe('MAPPED');
  expect(c.preliminary.syntaxAndLinksValid).toBe(true);
  const report=await validateProject({...request,files:c.files.map(({path,content})=>({path,content})),generatedRevision:c.generatedRevision});
  expect(report.typescript.diagnostics).toEqual([]);
  expect(report.assertions.filter(a=>a.source==='items.feature' && a.status==='MATCHED')).toHaveLength(7);
  expect(report.runtimeVerification).toBe('NOT_PERFORMED');
},30000);

test('dynamic config remains quarantined when sensitive',async()=>{
  const {file,inventory}=await run(config.replace('return config;', 'custom(); return config;'));
  expect(inventory.files.find(f=>f.path.endsWith('.js'))?.source).toBeUndefined();
  expect(file.output).toBeUndefined();
});
test('scanner distinguishes literal sessions from configuration reads',()=>{
  expect(scanSecrets(config).map(f=>f.line)).toEqual([5,6,10]);
  expect(scanSecrets(source)).toEqual([]);
  expect(scanSecrets("const cookie = 'SYNTHETIC';",'OUTPUT')).toHaveLength(1);
});
test('incompatible form encoding and unsupported deserialization stay unresolved',()=>{
  const c=convertKarate("Feature: Demo\nScenario: Bad\n* url 'https://demo.invalid'\n* header Content-Type = 'application/json'\n* form field a = 'b'\n* method post\n* def output = karate.fromString(response)");
  if(!c.ok) throw Error();
  expect(c.code).not.toContain('request.post');
  expect(c.code).not.toContain('JSON.parse');
});



test('unknown configuration fields cannot send requests with undefined values',async()=>{
  const {file,c}=await run(config,source.replace('cartConfig.cartCookie','cartConfig.unknown'));
  expect(c.files.find(f=>f.path===file.output)?.content).not.toContain('request.post');
  expect(file.validation?.parity.matched).toBe(0);
});

test('dynamic helper keeps affected scenarios skipped with independent scenarios available',async()=>{
  const independent="Feature: Mixed\nScenario: Safe\n* url 'https://demo.invalid'\n* method get\n* status 200\nScenario: Unknown\n";
  const {file,c}=await run('function fn(){return buildConfig();}',independent+
    "* def settings = call read('classpath:cart/cart-config.js')\n* url settings.cartUrl\n* method post\n* status 201");
  const code=c.files.find(f=>f.path===file.output)?.content;
  expect(code).toContain('request.get');
  expect(code).toContain('test.skip("Unknown"');
  expect(code).not.toContain('request.post');
  expect(c.unresolved[0].reason).toContain('Dynamic code');
});

test('review ZIP contains names and generated reader only',async()=>{
  const {request,c}=await run();
  const input={...request,profile:c.profile,files:c.files.map(({path,content})=>({path,content})),generatedRevision:c.generatedRevision};
  const {validationId}=await validateProject(input);
  const {zip}=await prepareExport({input,validationId,mode:'review'});
  const files=unzip(zip);
  expect(files.some(f=>f.path.endsWith('.config.ts') && f.path.startsWith('helpers/'))).toBe(true);
  expect(files.some(f=>f.path.endsWith('.js') || f.path==='.env')).toBe(false);
  expect(files.map(f=>f.bytes?.toString()).join('\n')).not.toMatch(/SYNTHETIC_(SESSION|NONCE|UNUSED)/);
  const template=files.find(f=>f.path==='.env.example')!.bytes!.toString();
  for(const r of c.remediations) expect(template.split('\n')).toContain(r.variable+'=');
},30000);



test('a differently named map preserves session bindings and blocks duplicate writes',async()=>{
  const alternate=config.replace(/\bconfig\b/g,'settings');
  expect((await run(alternate)).file.validation?.parity.matched).toBe(7);
  const invalid=await run(alternate.replace('return settings;', "settings.productId = '6';\n return settings;"));
  expect(invalid.file.output).toBeUndefined();
},30000);

