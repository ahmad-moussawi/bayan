# WooDB Windows Service Helper (run as Administrator)
param(
    [ValidateSet("Install", "Uninstall")]
    [string]$Action = "Install",
    [string]$BinaryPath = "C:\Program Files\WooDB\woodb.exe",
    [string]$ConfigPath = "C:\ProgramData\WooDB\woodb.yaml",
    [string]$ServiceName = "WooDB"
)

if ($Action -eq "Install") {
    $binArgs = "`"$BinaryPath`" --mode=local --addr=127.0.0.1:8080"
    if (Test-Path $ConfigPath) {
        $binArgs += " --config=`"$ConfigPath`""
    }
    sc.exe create $ServiceName binPath= $binArgs start= auto DisplayName= "WooDB Database Admin"
    sc.exe start $ServiceName
} else {
    sc.exe stop $ServiceName
    sc.exe delete $ServiceName
}
