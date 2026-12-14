import type { Settings } from './lib/store';
type SoundName='key'|'space'|'return'|'bell'|'eject';
class MechanicalSound {
  context?:AudioContext; loading?:Promise<void>; buffers=new Map<string,AudioBuffer>(); active:AudioBufferSourceNode[]=[]; serial=0; last=0; settings:Settings={sound:false,volume:0.35,reducedMotion:false,paperTheme:'garden',language:'zh'};
  async unlock() {
    if(!this.settings.sound)return;
    try {this.context??=new AudioContext();if(this.context.state==='suspended')await this.context.resume();
    if(!this.buffers.size&&!this.loading)this.loading=Promise.all(['key-1','key-2','key-3','space','return','bell','eject'].map(async name=>{const res=await fetch(`${import.meta.env.BASE_URL}assets/${name}.wav`);if(res.ok)this.buffers.set(name,await this.context!.decodeAudioData(await res.arrayBuffer()));})).then(()=>{}).finally(()=>{this.loading=undefined;});
    await this.loading;}catch{/* Sound is optional; input must not depend on it. */}
  }
  play(name:SoundName) {
    const c=this.context;if(!this.settings.sound||!c||c.state!=='running')return;
    if(name==='key'&&performance.now()-this.last<28)return;
    this.last=performance.now();const buffer=this.buffers.get(name==='key'?`key-${this.serial++%3+1}`:name);if(!buffer)return;
    while(this.active.length>=4){try{this.active.shift()?.stop();}catch{}}
    const source=c.createBufferSource();source.buffer=buffer;const gain=c.createGain();gain.gain.value=this.settings.volume*(name==='bell'?0.35:0.7)/Math.sqrt(Math.max(1,this.active.length));source.connect(gain).connect(c.destination);source.start();this.active.push(source);source.onended=()=>{this.active=this.active.filter(s=>s!==source);source.disconnect();gain.disconnect();};
  }
  mute() {this.active.forEach(s=>{try{s.stop();}catch{}});this.active=[];}
}
export const sound=new MechanicalSound();
