export async function notebookJobs(items, run, concurrency = 2, onProgress = null){
  let next = 0;
  let completed = 0;
  const errors = [];
  const report = () => {
    try{onProgress?.({completed,total:items.length,failed:errors.length});}catch{}
  };
  report();
  await Promise.all(Array.from({length:Math.min(concurrency,items.length)},async()=>{
    for(;;){
      const index = next++;
      if(index >= items.length)return;
      try{
        await run(items[index]);
      }catch(error){
        errors.push(error);
      }finally{
        completed++;
        report();
      }
    }
  }));
  return errors;
}
