
import ts from 'typescript';

export type ValueType = 'number'|'string'|'boolean'|'array'|'unknown';
export interface Value { code:string; type:ValueType }

const numeric = new Set(['+', '-', '*', '/', '%']);
const ordered = new Set(['>', '>=', '<', '<=']);
const equality = new Set(['===', '!==', '==', '!=']);
const strings = new Set(['trim','toUpperCase','toLowerCase','replace']);

// The compiler supplies syntax only. Every emitted operand is a normalized literal,
// a renderer-owned binding or a recursively checked expression.
export function scalar(text:string, lookup:(name:string)=>Value|undefined, declared:ReadonlyMap<string,ValueType>):Value|undefined {
  if(text.length>2048) return;
  const tree=ts.createSourceFile('expression.js','('+text+'\n)',ts.ScriptTarget.ES2022,true,ts.ScriptKind.JS);
  if((tree as ts.SourceFile & {parseDiagnostics: readonly unknown[]}).parseDiagnostics.length ||
    tree.statements.length!==1) return;
  const stmt=tree.statements[0];
  if(!ts.isExpressionStatement(stmt)||!ts.isParenthesizedExpression(stmt.expression)) return;
  let remaining=96;
  function visit(node:ts.Expression,depth=0):Value|undefined {
    if(depth>24 || --remaining<0) return;
    const child=(item:ts.Expression)=>visit(item,depth+1);
    if(ts.isParenthesizedExpression(node)) return child(node.expression);
    if(ts.isIdentifier(node)) return lookup(node.text);
    if(ts.isElementAccessExpression(node) && !node.questionDotToken && ts.isNumericLiteral(node.argumentExpression)){
      const target=child(node.expression);
      const index=Number(node.argumentExpression.text);
      if(!Number.isSafeInteger(index)||index<0||!target||!['array','string'].includes(target.type)) return;
      return {code:target.code+'['+index+']',type:target.type==='string'?'string':'unknown'};
    }
    if(ts.isNumericLiteral(node)){
      const n=Number(node.text);
      if(!Number.isFinite(n)||Math.abs(n)>Number.MAX_SAFE_INTEGER) return;
      return {type:'number',code:String(n)};
    }
    if(ts.isStringLiteral(node)){
      if(/#\(|^##?[\w?[]|<[\w.-]+>/.test(node.text)) return;
      return {type:'string',code:JSON.stringify(node.text)};
    }
    if(node.kind===ts.SyntaxKind.TrueKeyword||node.kind===ts.SyntaxKind.FalseKeyword)
      return {type:'boolean',code:node.kind===ts.SyntaxKind.TrueKeyword?'true':'false'};
    if(ts.isPrefixUnaryExpression(node)){
      const arg=child(node.operand);
      const op=ts.tokenToString(node.operator);
      if(!arg || !(op==='!' && arg.type==='boolean' || (op==='+'||op==='-') && arg.type==='number')) return;
      return {type:arg.type,code:'('+op+arg.code+')'};
    }
    if(ts.isBinaryExpression(node)){
      const op=ts.tokenToString(node.operatorToken.kind);
      if(!op) return;
      const a=child(node.left), b=child(node.right);
      if(!a||!b||a.type==='unknown'||b.type==='unknown'||a.type==='array'||b.type==='array') return;
      let type:ValueType;
      if(op==='+' && (a.type==='string'||b.type==='string')) type='string';
      else if(numeric.has(op) && a.type==='number' && b.type==='number') type='number';
      else if(ordered.has(op) && a.type==='number' && b.type==='number') type='boolean';
      else if((op==='&&'||op==='||') && a.type==='boolean' && b.type==='boolean') type='boolean';
      else if(equality.has(op) && a.type===b.type)
        return {type:'boolean',code:'(('+a.code+' as '+a.type+') '+op+' '+b.code+')'};
      else return;
      return {type,code:'('+a.code+' '+op+' '+b.code+')'};
    }
    if(ts.isConditionalExpression(node)){
      const condition=child(node.condition), yes=child(node.whenTrue), no=child(node.whenFalse);
      if(condition?.type!=='boolean'||!yes||!no||yes.type!==no.type||yes.type==='unknown') return;
      return {type:yes.type,code:'('+condition.code+' ? '+yes.code+' : '+no.code+')'};
    }
    if(ts.isPropertyAccessExpression(node) && !node.questionDotToken && node.name.text==='length'){
      const owner=child(node.expression);
      if(owner?.type==='string'||owner?.type==='array') return {type:'number',code:owner.code+'.length'};
      return;
    }
    if(!ts.isCallExpression(node)||node.questionDotToken||node.typeArguments||
       !ts.isPropertyAccessExpression(node.expression)||node.expression.questionDotToken||
       !ts.isIdentifier(node.expression.name)) return;
    const owner=node.expression.expression;
    const method=node.expression.name.text;
    if(!node.arguments.length){
      if(ts.isIdentifier(owner) && !declared.has(owner.text)){
        if(owner.text==='Date' && method==='now') return {type:'number',code:'Date.now()'};
        if(owner.text==='Math' && method==='random') return {type:'number',code:'Math.random()'};
        if(owner.text==='karate' && method==='uuid') return {type:'string',code:'crypto.randomUUID()'};
      }
      if(method==='toISOString' && ts.isNewExpression(owner) && !owner.typeArguments &&
        ts.isIdentifier(owner.expression) && owner.expression.text==='Date' && !declared.has('Date') &&
        owner.arguments?.length===0) return {type:'string',code:'new Date().toISOString()'};
    }
    if(!strings.has(method)||node.arguments.length!==(method==='replace'?2:0)) return;
    const receiver=child(owner);
    if(receiver?.type!=='string') return;
    const args:string[]=[];
    for(const item of node.arguments){
      const arg=child(item);
      if(arg?.type!=='string') return;
      args.push(arg.code);
    }
    return {type:'string',code:receiver.code+'.'+method+'('+args.join(', ')+')'};
  }
  return visit(stmt.expression.expression);
}
