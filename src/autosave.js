import {openArchive,archive} from './archive.js';
import {capture,restore} from './snapshot.js';

// One writer per page. The database also enforces the expected head across pages.
export class Autosave {
  revision=0;
  saved=0;
  busy=true;
  error='';
  phase='boot';
  token=0;
  hidden=false;
  since=0;

  constructor({snapshot,apply,status,confirm,lock}) {
    Object.assign(this,{snapshot,apply,status,confirm,lock});
  }

  fail(err) {
    this.error=err.name==='QuotaExceededError'?'容量不足です。JSONを退避してください':err.message;
    this.status(this);
  }

  async start() {
    this.lock(true);
    try {
      this.db=await openArchive();
      this.state=await archive(this.db);
      this.status(this);
      return this.state.slots[0] && restore(this.state.slots[0]);
    } catch(err) {
      this.fail(err);
    }
  }

  ready() {
    this.busy=false;
    this.phase='play';
    this.lock(false);
  }

  change(immediate=true) {
    if(this.busy) return;
    this.revision++;
    if(immediate) void this.flush();
  }

  advance(ms,settled) {
    this.since+=ms;
    this.change(settled || this.since>=30000);
    if(this.since>=30000) this.since%=30000;
  }

  flush() {
    if(this.error || !this.state || this.saved===this.revision) return this.pending;
    this.requested=this.revision;
    if(!this.pending) {
      this.pending=this.drain().finally(()=>{this.pending=null;});
    }
    return this.pending;
  }

  async drain() {
    try {
      while(this.saved<this.requested) {
        const revision=this.revision;
        const record=this.snapshot();
        this.state=await archive(this.db,this.state,record);
        this.saved=revision;
        this.status(this);
      }
    } catch(err) { this.fail(err); }
  }

  hide() {
    if(this.hidden) return;
    this.hidden=true;
    if(this.phase==='commit' || this.phase==='boot') return;
    if(this.busy) {
      this.token++;
      this.ready();
    }
    void this.flush();
  }

  async resume() {
    this.hidden=false;
    this.resuming=true;
    try { await this.checkHead(); } finally { this.resuming=false; }
  }

  async checkHead() {
    if(this.phase==='commit') await this.commit;
    await this.pending;
    if(this.error || !this.state) return;
    try {
      const expected=this.state;
      const current=await archive(this.db);
      if(expected===this.state && !this.pending &&
        (current.head!==expected.head || current.max!==expected.max))
        throw new Error('別タブの変更を検出。JSON退避後に再読込してください');
    } catch(err) { this.fail(err); }
  }

  async switchTo(load) {
    if(this.busy || this.hidden) return;
    const token=++this.token;
    this.busy=true;
    this.phase='confirm';
    this.lock(true);
    try {
      const record=await load();
      const candidate=restore(record);
      if(token!==this.token) return;
      const offline=!!this.error;
      const message=offline?'自動保存停止中。必要なら先にJSONを書き出してください。保存なしで切り替えますか？':
        '今のビルを置き換えますか？ 自動保存は全ビル共通の最新3件です。古い記録は順次消えます。';
      if(!await this.confirm(candidate.world.name,message) || token!==this.token) return;
      if(!offline) {
        this.phase='backup';
        await this.flush();
        if(this.error || token!==this.token) return;
        this.phase='commit';
        // A restored slot becomes a new generation at commit time.
        const next=capture(candidate.world,candidate.view);
        this.commit=archive(this.db,this.state,next);
        this.state=await this.commit;
        this.status(this);
      }
      this.apply(candidate);
      this.since=0;
    } catch(err) {
      if(token!==this.token) return;
      if(this.phase==='commit') this.fail(err);
      else this.status(this,err.message);
    } finally {
      if(token===this.token) this.ready();
    }
  }
}
