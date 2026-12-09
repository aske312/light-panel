<div align="center">

# ⚡ Light Panel

### Personal connections · VPS management

Protocol modules · Monitoring · Diagnostics · Relay

![Python](https://img.shields.io/badge/Python-3-3776AB?style=flat-square&logo=python&logoColor=white) ![Node.js](https://img.shields.io/badge/Node.js-22.13%2B-339933?style=flat-square&logo=nodedotjs&logoColor=white) ![Platform](https://img.shields.io/badge/Platform-Linux-333333?style=flat-square&logo=linux&logoColor=white) [![License](https://img.shields.io/badge/License-MIT-2563EB?style=flat-square)](LICENSE)

[English](#en) · [Русский](#ru) · [📚 Documentation](docs/README.md) · [📦 Releases](https://github.com/aske312/light-panel/releases/tag/light-latest)

</div>

---

## EN

Self-hosted VPS monitoring, protocol modules, personal connections and diagnostics.
Requirements: Debian 13 or Ubuntu Server 22.04/24.04, `amd64`/`arm64`, systemd,
root, 1 GB RAM, 5 GB disk, access to GitHub and OS repositories.

### ✨ At a glance

| Feature | Use |
| --- | --- |
| 📈 Monitoring | VPS metrics and diagnostics |
| 🔌 Connections | AmneziaWG, Hysteria2, TUIC v5 and Xray (VLESS/XHTTP/REALITY) |
| 🔁 Relay | Protected forwarding and ordered Agent chains |

<a id="en-install"></a>

### 🚀 Install

Run as root.

```bash
curl -fsSL https://raw.githubusercontent.com/aske312/light-panel/light/scripts/install-panel.sh \
  | bash
```

For HTTPS, point your domain to the VPS, open TCP 80/443 and pass
`--domain panel.example.com` to the installer or run
`vps-control domain panel.example.com` after installation.
The heading uses the configured panel domain or the access hostname; without a
domain it defaults to `312.net`.

See the [connection guide](docs/CONNECTION_GUIDE.md#en) for client formats and VPN/proxy modes.

<a id="en-status"></a>

### ⚙️ Everyday commands

**Status:** `vps-control status`. **Connection settings:**
`vps-control credentials` (private login credentials).

<a id="en-update"></a>

### 🔄 Update and verify

Application and protocol updates are managed separately
in the panel.

```bash
vps-control update
vps-control verify
vps-control restart
```

<a id="en-relay"></a>

### 🔁 Relay Agent

Run
`python3 /opt/vps-control/scripts/agent-release-source.py prepare`.
Add the public key to private `aske312/agent-relay` → Deploy keys with
**Allow write access disabled**, then install Agent from the panel.

<a id="en-relay-chains"></a>

### 🔗 Relay chains

Order up to four Agent nodes and one public IPv4
destination. Agent 1.7.2+ is required on every node. Specify the client's public
source IP; each following node accepts traffic only from its predecessor.
Diagnostics in Application and Agent filter component journals and API events
by consumer, severity, time and request ID; exports mask known credentials.

<a id="en-checks"></a>

### 🧪 Checks

Install dependencies from [package.json](package.json) and
[api/requirements.txt](api/requirements.txt), plus `httpx` and `PyYAML` for API tests.

```bash
npm test
python3 -m unittest discover -s tests -p '*_test.py'
```

<a id="en-remove"></a>

### 🧹 Remove

Deletes the panel, settings and data.

```bash
vps-control uninstall --yes
```

---

## RU

Self-hosted мониторинг VPS, модули протоколов, персональные подключения и диагностика.
Требования: Debian 13 или Ubuntu Server 22.04/24.04, `amd64`/`arm64`, systemd,
root, 1 ГБ RAM, 5 ГБ диска, доступ к GitHub и репозиториям ОС.

### ✨ Возможности

| Возможность | Назначение |
| --- | --- |
| 📈 Мониторинг | Метрики VPS и диагностика |
| 🔌 Подключения | AmneziaWG, Hysteria2, TUIC v5 и Xray (VLESS/XHTTP/REALITY) |
| 🔁 Relay | Защищённая пересылка и последовательные цепочки Agent |

<a id="ru-install"></a>

### 🚀 Установка

Выполните от root.

```bash
curl -fsSL https://raw.githubusercontent.com/aske312/light-panel/light/scripts/install-panel.sh \
  | bash
```

Для HTTPS направьте DNS домена на VPS, откройте TCP 80/443 и передайте
`--domain panel.example.com` установщику или выполните
`vps-control domain panel.example.com` после установки.

Форматы клиентов и режимы VPN/прокси — в [инструкции подключения](docs/CONNECTION_GUIDE.md#ru).

<a id="ru-status"></a>

### ⚙️ Основные команды

**Состояние:** `vps-control status`. **Параметры подключения:**
`vps-control credentials` (секретные данные входа).

<a id="ru-update"></a>

### 🔄 Обновление и проверки

Приложение и протоколы обновляются отдельно через панель.

```bash
vps-control update
vps-control verify
vps-control restart
```

<a id="ru-relay"></a>

### 🔁 Relay Agent

Выполните
`python3 /opt/vps-control/scripts/agent-release-source.py prepare`.
Добавьте публичный ключ в приватный `aske312/agent-relay` → Deploy keys,
**оставив Allow write access выключенным**, затем установите Agent из панели.

<a id="ru-checks"></a>

### 🧪 Проверки

Установите зависимости из [package.json](package.json) и
[api/requirements.txt](api/requirements.txt), а также `httpx` и `PyYAML` для API-тестов.

```bash
npm test
python3 -m unittest discover -s tests -p '*_test.py'
```

<a id="ru-remove"></a>

### 🧹 Удаление

Удаляет панель, настройки и данные.

```bash
vps-control uninstall --yes
```

[AmneziaWG](docs/CONNECTION_GUIDE.md) · [Privacy / Приватность](docs/PRIVACY_POLICY.md) · [Terms / Условия](docs/TERMS_OF_USE.md) · [MIT](LICENSE)
