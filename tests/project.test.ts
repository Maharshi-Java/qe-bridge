import { crc32, deflateRawSync } from 'node:zlib';
import { expect, test } from 'vitest';
import { project } from '../backend/src/project.js';
import { projectLimits as cap } from '../backend/src/project-policy.js';

const raw = (path: string, source: string) => ({ path, data: Buffer.from(source).toString('base64') });
const simple = "Feature: Login\nScenario: Basic\n* url 'https://demo.invalid'\n* method get\n* status 200";
const fixture = [
  raw('shared/login.feature', simple),
  raw('tests/login.feature', [
    'Feature: Login cases', 'Background:', "* callonce read('classpath:shared/login.feature')",
    'Scenario Outline: Find <id>', "* def data = read('missing.json')", '* status 200',
    'Examples:', '| id |', '| 1 |', '| 2 |',
  ].join('\n')),
  raw('tests/read.feature', "Feature: Read\nScenario: Get\n* call read('shared/login.feature')\n* unknown operation"),
  raw('karate-config.js', "function fn() { karate.callSingle('classpath:shared/login.feature'); return karate.env }"),
  raw('karate-config-qa.js', "karate.call('helper.js')"),
  raw('lib/helper.js', "throw new Error('must never run')\nJava.type('demo.Tools')"),
  raw('lib/Tools.java', 'class Tools {}'), raw('lib/Runner.java', '@Karate.Test'),
  raw('data/item.json', '{"id":1}'), raw('data/item.xml', '<item/>'), raw('data/item.csv', 'id'),
  raw('settings.properties', 'mode=demo'), raw('settings.yaml', 'mode: demo'),
  raw('pom.xml', '<project/>'), raw('build.gradle', ''), raw('README.md', 'unsupported'),
  raw('target/ignore.feature', simple), raw('.env.test', 'excluded'),
  raw('playwright/.auth/state.json', '{}'), raw('client.pem', 'excluded'),
  raw('private.json', '{"password":"SYNTHETIC_SENTINEL"}'),
];
const analyze = (files = fixture) => project({ name: 'demo', files }, true);

test('folder inventory preserves paths, expanded counts, syntax and redacted findings', () => {
  const imported = project({ name: 'demo', files: fixture }, false);
  expect(imported.status).toBe('IMPORTED');
  expect(imported.references).toEqual([]);
  const result = analyze([...fixture].reverse());
  expect(result.revision).toBe(imported.revision);
  expect(result.summary).toMatchObject({
    discovered: 21, included: 15, excluded: 4, blocked: 1, unsupported: 1, features: 3,
    scenarios: 3, executions: 4, steps: 11, assertions: 3, configurations: 4, helpers: 2,
    testData: 3, runners: 1, builds: 2, parsingFailures: 0, manualReview: 2,
  });
  const features = result.files.filter(f => f.feature);
  expect(new Set(features.map(f => f.feature?.featureId)).size).toBe(3);
  expect(features[1].feature?.background?.steps[0]).toMatchObject({ line: 3, stepId: expect.stringContaining('tests/login.feature') });
  expect(features[0].complexity).toBe('LOW');
  expect(features[1].complexity).toBe('HIGH');
  expect(features[2].syntax?.[1].support).toBe('UNSUPPORTED');
  expect(result.references.map(r => r.category)).toEqual(expect.arrayContaining([
    'CALL_ONCE','CALL','READ','CLASSPATH','JAVA','KARATE_CALL','CALL_SINGLE','HELPER','AUTHENTICATION','CONFIGURATION','JAVASCRIPT',
  ]));
  expect(result.references).toContainEqual(expect.objectContaining({ path: 'tests/login.feature', line: 5,
    syntax: "* def data = read('missing.json')", category: 'READ' }));
  expect(JSON.stringify(result)).not.toContain('SYNTHETIC_SENTINEL');
  expect(result.files.find(f => f.path === 'private.json')?.securityFindings[0].redacted).toBe('[REDACTED]');
  expect(result.files.filter(f => f.classification === 'EXCLUDED').every(f => !f.source)).toBe(true);
});

test('readiness is deterministic and parse failures preserve sibling files', () => {
  expect(analyze([fixture[0]]).complexity).toBe('LOW');
  expect(analyze([raw('outline.feature', 'Feature: Outline\nScenario Outline: <id>\n* status 200\nExamples:\n| id |\n| 1 |')]).complexity).toBe('MEDIUM');
  expect(analyze([fixture[2]]).complexity).toBe('HIGH');
  const result = analyze([fixture[0], raw('bad.feature', 'Scenario: broken')]);
  expect(result).toMatchObject({ status: 'PARTIAL', complexity: 'UNKNOWN', summary: { parsingFailures: 1, scenarios: 1 } });
  expect(result.files[0].errors?.length).toBeGreaterThan(0);
});

// Generate controlled ZIP32 records in memory, including intentionally inconsistent metadata.
function archive(names: string[], mode = 0, text = simple, declared?: number) {
  const local: Buffer[] = [], central: Buffer[] = [];
  let offset = 0;
  for (const filename of names) {
    const name = Buffer.from(filename), bytes = Buffer.from(text);
    const data = deflateRawSync(bytes);
    const header = Buffer.alloc(30), entry = Buffer.alloc(46);
    header.writeUInt32LE(0x04034b50);
    header.writeUInt16LE(20, 4);
    header.writeUInt16LE(8, 8);
    header.writeUInt32LE(crc32(bytes), 14);
    header.writeUInt32LE(data.length, 18);
    header.writeUInt32LE(declared ?? bytes.length, 22);
    header.writeUInt16LE(name.length, 26);
    entry.writeUInt32LE(0x02014b50);
    entry.writeUInt16LE(0x0314, 4);
    header.copy(entry, 6, 4);
    entry.writeUInt16LE(mode, 40);
    entry.writeUInt32LE(offset, 42);
    local.push(header, name, data);
    central.push(entry, name);
    offset += header.length + name.length + data.length;
  }
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(names.length, 8);
  end.writeUInt16LE(names.length, 10);
  end.writeUInt32LE(Buffer.concat(central).length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...local, ...central, end]);
}
const zipped = (zip: Buffer) => project({ name: 'demo', zip: zip.toString('base64') }, true);

test('valid nested ZIP produces the same inventory and revision as a folder', () => {
  const paths = ['a/file.feature', 'b/file.feature'];
  expect(zipped(archive(paths))).toEqual(analyze(paths.map(p => raw(p, simple))));
});

test.each(['../escape.feature','/abs','C:/file','a//b','a/./b','a\\..\\b','a/NUL.txt','x.zip','a.tar.gz'])(
  'reject unsafe path or nested archive %s in folder and ZIP', path => {
    expect(() => zipped(archive([path]))).toThrow();
    expect(() => analyze([raw(path, simple)])).toThrow();
  });

test('reject normalized duplicates, directory collisions and symlinks', () => {
  for (const names of [['A/file','a/FILE'],['é','e\u0301'],['abc','abc/d']]) {
    expect(() => zipped(archive(names))).toThrow();
    expect(() => analyze(names.map(p => raw(p, 'x')))).toThrow();
  }
  expect(() => zipped(archive(['link'], 0xa1ff))).toThrow();
});

test('reject malformed archives, concealed nested ZIPs and decompression limit violations', () => {
  const bad = archive(['safe']);
  bad[30] ^= 1;
  for (const bytes of [bad, Buffer.from('bad'), archive(['x'], 0, 'PK\u0003\u0004'),
    archive(['x'], 0, simple, 5), archive(['x'], 0, 'x'.repeat(100000)),
    archive(['x'], 0, simple, cap.file + 1), Buffer.alloc(cap.archive + 1)]) {
    expect(() => zipped(bytes)).toThrow();
  }
  expect(() => analyze(Array.from({ length: cap.entries + 1 }, (_, i) => raw(String(i), '')))).toThrow();
  expect(() => analyze(Array.from({ length: 17 }, (_, i) => raw(String(i), 'x'.repeat(cap.file))))).toThrow();
});


test('ignored folder entries need only metadata and cannot bypass checks for included files', () => {
  const paths = ['.git/config','.idea/workspace.xml','node_modules/demo/index.js','build/app.js','dist/bundle.js',
    'karate-reports/index.html','a.tmp','Demo.class','.env','storageState.json','server.crt','client.jks'];
  const files = paths.map(path => ({ path, size: 10 }));
  const result = project({ name: 'local', files }, false);
  expect(result.summary.excluded).toBe(paths.length);
  expect(result.files.every(f => f.source === undefined)).toBe(true);
  expect(() => project({ name: 'local', files: [{ path: 'a.feature', size: 0 }] }, true)).toThrow();
  expect(() => analyze([raw('large.json','x'.repeat(cap.file + 1))])).toThrow();
});

test('blocks suspicious text without returning private snippets, paths or references', () => {
  const result = analyze([raw('bad.xml', '<password>SYNTHETIC_SENTINEL</password>'),
    raw('sample.csv', 'user,password\nsample,SYNTHETIC_SENTINEL'),
    raw('test.feature', simple + '\n* def password = "SYNTHETIC_SENTINEL"'),
    raw('helper.js', 'bad\u0000file')]);
  expect(result.summary.blocked).toBe(4);
  expect(result.references).toEqual([]);
  expect(JSON.stringify(result)).not.toContain('SYNTHETIC_SENTINEL');
  expect(() => analyze([raw('user@example.invalid.json', '{}')])).toThrow();
});

test('ZIP entry count, total, encryption, CRC and overlapping records are enforced', () => {
  const encrypted = archive(['a']);
  encrypted.writeUInt16LE(1, encrypted.readUInt32LE(encrypted.length - 6) + 8);
  const crc = archive(['a']);
  crc.writeUInt32LE(0, 14);
  crc.writeUInt32LE(0, crc.readUInt32LE(crc.length - 6) + 16);
  const overlap = archive(['a','a']);
  overlap.writeUInt32LE(0, overlap.readUInt32LE(overlap.length - 6) + 47 + 42);
  const count = archive(Array.from({ length: cap.entries + 1 }, (_, i) => String(i)));
  const block = Array.from({ length: 32000 }, (_, i) => i.toString(36)).join('\\n');
  const total = archive(Array.from({ length: 30 }, (_, i) => String(i)), 0, block);
  for (const bytes of [count, total, encrypted, crc, overlap]) expect(() => zipped(bytes)).toThrow();
});


test('ISSUE-001 blocked replacements change revision, keep location and rescan before conversion',()=>{
  const path='nested/demo.feature';
  const scan=(value:string)=>analyze([raw(path,simple+"\n* def username = '"+value+"'")]);
  const a=scan('alias1@example.invalid'), b=scan('alias2@example.invalid');
  expect(a.revision).toBe(scan('alias1@example.invalid').revision);
  expect(a.revision).not.toBe(b.revision);
  expect(b.files[0].securityFindings[0]).toMatchObject({filename:path,line:6,category:'PERSONAL_DATA',blocking:true});
  expect(b.files[0].source).toBeUndefined();
  expect(JSON.stringify(b)).not.toContain('alias2');
  const fixed=scan('approved_user42');
  expect(fixed.revision).not.toBe(b.revision);
  expect(fixed.files[0]).toMatchObject({status:'ANALYZED',securityFindings:[]});
});


test('ZIP additions resolve missing resources without replacing archive members',()=>{
  const zip=archive(['svc/root.feature'],0,"Feature: One\nScenario: Use\n* def x = call read('helper.feature')").toString('base64');
  const original=project({name:'demo',zip},true);
  const additions=[raw('svc/helper.feature',simple)];
  const updated=project({name:'demo',zip,additions},true);
  expect(updated.revision).not.toBe(original.revision);
  expect(updated.dependencies?.graph.edges[0].targetPath).toBe('svc/helper.feature');
  expect(()=>project({name:'demo',zip,additions:[raw('svc/root.feature',simple)]},true)).toThrow();
});
