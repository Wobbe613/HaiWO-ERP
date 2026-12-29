import {ref} from 'vue';
export const remote=location.protocol==='https:' && !location.hostname.endsWith('.app.github.dev');
export const client=crypto.randomUUID();
export const refreshKey=ref(0), notice=ref('');
let version,changed=false;
export function updateView(){
  if(changed)location.reload();
  else {refreshKey.value++;notice.value=''}
}
export function notifyEdit(upgrade=false){
  changed||=upgrade;
  if(document.querySelector('.el-overlay:not([style*="display: none"]),input:focus,textarea:focus,[contenteditable=true]:focus,form:focus-within')||changed){
    notice.value=changed?'工作台已发布新版，保存手头内容后刷新。':'同事更新了数据，请核对后刷新。';
  }else updateView();
}
if(remote){
  async function check(){
    try{
      const res=await fetch('/office/version',{cache:'no-store'});
      if(res.status===401){location.replace('/');return}
      if(!res.ok)return;
      const latest=await res.text();
      if(version&&version!==latest)notifyEdit(true);
      version=latest;
    }catch{}
  }
  check();setInterval(check,15000);
}
