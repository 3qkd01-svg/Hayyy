import {devices} from 'playwright-core';
import {createHash} from 'node:crypto';
import {join} from 'node:path';
import {readJson,writeJson} from './files.mjs';

// Standard mobile emulation only. Chromium on Windows remains Chromium; these
// settings cannot reproduce iOS WebKit, its network stack, or actual hardware.
const MODELS=['iPhone SE (3rd gen)','iPhone 13','iPhone 13 Mini','iPhone 13 Pro Max',
  'iPhone 14 Pro','iPhone 14 Pro Max','iPhone 15','iPhone 15 Plus','iPhone 16 Pro','iPhone 16 Pro Max'];
const OS=[['18_5','18.5'],['18_6','18.6'],['18_6_1','18.6'],['18_6_2','18.6'],
  ['18_7','18.7'],['18_7_1','18.7'],['18_7_2','18.7']];

export function profilePool(){
  const seen=new Set(),pool=[];
  for(const name of MODELS){
    const device=devices[name];if(!device)throw Error('IOS_DEVICE_PRESET_MISSING');
    for(const [os,safari]of OS){
      const context={viewport:{...device.viewport},screen:{...(device.screen??device.viewport)},
        deviceScaleFactor:device.deviceScaleFactor,isMobile:true,hasTouch:true,
        userAgent:`Mozilla/5.0 (iPhone; CPU iPhone OS ${os} like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/${safari} Mobile/15E148 Safari/604.1`,
        locale:'vi-VN',timezoneId:'Asia/Ho_Chi_Minh'};
      const fingerprint=createHash('sha256').update(JSON.stringify(context)).digest('hex');
      if(seen.has(fingerprint))continue;seen.add(fingerprint);
      pool.push({model:name,iosVersion:os.replaceAll('_','.'),fingerprint,context});
    }
  }
  return pool;
}

export async function assignedMobileProfile(machineNumber,{allocationFile=new URL('./ios-allocations.json',import.meta.url)}={}){
  if(!Number.isInteger(machineNumber)||machineNumber<1||machineNumber>70)throw Error('IOS_VPS_NUMBER_INVALID');
  let allocation;try{allocation=await readJson(allocationFile);}catch{throw Error('IOS_ALLOCATION_INVALID');}
  const pool=profilePool(),byHash=new Map(pool.map(item=>[item.fingerprint,item])),order=allocation.fingerprints;
  if(allocation.version!==1||!Array.isArray(order)||order.length!==pool.length||new Set(order).size!==pool.length||
    order.some(hash=>!byHash.has(hash))||allocation.allocationSetId!==createHash('sha256').update(order.join('\n')).digest('hex'))throw Error('IOS_ALLOCATION_INVALID');
  const item=byHash.get(order[machineNumber-1]);
  return {...item,machineNumber,allocationSetId:allocation.allocationSetId,
    profileId:allocation.allocationSetId.slice(0,12)+'-vps-'+String(machineNumber).padStart(2,'0')};
}

export async function openMobileIdentity(base,{machineNumber}={}){
  const file=join(base,'private','ios-identity.json');let saved;
  try{saved=await readJson(file);}catch(error){if(error.code!=='ENOENT')throw Error('IOS_PROFILE_IDENTITY_INVALID');}
  if(saved&&saved.version!==1)throw Error('IOS_PROFILE_IDENTITY_INVALID');
  let number=saved?.machineNumber??machineNumber;
  if(number===undefined)throw Error('IOS_PROFILE_NOT_PROVISIONED');
  if(saved&&machineNumber!==undefined&&machineNumber!==saved.machineNumber)throw Error('IOS_PROFILE_IDENTITY_INVALID');
  const profile=await assignedMobileProfile(number);
  if(saved&&(saved.allocationSetId!==profile.allocationSetId||saved.fingerprint!==profile.fingerprint))throw Error('IOS_PROFILE_IDENTITY_INVALID');
  if(!saved){
    try{await writeJson(file,{version:1,machineNumber:number,allocationSetId:profile.allocationSetId,fingerprint:profile.fingerprint});}
    catch{throw Error('IOS_PROFILE_STORE_UNAVAILABLE');}
  }
  return profile;
}

export function mobileProfileSummary(profile){
  return {version:1,profileId:profile.profileId,model:profile.model,iosVersion:profile.iosVersion,
    fingerprint:profile.fingerprint,userAgent:profile.context.userAgent,viewport:{...profile.context.viewport},
    screen:{...profile.context.screen},deviceScaleFactor:profile.context.deviceScaleFactor,
    platform:'iPhone',vendor:'Apple Computer, Inc.',maxTouchPoints:5,actualEngine:'Chromium',actualHostPlatform:process.platform,emulation:true,
    machineNumber:profile.machineNumber??null,allocationSetId:profile.allocationSetId??null,
    uniquenessScope:'same-allocation-set-with-distinct-vps-numbers',requiresDistinctVpsNumber:true};
}

function installMobileNavigator(){
  // These are explicit emulated properties, not a change of browser engine.
  // Keep them stable across reloads and across Chromium CDP sessions.
  const prototype=Object.getPrototypeOf(navigator);
  for(const [key,value]of [['platform','iPhone'],['vendor','Apple Computer, Inc.']]){
    Object.defineProperty(prototype,key,{configurable:true,enumerable:true,get:()=>value});
  }
}

export async function applyMobileProfile(context,page,profile){
  let cdp;
  try{
    cdp=await context.newCDPSession(page);
    await context.addInitScript(installMobileNavigator);
    await cdp.send('Emulation.setUserAgentOverride',{userAgent:profile.context.userAgent,platform:'iPhone',
      acceptLanguage:'vi-VN,vi;q=0.9,en-US;q=0.8,en;q=0.7'});
    await cdp.send('Emulation.setTouchEmulationEnabled',{enabled:true,maxTouchPoints:5});
    await page.evaluate(installMobileNavigator);
    const status=await page.evaluate(()=>({userAgent:navigator.userAgent,platform:navigator.platform,maxTouchPoints:navigator.maxTouchPoints}));
    if(status.userAgent!==profile.context.userAgent||status.platform!=='iPhone'||status.maxTouchPoints!==5)throw Error('IOS_PROFILE_NOT_APPLIED');
    return {summary:mobileProfileSummary(profile),async stop(){await cdp.detach().catch(()=>{});}};
  }catch(error){await cdp?.detach().catch(()=>{});throw Error(error.message==='IOS_PROFILE_NOT_APPLIED'?'IOS_PROFILE_NOT_APPLIED':'IOS_PROFILE_CDP_FAILED');}
}
