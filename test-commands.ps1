# 测试脚本 - 验证所有命令可用

Write-Host "=== Excel 对账系统 - 命令测试 ===" -ForegroundColor Green
Write-Host ""

# 测试 1: pnpm install
Write-Host "测试 1: pnpm install" -ForegroundColor Yellow
pnpm install
if ($LASTEXITCODE -eq 0) {
    Write-Host "✅ pnpm install 成功" -ForegroundColor Green
} else {
    Write-Host "❌ pnpm install 失败" -ForegroundColor Red
    exit 1
}
Write-Host ""

# 测试 2: pnpm lint
Write-Host "测试 2: pnpm lint" -ForegroundColor Yellow
pnpm run lint
if ($LASTEXITCODE -eq 0) {
    Write-Host "✅ pnpm lint 成功" -ForegroundColor Green
} else {
    Write-Host "❌ pnpm lint 失败" -ForegroundColor Red
    exit 1
}
Write-Host ""

# 测试 3: pnpm build
Write-Host "测试 3: pnpm build" -ForegroundColor Yellow
pnpm run build
if ($LASTEXITCODE -eq 0) {
    Write-Host "✅ pnpm build 成功" -ForegroundColor Green
} else {
    Write-Host "❌ pnpm build 失败" -ForegroundColor Red
    exit 1
}
Write-Host ""

# 测试 4: 启动后端并测试健康检查
Write-Host "测试 4: 启动后端并测试健康检查" -ForegroundColor Yellow
$apiProcess = Start-Process -FilePath "pnpm" -ArgumentList "run", "dev" -WorkingDirectory "apps\api" -PassThru -WindowStyle Hidden
Start-Sleep -Seconds 10

try {
    $response = Invoke-WebRequest -Uri "http://localhost:3001/api/health" -UseBasicParsing
    if ($response.StatusCode -eq 200) {
        Write-Host "✅ 健康检查接口正常" -ForegroundColor Green
        Write-Host "响应内容: $($response.Content)" -ForegroundColor Cyan
    } else {
        Write-Host "❌ 健康检查接口异常" -ForegroundColor Red
    }
} catch {
    Write-Host "❌ 无法连接到后端服务" -ForegroundColor Red
} finally {
    Stop-Process -Id $apiProcess.Id -ErrorAction SilentlyContinue
}
Write-Host ""

# 测试 5: 启动前端
Write-Host "测试 5: 启动前端" -ForegroundColor Yellow
$webProcess = Start-Process -FilePath "pnpm" -ArgumentList "run", "dev" -WorkingDirectory "apps\web" -PassThru -WindowStyle Hidden
Start-Sleep -Seconds 10

try {
    $response = Invoke-WebRequest -Uri "http://localhost:3000" -UseBasicParsing
    if ($response.StatusCode -eq 200) {
        Write-Host "✅ 前端服务正常" -ForegroundColor Green
    } else {
        Write-Host "❌ 前端服务异常" -ForegroundColor Red
    }
} catch {
    Write-Host "❌ 无法连接到前端服务" -ForegroundColor Red
} finally {
    Stop-Process -Id $webProcess.Id -ErrorAction SilentlyContinue
}
Write-Host ""

Write-Host "=== 所有测试完成 ===" -ForegroundColor Green
Write-Host "项目初始化成功！" -ForegroundColor Green