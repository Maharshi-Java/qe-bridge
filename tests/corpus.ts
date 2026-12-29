// Synthetic source inputs only. Consumers parse or compile the output, never execute it.
const base = "url 'https://demo.invalid'";
function feature(name:string, ...steps:string[]) {
  return ['Feature: '+name,'Scenario: '+name,...steps.map(s=>'* '+s)].join('\n');
}

const settings = {
  path:["path 'catalog', 1"],
  segments:["def slug = 'first item'","path 'catalog', slug"],
  query:['param limit = 5','param offset = 0'],
  map:['params {limit:2,offset:1}'],
  bound:['def page = 3',"params {page:'#(page)'}"],
  header:["header Accept = 'application/json'"],
  headers:["headers {'X-View':'summary','X-Mode':'demo'}"],
  language:["configure headers = {'Accept-Language':'en'}"],
  combined:["path 'catalog'","param sort = 'new'","header X-Page = 'one'"],
  array:["def ids = [7,8]","path 'items', ids[0]"],
  computed:['def offset = 2 * 5','param start = offset'],
  encoded:["path 'region one'","param label = 'a & b'"],
};
export const requests = ['get','post','put','patch','delete'].flatMap(method=>
  Object.entries(settings).map(([key,steps])=>{
    const name=method+'-'+key;
    return {name,method,source:feature(name,base,...steps,'method '+method,'status 200')};
  }));

const checks=[
  "match response.name == '#string'","match response.id == '#number'",
  "match response.active == '#boolean'","match response.items == '#array'",
  "match response.meta == '#object'","match response.deleted == '#null'",
  "match response.id == '#notnull'","match response.meta == '#present'",
  "match response.absent == '#notpresent'","match response.name == '##string'",
  "match response.id == '##number'","match response.active == '##boolean'",
  "match response.items == '##array'","match response.meta == '##object'",
  'match response.id == 1','match response.active == false','match response.deleted == null',
  "match response.items[0].name == 'demo'","match response contains {id:1}",
  "match response.meta == {flag:true}","match response.tags contains 'blue'",
  "match each response.items == '#number'","match response.items == [1,2]",
  "match header Content-Type contains 'json'",'assert response.total >= 1',
  'assert response.total < 99','assert response.items.length > 0',
  'assert response.items.length <= 5','assert response.total == 1',
  'match response contains deep\n"""\n{"user":{"address":{"id":1}}}\n"""',
];
export const assertions=checks.map((check,i)=>({
  name:'check-'+i,source:feature('Check '+i,base,'method get',check)
}));

const values=[
  'Date.now()',"'item-' + Date.now()", 'new Date().toISOString()', 'Math.random()', 'karate.uuid()',
  '1 + 2 * 3','(1 + 2) * 3','-n','+n','n - 2','n / 2','n % 2',
  'n > 1','n >= 1','n < 9','n <= 9','n === 4','n !== 4',
  '!yes','yes && false','yes || false',"yes ? 'a' : 'b'",'yes ? 1 : 2',
  "label + ' suffix'",'label.trim()','label.toUpperCase()','label.toLowerCase()',
  "label.replace('a','b')",'label.length','label[0]',
];
export const expressions=values.map((value,i)=>({
  name:'value-'+i,source:feature('Value '+i,base,'def n = 4','def yes = true',"def label = 'alpha'",
    'def result = '+value,"request {value:'#(result)'}",'method post','match response.value == result')
}));

const unsupported=[
  'unknown operation','def result = f()','def result = Math.floor(1.5)',
  'def result = Date.parse(input)','def result = new Date(1).toISOString()',
  "def result = 'x'.repeat(2)",'def result = missing + 1','def result = 1 ? 2 : 3',
  "def result = true ? 1 : 'no'",'def result = 2 ** 4',
  'print custom()','print missing','def result = call read("absent.feature")',
  'def result = read("missing.json")','configure headers = unknown',
  'params {ids:[1,2]}','param id = missing','path missing','request missing',
  'form field x = missing','multipart field part = missing','headers missing',
  'request {}\n* set request.child.id = 1','def obj = {id:1}\n* remove obj.id\n* request obj',
];
export const negatives=unsupported.map((step,i)=>({
  name:'unsupported-'+i,source:feature('Unsupported '+i,base,step,'method post','status 200')
})).concat(['method trace','status 600',"match response.name == '#custom'",
  'assert response.total > unknown','match response[*].name == missing','match response.id != 2']
  .map((step,i)=>({name:'unsupported-check-'+i,source:feature('Invalid '+i,base,'method get',step)})));

export const workflows=[
  {name:'articles',count:6,source:feature('Articles',base,"def title = 'item-' + Date.now()",
    "path 'articles'","request {article:{title:'#(title)'}}",'method post','status 201',
    'match response.article.title == title','def slug = response.article.slug',
    "path 'articles', slug",'method get','status 200','match response.article.slug == slug',
    "print 'Read:', response.article","path 'articles', slug",'method delete','status 204',
    "path 'articles', slug",'method get','status 404')},
  {name:'pagination',count:4,source:`Feature: Pagination
Background:
* ${base}
* def limit = 5
Scenario Outline: Page <page>
* path 'items'
* param offset = <page>
* param limit = limit
* method get
* status 200
* assert response.items.length <= limit
Examples:
| page |
| 0 |
| 5 |`},
  {name:'profile',count:3,source:feature('Profile',base,"def bio = 'bio-' + new Date().toISOString()",
    "request {user:{bio:'#(bio)'}}",'method put','status 200','match response.user.bio == bio',
    'method get','match response.user.bio == bio')},
  {name:'preferences',count:2,source:feature('Preferences',base,"header Accept = 'application/json'",
    "request {theme:'day'}","set request.theme = 'night'",'method patch','status 200',"match response.theme == 'night'")},
  {name:'search',count:2,source:feature('Search',base,"def term = ' demo '.trim()","form field query = term",
    'method post','status 200',"match response.results == '#array'")},
];

