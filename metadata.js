import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, constants } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';

const run = promisify(execFile);
const tool = process.env.MUSE_EXIFTOOL || 'exiftool';
const previews = new Map();
const fail = (status, message) => { throw Object.assign(new Error(message), { status }); };
const dictionary = {
  make: ['Производитель', 'Make', 'EXIF:Make', 'Keys:Make'],
  model: ['Модель устройства', 'Model', 'EXIF:Model', 'Keys:Model'],
  date: ['Дата съёмки', 'DateTimeOriginal', 'EXIF:DateTimeOriginal', 'Keys:CreationDate'],
  software: ['Программа', 'Software', 'EXIF:Software', 'Keys:Software'],
  lens: ['Объектив', 'LensModel', 'EXIF:LensModel'],
  focal: ['Фокусное расстояние, мм', 'FocalLength', 'EXIF:FocalLength'],
  aperture: ['Диафрагма', 'FNumber', 'EXIF:FNumber'],
  exposure: ['Выдержка, с', 'ExposureTime', 'EXIF:ExposureTime'],
  iso: ['ISO', 'ISO', 'EXIF:ISO'],
  author: ['Автор', 'Artist', 'EXIF:Artist', 'Keys:Author'],
  copyright: ['Авторские права', 'Copyright', 'EXIF:Copyright', 'Keys:Copyright'],
  description: ['Описание файла', 'ImageDescription', 'EXIF:ImageDescription', 'Keys:Description'],
  gps: ['Координаты GPS']
};
const extra = ['FileType','CreationDate','CreateDate','OffsetTimeOriginal','Creator','Author','Description',
  'GPSLatitude','GPSLongitude','GPSLatitudeRef','GPSLongitudeRef','CreatorTool','ImageWidth','ImageHeight','Duration'];
const datePattern = /^([1-9]\d{3}:\d\d:\d\d \d\d:\d\d:\d\d)(?:\.\d+)?(Z|[+-]\d\d:\d\d)?$/;

async function exif(args) {
  try {
    const { stdout } = await run(tool, ['-config', '', '-charset', 'filename=UTF8', ...args], {
      timeout: 35000, maxBuffer: 1024 * 1024, windowsHide: true
    });
    return stdout;
  } catch (error) {
    if (error.code === 'ENOENT') fail(503, 'На сервере не установлен ExifTool.');
    fail(422, 'ExifTool не смог обработать файл. Проверьте формат и целостность.');
  }
}
async function inspect(file) {
  const keys = [...Object.values(dictionary).map(row=>row[1]).filter(Boolean), ...extra];
  const [tags] = JSON.parse(await exif(['-j','-n','-charset','exif=UTF8', ...keys.map(k=>'-'+k), file]));
  if (!['JPEG','PNG','WEBP','HEIC','HEIF','MOV','MP4','M4V'].includes(tags.FileType))
    fail(415,'Поддерживаются JPEG, PNG, WebP, HEIC, MOV и MP4.');
  const fields = {};
  for (const [key,[,tag]] of Object.entries(dictionary)) {
    if (tag) fields[key]=tags[tag];
  }
  fields.author ??= tags.Author ?? tags.Creator;
  fields.description ??= tags.Description;
  fields.software ??= tags.CreatorTool;
  const date = [tags.DateTimeOriginal,tags.CreationDate,tags.CreateDate].find(v=>datePattern.test(v));
  const parsed = datePattern.exec(date);
  const zone = parsed?.[2] || (date===tags.DateTimeOriginal && /^[+-]\d\d:\d\d$/.test(tags.OffsetTimeOriginal) ? tags.OffsetTimeOriginal : '');
  fields.date=parsed ? parsed[1]+zone : undefined;
  const lat=Number(tags.GPSLatitude), lon=Number(tags.GPSLongitude);
  if (Math.abs(lat)<=90 && Math.abs(lon)<=180) {
    fields.gps=[tags.GPSLatitudeRef==='S'?-Math.abs(lat):lat,tags.GPSLongitudeRef==='W'?-Math.abs(lon):lon]
      .map(value=>value.toFixed(6)).join(', ');
  }
  for(const [key,value] of Object.entries(fields)) {
    if (!['number','string'].includes(typeof value) || !String(value).trim() || String(value).length>1024 || String(value).includes('\0')) delete fields[key];
    else fields[key]=String(value);
  }
  return { fields, type:tags.FileType, shape:[tags.ImageWidth,tags.ImageHeight,tags.Duration] };
}

function assignments(fields,selected,video) {
  const args=[];
  for(const key of selected) {
    const value=fields[key];
    if(key==='gps') {
      const [lat,lon]=value.split(', ').map(Number);
      if(video) args.push('-Keys:GPSCoordinates='+lat+' '+lon);
      else args.push('-GPSLatitude='+Math.abs(lat),'-GPSLongitude='+Math.abs(lon),
        '-GPSLatitudeRef='+(lat<0?'S':'N'),'-GPSLongitudeRef='+(lon<0?'W':'E'));
    } else if(key==='date') {
      const [,stamp,zone='']=datePattern.exec(value);
      if(video) {
        const utc=zone ? new Date(stamp.slice(0,10).replaceAll(':','-')+'T'+stamp.slice(11)+zone) : null;
        const normalized=utc && Number.isFinite(+utc) ? utc.toISOString().slice(0,19).replaceAll('-',':').replace('T',' ') : stamp;
        args.push('-Keys:CreationDate='+value,'-QuickTime:CreateDate='+normalized);
      } else {
        args.push('-EXIF:DateTimeOriginal='+stamp,'-EXIF:CreateDate='+stamp,'-EXIF:OffsetTimeOriginal='+(zone==='Z'?'+00:00':zone));
      }
    } else args.push('-'+dictionary[key][video?3:2]+'='+value);
  }
  return args;
}

async function digest(file) {
  const hash=createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}
async function sample(req) {
  const limit=64*1024*1024;
  if(Number(req.headers['content-length'])>limit) fail(413,'Образец должен быть не больше 64 МиБ.');
  const dir=await fs.mkdtemp(path.join(tmpdir(),'muse-sample-'));
  try {
    const name=path.join(dir,'sample');
    const file=await fs.open(name,'wx+',0o600);
    let bytes=0;
    try {
      for await(const chunk of req.iterator({destroyOnReturn:false})) {
        bytes+=chunk.length;
        if(bytes>limit) fail(413,'Образец должен быть не больше 64 МиБ.');
        await file.writeFile(chunk);
      }
      const header=Buffer.alloc(12);
      await file.read(header,0,header.length,0);
      const signature=header.toString('hex',0,8);
      if(!signature.startsWith('ffd8ff') && signature!=='89504e470d0a1a0a' &&
        !(header.toString('ascii',0,4)==='RIFF' && header.toString('ascii',8,12)==='WEBP') &&
        header.toString('ascii',4,8)!=='ftyp') fail(415,'Выберите JPEG, PNG, WebP, HEIC, MOV или MP4.');
    } finally { await file.close(); }
    return await inspect(name);
  } finally { await fs.rm(dir,{recursive:true,force:true}); }
}

export async function metadata({req,action,entry,name,login,data,checkSession}) {
  if(!entry || !name || path.basename(name)!==name || !/\.(jpe?g|png|webp|mp4)$/i.test(name) ||
     (entry.item.file!==name && !entry.item.gallery?.includes(name))) fail(404,'Файл не найден.');
  const target=path.join(entry.dir,name);
  const originals=path.join(entry.dir,'.originals');
  const backup=path.join(originals,name);
  const version=await digest(target);
  const video=/\.mp4$/i.test(name);
  const current=await inspect(target);
  if(action==='info' || action==='preview') {
    const source=action==='preview' ? await sample(req) : null;
    const rows=[];
    for(const [key,[label,,,movie]] of Object.entries(dictionary)) {
      if(video && !movie && key!=='gps') continue;
      const before=current.fields[key], after=source?.fields[key];
      if(source ? !after : !before) continue;
      rows.push({key,label,before,after});
    }
    const canRestore=await fs.stat(backup).then(()=>true,error=>{if(error.code!=='ENOENT') throw error;return false;});
    if(!source) return {rows,canRestore,version};
    const token=randomUUID();
    if(previews.size>=50) previews.delete(previews.keys().next().value);
    previews.set(token,{target,login,version,rows,fields:source.fields});
    setTimeout(()=>previews.delete(token),300000).unref();
    return {rows,canRestore,version,token};
  }
  if(data?.version!==version) fail(409,'Файл изменился. Откройте метаданные заново.');
  const temp=await fs.mkdtemp(path.join(entry.dir,'.edit-'));
  try {
    const output=path.join(temp,name);
    if(action==='restore') {
      if(data.confirm!==true) fail(400,'Подтвердите восстановление оригинала.');
      try { await fs.copyFile(backup,output); }
      catch(error) {
        if(error.code==='ENOENT') fail(409,'Исходный файл уже восстановлен или резервной копии нет.');
        throw error;
      }
    } else {
      const preview=previews.get(data.token);
      if(!preview || preview.login!==login || preview.target!==target || preview.version!==version)
        fail(409,'Образец устарел. Выберите его заново.');
      const selected=data.selected;
      if(!Array.isArray(selected) || !selected.length || selected.length>preview.rows.length ||
        selected.some(key=>!preview.rows.some(row=>row.key===key)) || (selected.includes('gps') && data.gps!==true))
        fail(400,'Проверьте выбранные поля.');
      await exif(['-charset','exif=UTF8','-n',...assignments(preview.fields,selected,video),'-o',output,target]);
      const result=await inspect(output);
      if(result.type!==current.type || JSON.stringify(result.shape)!==JSON.stringify(current.shape))
        fail(422,'Параметры медиа изменились. Исходный файл сохранён.');
      const failed=selected.filter(key=>{
        const expected=preview.fields[key], actual=result.fields[key];
        if(key==='date') return expected.replace(/Z$/,'+00:00')!==actual?.replace(/Z$/,'+00:00');
        if(key==='gps') return !actual || expected.split(', ').some((v,i)=>Math.abs(+v-Number(actual.split(', ')[i]))>0.000002);
        if(['focal','aperture','exposure','iso'].includes(key)) return !actual || Math.abs(+expected-Number(actual))>0.00001;
        return actual!==expected;
      });
      if(failed.length) fail(422,'Не удалось записать поля «'+failed.map(k=>dictionary[k][0]).join('», «')+'». Снимите их выбор. Оригинал сохранён.');
      await fs.mkdir(originals,{recursive:true,mode:0o700});
      try { await fs.link(target,backup); }
      catch(error) { if(error.code!=='EEXIST') throw error; }
      previews.delete(data.token);
    }
    await fs.chmod(output,0o600);
    checkSession();
    await fs.rename(output,target);
    if(action==='restore') await fs.unlink(backup);
    return {ok:true};
  } finally { await fs.rm(temp,{recursive:true,force:true}); }
}
