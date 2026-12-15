import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { metadata } from '../metadata.js';

const tool = process.env.MUSE_EXIFTOOL || 'exiftool';
const available = spawnSync(tool, ['-ver'], {windowsHide:true}).status === 0;
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');

test('metadata transfer is selective, versioned and reversible', {skip:!available && 'Install ExifTool'}, async t => {
  const dir = await mkdtemp(path.join(tmpdir(), 'muse-metadata-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const target = path.join(dir,'image.png');
  const source = path.join(dir,'source.png');
  await writeFile(target,png);
  execFileSync(tool,['-EXIF:Make=Apple','-EXIF:Model=iPhone 15','-EXIF:DateTimeOriginal=2024:07:08 10:11:12',
    '-GPSLatitude=45','-GPSLatitudeRef=N','-GPSLongitude=35','-GPSLongitudeRef=E','-o',source,target],{stdio:'pipe'});
  const sample=await readFile(source);
  const entry={dir,item:{file:'image.png'}};
  const call=(action,data={},login='first',name=entry.item.file)=>{
    const req=Readable.from([sample]);
    req.headers={};
    return metadata({req,action,entry,name,login,data,checkSession(){}});
  };
  await assert.rejects(call('info',{},'first','../image.png'),{status:404});
  const {token,version,rows}=await call('preview');
  assert.ok(rows.some(row=>row.key==='gps'));
  assert.deepEqual(await readFile(target),png);
  const data={token,version,selected:['model','make','date']};
  await assert.rejects(call('apply',data,'second'),{status:409});
  await assert.rejects(call('apply',{...data,selected:['gps']}),{status:400});
  await assert.rejects(call('apply',{...data,selected:['Orientation']}),{status:400});
  await call('apply',data);
  const updated=await call('info');
  assert.equal(updated.canRestore,true);
  assert.equal(updated.rows.find(row=>row.key==='model').before,'iPhone 15');
  assert.ok(!updated.rows.some(row=>row.key==='gps'));
  await assert.rejects(call('apply',data),{status:409});
  const next=await call('preview');
  await call('apply',{token:next.token,version:next.version,selected:['gps'],gps:true});
  const final=await call('info');
  assert.ok(final.rows.some(row=>row.key==='gps'));
  await call('restore',{version:final.version,confirm:true});
  assert.deepEqual(await readFile(target),png);
  assert.equal((await call('info')).canRestore,false);
});
