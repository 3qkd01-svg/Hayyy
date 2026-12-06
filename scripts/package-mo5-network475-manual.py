"""Build only a manual-verification safety patch, without bundling the old solver."""
from pathlib import Path
import hashlib
import json

root = Path(__file__).resolve().parents[1]
app = root / 'src/mo5trong1-ketnoi-captcha'
cli = (app / 'cli.mjs').read_text()
module = (app / 'manual-verification-gate.mjs').read_text().rstrip() + '\n'
replacements = [
    ("import {createCaptchaGate} from './captcha-gate.mjs';", "import {createCaptchaGate} from './manual-verification-gate.mjs';"),
    ("import {createVision} from './captcha/vision.mjs';\n", ''),
    ('classifierFactory=createVision', 'classifierFactory=()=>null'),
    ('mo5trong1 KET NOI CAPTCHA 1.5.0:', 'mo5trong1 1.5.0 + NETWORK475 MANUAL:'),
    ('Phut 55 tai lai; phong cho /lottery/48; HH:59:50 vao chat. Theo doi /__verify/check lien tuc.',
     'Phut 55 tai lai; HH:59:50 vao chat. Gap [475]/CAPTCHA: tam dung, cho xac minh thu cong.'),
    ('Mo hinh CAPTCHA chi nap khi gap xac minh; giai phong sau 15 giay khi trang da san sang.',
     'CAPTCHA thu cong: khong nap mo hinh, khong tu chon anh, khong tu F5.'),
    ('Lan dau gap CAPTCHA can tai mo hinh; cac tep hop le duoc dung lai.',
     'Chi xac nhan dung hop loi [475] mot lan de mo trang xac minh; khong bam hop thoai khac.'),
    ('Tu dang nhap/OTP neu can. CAPTCHA duoc theo doi tu dong; cho dang nhap toi da 120 giay sau khi xac minh xong.',
     'Tu dang nhap/OTP/CAPTCHA tren Chrome. Neu thieu /mobile/, mo lai link. Cho login 120 giay sau khi trang san sang.'),
    ("if(!page.isClosed())await session.navigation.home();\n      console.log('Da ve phong cho /lottery/48.');",
     "if(!page.isClosed()&&session.captcha.safe())await session.navigation.home();\n      console.log(session.captcha.busy()?'Dang cho xac minh; chua tu chuyen phong.':'Da ve phong cho /lottery/48.');"),
]
patched = cli
for before, after in replacements:
    assert patched.count(before) == 1, before
    patched = patched.replace(before, after)
digest = lambda text: hashlib.sha256(text.encode()).hexdigest()
cli_before, cli_after, module_sha = digest(cli), digest(patched), digest(module)
def quote(text):
    # Build literals without interpolating user input or shell expressions.
    return "@'\n" + text.rstrip('\n') + "\n'@"
replacement_code = '\n'.join(
    '$before = ' + quote(before) + '\n$after = ' + quote(after) +
    ("\n$before += \"`n\"" if before.endswith('\n') else '') +
    ("\n$after += \"`n\"" if after.endswith('\n') else '') +
    '\n$cliText = $cliText.Replace($before.Replace("`r`n","`n"),$after.Replace("`r`n","`n"))' for before, after in replacements
)
script = r'''param([string]$AppDirectory = (Get-Location).Path)
$ErrorActionPreference = 'Stop'
$mo5Folder = (Resolve-Path -LiteralPath $AppDirectory).Path
$cliFile = Join-Path $mo5Folder 'cli.mjs'
$moduleFile = Join-Path $mo5Folder 'manual-verification-gate.mjs'
if (-not (Test-Path -LiteralPath $cliFile -PathType Leaf)) {
    throw 'Hay mo PowerShell trong thu muc mo5trong1-ketnoi-captcha co start.cmd, roi chay lai.'
}
$cliOriginalSha = '__CLI_BEFORE__'
$cliPatchedSha = '__CLI_AFTER__'
$moduleSha = '__MODULE_SHA__'
$actual = (Get-FileHash -LiteralPath $cliFile -Algorithm SHA256).Hash.ToLowerInvariant()
if ($actual -ne $cliOriginalSha -and $actual -ne $cliPatchedSha) {
    throw 'Ban va nay chi dung cho 1.5.0 nguyen goc hoac ban da va MANUAL475. Chua sua tep nao.'
}
if (Test-Path -LiteralPath (Join-Path $mo5Folder 'private/mo5trong1.lock')) {
    throw 'Hay nhan Esc (neu co Select), roi Enter trong cua so chuong trinh de dung truoc khi va. Chua xoa lock hay tat tien trinh nao.'
}
$moduleText = @'
__MODULE__
'@
$moduleText = ($moduleText -replace "`r`n","`n").TrimEnd() + "`n"
$encoding = New-Object System.Text.UTF8Encoding($false)
$cliText = ([IO.File]::ReadAllText($cliFile) -replace "`r`n","`n")
if ($actual -eq $cliOriginalSha) {
__REPLACEMENTS__
}
$temporaryModule = $moduleFile + '.' + [Guid]::NewGuid().ToString('N') + '.tmp'
$temporaryCli = $cliFile + '.' + [Guid]::NewGuid().ToString('N') + '.tmp'
try {
    [IO.File]::WriteAllText($temporaryModule,$moduleText,$encoding)
    [IO.File]::WriteAllText($temporaryCli,$cliText,$encoding)
    if ((Get-FileHash -LiteralPath $temporaryModule -Algorithm SHA256).Hash.ToLowerInvariant() -ne $moduleSha) { throw 'Module SHA256 khong khop. Chua kich hoat.' }
    if ((Get-FileHash -LiteralPath $temporaryCli -Algorithm SHA256).Hash.ToLowerInvariant() -ne $cliPatchedSha) { throw 'CLI SHA256 khong khop. Chua kich hoat.' }
    $backup = $cliFile + '.before-network475-manual-1'
    if ($actual -eq $cliOriginalSha) {
        if (Test-Path -LiteralPath $backup) {
            if ((Get-FileHash -LiteralPath $backup -Algorithm SHA256).Hash.ToLowerInvariant() -ne $cliOriginalSha) { throw 'Tep sao luu da ton tai nhung khong khop; chua kich hoat.' }
        } else { Copy-Item -LiteralPath $cliFile -Destination $backup }
    }
    Move-Item -LiteralPath $temporaryModule -Destination $moduleFile -Force
    Move-Item -LiteralPath $temporaryCli -Destination $cliFile -Force
} finally {
    foreach ($temporary in @($temporaryModule,$temporaryCli)) {
        if (Test-Path -LiteralPath $temporary) { Remove-Item -LiteralPath $temporary -Force }
    }
}
Write-Host ('Da va MANUAL475: ' + $mo5Folder)
Write-Host 'Mo lai start.cmd. Gap [475]: dung chuyen phong/gui lenh mo moi, xac nhan dung hop loi mot lan.'
Write-Host 'CAPTCHA can ban xac minh thu cong tren Chrome. Khong tu giai hay F5 doi anh.'
Write-Host 'Neu trang ve duong dan thieu /mobile/, mo lai link cu. Cho trang tai on dinh roi tiep tuc lich.'
Write-Host 'Khong gui lai lenh mo cu. Link, cookie va lich su duoc giu nguyen.'
[PSCustomObject]@{Directory=$mo5Folder;Patch='network475-manual-1';Verification='manual';CLI_SHA256=$cliPatchedSha;Module_SHA256=$moduleSha}
'''
script = (script.replace('__CLI_BEFORE__',cli_before).replace('__CLI_AFTER__',cli_after)
          .replace('__MODULE_SHA__',module_sha).replace('__MODULE__',module.rstrip())
          .replace('__REPLACEMENTS__',replacement_code))
target = root / 'downloads/mo5-network475-manual-1.ps1'
target.write_text(script,encoding='utf-8-sig')
expected = root / 'test/fixtures/mo5-network475-manual-cli.mjs'
expected.parent.mkdir(parents=True,exist_ok=True)
expected.write_text(patched)
print(json.dumps({'path':str(target),'sha256':hashlib.sha256(target.read_bytes()).hexdigest(),
                  'originalCli':cli_before,'patchedCli':cli_after,'module':module_sha}))
