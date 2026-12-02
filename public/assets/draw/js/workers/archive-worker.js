self.onmessage=async({data})=>{
  try{
    const {encodeArchive,decodeArchive,encodeDelta,decodeDelta}=await import('../export/files.js?v=115');
    const handler={encode:encodeArchive,decode:decodeArchive,'encode-delta':encodeDelta,'decode-delta':decodeDelta}[data.kind];
    const value=await handler(data.value);
    self.postMessage({value});
  }catch(error){self.postMessage({error:error.message||'Архив не обработан.'});}
};
