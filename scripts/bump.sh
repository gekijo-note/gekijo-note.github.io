#!/bin/sh
# アプリの版番号を更新する（ホーム画面のアプリが新しい版に気づけるように）
v=$(date -u +%Y%m%d%H%M%S)
sed -i "s/const APP_VER='[^']*'/const APP_VER='$v'/" index.html
