(()=> {
"use strict";
const CLIENT_ID="838894615921-qt9eidph61n9q2cg007tr7kogm7488o3.apps.googleusercontent.com";
const SCOPE="https://www.googleapis.com/auth/drive.readonly";
let token="",tokenClient=null,busy=false,musicFolder=null;
const el=id=>document.getElementById(id);
const status=(msg)=>{el("driveMixStatus").textContent=msg};
function setBusy(v){busy=v;el("driveAutoMix").disabled=v||!token||!musicFolder}
function getToken(interactive=false){
 return new Promise((resolve,reject)=>{
  if(!window.google?.accounts?.oauth2){reject(new Error("Nie załadował się moduł logowania Google. Odśwież aplikację i spróbuj ponownie."));return}
  if(!tokenClient)tokenClient=google.accounts.oauth2.initTokenClient({client_id:CLIENT_ID,scope:SCOPE,callback:response=>{
   if(response.error){reject(new Error(response.error_description||response.error));return}
   token=response.access_token;resolve(token);
  }});
  tokenClient.requestAccessToken({prompt:interactive?"consent":""});
 });
}
async function api(url){
 const response=await fetch(url,{headers:{Authorization:"Bearer "+token}});
 if(response.status===401){token="";await getToken();return api(url)}
 let data={};try{data=await response.json()}catch{}
 if(!response.ok)throw new Error(data.error?.message||("Błąd Google Drive: "+response.status));
 return data;
}
async function listAll(q,fields){
 let pageToken="",items=[];
 do{
  const params=new URLSearchParams({q, pageSize:"1000",fields:"nextPageToken,files("+fields+")",orderBy:"name"});
  if(pageToken)params.set("pageToken",pageToken);
  params.set("supportsAllDrives","true");params.set("includeItemsFromAllDrives","true");
  const data=await api("https://www.googleapis.com/drive/v3/files?"+params.toString());
  items.push(...(data.files||[]));pageToken=data.nextPageToken||"";
 }while(pageToken);
 return items;
}
async function findMusicFolder(){
 const matches=await listAll("mimeType='application/vnd.google-apps.folder' and name='MUZYKA' and trashed=false","id,name");
 if(matches.length!==1)throw new Error(matches.length?"Na Dysku znaleziono więcej niż jeden folder o nazwie MUZYKA. Zostaw jeden folder o tej nazwie.":"Nie znaleziono folderu MUZYKA na Dysku Google.");
 musicFolder=matches[0];status("Folder MUZYKA znaleziony. Sprawdzam pliki MP3…");
 const files=await listMp3(musicFolder.id);
 el("driveFolderInfo").textContent="Stała biblioteka: MUZYKA · "+files.length+" plików MP3.";
 el("driveAutoMix").disabled=files.length<38||!token||busy;
 if(files.length<38)throw new Error("Folder MUZYKA zawiera tylko "+files.length+" plików MP3. Potrzeba co najmniej 38.");
 return files;
}
async function listMp3(folderId){
 const files=await listAll("'"+folderId.replace(/'/g,"\\'")+"' in parents and trashed=false","id,name,mimeType,size,modifiedTime");
 return files.filter(f=>/\.mp3$/i.test(f.name)&&f.mimeType!=="application/vnd.google-apps.folder");
}
function shuffle(items){
 const a=items.slice();for(let i=a.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[a[i],a[j]]=[a[j],a[i]]}return a;
}
async function getHistory(){
 return await new Promise((resolve,reject)=>{
  const request=db.transaction("driveHistory").objectStore("driveHistory").getAll();
  request.onsuccess=()=>resolve(request.result||[]);request.onerror=()=>reject(request.error);
 });
}
async function markDriveFilesUsed(ids){
 const tx=db.transaction("driveHistory","readwrite"),store=tx.objectStore("driveHistory"),now=Date.now();
 for(const id of ids)store.put({id,lastUsed:now});
 await new Promise((resolve,reject)=>{tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error||new Error("Nie udało się zapisać historii."))});
}
function chooseFiles(files,history){
 const map=new Map(history.map(item=>[item.id,item.lastUsed||0]));
 const unused=files.filter(file=>!map.has(file.id));
 if(unused.length>=38)return shuffle(unused).slice(0,38);
 const oldest=files.filter(file=>map.has(file.id)).sort((a,b)=>(map.get(a.id)||0)-(map.get(b.id)||0));
 return shuffle([...unused,...oldest.slice(0,38-unused.length)]);
}
async function downloadFile(file,index,total){
 const response=await fetch("https://www.googleapis.com/drive/v3/files/"+encodeURIComponent(file.id)+"?alt=media",{headers:{Authorization:"Bearer "+token}});
 if(response.status===401){token="";await getToken();return downloadFile(file,index,total)}
 if(!response.ok)throw new Error("Nie udało się pobrać pliku „"+file.name+"” ("+response.status+").");
 const blob=await response.blob();
 if(!blob.size)throw new Error("Plik „"+file.name+"” jest pusty.");
 status("Pobieranie utworów: "+index+" / "+total+" · "+file.name);
 return {name:file.name,file:new File([blob],file.name,{type:"audio/mpeg"}),duration:0};
}
async function startAutoMix(){
 if(busy)return;
 if(!musicFolder){status("Nie znaleziono stałego folderu MUZYKA.");return}
 setBusy(true);
 try{
  const nextNumber=Math.max(8,Number(localStorage.getItem("vixaria_trans_next_number")||8));
  const outputName="trans-"+nextNumber+".mp4";
  let outputHandle=null;
  if("showSaveFilePicker" in window){
   try{outputHandle=await window.showSaveFilePicker({suggestedName:outputName,types:[{description:"Film MP4",accept:{"video/mp4":[".mp4"]}}]})}
   catch(pickerError){if(pickerError?.name==="AbortError"){status("Anulowano wybór miejsca zapisu. Mix nie został rozpoczęty.");return}throw pickerError}
  }
  await appReady;
  if(!token)await getToken();
  status("Sprawdzam pliki MP3 w wybranym folderze…");
  const files=await listMp3(folderId);
  if(files.length<40)throw new Error("W tym folderze znaleziono tylko "+files.length+" plików MP3. Potrzeba co najmniej 40.");
  const history=await getHistory(),chosen=chooseFiles(files,history);
  if(chosen.length!==38)throw new Error("Nie udało się wybrać dokładnie 38 utworów.");
  const tracks=[];
  for(let i=0;i<chosen.length;i++)tracks.push(await downloadFile(chosen[i],i+1,38));
  if(!project)newProject();
  project.tracks=tracks;project.fade=5;project.audioOutput=null;project.audioDuration=0;project.audioDownloaded=false;project.videoOutput=null;project.videoSaved=false;project.videoDownloaded=false;project.driveSelectionIds=chosen.map(f=>f.id);
  el("fade").value="5";el("fadeVal").textContent="5";renderTracks();updateStepChecks();
  el("audioBar").style.width="0%";el("audioProgressLabel").textContent="Pobrano 38 utworów. Rozpoczynam automatyczny render…";
  status("Pobrano 38 utworów. Renderowanie MP3 rozpoczęte.");
  const audioResult=await new Promise(resolve=>{
   const label=el("audioProgressLabel");
   const observer=new MutationObserver(()=>{if(label.textContent.includes("Gotowy mix MP3")||label.textContent.startsWith("Błąd eksportu MP3")){observer.disconnect();resolve(label.textContent)}});
   observer.observe(label,{childList:true,characterData:true,subtree:true});
   el("makeAudio").click();
  });
  if(!audioResult.includes("Gotowy mix MP3"))throw new Error(audioResult||"Nie udało się utworzyć mixu MP3.");
  status("Mix MP3 gotowy. Automatycznie przygotowuję animacje z Google Drive…");
  const animationsReady=await window.prepareDriveAnimations?.();
  if(!animationsReady||!project?.animationPlaylist?.length)throw new Error("Nie udało się przygotować animacji. Sprawdź zapisany folder MP4.");
  status("Animacje gotowe. Rozpoczynam tworzenie filmu MP4…");
  await window.exportVideoForDrive(outputHandle,outputName);
  status("Zakończono! Gotowy film zapisano jako "+outputName+".");
 }catch(error){status("Nie udało się utworzyć automatycznego mixu: "+(error?.message||String(error)));console.error(error)}
 finally{setBusy(false)}
}
el("driveConnect").addEventListener("click",async()=>{
 el("driveConnect").disabled=true;
 try{await getToken(true);el("driveAccountStatus").textContent="Połączono z Google Drive";await findMusicFolder();window.dispatchEvent(new Event("vixaria-drive-auth-attempted"))}
 catch(error){status("Logowanie nie powiodło się: "+(error?.message||String(error)))}
 finally{el("driveConnect").disabled=false}
});
window.markDriveFilesUsed=markDriveFilesUsed;
el("driveAutoMix").addEventListener("click",startAutoMix);
// Reconnect silently on app start when the user has already granted Drive access.
(async()=>{try{await getToken();el("driveAccountStatus").textContent="Połączono automatycznie z Google Drive";await findMusicFolder()}catch(e){status("Aby używać automatycznego mixu, połącz Google Drive jeden raz.")}finally{window.dispatchEvent(new Event("vixaria-drive-auth-attempted"))}})();
})();