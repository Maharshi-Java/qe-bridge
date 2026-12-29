export interface SecurityFinding {
  origin: 'INPUT' | 'OUTPUT' | 'BASELINE' | 'MAPPING' | 'PROVIDER';
  category: 'CREDENTIAL' | 'TOKEN' | 'PRIVATE_KEY' | 'PASSWORD' | 'ENVIRONMENT' | 'PERSONAL_DATA' | 'CONFIGURED';
  line: number;
  redacted: '[REDACTED]';
  pattern?: 'EMAIL' | 'NUMERIC_IDENTIFIER' | 'KEY_SIGNATURE' | 'AUTH_SCHEME' | 'AUTH_LITERAL' | 'INVALID_TOKEN_FIXTURE' | 'AMBIGUOUS_AUTH';
}

const rules: [SecurityFinding['category'], RegExp, SecurityFinding['pattern']?][] = [
  ['PRIVATE_KEY', /-----BEGIN (?:[A-Z0-9 ]+ )?PRIVATE KEY-----/i],
  ['CREDENTIAL', /(?:api[-_ ]?(?:key|secret)|client[-_ ]?secret|access[-_ ]?key|secret(?:[-_ ]?key)?|credentials?)["'\]]*\s*[:=]\s*\S/i],
  ['CREDENTIAL', /(?:cookies?|nonce|session[-_]?id)["'\]]*\s*[:=]\s*(?:String\(\s*)?["'\x60]/i],
  ['PASSWORD', /(?:pass(?:word|wd|phrase)|pwd)["'\]]*\s*[:=]\s*\S/i],
  ['TOKEN', /(?:authorization|(?:access|refresh|auth|id)?[-_ ]?token)["'\]]*\s*[:=]\s*\S|\beyJ[\w-]+\.[\w-]+\.[\w-]+/i],
  ['TOKEN', /\b(?:bearer|basic)\s+[a-z0-9+/_=.-]+/i, 'AUTH_SCHEME'],
  ['ENVIRONMENT', /(?:process\.env(?:\.|\[['"])|(?:^|\s)(?:export\s+)?[A-Z0-9_]*(?:SECRET|PASSWORD|TOKEN|PRIVATE_KEY|API_KEY|DATABASE_URL))[\w'"\]]*\s*=\s*\S/],
  ['CREDENTIAL', /\b(?:AKIA[A-Z0-9]{16}|gh[pousr]_[a-zA-Z0-9]{20,}|(?:sk-|gsk_)[a-zA-Z0-9_-]{16,})\b|:\/\/[^/\s:@]+:[^/\s@]+@/, 'KEY_SIGNATURE'],
  ['PERSONAL_DATA', /\b[\w.+-]+@[\w.-]+\.[a-z]{2,}\b/i, 'EMAIL'],
  ['PERSONAL_DATA', /\b\d{3}-\d{2}-\d{4}\b|\b\d{3}[-. ]\d{3}[-. ]\d{4}\b|\b(?:\d[ -]?){13,19}\b/i, 'NUMERIC_IDENTIFIER'],
];

// Only a complete Karate expression can suppress the assignment signal.
// Other evidence (signatures, scheme literals and custom rules) sees the original text.
const authStep = /^\s*(?:\*|Given|When|Then|And|But)\s+(?:header\s+Authorization|def\s+\w*token)\s*=\s*(.+?)\s*$/i;
const dynamicValue = /^(?:(['"])(?:Bearer|Basic) \1\s*\+\s*)?([A-Za-z_]\w*)((?:\.[A-Za-z_]\w*)*)(\(\s*\))?$/i;

function lineContext(line:string,origin:SecurityFinding['origin']) {
  if(origin==='PROVIDER'||origin==='MAPPING') return 'unknown';
  if(/^\s*(?:#|\/\/)/.test(line)) return 'comment';
  if(origin==='INPUT'){
    if(/^\s*Feature:/.test(line)) return 'feature';
    if(/^\s*Scenario(?: Outline)?:/.test(line)) return 'scenario';
    if(authStep.test(line)) return 'authorization';
    if(/^\s*(?:\*|Given|When|Then|And|But)\s+def\s/.test(line)) return 'assignment';
    if(/^\s*(?:\*|Given|When|Then|And|But)\s/.test(line)) return 'step';
  } else if(/^\s*test(?:\.skip|\.describe)?\("/.test(line)) return 'test';
  if(/^\s*(?:[{[]|"[^"]+"\s*:)/.test(line)) return 'json';
  if(/^\s*(?:config\.|process\.env\.|(?:const|let|var)\s)/.test(line)) return 'configuration';
  return 'unknown';
}

// Only the scheme rule sees this substitution. Keep assignments, opaque
// suffixes and independent evidence visible, even on the same line.
function schemeText(line:string,context:ReturnType<typeof lineContext>) {
  if(!['feature','scenario','comment','test'].includes(context)) return line;
  const end=context==='test'?line.indexOf('",'):line.length;
  if(end<0) return line;
  const label=line.slice(0,end).replace(/(^|[\s#:"])(bearer\s+tokens?|basic\s+(?:checks?|authentication)|bearer\s+authentication)(?=\s|$|[?!,])/gi,
    (all,lead,_phrase,index:number)=>{
      const before=line.slice(0,index+1);
      return /(?:authorization|token|credentials?)["']?\s*[:=]\s*["']?\s*$/i.test(before) ? all : lead;
    });
  return label+line.slice(end);
}

// Only complete references are propagated. Unclassified bindings stay
// untrusted when used for authentication, even through another alias.
function runtimeReference(value:string,names:Set<string>,unsafe:Set<string>){
  const embedded=/^(['"])#\((\w+(?:\.\w+)*)\)\1$/.exec(value);
  const match=dynamicValue.exec(embedded?.[2]??value);
  if(!match || unsafe.has(match[2]) || /^(true|false|null|undefined|basic|bearer)$/i.test(match[2])) return false;
  const [,,root,fields,call]=match;
  if(embedded && /^TEST_\w+_Q[A-F0-9]{14}_L\d+_\d+$/.test(root) && !names.has(root)) return true;
  if(names.has(root) || root==='response' && fields || /^process\.env\.[A-Z_]\w*$/.test(value)) return true;
  if(fields && !/^(?:loginResult|session|auth)$/i.test(root)) return false;
  return /(?:token|credentials)$/i.test(root+fields) || !!call && /^(?:auth|session)$/i.test(root);
}

function tokenContext(line:string, origin:SecurityFinding['origin'], names:Set<string>,unsafe:Set<string>) {
  if (origin==='INPUT') {
    const rhs=authStep.exec(line)?.[1];
    if (rhs && runtimeReference(rhs,names,unsafe)) {
      return line.replace('=', ' ');
    }
  }
  if (origin==='OUTPUT' || origin==='BASELINE') {
    // Exact shapes emitted by reference(), encode() and convertSteps().
    return line.replace(/(const v\d+_\w*token)\s*=\s*(?=(?:\(await response\d+\.json\(\)\)\.\w+|readField\((?:body\d+|v\d+_\w+|\(await response\d+\.json\(\)\)), \["[\w.-]+"(?:,"[\w.-]+")*\]\));\s*$)/gi,'$1 ')
      .replace(/(\["Authorization"\]): String\((?:(?:"Bearer " \+ String\()?requiredValue\()?(?:args\["authToken"\]|v\d+_\w+|\(await response\d+\.json\(\)\)\.\w+|readField\((?:body\d+|v\d+_\w+|\(await response\d+\.json\(\)\)), \["[\w.-]+"(?:,"[\w.-]+")*\]\))\){1,4}(?=,| \})/gi,'$1 ');
  }
  return line;
}

// Only rule identifiers and positions leave the scanner. Never retain a match.
export function scanSecrets(text: string, origin: SecurityFinding['origin'] = 'INPUT',
  patterns: readonly RegExp[] = []): SecurityFinding[] {
  const findings: SecurityFinding[] = [];
  const lines = text.split(/\r\n?|\n/);
  let columns:string[]|undefined;
  let names=new Set<string>();
  let untrustedBindings=new Set<string>();
  let background:{names:Set<string>;literals:Set<string>}|undefined;
  let outline=false;
  let inDocument=false;
  const aliases=new Map<string,string>();
  lines.forEach((line, index) => {
    if(origin==='INPUT') {
      const declaration=/^\s*(?:\*|Given|When|Then|And|But)\s+def\s+(\w+)\s*=\s*(.+?)\s*$/.exec(line);
      const split=/^\s*(?:\*|Given|When|Then|And|But)\s+def\s+(\w+)\s*=\s*$/.exec(line);
      const name=declaration?.[1]??split?.[1];
      const rhs=authStep.exec(line)?.[1];
      if(rhs && !runtimeReference(rhs,names,untrustedBindings) &&
        (dynamicValue.test(rhs)||/^['"]#\(/.test(rhs)))
        findings.push({origin,category:'TOKEN',line:index+1,redacted:'[REDACTED]',pattern:'AMBIGUOUS_AUTH'});
      if(name) {
        const value=declaration?.[2]??lines[index+1]?.trim()??'';
        const dynamic=runtimeReference(value,names,untrustedBindings) ||
          /^(?:call(?:once)?\s+read|karate\.call)\(\s*['"][^'"]+['"]\s*\)(?:\s+[a-zA-Z_]\w*)?$/.test(value);
        if(dynamic) untrustedBindings.delete(name);
        else untrustedBindings.add(name);
        names.add(name);
      }
      if(/^\s*Scenario(?: Outline)?:/.test(line)) {
        outline=/^\s*Scenario Outline:/.test(line);
        background??={names,literals:untrustedBindings};
        names=new Set(background.names);
        untrustedBindings=new Set(background.literals);
        aliases.clear();
      }
      if(outline) for(const match of line.matchAll(/([\w.-]+)["']?\s*[:=]\s*(['"])<(\w+)>\2/g)) {
        if(rules.some(([,rule])=>rule.test(match[1]+' = "x"'))) aliases.set(match[3],match[1]);
      }
      if(/^\s*Examples:/.test(line)) columns=[];
      else if(columns && /^\s*\|/.test(line)) {
        const cells=line.trim().split('|').slice(1,-1).map(v=>v.trim());
        if(!columns.length) columns=cells;
        else cells.forEach((cell,i)=>{
          const column=columns?.[i];
          const key=column && (aliases.get(column)??column);
          if(!key || !cell || /^#\(TEST_\w+_Q[A-F0-9]{14}_L\d+_\d+\)$/.test(cell)) return;
          for(const [category,pattern] of rules) {
            if(['PASSWORD','TOKEN','CREDENTIAL'].includes(category) && pattern.test(key+' = "x"'))
              findings.push({origin,category,line:index+1,redacted:'[REDACTED]'});
          }
        });
      } else if(line.trim()&&!/^\s*#/.test(line)) columns=undefined;
    }
    // Mask only the assignment separator of a complete reference. Keep
    // scanning the entire line for signatures and independent findings.
    const references=origin==='INPUT' && /^\s*(?:\*|Given|When|Then|And|But)\s+/.test(line)
      ? line.replace(/([:=]+)\s*([a-zA-Z_]\w*)(?=\s*(?:$|[,}]))/g,(all,op,name)=>names.has(name)&&!['true','false','null'].includes(name)?' '+name:all)
      : line;
    const template=outline ? references.replace(/[:=]\s*(['"])<\w+>\1(?=\s*(?:$|[,}]))/g,' ') : references;
    const schema=/^\s*(?:\*|Given|And|But|Then)\s+match\s+/.test(template)
      ? template.replace(/:\s*(['"])##?(?:string|number|boolean|null|notnull|present|notpresent|object|array|uuid|ignore)\1(?=\s*[,}])/g,' ') : template;
    // A complete JVM lookup contains a name, never a default or computed argument.
    const sourceAssignments=origin==='INPUT' ? schema.replace(
      /([:=])\s*(?=System\.getenv\(\s*(['"])[A-Z][A-Z0-9_]{0,63}\2\s*\)\s*(?:[,;}]\s*|$))/g,' ') : schema;
    const signature=(origin==='OUTPUT'||origin==='BASELINE') && /^export async function invoke\(request: APIRequestContext, args: \{ (?:\w+|\["\w+"\]): (?:string|unknown|number|boolean)(?:; (?:\w+|\["\w+"\]): (?:string|unknown|number|boolean))* \}\) \{$/.test(sourceAssignments);
    const generated=origin==='OUTPUT'||origin==='BASELINE';
    const sanitized=signature ? sourceAssignments.replaceAll(':',' ') : generated
      ? sourceAssignments.replace(/"(password|authToken)":requiredValue\(args\["\1"\]\)(?=[,}])/g,'"$1" ') : sourceAssignments;
    const assignments=sanitized.replace(/==\s*(['"])##?(?:string|number|boolean|null|notnull|present|notpresent|object|array|uuid|ignore)\1(?=\s*$)/g,' ').replace(/([:=])(?!=)(?=\s*(?:["']#\([a-zA-Z_]\w*(?:\.\w+)*\)["']|process\.env\.[A-Z_]\w*|qeEnv\(process\.env\.((?:TEST|QA|E2E|CONDUIT)_[A-Z0-9_]+), "\2"\)|v\d+_\w+)\s*(?:$|[;,}\]]))/g,
      (sep,_s,_name,offset:number,_line:string)=> {
        const tail=String(_line).slice(offset+1).trimStart();
        if (/^(?:v\d+_|qeEnv\()/.test(tail) && origin!=='OUTPUT' && origin!=='BASELINE') return sep;
        return ' ';
      });
    const context=inDocument?'unknown':lineContext(line,origin);
    if(origin==='INPUT' && /^\s*"""/.test(line)) inDocument=!inDocument;
    let tokenText=tokenContext(assignments,origin,names,untrustedBindings);
    if(origin==='OUTPUT'||origin==='BASELINE')
      tokenText=tokenText.replace(/authToken: (?=readField\(v\d+_result, \["authToken"\]\) \}\);$)/,'authToken ');
    const forwarded=/^\s*['"]?authToken['"]?\s*:\s*(\w+)\.authToken\s*,?\s*$/.exec(line);
    if(origin==='INPUT' && inDocument && forwarded && names.has(forwarded[1]) && !untrustedBindings.has(forwarded[1]))
      tokenText=tokenText.replace(':',' ');
    const passwordText=origin==='INPUT'
      ? assignments.replace(/^(\s*(?:\*|Given|When|And|But)\s+def\s+\w*password)\s*=(?=\s*\w+\s*\+\s*TEST_PASSWORD_Q[A-F0-9]{14}_L\d+_\d+\s*$)/i,'$1 ')
      : assignments;
    const fixture=origin==='INPUT' && /^\s*\|/.test(line) &&
      /\|\s*invalid token\s*\|/i.test(line) &&
      /\bAuthorization["']?\s*:\s*(['"])Bearer invalid-test-token\1\s*}/i.test(line);
    for (const [category, pattern, kind] of rules) {
      const candidate=kind==='AUTH_SCHEME' ? schemeText(line,context) : kind || category==='PRIVATE_KEY' || origin==='PROVIDER' ? line : category==='TOKEN' ? tokenText : category==='PASSWORD' ? passwordText : assignments;
      if (pattern.test(candidate) || (origin==='INPUT' && /:\s*$/.test(candidate) && pattern.test(candidate+' "x"'))) {
        const evidence=category!=='TOKEN' ? kind : fixture ? 'INVALID_TOKEN_FIXTURE' :
          !kind && origin==='INPUT' && !/^\s*['"](?:Basic|Bearer) \S+['"]\s*$/i.test(authStep.exec(line)?.[1]??'') &&
          /[+()]/.test(authStep.exec(line)?.[1]??'') ? 'AMBIGUOUS_AUTH' : kind;
        findings.push({origin,category,...(evidence && {pattern:evidence}),line:index+1,redacted:'[REDACTED]'});
      }
    }
  });
  for (const pattern of patterns) {
    const regex = new RegExp(pattern.source, pattern.flags.replace(/[gy]/g, '') + 'g');
    for (const match of text.matchAll(regex)) {
      const line = text.slice(0, match.index).split(/\r\n?|\n/).length;
      findings.push({ origin, category: 'CONFIGURED', line, redacted: '[REDACTED]' });
    }
  }
  // Combine assignment and scheme evidence once per location, retaining
  // independent categories, signature patterns and configured rules.
  const distinct=new Map<string,SecurityFinding>();
  for(const f of findings) {
    const sameAssignment=f.pattern==='AUTH_SCHEME' &&
      /(?:authorization|token)["'\]]*\s*[:=]\s*(?:String\(\s*)?['"]?(?:bearer|basic)\s+[a-z0-9+/_=.-]+/i.test(lines[f.line-1]);
    const key=[f.origin,f.line,f.category,sameAssignment||f.pattern==='AMBIGUOUS_AUTH'?'':f.pattern].join(':');
    const prior=distinct.get(key);
    if(prior && sameAssignment) prior.pattern='AUTH_LITERAL';
    else if(!prior) distinct.set(key,f);
  }
  return [...distinct.values()];
}
