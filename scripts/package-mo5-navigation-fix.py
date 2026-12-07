"""Package only the navigation recovery and diagnostic-message patch."""
from pathlib import Path
import hashlib
import json

root=Path(__file__).resolve().parents[1]
app=root/'src/mo5trong1-ketnoi-captcha'
navigation=(app/'site-navigation-recovery.mjs').read_text().rstrip()+'\n'
original_navigation=(app/'site-navigation.mjs').read_bytes()
original_browser=(app/'browser-start.mjs').read_text()
before='Link da cau hinh lien tuc chuyen sang mien khac. Nhap link HTTPS trang chat con hoat dong; khong dung link Agoda/quang cao.'
after='Chuong trinh da dung sau cac lan khoi phuc trang co gioi han; chua the ket luan website ngung hoat dong hay da doi mien. Xem reports/startup-error.json: siteNavigation.lastDocumentStatus, lastNavigationFailure, lastBlockedOrigin.'
assert original_browser.count(before)==1
browser=original_browser.replace(before,after)
digest=lambda data:hashlib.sha256(data if isinstance(data,bytes) else data.encode()).hexdigest()
old_nav,new_nav,old_browser,new_browser=map(digest,[original_navigation,navigation,original_browser,browser])
assert old_nav=='ba44903084ebba275c5eae34ff6c65f2d958b809063dae5ad111663e0f976f96'
assert old_browser=='dceff0c0cba1a4f823f5616eab260df699c1d3be95c2649793b45eae60f7c5f1'
script=r'''param([string]$AppDirectory = (Get-Location).Path)
$ErrorActionPreference = 'Stop'
$navFolder = (Resolve-Path -LiteralPath $AppDirectory).Path
$metadataFile = Join-Path $navFolder 'package.json'
if (-not (Test-Path -LiteralPath $metadataFile -PathType Leaf)) { throw 'Mo PowerShell tai thu muc co start.cmd va package.json, roi chay lai.' }
$metadata = Get-Content -LiteralPath $metadataFile -Raw | ConvertFrom-Json
if ($metadata.name -ne 'mo5trong1-ketnoi-captcha') { throw 'Sai thu muc chuong trinh. Chua sua tep nao.' }
$navigationFile = Join-Path $navFolder 'site-navigation.mjs'
$browserFile = Join-Path $navFolder 'browser-start.mjs'
$originalNavSHA = '__OLD_NAV__'
$patchedNavSHA = '__NEW_NAV__'
$originalBrowserSHA = '__OLD_BROWSER__'
$patchedBrowserSHA = '__NEW_BROWSER__'
$actualNavSHA = (Get-FileHash -LiteralPath $navigationFile -Algorithm SHA256).Hash.ToLowerInvariant()
$actualBrowserSHA = (Get-FileHash -LiteralPath $browserFile -Algorithm SHA256).Hash.ToLowerInvariant()
if (@($originalNavSHA,$patchedNavSHA) -notcontains $actualNavSHA) { throw 'site-navigation.mjs khong khop ban duoc ho tro. Chua sua tep nao.' }
if (@($originalBrowserSHA,$patchedBrowserSHA) -notcontains $actualBrowserSHA) { throw 'browser-start.mjs khong khop ban duoc ho tro. Chua sua tep nao.' }
if (Test-Path -LiteralPath (Join-Path $navFolder 'private/mo5trong1.lock')) {
    throw 'Nhan Esc neu thay Select, roi Enter trong cua so chuong trinh de dung truoc khi va. Chua xoa lock hay tat tien trinh nao.'
}
$navigationText = @'
__NAVIGATION__
'@
$navigationText = ($navigationText -replace "`r`n","`n").TrimEnd() + "`n"
$browserText = ([IO.File]::ReadAllText($browserFile) -replace "`r`n","`n")
$browserText = $browserText.Replace('__HINT_BEFORE__','__HINT_AFTER__')
$encoding = New-Object Text.UTF8Encoding($false)
$temporaryNav = $navigationFile + '.' + [Guid]::NewGuid().ToString('N') + '.tmp'
$temporaryBrowser = $browserFile + '.' + [Guid]::NewGuid().ToString('N') + '.tmp'
$previousNav = [IO.File]::ReadAllBytes($navigationFile)
$previousBrowser = [IO.File]::ReadAllBytes($browserFile)
$movedNav=$false; $movedBrowser=$false
try {
    [IO.File]::WriteAllText($temporaryNav,$navigationText,$encoding)
    [IO.File]::WriteAllText($temporaryBrowser,$browserText,$encoding)
    if ((Get-FileHash -LiteralPath $temporaryNav -Algorithm SHA256).Hash.ToLowerInvariant() -ne $patchedNavSHA) { throw 'SHA256 module dieu huong khong khop; chua kich hoat.' }
    if ((Get-FileHash -LiteralPath $temporaryBrowser -Algorithm SHA256).Hash.ToLowerInvariant() -ne $patchedBrowserSHA) { throw 'SHA256 thong bao loi khong khop; chua kich hoat.' }
    foreach ($item in @(@{Path=$navigationFile;Actual=$actualNavSHA;Original=$originalNavSHA},@{Path=$browserFile;Actual=$actualBrowserSHA;Original=$originalBrowserSHA})) {
        if ($item.Actual -ne $item.Original) { continue }
        $backup = $item.Path + '.before-navigation-fix-1'
        if (Test-Path -LiteralPath $backup) {
            if ((Get-FileHash -LiteralPath $backup -Algorithm SHA256).Hash.ToLowerInvariant() -ne $item.Original) { throw 'Tep sao luu co noi dung khac; chua kich hoat.' }
        } else { Copy-Item -LiteralPath $item.Path -Destination $backup }
    }
    Move-Item -LiteralPath $temporaryNav -Destination $navigationFile -Force
    $movedNav=$true
    Move-Item -LiteralPath $temporaryBrowser -Destination $browserFile -Force
    $movedBrowser=$true
} catch {
    if ($movedNav) { [IO.File]::WriteAllBytes($navigationFile,$previousNav) }
    if ($movedBrowser) { [IO.File]::WriteAllBytes($browserFile,$previousBrowser) }
    throw
} finally {
    foreach ($temporary in @($temporaryNav,$temporaryBrowser)) { if (Test-Path -LiteralPath $temporary) { Remove-Item -LiteralPath $temporary -Force } }
}
Write-Host ('Da va dieu huong: ' + $navFolder)
Write-Host 'Gioi han 2 lan khoi phuc cho moi dot loi. Reset khi trang dung mien on dinh 30 giay.'
Write-Host 'Bao cao tach rieng loi HTTP, loi ket noi va ten mien bi chan. Khong tu nhan mien moi.'
Write-Host 'Ban va chi thay module dieu huong va cau thong bao loi. Mo lai start.cmd.'
[PSCustomObject]@{Directory=$navFolder;Patch='navigation-fix-1';NavigationSHA256=$patchedNavSHA;BrowserSHA256=$patchedBrowserSHA}
'''
for key,value in [('__OLD_NAV__',old_nav),('__NEW_NAV__',new_nav),('__OLD_BROWSER__',old_browser),('__NEW_BROWSER__',new_browser),
                  ('__NAVIGATION__',navigation.rstrip()),('__HINT_BEFORE__',before),('__HINT_AFTER__',after)]:
    assert key in script
    script=script.replace(key,value)
target=root/'downloads/mo5-navigation-fix-1.ps1'
target.write_text(script,encoding='utf-8-sig')
fixture=root/'test/fixtures/mo5-browser-start-navigation-fix.mjs'
fixture.write_text(browser)
print(json.dumps({'path':str(target),'sha256':digest(target.read_bytes()),'navigationSHA256':new_nav,'browserSHA256':new_browser}))
