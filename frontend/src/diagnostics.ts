import type { UnresolvedItem } from '@qe-bridge/conversion-core';

export function groupIssues(items: UnresolvedItem[]) {
  const key = (item: UnresolvedItem, line?: number) =>
    JSON.stringify([item.filename,item.executionId,line]);
  const locations = new Map<string, UnresolvedItem>();
  for (const item of items) {
    if (item.executionId && item.stepId && item.sourceLine &&
      ['UNSUPPORTED_STEP','UNSUPPORTED_ASSERTION','CONTEXT_REQUIRED'].includes(item.category)) {
      locations.set(key(item,item.sourceLine),item);
    }
  }
  // Settings may precede the method that failed. Resolve both directions,
  // limiting each walk to this execution and retaining orphaned items.
  const roots = new Map<UnresolvedItem,UnresolvedItem>();
  const groups = new Map<UnresolvedItem,UnresolvedItem[]>();
  for (const item of items) {
    let root=item;
    const path=new Set<UnresolvedItem>();
    while (root.blockedByLine && !roots.has(root)) {
      if (path.has(root)) break;
      path.add(root);
      const parent=locations.get(key(root,root.blockedByLine));
      if (!parent) break;
      root=parent;
    }
    root=roots.get(root)??root;
    for (const node of path) roots.set(node,root);
    const affected=groups.get(root)??[];
    if (item!==root) affected.push(item);
    groups.set(root,affected);
  }
  return [...groups].map(([root,affected])=>({root,affected}));
}

export function guidance(item:UnresolvedItem) {
  if(item.eligibilityReason==='Security review required')
    return ['Security','Review the redacted security findings, correct the source locally and rescan.'];
  if(item.category==='INVALID_GENERATED_CODE')
    return ['TypeScript','Open Diagnostics, correct the generated code and revalidate.'];
  if(item.category==='DUPLICATE_ASSERTION')
    return ['Duplicate','Compare the generated assertions in their request stages before editing.'];
  if(item.reason.startsWith('Supply and analyze'))
    return ['Dependency','Supply the referenced file in Migration prerequisites or include it in the project, then analyze again.'];
  if(item.command==='url')
    return ['Destination','Check the URL declaration and environment mapping before reconverting.'];
  if(item.command==='configure' || item.command==='set')
    return ['Request setup','Review the unsupported state change before relying on later requests.'];
  if(item.command && ['path','request','param','params','header','headers','form field'].includes(item.command))
    return ['Request setup','Check the setting and referenced values, then reconvert the request.'];
  if(item.command==='def') return ['Variable','Check the declaration and earlier bindings before reconverting its consumers.'];
  if(item.command==='method')
    return ['HTTP request','Check the preceding URL, settings and HTTP method. No request was executed.'];
  if(item.assertionId) return ['Assertion',item.requiredBehavior];
  if(item.category==='CONTEXT_REQUIRED') return ['Execution context',item.requiredBehavior];
  return ['Conversion syntax',item.requiredBehavior];
}

