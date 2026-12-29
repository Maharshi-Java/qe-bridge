import {test,expect} from 'vitest';
import {convertKarate,scanSecrets} from '@qe-bridge/conversion-core';
import {project} from '../backend/src/project.js';
import {convertProject} from '../backend/src/convert-project.js';
import {validateProject} from '../backend/src/validate-project.js';
import {analyzeParameters} from '../backend/src/parameterize.js';
const base="Feature: Demo\nScenario: Probe\n", http="* url 'https://demo.invalid'\n* method get\n";
const auth=base+`* def credentials =
"""
{"username":"demo",
"password":"synthetic-password"}
"""
* def authResult =
  call read('classpath:helpers/auth.feature') credentials
* def accessToken = authResult.token
* header Authorization = 'Bearer ' + accessToken
* url 'https://demo.invalid'
* method get
* status 200`;
const examples={
map:base+`* def loginResult = call read('classpath:conduit/login-helper.feature')
* print loginResult
* def createArticle =
"""
function(article,index){
karate.log('Creating Article Number:', index + 1);
karate.log('Article Title:', article.title);
var result = karate.call(
'classpath:conduit/create-article-helper.feature',
{
article: article,
authToken: loginResult.authToken
}
);
karate.log('Article created:', result.articleSlug);
return result;
}
"""
* def results = karate.map(articles, createArticle)`,
reg:base+"* def username = 'example'\n* def password = username + '@123'",
auth,inline:auth.replace('=\n  call','= call'),simple:auth.replace('=\n  call','= call').replace("feature') credentials","feature')"),
orders:base+http+`* status 200
* match response == '#[]'
* match response[*].status contains 'PAID'
* match response[*].id == '#[]'
* match response[0] contains
"""
{"status":"PAID"}
"""`,
favorites:base+http+"* def favoritesCounts = response.article.favoritesCount\n* def commentId = response.comment.id\n* method get\n* match response.article.favoritesCount == favoritesCounts + 1\n* match response.comments[*].id contains commentId\n* match response.comments[*].id !contains commentId",
advanced:`Feature: Demo
Background:
* url 'https://example.invalid'
* def token = 'synthetic-test-token'
* header Authorization = 'Bearer ' + token
Scenario: JS
* def result = function(x){ return x * 2 }
* def value = result(10)
* match value == 20
@ignore
Scenario: Ignored
* method get
* status 200`,
body:base+http+"* match response.id == 1\n* match response.name == '#string'\n* match response.user.id == 2",
outline:"Feature: Demo\nScenario Outline: Verify users\n"+http+"* match response.id == <id>\nExamples:\n| id |\n| 1 |\n| 2 |",
};

const registration=`Feature: Register
Background:
* def UUID = Java.type('java.util.UUID')
* def suffix = UUID.randomUUID().toString().substring(0,12).replace(/-/g, '')
* def username = 'demo' + suffix
* def email = username + '@test.invalid'
* def password = username+'@123'
* def payload =
"""
{ user: { username: '#(username)', email: '#(email)', password: '#(password)' } }
"""
Scenario: Create
* url baseUrl
* request payload
* method post
* match response.user.username == username
* assert response.user.token.trim().length >0
* match response.user.password == '#notpresent'
Scenario Outline: Reject <missingField>
* eval delete payload.user[missingField]
* url baseUrl
* request payload
* method post
* match responseStatus == expectedStatus
Examples:
| missingField | expectedStatus! |
| username | 422 |
| email | 422 |
| password | 422 |`;
const mapped=examples.map.replace('* def loginResult',"* def articles = read('classpath:conduit/articles.json')\n* match articles == '#array'\n* assert articles.length == 5\n* def loginResult")+'\n* print results\n* assert results.length == articles.length';
const helpers={'helpers/auth.feature':base+"* url 'https://demo.invalid'\n* request {username: '#(username)',password: '#(password)'}\n* method post\n"+'* def token = response.token','conduit/login-helper.feature':base+http+'* def authToken = response.token','conduit/articles.json':JSON.stringify(Array.from({length:5},(_,id)=>({title:'demo'+id}))),'conduit/create-article-helper.feature':base+"* url 'https://demo.invalid'\n* header Authorization = 'Bearer ' + authToken\n* request article\n* method post\n* status 201\n* def articleSlug = response.slug"};

async function check(src:string){
  const input={name:'demo',parameterize:true,files:Object.entries({'items.feature':src,...Object.fromEntries(Object.entries(helpers).filter(([path])=>src.includes(path)))}).map(([path,value])=>({path,data:Buffer.from(value).toString('base64')}))};
  const inv=project(input,true);
  const request={project:input,revision:inv.revision,profile:'standard'};
  const c=await convertProject(request,{environment:{}});
  expect(c.results.map(r=>r.reason).filter((_,i)=>!c.results[i].output)).toEqual([]);
  expect(c.dependencies.every(d=>d.status==='MAPPED')).toBe(true);
  const report=await validateProject({...request,files:c.files.map(({path,content})=>({path,content})),generatedRevision:c.generatedRevision});
  if(src===mapped){
    expect(report.metrics.unknownOccurrences).toBe(false);
    expect(report.assertions.filter(a=>a.source==='conduit/create-article-helper.feature')).toHaveLength(5);
  }
  expect(report.typescript.diagnostics).toEqual([]);
  expect(report.assertions.length).toBeGreaterThan(0);
  expect(report.assertions.map(s=>s.status)).toEqual(report.assertions.map(()=>'MATCHED'));
  return c.files.find(f=>f.kind==='TEST')!.content;
}
test.each([examples.orders,examples.favorites])('preserves array and numeric checks %#',async source=>{
  expect(await check(source)).toContain('projectFields(');
});
test('registration keeps password suffix external and typed Examples',async()=>{
  const code=await check(registration);
  expect(code).toContain('crypto.randomUUID()');
  expect(code.match(/delete \(/g)).toHaveLength(3);
  expect(code).toContain('TEST_PASSWORD_');
  expect(code).not.toContain('@123');
});
test('split authentication call with externalized credentials',async()=>{
  expect(scanSecrets('const x = {"password":"fixture"};', 'OUTPUT')).toHaveLength(1);
  expect(scanSecrets(auth).map(s=>s.category)).toEqual(['PASSWORD']);
  expect(await check(auth)).toContain('await invoke');
});
test('maps linked records sequentially with redacted logging',async()=>{
  expect(scanSecrets(mapped)).toEqual([]);
  expect(scanSecrets(mapped.replace('loginResult.authToken',"'fixture'")).length).toBeGreaterThan(0);
  expect(await check(mapped)).toContain('.push(await ');
});
test('non HTTP arithmetic avoids dead token setup and keeps ignore',async()=>{
  const code=await check(examples.advanced);
  expect(code.split('test.skip(')[0]).not.toContain('process.env.TEST_TOKEN');
  expect(code).toContain('@ignore');
});
test('only controlled functions translate and unsupported dynamic calls remain unresolved',()=>{
  const output=convertKarate(base+'* def f = function(x){ return dangerous(x) }\n* def n = f(1)');
  expect(output.ok && output.code.includes('test.skip')).toBe(true);
  expect(analyzeParameters('a.feature',examples.reg.replace('username +','unknown() +')).source).toBeUndefined();
});
test('typed body reused per stage and outline names are identifiable',()=>{
  const output=convertKarate(examples.body);
  expect(output.ok && output.code.match(/\.json\(\)/g)).toHaveLength(1);
  expect(output.ok && output.code).toContain('readField(body');
  const outline=convertKarate(examples.outline);
  expect(outline.ok && outline.code).toContain('Verify users - id 2');
  const repeated=convertKarate(examples.body+'\n* method get\n* match response.id == 3');
  expect(repeated.ok && repeated.code.match(/\.json\(\)/g)).toHaveLength(2);
});

