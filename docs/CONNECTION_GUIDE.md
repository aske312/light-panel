[🏠 Light Panel](../README.md) · [📚 Documentation / Документация](README.md)

---

# Connection guide / Подключение

[English](#en) · [Русский](#ru) · [Print / Печать](connection-guide-print.html)

## EN

Ask the administrator which protocol is enabled and request a separate personal
connection for each device. Light provides four protocol modules; only installed
and enabled modules are available on a particular server.

| Protocol | Import | Client requirement |
| --- | --- | --- |
| AmneziaWG | `.conf` or QR when available | AmneziaWG-compatible client; AWG 2.0/CPS support for profiles using I1–I5 signatures |
| Hysteria2 | `hysteria2://` link/QR, Hysteria YAML or sing-box JSON | Match the client to the selected export; YAML is for Hysteria CLI |
| TUIC v5 | Full sing-box JSON | Client accepting a full sing-box configuration, including its certificate |
| Xray: VLESS over XHTTP + REALITY | `vless://` link/QR or Xray JSON | Xray-core client supporting XHTTP + REALITY and the exported mode/extra settings |

### Import and connect

1. In the panel's connection card, select the device OS and use its client catalog.
   Check support for the exact exported settings; a protocol name alone is insufficient.
2. Import the file, link or QR from your administrator. Keep certificate pins,
   SNI, keys, obfuscation and XHTTP settings intact. Do not substitute another
   protocol's file format or disable certificate checks to make an import work.
3. For AWG, activate the imported tunnel and allow the VPN permission. For other
   protocols, select VPN/TUN for device traffic, or configure the applications
   that should use the exported local SOCKS/HTTP/mixed proxy. Starting a CLI
   proxy alone does not route the device's traffic; on iOS use a VPN/TUN profile.
4. Open an external site and check the exit address of traffic sent through the
   connection. Test both Wi-Fi and mobile data when applicable.

Relay Agent forwards traffic and can be part of the server route; it is not a
fifth client protocol. Use the endpoint and credentials in the issued profile.
Light personal connections are distinct from PRO Mihomo subscription URLs.

### If the connection fails

Check ordinary internet access, the selected profile, client/core compatibility
and VPN/proxy mode. Reconnect once. AWG, Hysteria2 and TUIC require usable UDP;
compare another network if the current one blocks it. A listening service or a
successful server-side probe does not prove that the path from your device works.

Tell the administrator the protocol, OS, client/core version, network, time and
visible error. Share only redacted diagnostics. Files, links and QR codes contain
access secrets: do not publish them. If a device or profile is lost, revoke that
specific connection and issue a new one.

## RU

Уточните у администратора включённый протокол и получите отдельное персональное
подключение для каждого устройства. В Light четыре модуля протоколов; на конкретном
сервере доступны только установленные и включённые модули.

| Протокол | Импорт | Требования к клиенту |
| --- | --- | --- |
| AmneziaWG | `.conf` или QR, если доступен | Совместимый клиент AmneziaWG; для сигнатур I1–I5 нужна поддержка AWG 2.0/CPS |
| Hysteria2 | Ссылка/QR `hysteria2://`, YAML Hysteria или JSON sing-box | Клиент под выбранный экспорт; YAML предназначен для Hysteria CLI |
| TUIC v5 | Полный JSON sing-box | Клиент с импортом полной конфигурации sing-box, включая сертификат |
| Xray: VLESS поверх XHTTP + REALITY | Ссылка/QR `vless://` или JSON Xray | Клиент на Xray-core с XHTTP + REALITY и поддержкой экспортированных mode/extra |

### Импорт и подключение

1. В карточке подключения панели выберите ОС устройства и воспользуйтесь каталогом
   клиентов. Проверьте поддержку конкретных настроек: одного названия протокола мало.
2. Импортируйте файл, ссылку или QR от администратора. Сохраните закрепление
   сертификата, SNI, ключи, обфускацию и настройки XHTTP. Не подменяйте формат
   другим протоколом и не отключайте проверку сертификата ради импорта.
3. Для AWG включите туннель и разрешите VPN-подключение. Для остальных протоколов
   выберите VPN/TUN для трафика устройства либо настройте нужные приложения на
   локальный SOCKS/HTTP/mixed-прокси из профиля. Запуск CLI-прокси сам по себе
   не направляет трафик устройства в туннель; на iOS используйте профиль VPN/TUN.
4. Откройте внешний сайт и проверьте адрес выхода трафика, направленного через
   подключение. При возможности проверьте Wi-Fi и мобильную сеть.

Relay Agent пересылает трафик и может входить в серверный маршрут; это не пятый
клиентский протокол. Используйте адрес и доступы из выданного профиля.
Персональные подключения Light отличаются от URL подписок Mihomo в PRO.

### Если подключение не работает

Проверьте обычный интернет, выбранный профиль, совместимость клиента/ядра
и режим VPN/прокси. Переподключитесь один раз. AWG, Hysteria2 и TUIC требуют
работающего UDP; сравните другую сеть, если текущая его блокирует. Запущенная
служба и успешная серверная проба не доказывают доступность с вашего устройства.

Сообщите администратору протокол, ОС, версию клиента/ядра, сеть, время и видимую
ошибку. Передавайте диагностику с удалёнными секретами. Файлы, ссылки и QR содержат
доступы: не публикуйте их. При утрате устройства или профиля отзовите именно это
подключение и создайте новое.
