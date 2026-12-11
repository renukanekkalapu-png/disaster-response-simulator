# Build script for Windows (MinGW / GCC). Usage:
#   .\build.ps1          build server and tests
#   .\build.ps1 test     build and run tests
#   .\build.ps1 run      build and start the server on port 8080 with the interactive CLI
# If scripts are blocked by the execution policy, run:
#   powershell -ExecutionPolicy Bypass -File .\build.ps1 run
param([string]$Target = "all")
$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot

# Use MinGW from its default location if gcc is not on PATH.
if (-not (Get-Command gcc -ErrorAction SilentlyContinue) -and (Test-Path "C:\MinGW\bin\gcc.exe")) {
    $env:Path = "C:\MinGW\bin;" + $env:Path
}

$Flags = @("-std=c11", "-Wall", "-Wextra", "-O2", "-Iinclude", "-D__USE_MINGW_ANSI_STDIO=1")
$Lib = @("src/trace.c", "src/json.c", "src/graph.c", "src/min_heap.c", "src/queue.c", "src/hashmap.c",
         "src/linked_list.c", "src/emergency.c", "src/resource.c", "src/dijkstra.c", "src/bfs.c",
         "src/greedy.c", "src/simulation.c", "src/persistence.c", "src/api.c",
         "src/platform.c", "src/eventbus.c", "src/logger.c", "src/cli.c", "src/menu.c", "src/replay.c")

New-Item -ItemType Directory -Force build | Out-Null
New-Item -ItemType Directory -Force data | Out-Null

Write-Host "Compiling server..."
& gcc @Flags @Lib src/http_server.c src/main.c -o build/drs_server.exe -lws2_32
if ($LASTEXITCODE -ne 0) { throw "Server build failed" }
Write-Host "Compiling tests..."
& gcc @Flags @Lib tests/test_main.c -o build/drs_tests.exe
if ($LASTEXITCODE -ne 0) { throw "Test build failed" }
Write-Host "Build OK -> build/drs_server.exe, build/drs_tests.exe"

if ($Target -eq "test") { & ./build/drs_tests.exe; exit $LASTEXITCODE }
# "run" starts the HTTP server AND the interactive terminal CLI in this window.
if ($Target -eq "run") { & ./build/drs_server.exe --port 8080 --state data/state.txt }
