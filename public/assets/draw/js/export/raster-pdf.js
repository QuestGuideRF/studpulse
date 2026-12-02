const text=new TextEncoder();

// Only one page is rasterized at a time. Blob parts keep the compressed pages separate.
export async function rasterPDF(parts,render){
  const chunks=[],offsets=[0],pageIds=[];
  let bytes=0;
  const append=(...segments)=>{
    for(const value of segments){
      const data=typeof value==='string'?text.encode(value):value;
      chunks.push(data);bytes+=data.size??data.byteLength;
    }
  };
  const object=(id,...body)=>{
    offsets[id]=bytes;
    append(id+' 0 obj\n',...body,'\nendobj\n');
  };
  append('%PDF-1.4\n',Uint8Array.of(37,226,227,207,211,10));
  object(1,'<< /Type /Catalog /Pages 2 0 R >>');
  for(let i=0;i<parts.length;i++){
    const part=parts[i],id=3+i*3,draw=id+1,image=id+2;
    const {blob,width,height}=await render(part);
    if(blob.type!=='image/jpeg')throw new Error('Браузер не может сохранить растровую страницу PDF.');
    const w=part.page.width.toFixed(3),h=(part.bottom-part.top).toFixed(3);
    const painting='q '+w+' 0 0 '+h+' 0 0 cm /Im Do Q\n';
    pageIds.push(id+' 0 R');
    object(id,`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${w} ${h}] /Contents ${draw} 0 R /Resources << /XObject << /Im ${image} 0 R >> >> >>`);
    object(draw,'<< /Length '+painting.length+' >>\nstream\n',painting,'endstream');
    object(image,`<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${blob.size} >>\nstream\n`,blob,'\nendstream');
  }
  object(2,`<< /Type /Pages /Count ${pageIds.length} /Kids [${pageIds.join(' ')}] >>`);
  const xref=bytes;
  if(xref>=1e10)throw new Error('PDF превышает вместимость таблицы ссылок. Экспортируйте тетрадь по частям.');
  const references=offsets.slice(1).map(offset=>String(offset).padStart(10,'0')+' 00000 n \n');
  append('xref\n0 '+offsets.length+'\n0000000000 65535 f \n',references.join(''),
    'trailer\n<< /Size '+offsets.length+' /Root 1 0 R >>\nstartxref\n'+xref+'\n%%EOF\n');
  return new Blob(chunks,{type:'application/pdf'});
}
