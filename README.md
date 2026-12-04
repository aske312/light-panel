# Light Panel

**Version / Версия:** [stable](https://github.com/aske312/light-panel/releases/tag/light-latest)

[English](#en) · [Русский](#ru)

## EN

Self-hosted VPS monitoring, protocol modules, personal connections and diagnostics.
Requirements: Debian 13 or Ubuntu Server 22.04/24.04, `amd64`/`arm64`, systemd,
root, 1 GB RAM, 5 GB disk, access to GitHub and OS repositories.

**Install.** Run as root.

```bash
curl -fsSL https://raw.githubusercontent.com/aske312/light-panel/light/scripts/install-panel.sh \
  | bash
```

For HTTPS, point your domain to the VPS, open TCP 80/443 and pass
`--domain panel.example.com` to the installer or run
`vps-control domain panel.example.com` after installation.
The heading uses the configured panel domain or the access hostname; without a
domain it defaults to `312.net`.

**Status:** `vps-control status`. **Connection settings:**
`vps-control credentials` (private login credentials).

**Update and checks.** Application and protocol updates are managed separately
in the panel.

```bash
vps-control update
vps-control verify
vps-control restart
```

**Optional Relay Agent.** Run
`python3 /opt/vps-control/scripts/agent-release-source.py prepare`.
Add the public key to private `aske312/agent-relay` → Deploy keys with
**Allow write access disabled**, then install Agent from the panel.

**Tests.** Install dependencies from [package.json](package.json) and
[api/requirements.txt](api/requirements.txt), plus `httpx` and `PyYAML` for API tests.

**Relay chains (test channel).** Order up to four Agent nodes and one public IPv4
destination. Agent 1.7.2+ is required on every node. Specify the client's public
source IP; each following node accepts traffic only from its predecessor.
Diagnostics in Application and Agent filter component journals and API events
by consumer, severity, time and request ID; exports mask known credentials.

```bash
npm test
python3 -m unittest discover -s tests -p '*_test.py'
```

**Remove.** Deletes the panel, settings and data.

```bash
vps-control uninstall --yes
```

## RU

Self-hosted мониторинг VPS, модули протоколов, персональные подключения и диагностика.
Требования: Debian 13 или Ubuntu Server 22.04/24.04, `amd64`/`arm64`, systemd,
root, 1 ГБ RAM, 5 ГБ диска, доступ к GitHub и репозиториям ОС.

**Установка.** Выполните от root.

```bash
curl -fsSL https://raw.githubusercontent.com/aske312/light-panel/light/scripts/install-panel.sh \
  | bash
```

Для HTTPS направьте DNS домена на VPS, откройте TCP 80/443 и передайте
`--domain panel.example.com` установщику или выполните
`vps-control domain panel.example.com` после установки.

**Состояние:** `vps-control status`. **Параметры подключения:**
`vps-control credentials` (секретные данные входа).

**Обновление и проверки.** Приложение и протоколы обновляются отдельно через панель.

```bash
vps-control update
vps-control verify
vps-control restart
```

**Опциональный Relay Agent.** Выполните
`python3 /opt/vps-control/scripts/agent-release-source.py prepare`.
Добавьте публичный ключ в приватный `aske312/agent-relay` → Deploy keys,
**оставив Allow write access выключенным**, затем установите Agent из панели.

**Тесты.** Установите зависимости из [package.json](package.json) и
[api/requirements.txt](api/requirements.txt), а также `httpx` и `PyYAML` для API-тестов.

```bash
npm test
python3 -m unittest discover -s tests -p '*_test.py'
```

**Удаление.** Удаляет панель, настройки и данные.

```bash
vps-control uninstall --yes
```

[AmneziaWG](docs/CONNECTION_GUIDE.md) · [Privacy / Приватность](docs/PRIVACY_POLICY.md) · [Terms / Условия](docs/TERMS_OF_USE.md) · [MIT](LICENSE)
