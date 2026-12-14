# Muse Archive

Закрытый архив моделей, фотографий, видео и промптов для двух участников.

## Локальный запуск

Нужен Node.js 22.13+ с SQLite. Для VPS используйте Node.js 24 LTS. Скопируйте `.env.example` в `.env`, заполните два разных логина и пароля и запустите команды из папки проекта.

```sh
node --env-file=.env init-accounts.js
node --env-file=.env server.js
```

Откройте `http://127.0.0.1:4173`. По умолчанию используется текущий каталог `vault`. Укажите другой каталог в `MODEL_VAULT_DIR` для отдельного архива.

Карточка MP4 показывает стоп-кадр чуть позже начала ролика, чтобы пропустить возможный чёрный первый кадр. При наведении мыши или фокусе с клавиатуры карточка показывает до шести кадров и возвращается к стоп-кадру. Браузер создаёт превью из существующих MP4 автоматически.

## Развёртывание на Ubuntu 24.04 рядом с VPN

Выполните на VPS по SSH. Установщик содержит исходники приложения. Для установки нужны Ubuntu 24.04 на amd64 или arm64 и доступ к `sudo`.

```sh
curl -fsSLo muse-archive-setup.sh https://raw.githubusercontent.com/L1mmp/muse-archive/main/muse-archive-setup.sh
sudo bash muse-archive-setup.sh
```

Установщик настраивает зависимости и службу systemd. При первом запуске он запросит два логина и пароля. Пароли вводятся скрыто, в SQLite сохраняются соль и хеш. Приложение слушает `127.0.0.1:4173` на VPS. Если порт занят, добавьте `--port 4180` к команде установки.

Если вы устанавливаете из скачанного репозитория, выполните `sudo bash install.sh` в каталоге проекта. Чтобы собрать новый переносимый файл из исходников, выполните `bash deploy/build-bundle.sh`.

При первой установке скрипт скачивает готовый Node.js 24 и проверяет подпись списка SHA-256 и контрольную сумму архива. Обновление приложения использует установленный Node.js 24. Чтобы поставить конкретную версию Node.js, задайте `sudo NODE_VERSION=24.x.y bash muse-archive-setup.sh`, подставив номер версии. Приложение и его Node размещаются в `/opt/muse-archive`, настройки — в `/etc/muse-archive.env`, данные и аккаунты по умолчанию — в `/var/lib/muse-archive`. [Проверка релизов Node.js](https://github.com/nodejs/release-keys#verifying-release-packages)

Для автоматического первого запуска можно передать скрипту четыре секрета через окружение `MUSE_LOGIN_1`, `MUSE_PASSWORD_1`, `MUSE_LOGIN_2` и `MUSE_PASSWORD_2`. При запуске через sudo сохраните эти четыре переменные с помощью `--preserve-env`. Скрипт убирает их из окружения после настройки аккаунтов.

### Проверка через SSH

Откройте на компьютере отдельный SSH-сеанс с пробросом порта.

```sh
ssh -N -L 127.0.0.1:4174:127.0.0.1:4173 USER@VPS
```

Пока туннель открыт, заходите на `http://127.0.0.1:4174`. Первый порт относится к вашему компьютеру, второй — к VPS. Если при установке вы выбрали `--port 4180`, укажите `4180` в конце параметра `-L`.

### Подключение существующего HTTPS-прокси

1. В `/etc/muse-archive.env` задайте `MUSE_PUBLIC_ORIGIN=https://archive.example.com` с вашим доменом. Включите внешний порт в URL, если он отличается от 443. Выполните `sudo systemctl restart muse-archive`.
2. Добавьте виртуальный хост в существующий прокси. Направьте запросы на `127.0.0.1:4173` или на указанный при установке порт. Сохраните исходный заголовок `Host`, включая внешний порт. В [примере Caddy](deploy/Caddyfile.example) замените домен и пути к сертификату и ключу. Если VPN занимает 443 напрямую, используйте для сайта свободный внешний порт. [Документация Caddy](https://caddyserver.com/docs/caddyfile/directives/reverse_proxy)
3. Проверьте конфигурацию и перезагрузите прокси. Для Caddy выполните `sudo caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile` и `sudo systemctl reload caddy`. Откройте в браузере адрес из `MUSE_PUBLIC_ORIGIN`.

Для MP4 прокси должен пропускать загрузки до 64 МиБ и передавать `Range` на сервер. Установите общий лимит тела запроса хотя бы 65 МиБ, чтобы сохранить поддержку загрузки фотосетов в JSON. События в `/api/events` должны поступать без буферизации и кэширования. Caddy сразу передаёт ответы `text/event-stream` с указанной выше конфигурацией.

Для Nginx добавьте в существующий HTTPS-блок такой маршрут. [Документация Nginx](https://nginx.org/en/docs/http/ngx_http_proxy_module.html)

```nginx
location / {
    proxy_pass http://127.0.0.1:4173;
    proxy_http_version 1.1;
    proxy_set_header Host $http_host;
    proxy_set_header Connection "";
    client_max_body_size 65m;
    proxy_request_buffering off;
    proxy_buffering off;
    proxy_cache off;
    proxy_read_timeout 180s;
}
```

### Обновление на VPS

Чтобы добавить кнопку обновления на уже развёрнутый сайт, один раз запустите свежий установщик на VPS по SSH.

```sh
curl -fsSLo muse-archive-setup.sh https://raw.githubusercontent.com/L1mmp/muse-archive/main/muse-archive-setup.sh
sudo bash muse-archive-setup.sh
```

После установки кнопка «Обновить с GitHub» доступна обоим аккаунтам. Нажмите её, затем «Запустить обновление» и дождитесь результата. Служба systemd получает текущий коммит ветки `main` репозитория `L1mmp/muse-archive` через HTTPS, скачивает именно этот коммит и запускает входящий в него установщик. Во время перезапуска связь с сайтом может пропасть на несколько секунд. Доступ на запись в `main` должен быть только у доверенных сопровождающих, поскольку установщик выполняется с правами root.

Обновление использует исходные настройки из `/etc/muse-archive.env`, ту же базу SQLite с аккаунтами и сеансами и тот же каталог архива. Если база или архив недоступны, установщик прерывает обновление до остановки службы. После замены файлов он запускает сайт и проверяет HTTP-ответ на внутреннем порту. При сбое проверки он восстанавливает прежние файлы приложения и запускает прежнюю службу, если она работала. Журналы доступны через `journalctl -u muse-archive-update.service -n 50` и `journalctl -u muse-archive.service -n 50`.

Для ручного обновления по SSH используйте команду скачивания и запуска установщика выше. Если версия ещё не опубликована на GitHub, соберите файл командой `bash deploy/build-bundle.sh`, передайте `muse-archive-setup.sh` на VPS через `scp` и запустите его через `sudo bash muse-archive-setup.sh`.

Для переноса старого архива остановите службу, скопируйте содержимое прежнего `vault/` в `/var/lib/muse-archive/vault/`, передайте файлы пользователю `muse-archive` и запустите службу.

Служба рассчитана на один процесс. Она имеет пониженный приоритет CPU и диска и лимиты памяти 384/512 МиБ. Сервер обрабатывает одну загрузку за раз, чтобы ограничить пиковую нагрузку. На VPS с диском 10 ГБ проверяйте свободное место через `df -h`. Для проверки запаса под VPN посмотрите `systemd-cgtop` во время типичной загрузки. Храните резервную копию каталога данных вне VPS.

Для подготовки исходников к GitHub выполните `git init -b main`, если в каталоге ещё нет репозитория. Затем выполните `git status --short`, `git add .` и проверьте список файлов через `git diff --cached --name-only`. Рабочий архив, локальные медиа и секреты исключены. Аккаунты и материалы на VPS находятся в `/var/lib/muse-archive`.

## Загрузка через API

Форма сайта использует тот же API. После входа передайте сеансовую cookie с запросом. Для отдельной модели добавьте `?model=<id>`.

```sh
origin=https://archive.example.com
# login.json содержит поля login и password. Храните файл вне репозитория.
curl --fail-with-body --cookie-jar cookies.txt --header 'Content-Type: application/json' \
  --data-binary @login.json "$origin/api/auth/login"
curl --fail-with-body --cookie cookies.txt --header 'Content-Type: application/json' \
  --data-binary @upload.json "$origin/api/items"
```

Пример содержимого `upload.json`. Подставьте содержимое фотографии в Base64.

```json
{
  "kind": "photo",
  "title": "Портрет у окна",
  "body": "",
  "url": "",
  "links": [],
  "images": ["data:image/jpeg;base64,<base64>"],
  "prompt": "Портрет в мягком боковом свете из окна"
}
```

Для фотосета укажите `"kind": "set"` и перечислите кадры в `images`. Поле `prompt` можно опустить. Поддерживаются PNG, JPEG и WebP, до 16 МиБ на файл и до 48 МиБ на запрос по размеру исходных изображений. Успешный запрос возвращает HTTP 201 с карточкой фото или фотосета. Промпт появляется отдельной связанной карточкой.

### MP4

Отправьте файл MP4 как тело запроса с `Content-Type: video/mp4`. Максимальный размер файла — 64 МиБ. Передайте ID модели в `model` и название записи в `title`. На создание сервер отвечает HTTP 201 с карточкой видео.

```sh
model=MODEL_ID
curl --fail-with-body --cookie cookies.txt --header 'Content-Type: video/mp4' \
  --data-binary @clip.mp4 "$origin/api/videos?model=$model&title=Portfolio%20clip"
```

Чтобы заменить файл в существующей карточке видео, передайте её ID в `item`. ID карточки, описание, ссылка и привязки сохраняются. Чтобы сохранить название, опустите `title`. Сервер возвращает HTTP 200 и обновлённую карточку.

```sh
item=ITEM_ID
curl --fail-with-body --cookie cookies.txt --header 'Content-Type: video/mp4' \
  --data-binary @replacement.mp4 "$origin/api/videos?model=$model&item=$item"
curl --fail-with-body --cookie cookies.txt --range 0-1023 --output preview.part \
  "$origin/image/$item?model=$model"
```

По адресу `GET /image/ITEM_ID?model=MODEL_ID` видео доступно с сеансовой cookie. Запрос с допустимым диапазоном `Range: bytes=…` возвращает HTTP 206 и `Content-Range`. Запрос `HEAD` позволяет получить размер и заголовки.

### События архива

`GET /api/events` открывает поток Server-Sent Events с сеансовой cookie. Первое событие приходит сразу после подключения, в том числе при переподключении после перезапуска. Другие события приходят после изменений архива. Поле `data` содержит идентификатор экземпляра сервера и номер изменения через двоеточие. После изменения этого значения перечитайте данные архива.

```sh
curl --fail-with-body --no-buffer --cookie cookies.txt "$origin/api/events"
```
