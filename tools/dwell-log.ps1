# 단국대학교 · 단국대입구 정류장 정차 시간 기록기
#   버스가 정류장에 찍혀 있던 시간(ord_secs)과, GPS가 정류장 40m 안에 있던 시간(near_secs)을 버스마다 기록해요.
#   - 단국대학교: 앱의 혼잡 기준(DWELL_CROWDED_SEC)을 실제 데이터로 정하려고 → data\dwell-log.csv
#   - 단국대입구: 꽉 차서 '안 서고 지나가는' 버스를 잡으려고 → data\dwell-log-entrance.csv
#       min_dist_m = 그 정류장 구간에서 GPS가 정류장에 가장 가까이 간 거리(m).
#       near_secs가 0이거나 비어 있고 min_dist_m가 크면 거의 안 서고 지나간 버스예요.
#
# 실행: powershell -File tools\dwell-log.ps1 -Until "2026-11-23 19:00"
#
# API 호출 아끼기: 캠퍼스 근처(단국대학교 2정거장 전 ~ 단국대입구)에 버스가 있을 때만 15초 간격, 아니면 45초 간격.
param(
  [datetime]$Until = (Get-Date).AddHours(2),
  [string]$EnvFile = "$PSScriptRoot\..\.env.local",
  [string]$Out = "$PSScriptRoot\..\data\dwell-log.csv"
)

$ErrorActionPreference = 'Stop'
$NEAR_M = 40
$ROUTES = @{ 'CAB285000006' = '두정우남행'; 'CAB285000007' = '두정한성행' }
$EntranceOut = Join-Path (Split-Path $Out) 'dwell-log-entrance.csv'
# 기록할 정류장. ord = 노선별 정류장 순번
$STOPS = @(
  @{ id = 'CAB285001478'; name = '단국대학교'; lat = 36.83519294; lng = 127.16890965; ord = @{ 'CAB285000006' = 32; 'CAB285000007' = 9 }; out = $Out; extra = $false },
  @{ id = 'CAB285071397'; name = '단국대입구'; lat = 36.832982; lng = 127.166025; ord = @{ 'CAB285000006' = 33; 'CAB285000007' = 10 }; out = $EntranceOut; extra = $true }
)
$FIRST_ORD = @{ 'CAB285000006' = 32; 'CAB285000007' = 9 } # 단국대학교
$LAST_ORD = @{ 'CAB285000006' = 33; 'CAB285000007' = 10 }  # 단국대입구

$key = ((Get-Content $EnvFile | Where-Object { $_ -match '^TAGO_KEY=' }) -replace '^TAGO_KEY=', '').Trim().Trim('"')
New-Item -ItemType Directory -Force (Split-Path $Out) | Out-Null
if (-not (Test-Path $Out)) {
  'date,weekday,arrived,left,route,vehicle,ord_secs,near_secs,polls' | Out-File $Out -Encoding utf8
}
if (-not (Test-Path $EntranceOut)) {
  'date,weekday,arrived,left,route,vehicle,ord_secs,near_secs,min_dist_m,polls' | Out-File $EntranceOut -Encoding utf8
}

function Get-DistM($lat1, $lng1, $lat2, $lng2) {
  $r = [math]::PI / 180
  $x = ($lng2 - $lng1) * $r * [math]::Cos(($lat1 + $lat2) / 2 * $r)
  $y = ($lat2 - $lat1) * $r
  return [math]::Sqrt($x * $x + $y * $y) * 6371000
}

function Get-Buses($routeId) {
  $u = "https://apis.data.go.kr/1613000/BusLcInfoInqireService/getRouteAcctoBusLcList?serviceKey=$([uri]::EscapeDataString($key))&cityCode=34010&_type=json&numOfRows=100&pageNo=1&routeId=$routeId"
  $raw = (Invoke-WebRequest $u -UseBasicParsing -TimeoutSec 20).RawContentStream.ToArray()
  $j = [Text.Encoding]::UTF8.GetString($raw) | ConvertFrom-Json
  return @($j.response.body.items.item) | Where-Object { $_ }
}

# ── 노선 바꿔 타기 기록: 같은 차량이 두정우남행 ↔ 두정한성행을 이어서 도는지 ──
$SwitchOut = Join-Path (Split-Path $Out) 'route-switch.csv'
if (-not (Test-Path $SwitchOut)) {
  'date,weekday,time,event,vehicle,from_route,from_ord,to_route,to_ord,gap_secs' | Out-File $SwitchOut -Encoding utf8
}
$track = @{}    # vehicle -> @{ route; ord; t; missing }
$firstPoll = $true
$MISSING_POLLS = 4 # 이만큼 연속으로 안 보이면 '사라짐' (운행 종료/쉬러 들어감)

function Write-Switch($kind, $v, $fromRoute, $fromOrd, $toRoute, $toOrd, $gap) {
  $t = Get-Date
  $line = '{0},{1},{2},{3},{4},{5},{6},{7},{8},{9}' -f $t.ToString('yyyy-MM-dd'), $days[[int]$t.DayOfWeek], $t.ToString('HH:mm:ss'), $kind, $v, $fromRoute, $fromOrd, $toRoute, $toOrd, $gap
  $line | Out-File $SwitchOut -Append -Encoding utf8
  "$($t.ToString('HH:mm:ss')) 노선: $line"
}

$seen = @{} # "정류장id|vehicle" -> @{ stop; route; vehicle; first; last; nearFirst; nearLast; minDist; polls }
$days = '일', '월', '화', '수', '목', '금', '토'
"기록 시작 $(Get-Date -Format 'HH:mm:ss') → $($Until.ToString('MM-dd HH:mm')) 까지, 파일: $Out / $EntranceOut"

while ((Get-Date) -lt $Until) {
  $now = Get-Date
  $atStop = @{}
  $approaching = $false
  $present = @{}  # 이번에 보인 차량 -> @{ route; ord }
  $apiOk = $true
  foreach ($rid in $ROUTES.Keys) {
    try { $buses = Get-Buses $rid } catch { "$(Get-Date -Format 'HH:mm:ss') API 오류: $($_.Exception.Message)"; $apiOk = $false; continue }
    foreach ($b in $buses) {
      $ord = [int]$b.nodeord
      $v = [string]$b.vehicleno
      if ($v) { $present[$v] = @{ route = $ROUTES[$rid]; ord = $ord } }
      if ($ord -ge $FIRST_ORD[$rid] - 2 -and $ord -le $LAST_ORD[$rid]) { $approaching = $true }
      foreach ($st in $STOPS) {
        if ($b.nodeid -ne $st.id) { continue }
        $k = "$($st.id)|$v"
        $atStop[$k] = $true
        $dist = Get-DistM ([double]$b.gpslati) ([double]$b.gpslong) $st.lat $st.lng
        if (-not $seen.ContainsKey($k)) { $seen[$k] = @{ stop = $st; route = $ROUTES[$rid]; vehicle = $v; first = $now; last = $now; nearFirst = $null; nearLast = $null; minDist = $dist; polls = 0 } }
        $s = $seen[$k]; $s.last = $now; $s.polls++
        if ($dist -lt $s.minDist) { $s.minDist = $dist }
        if ($dist -le $NEAR_M) { if (-not $s.nearFirst) { $s.nearFirst = $now }; $s.nearLast = $now }
      }
    }
  }
  # 노선 바꿔 타기 / 새로 나타남 / 사라짐 (API 오류가 난 회차는 건너뛰어요 — 버스가 사라진 걸로 오해하지 않게)
  if ($apiOk) {
    foreach ($v in $present.Keys) {
      $p = $present[$v]
      $prev = $track[$v]
      if (-not $prev) {
        if (-not $firstPoll) { Write-Switch 'appear' $v '' '' $p.route $p.ord '' }
      } elseif ($prev.route -ne $p.route) {
        Write-Switch 'switch' $v $prev.route $prev.ord $p.route $p.ord ([math]::Round(($now - $prev.t).TotalSeconds))
      }
      $track[$v] = @{ route = $p.route; ord = $p.ord; t = $now; missing = 0 }
    }
    foreach ($v in @($track.Keys)) {
      if ($present.ContainsKey($v)) { continue }
      $track[$v].missing++
      if ($track[$v].missing -ge $MISSING_POLLS) {
        Write-Switch 'disappear' $v $track[$v].route $track[$v].ord '' '' ''
        $track.Remove($v)
      }
    }
    $firstPoll = $false
  }

  # 정류장을 떠난 버스 → 그 정류장 파일에 한 줄 기록
  foreach ($k in @($seen.Keys)) {
    if ($atStop.ContainsKey($k)) { continue }
    $s = $seen[$k]
    $ordSecs = [math]::Round(($s.last - $s.first).TotalSeconds)
    $nearSecs = if ($s.nearFirst) { [math]::Round(($s.nearLast - $s.nearFirst).TotalSeconds) } else { '' }
    $base = '{0},{1},{2},{3},{4},{5},{6},{7}' -f $s.first.ToString('yyyy-MM-dd'), $days[[int]$s.first.DayOfWeek], $s.first.ToString('HH:mm:ss'), $s.last.ToString('HH:mm:ss'), $s.route, $s.vehicle, $ordSecs, $nearSecs
    $line = if ($s.stop.extra) { '{0},{1},{2}' -f $base, [math]::Round($s.minDist), $s.polls } else { '{0},{1}' -f $base, $s.polls }
    $line | Out-File $s.stop.out -Append -Encoding utf8
    "$(Get-Date -Format 'HH:mm:ss') 기록($($s.stop.name)): $line"
    $seen.Remove($k)
  }
  $wait = if ($approaching -or $seen.Count -gt 0) { 15 } else { 45 }
  Start-Sleep $wait
}
"기록 끝 $(Get-Date -Format 'HH:mm:ss')"
