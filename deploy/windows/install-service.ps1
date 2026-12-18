# Bayan Native Windows Service Helper (run as Administrator)
# bayan.exe natively integrates with the Windows Service Control Manager (SCM).
param(
    [ValidateSet("Install", "Uninstall")]
    [string]$Action = "Install",
    [string]$BinaryPath = "C:\Program Files\Bayan\bayan.exe",
    [string]$ConfigPath = "C:\ProgramData\Bayan\bayan.yaml",
    [string]$TlsCert = "",
    [string]$TlsKey = "",
    [string]$ServiceName = "Bayan"
)

if ($Action -eq "Install") {
    $binArgs = "`"$BinaryPath`" --mode=local --addr=127.0.0.1:8080"
    if (Test-Path $ConfigPath) {
        $binArgs += " --config=`"$ConfigPath`""
    }
    if ($TlsCert -and $TlsKey) {
        $binArgs += " --tls-cert=`"$TlsCert`" --tls-key=`"$TlsKey`""
    }
    sc.exe create $ServiceName binPath= $binArgs start= auto DisplayName= "Bayan Database Admin"
    sc.exe start $ServiceName
} else {
    sc.exe stop $ServiceName
    sc.exe delete $ServiceName
}
