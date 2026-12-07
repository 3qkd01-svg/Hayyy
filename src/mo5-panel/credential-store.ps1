$ErrorActionPreference='Stop'
[Console]::InputEncoding=New-Object Text.UTF8Encoding($false)
[Console]::OutputEncoding=New-Object Text.UTF8Encoding($false)
try {
    $inputData=[Console]::In.ReadToEnd() | ConvertFrom-Json
    if($inputData.action -eq 'protect'){
        $secure=ConvertTo-SecureString -String $inputData.value -AsPlainText -Force
        $value=ConvertFrom-SecureString -SecureString $secure
    } elseif($inputData.action -eq 'unprotect'){
        $secure=ConvertTo-SecureString -String $inputData.value
        $value=(New-Object Net.NetworkCredential('', $secure)).Password
    } else {throw 'INVALID_ACTION'}
    @{ok=$true;value=$value} | ConvertTo-Json -Compress
} catch {
    @{ok=$false;code='CREDENTIAL_STORE_FAILED'} | ConvertTo-Json -Compress
    exit 1
}
