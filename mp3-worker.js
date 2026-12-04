importScripts("https://cdn.jsdelivr.net/npm/lamejs@1.2.1/lame.min.js");
let encoder=null,sampleRate=44100,fadeSamples=0,trackCount=0,estimatedTotalSamples=0,processedSamples=0;
let pendingLeft=null,pendingRight=null,pendingLength=0,encodedBatch=[],batchBytes=0;
function sendEncoded(data){
 if(!data||!data.length)return;
 const copy=new Uint8Array(data.length);copy.set(data);encodedBatch.push(copy);batchBytes+=copy.length;
 if(batchBytes>=128*1024)flushBatch();
}
function flushBatch(){
 if(!batchBytes)return;
 const out=new Uint8Array(batchBytes);let offset=0;
 for(const part of encodedBatch){out.set(part,offset);offset+=part.length}
 encodedBatch=[];batchBytes=0;
 self.postMessage({type:"encoded-chunk",buffer:out.buffer},[out.buffer]);
}
function encodeFloat(left,right){
 const block=1152;
 for(let offset=0;offset<left.length;offset+=block){
  const n=Math.min(block,left.length-offset),l=new Int16Array(n),r=new Int16Array(n);
  for(let j=0;j<n;j++){
   l[j]=Math.max(-32768,Math.min(32767,left[offset+j]*32767));
   r[j]=Math.max(-32768,Math.min(32767,right[offset+j]*32767));
  }
  sendEncoded(encoder.encodeBuffer(l,r));
  processedSamples+=n;
  if(processedSamples%(block*100)<block){
   const ratio=estimatedTotalSamples?Math.min(1,processedSamples/estimatedTotalSamples):0;
   self.postMessage({type:"encode-progress",percent:Math.min(97,Math.round(52+45*ratio))});
  }
 }
}
function copyTail(source,length){const out=new Float32Array(length);out.set(source.subarray(source.length-length));return out}
function processTrack(message){
 const left=new Float32Array(message.left),right=new Float32Array(message.right);
 const length=message.length,tailLength=Math.min(fadeSamples,Math.floor(length/2));
 if(pendingLeft){
  const overlap=Math.min(pendingLength,Math.floor(length/2),fadeSamples);
  const extra=pendingLength-overlap;
  if(extra)encodeFloat(pendingLeft.subarray(0,extra),pendingRight.subarray(0,extra));
  const mixL=new Float32Array(overlap),mixR=new Float32Array(overlap);
  for(let i=0;i<overlap;i++){
   const p=i/Math.max(1,overlap),oldGain=Math.cos(p*Math.PI/2),newGain=Math.sin(p*Math.PI/2);
   mixL[i]=pendingLeft[extra+i]*oldGain+left[i]*newGain;
   mixR[i]=pendingRight[extra+i]*oldGain+right[i]*newGain;
  }
  encodeFloat(mixL,mixR);
  const bodyEnd=Math.max(overlap,length-tailLength);
  if(bodyEnd>overlap)encodeFloat(left.subarray(overlap,bodyEnd),right.subarray(overlap,bodyEnd));
 }else{
  const bodyEnd=Math.max(0,length-tailLength);
  if(bodyEnd)encodeFloat(left.subarray(0,bodyEnd),right.subarray(0,bodyEnd));
 }
 pendingLength=tailLength;
 pendingLeft=copyTail(left,tailLength);pendingRight=copyTail(right,tailLength);
 self.postMessage({type:"mix-progress",percent:Math.round(22+28*(message.index+1)/trackCount)});
}
self.onmessage=function(event){
 const m=event.data;
 try{
  if(m.type==="start"){
   sampleRate=m.sampleRate;fadeSamples=Math.round(m.fade*sampleRate);trackCount=m.trackCount;
   estimatedTotalSamples=Math.round(m.estimatedDuration*sampleRate);
   encoder=new lamejs.Mp3Encoder(2,sampleRate,m.bitrate);
  }else if(m.type==="track"){
   processTrack(m);
   // Drop references to the transferred decoded PCM as soon as this track is processed.
   pendingLeft=pendingLeft;pendingRight=pendingRight;
  }else if(m.type==="finish"){
   if(pendingLeft&&pendingLength)encodeFloat(pendingLeft,pendingRight);
   const end=encoder.flush();sendEncoded(end);flushBatch();
   self.postMessage({type:"done",duration:(processedSamples/sampleRate)});
  }
 }catch(error){self.postMessage({type:"error",message:error&&error.message?error.message:String(error)})}
};