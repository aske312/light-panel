# Light Panel

[English](#en) · [Русский](#ru)

## EN

A self-hosted Linux VPS panel: monitoring, protocol modules, personal connections and diagnostics.

**Requirements:** Debian 13 or Ubuntu Server 22.04/24.04, `amd64`/`arm64`, systemd,
root, 1 GB RAM, 5 GB disk space, access to GitHub and OS repositories.

**Install the stable release as root:**

```bash
curl -fsSL https://raw.githubusercontent.com/aske312/light-panel/light/scripts/install-panel.sh \
  | bash
```

The installer displays the panel address and credentials. For HTTPS, point your
domain's DNS to the VPS, open TCP 80/443, then run `vps-control domain panel.example.com`.
You can also pass `--domain panel.example.com` to the installer.

**Manage:**

```bash
vps-control status
vps-control credentials
vps-control verify
vps-control restart
vps-control update
```

If installation fails, check DNS, repository access and the system clock.
`vps-control uninstall --yes` removes the panel, settings and data.

**Optional Relay Agent:** read access to private `aske312/agent-relay` is required.
Run `python3 /opt/vps-control/scripts/agent-release-source.py prepare`, add its
public key to the Agent repository's Deploy keys with **Allow write access disabled**,
then install Agent from the panel.

[Connection guide](docs/CONNECTION_GUIDE.md#en) · [Privacy](docs/PRIVACY_POLICY.md#en) · [Terms](docs/TERMS_OF_USE.md#en) · [MIT](LICENSE)

## RU

Self-hosted панель Linux VPS: мониторинг, модули протоколов, персональные подключения и диагностика.

**Требования:** Debian 13 или Ubuntu Server 22.04/24.04, `amd64`/`arm64`, systemd,
root, 1 ГБ RAM, 5 ГБ диска, доступ к GitHub и репозиториям ОС.

**Установка стабильной версии от root:**

```bash
curl -fsSL https://raw.githubusercontent.com/aske312/light-panel/light/scripts/install-panel.sh \
  | bash
```

Установщик покажет адрес панели и данные входа. Для HTTPS направьте DNS домена
на VPS, откройте TCP 80/443 и выполните `vps-control domain panel.example.com`.
Домен также можно передать установщику: `--domain panel.example.com`.

**Управление:**

```bash
vps-control status
vps-control credentials
vps-control verify
vps-control restart
vps-control update
```

При ошибках проверьте DNS, доступ к репозиториям и системное время.
`vps-control uninstall --yes` удаляет панель, настройки и данные.

**Опциональный Relay Agent:** нужен доступ на чтение к приватному `aske312/agent-relay`.
Выполните `python3 /opt/vps-control/scripts/agent-release-source.py prepare`, добавьте
публичный ключ в Deploy keys репозитория Agent, **оставив Allow write access выключенным**,
затем установите Agent из панели.

[AmneziaWG](docs/CONNECTION_GUIDE.md#ru) · [Приватность](docs/PRIVACY_POLICY.md#ru) · [Условия](docs/TERMS_OF_USE.md#ru) · [MIT](LICENSE)
