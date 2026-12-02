const crcTable=Uint32Array.from({length:256},(_,i)=>{
  for(let j=0;j<8;j++)i=i&1?(i>>>1)^0xedb88320:i>>>1;
  return i>>>0;
});
const encoder=new TextEncoder(),decoder=new TextDecoder('utf-8',{fatal:true});
const limit=0xffffffff;
const malformed=()=>new Error('Архив Draw повреждён или использует неподдерживаемый формат ZIP.');
const bytes=(size,fields)=>{
  const data=new Uint8Array(size),view=new DataView(data.buffer);
  for(const [offset,value,wide] of fields){
    if(wide)view.setUint32(offset,value,true);
    else view.setUint16(offset,value,true);
  }
  return data;
};
const view=buffer=>new DataView(buffer);
const u16=(data,offset)=>data.getUint16(offset,true);
const u32=(data,offset)=>data.getUint32(offset,true);

async function consume(stream,size,keep){
  const reader=stream.getReader(),chunks=[];
  let offset=0,crc=0xffffffff;
  try{
    while(true){
      const {done,value}=await reader.read();
      if(done)break;
      offset+=value.byteLength;
      if(offset>size){await reader.cancel();throw malformed();}
      if(keep)chunks.push(value);
      for(const byte of value)crc=(crc>>>8)^crcTable[(crc^byte)&255];
    }
  }finally{reader.releaseLock();}
  if(offset!==size)throw malformed();
  return {crc:(crc^0xffffffff)>>>0,chunks};
}

function compression(kind){
  try{return kind==='write'?new CompressionStream('deflate-raw'):new DecompressionStream('deflate-raw');}
  catch{return null;}
}

export async function writeZip(metaName,meta,assets){
  return writeZipEntries([[metaName,new Blob([JSON.stringify(meta)])],...assets.map(asset=>['assets/'+asset.id,asset.blob])],metaName);
}

export async function writeZipEntries(files,compressed=''){
  const spans=[],entries=[];
  let offset=0,centralSize=0,count=0;
  for await(const [name,original] of files){
    count++;
    if(count>=65535||original.size>=limit||offset>=limit)throw new Error('Архив превышает вместимость стандартного формата ZIP.');
    const {crc}=await consume(original.stream(),original.size,false),filename=encoder.encode(name);
    const codec=name===compressed?compression('write'):null;
    const data=codec?await new Response(original.stream().pipeThrough(codec)).blob():original;
    const method=codec?8:0;
    spans.push(bytes(30,[[0,0x04034b50,true],[4,20],[6,0x800],[8,method],[12,33],[14,crc,true],[18,data.size,true],
      [22,original.size,true],[26,filename.length]]),filename,data);
    entries.push(bytes(46,[[0,0x02014b50,true],[4,20],[6,20],[8,0x800],[10,method],[14,33],[16,crc,true],[20,data.size,true],
      [24,original.size,true],[28,filename.length],[42,offset,true]]),filename);
    offset+=30+filename.length+data.size;centralSize+=46+filename.length;
  }
  if(offset+centralSize+22>=limit)throw new Error('Архив превышает вместимость стандартного формата ZIP.');
  const end=bytes(22,[[0,0x06054b50,true],[8,count],[10,count],[12,centralSize,true],[16,offset,true]]);
  return new Blob([...spans,...entries,end],{type:'application/zip'});
}

export async function openZip(file,{allowed,maxMetadata}){
  const scan=Math.max(0,file.size-65557),tail=view(await file.slice(scan).arrayBuffer());
  let end=tail.byteLength-22;
  while(end>=0&&(u32(tail,end)!==0x06054b50||end+22+u16(tail,end+20)!==tail.byteLength))end--;
  if(end<0||u16(tail,end+4)||u16(tail,end+6)||u16(tail,end+8)!==u16(tail,end+10))throw malformed();
  const count=u16(tail,end+10),size=u32(tail,end+12),start=u32(tail,end+16);
  if(count===65535||start+size!==scan+end||size>count*1024)throw malformed();
  const central=view(await file.slice(start,start+size).arrayBuffer()),entries=new Map();
  let offset=0, expanded=0;
  for(let i=0;i<count;i++){
    if(offset+46>size||u32(central,offset)!==0x02014b50)throw malformed();
    const length=u16(central,offset+28),extra=u16(central,offset+30),comment=u16(central,offset+32);
    if(offset+46+length+extra+comment>size)throw malformed();
    const name=decoder.decode(new Uint8Array(central.buffer,offset+46,length));
    const flags=u16(central,offset+8),method=u16(central,offset+10),crc=u32(central,offset+16);
    const packed=u32(central,offset+20),lengthOut=u32(central,offset+24),at=u32(central,offset+42);
    if(at>=start||flags&1||![0,8].includes(method)||u16(central,offset+34)||entries.has(name)||!allowed(name))throw malformed();
    if(method===0&&packed!==lengthOut)throw malformed();
    if(method===8&&name!=='assets/')expanded+=lengthOut;
    if(expanded>maxMetadata)throw new Error('Недостаточно памяти для распаковки сжатых данных Draw.');
    entries.set(name,{method,crc,packed,lengthOut,at});
    offset+=46+length+extra+comment;
  }
  if(offset!==size)throw malformed();
  const get=async(name,hold=false)=>{
    const entry=entries.get(name);
    if(!entry)throw malformed();
    const {method,crc,packed,lengthOut,at}=entry;
    const local=view(await file.slice(at,at+30).arrayBuffer());
    if(local.byteLength!==30||u32(local,0)!==0x04034b50||u16(local,8)!==method||u16(local,6)&1)throw malformed();
    const n=u16(local,26),begin=at+30+n+u16(local,28);
    if(begin+packed>start||decoder.decode(await file.slice(at+30,at+30+n).arrayBuffer())!==name)throw malformed();
    if(hold&&lengthOut>maxMetadata)throw new Error('Недостаточно памяти для чтения структуры Draw.');
    const stored=file.slice(begin,begin+packed),codec=method===8?compression('read'):null;
    if(method===8&&!codec)return null;
    const read=await consume(codec?stored.stream().pipeThrough(codec):stored.stream(),lengthOut,method===8||hold);
    if(read.crc!==crc)throw new Error('Проверка целостности архива .draw не пройдена.');
    return method===8||hold?new Blob(read.chunks):stored;
  };
  return {entries,get};
}
