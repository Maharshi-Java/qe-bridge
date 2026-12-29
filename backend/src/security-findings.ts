import type { SecurityFinding } from '@qe-bridge/conversion-core';

export type SecurityStage='INPUT'|'OUTPUT'|'AI_REJECTION'|'PROJECT'|'EXPORT'|'PACKAGE_INTEGRITY';

const guidance = {
  PASSWORD:['HIGH','Possible password assignment.','Remove the value and move authentication setup outside the uploaded source.'],
  TOKEN:['HIGH','Possible authorization header, token assignment or encoded token.','Remove inline authorization values. Inspect ambiguous Basic or Bearer text locally.'],
  PRIVATE_KEY:['CRITICAL','Private key header detected.','Remove the entire key block. If it was real, follow your key rotation procedure.'],
  CREDENTIAL:['HIGH','Possible credential assignment, key pattern or embedded URL credentials.','Remove the credential and use approved external configuration.'],
  ENVIRONMENT:['HIGH','Potential sensitive environment assignment.','Keep environment values outside the project.'],
  PERSONAL_DATA:['MEDIUM','Possible personal identifier.','Replace identifying data with an approved non-identifying fixture. Review affected assertions.'],
  CONFIGURED:['HIGH','A configured security rule matched.','Inspect sensitive fields, certificate blocks and credential placeholders locally.'],
} as const;

export function describeFindings(filename:string,findings:SecurityFinding[],limit=100,
  declaredClassification:'synthetic'|'approved-sanitized'|'unspecified'='unspecified',phase?:SecurityStage) {
  const seen=new Set<string>();
  const result=[];
  for (const f of findings) {
    const id=[filename,f.origin,f.line,f.category,f.pattern ?? 'RULE'].join(':');
    if (seen.has(id)) continue;
    seen.add(id);
    const [severity,reason,action]=guidance[f.category];
    const email=f.pattern==='EMAIL';
    const signature=f.pattern==='KEY_SIGNATURE';
    const fixture=f.pattern==='INVALID_TOKEN_FIXTURE';
    const expression=f.pattern==='AMBIGUOUS_AUTH';
    const ambiguous=fixture || expression || f.pattern==="AUTH_SCHEME" || f.category==="CONFIGURED";
    const risk=signature || f.category==="PRIVATE_KEY" ? "HIGH_RISK_PATTERN"
      : ambiguous ? "UNCERTAIN" : f.category==="PERSONAL_DATA" ? "POSSIBLE_PERSONAL_INFORMATION" : "POTENTIAL_CREDENTIAL";
    const rejected=f.origin==='PROVIDER';
    // Never include even a prefix or suffix from an untrusted source line.
    const stage:SecurityStage=phase??(rejected?'AI_REJECTION':f.origin==='INPUT'?'INPUT':'OUTPUT');
    const critical=signature||f.category==='PRIVATE_KEY';
    const recoveryAction=stage==='PACKAGE_INTEGRITY'||stage==='EXPORT'?'REVIEW_PACKAGE':
      rejected?'REVIEW_PROVIDER':critical?'REMOVE_ARTIFACT':stage==='OUTPUT'?'CORRECT_OUTPUT':
      expression?'REVIEW_DYNAMIC_VALUE':f.pattern==='AUTH_SCHEME'?'REVIEW_LABEL':
      f.category==='CONFIGURED'||f.category==='ENVIRONMENT'?'REMOVE_ARTIFACT':'PARAMETERIZE';
    const instruction=stage==='PACKAGE_INTEGRITY'?'Check unexpected files, unsafe edits, destinations and skip markers. Revalidate the original package.':
      stage==='EXPORT'?'Correct the flagged project or output before previewing again.':
      rejected?'The unsafe provider proposal was discarded. Review the retained deterministic result locally.':
      stage==='OUTPUT'?'Correct the generated file at the reported line and revalidate.':
      expression?'Trace the token to its definition. Replace literal credentials or correct the unresolved expression.':
      f.pattern==='AUTH_SCHEME'?'Inspect the location locally. Rename only a verified label. Remove any actual credential.':undefined;
    result.push({...f,id,filename,risk,declaredClassification,stage,recoveryAction,
      pattern:f.pattern??'RULE' as const,confidence:critical?'HIGH':ambiguous?'UNCERTAIN':'PATTERN_MATCH',
      remediation:critical?'UNSUPPORTED':fixture||email||f.category==='PASSWORD'?'PENDING':'MANUAL_REVIEW_REQUIRED',
      remediationStatus:rejected?'NOT_APPLICABLE' as const:signature||f.category==='PRIVATE_KEY'?'BLOCKED' as const:'MANUAL_REVIEW_REQUIRED' as const,severity:signature?'CRITICAL' as const:severity,
      reason:fixture?'Possible negative authorization test fixture. Its safety is unverified.':
        expression?'Authorization expression contains an unsupported or ambiguous value.':
        f.pattern==="AUTH_LITERAL"?'Inline authorization scheme and credential pattern.':f.pattern==="AUTH_SCHEME"?"Basic or Bearer followed by text resembles authorization data. Check whether it is a label or a credential.":signature?'High-risk credential signature or embedded URL credentials.':email?'Email-shaped text may identify a person.':reason,
      excerpt:'L'+f.line+' [REDACTED]',action:instruction??(fixture?'Parameterize the complete fixture header where supported, then review its intended rejection behavior.':email?'Use an approved non-email alias, or correct the fixture locally if email syntax is required.':action),
      status:rejected?'ADVISORY' as const:'BLOCKING' as const, blocking:!rejected,
      policy:{local:rejected?'RETAIN_DETERMINISTIC_OUTPUT':'BLOCKED',groq:'BLOCKED',export:'BLOCKED',runtime:'NOT_AUTHORIZED'} as const});
    if (result.length===limit) break;
  }
  return result;
}
export type DetailedFinding=ReturnType<typeof describeFindings>[number];
