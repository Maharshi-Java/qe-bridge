import { crc32 } from 'node:zlib';
import { scanSecrets } from '@qe-bridge/conversion-core';
import { bound } from './archive.js';
import { RequestError } from './contracts.js';
import { safePath } from './project.js';
import { excluded } from './project-policy.js';
import type { GeneratedInput } from './revision.js';

// ZIP32 STORE only. UTF-8 regular files, fixed DOS epoch, no extras or links.
export function packageZip(files:GeneratedInput[]) {
  bound(files.length,1152);
  const paths=new Set<string>(),folders=new Set<string>();
  const records:Buffer[]=[],directory:Buffer[]=[];
  let offset=0,total=0;
  for (const {path,content} of files) {
    if (safePath(path,340)!==path || (path!=='.env.example' && excluded(path)) ||
      !/(\.ts|\.json|\.md|\.xml|\.csv)$|^(\.gitignore|\.env\.example)$/i.test(path) ||
      /\.(zip|tar|gz|7z|rar|jar)(\.|\/)/i.test(path) || content.includes('\0') || Buffer.from(content).toString('utf8')!==content)
      throw new RequestError('UNSAFE_PATH');
    const key=path.toUpperCase();
    if (paths.has(key)||folders.has(key)) throw new RequestError('OUTPUT_COLLISION');
    const parts=key.split('/');
    while (parts.pop() && parts.length) {
      const parent=parts.join('/');
      if (paths.has(parent)) throw new RequestError('OUTPUT_COLLISION');
      folders.add(parent);
    }
    paths.add(key);
    bound(total+=Buffer.byteLength(content),16*1024*1024);
    const findings=scanSecrets(content,'OUTPUT');
    if (findings.length) throw new RequestError('SECURITY_REVIEW',{stage:'EXPORT',path,securityFindings:findings.slice(0,10)});
    const name=Buffer.from(path),data=Buffer.from(content);
    bound(name.length,1024);
    const local=Buffer.alloc(30),central=Buffer.alloc(46);
    local.writeUInt32LE(0x04034b50);
    local.writeUInt16LE(20,4);
    local.writeUInt16LE(0x800,6);
    local.writeUInt16LE(33,12);
    local.writeUInt32LE(crc32(data),14);
    local.writeUInt32LE(data.length,18);
    local.writeUInt32LE(data.length,22);
    local.writeUInt16LE(name.length,26);
    central.writeUInt32LE(0x02014b50);
    central.writeUInt16LE(20,4);
    local.copy(central,6,4);
    central.writeUInt32LE(offset,42);
    records.push(local,name,data);
    directory.push(central,name);
    offset+=local.length+name.length+data.length;
  }
  const end=Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(files.length,8);
  end.writeUInt16LE(files.length,10);
  const size=directory.reduce((sum,b)=>sum+b.length,0);
  end.writeUInt32LE(size,12);
  end.writeUInt32LE(offset,16);
  bound(offset+size+22,18*1024*1024);
  return Buffer.concat([...records,...directory,end]);
}
