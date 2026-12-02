// Notebook failures are reported together after the other jobs finish.
export async function notebookJobs(items, process, limit=2){
  let next=0;
  const errors=[];
  await Promise.all(Array.from({length:Math.min(limit,items.length)},async()=>{
    for(;;){
      const index=next++;
      if(index>=items.length)return;
      try{await process(items[index]);}
      catch(error){errors.push(error);}
    }
  }));
  return errors;
}
