<script setup>
import {computed,ref,watch} from 'vue';
const props=defineProps({src:String,previewSrcList:Array});
const attempt=ref(0);
const version=ref(0);
const options=computed(()=>{
  if(!props.src)return [];
  const result=[props.src];
  try{
    const url=new URL(props.src);
    if(url.protocol==='https:' && /^basket-\d+\.wbbasket\.ru$/.test(url.hostname)){
      for(const size of ['c246x328','c516x688','big','square']){
        const candidate=new URL(url);
        candidate.pathname=url.pathname.replace(/\/images\/(square|tm|big|hq|c\d+x\d+)\//,'/images/'+size+'/');
        if(!result.includes(candidate.href))result.push(candidate.href);
      }
    }
  }catch{}
  const local=[];
  for(const value of result){
    if(/^https:\/\/basket-\d+\.wbbasket\.ru\/vol\d+\/part\d+\/\d+\/images\/(c246x328|square|tm)\/\d+\.webp$/.test(value))
      local.push('/api/wb-thumbnail?key='+encodeURIComponent(value.slice(8)));
  }
  // Keep high resolution gallery pictures at their original size.
  return local.length && !/\/images\/(big|hq|c516x688)\//.test(props.src) ? [...local,result[0],...result.slice(1)] : result;
});
watch(()=>props.src,()=>{attempt.value=0;},{flush:'sync'});
const current=computed(()=>options.value[attempt.value]);
const preview=computed(()=>props.previewSrcList?.map(url=>url===props.src?current.value:url)||[]);
function failed(){
  if(attempt.value+1<options.value.length)attempt.value++;
}
function retry(){
  version.value++;
  attempt.value=0;
}
</script>
<template>
  <el-image v-if="current" :key="version+':'+current" :src="current" :preview-src-list="preview" referrerpolicy="no-referrer" @error="failed">
    <template #error><button class="failed" type="button" @click.stop="retry">重试</button></template>
  </el-image>
  <div v-else class="el-image missing"><slot name="error">暂无图片</slot></div>
</template>
<style scoped>
.failed,.missing{display:grid;place-items:center;color:#88799b;background:#f6f4f9;font-size:11px}
.failed{border:0;cursor:pointer;width:100%;height:100%;padding:0}
</style>
