$ProgressPreference = 'SilentlyContinue'
$ErrorActionPreference = 'SilentlyContinue'
$os = Get-CimInstance Win32_OperatingSystem
$cs = Get-CimInstance Win32_ComputerSystem
$cpu = (Get-CimInstance Win32_PerfFormattedData_PerfOS_Processor -Filter "Name='_Total'").PercentProcessorTime
$net = Get-CimInstance Win32_PerfRawData_Tcpip_NetworkInterface | Where-Object { $_.Name -notmatch 'isatap|Loopback|Teredo|vEthernet' }
$rx = ($net | Measure-Object -Property BytesReceivedPersec -Sum).Sum
$tx = ($net | Measure-Object -Property BytesSentPersec -Sum).Sum
$pf = Get-CimInstance Win32_PageFileUsage
$cores = $cs.NumberOfLogicalProcessors
$procs = Get-CimInstance Win32_PerfFormattedData_PerfProc_Process |
  Where-Object { $_.Name -ne '_Total' -and $_.Name -ne 'Idle' } |
  Sort-Object PercentProcessorTime -Descending | Select-Object -First 8
$owners = @{}
$list = foreach ($p in $procs) {
  [pscustomobject]@{ pid = $p.IDProcess; name = ($p.Name -replace '#\d+$', ''); cpu = [double]$p.PercentProcessorTime / [math]::Max(1, $cores); ws = [double]$p.WorkingSetPrivate }
}
[pscustomobject]@{
  hostname = $env:COMPUTERNAME
  os = $os.Caption + ' ' + $os.Version
  cores = $cores
  cpu = [double]$cpu
  memTotal = [double]$os.TotalVisibleMemorySize * 1024
  memFree = [double]$os.FreePhysicalMemory * 1024
  swapTotal = [double](($pf | Measure-Object -Property AllocatedBaseSize -Sum).Sum) * 1048576
  swapUsed = [double](($pf | Measure-Object -Property CurrentUsage -Sum).Sum) * 1048576
  uptime = [int]((Get-Date) - $os.LastBootUpTime).TotalSeconds
  disks = @(Get-CimInstance Win32_LogicalDisk -Filter 'DriveType=3' | ForEach-Object { [pscustomobject]@{ mount = $_.DeviceID; fs = $_.FileSystem; size = [double]$_.Size; avail = [double]$_.FreeSpace } })
  rx = [double]$rx
  tx = [double]$tx
  procs = @($list)
} | ConvertTo-Json -Compress -Depth 4
