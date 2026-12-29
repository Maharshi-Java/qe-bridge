import { renderFeature, scanSecrets } from '@qe-bridge/conversion-core';
import { convertProject } from './convert-project.js';
import { RequestError } from './contracts.js';
import { receipt, restore, revisionOf } from './provenance.js';
import { project } from './project.js';
import { adapt, link } from './link.js';
import { layout } from './profiles.js';
import type { ValidationRequest } from './validate-project.js';
import type { Item } from './review-items.js';

// Rebuild only the affected standalone output using authenticated fragments.
// A changed file must be reconciled first, never overwrite a local correction.
export async function changeMapping(input:ValidationRequest,item:Item) {
  const {project:original,revision,profile,settings,provenance}=input;
  const baseline=await convertProject({project:original,revision,profile,settings},{environment:{}},true);
  restore(baseline,provenance);
  const result=baseline.results.find(r=>r.output===item.path);
  const output=baseline.files.find(f=>f.path===item.path);
  const current=input.files.find(f=>f.path===item.path);
  const stale=()=>new RequestError('STALE_PROJECT');
  if (!result?.mappings || !result.origins || !output || !current || output.content!==current.content) throw stale();
  const lines=output.content.split('\n');
  if (item.category==='MIGRATION_SKIP') {
    const scenario=result.mappings.scenarios.find(s=>s.executionId===item.executionId);
    if (!scenario || scenario.tags.includes('@ignore') || !item.line || scenario.status!=='CONVERTED' ||
      !lines[item.line-1]?.startsWith('  test.skip('+JSON.stringify(scenario.title)+',')) throw stale();
    lines[item.line-1]=lines[item.line-1].replace('test.skip(','test(');
    output.content=lines.join('\n').replace('// AI-ASSISTED: affected tests remain skipped pending human review.',
      '// AI-ASSISTED: see revision-bound review records.');
  } else {
    const file=project(original,true).files.find(f=>f.path===result.source);
    if (!file?.feature) throw stale();
    const supplements=new Map<string,()=>string[]>();
    const origins=result.origins;
    const key=(o:{executionId:string;stepId:string})=>o.executionId+':'+o.stepId;
    for (const o of origins) {
      if (o.origin!=='AI_ASSISTED' || (o.stepId===item.stepId && o.executionId===item.executionId)) continue;
      const fragment=o.assistedLines.map(n=>lines[n-1].slice(4));
      supplements.set(key(o),()=>fragment);
    }
    const rendered=renderFeature(file.feature,result.source,supplements);
    const plan=layout(profile,settings);
    const links=link(file,output.path,[],plan,new Map(),new Map(),new Map());
    if (!links || links.environment.length) throw stale();
    output.content=adapt(rendered,output.path,links,plan,baseline.files.filter(f=>!f.sources.length),false);
    const {steps,assertions,scenarios,warnings}=rendered;
    result.mappings={steps,assertions,scenarios,warnings};
    result.origins=steps.map(s=>{
      const prior=origins.find(o=>key(o)===key(s));
      const assisted=supplements.has(key(s));
      return {stepId:s.stepId,executionId:s.executionId,generatedLines:s.generatedLines,
        assistedLines:assisted ? s.generatedLines.slice(-prior!.assistedLines.length) : [],
        origin:assisted?'AI_ASSISTED':s.status==='CONVERTED'?'DETERMINISTIC':'UNRESOLVED'};
    });
  }
  if (scanSecrets(output.content,'OUTPUT').length) throw new RequestError('SECURITY_REVIEW');
  const files=input.files.map(f=>f===current?{path:f.path,content:output.content}:f);
  return {...input,files,generatedRevision:revisionOf(revision,baseline.profile,baseline.settings,files),
    provenance:receipt(baseline,baseline.files,baseline.results)};
}
