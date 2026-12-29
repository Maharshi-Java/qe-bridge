import { useEffect, useRef } from 'react';
import { editor } from 'monaco-editor/editor';

export default function ReviewDiff({before,after}:{before:string;after:string}) {
  const host=useRef<HTMLDivElement>(null);
  useEffect(()=>{
    const original=editor.createModel(before,'typescript');
    const modified=editor.createModel(after,'typescript');
    const view=editor.createDiffEditor(host.current!,{
      theme:'bridge',automaticLayout:true,readOnly:true,originalEditable:false,links:false,
      renderSideBySide:true,minimap:{enabled:false},maxComputationTime:1500,
    });
    view.setModel({original,modified});
    return ()=>{ view.dispose(); original.dispose(); modified.dispose(); };
  },[before,after]);
  return <div ref={host} data-testid="review-diff" style={{height:340}}/>;
}
