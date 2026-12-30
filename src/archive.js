import { restore } from './snapshot.js';

export const DB_NAME = 'the-skyscraper-auto';
export function openArchive(timeout=5000) {
  return new Promise((resolve,reject)=>{
    const req=indexedDB.open(DB_NAME,1);
    let late=false;
    const timer=setTimeout(()=>{
      late=true;
      reject(new Error('自動保存を開けません。別タブを閉じて再試行してください'));
    },timeout);
    req.onupgradeneeded=()=>{
      if (late) return req.transaction.abort();
      req.result.createObjectStore('saves');
    };
    req.onerror=()=>{ clearTimeout(timer); reject(req.error); };
    req.onsuccess=()=>{
      clearTimeout(timer);
      const db=req.result;
      db.onversionchange=()=>db.close();
      if (late) db.close();
      else resolve(db);
    };
  });
}

function inspect(entries) {
  const head=entries.get('head');
  entries.delete('head');
  const ids=[...entries.keys()].sort((a,b)=>b-a);
  const max=ids[0]??0;
  if (![head??0,...ids].every(n=>Number.isSafeInteger(n)&&n>=0&&n<Number.MAX_SAFE_INTEGER))
    throw new Error('保存番号を確認できません');
  const slots=[];
  for (const id of ids) {
    const record=entries.get(id);
    if (record?.format && record.format!=='auto/1') throw new Error('未対応の保存版です');
    try {
      if (record.id!==id) continue;
      restore(record);
      slots.push(record);
    } catch (error) {
      console.warn('破損した自動保存',id,error);
    }
  }
  if (!slots.length && (ids.length || head!==undefined)) throw new Error('正常な自動保存がありません');
  return {head,max,slots,recovered:!!max && (head!==max || slots[0]?.id!==max)};
}

// Read and compare both counters inside the writing transaction, including recovery.
export function archive(db, expected, record, timeout=8000) {
  return new Promise((resolve,reject)=>{
    const tx=db.transaction('saves', record?'readwrite':'readonly');
    const store=tx.objectStore('saves');
    const entries=new Map();
    let result, failure;
    const timer=setTimeout(()=>{
      failure=new Error('自動保存の応答がありません');
      try { tx.abort(); } catch { /* completion already queued */ }
      if (!record) reject(failure);
    },timeout);
    tx.onabort=()=>{ clearTimeout(timer); reject(failure||tx.error||new Error('保存中断')); };
    tx.oncomplete=()=>{ clearTimeout(timer); resolve(result); };
    store.openCursor().onsuccess=event=>{
      const cursor=event.target.result;
      if (cursor) {
        entries.set(cursor.key,cursor.value);
        cursor.continue();
        return;
      }
      try {
        if (!record) { result=inspect(entries); return; }
        const {head,max,slots:valid}=inspect(entries);
        if (!expected || expected.head!==head || expected.max!==max) {
          throw new Error('別タブで保存されました。JSON退避後に再読込してください');
        }
        const id=Math.max(head??0,max)+1;
        if (!Number.isSafeInteger(id)) throw new Error('保存番号が上限です');
        const slots=[{...record,id},...valid.slice(0,2)];
        store.add(slots[0],id);
        store.put(id,'head');
        for (const key of entries.keys()) if (!slots.some(s=>s.id===key)) store.delete(key);
        result={head:id,max:id,slots};
      } catch (err) { failure=err; tx.abort(); }
    };
  });
}
