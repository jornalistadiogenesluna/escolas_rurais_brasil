$dashboardData = Get-Content "dashboard_data_enriched.json" -Raw
$ufStats = Get-Content "uf_statistics.json" -Raw
$auditSummary = Get-Content "uf_audit_summary.json" -Raw
$reactivation = Get-Content "reactivation_analysis.json" -Raw

$mergedScript = @"
const rawData = $dashboardData;
const statsData = $ufStats;
const auditData = $auditSummary;
const reactivationData = $reactivation;
"@

$mergedScript | Set-Content -Path "bundle_data.js" -Encoding utf8
Write-Host "Created bundle_data.js! Size: $((Get-Item bundle_data.js).Length) bytes"
