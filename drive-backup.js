/* Registro Ore Lavoro V1.6 — Riconnessione Google al caricamento, token solo in memoria. */
'use strict';
const DRIVE_SCOPE='https://www.googleapis.com/auth/drive.file';
const DRIVE_API='https://www.googleapis.com/drive/v3';
const DRIVE_UPLOAD='https://www.googleapis.com/upload/drive/v3';
const BACKUP_STATE_KEY='oreDriveReceiptV15';
const DEVICE_KEY='oreDriveDeviceV15';
// Conserva le chiavi V1.5: identità dispositivo e ricevute devono sopravvivere all'aggiornamento.
const RECONNECT_KEY='oreDriveReconnectV16';
let driveAutoAttempted=false,driveAutoTimer=null,driveAutoWaitUntil=0,driveAutoConnecting=false,driveAutoNotice='';
let driveToken=null,driveExpiry=0,driveVerified=false,driveBusy=false,driveLoginBusy=false;
let driveStarted=false,driveGeneration=0,driveTimer=null,driveAgain=false,driveRetryAt=0,driveFailures=0,driveForced=false;
let driveError='',driveHash=null,driveCheckedGeneration=-1;
const driveCfg=()=>({email:(localStorage.getItem('oreDriveEmail')||'').trim().toLowerCase(),clientId:(localStorage.getItem('oreDriveClientId')||'').trim(),folderId:(localStorage.getItem('oreDriveFolderId')||'').trim()});
function deviceId(){let id=localStorage.getItem(DEVICE_KEY);if(!id){id=crypto.randomUUID();localStorage.setItem(DEVICE_KEY,id)}return id}
function receipt(){try{return JSON.parse(localStorage.getItem(BACKUP_STATE_KEY)||'null')}catch{return null}}
function configured(c=driveCfg()){return !!(c.email&&c.clientId)}
function validFolderId(v){return /^[a-zA-Z0-9_-]+$/.test(v)}
function sameDestination(r,c=driveCfg()){return !!r&&r.email===c.email&&r.clientId===c.clientId&&r.folderId===c.folderId&&r.device===deviceId()}
function driveReady(){return !!driveToken&&driveVerified&&Date.now()<driveExpiry-60000}
function currentReceipt(){const r=receipt();return sameDestination(r)?r:null}
function autoAllowed(){
  try{
    const pref=JSON.parse(localStorage.getItem(RECONNECT_KEY)||'null');
    if(pref)return pref.enabled===true&&sameDestination(pref);
    // Migrazione senza scritture nell'archivio: una ricevuta V1.5 confermata
    // dimostra il precedente collegamento alla stessa destinazione.
    return !!currentReceipt();
  }catch{return false}
}
function setAutoAllowed(enabled){
  localStorage.setItem(RECONNECT_KEY,JSON.stringify({enabled,...driveCfg(),device:deviceId()}))
}
function stopAutoAttempt(){driveAutoAttempted=true;clearTimeout(driveAutoTimer);driveAutoTimer=null}
function tryAutoConnect(){
  if(!driveStarted||driveAutoAttempted||driveReady()||driveBusy||driveLoginBusy||document.hidden||!navigator.onLine||!configured()||!autoAllowed())return;
  // La libreria GIS viene caricata asincronamente: attendila senza bloccare l'app.
  if(!window.google?.accounts?.oauth2){
    if(!driveAutoWaitUntil)driveAutoWaitUntil=Date.now()+15000;
    if(Date.now()>=driveAutoWaitUntil){stopAutoAttempt();driveAutoNotice='Servizio Google non disponibile. Ricollega Drive.';driveUpdateUI();return}
    if(!driveAutoTimer)driveAutoTimer=setTimeout(()=>{driveAutoTimer=null;tryAutoConnect()},400);
    return;
  }
  stopAutoAttempt();
  void driveConnect({automatic:true});
}
function savedNow(){const r=currentReceipt();return driveCheckedGeneration===driveGeneration&&r&&r.hash===driveHash&&r.day===today()}
function driveUI(state,title,detail,action){
  const box=$('backupSummary');if(!box)return;
  box.dataset.state=state;$('backupTitle').textContent=title;$('backupDetail').textContent=detail;
  $('backupQuick').textContent=action||'Apri backup';
  const r=currentReceipt();$('backupLast').textContent='Ultimo backup confermato: '+(r?.at?new Date(r.at).toLocaleString('it-IT'):'nessuno');
  $('driveStatus').textContent=title+' — '+detail;
  const link=$('driveFolderLink'),id=driveCfg().folderId;link.hidden=!validFolderId(id);if(!link.hidden)link.href='https://drive.google.com/drive/folders/'+encodeURIComponent(id);
  for(const id of ['saveDriveCfg','connectDrive','driveNow','disconnectDrive','backupQuick'])$(id).disabled=driveBusy||driveLoginBusy;
}
function driveUpdateUI(){
  if(!driveStarted)return;
  if(driveLoginBusy)return driveUI('sending',driveAutoConnecting?'Riconnessione automatica…':'Collegamento Google…','Le timbrature restano disponibili. Attendi la risposta di Google.','Attendi');
  if(driveBusy)return driveUI('sending','Backup in corso','Attendi la conferma da Drive prima di chiudere.','Attendi');
  if(!configured())return driveUI('pending','Backup Drive non configurato','Le registrazioni sono soltanto sul dispositivo.','Configura');
  if(driveError)return driveUI('error','Backup non riuscito',driveError,driveReady()?'Riprova':'Ricollega');
  if(savedNow()&&driveReady())return driveUI('ok','Backup aggiornato','Archivio attuale salvato su Drive.','Apri backup');
  if(savedNow()&&!navigator.onLine)return driveUI('ok','Backup aggiornato','Ultima copia confermata. Dispositivo offline.','Apri backup');
  if(!navigator.onLine)return driveUI('pending','Backup in attesa','Offline: le modifiche sono conservate sul dispositivo.','Apri backup');
  if(!driveReady())return driveUI('pending',currentReceipt()?'Drive da ricollegare':'Backup in attesa',driveAutoNotice||'Collega Google Drive per salvare le modifiche. Le timbrature restano sul dispositivo.',currentReceipt()?'Ricollega':'Collega Drive');
  return driveUI('pending','Backup in attesa','Le modifiche locali verranno inviate automaticamente.','Apri backup');
}
function driveChanged(){
  driveGeneration++;driveError='';driveRetryAt=0;
  if(driveStarted){driveUpdateUI();scheduleDrive(250)}
}
function scheduleDrive(delay=0){if(!driveStarted)return;clearTimeout(driveTimer);driveTimer=setTimeout(()=>{driveRun().catch(e=>{driveError='Impossibile controllare il backup: '+e.message;driveUpdateUI()})},delay)}
async function hashData(snap){const {exportedAt,...payload}=snap;const data=new TextEncoder().encode(JSON.stringify(payload));const hash=await crypto.subtle.digest('SHA-256',data);return Array.from(new Uint8Array(hash),n=>n.toString(16).padStart(2,'0')).join('')}
function clearToken(){driveToken=null;driveExpiry=0;driveVerified=false}
async function driveFetch(url,options={}){
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),25000);
  try{const response=await fetch(url,{...options,signal:controller.signal,cache:'no-store',headers:{...options.headers,Authorization:'Bearer '+driveToken}});
    if(!response.ok){if(response.status===401)clearToken();const err=Error(response.status===401?'Autorizzazione scaduta: ricollega Google Drive.':response.status===403?'Google ha negato l’accesso. Controlla autorizzazioni e cartella.':'Google Drive ha risposto con errore '+response.status+'.');err.status=response.status;throw err}
    return response.status===204?{}:await response.json();
  }catch(e){if(e.name==='AbortError')throw Error('Tempo di attesa Drive superato. Il backup sarà ritentato.');throw e}finally{clearTimeout(timer)}
}
function requestToken(cfg,automatic=false){return new Promise((resolve,reject)=>{
  if(!window.google?.accounts?.oauth2)return reject(Error('Accesso Google non ancora disponibile. Attendi qualche secondo e riprova online.'));
  let finished=false;const finish=(error,result)=>{if(finished)return;finished=true;clearTimeout(timer);error?reject(error):resolve(result)};const timer=setTimeout(()=>finish(Error('Accesso Google non completato. Riprova.')),automatic?8000:120000);
  try{const oauth=google.accounts.oauth2;const client=oauth.initTokenClient({client_id:cfg.clientId,scope:DRIVE_SCOPE,include_granted_scopes:false,login_hint:cfg.email,callback:r=>{if(r.error||!r.access_token)return finish(Error('Autorizzazione Google non concessa.'));if(!oauth.hasGrantedAllScopes(r,DRIVE_SCOPE))return finish(Error('Permessi Drive non concessi.'));finish(null,r)},error_callback:()=>finish(Error('Accesso Google annullato o popup non disponibile.'))});client.requestAccessToken({prompt:automatic?'none':'select_account'})}catch(e){finish(e)}
})}
async function checkFolder(id){const f=await driveFetch(DRIVE_API+'/files/'+encodeURIComponent(id)+'?fields=id,name,mimeType,trashed,ownedByMe,shared,capabilities(canAddChildren)');if(f.trashed||f.mimeType!=='application/vnd.google-apps.folder'||f.ownedByMe!==true||f.shared!==false||f.capabilities?.canAddChildren!==true)throw Error('Usa una cartella Drive privata, di proprietà dell’account e scrivibile.');return f}
async function ensureFolder(cfg){
  if(cfg.folderId){try{return await checkFolder(cfg.folderId)}catch(e){if(e.status===404||e.status===403)throw Error('Cartella non accessibile con i permessi limitati dell’app. Salva la configurazione con ID cartella vuoto per crearne una privata.');throw e}}
  const created=await driveFetch(DRIVE_API+'/files?fields=id,name',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name:'01_BACKUP_DATI_JSON - Registro Ore Lavoro',mimeType:'application/vnd.google-apps.folder'})});
  if(!validFolderId(created.id||''))throw Error('Creazione cartella non confermata da Drive.');
  localStorage.setItem('oreDriveFolderId',created.id);$('driveFolderId').value=created.id;return await checkFolder(created.id)
}
async function driveConnect({automatic=false}={}){
  if(driveBusy||driveLoginBusy)return;
  const cfg=driveCfg();if(!configured(cfg)){if(!automatic)openBackup();driveUpdateUI();return}
  if(!navigator.onLine){driveUpdateUI();return}
  // Mai ripetere un popup automatico nella stessa sessione, né dopo Stop.
  stopAutoAttempt();
  driveLoginBusy=true;driveAutoConnecting=automatic;driveAutoNotice='';driveError='';driveUpdateUI();clearToken();
  try{const r=await requestToken(cfg,automatic);driveToken=r.access_token;driveExpiry=Date.now()+Number(r.expires_in||3600)*1000;
    const info=await driveFetch(DRIVE_API+'/about?fields=user(emailAddress)');
    if(info.user?.emailAddress?.toLowerCase()!==cfg.email)throw Error('Account Google diverso dalla destinazione configurata. Ricollega l’account corretto.');
    // In automatico si usa esclusivamente la cartella già autorizzata.
    if(automatic){if(!validFolderId(cfg.folderId))throw Error('Cartella non configurata.');await checkFolder(cfg.folderId)}else await ensureFolder(cfg);
    driveVerified=true;driveRetryAt=0;driveFailures=0;setAutoAllowed(true);
  }catch(e){clearToken();if(automatic){driveAutoNotice='Riconnessione automatica non disponibile. Premi Ricollega: i dati locali sono conservati.'}else driveError=e.message}
  finally{driveLoginBusy=false;driveAutoConnecting=false;driveUpdateUI()}
  // Una riapertura senza modifiche non deve riscrivere il file confermato.
  if(driveReady())await driveRun(!automatic)
}
function fileMeta(cfg,day){return {name:`backup-registro-ore-${day}-${deviceId().slice(0,8)}.json`,mimeType:'application/json',parents:[cfg.folderId],appProperties:{registroOreDevice:deviceId(),registroOreDay:day}}}
async function uploadDaily(snap,cfg,day){
  await checkFolder(cfg.folderId);
  const meta=fileMeta(cfg,day),body=JSON.stringify(snap,null,2),bytes=new TextEncoder().encode(body).length;
  const q=`'${cfg.folderId}' in parents and trashed = false and appProperties has { key='registroOreDevice' and value='${deviceId()}' } and appProperties has { key='registroOreDay' and value='${day}' }`;
  const params=new URLSearchParams({q,fields:'files(id,name,modifiedTime,ownedByMe,shared),nextPageToken',pageSize:'100',orderBy:'modifiedTime desc'});
  const list=await driveFetch(DRIVE_API+'/files?'+params);const found=list.files?.[0];
  let result;
  if(found){if(found.ownedByMe!==true||found.shared!==false)throw Error('La copia giornaliera non è privata. Controlla le condivisioni su Drive.');result=await driveFetch(DRIVE_UPLOAD+'/files/'+encodeURIComponent(found.id)+'?uploadType=media&fields=id,name,size',{method:'PATCH',headers:{'Content-Type':'application/json; charset=UTF-8'},body})}
  else{const boundary='ore_'+crypto.randomUUID().replaceAll('-',''),multipart='--'+boundary+'\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n'+JSON.stringify(meta)+'\r\n--'+boundary+'\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n'+body+'\r\n--'+boundary+'--\r\n';result=await driveFetch(DRIVE_UPLOAD+'/files?uploadType=multipart&fields=id,name,size',{method:'POST',headers:{'Content-Type':'multipart/related; boundary='+boundary},body:multipart})}
  if(!result.id||Number(result.size)!==bytes)throw Error('Drive non ha confermato la dimensione completa del file. La copia verrà ritentata.');return result
}
async function driveRun(force=false){
  if(!driveStarted||!db)return;
  // One worker per app instance. A change arriving during upload triggers another pass.
  if(driveBusy||driveLoginBusy){driveAgain=true;driveForced=driveForced||force;return}
  driveBusy=true;
  let sent=false,failed=false;
  try{const generation=driveGeneration,snap=await snapshot(),hash=await hashData(snap);driveHash=hash;driveCheckedGeneration=generation;
    const cfg=driveCfg(),day=today(),r=currentReceipt();
    if(!configured(cfg)||!navigator.onLine||!driveReady()||!validFolderId(cfg.folderId))return;
    if(!force&&r?.hash===hash&&r?.day===day)return;
    if(!force&&Date.now()<driveRetryAt)return;
    driveError='';driveUI('sending','Backup in corso','Attendi la conferma da Drive prima di chiudere.','Attendi');
    const result=await uploadDaily(snap,cfg,day);
    localStorage.setItem(BACKUP_STATE_KEY,JSON.stringify({email:cfg.email,clientId:cfg.clientId,folderId:cfg.folderId,device:deviceId(),day,hash,fileId:result.id,at:new Date().toISOString()}));
    driveError='';driveFailures=0;driveRetryAt=0;sent=true;
    if(generation!==driveGeneration)driveAgain=true;
  }catch(e){driveError=e.message||'Errore Drive';driveRetryAt=Date.now()+Math.min(300000,15000*2**Math.min(driveFailures++,5));failed=true}
  finally{driveBusy=false;driveUpdateUI();if(driveAgain){const nextForce=driveForced;driveAgain=false;driveForced=false;if(!failed||nextForce){if(nextForce)setTimeout(()=>driveRun(true),0);else scheduleDrive(sent?0:250)}}}
}
function openBackup(){document.querySelectorAll('section').forEach(s=>s.classList.toggle('active',s.id==='exports'));$('driveEmail').scrollIntoView?.({block:'center',behavior:'smooth'})}
function driveInit(){
  const cfg=driveCfg();$('driveEmail').value=cfg.email;$('driveClientId').value=cfg.clientId;$('driveFolderId').value=cfg.folderId;
  deviceId();driveStarted=true;
  $('saveDriveCfg').onclick=()=>{const email=$('driveEmail').value.trim().toLowerCase(),clientId=$('driveClientId').value.trim(),folderId=$('driveFolderId').value.trim();
    if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||!clientId.endsWith('.apps.googleusercontent.com')||(folderId&&!validFolderId(folderId)))return alert('Controlla indirizzo email, Client ID OAuth e ID cartella (solo identificativo, non link).');
    const previous=driveCfg();
    if(previous.email===email&&previous.clientId===clientId&&previous.folderId===folderId){driveUpdateUI();scheduleDrive();return}
    stopAutoAttempt();clearToken();driveAutoNotice='';localStorage.setItem('oreDriveEmail',email);localStorage.setItem('oreDriveClientId',clientId);localStorage.setItem('oreDriveFolderId',folderId);setAutoAllowed(false);driveError='';driveRetryAt=0;driveFailures=0;driveUpdateUI();scheduleDrive()};
  $('connectDrive').onclick=()=>driveConnect();$('driveNow').onclick=()=>driveReady()?driveRun(true):driveConnect();
  $('disconnectDrive').onclick=()=>{stopAutoAttempt();setAutoAllowed(false);clearToken();driveError='';driveAutoNotice='Sessione interrotta. Premi Collega per riattivare il backup.';driveUpdateUI()};
  $('backupQuick').onclick=()=>{if(configured()&&!driveReady()&&navigator.onLine)return driveConnect();if(driveError&&driveReady())return driveRun(true);openBackup()};
  window.addEventListener('online',()=>{driveRetryAt=0;driveUpdateUI();tryAutoConnect();scheduleDrive()});window.addEventListener('offline',driveUpdateUI);
  window.addEventListener('focus',()=>{tryAutoConnect();scheduleDrive()});document.addEventListener('visibilitychange',()=>{if(!document.hidden){driveUpdateUI();tryAutoConnect();scheduleDrive()}});
  setInterval(()=>{if(!document.hidden){driveUpdateUI();tryAutoConnect();scheduleDrive()}},30000);
  driveUpdateUI();tryAutoConnect();scheduleDrive();
}
