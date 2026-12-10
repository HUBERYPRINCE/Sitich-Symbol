@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo ================================================
echo   印布全针符号自动归类工具 正在启动...
echo   启动后将自动打开浏览器：http://127.0.0.1:3002
echo   关闭本窗口即可停止本地服务
echo ================================================
start "" cmd /c "timeout /t 2 /nobreak >nul && start http://127.0.0.1:3002"
python app.py
pause
