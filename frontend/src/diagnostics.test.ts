import {expect,test} from 'vitest';
import {convertKarate,validateConversion} from '@qe-bridge/conversion-core';
import {groupIssues,guidance} from './diagnostics';

function report(source:string){
  const c=convertKarate('Feature: Diagnostics\n'+source,'flow.feature');
  if(!c.ok) throw Error('Invalid synthetic fixture');
  return validateConversion(c,{typeCheck:false});
}

test('tracks declaration, setting, method, assertion and subsequent slug consumers',()=>{
  const r=report(`Scenario: Create
* def title = unknownCall()
* url 'https://demo.invalid'
* request {title:'#(title)'}
* method post
* status 201
* def slug = response.slug
* path slug
* method get
* status 200`);
  const groups=groupIssues(r.unresolvedItems);
  expect(groups).toHaveLength(1);
  expect(groups[0].root.sourceLine).toBe(3);
  expect(groups[0].affected.map(i=>i.sourceLine)).toEqual([4,5,6,7,8,9,10,11]);
  expect(r.parity.matched).toBe(0);
  expect(r.unresolvedItems).toHaveLength(9);
});

test('isolates Background failures by execution and keeps independent syntax issues',()=>{
  const r=report(`Background:
* url missing
Scenario Outline: Check <id>
* path '<id>'
* method get
* status 200
* custom operation
Examples:
| id |
| one |
| two |`);
  const groups=groupIssues(r.unresolvedItems);
  expect(groups).toHaveLength(4);
  const urls=groups.filter(g=>g.root.sourceLine===3);
  expect(urls).toHaveLength(2);
  for(const {root,affected} of urls){
    expect(affected).toHaveLength(3);
    expect(affected.every(i=>i.executionId===root.executionId)).toBe(true);
    expect(guidance(root)[0]).toBe('Destination');
  }
});

test('independent missing dependencies and security gates have distinct recovery advice',()=>{
  const r=report("Scenario: Missing\n* def helper = call read('missing.feature')\n* custom operation");
  const groups=groupIssues(r.unresolvedItems);
  expect(groups.map(g=>guidance(g.root)[0])).toEqual(['Dependency','Conversion syntax']);
  expect(guidance({...groups[0].root,eligibilityReason:'Security review required'})[0]).toBe('Security');
});

test('orphaned causes and same line numbers in different files retain each item',()=>{
  const r=report('Scenario: Check\n* url missing\n* method get\n* status 200');
  const [url,method,status]=r.unresolvedItems;
  const groups=groupIssues([{...url,filename:'other.feature'},method,status]);
  expect(groups.map(g=>g.root.sourceLine)).toEqual([3,4]);
  expect(groups[1].affected).toEqual([status]);
});

