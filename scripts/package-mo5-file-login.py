"""Build a narrowly scoped 1.5.0 file-settings/login patch; no domain failover."""
from pathlib import Path
import hashlib,json

root=Path(__file__).resolve().parents[1]
app=root/'src/mo5trong1-ketnoi-captcha'
sha=lambda value:hashlib.sha256(value if isinstance(value,bytes) else value.encode()).hexdigest()
module=(app/'file-login.mjs').read_text().rstrip()+'\n'
legacy=(app/'legacy/startup-link120.mjs').read_text()
legacy_changes=[
 ("import { setTimeout as delay } from 'node:timers/promises';", "import { setTimeout as delay } from 'node:timers/promises';\nimport {runFileLogin,fileLoginAuthenticated} from '../file-login.mjs';"),
 ('const started = performance.now();','const started = performance.now(), loginDeadlineAt = Date.now() + timeoutMs;'),
 ('check(); if (loggedIn) return;',"check(); if (loggedIn) { fileLoginAuthenticated(page); return; }\n      void runFileLogin(page,{deadlineAt:loginDeadlineAt,cancelled}).catch(()=>{});")]
patched_legacy=legacy
for before,after in legacy_changes:
 assert patched_legacy.count(before)==1,before
 patched_legacy=patched_legacy.replace(before,after)
cli_changes=[
 ("import {applicationUrls} from './app-routes.mjs';", "import {applicationUrls} from './app-routes.mjs';\nimport {readLinkFile,registerFileLogin} from './file-login.mjs';"),
 ("const entered=await rl.question('Link HTTPS (Enter de giu '+suggested+'): ');", "const fileLink=await readLinkFile(base);\n    if(fileLink.url)console.log('Dung link tu link.txt; sua link co hieu luc o lan khoi dong tiep theo.');\n    else if(!['missing','empty'].includes(fileLink.status))console.log('link.txt chua hop le; nhap link theo cach cu.');\n    const entered=fileLink.url??await rl.question('Link HTTPS (Enter de giu '+suggested+'): ');"),
 ("classifierFactory:()=>classifierFactory({directory:modelDirectory,signal})});", "classifierFactory:()=>classifierFactory({directory:modelDirectory,signal})});\n    session.fileLogin=registerFileLogin(page,{base,origin,signal,canAct:()=>session.captcha.safe()&&(!session.active||session.active.navigationRestoreAllowed?.()!==false)});\n    console.log('Tai khoan tu tai-khoan.txt: tep thieu/trong thi dang nhap nhu cu; khong tu doi mien khi gap xac minh.');"),
 ("const file=join(base,'reports','mo5trong1-ketnoi-'+startAt+'-'+Date.now()+'.json');", "report.fileLogin=session.fileLogin.snapshot();\n      const file=join(base,'reports','mo5trong1-ketnoi-'+startAt+'-'+Date.now()+'.json');"),
 ('if(session?.captcha)failure.captcha=session.captcha.snapshot();','if(session?.captcha)failure.captcha=session.captcha.snapshot();\n    if(session?.fileLogin)failure.fileLogin=session.fileLogin.snapshot();')]
variants=[('original',(app/'cli.mjs').read_text()),('manual475',(root/'test/fixtures/mo5-network475-manual-cli.mjs').read_text())]
cli_versions=[]
for name,before in variants:
 after=before
 for old,new in cli_changes:
  assert after.count(old)==1,(name,old)
  after=after.replace(old,new)
 cli_versions.append({'name':name,'before':sha(before),'after':sha(after)})
 (root/f'test/fixtures/mo5-file-login-cli-{name}.mjs').write_text(after)
(root/'test/fixtures/mo5-file-login-startup.mjs').write_text(patched_legacy)
def literal(text):
 return "@'\n"+text.rstrip('\n')+"\n'@"
replacement_code=[]
for before,after in cli_changes:
 replacement_code.append('$before = '+literal(before)+'\n$after = '+literal(after)+'\n$cliText=$cliText.Replace($before.Replace("`r`n","`n"),$after.Replace("`r`n","`n"))')
script=r'''param([string]$AppDirectory = (Get-Location).Path)
$ErrorActionPreference='Stop'
$folder=(Resolve-Path -LiteralPath $AppDirectory).Path
$packageFile=Join-Path $folder 'package.json'
if(-not (Test-Path -LiteralPath $packageFile -PathType Leaf)){throw 'Mo PowerShell trong thu muc chuong trinh co start.cmd va package.json.'}
$metadata=Get-Content -LiteralPath $packageFile -Raw | ConvertFrom-Json
if($metadata.name -ne 'mo5trong1-ketnoi-captcha' -or $metadata.version -ne '1.5.0'){throw 'Ban va nay danh cho mo5trong1-ketnoi-captcha 1.5.0.'}
$cliFile=Join-Path $folder 'cli.mjs'
$startupFile=Join-Path $folder 'legacy/startup-link120.mjs'
$moduleFile=Join-Path $folder 'file-login.mjs'
$cliVersions=@(
__CLI_VERSIONS__
)
$actualCLI=(Get-FileHash -LiteralPath $cliFile -Algorithm SHA256).Hash.ToLowerInvariant()
$selected=@($cliVersions | Where-Object {$_.Before -eq $actualCLI -or $_.After -eq $actualCLI})
if($selected.Count -ne 1){throw 'CLI 1.5.0 da thay doi khac ban duoc ho tro. Chua sua tep nao.'}
$selected=$selected[0]
$startupBefore='__STARTUP_BEFORE__';$startupAfter='__STARTUP_AFTER__';$moduleSHA='__MODULE_SHA__'
$actualStartup=(Get-FileHash -LiteralPath $startupFile -Algorithm SHA256).Hash.ToLowerInvariant()
if(@($startupBefore,$startupAfter) -notcontains $actualStartup){throw 'Module cho dang nhap khong khop. Chua sua tep nao.'}
if((Test-Path -LiteralPath $moduleFile) -and (Get-FileHash -LiteralPath $moduleFile -Algorithm SHA256).Hash.ToLowerInvariant() -ne $moduleSHA){throw 'file-login.mjs da ton tai voi noi dung khac. Chua sua tep nao.'}
if(Test-Path -LiteralPath (Join-Path $folder 'private/mo5trong1.lock')){throw 'Dung chuong trinh cu bang Enter truoc khi va. Neu CMD hien Select thi nhan Esc truoc.'}
$cliText=([IO.File]::ReadAllText($cliFile) -replace "`r`n","`n")
if($actualCLI -eq $selected.Before){
__CLI_CHANGES__
}
$startupText = @'
__STARTUP__
'@
$moduleText = @'
__MODULE__
'@
$startupText=($startupText -replace "`r`n","`n").TrimEnd()+"`n"
$moduleText=($moduleText -replace "`r`n","`n").TrimEnd()+"`n"
$encoding=New-Object Text.UTF8Encoding($false)
$writes=@(
  @{Path=$moduleFile;Text=$moduleText;Expected=$moduleSHA;Backup=$false},
  @{Path=$startupFile;Text=$startupText;Expected=$startupAfter;Backup=($actualStartup -eq $startupBefore)},
  @{Path=$cliFile;Text=$cliText;Expected=$selected.After;Backup=($actualCLI -eq $selected.Before)}
)
try{
  foreach($item in $writes){
    $item.Previous=if(Test-Path -LiteralPath $item.Path){[IO.File]::ReadAllBytes($item.Path)}else{$null}
    $item.Temp=$item.Path+'.'+[Guid]::NewGuid().ToString('N')+'.tmp'
    $item.Moved=$false
    [IO.File]::WriteAllText($item.Temp,$item.Text,$encoding)
    if((Get-FileHash -LiteralPath $item.Temp -Algorithm SHA256).Hash.ToLowerInvariant() -ne $item.Expected){throw 'SHA256 ban va khong khop; chua kich hoat.'}
    if($item.Backup){
      $backup=$item.Path+'.before-file-login-1'
      if(Test-Path -LiteralPath $backup){
        if((Get-FileHash -LiteralPath $backup -Algorithm SHA256).Hash -ne (Get-FileHash -LiteralPath $item.Path -Algorithm SHA256).Hash){throw 'Tep sao luu da ton tai voi noi dung khac.'}
      }else{Copy-Item -LiteralPath $item.Path -Destination $backup}
    }
  }
  foreach($item in $writes){Move-Item -LiteralPath $item.Temp -Destination $item.Path -Force;$item.Moved=$true}
  $ignoreFile=Join-Path $folder '.gitignore'
  $ignoreText=if(Test-Path -LiteralPath $ignoreFile){[IO.File]::ReadAllText($ignoreFile)}else{''}
  foreach($name in @('tai-khoan.txt','link.txt')){if(($ignoreText -split '\r?\n') -notcontains $name){$ignoreText=$ignoreText.TrimEnd()+"`n"+$name+"`n"}}
  [IO.File]::WriteAllText($ignoreFile,$ignoreText,$encoding)
  foreach($template in @(@{Name='tai-khoan.txt';Text="username=`r`npassword=`r`n"},@{Name='link.txt';Text="# Dan mot link HTTPS vao dong duoi. De trong: nhap link nhu cu.`r`n"})){
    $path=Join-Path $folder $template.Name
    if(Test-Path -LiteralPath $path){continue}
    $stream=$null
    try{
      $stream=[IO.File]::Open($path,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::Read)
      $bytes=(New-Object Text.UTF8Encoding($true)).GetPreamble()+[Text.Encoding]::UTF8.GetBytes($template.Text)
      $stream.Write($bytes,0,$bytes.Length)
    }catch{if($stream -or -not (Test-Path -LiteralPath $path)){throw}}finally{if($stream){$stream.Dispose()}}
  }
}catch{
  foreach($item in $writes){if($item.Moved){if($null -ne $item.Previous){[IO.File]::WriteAllBytes($item.Path,$item.Previous)}elseif(Test-Path -LiteralPath $item.Path){Remove-Item -LiteralPath $item.Path -Force}}}
  throw
}finally{foreach($item in $writes){if($item.Temp -and (Test-Path -LiteralPath $item.Temp)){Remove-Item -LiteralPath $item.Temp -Force}}}
Write-Host ('Da va doc 2 tep: '+$folder)
Write-Host 'tai-khoan.txt: dien username= va password=. Khong in mat khau ra bao cao.'
Write-Host 'link.txt: mot link HTTPS. Tep thieu/trong -> nhap link va dang nhap theo cach cu.'
Write-Host 'Sua link co hieu luc lan khoi dong tiep theo. Tai khoan doc lai khi can dang nhap.'
Write-Host 'Khong tu doi mien khi gap CAPTCHA/OTP; dang nhap tu dong tam dung tai buoc xac minh.'
Write-Host 'Dien tep tren VPS, sau do mo lai start.cmd.'
[PSCustomObject]@{Directory=$folder;Patch='file-login-1';CLI=$selected.After;Module=$moduleSHA}
'''
values={
 '__CLI_VERSIONS__':',\n'.join("  @{Before='%s';After='%s'}"%(v['before'],v['after']) for v in cli_versions),
 '__STARTUP_BEFORE__':sha(legacy),'__STARTUP_AFTER__':sha(patched_legacy),'__MODULE_SHA__':sha(module),
 '__CLI_CHANGES__':'\n'.join(replacement_code),'__STARTUP__':patched_legacy.rstrip(),'__MODULE__':module.rstrip()}
for key,value in values.items():
 assert key in script,key
 script=script.replace(key,value)
target=root/'downloads/mo5-file-login-1.ps1';target.write_text(script,encoding='utf-8-sig')
print(json.dumps({'path':str(target),'sha256':sha(target.read_bytes()),'moduleSHA256':sha(module),'startupSHA256':sha(patched_legacy),'cli':cli_versions}))
